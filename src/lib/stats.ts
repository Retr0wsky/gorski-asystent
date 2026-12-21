import { PARK_FEES, isPaidNow, type ParkFee } from '../data/parks';
import { regionForPoint } from '../data/regions';
import { haversine, project, type LatLon } from './geo';
import { difficulty, estimateMinutes, type Difficulty, type Poi, type Profile, type Trail } from './osm';

export interface TrailStat {
  trail: Trail;
  entryDist: number | null; // odległość od punktu startowego do szlaku (m)
  entryPoint: LatLon | null;
  minutes: number;
  approx: boolean; // czas bez danych wysokości
  diff: Difficulty;
  profile?: Profile;
  fees: ParkFee[];
  paidNow: boolean;
}

export function trailStat(t: Trail, origin: LatLon | null, profile?: Profile): TrailStat {
  const mid = t.main[Math.floor(t.main.length / 2)];
  const pace = regionForPoint(mid[0], mid[1])?.pace ?? 1;
  const pr = origin ? project(origin, t.main) : null;
  const fees = t.parks.map((m) => PARK_FEES.find((p) => p.match === m)!).filter(Boolean);
  return {
    trail: t,
    entryDist: pr ? pr.dist : null,
    entryPoint: pr ? pr.point : null,
    minutes: estimateMinutes(t.lengthM, profile?.ascent, profile?.descent, pace),
    approx: !profile,
    diff: difficulty(t.lengthM, t.sac, profile?.ascent, profile?.max),
    profile,
    fees,
    paidNow: fees.some((f) => isPaidNow(f)),
  };
}

/** Miejsca w pobliżu linii szlaku (m) */
export function poisNearLine(pois: Poi[], line: LatLon[], maxM: number, groups: Poi['group'][]): { poi: Poi; dist: number; along: number }[] {
  return pois
    .filter((p) => groups.includes(p.group))
    .map((p) => {
      const pr = project([p.lat, p.lon], line);
      return { poi: p, dist: pr.dist, along: pr.along };
    })
    .filter((x) => x.dist <= maxM)
    .sort((a, b) => a.along - b.along);
}

export function poisNearPoint(pois: Poi[], pt: LatLon, maxM: number, groups: Poi['group'][]) {
  return pois
    .filter((p) => groups.includes(p.group))
    .map((p) => ({ poi: p, dist: haversine(pt, [p.lat, p.lon]) }))
    .filter((x) => x.dist <= maxM)
    .sort((a, b) => a.dist - b.dist);
}

export const mapsLink = (lat: number, lon: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
export const osmLink = (id: string) => `https://www.openstreetmap.org/${id.replace('rel/', 'relation/')}`;
