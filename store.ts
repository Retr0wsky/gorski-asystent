import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { bboxCenter, nearestRegion, regionById, regionForPoint } from '../data/regions';
import { db, uid, type Visit } from '../lib/db';
import { bboxAround, haversine, lineLength, project, simplify, type LatLon, type Line } from '../lib/geo';
import type { Fix } from '../lib/gps';
import { walkRoute, type Approach } from '../lib/route';
import { OutsideMountains, setOverpassStatus, estimateMinutes, areaKey, loadAreaData, loadPois, loadProfile, loadProfiles, type Area, type ParkArea, type Poi, type Profile, type Trail } from '../lib/osm';

export type Mode = 'live' | 'plan' | 'viewer';
export type Tab = 'trails' | 'near' | 'history' | 'more';
export type NearGroup = 'food' | 'sight' | 'parking' | 'stay' | 'pinned';
export type Snap = 'peek' | 'half' | 'full';
export interface MapHits {
  lat: number;
  lon: number;
  trails: string[];
  pois: string[];
  /** w tym miejscu nie ma wczytanych danych – zaproponuj szukanie stąd */
  offer: boolean;
  t: number;
}

export interface StartPoint {
  lat: number;
  lon: number;
  label: string;
  kind: 'gps' | 'place' | 'parking' | 'stay' | 'region' | 'map';
}

export interface Hike {
  visitId: string;
  trailId: string;
  trailName: string;
  color: string;
  line: Line;
  sStart: number;
  sTarget: number;
  totalM: number;
  startedAt: number;
  track: [number, number, number][];
  walkedM: number;
  doneM: number;
  progress: number;
  maxProgress: number;
  offTrailM: number;
  etaMin: number;
  finished: boolean;
  ascent?: number;
  descent?: number;
}

export interface Filters {
  maxKm: number; // 0 = bez limitu
  diff: number[]; // dozwolone poziomy
  freeOnly: boolean;
}

interface State {
  mode: Mode;
  regionId: string | null;
  start: StartPoint | null;
  radiusKm: number;
  gps: Fix | null;
  gpsError: string | null;
  area: Area | null;
  loading: string | null;
  error: string | null;
  fromCache: boolean;
  trails: Trail[];
  pois: Poi[];
  parks: ParkArea[];
  profiles: Record<string, Profile>;
  selectedTrailId: string | null;
  selectedPoiId: string | null;
  tab: Tab;
  nearGroup: NearGroup;
  /** wysokość wysuwanego panelu (telefon) */
  sheet: Snap;
  /** okno „Skąd startujesz?” */
  startOpen: boolean;
  /** to, co jest pod palcem po dotknięciu mapy */
  mapHits: MapHits | null;
  filters: Filters;
  hike: Hike | null;
  /** pozycja na mapie do której przewinąć */
  focus: { lat: number; lon: number; zoom?: number; t: number } | null;
  /** tryb wskazywania punktu startowego na mapie */
  picking: boolean;
  setPicking: (b: boolean) => void;
  /** dodatkowa warstwa na mapie (np. trasa z historii) */
  overlay: { lines: Line[]; track?: Line; color?: string; label: string } | null;
  /** dla jakiego obszaru wczytano parkingi i noclegi */
  startPoisFor: string | null;
  ensureStartPois: () => Promise<void>;
  /** informacja o źródle danych */
  dataInfo: string | null;
  /** jesteś poza pasmami górskimi – najbliższe pasmo */
  outside: { id: string; name: string; km: number } | null;
  /** dojście od punktu startowego do wybranego szlaku */
  approach: (Approach & { key: string }) | null;
  loadApproach: (trailId: string) => Promise<void>;
  setOverlay: (o: State['overlay']) => void;
  // ——— akcje ———
  setMode: (m: Mode) => void;
  setRegion: (id: string | null) => void;
  setStart: (s: StartPoint | null) => void;
  setRadius: (km: number) => void;
  setGps: (f: Fix | null, err?: string | null) => void;
  loadArea: (force?: boolean) => Promise<void>;
  ensureProfile: (trailId: string) => Promise<void>;
  selectTrail: (id: string | null, focus?: boolean) => void;
  selectPoi: (id: string | null, focus?: boolean) => void;
  setTab: (t: Tab) => void;
  setNearGroup: (g: NearGroup) => void;
  setSheet: (s: Snap) => void;
  setStartOpen: (b: boolean) => void;
  setMapHits: (h: MapHits | null) => void;
  /** podgląd sesji: true = pokazuję to, co ogląda gospodarz; false = przeglądam sam */
  viewerFollow: boolean;
  setViewerFollow: (b: boolean) => void;
  /** miejsca przypięte do planu dnia (widać je też w podglądzie sesji) */
  pins: Poi[];
  togglePin: (p: Poi) => void;
  setFilters: (f: Partial<Filters>) => void;
  setFocus: (lat: number, lon: number, zoom?: number) => void;
  startHike: (trail: Trail, reverse?: boolean) => Promise<void>;
  stopHike: (completed: boolean) => Promise<void>;
}

/** Punkt, od którego liczymy odległości (start: parking/hotel/GPS) */
export function originOf(s: Pick<State, 'mode' | 'start' | 'gps'>): LatLon | null {
  if (s.start && s.start.kind !== 'region') return [s.start.lat, s.start.lon];
  if (s.mode === 'live' && s.gps) return [s.gps.lat, s.gps.lon];
  // całe pasmo bez konkretnego punktu – brak punktu odniesienia dla odległości
  return null;
}

const needsStartPois = (s: Pick<State, 'tab' | 'nearGroup' | 'selectedTrailId' | 'startOpen'>) =>
  !!s.selectedTrailId || s.startOpen || (s.tab === 'near' && (s.nearGroup === 'parking' || s.nearGroup === 'stay'));

let loadSeq = 0;

/** zapisane ustawienia tego urządzenia (przywracane po wyjściu z podglądu) */
let ownSaved: Record<string, unknown> = (() => {
  try {
    return JSON.parse(localStorage.getItem('gorski-asystent') || '{}').state ?? { mode: 'live' };
  } catch {
    return { mode: 'live' };
  }
})();
export const ownSettings = () => ownSaved;
let lastSave = 0;

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      mode: 'live',
      regionId: null,
      start: null,
      radiusKm: 6,
      gps: null,
      gpsError: null,
      area: null,
      loading: null,
      error: null,
      fromCache: false,
      trails: [],
      pois: [],
      parks: [],
      profiles: {},
      selectedTrailId: null,
      selectedPoiId: null,
      tab: 'trails',
      nearGroup: 'food',
      sheet: 'half',
      startOpen: false,
      mapHits: null,
      viewerFollow: true,
      setViewerFollow: (viewerFollow) => set({ viewerFollow }),
      pins: [],
      togglePin: (p) => {
        const has = get().pins.some((x) => x.id === p.id);
        if (has && get().nearGroup === 'pinned' && get().selectedPoiId === p.id) set({ selectedPoiId: null });
        set({ pins: has ? get().pins.filter((x) => x.id !== p.id) : [...get().pins, { id: p.id, lat: p.lat, lon: p.lon, name: p.name, group: p.group, kind: p.kind, tags: p.tags }] });
      },
      filters: { maxKm: 0, diff: [1, 2, 3, 4], freeOnly: false },
      hike: null,
      focus: null,
      picking: false,
      setPicking: (picking) => set({ picking }),
      overlay: null,
      setOverlay: (overlay) => set({ overlay }),
      approach: null,
      startPoisFor: null,
      dataInfo: null,
      outside: null,
      loadApproach: async (trailId) => {
        const s = get();
        const t = s.trails.find((x) => x.id === trailId);
        const o = originOf(s);
        if (!t || !o) {
          set({ approach: null });
          return;
        }
        const pr = project(o, t.main);
        const key = `${trailId}|${o[0].toFixed(4)},${o[1].toFixed(4)}`;
        if (s.approach?.key === key) return;
        if (pr.dist < 40 || pr.dist > 20000) {
          set({ approach: null });
          return;
        }
        const a = await walkRoute(o, pr.point);
        if (get().selectedTrailId === trailId) set({ approach: { ...a, key } });
      },

      setMode: (mode) => {
        set({ mode, selectedTrailId: null, selectedPoiId: null });
        if (mode === 'live') {
          set({ start: null, regionId: null, area: null });
        }
      },
      setRegion: (id) => {
        const r = regionById(id);
        set({ regionId: id, mode: 'plan', selectedTrailId: null, selectedPoiId: null });
        if (r) {
          const [lat, lon] = bboxCenter(r.bbox);
          set({ start: { lat, lon, label: r.name, kind: 'region' }, area: null });
          get().setFocus(lat, lon, 11);
          get().loadArea(true);
        }
      },
      setStart: (s) => {
        const prev = get().start;
        set({ start: s });
        if (s) {
          const r = regionForPoint(s.lat, s.lon);
          if (r && s.kind !== 'region') set({ regionId: r.id });
          get().setFocus(s.lat, s.lon, 14);
          // przeładuj dane, jeśli punkt jest daleko od obecnego obszaru
          const a = get().area;
          const far = !a || haversine(a.center, [s.lat, s.lon]) > (a.radiusM ?? 4000) * 0.5 || prev?.kind === 'region';
          if (far && s.kind !== 'parking') get().loadArea(true);
        }
      },
      setRadius: (km) => {
        set({ radiusKm: km });
        get().loadArea(true);
      },
      setGps: (gps, err = null) => {
        const first = !get().gps;
        set({ gps, gpsError: err });
        if (!gps) return;
        const s = get();
        // pierwszy odczyt GPS w trybie „na żywo” – pokaż mapę wokół mnie
        if (first && s.mode === 'live' && !s.start) s.setFocus(gps.lat, gps.lon, 13);
        if (s.mode === 'live' && !s.start) {
          const a = s.area;
          if (!a || (a.kind === 'around' && haversine(a.center, [gps.lat, gps.lon]) > (a.radiusM ?? 5000) * 0.4)) s.loadArea();
        }
        if (s.hike) updateHike(gps);
      },

      loadArea: async (force = false) => {
        const s = get();
        const r = regionById(s.regionId);
        let area: Area | null = null;
        if (s.start?.kind === 'region' && r) {
          area = { kind: 'bbox', bbox: r.bbox, center: bboxCenter(r.bbox) };
        } else {
          const o = originOf(s);
          if (!o) return;
          const radiusM = s.radiusKm * 1000;
          area = { kind: 'around', center: o, radiusM, bbox: bboxAround(o, radiusM) };
        }
        if (!force && s.area && JSON.stringify(s.area) === JSON.stringify(area)) return;
        const seq = ++loadSeq;
        set({ area, loading: 'Wczytuję dane…', error: null, startPoisFor: null, outside: null });
        try {
          const d = await loadAreaData(area, s.start?.kind === 'region' ? s.regionId : null, (msg) => seq === loadSeq && set({ loading: msg }));
          if (seq !== loadSeq) return;
          set({ parks: d.parks, trails: d.trails, dataInfo: d.source === 'pliki' ? `Dane szlaków z ${d.builtAt?.slice(0, 10)}` : null });
          if (d.complete) {
            set({ pois: d.pois, loading: null, startPoisFor: areaKey(area) });
          } else {
            set({ loading: 'Wczytuję schroniska, knajpy i atrakcje…' });
            const pois = await loadPois(area, 'main').catch(() => {
              set({ error: 'Nie udało się wczytać knajp i atrakcji (serwer map przeciążony). Ponowię za chwilę…' });
              setTimeout(() => {
                if (seq !== loadSeq) return;
                loadPois(area, 'main')
                  .then((p) => seq === loadSeq && set({ pois: [...p, ...get().pois.filter((x) => x.group === 'parking' || x.group === 'stay')], error: null }))
                  .catch(() => seq === loadSeq && set({ error: 'Nie udało się wczytać knajp i atrakcji. Kliknij „Ponów”.' }));
              }, 20000);
              return [] as Poi[];
            });
            if (seq !== loadSeq) return;
            set({ pois, loading: null });
            if (needsStartPois(get())) get().ensureStartPois();
          }
          // profile wysokości 10 najbliższych szlaków – zbiorczo, w tle
          const o = originOf(get()) ?? area.center;
          const near = d.trails
            .map((t) => ({ t, d: project(o, t.main).dist }))
            .sort((a, b) => a.d - b.d)
            .slice(0, 10)
            .map((x) => x.t)
            .filter((t) => !get().profiles[t.id]);
          if (near.length) {
            const prof = await loadProfiles(near);
            if (seq === loadSeq) set({ profiles: { ...get().profiles, ...prof } });
          }
        } catch (e) {
          if (seq !== loadSeq) return;
          if (e instanceof OutsideMountains) {
            const n = nearestRegion(area.center[0], area.center[1]);
            set({ loading: null, trails: [], pois: [], parks: [], outside: n ? { id: n.region.id, name: n.region.name, km: Math.round(n.km) } : null });
            return;
          }
          set({ loading: null, error: navigator.onLine ? 'Serwery map na żywo nie odpowiadają. W górach aplikacja korzysta z gotowych danych pasm – wybierz pasmo w trybie Planowanie albo spróbuj za chwilę.' : 'Brak internetu – nie ma zapisanych danych dla tego obszaru.' });
        }
      },

      /** Parkingi i noclegi – dopiero gdy potrzebne (zakładka Start, szczegóły szlaku) */
      ensureStartPois: async () => {
        const a = get().area;
        if (!a) return;
        const key = areaKey(a);
        if (get().startPoisFor === key) return;
        set({ startPoisFor: key });
        try {
          const extra = await loadPois(a, 'start');
          if (get().area && areaKey(get().area!) === key) {
            const keep = get().pois.filter((p) => p.group !== 'parking' && p.group !== 'stay');
            const ids = new Set(keep.map((p) => p.id));
            set({ pois: [...keep, ...extra.filter((p) => !ids.has(p.id))] });
          }
        } catch {
          if (get().startPoisFor === key) set({ startPoisFor: null });
        }
      },

      ensureProfile: async (id) => {
        if (get().profiles[id]) return;
        const t = get().trails.find((x) => x.id === id);
        if (!t) return;
        try {
          const p = await loadProfile(t);
          set({ profiles: { ...get().profiles, [id]: p } });
        } catch {
          /* bez profilu */
        }
      },

      selectTrail: (id, focus = true) => {
        set({ selectedTrailId: id, selectedPoiId: null });
        if (id) {
          get().ensureStartPois();
          get().ensureProfile(id);
          if (focus) {
            const t = get().trails.find((x) => x.id === id);
            if (t) {
              const mid = t.main[Math.floor(t.main.length / 2)];
              get().setFocus(mid[0], mid[1], -1); // -1 = dopasuj do szlaku
            }
          }
        }
      },
      selectPoi: (id, focus = true) => {
        set({ selectedPoiId: id });
        const p = get().pois.find((x) => x.id === id);
        if (p && focus) get().setFocus(p.lat, p.lon, 16);
      },
      setTab: (tab) => {
        set({ tab, mapHits: null });
        if (needsStartPois(get())) get().ensureStartPois();
      },
      setNearGroup: (nearGroup) => {
        set({ nearGroup, selectedPoiId: null });
        if (needsStartPois(get())) get().ensureStartPois();
      },
      setSheet: (sheet) => set({ sheet }),
      setStartOpen: (startOpen) => {
        set({ startOpen });
        if (startOpen) get().ensureStartPois();
      },
      setMapHits: (mapHits) => set({ mapHits }),
      setFilters: (f) => set({ filters: { ...get().filters, ...f } }),
      setFocus: (lat, lon, zoom) => set({ focus: { lat, lon, zoom, t: Date.now() } }),

      startHike: async (trail, reverse) => {
        const s = get();
        const line = trail.main;
        const L = lineLength(line);
        const pos = s.gps ? ([s.gps.lat, s.gps.lon] as LatLon) : originOf(s);
        // punkt wejścia na szlak = rzut pozycji; cel = dalszy koniec (albo odwrotnie)
        const sStart = pos ? project(pos, line).along : 0;
        let sTarget = sStart < L / 2 ? L : 0;
        if (reverse) sTarget = sTarget === L ? 0 : L;
        if (trail.roundtrip) sTarget = sStart < L / 2 ? L : 0;
        const totalM = Math.max(1, Math.abs(sTarget - sStart));
        const prof = s.profiles[trail.id];
        const share = totalM / Math.max(1, L);
        const visit: Visit = {
          id: uid(),
          type: 'trail',
          refId: trail.id,
          name: trail.name,
          color: trail.color,
          regionId: s.regionId ?? undefined,
          startedAt: Date.now(),
          plannedM: totalM,
          walkedM: 0,
          progress: 0,
          track: [],
          geometry: [simplify(line, 2)],
        };
        await db.visits.put(visit);
        set({
          hike: {
            visitId: visit.id,
            trailId: trail.id,
            trailName: trail.name,
            color: trail.color,
            line,
            sStart,
            sTarget,
            totalM,
            startedAt: Date.now(),
            track: [],
            walkedM: 0,
            doneM: 0,
            progress: 0,
            maxProgress: 0,
            offTrailM: 0,
            etaMin: estimateMinutes(totalM, prof ? prof.ascent * share : undefined, prof ? prof.descent * share : undefined),
            finished: false,
            ascent: prof ? prof.ascent * share : undefined,
            descent: prof ? prof.descent * share : undefined,
          },
          selectedTrailId: trail.id,
          mode: s.mode === 'viewer' ? 'live' : s.mode,
        });
        if (s.gps) updateHike(s.gps);
      },

      stopHike: async (completed) => {
        const h = get().hike;
        if (!h) return;
        await db.visits.update(h.visitId, {
          endedAt: Date.now(),
          walkedM: h.walkedM,
          progress: completed ? Math.max(h.maxProgress, 1) : h.maxProgress,
          track: h.track,
          completed,
        });
        set({ hike: null });
      },
    }),
    {
      name: 'gorski-asystent',
      // w podglądzie cudzej sesji nie nadpisujemy własnych ustawień tego urządzenia
      partialize: (s) => {
        if (s.mode === 'viewer') return ownSaved;
        ownSaved = { mode: s.mode, regionId: s.regionId, start: s.start, radiusKm: s.radiusKm, filters: s.filters, hike: s.hike, pins: s.pins };
        return ownSaved;
      },
    },
  ),
);

function updateHike(f: Fix) {
  const s = useStore.getState();
  const h = s.hike;
  if (!h) return;
  const p: LatLon = [f.lat, f.lon];
  const track = h.track;
  const last = track[track.length - 1];
  let walkedM = h.walkedM;
  let newTrack = track;
  if (f.acc <= 60) {
    const d = last ? haversine([last[0], last[1]], p) : Infinity;
    if (!last || d >= Math.max(8, f.acc * 0.5)) {
      if (last && d < 500) walkedM += d; // odrzuć skoki GPS
      newTrack = track.concat([[+f.lat.toFixed(6), +f.lon.toFixed(6), f.ts]]);
    }
  }
  const pr = project(p, h.line);
  const dir = h.sTarget >= h.sStart ? 1 : -1;
  const doneM = Math.max(0, Math.min(h.totalM, (pr.along - h.sStart) * dir));
  const progress = doneM / h.totalM;
  const remaining = h.totalM - doneM;
  const elapsedMin = (Date.now() - h.startedAt) / 60000;
  const share = remaining / h.totalM;
  let etaMin = estimateMinutes(remaining, h.ascent != null ? h.ascent * share : undefined, h.descent != null ? h.descent * share : undefined);
  if (elapsedMin > 15 && doneM > 800) etaMin = (remaining / doneM) * elapsedMin * 0.6 + etaMin * 0.4;
  const finished = remaining < 60 && pr.dist < 80;
  const next: Hike = {
    ...h,
    track: newTrack,
    walkedM,
    doneM: finished ? h.totalM : doneM,
    progress: finished ? 1 : progress,
    maxProgress: Math.max(h.maxProgress, finished ? 1 : progress),
    offTrailM: pr.dist,
    etaMin,
    finished: h.finished || finished,
  };
  useStore.setState({ hike: next });
  if (Date.now() - lastSave > 20000) {
    lastSave = Date.now();
    db.visits.update(h.visitId, { walkedM, progress: next.maxProgress, track: newTrack }).catch(() => {});
  }
}

// komunikat „próbuję innego serwera” w pasku ładowania
setOverpassStatus((msg) => {
  if (useStore.getState().loading) useStore.setState({ loading: msg });
});
