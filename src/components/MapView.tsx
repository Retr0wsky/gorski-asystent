import L from 'leaflet';
import { useCalmStore } from '../store/calm';
import { useEffect, useMemo } from 'react';
import { Circle, CircleMarker, LayersControl, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { originOf, useStore } from '../store/store';
import type { Line } from '../lib/geo';
import type { Poi } from '../lib/osm';
import { bboxCenter, regionById } from '../data/regions';

const GROUP_COLOR: Record<Poi['group'], string> = { food: '#b5541c', sight: '#6a3fa0', parking: '#1d5fc4', stay: '#0f7a6c' };

export const pin = (label: string, color: string, big = false) =>
  L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin${big ? ' big' : ''}" style="--c:${color}"><span>${label}</span></div>`,
    iconSize: big ? [34, 42] : [26, 32],
    iconAnchor: big ? [17, 40] : [13, 30],
  });

const gpsIcon = L.divIcon({ className: 'gps-wrap', html: '<div class="gps-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] });

function Focus() {
  const map = useMap();
  const focus = useStore((s) => s.focus);
  const trails = useStore((s) => s.trails);
  const sel = useStore((s) => s.selectedTrailId);
  const mapBig = useStore((s) => s.mapBig);
  useEffect(() => {
    if (!focus) return;
    if (focus.zoom === -1) {
      const t = trails.find((x) => x.id === sel);
      if (t) {
        map.fitBounds(L.latLngBounds(t.lines.flat() as [number, number][]), { padding: [30, 30], maxZoom: 15 });
        return;
      }
    }
    map.flyTo([focus.lat, focus.lon], focus.zoom && focus.zoom > 0 ? focus.zoom : map.getZoom(), { duration: 0.6 });
  }, [focus?.t]);
  // po wyznaczeniu dojścia pokaż na mapie i szlak, i drogę do niego
  const approach = useStore((s) => s.approach);
  useEffect(() => {
    const t = trails.find((x) => x.id === sel);
    if (!t || !approach?.key.startsWith(t.id + '|')) return;
    map.fitBounds(L.latLngBounds([...t.lines.flat(), ...approach.line] as [number, number][]), { padding: [30, 30], maxZoom: 15 });
  }, [approach?.key]);
  useEffect(() => {
    const id = setTimeout(() => map.invalidateSize(), 250);
    return () => clearTimeout(id);
  }, [mapBig]);
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, []);
  return null;
}

function Clicks() {
  const picking = useStore((s) => s.picking);
  useMapEvents({
    click(e) {
      if (!picking) return;
      const s = useStore.getState();
      s.setPicking(false);
      s.setMapBig(false); // wróć do panelu z listą szlaków
      s.setTab('trails');
      s.setStart({ lat: e.latlng.lat, lon: e.latlng.lng, label: 'Punkt z mapy', kind: 'map' });
    },
  });
  return null;
}

/** Pozycja GPS – jedyna część mapy odświeżana przy każdym odczycie */
function GpsMarker() {
  const gps = useStore((st) => st.gps);
  if (!gps) return null;
  return (
    <>
      <Circle center={[gps.lat, gps.lon]} radius={gps.acc} pathOptions={{ color: '#1d5fc4', weight: 1, fillOpacity: 0.08 }} />
      <Marker position={[gps.lat, gps.lon]} icon={gpsIcon} />
    </>
  );
}

function HikeTrack() {
  const track = useStore((st) => st.hike?.track);
  const line: Line | null = useMemo(() => (track ? track.map((p) => [p[0], p[1]] as [number, number]) : null), [track]);
  return line && line.length > 1 ? <Polyline positions={line} pathOptions={{ color: '#111', weight: 3, dashArray: '6 6' }} /> : null;
}

export default function MapView() {
  const s = useCalmStore();
  const origin = originOf(s);
  const region = regionById(s.regionId);
  const initial: [number, number] = s.start ? [s.start.lat, s.start.lon] : s.gps ? [s.gps.lat, s.gps.lon] : region ? bboxCenter(region.bbox) : [49.3, 19.95];
  const selected = s.trails.find((t) => t.id === s.selectedTrailId);
  const selPoi = s.pois.find((p) => p.id === s.selectedPoiId);

  const visiblePois = useMemo(() => {
    const groups: Poi['group'][] =
      s.tab === 'food' ? ['food'] : s.tab === 'sights' ? ['sight'] : s.tab === 'start' ? ['parking', 'stay'] : s.tab === 'trails' ? ['food'] : [];
    let list = s.pois.filter((p) => groups.includes(p.group) || p.kind === 'Schronisko');
    if (s.tab === 'trails') list = list.filter((p) => p.kind === 'Schronisko');
    return list.slice(0, 600);
  }, [s.pois, s.tab]);


  return (
    <MapContainer center={initial} zoom={region && !s.start ? 11 : 13} className={'map' + (s.picking ? ' picking' : '')} preferCanvas zoomControl={false}>
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Mapa turystyczna (OpenTopoMap)">
          <TileLayer url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png" maxZoom={17} attribution='© OpenStreetMap, SRTM | styl © OpenTopoMap (CC-BY-SA)' />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Mapa ulic (OSM)">
          <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} attribution="© OpenStreetMap" />
        </LayersControl.BaseLayer>
        <LayersControl.Overlay checked name="Znakowane szlaki (Waymarked Trails)">
          <TileLayer url="https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png" opacity={0.6} attribution="© waymarkedtrails.org" />
        </LayersControl.Overlay>
      </LayersControl>
      <Focus />
      <Clicks />

      {s.trails.map((t) =>
        t.id === s.selectedTrailId ? null : (
          <Polyline
            key={t.id}
            positions={t.lines}
            pathOptions={{ color: t.color, weight: 4, opacity: selected ? 0.35 : 0.75 }}
            eventHandlers={{
              click: () => {
                if (s.picking) return;
                s.selectTrail(t.id, false);
                s.setTab('trails');
              },
            }}
          >
            <Tooltip sticky>{t.name}</Tooltip>
          </Polyline>
        ),
      )}
      {selected && s.approach?.key.startsWith(selected.id + '|') && (
        <Polyline positions={s.approach.line} pathOptions={{ color: '#ef7d16', weight: 4, dashArray: s.approach.straight ? '2 8' : '8 6' }}>
          <Tooltip sticky>Dojście do szlaku</Tooltip>
        </Polyline>
      )}
      {selected && (
        <>
          <Polyline positions={selected.lines} pathOptions={{ color: '#fff', weight: 10, opacity: 0.95 }} />
          <Polyline positions={selected.lines} pathOptions={{ color: selected.color, weight: 6 }} />
          <Marker position={selected.main[0]} icon={pin('A', '#1d2a24')} />
          <Marker position={selected.main[selected.main.length - 1]} icon={pin('B', '#1d2a24')} />
        </>
      )}
      {s.overlay && (
        <>
          {s.overlay.lines.map((l, i) => (
            <Polyline key={'ov' + i} positions={l} pathOptions={{ color: s.overlay!.color ?? '#6a3fa0', weight: 5, opacity: 0.8 }} />
          ))}
          {s.overlay.track && s.overlay.track.length > 1 && <Polyline positions={s.overlay.track} pathOptions={{ color: '#111', weight: 3, dashArray: '6 6' }} />}
        </>
      )}
      <HikeTrack />

      {visiblePois.map((p) => (
        <CircleMarker
          key={p.id}
          center={[p.lat, p.lon]}
          radius={p.kind === 'Schronisko' ? 8 : 6}
          pathOptions={{ color: '#fff', weight: 2, fillColor: GROUP_COLOR[p.group], fillOpacity: 0.95 }}
          eventHandlers={{
            click: () => {
              if (s.picking) return;
              s.selectPoi(p.id, false);
              s.setTab(p.group === 'food' ? 'food' : p.group === 'sight' ? 'sights' : 'start');
            },
          }}
        >
          <Tooltip>{p.name}</Tooltip>
        </CircleMarker>
      ))}
      {selPoi && <Marker position={[selPoi.lat, selPoi.lon]} icon={pin('•', GROUP_COLOR[selPoi.group], true)} />}

      {s.start && s.start.kind !== 'region' && (
        <Marker position={[s.start.lat, s.start.lon]} icon={pin(s.start.kind === 'parking' ? 'P' : 'S', '#d7261e', true)}>
          <Tooltip>Start: {s.start.label}</Tooltip>
        </Marker>
      )}
      <GpsMarker />
      {s.area?.kind === 'around' && origin && !s.hike && (
        <Circle center={s.area.center} radius={s.area.radiusM!} pathOptions={{ color: '#1d2a24', weight: 1, dashArray: '4 6', fill: false }} />
      )}
    </MapContainer>
  );
}
