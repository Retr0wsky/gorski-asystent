// Mapy offline: pobieranie kafelków mapy wzdłuż szlaku do pamięci telefonu (Cache API)
// i podmiana źródła kafelków w Leaflet, gdy kafelek jest zapisany.
import L from 'leaflet';
import { db, uid } from './db';
import { haversine, lineLength, pointAt, type LatLon, type Line } from './geo';

export const TILES = {
  topo: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
  trails: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png',
};

const CACHE = 'ga-tiles-v1';
const FLAG = 'ga-offline-packs';
const ZOOMS: [number, number][] = [
  // [zoom, bufor wokół szlaku w metrach]
  [11, 3000],
  [12, 2000],
  [13, 1200],
  [14, 800],
  [15, 450],
  [16, 250],
];
const MAX_TILES = 3000;

export interface Pack {
  id: string;
  name: string;
  urls: string[];
  bytes: number;
  createdAt: number;
  refId?: string;
}

const normalize = (url: string) => url.replace(/^https:\/\/[abc]\.tile\.opentopomap\.org/, 'https://a.tile.opentopomap.org');
const hasPacks = () => {
  try {
    return +(localStorage.getItem(FLAG) || 0) > 0;
  } catch {
    return false;
  }
};

let cachePromise: Promise<Cache> | null = null;
const openCache = () => (cachePromise ??= caches.open(CACHE));

export async function cachedTileUrl(url: string): Promise<string | null> {
  if (!('caches' in window) || !hasPacks()) return null;
  const r = await (await openCache()).match(normalize(url));
  if (!r) return null;
  return URL.createObjectURL(await r.blob());
}

// —— Leaflet: każda warstwa kafelków najpierw sprawdza pamięć offline ——
let patched = false;
export function patchLeafletForOffline() {
  if (patched) return;
  patched = true;
  const proto = L.TileLayer.prototype as any;
  const orig = proto.createTile;
  proto.createTile = function (coords: L.Coords, done: L.DoneCallback) {
    if (!hasPacks()) return orig.call(this, coords, done);
    const tile = document.createElement('img');
    L.DomEvent.on(tile, 'load', L.Util.bind(this._tileOnLoad, this, done, tile));
    L.DomEvent.on(tile, 'error', L.Util.bind(this._tileOnError, this, done, tile));
    if (this.options.crossOrigin || this.options.crossOrigin === '') tile.crossOrigin = this.options.crossOrigin === true ? '' : this.options.crossOrigin;
    tile.alt = '';
    tile.setAttribute('role', 'presentation');
    const url = this.getTileUrl(coords);
    cachedTileUrl(url)
      .then((u) => {
        if (u) {
          tile.addEventListener('load', () => URL.revokeObjectURL(u), { once: true });
          tile.src = u;
        } else tile.src = url;
      })
      .catch(() => (tile.src = url));
    return tile;
  };
}

// —— matematyka kafelków ——
const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

function tilesAlong(lines: Line[], zooms: [number, number][]): Set<string> {
  const out = new Set<string>();
  for (const [z, buf] of zooms) {
    for (const line of lines) {
      const L0 = lineLength(line);
      const step = Math.max(40, Math.min(buf, 300));
      for (let d = 0; d <= L0 + step; d += step) {
        const p: LatLon = pointAt(line, Math.min(d, L0));
        const dLat = buf / 110540;
        const dLon = buf / (111320 * Math.cos((p[0] * Math.PI) / 180));
        const x0 = lon2x(p[1] - dLon, z), x1 = lon2x(p[1] + dLon, z);
        const y0 = lat2y(p[0] + dLat, z), y1 = lat2y(p[0] - dLat, z);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.add(`${z}/${x}/${y}`);
      }
    }
  }
  return out;
}

/** Ile kafelków i ok. ile MB zajmie mapa wzdłuż szlaku */
export function estimate(lines: Line[]) {
  let zooms = ZOOMS;
  let t = tilesAlong(lines, zooms);
  while (t.size > MAX_TILES / 2 && zooms.length > 3) {
    zooms = zooms.slice(0, -1);
    t = tilesAlong(lines, zooms);
  }
  return { tiles: t.size * 2, mb: (t.size * 28) / 1024, zooms };
}

export async function downloadPack(name: string, lines: Line[], refId: string | undefined, onProgress: (done: number, total: number) => void): Promise<Pack> {
  if (!('caches' in window)) throw new Error('Ta przeglądarka nie obsługuje map offline.');
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* */
  }
  const { zooms } = estimate(lines);
  const keys = Array.from(tilesAlong(lines, zooms));
  const urls: string[] = [];
  for (const k of keys) {
    const [z, x, y] = k.split('/');
    urls.push(TILES.topo.replace('{s}', 'a').replace('{z}', z).replace('{x}', x).replace('{y}', y));
    urls.push(TILES.trails.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  }
  const cache = await openCache();
  let done = 0;
  let bytes = 0;
  let failed = 0;
  const subs = ['a', 'b', 'c'];
  let i = 0;
  const worker = async () => {
    while (i < urls.length) {
      const url = urls[i++];
      try {
        if (!(await cache.match(url))) {
          const fetchUrl = url.replace('https://a.tile.opentopomap', `https://${subs[i % 3]}.tile.opentopomap`);
          const r = await fetch(fetchUrl, { mode: 'cors' });
          if (!r.ok) throw new Error(String(r.status));
          const blob = await r.blob();
          bytes += blob.size;
          await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/png' } }));
        }
      } catch {
        failed++;
      }
      done++;
      onProgress(done, urls.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failed > urls.length * 0.5) throw new Error('Nie udało się pobrać większości mapy – sprawdź internet i spróbuj ponownie.');
  const pack: Pack = { id: uid(), name, urls, bytes, createdAt: Date.now(), refId };
  await db.packs.put(pack);
  localStorage.setItem(FLAG, String(await db.packs.count()));
  return pack;
}

export async function deletePack(id: string) {
  const pack = await db.packs.get(id);
  if (!pack) return;
  const others = await db.packs.filter((p) => p.id !== id).toArray();
  const keep = new Set(others.flatMap((p) => p.urls));
  const cache = await openCache();
  for (const u of pack.urls) if (!keep.has(u)) await cache.delete(u);
  await db.packs.delete(id);
  localStorage.setItem(FLAG, String(await db.packs.count()));
}

export async function storageInfo(): Promise<string | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e?.usage) return null;
    return `${(e.usage / 1048576).toFixed(0)} MB z ${(e.quota! / 1048576 / 1024).toFixed(1)} GB dostępnych`;
  } catch {
    return null;
  }
}

export const nearTo = (a: LatLon, b: LatLon) => haversine(a, b);
