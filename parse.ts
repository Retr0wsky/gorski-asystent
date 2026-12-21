// Czyste (bez przeglądarki) przetwarzanie danych OpenStreetMap.
// Używane przez aplikację ORAZ przez nocny skrypt scripts/build-data.mts (GitHub Actions),
// dlatego importy mają rozszerzenia .ts (Node uruchamia TypeScript bez kompilacji).
import { chainJoin, lineLength, pointInRings, sample, simplify, stitch, type LatLon, type Line } from './geo.ts';
import { feeForParkName, type ParkFee } from '../data/parks.ts';

export type BBox = [number, number, number, number];

// ——————————————————— zapytania Overpass ———————————————————

/** Tylko Polska: obszar granic państwa */
const PL = 'area["ISO3166-1"="PL"][admin_level=2]->.pl;';

const bboxStr = (b: BBox) => b.map((v) => v.toFixed(4)).join(',');

/** Szlaki: relacje turystyczne mające odcinki w Polsce; geometria TYLKO odcinków w Polsce i w obszarze `clip` */
export const qTrails = (filter: string, clip: BBox) => `[out:json][timeout:120];
${PL}
rel["type"="route"]["route"~"^(hiking|foot)$"]${filter}(area.pl)->.r;
.r out body;
way(r.r)(area.pl)(${bboxStr(clip)});
out geom tags;`;

export const qParks = (filter: string) => `[out:json][timeout:90];
${PL}
(
  rel["boundary"="national_park"]${filter}(area.pl);
  rel["boundary"="protected_area"]["protect_class"="2"]${filter}(area.pl);
);
out geom;`;

/** Miejsca: „main” = jedzenie + atrakcje, „start” = parkingi + noclegi (ładowane dopiero, gdy potrzebne) */
export const qPois = (filter: string, part: 'main' | 'start' | 'all') => {
  const A = filter + '(area.pl)';
  const main = `
  nwr["amenity"~"^(restaurant|cafe|pub|bar|fast_food|biergarten)$"]["name"]${A};
  nwr["tourism"~"^(alpine_hut|wilderness_hut)$"]${A};
  node["natural"="peak"]["name"]${A};
  nwr["natural"~"^(waterfall|cave_entrance)$"]["name"]${A};
  nwr["waterway"="waterfall"]["name"]${A};
  nwr["tourism"~"^(attraction|viewpoint|museum|zoo)$"]["name"]${A};
  nwr["man_made"="tower"]["tower:type"="observation"]${A};
  nwr["historic"~"^(castle|ruins|monument|archaeological_site|manor|church)$"]["name"]${A};
  node["aerialway"="station"]["name"]${A};
  way["natural"="water"]["water"~"^(lake|pond)$"]["name"]["wikipedia"]${A};`;
  const start = `
  nwr["amenity"="parking"]["access"!~"^(private|no|customers)$"]${A};
  nwr["tourism"~"^(hotel|guest_house|hostel|apartment|chalet|motel)$"]["name"]${A};`;
  return `[out:json][timeout:120];
${PL}
(${part === 'start' ? start : part === 'main' ? main : main + start}
);
out center tags;`;
};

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
  main: Line; // = lines[0]
  lengthM: number;
  totalKm?: number;
  clipped: boolean;
  sac: number; // 0 = brak danych, 1..6 skala SAC
  parks: string[]; // klucze parków z tabeli opłat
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

const r5 = (l: Line): Line => l.map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);

/** Odpowiedź Overpass (relacje z listą członków + drogi z geometrią) → szlaki */
export function parseTrails(json: any): Trail[] {
  const ways = new Map<number, { g: Line; sac: number }>();
  const rels: any[] = [];
  for (const el of json.elements || []) {
    if (el.type === 'way' && el.geometry) {
      ways.set(el.id, { g: el.geometry.filter(Boolean).map((p: any) => [p.lat, p.lon] as LatLon), sac: SAC[el.tags?.sac_scale] || 0 });
    } else if (el.type === 'relation') rels.push(el);
  }
  const trails: Trail[] = [];
  for (const el of rels) {
    const t = el.tags || {};
    const parts: Line[] = [];
    const extra: Line[] = [];
    let sac = 0;
    let memberWays = 0;
    let missing = 0;
    for (const m of el.members || []) {
      if (m.type !== 'way') continue;
      memberWays++;
      // starszy format (out geom na relacji) – geometria w członku
      const w = m.geometry ? { g: m.geometry.filter(Boolean).map((p: any) => [p.lat, p.lon] as LatLon), sac: 0 } : ways.get(m.ref);
      if (!w || w.g.length < 2) {
        missing++;
        continue;
      }
      (/^(alternative|excursion|approach|connection|link)$/.test(m.role || '') ? extra : parts).push(w.g);
      sac = Math.max(sac, w.sac);
    }
    if (!parts.length && extra.length) parts.push(...extra.splice(0));
    if (!parts.length) continue;
    const mainLines = chainJoin(parts).map((l) => r5(simplify(l, 1)));
    const lines = [...mainLines, ...stitch(extra).map((l) => r5(simplify(l, 1)))];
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
      main: lines[0],
      lengthM,
      totalKm: isFinite(dist) ? dist : undefined,
      clipped: missing > 0 && missing / Math.max(1, memberWays) > 0.02,
      sac,
      parks: [],
      description: t.description || t['description:pl'],
      website: t.website,
      roundtrip: t.roundtrip === 'yes',
    });
  }
  return trails;
}

// ——————————————————— PARKI ———————————————————

export interface ParkRaw {
  name: string;
  rings: Line[];
}
export interface ParkArea extends ParkRaw {
  fee?: ParkFee;
}

export function parseParks(json: any): ParkRaw[] {
  return (json.elements || [])
    .map((el: any) => {
      const name: string = el.tags?.name || '';
      const rings: Line[] = (el.members || [])
        .filter((m: any) => m.type === 'way' && m.geometry && m.role !== 'inner')
        .map((m: any) => simplify(m.geometry.map((g: any) => [g.lat, g.lon] as LatLon), 30));
      return { name, rings: stitch(rings, 50).map(r5) };
    })
    .filter((p: ParkRaw) => p.name);
}

export const withFees = (parks: ParkRaw[]): ParkArea[] => parks.map((p) => ({ ...p, fee: feeForParkName(p.name) }));

/** Do których płatnych parków wchodzi szlak (próbkujemy punkty) */
export function assignParks(trails: Trail[], parks: ParkArea[]) {
  const paid = parks.filter((p) => p.fee);
  for (const tr of trails) {
    const pts = sample(tr.main, 30);
    tr.parks = paid.filter((p) => pts.some((pt) => pointInRings(pt, p.rings))).map((p) => p.fee!.match);
  }
}

// ——————————————————— MIEJSCA ———————————————————

export type PoiGroup = 'food' | 'sight' | 'parking' | 'stay';

export interface Poi {
  id: string;
  lat: number;
  lon: number;
  name: string;
  group: PoiGroup;
  kind: string;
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

/** Tylko tagi, których aplikacja używa (mniejsze pliki) */
const KEEP = ['name', 'ele', 'cuisine', 'capacity', 'stars', 'fee', 'charge', 'opening_hours', 'phone', 'website', 'contact:website', 'outdoor_seating', 'wikipedia', 'wikidata', 'description', 'description:pl', 'amenity', 'tourism'];

export function parsePois(json: any): Poi[] {
  const out: Poi[] = [];
  const seen = new Set<string>();
  for (const el of json.elements || []) {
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
    const tags: Record<string, string> = {};
    for (const key of KEEP) if (t[key] != null) tags[key] = t[key];
    out.push({ id: `${el.type}/${el.id}`, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, name, group: c.group, kind: c.kind, tags });
  }
  return out;
}

// ——————————————————— plik danych pasma ———————————————————

export interface RegionData {
  v: 1;
  region: string;
  builtAt: string;
  parks: ParkRaw[];
  trails: Omit<Trail, 'main'>[];
  pois: Poi[];
}

/** Plik danych → obiekty aplikacji */
export function hydrate(d: RegionData): { parks: ParkArea[]; trails: Trail[]; pois: Poi[] } {
  const parks = withFees(d.parks);
  const trails = d.trails.map((t) => ({ ...t, main: t.lines[0] })) as Trail[];
  return { parks, trails, pois: d.pois };
}
