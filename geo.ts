export type LatLon = [number, number];
export type Line = LatLon[];

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LatLon, b: LatLon): number {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function lineLength(line: Line): number {
  let d = 0;
  for (let i = 1; i < line.length; i++) d += haversine(line[i - 1], line[i]);
  return d;
}

/** Łączy odcinki (np. drogi z relacji OSM) w możliwie długie ciągłe linie. */
export function stitch(parts: Line[], tolM = 25): Line[] {
  const pool = parts.filter((p) => p.length >= 2).map((p) => p.slice());
  const out: Line[] = [];
  while (pool.length) {
    let cur = pool.shift()!;
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        const head = cur[0];
        const tail = cur[cur.length - 1];
        if (haversine(tail, p[0]) < tolM) cur = cur.concat(p.slice(1));
        else if (haversine(tail, p[p.length - 1]) < tolM) cur = cur.concat(p.slice().reverse().slice(1));
        else if (haversine(head, p[p.length - 1]) < tolM) cur = p.concat(cur.slice(1));
        else if (haversine(head, p[0]) < tolM) cur = p.slice().reverse().concat(cur.slice(1));
        else continue;
        pool.splice(i, 1);
        changed = true;
        break;
      }
    }
    out.push(cur);
  }
  // najdłuższa linia pierwsza
  return out.sort((a, b) => lineLength(b) - lineLength(a));
}

/**
 * Skleja odcinki w kolejności członków relacji OSM (tak jak przebiega szlak),
 * odwracając je w razie potrzeby. Pozostałe kawałki dokleja zachłannie.
 */
export function chainJoin(parts: Line[], tolM = 60): Line[] {
  const chains: Line[] = [];
  let cur: Line | null = null;
  let single = false; // czy cur to dopiero pierwszy odcinek (można go jeszcze odwrócić)
  for (const p of parts) {
    if (p.length < 2) continue;
    if (!cur) {
      cur = p.slice();
      single = true;
      continue;
    }
    const end = cur[cur.length - 1];
    const d0 = haversine(end, p[0]);
    const d1 = haversine(end, p[p.length - 1]);
    if (Math.min(d0, d1) <= tolM) {
      cur = cur.concat((d1 < d0 ? p.slice().reverse() : p).slice(1));
      single = false;
      continue;
    }
    if (single) {
      const start = cur[0];
      const s0 = haversine(start, p[0]);
      const s1 = haversine(start, p[p.length - 1]);
      if (Math.min(s0, s1) <= tolM) {
        cur.reverse();
        cur = cur.concat((s1 < s0 ? p.slice().reverse() : p).slice(1));
        single = false;
        continue;
      }
    }
    chains.push(cur);
    cur = p.slice();
    single = true;
  }
  if (cur) chains.push(cur);
  return stitch(chains, tolM);
}

/** Upraszczanie linii (Douglas-Peucker, tolerancja w metrach – przybliżenie płaskie). */
export function simplify(line: Line, tolM = 8): Line {
  if (line.length < 3) return line;
  const lat0 = rad(line[0][0]);
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const pts = line.map(([la, lo]) => [lo * kx, la * ky]);
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    const [x1, y1] = pts[s];
    const [x2, y2] = pts[e];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1e-9;
    for (let i = s + 1; i < e; i++) {
      const [x, y] = pts[i];
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
      const d = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolM && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

export interface Projection {
  /** odległość punktu od linii (m) */
  dist: number;
  /** pozycja wzdłuż linii od początku (m) */
  along: number;
  point: LatLon;
}

/** Rzutuje punkt na linię, zwraca najbliższy punkt i dystans wzdłuż linii. */
export function project(p: LatLon, line: Line): Projection {
  let best: Projection = { dist: Infinity, along: 0, point: line[0] };
  let acc = 0;
  const kx = 111320 * Math.cos(rad(p[0]));
  const ky = 110540;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const ax = (a[1] - p[1]) * kx;
    const ay = (a[0] - p[0]) * ky;
    const bx = (b[1] - p[1]) * kx;
    const by = (b[0] - p[0]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const segLen = Math.sqrt(len2);
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const d = Math.hypot(cx, cy);
    if (d < best.dist) {
      best = { dist: d, along: acc + t * segLen, point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
    }
    acc += segLen;
  }
  return best;
}

/** Punkt na linii w zadanej odległości od początku. */
export function pointAt(line: Line, along: number): LatLon {
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const seg = haversine(line[i - 1], line[i]);
    if (acc + seg >= along) {
      const t = seg ? (along - acc) / seg : 0;
      const a = line[i - 1];
      const b = line[i];
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    acc += seg;
  }
  return line[line.length - 1];
}

/** Wycinek linii między dwiema pozycjami (m). */
export function sliceLine(line: Line, from: number, to: number): Line {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const out: Line = [pointAt(line, a)];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    acc += haversine(line[i - 1], line[i]);
    if (acc > a && acc < b) out.push(line[i]);
  }
  out.push(pointAt(line, b));
  return from <= to ? out : out.reverse();
}

/** Punkty co `step` metrów (do profilu wysokości). */
export function sample(line: Line, maxPoints = 100): LatLon[] {
  const L = lineLength(line);
  if (L === 0) return [line[0]];
  const n = Math.max(2, Math.min(maxPoints, Math.ceil(L / 50)));
  const out: LatLon[] = [];
  for (let i = 0; i < n; i++) out.push(pointAt(line, (L * i) / (n - 1)));
  return out;
}

export function bboxOf(lines: Line[]): [number, number, number, number] {
  let s = 90, w = 180, n = -90, e = -180;
  for (const l of lines)
    for (const [la, lo] of l) {
      if (la < s) s = la;
      if (la > n) n = la;
      if (lo < w) w = lo;
      if (lo > e) e = lo;
    }
  return [s, w, n, e];
}

/** Ray casting – działa na zbiorze segmentów zamkniętych pierścieni (bez sklejania). */
export function pointInRings(p: LatLon, rings: Line[]): boolean {
  let inside = false;
  const [y, x] = p;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i];
      const [yj, xj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Rozszerza bbox o metry */
export function bboxAround(p: LatLon, radiusM: number): [number, number, number, number] {
  const dLat = radiusM / 110540;
  const dLon = radiusM / (111320 * Math.cos(rad(p[0])));
  return [p[0] - dLat, p[1] - dLon, p[0] + dLat, p[1] + dLon];
}

export const fmtKm = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`);

export function fmtDuration(min: number): string {
  if (!isFinite(min)) return '–';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}
