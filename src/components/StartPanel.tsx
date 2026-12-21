import { useCalmStore } from '../store/calm';
import { useMemo, useState } from 'react';
import { originOf, useStore, type StartPoint } from '../store/store';
import { geocode, poiSubtitle, type GeoResult, type Poi } from '../lib/osm';
import { fmtKm, haversine } from '../lib/geo';
import { regionById } from '../data/regions';
import { OfflinePacks } from './OfflineButton';
import { storageInfo } from '../lib/offline';
import { useEffect } from 'react';

const KIND_LABEL: Record<StartPoint['kind'], string> = {
  gps: 'lokalizacja GPS',
  place: 'wybrane miejsce',
  parking: 'parking (tu zostawiasz auto)',
  stay: 'nocleg',
  region: 'całe pasmo',
  map: 'punkt z mapy',
};

export default function StartPanel({ onPickRegion }: { onPickRegion: () => void }) {
  const s = useCalmStore();
  const origin = originOf(s);
  const [q, setQ] = useState('');
  const [res, setRes] = useState<GeoResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState<'parking' | 'stay'>('parking');

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    setErr(null);
    try {
      setRes(await geocode(q.trim()));
    } catch {
      setErr('Wyszukiwarka adresów nie odpowiada. Spróbuj za chwilę.');
    }
    setBusy(false);
  };

  const near = useMemo(() => {
    if (!origin) return [];
    return s.pois
      .filter((p) => p.group === show)
      .map((p) => ({ p, d: haversine(origin, [p.lat, p.lon]) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 40);
  }, [s.pois, show, origin?.[0], origin?.[1]]);

  const [storage, setStorage] = useState<string | null>(null);
  useEffect(() => {
    storageInfo().then(setStorage);
  }, []);
  const choose = (p: Poi) => s.setStart({ lat: p.lat, lon: p.lon, label: p.name, kind: p.group === 'parking' ? 'parking' : 'stay' });

  return (
    <div className="panel-inner">
      <section className="box current">
        <h3>Punkt startowy</h3>
        {s.start ? (
          <p>
            <b>{s.start.label}</b> <small className="muted">({KIND_LABEL[s.start.kind]})</small>
          </p>
        ) : s.mode === 'live' ? (
          <p>
            <b>Twoja lokalizacja GPS</b>{' '}
            <small className="muted">{s.gps ? `dokładność ±${Math.round(s.gps.acc)} m` : s.gpsError ?? 'szukam sygnału…'}</small>
          </p>
        ) : (
          <p className="muted">Nie wybrano. Wpisz miejscowość, ulicę lub hotel, wybierz pasmo albo wskaż punkt na mapie.</p>
        )}
        <div className="row wrap">
          <button onClick={() => s.setMode('live')} className={s.mode === 'live' && !s.start ? 'on' : ''}>
            Użyj GPS
          </button>
          <button onClick={() => { s.setPicking(true); s.setMapBig(true); }}>Wskaż na mapie</button>
          <button onClick={onPickRegion}>{regionById(s.regionId)?.name ?? 'Wybierz pasmo'}</button>
          {s.start && s.mode === 'live' && <button onClick={() => s.setStart(null)}>Wróć do GPS</button>}
        </div>
        <label className="row">
          <span>Promień wyszukiwania</span>
          <select value={s.radiusKm} onChange={(e) => s.setRadius(+e.target.value)} disabled={s.start?.kind === 'region'}>
            {[3, 6, 10, 15, 25].map((k) => (
              <option key={k} value={k}>
                {k} km
              </option>
            ))}
          </select>
        </label>
      </section>

      <form className="box" onSubmit={search}>
        <h3>Szukaj miejsca startu</h3>
        <div className="row">
          <input className="search" placeholder="np. Zakopane Krupówki, Karpacz, Hotel Kasprowy…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="primary" disabled={busy}>
            {busy ? '…' : 'Szukaj'}
          </button>
        </div>
        {err && <p className="error">{err}</p>}
        {res && (
          <ul className="mini">
            {!res.length && <li className="muted">Nic nie znaleziono.</li>}
            {res.map((r, i) => (
              <li key={i}>
                <button
                  className="linkish"
                  type="button"
                  onClick={() => {
                    s.setMode('plan');
                    s.setStart({ lat: r.lat, lon: r.lon, label: r.short, kind: 'place' });
                    setRes(null);
                    setQ('');
                  }}
                >
                  <b>{r.short}</b> <small className="muted">{r.label}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>

      <section className="box">
        <div className="row spread">
          <h3>W okolicy</h3>
          <div className="seg">
            <button className={show === 'parking' ? 'on' : ''} onClick={() => setShow('parking')}>
              Parkingi
            </button>
            <button className={show === 'stay' ? 'on' : ''} onClick={() => setShow('stay')}>
              Noclegi
            </button>
          </div>
        </div>
        <p className="muted">
          {show === 'parking' ? 'Zostaw auto na parkingu – trasa i odległości będą liczone od niego.' : 'Hotel lub pensjonat jako punkt startowy dnia.'}
        </p>
        {!origin && <p className="muted">Najpierw wybierz punkt lub włącz GPS.</p>}
        <ul className="mini">
          {near.map(({ p, d }) => (
            <li key={p.id}>
              <span>
                <b>{p.name}</b>
                <small className="muted">
                  {' '}
                  · {poiSubtitle(p)} · {fmtKm(d)}
                  {p.tags.fee === 'yes' ? ' · płatny' : p.tags.fee === 'no' ? ' · bezpłatny' : ''}
                </small>
              </span>
              <button className="small" onClick={() => choose(p)}>
                {s.start?.label === p.name ? '✓ start' : 'Start stąd'}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="box">
        <h3>Mapy offline</h3>
        <OfflinePacks />
        {storage && <small className="muted">Pamięć aplikacji: {storage}</small>}
        <p className="hint">Szlaki, schroniska i atrakcje z ostatnio przeglądanych obszarów też są zapisane w telefonie i działają bez zasięgu.</p>
      </section>
    </div>
  );
}
