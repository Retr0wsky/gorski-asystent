// Prawdziwe dojście pieszo (ścieżkami i drogami) od punktu startowego do wejścia na szlak.
// Silnik tras Valhalla (serwer FOSSGIS – ten sam, którego używa openstreetmap.org).
import { cached } from './db';
import { haversine, type LatLon, type Line } from './geo';

export interface Approach {
  line: Line;
  distM: number;
  minutes: number;
  /** true = linia prosta (brak trasy z serwera) */
  straight: boolean;
}

const VALHALLA = 'https://valhalla1.openstreetmap.de/route';

/** Dekodowanie polyline (precyzja 6 – format Valhalli) */
function decode(str: string, precision = 6): Line {
  const f = 10 ** precision;
  const out: Line = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, res = 0, b: number;
      do {
        b = str.charCodeAt(i++) - 63;
        res |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (k === 0) lat += d;
      else lon += d;
    }
    out.push([lat / f, lon / f]);
  }
  return out;
}

export async function walkRoute(from: LatLon, to: LatLon): Promise<Approach> {
  const key = `walk:${from.map((v) => v.toFixed(4)).join(',')}>${to.map((v) => v.toFixed(4)).join(',')}`;
  try {
    const { data } = await cached(key, 30 * 86400000, async () => {
      const q = {
        locations: [
          { lat: from[0], lon: from[1] },
          { lat: to[0], lon: to[1] },
        ],
        costing: 'pedestrian',
        costing_options: { pedestrian: { max_hiking_difficulty: 6 } },
        directions_type: 'none',
      };
      const r = await fetch(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(q))}`);
      if (!r.ok) throw new Error('route ' + r.status);
      const j = await r.json();
      const leg = j.trip?.legs?.[0];
      if (!leg?.shape) throw new Error('brak trasy');
      return { line: decode(leg.shape), distM: j.trip.summary.length * 1000, minutes: j.trip.summary.time / 60, straight: false } as Approach;
    });
    return data as Approach;
  } catch {
    const d = haversine(from, to);
    return { line: [from, to], distM: d, minutes: ((d * 1.3) / 1000 / 4) * 60, straight: true };
  }
}
