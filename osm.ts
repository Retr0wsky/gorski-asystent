// Pobieranie danych: gotowe pliki pasm (GitHub Pages, odświeżane co noc) → zapas: Overpass na żywo.
// Do tego wysokości (Open-Meteo), opisy (Wikipedia) i wyszukiwarka adresów (Nominatim).
import { cached } from './db';
import { regionById, REGIONS } from '../data/regions';
import { haversine, project, sample, type LatLon } from './geo';
import { isNative } from './gps';
import {
  assignParks,
  hydrate,
  parseParks,
  parsePois,
  parseTrails,
  qParks,
  qPois,
  qTrails,
  withFees,
  type BBox,
  type ParkArea,
  type Poi,
  type RegionData,
  type Trail,
} from './parse';

export type { Trail, Poi, PoiGroup, ParkArea } from './parse';

// Kilka publicznych serwerów Overpass – gdy jeden jest przeciążony (502/504/429), próbujemy następnego
const OVERPASS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
// ostatnio działający serwer idzie pierwszy (zapamiętany między uruchomieniami)
let preferred = (() => {
  try {
    return Math.min(OVERPASS.length - 1, Math.max(0, +(localStorage.getItem('ga-overpass') || 0)));
  } catch {
    return 0;
  }
})();

const DAY = 86400000;

export interface Area {
  kind: 'bbox' | 'around';
  bbox: BBox;
  center: LatLon;
  radiusM?: number;
}

function areaFilter(a: Area) {
  if (a.kind === 'around') return `(around:${Math.round(a.radiusM!)},${a.center[0].toFixed(5)},${a.center[1].toFixed(5)})`;
  return `(${a.bbox.map((v) => v.toFixed(4)).join(',')})`;
}
export const areaKey = (a: Area) => (a.kind === 'around' ? `a:${a.center.map((v) => v.toFixed(3)).join(',')}:${Math.round(a.radiusM! / 500)}` : `b:${a.bbox.map((v) => v.toFixed(4)).join(',')}`);

/** Zapytania idą po kolei (serwery limitują równoległe zapytania z jednego adresu) */
let queue: Promise<unknown> = Promise.resolve();
export let overpassStatus: ((msg: string) => void) | null = null;
export const setOverpassStatus = (fn: ((msg: string) => void) | null) => (overpassStatus = fn);

let lastQueryAt = 0;
function overpass(query: string): Promise<any> {
  const run = queue.then(async () => {
    // krótka przerwa między zapytaniami – publiczne serwery limitują częstotliwość
    const wait = 1500 - (Date.now() - lastQueryAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await overpassNow(query);
    } finally {
      lastQueryAt = Date.now();
    }
  });
  queue = run.catch(() => {});
  return run;
}

async function overpassNow(query: string): Promise<any> {
  let lastErr: unknown;
  let tries429 = 0;
  for (let round = 0; round < 2; round++) {
    for (let k = 0; k < OVERPASS.length; k++) {
      const i = (preferred + k) % OVERPASS.length;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), k === 0 && round === 0 ? 45000 : 25000);
      try {
        const r = await fetch(OVERPASS[i], {
          method: 'POST',
          body: 'data=' + encodeURIComponent(query),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: ctrl.signal,
        });
        if (r.status === 429 && tries429 < 2) {
          // serwer prosi o chwilę przerwy – odczekaj i spróbuj tego samego serwera
          tries429++;
          overpassStatus?.('Serwer map prosi o chwilę przerwy – ponawiam…');
          await new Promise((res) => setTimeout(res, 5000 * tries429));
          k--;
          continue;
        }
        if (!r.ok) throw new Error(`Overpass ${r.status}`);
        const j = await r.json();
        if (j.remark && /runtime error|timed out|out of memory/i.test(j.remark) && !j.elements?.length) throw new Error(j.remark);
        preferred = i;
        try {
          localStorage.setItem('ga-overpass', String(i));
        } catch {
          /* */
        }
        return j;
      } catch (e) {
        lastErr = e;
        overpassStatus?.('Serwer map jest przeciążony – próbuję innego…');
      } finally {
        clearTimeout(timer);
      }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw lastErr ?? new Error('Brak połączenia z serwerem map');
}

// ——————————————————— GOTOWE DANE PASM ———————————————————

/** Gdzie leżą pliki danych: na stronie WWW obok aplikacji; w aplikacji Android – pod adresem strony */
function dataBase(): string | null {
  if (isNative()) {
    const web = (import.meta.env.VITE_WEB_URL as string | undefined)?.trim();
    return web ? web.replace(/\/?$/, '/') + 'data/' : null;
  }
  return new URL('./data/', document.baseURI).href;
}

export interface LoadedArea {
  parks: ParkArea[];
  trails: Trail[];
  pois: Poi[];
  /** true = komplet miejsc (z parkingami i noclegami) */
  complete: boolean;
  source: 'pliki' | 'overpass';
  builtAt?: string;
}

async function loadRegionFile(id: string): Promise<RegionData> {
  const base = dataBase();
  if (!base) throw new Error('brak adresu danych');
  const { data } = await cached('region:' + id, DAY / 2, async () => {
    const r = await fetch(base + id + '.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('brak pliku ' + id);
    const j = (await r.json()) as RegionData;
    if (j.v !== 1) throw new Error('zła wersja danych');
    return j;
  });
  return data as RegionData;
}

/** Pasma, których obszar nachodzi na prostokąt */
function regionsFor(b: BBox): string[] {
  return REGIONS.filter((r) => r.id !== 'swietokrzyskie-cale' && !(r.bbox[2] < b[0] || r.bbox[0] > b[2] || r.bbox[3] < b[1] || r.bbox[1] > b[3])).map((r) => r.id);
}

/** Poza pasmami górskimi aplikacja niczego nie szuka */
export class OutsideMountains extends Error {}

/** Gotowe pliki pasm (szybko); Overpass tylko awaryjnie, gdy pliku pasma jeszcze nie ma */
export async function loadAreaData(area: Area, regionId: string | null, onStatus: (s: string) => void): Promise<LoadedArea> {
  const ids = area.kind === 'bbox' && regionId ? [regionId] : regionsFor(area.bbox);
  if (!ids.length) throw new OutsideMountains('poza pasmami');
  onStatus('Wczytuję dane pasma…');
  // brak jednego pliku (np. sąsiednie pasmo) nie psuje reszty
  const settled = await Promise.allSettled(ids.map(loadRegionFile));
  const files = settled.filter((r): r is PromiseFulfilledResult<RegionData> => r.status === 'fulfilled').map((r) => r.value);
  if (files.length) {
    const parks = new Map<string, ParkArea>();
    const trails = new Map<string, Trail>();
    const pois = new Map<string, Poi>();
    for (const f of files) {
      const h = hydrate(f);
      h.parks.forEach((p) => parks.set(p.name, p));
      h.trails.forEach((t) => trails.has(t.id) || trails.set(t.id, t));
      h.pois.forEach((p) => pois.set(p.id, p));
    }
    let T = [...trails.values()];
    let P = [...pois.values()];
    if (area.kind === 'around') {
      const R = area.radiusM!;
      T = T.filter((t) => t.lines.some((l) => project(area.center, l).dist <= R));
      P = P.filter((p) => haversine(area.center, [p.lat, p.lon]) <= R);
    }
    const builtAt = files.map((f) => f.builtAt).sort()[0];
    return { parks: [...parks.values()], trails: T, pois: P, complete: true, source: 'pliki', builtAt };
  }
  onStatus('Wczytuję parki narodowe…');
  const parks = await loadParks(area).catch(() => [] as ParkArea[]);
  onStatus('Wczytuję szlaki…');
  const trails = await loadTrails(area, parks);
  return { parks, trails, pois: [], complete: false, source: 'overpass' };
}

export async function loadParks(area: Area): Promise<ParkArea[]> {
  const { data } = await cached('parks3:' + areaKey(area), 30 * DAY, async () => parseParks(await overpass(qParks(areaFilter(area)))));
  return withFees(data as ReturnType<typeof parseParks>);
}

export async function loadTrails(area: Area, parks: ParkArea[]): Promise<Trail[]> {
  const pad = 0.02;
  const clip: BBox = [area.bbox[0] - pad, area.bbox[1] - pad, area.bbox[2] + pad, area.bbox[3] + pad];
  const { data } = await cached('trails3:' + areaKey(area), 7 * DAY, async () => parseTrails(await overpass(qTrails(areaFilter(area), clip))));
  const trails = data as Trail[];
  assignParks(trails, parks);
  return trails;
}

/** Miejsca z Overpass: „main” (jedzenie, atrakcje) od razu, „start” (parkingi, noclegi) gdy potrzebne */
export async function loadPois(area: Area, part: 'main' | 'start'): Promise<Poi[]> {
  const { data } = await cached(`pois3-${part}:` + areaKey(area), 3 * DAY, async () => parsePois(await overpass(qPois(areaFilter(area), part))));
  return data as Poi[];
}

// ——————————————————— WYSOKOŚCI / CZAS / TRUDNOŚĆ ———————————————————

export interface Profile {
  elev: number[];
  dist: number[];
  ascent: number;
  descent: number;
  max: number;
  min: number;
}

const PROFILE_PTS = 50;

function toProfile(pts: LatLon[], elev: number[]): Profile {
  const dist: number[] = [0];
  for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + haversine(pts[i - 1], pts[i]));
  let ascent = 0;
  let descent = 0;
  let ref = elev[0];
  // wygładzenie szumu modelu terenu – liczymy zmiany ≥ 3 m
  for (const e of elev) {
    const d = e - ref;
    if (Math.abs(d) >= 3) {
      if (d > 0) ascent += d;
      else descent -= d;
      ref = e;
    }
  }
  return { elev, dist, ascent, descent, max: Math.max(...elev), min: Math.min(...elev) };
}

const elevKey = (t: Trail) => 'elev2:' + t.id + ':' + Math.round(t.lengthM);

/** Profile wielu szlaków naraz – po 2 szlaki (100 punktów) w jednym zapytaniu */
export async function loadProfiles(trails: Trail[]): Promise<Record<string, Profile>> {
  const out: Record<string, Profile> = {};
  const todo: { t: Trail; pts: LatLon[] }[] = [];
  for (const t of trails) {
    const pts = sample(t.main, PROFILE_PTS);
    try {
      const { data } = await cached(elevKey(t), 90 * DAY, async () => {
        throw new Error('miss');
      });
      out[t.id] = toProfile(pts, data as number[]);
    } catch {
      todo.push({ t, pts });
    }
  }
  for (let i = 0; i < todo.length; i += 2) {
    const batch = todo.slice(i, i + 2);
    const all = batch.flatMap((b) => b.pts);
    try {
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${all.map((p) => p[0].toFixed(5)).join(',')}&longitude=${all.map((p) => p[1].toFixed(5)).join(',')}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error('elev');
      const elev = (await r.json()).elevation as number[];
      let off = 0;
      for (const b of batch) {
        const e = elev.slice(off, off + b.pts.length);
        off += b.pts.length;
        await cached(elevKey(b.t), 90 * DAY, async () => e);
        out[b.t.id] = toProfile(b.pts, e);
      }
    } catch {
      /* bez profilu dla tej pary */
    }
  }
  return out;
}

export async function loadProfile(trail: Trail): Promise<Profile> {
  const p = (await loadProfiles([trail]))[trail.id];
  if (!p) throw new Error('Brak danych wysokości');
  return p;
}

/** Czas przejścia (min) – zasada szwajcarska/DIN 33466: 4 km/h, 300 m/h w górę, 500 m/h w dół */
export function estimateMinutes(distM: number, ascent?: number, descent?: number, pace = 1): number {
  const h = (distM / 1000 / 4) * 60;
  if (ascent == null) return h * 1.15 * pace;
  const v = (ascent / 300) * 60 + ((descent ?? 0) / 500) * 60;
  return (Math.max(h, v) + Math.min(h, v) / 2) * pace;
}

export type Difficulty = 1 | 2 | 3 | 4;
export const DIFF_LABEL: Record<Difficulty, string> = { 1: 'Łatwa', 2: 'Średnia', 3: 'Trudna', 4: 'Bardzo trudna' };
export const DIFF_COLOR: Record<Difficulty, string> = { 1: '#2f8f4e', 2: '#d39b00', 3: '#d6521e', 4: '#9b1c31' };

export function difficulty(distM: number, sac: number, ascent?: number, maxElev?: number): Difficulty {
  const km = distM / 1000;
  const score = km + (ascent != null ? ascent / 100 : km * 0.6) + (maxElev && maxElev > 1800 ? 4 : 0);
  let d: Difficulty = score < 8 ? 1 : score < 16 ? 2 : score < 26 ? 3 : 4;
  if (sac >= 4) d = 4;
  else if (sac === 3 && d < 3) d = 3;
  else if (sac === 2 && d < 2) d = 2;
  return d;
}

// ——————————————————— MIEJSCA (POI) ———————————————————

export function poiFee(p: Poi): string | null {
  const t = p.tags;
  if (t.charge) return `Wstęp: ${t.charge}`;
  if (t.fee === 'yes') return p.group === 'parking' ? 'Parking płatny' : 'Wstęp płatny';
  if (t.fee === 'no') return p.group === 'parking' ? 'Parking bezpłatny' : 'Wstęp bezpłatny';
  return null;
}

export function poiSubtitle(p: Poi): string {
  const t = p.tags;
  const bits: string[] = [p.kind];
  if (t.ele) bits.push(`${Math.round(parseFloat(t.ele))} m n.p.m.`);
  if (t.cuisine && p.group === 'food') bits.push(t.cuisine.replace(/;/g, ', ').replace(/_/g, ' '));
  if (t.capacity && p.group === 'parking') bits.push(`${t.capacity} miejsc`);
  if (t.stars) bits.push(`${t.stars}★`);
  return bits.join(' · ');
}

// ——————————————————— OPISY (Wikipedia) ———————————————————

export interface PlaceInfo {
  text: string;
  source?: string;
  url?: string;
  image?: string;
}

export async function loadPlaceInfo(p: Poi): Promise<PlaceInfo | null> {
  const t = p.tags;
  const { data } = await cached('wiki:' + p.id, 30 * DAY, async () => {
    let title: string | null = null;
    let lang = 'pl';
    if (t.wikipedia) {
      const m = t.wikipedia.match(/^([a-z-]+):(.+)$/);
      if (m) {
        lang = m[1];
        title = m[2];
      } else title = t.wikipedia;
    }
    if (!title && t.wikidata) {
      try {
        const r = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(t.wikidata)}&props=sitelinks&sitefilter=plwiki|enwiki&format=json&origin=*`);
        const j = await r.json();
        const sl = j.entities?.[t.wikidata]?.sitelinks;
        if (sl?.plwiki) title = sl.plwiki.title;
        else if (sl?.enwiki) {
          title = sl.enwiki.title;
          lang = 'en';
        }
      } catch {
        /* brak */
      }
    }
    if (title) {
      const r = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
      if (r.ok) {
        const j = await r.json();
        return {
          text: j.extract as string,
          source: `Wikipedia (${lang})`,
          url: j.content_urls?.mobile?.page || j.content_urls?.desktop?.page,
          image: j.thumbnail?.source,
        };
      }
    }
    const desc = t['description:pl'] || t.description;
    if (desc) return { text: desc, source: 'OpenStreetMap' };
    return null;
  });
  return data as PlaceInfo | null;
}

// ——————————————————— WYSZUKIWANIE ADRESÓW ———————————————————

export interface GeoResult {
  label: string;
  short: string;
  lat: number;
  lon: number;
  type: string;
}

export async function geocode(q: string): Promise<GeoResult[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=pl&limit=8&accept-language=pl&addressdetails=0&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('Wyszukiwarka niedostępna');
  const j = await r.json();
  return j.map((x: any) => ({
    label: x.display_name,
    short: x.name || x.display_name.split(',')[0],
    lat: parseFloat(x.lat),
    lon: parseFloat(x.lon),
    type: x.type,
  }));
}
