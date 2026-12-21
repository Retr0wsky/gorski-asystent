// Pobieranie danych z OpenStreetMap (Overpass), wysokości (Open-Meteo), opisów (Wikipedia) i wyszukiwanie adresów (Nominatim)
import { cached } from './db';
import { type BBox } from '../data/regions';
import { feeForParkName, type ParkFee } from '../data/parks';
import { chainJoin, haversine, lineLength, pointInRings, sample, simplify, stitch, type LatLon, type Line } from './geo';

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
  bbox: BBox; // zawsze wyliczony (dla around: obrys koła)
  center: LatLon;
  radiusM?: number;
}

function areaFilter(a: Area) {
  if (a.kind === 'around') return `(around:${Math.round(a.radiusM!)},${a.center[0].toFixed(5)},${a.center[1].toFixed(5)})`;
  return `(${a.bbox.map((v) => v.toFixed(4)).join(',')})`;
}
const bboxStr = (b: BBox) => b.map((v) => v.toFixed(4)).join(',');
export const areaKey = (a: Area) => (a.kind === 'around' ? `a:${a.center.map((v) => v.toFixed(3)).join(',')}:${Math.round(a.radiusM! / 500)}` : `b:${bboxStr(a.bbox)}`);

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

// ——————————————————— SZLAKI ———————————————————

export interface Trail {
  id: string;
  name: string;
  ref?: string;
  color: string;
  colorName: string;
  from?: string;
  to?: string;
  network?: string;
  lines: Line[];
  main: Line;
  lengthM: number;
  totalKm?: number;
  clipped: boolean;
  sac: number; // 0 = brak danych, 1..6 skala SAC
  parks: string[]; // nazwy parków (match) z tabeli opłat
  description?: string;
  website?: string;
  roundtrip: boolean;
}

const COLORS: Record<string, [string, string]> = {
  red: ['#d7261e', 'czerwony'],
  blue: ['#1d5fc4', 'niebieski'],
  green: ['#21893c', 'zielony'],
  yellow: ['#e2ad00', 'żółty'],
  black: ['#1b1b1b', 'czarny'],
  orange: ['#ef7d16', 'pomarańczowy'],
  purple: ['#7e3fb0', 'fioletowy'],
  brown: ['#8a5a2b', 'brązowy'],
  white: ['#9aa3a8', 'biały'],
};

function trailColor(tags: Record<string, string>): [string, string] {
  const sym = (tags['osmc:symbol'] || '').split(':')[0];
  const col = (tags.colour || '').toLowerCase();
  const plName: Record<string, string> = { czerwony: 'red', niebieski: 'blue', zielony: 'green', żółty: 'yellow', zolty: 'yellow', czarny: 'black' };
  const key = COLORS[sym] ? sym : COLORS[col] ? col : plName[col] || '';
  return COLORS[key] || ['#6d7a84', 'inny'];
}

const SAC: Record<string, number> = {
  hiking: 1,
  mountain_hiking: 2,
  demanding_mountain_hiking: 3,
  alpine_hiking: 4,
  demanding_alpine_hiking: 5,
  difficult_alpine_hiking: 6,
};

export interface ParkArea {
  name: string;
  fee?: ParkFee;
  rings: Line[];
}

export async function loadParks(area: Area): Promise<ParkArea[]> {
  const key = 'parks:' + areaKey(area);
  const q = `[out:json][timeout:60];
(
  rel["boundary"="national_park"]${areaFilter(area)};
  rel["boundary"="protected_area"]["protect_class"="2"]${areaFilter(area)};
);
out geom;`;
  const { data } = await cached(key, 30 * DAY, async () => {
    const j = await overpass(q);
    return (j.elements || [])
      .map((el: any) => {
        const name: string = el.tags?.name || '';
        const rings: Line[] = (el.members || [])
          .filter((m: any) => m.type === 'way' && m.geometry && m.role !== 'inner')
          .map((m: any) => simplify(m.geometry.map((g: any) => [g.lat, g.lon] as LatLon), 30));
        return { name, rings: stitch(rings, 50) };
      })
      .filter((p: { name: string }) => p.name);
  });
  return (data as { name: string; rings: Line[] }[]).map((p) => ({ ...p, fee: feeForParkName(p.name) }));
}

export async function loadTrails(area: Area, parks: ParkArea[]): Promise<Trail[]> {
  const pad = 0.02;
  const clip: BBox = [area.bbox[0] - pad, area.bbox[1] - pad, area.bbox[2] + pad, area.bbox[3] + pad];
  const q = `[out:json][timeout:90];
rel["type"="route"]["route"~"^(hiking|foot)$"]${areaFilter(area)}->.r;
.r out geom(${bboxStr(clip)});
way(r.r)["sac_scale"];
out tags;`;
  const { data } = await cached('trails2:' + areaKey(area), 7 * DAY, async () => {
    const j = await overpass(q);
    const sacByWay = new Map<number, number>();
    for (const el of j.elements || []) if (el.type === 'way' && el.tags?.sac_scale) sacByWay.set(el.id, SAC[el.tags.sac_scale] || 0);
    const trails: Trail[] = [];
    for (const el of j.elements || []) {
      if (el.type !== 'relation') continue;
      const t = el.tags || {};
      const parts: Line[] = []; // główny przebieg szlaku
      const extra: Line[] = []; // warianty, dojścia, odgałęzienia
      let sac = 0;
      let memberWays = 0;
      let clippedWays = 0;
      for (const m of el.members || []) {
        if (m.type !== 'way') continue;
        memberWays++;
        if (!m.geometry) {
          clippedWays++;
          continue;
        }
        const g: Line = m.geometry.filter(Boolean).map((p: any) => [p.lat, p.lon] as LatLon);
        if (g.length > 1) (/^(alternative|excursion|approach|connection|link)$/.test(m.role || '') ? extra : parts).push(g);
        sac = Math.max(sac, sacByWay.get(m.ref) || 0);
      }
      if (!parts.length && extra.length) parts.push(...extra.splice(0));
      if (!parts.length) continue;
      // pełny przebieg ścieżki z OSM – uproszczenie tylko o ~1 m (usuwa zdublowane punkty, kształt zostaje)
      const mainLines = chainJoin(parts).map((l) => simplify(l, 1));
      const lines = [...mainLines, ...stitch(extra).map((l) => simplify(l, 1))];
      const lengthM = mainLines.reduce((s, l) => s + lineLength(l), 0);
      if (lengthM < 200) continue;
      const [color, colorName] = trailColor(t);
      const name = t.name || [t.from, t.to].filter(Boolean).join(' – ') || (t.ref ? `Szlak ${t.ref}` : `Szlak ${colorName}`);
      const dist = parseFloat((t.distance || '').replace(',', '.'));
      trails.push({
        id: 'rel/' + el.id,
        name,
        ref: t.ref,
        color,
        colorName,
        from: t.from,
        to: t.to,
        network: t.network,
        lines,
        main: mainLines[0],
        lengthM,
        totalKm: isFinite(dist) ? dist : undefined,
        clipped: clippedWays > 0 && clippedWays / Math.max(1, memberWays) > 0.02,
        sac,
        parks: [],
        description: t.description || t['description:pl'],
        website: t.website,
        roundtrip: t.roundtrip === 'yes',
      });
    }
    return trails;
  });
  const trails = data as Trail[];
  // przypisz parki (opłaty) – próbkujemy punkty szlaku
  for (const tr of trails) {
    const pts = sample(tr.main, 30);
    tr.parks = parks.filter((p) => p.fee && pts.some((pt) => pointInRings(pt, p.rings))).map((p) => p.fee!.match);
  }
  return trails;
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

export async function loadProfile(trail: Trail): Promise<Profile> {
  const pts = sample(trail.main, 100);
  const { data } = await cached('elev:' + trail.id + ':' + Math.round(trail.lengthM), 90 * DAY, async () => {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${pts.map((p) => p[0].toFixed(5)).join(',')}&longitude=${pts.map((p) => p[1].toFixed(5)).join(',')}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Brak danych wysokości');
    const j = await r.json();
    return j.elevation as number[];
  });
  const elev = data as number[];
  const dist: number[] = [0];
  for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + haversine(pts[i - 1], pts[i]));
  let ascent = 0;
  let descent = 0;
  // wygładzenie (szum DEM) – liczymy tylko zmiany > 3 m
  let ref = elev[0];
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

export type PoiGroup = 'food' | 'sight' | 'parking' | 'stay';

export interface Poi {
  id: string;
  lat: number;
  lon: number;
  name: string;
  group: PoiGroup;
  kind: string; // etykieta po polsku
  tags: Record<string, string>;
}

function classify(t: Record<string, string>): { group: PoiGroup; kind: string } | null {
  const a = t.amenity;
  const tr = t.tourism;
  if (tr === 'alpine_hut' || tr === 'wilderness_hut') return { group: 'food', kind: 'Schronisko' };
  if (a === 'restaurant') return { group: 'food', kind: t.cuisine === 'regional' ? 'Karczma / kuchnia regionalna' : 'Restauracja' };
  if (a === 'cafe') return { group: 'food', kind: 'Kawiarnia' };
  if (a === 'pub' || a === 'bar' || a === 'biergarten') return { group: 'food', kind: 'Pub / bar' };
  if (a === 'fast_food') return { group: 'food', kind: 'Szybkie jedzenie' };
  if (a === 'parking') return { group: 'parking', kind: 'Parking' };
  if (['hotel', 'guest_house', 'hostel', 'apartment', 'chalet', 'motel'].includes(tr)) {
    const k: Record<string, string> = { hotel: 'Hotel', guest_house: 'Pensjonat', hostel: 'Hostel', apartment: 'Apartament', chalet: 'Domek', motel: 'Motel' };
    return { group: 'stay', kind: k[tr] };
  }
  if (t.natural === 'peak') return { group: 'sight', kind: 'Szczyt' };
  if (t.natural === 'waterfall' || t.waterway === 'waterfall') return { group: 'sight', kind: 'Wodospad' };
  if (t.natural === 'cave_entrance') return { group: 'sight', kind: 'Jaskinia' };
  if (tr === 'viewpoint') return { group: 'sight', kind: 'Punkt widokowy' };
  if (tr === 'museum') return { group: 'sight', kind: 'Muzeum' };
  if (t.man_made === 'tower') return { group: 'sight', kind: 'Wieża widokowa' };
  if (t.historic === 'castle') return { group: 'sight', kind: 'Zamek' };
  if (t.historic === 'ruins') return { group: 'sight', kind: 'Ruiny' };
  if (t.historic) return { group: 'sight', kind: 'Zabytek' };
  if (t.aerialway === 'station') return { group: 'sight', kind: 'Kolej linowa' };
  if (t.natural === 'water' || t.water === 'lake') return { group: 'sight', kind: 'Jezioro / staw' };
  if (tr === 'attraction' || tr === 'zoo') return { group: 'sight', kind: 'Atrakcja' };
  return null;
}

export async function loadPois(area: Area): Promise<Poi[]> {
  const A = areaFilter(area);
  const q = `[out:json][timeout:90];
(
  nwr["amenity"~"^(restaurant|cafe|pub|bar|fast_food|biergarten)$"]["name"]${A};
  nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]${A};
  nwr["amenity"="parking"]["access"!~"^(private|no|customers)$"]${A};
  nwr["tourism"~"^(hotel|guest_house|hostel|apartment|chalet|motel)$"]["name"]${A};
  node["natural"="peak"]["name"]${A};
  nwr["natural"~"^(waterfall|cave_entrance)$"]["name"]${A};
  nwr["waterway"="waterfall"]["name"]${A};
  nwr["tourism"~"^(attraction|viewpoint|museum|zoo)$"]["name"]${A};
  nwr["man_made"="tower"]["tower:type"="observation"]${A};
  nwr["historic"~"^(castle|ruins|monument|archaeological_site|manor|church)$"]["name"]${A};
  node["aerialway"="station"]["name"]${A};
  way["natural"="water"]["water"~"^(lake|pond)$"]["name"]["wikipedia"]${A};
);
out center tags;`;
  const { data } = await cached('pois:' + areaKey(area), 3 * DAY, async () => {
    const j = await overpass(q);
    const out: Poi[] = [];
    const seen = new Set<string>();
    for (const el of j.elements || []) {
      const t = el.tags || {};
      const c = classify(t);
      if (!c) continue;
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (lat == null) continue;
      const name = t.name || (c.group === 'parking' ? (t.fee === 'yes' ? 'Parking płatny' : 'Parking') : c.kind);
      const k = c.group + name + lat.toFixed(3) + lon.toFixed(3);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ id: `${el.type}/${el.id}`, lat, lon, name, group: c.group, kind: c.kind, tags: t });
    }
    return out;
  });
  return data as Poi[];
}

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
