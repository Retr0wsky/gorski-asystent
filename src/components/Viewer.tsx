import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet';
import { forgetViewer, joinSession, requestPhoto, requestPhotos, useViewer, type Snapshot } from '../lib/share';
import { useStore } from '../store/store';
import { fmtDuration, fmtKm } from '../lib/geo';
import { Progress, Stat, Swatch } from './ui';
import { Lightbox } from './Photos';
import { pin } from './MapView';
import { cloudUrl, normalizeDbUrl, setCloudUrl } from '../lib/cloud';

const gpsIcon = L.divIcon({ className: 'gps-wrap', html: '<div class="gps-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] });

function Follow({ snap, follow }: { snap: Snapshot; follow: boolean }) {
  const map = useMap();
  const [first, setFirst] = useState(true);
  useEffect(() => {
    const p = snap.gps ?? snap.start;
    if (!p) return;
    if (first) {
      if (snap.trail) map.fitBounds(L.latLngBounds(snap.trail.lines.flat() as [number, number][]), { padding: [20, 20], maxZoom: 15 });
      else map.setView([p.lat, p.lon], 14);
      setFirst(false);
    } else if (follow && snap.gps) map.panTo([snap.gps.lat, snap.gps.lon]);
  }, [snap.ts]);
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, []);
  return null;
}

export default function Viewer() {
  const v = useViewer();
  const setMode = useStore((s) => s.setMode);
  const params = new URLSearchParams(location.search);
  const [code, setCode] = useState(v.code || params.get('sesja') || '');
  const [pwd, setPwd] = useState('');
  const [follow, setFollow] = useState(true);
  const [openVisit, setOpenVisit] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [dbUrl, setDbUrl] = useState('');
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 20000);
    return () => clearInterval(id);
  }, []);

  const exit = () => {
    forgetViewer();
    if (params.has('sesja')) history.replaceState(null, '', location.pathname);
    setMode('live');
  };

  if (!v.snap) {
    return (
      <div className="viewer-join">
        <form
          className="join-card"
          onSubmit={(e) => {
            e.preventDefault();
            if (dbUrl.trim()) {
              const n = normalizeDbUrl(dbUrl);
              if (n) setCloudUrl(n);
            }
            joinSession(code, pwd);
          }}
        >
          <h1>Podgląd wycieczki</h1>
          <p className="muted">Wpisz kod sesji i hasło, które dostałeś od osoby w górach.</p>
          <label className="field">
            <span>Kod sesji</span>
            <input className="mono big" id="join-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" />
          </label>
          <label className="field">
            <span>Hasło</span>
            <input type="password" id="join-password" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="current-password" />
          </label>
          {!cloudUrl() && (
            <details>
              <summary className="muted small">Sesja w chmurze (Firebase)?</summary>
              <label className="field">
                <span>Adres bazy</span>
                <input id="join-db" value={dbUrl} onChange={(e) => setDbUrl(e.target.value)} placeholder="https://…firebasedatabase.app" />
              </label>
            </details>
          )}
          <button className="primary" disabled={!code || !pwd || v.status === 'connecting'}>
            {v.status === 'connecting' ? 'Łączę…' : 'Połącz'}
          </button>
          {v.message && <p className={v.status === 'denied' ? 'error' : 'warn-t'}>{v.message}</p>}
          <button type="button" className="linkish" onClick={exit}>
            ← Przejdź do pełnej aplikacji
          </button>
        </form>
      </div>
    );
  }

  const s = v.snap;
  const age = Math.round((Date.now() - (s.gps?.ts ?? s.ts)) / 60000);
  const updAge = Math.round((Date.now() - s.ts) / 60000);
  const fresh = updAge < 3;
  const visit = s.history.find((x) => x.id === openVisit);
  const photos = openVisit ? v.photos[openVisit] : undefined;

  return (
    <div className="viewer">
      <header className="v-head">
        <div>
          <b>Podgląd · {v.code}</b>
          <small className={'status s-' + (fresh ? 'on' : 'error')}>
            {fresh ? 'na żywo' : `ostatnia aktualizacja ${updAge < 60 ? updAge + ' min' : Math.round(updAge / 60) + ' h'} temu – telefon może być bez zasięgu`}
          </small>
        </div>
        <button onClick={exit}>Rozłącz</button>
      </header>
      {v.message && !fresh && <p className="warn-t pad">{v.message}</p>}
      <div className="v-map">
        <MapContainer center={[49.3, 19.95]} zoom={13} className="map" zoomControl={false}>
          <TileLayer url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png" maxZoom={17} attribution="© OpenStreetMap, © OpenTopoMap" />
          <TileLayer url="https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png" opacity={0.5} />
          <Follow snap={s} follow={follow} />
          {s.trail?.lines.map((l, i) => (
            <Polyline key={i} positions={l} pathOptions={{ color: s.trail!.color, weight: 6 }} />
          ))}
          {s.hike && s.hike.track.length > 1 && <Polyline positions={s.hike.track} pathOptions={{ color: '#111', weight: 3, dashArray: '6 6' }} />}
          {s.start && s.start.kind !== 'region' && <Marker position={[s.start.lat, s.start.lon]} icon={pin(s.start.kind === 'parking' ? 'P' : 'S', '#d7261e', true)} />}
          {s.gps && (
            <>
              <Circle center={[s.gps.lat, s.gps.lon]} radius={s.gps.acc} pathOptions={{ color: '#1d5fc4', weight: 1, fillOpacity: 0.08 }} />
              <Marker position={[s.gps.lat, s.gps.lon]} icon={gpsIcon} />
            </>
          )}
        </MapContainer>
        <label className="follow">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> śledź pozycję
        </label>
      </div>
      <div className="v-body">
        {s.hike ? (
          <section className="box">
            <div className="title-row">
              <Swatch color={s.hike.color} />
              <h2>{s.hike.trailName}</h2>
              <b className="pct">{Math.round(s.hike.progress * 100)}%</b>
            </div>
            <Progress value={s.hike.progress} color={s.hike.color} />
            <div className="stats">
              <Stat label={`z ${fmtKm(s.hike.totalM)}`} value={fmtKm(s.hike.doneM)} />
              <Stat label="zostało (szac.)" value={fmtDuration(s.hike.etaMin)} />
              <Stat label="przebyte wg GPS" value={fmtKm(s.hike.walkedM)} />
              <Stat label="w drodze" value={fmtDuration((Date.now() - s.hike.startedAt) / 60000)} />
            </div>
            {s.hike.finished && <p className="ok">Cel osiągnięty!</p>}
            {s.hike.offTrailM > 80 && <p className="warn-t">Poza szlakiem ({fmtKm(s.hike.offTrailM)})</p>}
          </section>
        ) : (
          <section className="box">
            <h2>{s.trail ? `Planuje: ${s.trail.name}` : 'Brak aktywnego przejścia'}</h2>
            <p className="muted">
              {s.region ? `Pasmo: ${s.region}. ` : ''}
              {s.start ? `Start: ${s.start.label}.` : ''}
            </p>
          </section>
        )}
        <p className="muted small">
          {s.gps ? `Pozycja sprzed ${age < 1 ? 'chwili' : age + ' min'} · dokładność ±${Math.round(s.gps.acc)} m` : 'Pozycja GPS nie jest udostępniana.'}
        </p>

        <section className="box">
          <h3>Historia</h3>
          {!s.history.length && <p className="muted">Brak wpisów.</p>}
          <ul className="list">
            {s.history.map((h) => (
              <li key={h.id}>
                <button
                  className="item"
                  onClick={() => {
                    setOpenVisit(openVisit === h.id ? null : h.id);
                    if (h.photos) requestPhotos(h.id);
                  }}
                >
                  {h.type === 'trail' ? <Swatch color={h.color ?? '#777'} /> : <span className="dot g-sight" />}
                  <div className="item-main">
                    <strong>{h.name}</strong>
                    <small>
                      {new Date(h.startedAt).toLocaleDateString('pl-PL')}
                      {h.walkedM ? ` · ${fmtKm(h.walkedM)}` : ''}
                      {h.type === 'trail' && h.progress != null ? ` · ${Math.round(h.progress * 100)}%` : ''}
                      {h.photos ? ` · zdjęć: ${h.photos}` : ''}
                    </small>
                  </div>
                </button>
                {visit?.id === h.id && h.photos > 0 && (
                  <div className="photos">
                    {!photos && <p className="muted">Wczytuję zdjęcia…</p>}
                    {photos?.map((p) => (
                      <button
                        key={p.id}
                        className="ph"
                        onClick={() => {
                          setPhoto(p.id);
                          if (!v.full[p.id]) requestPhoto(p.id);
                        }}
                      >
                        <img src={p.thumb} alt="" />
                      </button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
      {photo && <Lightbox src={v.full[photo] ?? Object.values(v.photos).flat().find((p) => p.id === photo)?.thumb} onClose={() => setPhoto(null)} />}
    </div>
  );
}
