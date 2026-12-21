import L from 'leaflet';
import type { Trail } from './osm';

/**
 * Czytelne szlaki na mapie: tam, gdzie kilka szlaków idzie tą samą ścieżką,
 * rysujemy je obok siebie (jak paski na tablicach PTTK), a nie jeden na drugim.
 */

// ——— przesunięcie linii o N pikseli w prawo względem kierunku rysowania ———
declare module 'leaflet' {
  interface PolylineOptions {
    /** przesunięcie w pikselach dla każdego punktu każdej linii */
    offset?: number[][];
  }
}
function offsetRing(pts: L.Point[], ds: number[]): L.Point[] {
  if (pts.length < 2) return pts;
  const nrm: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    const dy = pts[i].y - pts[i - 1].y;
    const l = Math.hypot(dx, dy) || 1;
    nrm.push([-dy / l, dx / l]);
  }
  return pts.map((p, i) => {
    const d = ds[i] ?? 0;
    if (!d) return p;
    const a = nrm[Math.max(0, i - 1)];
    const b = nrm[Math.min(nrm.length - 1, i)];
    let mx = a[0] + b[0];
    let my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) {
      mx = a[0];
      my = a[1];
    } else {
      mx /= ml;
      my /= ml;
    }
    const cos = mx * a[0] + my * a[1];
    const k = Math.min(2, 1 / Math.max(0.5, cos));
    return L.point(p.x + mx * d * k, p.y + my * d * k);
  });
}
const proto = L.Polyline.prototype as unknown as { _projectLatlngs: (ll: unknown, res: L.Point[][], b?: L.Bounds) => void; _map: L.Map; options: L.PolylineOptions };
const orig = proto._projectLatlngs;
proto._projectLatlngs = function (this: typeof proto, latlngs: unknown, result: L.Point[][], bounds?: L.Bounds) {
  const start = result.length;
  orig.call(this, latlngs, result, bounds);
  const d = this.options.offset;
  if (d) for (let i = start; i < result.length; i++) if (d[i - start]) result[i] = offsetRing(result[i], d[i - start]);
};

// ——— które szlaki idą wspólnie i po której stronie je rysować ———
const CELL = 0.00018; // ok. 20 m
const key = (la: number, lo: number) => `${Math.round(la / CELL)}:${Math.round(lo / (CELL * 1.5))}`;

interface Cells {
  set: Set<string>;
  dir: Map<string, [number, number]>;
}
function cellsOf(t: Trail): Cells {
  const set = new Set<string>();
  const dir = new Map<string, [number, number]>();
  for (const l of t.lines)
    for (let i = 0; i < l.length; i++) {
      const k = key(l[i][0], l[i][1]);
      set.add(k);
      if (!dir.has(k) && i + 1 < l.length) dir.set(k, [l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]]);
    }
  return { set, dir };
}

/** pas szlaku względem osi ścieżki (w szerokościach linii) i 0–1 dla każdego punktu: czy ten kawałek jest wspólny */
export type Lanes = Record<string, { lane: number; mask: number[][] }>;

export function layoutLanes(trails: Trail[]): Lanes {
  const out: Lanes = {};
  if (trails.length > 600) return out;
  const cells = trails.map(cellsOf);
  const idx = new Map<string, number[]>();
  cells.forEach((c, i) => c.set.forEach((k) => (idx.get(k) ?? idx.set(k, []).get(k)!).push(i)));
  // sąsiedzi = szlaki dzielące wyraźny kawałek drogi
  const shared = trails.map(() => new Map<number, { n: number; dot: number }>());
  idx.forEach((list, k) => {
    if (list.length < 2) return;
    for (const a of list)
      for (const b of list) {
        if (a === b) continue;
        const da = cells[a].dir.get(k);
        const db = cells[b].dir.get(k);
        const e = shared[a].get(b) ?? { n: 0, dot: 0 };
        e.n++;
        if (da && db) e.dot += Math.sign(da[0] * db[0] + da[1] * db[1] * 0.42);
        shared[a].set(b, e);
      }
  });
  const nb = shared.map((m, i) => [...m.entries()].filter(([, e]) => e.n >= 4 && e.n >= cells[i].set.size * 0.04));
  const ground: (number | null)[] = trails.map(() => null); // strona na ziemi
  const orient: number[] = trails.map(() => 1); // 1 = zgodnie z kierunkiem pierwszego sąsiada
  const SLOTS = [-0.5, 0.5, -1.5, 1.5, -2.5, 2.5, -3.5, 3.5];
  // najpierw szlaki z największą liczbą sąsiadów
  const order = trails.map((_, i) => i).sort((a, b) => nb[b].length - nb[a].length);
  for (const i of order) {
    if (!nb[i].length) continue;
    const placed = nb[i].filter(([j]) => ground[j] != null);
    if (placed.length) {
      const [j, e] = placed[0];
      orient[i] = orient[j] * (e.dot >= 0 ? 1 : -1);
    }
    const used = new Set(placed.map(([j]) => ground[j]));
    ground[i] = SLOTS.find((g) => !used.has(g)) ?? 0;
  }
  trails.forEach((t, i) => {
    if (ground[i] == null) return;
    const others = nb[i].map(([j]) => j);
    const mask = t.lines.map((l) => smooth(l.map((pt) => (others.some((j) => cells[j].set.has(key(pt[0], pt[1]))) ? 1 : 0))));
    out[t.id] = { lane: ground[i]! * orient[i], mask };
  });
  return out;
}

/** łagodne przejście między odcinkiem wspólnym a własnym (bez skoków linii) */
function smooth(m: number[]): number[] {
  const R = 3;
  const o = m.slice();
  for (let i = 0; i < m.length; i++) {
    if (m[i]) continue;
    let near = Infinity;
    for (let k = 1; k <= R; k++) if (m[i - k] === 1 || m[i + k] === 1) { near = k; break; }
    if (near <= R) o[i] = 1 - near / (R + 1);
  }
  return o;
}
