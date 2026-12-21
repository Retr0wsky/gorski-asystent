import Dexie, { type Table } from 'dexie';
import type { LatLon, Line } from './geo';

export interface CacheEntry {
  key: string;
  ts: number;
  data: unknown;
}

export interface Visit {
  id: string;
  type: 'trail' | 'place';
  /** id szlaku (rel/123) lub miejsca (node/123) */
  refId: string;
  name: string;
  color?: string;
  category?: string;
  regionId?: string;
  startedAt: number;
  endedAt?: number;
  /** przebyty dystans (GPS) w metrach */
  walkedM?: number;
  /** postęp trasy 0..1 */
  progress?: number;
  plannedM?: number;
  /** zapis trasy z GPS */
  track?: [number, number, number][];
  /** geometria szlaku (uproszczona) do podglądu w historii */
  geometry?: Line[];
  point?: LatLon;
  note?: string;
  completed?: boolean;
}

export interface Photo {
  id: string;
  visitId: string;
  blob: Blob;
  thumb: string; // dataURL ~320px
  lat?: number;
  lon?: number;
  takenAt: number;
  caption?: string;
}

export interface PackRow {
  id: string;
  name: string;
  urls: string[];
  bytes: number;
  createdAt: number;
  refId?: string;
}

class GorskiDB extends Dexie {
  packs!: Table<PackRow, string>;
  cache!: Table<CacheEntry, string>;
  visits!: Table<Visit, string>;
  photos!: Table<Photo, string>;
  constructor() {
    super('gorski-asystent');
    this.version(1).stores({
      cache: 'key, ts',
      visits: 'id, type, refId, startedAt',
      photos: 'id, visitId, takenAt',
    });
    this.version(2).stores({
      cache: 'key, ts',
      visits: 'id, type, refId, startedAt',
      photos: 'id, visitId, takenAt',
      packs: 'id, createdAt, refId',
    });
  }
}

export const db = new GorskiDB();

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<{ data: T; fromCache: boolean }> {
  try {
    const hit = await db.cache.get(key);
    if (hit && Date.now() - hit.ts < ttlMs) return { data: hit.data as T, fromCache: true };
    try {
      const data = await load();
      db.cache.put({ key, ts: Date.now(), data }).catch(() => {});
      return { data, fromCache: false };
    } catch (e) {
      // offline na szlaku – użyj przeterminowanych danych, jeśli są
      if (hit) return { data: hit.data as T, fromCache: true };
      throw e;
    }
  } catch (e) {
    if (e instanceof Dexie.DexieError) return { data: await load(), fromCache: false };
    throw e;
  }
}

/** Kompresja zdjęcia + miniatura */
export async function processPhoto(file: File): Promise<{ blob: Blob; thumb: string }> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return { blob: file, thumb: '' };
  const draw = (max: number, q: number) => {
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  };
  const big = draw(1920, 0.85);
  const blob: Blob = await new Promise((res) => big.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
  const thumb = draw(360, 0.7).toDataURL('image/jpeg', 0.7);
  bmp.close?.();
  return { blob, thumb };
}
