import L from 'leaflet';
import { useCalmStore } from '../store/calm';
import { useEffect, useMemo, useState } from 'react';
import { layoutLanes } from '../lib/trailLayout';
import { Circle, CircleMarker, LayersControl, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { originOf, useStore, type NearGroup } from '../store/store';
import { fmtDuration, fmtKm, haversine, type Line } from '../lib/geo';
import { poiSubtitle, type Poi } from '../lib/osm';
import { trailStat } from '../lib/stats';
import { bboxCenter, regionById, regionForPoint } from '../data/regions';
import { sheetInset } from './BottomSheet';
import { Diff } from './ui';

const GROUP_COLOR: Record<Poi['group'], string> = { food: '#b5541c', sight: '#6a3fa0', parking: '#1d5fc4', stay: '#0f7a6c' };
const PIN_GLYPH: Record<Poi['group'], string> = { food: '🍴', sight: '★', parking: 'P', stay: '⌂' };
const GROUP_OF: Record<Poi['group'], NearGroup> = { food: 'food', sight: 'sight', parking: 'parking', stay: 'stay' };

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const pin = (label: string, color: string, big = false, caption?: string) =>
  L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin${big ? ' big' : ''}" style="--c:${color}"><span>${label}</span></div>${caption ? `<div class="pin-cap">${esc(caption)}</div>` : ''}`,
    iconSize: big ? [34, 42] : [26, 32],
    iconAnchor: big ? [17, 40] : [13, 30],
  });

const gpsIcon = L.divIcon({ className: 'gps-wrap', html: '<div class="gps-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] });

/** Część mapy zasłonięta przez panele (górny pasek, panel na dole) */
function insets(map: L.Map) {
  const mobile = innerWidth < 900;
  const top = mobile ? (document.querySelector('.topbar') as HTMLElement | null)?.offsetHeight ?? 76 : 44;
  const bottom = mobile ? sheetInset + 20 : 20;
  const h = map.getSize().y;
  return { top, bottom: Math.min(bottom, h - top - 120) };
}

function fit(map: L.Map, pts: [number, number][]) {
  const i = insets(map);
  map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [24, i.top], paddingBottomRight: [24, i.bottom], maxZoom: 15 });
}

function flyVisible(map: L.Map, lat: number, lon: number, zoom: number) {
  // wyśrodkuj w odsłoniętej części mapy, a nie pod panelem
  const i = insets(map);
  const shift = (i.bottom - i.top) / 2;
  const p = map.project([lat, lon], zoom).add([0, shift]);
  map.flyTo(map.unproject(p, zoom), zoom, { duration: 0.6 });
}

function Focus() {
  const map = useMap();
  const focus = useStore((s) => s.focus);
  const trails = useStore((s) => s.trails);
  const sel = useStore((s) => s.selectedTrailId);
  useEffect(() => {
    if (!focus) return;
    if (focus.zoom === -1) {
      const t = trails.find((x) => x.id === sel);
      if (t) return fit(map, t.lines.flat() as [number, number][]);
    }
    flyVisible(map, focus.lat, focus.lon, focus.zoom && focus.zoom > 0 ? focus.zoom : map.getZoom());
  }, [focus?.t]);
  // po wyznaczeniu dojścia pokaż na mapie i szlak, i drogę do niego
  const approach = useStore((s) => s.approach);
  useEffect(() => {
    const t = trails.find((x) => x.id === sel);
    if (!t || !approach?.key.startsWith(t.id + '|')) return;
    fit(map, [...t.lines.flat(), ...approach.line] as [number, number][]);
  }, [approach?.key]);
  useEffect(() => {
    (window as unknown as { __gaMap: L.Map }).__gaMap = map; // do testów
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, []);
  return null;
}

/** Odległość punktu ekranu od łamanej (w pikselach) */
function pxDist(map: L.Map, p: L.Point, line: Line, b: L.LatLngBounds): number {
  let best = Infinity;
  let prev: L.Point | null = null;
  let prevIn = false;
  for (const ll of line) {
    const inB = b.contains(ll as [number, number]);
    const q = map.latLngToContainerPoint(ll as [number, number]);
    if (prev && (inB || prevIn)) best = Math.min(best, L.LineUtil.pointToSegmentDistance(p, prev, q));
    prev = q;
    prevIn = inB;
  }
  return best;
}

/** Dotknięcie mapy: szlak / miejsce pod palcem albo nowy punkt startowy */
function Clicks() {
  const map = useMap();
  useMapEvents({
    click(e) {
      const s = useStore.getState();
      if (s.picking) {
        s.setPicking(false);
        s.setTab('trails');
        s.setSheet('half');
        s.setMode('plan');
        s.setStart({ lat: e.latlng.lat, lon: e.latlng.lng, label: 'Punkt z mapy', kind: 'map' });
        return;
      }
      const tol = L.Browser.mobile ? 22 : 12; // palec jest grubszy niż kursor
      const p = e.containerPoint;
      const b = L.latLngBounds(map.containerPointToLatLng([p.x - 60, p.y - 60]), map.containerPointToLatLng([p.x + 60, p.y + 60]));
      const pinIds = new Set(s.pins.map((x) => x.id));
      const pois = [...s.pins, ...visiblePoisOf(s).filter((x) => !pinIds.has(x.id))]
        .map((x) => ({ x, d: p.distanceTo(map.latLngToContainerPoint([x.lat, x.lon])) }))
        .filter((h) => h.d <= tol)
        .sort((a, c) => a.d - c.d);
      const trails = s.trails
        .map((t) => ({ t, d: Math.min(...t.lines.map((l) => pxDist(map, p, l, b))) }))
        .filter((h) => h.d <= tol)
        .sort((a, c) => a.d - c.d);
      // nic nie wczytano w tym miejscu, a to góry → zaproponuj szukanie szlaków stąd
      const loaded = s.area && (s.area.kind === 'bbox' ? true : haversine(s.area.center, [e.latlng.lat, e.latlng.lng]) < (s.area.radiusM ?? 0));
      const offer = !trails.length && !pois.length && !loaded && !!regionForPoint(e.latlng.lat, e.latlng.lng) && !s.hike && s.mode !== 'viewer';

      // jedno trafienie – od razu otwórz szczegóły
      if (pois.length === 1 && !trails.length) return openPoi(pois[0].x);
      if (trails.length === 1 && !pois.length) return openTrail(trails[0].t.id);
      if (!trails.length && !pois.length && !offer) {
        s.setMapHits(null);
        return;
      }
      s.setMapHits({ lat: e.latlng.lat, lon: e.latlng.lng, trails: trails.slice(0, 6).map((h) => h.t.id), pois: pois.slice(0, 4).map((h) => h.x.id), offer, t: Date.now() });
    },
  });
  return null;
}

function openTrail(id: string) {
  const s = useStore.getState();
  s.setMapHits(null);
  s.setTab('trails');
  if (s.sheet === 'peek') s.setSheet('half');
  s.selectTrail(id, true);
}

function openPoi(p: Poi) {
  const s = useStore.getState();
  s.setMapHits(null);
  s.setTab('near');
  s.setNearGroup(s.pins.some((x) => x.id === p.id) && (s.nearGroup === 'pinned' || !s.pois.some((x) => x.id === p.id)) ? 'pinned' : GROUP_OF[p.group]);
  s.selectPoi(p.id, false);
  if (s.sheet === 'peek') s.setSheet('half');
}

function visiblePoisOf(s: ReturnType<typeof useStore.getState>): Poi[] {
  if (s.tab === 'near' && s.nearGroup === 'pinned') return [];
  if (s.tab === 'near') return s.pois.filter((p) => p.group === s.nearGroup || p.kind === 'Schronisko').slice(0, 800);
  // przy szlakach: schroniska zawsze, a wybrane miejsce też
  return s.pois.filter((p) => p.kind === 'Schronisko').slice(0, 300);
}

/** Dymek po dotknięciu miejsca, w którym jest kilka szlaków */
function HitsPopup() {
  const hits = useStore((s) => s.mapHits);
  const trails = useStore((s) => s.trails);
  const pois = useStore((s) => s.pois);
  const profiles = useStore((s) => s.profiles);
  if (!hits) return null;
  const ts = hits.trails.map((id) => trails.find((t) => t.id === id)).filter(Boolean) as typeof trails;
  const ps = hits.pois.map((id) => pois.find((p) => p.id === id)).filter(Boolean) as Poi[];
  return (
    <Popup position={[hits.lat, hits.lon]} eventHandlers={{ remove: () => useStore.getState().mapHits?.t === hits.t && useStore.getState().setMapHits(null) }} className="hits-pop" closeButton={false} autoPanPaddingTopLeft={[20, 100]} key={hits.t}>
      <div className="hits">
        {ts.length > 1 && <p className="hits-h">Tu przebiega{ts.length < 5 ? 'ją' : ''} {ts.length} szlak{ts.length < 5 ? 'i' : 'ów'} – wybierz:</p>}
        {ts.map((t) => {
          const st = trailStat(t, null, profiles[t.id]);
          return (
            <button key={t.id} className="hit" onClick={() => openTrail(t.id)}>
              <i className="hit-sw" style={{ background: t.color }} />
              <span>
                <b>{t.name}</b>
                <small>
                  {fmtKm(t.lengthM)} · {st.approx ? '~' : ''}
                  {fmtDuration(st.minutes)}
                </small>
              </span>
              <Diff d={st.diff} />
            </button>
          );
        })}
        {ps.map((p) => (
          <button key={p.id} className="hit" onClick={() => openPoi(p)}>
            <i className="hit-dot" style={{ background: GROUP_COLOR[p.group] }} />
            <span>
              <b>{p.name}</b>
              <small>{poiSubtitle(p)}</small>
            </span>
          </button>
        ))}
        {hits.offer && (
          <>
            <p className="hits-h">Tu nie mam jeszcze wczytanych szlaków.</p>
            <button
              className="primary hit-go"
              onClick={() => {
                const s = useStore.getState();
                s.setMapHits(null);
                s.setMode('plan');
                s.setTab('trails');
                s.setStart({ lat: hits.lat, lon: hits.lon, label: 'Punkt z mapy', kind: 'map' });
                if (s.sheet === 'peek') s.setSheet('half');
              }}
            >
              Pokaż szlaki w okolicy tego miejsca
            </button>
          </>
        )}
      </div>
    </Popup>
  );
}

function GpsMarker() {
  const gps = useStore((st) => st.gps);
  if (!gps) return null;
  return (
    <>
      <Circle center={[gps.lat, gps.lon]} radius={gps.acc} interactive={false} pathOptions={{ color: '#1d5fc4', weight: 1, fillOpacity: 0.08 }} />
      <Marker position={[gps.lat, gps.lon]} icon={gpsIcon} interactive={false} />
    </>
  );
}

function HikeTrack() {
  const track = useStore((st) => st.hike?.track);
  const line: Line | null = useMemo(() => (track ? track.map((p) => [p[0], p[1]] as [number, number]) : null), [track]);
  return line && line.length > 1 ? <Polyline positions={line} interactive={false} pathOptions={{ color: '#111', weight: 3, dashArray: '6 6' }} /> : null;
}

/** Grubość linii zależna od przybliżenia */
function useZoomWidth(): number {
  const [z, setZ] = useState(13);
  const map = useMapEvents({ zoomend: () => setZ(map.getZoom()) });
  useEffect(() => setZ(map.getZoom()), []);
  return z <= 10 ? 2.5 : z <= 11 ? 3 : z <= 12 ? 3.5 : z <= 13 ? 4.5 : z <= 14 ? 5 : 6;
}

const BASE_KEY = 'ga-base-v2';
const OVER_KEY = 'ga-waymarked';
const savedBase = () => {
  // bez internetu – mapa turystyczna, bo to ją zapisują paczki offline
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'topo';
  try {
    return localStorage.getItem(BASE_KEY) || 'ulice';
  } catch {
    return 'ulice';
  }
};
const savedOverlay = () => {
  try {
    return localStorage.getItem(OVER_KEY) === '1';
  } catch {
    return false;
  }
};
function RememberLayers() {
  // zapamiętujemy tylko wybór użytkownika, nie dodanie warstwy przy starcie mapy
  const [since] = useState(() => Date.now());
  const user = () => Date.now() - since > 1500;
  useMapEvents({
    baselayerchange: (e) => {
      if (!user()) return;
      try {
        localStorage.setItem(BASE_KEY, e.name === 'Mapa turystyczna' ? 'topo' : 'ulice');
      } catch {
        /* */
      }
    },
    overlayadd: () => user() && localStorage.setItem(OVER_KEY, '1'),
    overlayremove: () => user() && localStorage.setItem(OVER_KEY, '0'),
  });
  return null;
}

/** Szlaki: obwódka + kolor, wspólne odcinki obok siebie */
function TrailLines() {
  const trails = useStore((s) => s.trails);
  const selId = useStore((s) => s.selectedTrailId);
  const hits = useStore((s) => s.mapHits);
  const approach = useStore((s) => s.approach);
  const w = useZoomWidth();
  const lanes = useMemo(() => layoutLanes(trails), [trails]);
  const selected = trails.find((t) => t.id === selId);
  const hl = new Set(hits?.trails ?? []);
  const col = (c: string) => (c === '#ffffff' || c === '#fff' ? '#f4f4f4' : c);
  const others = trails.filter((t) => t.id !== selId);
  const step = w >= 4.5 ? w + 1.5 : 0; // przy dalekim widoku nie rozsuwamy
  const offs = useMemo(() => {
    const o: Record<string, number[][] | undefined> = {};
    for (const [id, l] of Object.entries(lanes)) if (step) o[id] = l.mask.map((m) => m.map((v) => v * l.lane * step));
    return o;
  }, [lanes, step]);
  const off = (id: string) => offs[id];
  const k = (id: string) => (offs[id] ? id + ':' + step : id);
  return (
    <>
      {others.map((t) => (
        <Polyline key={'c' + k(t.id)} offset={off(t.id)} positions={t.lines} interactive={false} pathOptions={{ color: '#1b2420', weight: w + (hl.has(t.id) ? 6 : 3), opacity: selected ? 0.15 : 0.55, lineCap: 'butt', lineJoin: 'round' }} />
      ))}
      {others.map((t) => (
        <Polyline key={'l' + k(t.id)} offset={off(t.id)} positions={t.lines} interactive={false} pathOptions={{ color: col(t.color), weight: hl.has(t.id) ? w + 3 : w, opacity: selected ? 0.35 : 1, lineCap: 'butt', lineJoin: 'round' }} />
      ))}
      {selected && approach?.key.startsWith(selected.id + '|') && (
        <>
          <Polyline positions={approach.line} interactive={false} pathOptions={{ color: '#fff', weight: 7, opacity: 0.9 }} />
          <Polyline positions={approach.line} interactive={false} pathOptions={{ color: '#ef7d16', weight: 4, dashArray: approach.straight ? '2 8' : '8 6' }} />
        </>
      )}
      {selected && (
        <>
          <Polyline positions={selected.lines} interactive={false} pathOptions={{ color: '#1b2420', weight: w + 9, opacity: 0.35 }} />
          <Polyline positions={selected.lines} interactive={false} pathOptions={{ color: '#fff', weight: w + 6 }} />
          <Polyline positions={selected.lines} interactive={false} pathOptions={{ color: col(selected.color) === '#f4f4f4' ? '#888' : selected.color, weight: w + 2 }} />
          <Marker position={selected.main[0]} icon={pin('A', '#1d2a24')} interactive={false} />
          <Marker position={selected.main[selected.main.length - 1]} icon={pin('B', '#1d2a24')} interactive={false} />
        </>
      )}
    </>
  );
}

/** Przyciski na mapie: moja pozycja */
function Fabs() {
  const map = useMap();
  const gps = useStore((s) => s.gps);
  if (!gps) return null;
  return (
    <div className="fabs" ref={(el) => { if (el) { L.DomEvent.disableClickPropagation(el); L.DomEvent.disableScrollPropagation(el); } }}>
      <button className="fab" aria-label="Pokaż moją pozycję" onClick={() => flyVisible(map, gps.lat, gps.lon, Math.max(15, map.getZoom()))}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
        </svg>
      </button>
    </div>
  );
}

export default function MapView() {
  const s = useCalmStore();
  const origin = originOf(s);
  const region = regionById(s.regionId);
  const initial: [number, number] = s.start ? [s.start.lat, s.start.lon] : s.gps ? [s.gps.lat, s.gps.lon] : region ? bboxCenter(region.bbox) : [49.3, 19.95];
  const selPoi = s.pois.find((p) => p.id === s.selectedPoiId) ?? s.pins.find((p) => p.id === s.selectedPoiId);
  const visiblePois = useMemo(() => visiblePoisOf(s), [s.pois, s.tab, s.nearGroup]);
  const base = savedBase();

  return (
    <MapContainer center={initial} zoom={region && !s.start ? 11 : 13} className={'map' + (s.picking ? ' picking' : '')} preferCanvas zoomControl={false} attributionControl>
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked={base !== 'topo'} name="Mapa ulic">
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} attribution="© OpenStreetMap" className="tiles-osm" />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer checked={base === 'topo'} name="Mapa turystyczna">
          <TileLayer url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png" maxZoom={17} attribution='© OpenStreetMap, SRTM | © OpenTopoMap (CC-BY-SA)' />
        </LayersControl.BaseLayer>
        <LayersControl.Overlay checked={savedOverlay()} name="Wszystkie szlaki PTTK (tło)">
          <TileLayer url="https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png" opacity={0.45} attribution="© waymarkedtrails.org" />
        </LayersControl.Overlay>
      </LayersControl>
      <Focus />
      <Clicks />
      <Fabs />
      <RememberLayers />

      <TrailLines />
      {s.overlay && (
        <>
          {s.overlay.lines.map((l, i) => (
            <Polyline key={'ov' + i} positions={l} interactive={false} pathOptions={{ color: s.overlay!.color ?? '#6a3fa0', weight: 5, opacity: 0.8 }} />
          ))}
          {s.overlay.track && s.overlay.track.length > 1 && <Polyline positions={s.overlay.track} interactive={false} pathOptions={{ color: '#111', weight: 3, dashArray: '6 6' }} />}
        </>
      )}
      <HikeTrack />

      {visiblePois.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lon]}
          interactive={false}
          radius={p.kind === 'Schronisko' ? 8 : 6}
          pathOptions={{ color: '#fff', weight: 2, fillColor: GROUP_COLOR[p.group], fillOpacity: 0.95 }}
        />
      ))}
      {s.pins.map((p) =>
        p.id === s.selectedPoiId || (s.start && Math.abs(s.start.lat - p.lat) < 1e-6 && Math.abs(s.start.lon - p.lon) < 1e-6) ? null : (
          <Marker key={'pin' + p.id} position={[p.lat, p.lon]} icon={pin(PIN_GLYPH[p.group], GROUP_COLOR[p.group], false, p.name)} interactive={false} zIndexOffset={500} />
        ),
      )}
      {selPoi && <Marker position={[selPoi.lat, selPoi.lon]} icon={pin('•', GROUP_COLOR[selPoi.group], true)} interactive={false} />}

      {s.start && s.start.kind !== 'region' && <Marker position={[s.start.lat, s.start.lon]} icon={pin(s.start.kind === 'parking' ? 'P' : 'S', '#d7261e', true, s.start.kind === 'gps' || s.start.kind === 'map' ? undefined : s.start.label)} interactive={false} zIndexOffset={800} />}
      <GpsMarker />
      {s.area?.kind === 'around' && origin && !s.hike && (
        <Circle center={s.area.center} radius={s.area.radiusM!} interactive={false} pathOptions={{ color: '#1d2a24', weight: 1.5, dashArray: '4 6', fill: false }} />
      )}
      <HitsPopup />
    </MapContainer>
  );
}
