import { useMemo, useState } from 'react';
import { useCalmStore } from '../store/calm';
import { originOf, useStore, type StartPoint } from '../store/store';
import { geocode, poiSubtitle, type GeoResult, type Poi } from '../lib/osm';
import { fmtKm, haversine } from '../lib/geo';
import { GROUPS, REGIONS, regionById } from '../data/regions';
import { RadiusSlider } from './AreaControls';
import { IC, Icon, Sheet } from './ui';

const KIND_LABEL: Record<StartPoint['kind'], string> = {
  gps: 'lokalizacja GPS',
  place: 'wybrane miejsce',
  parking: 'parking – tu zostawiasz auto',
  stay: 'nocleg',
  region: 'całe pasmo',
  map: 'punkt z mapy',
};

/** Pasek u góry: gdzie jestem / skąd startuję – dotknięcie otwiera wybór */
export function LocationChip() {
  const mode = useStore((s) => s.mode);
  const start = useStore((s) => s.start);
  const hasGps = useStore((s) => !!s.gps);
  const gpsError = useStore((s) => s.gpsError);
  const regionId = useStore((s) => s.regionId);
  const radius = useStore((s) => s.radiusKm);
  const open = useStore((s) => s.setStartOpen);
  const region = regionById(regionId);

  let title: string;
  let sub: string;
  let icon = IC.pin;
  if (start && start.kind !== 'region') {
    title = start.label;
    sub = `${KIND_LABEL[start.kind]} · ${radius} km wokół`;
    if (start.kind === 'parking') icon = IC.car;
  } else if (start?.kind === 'region') {
    title = start.label;
    sub = 'całe pasmo';
    icon = IC.mountain;
  } else if (mode === 'live') {
    icon = IC.gps;
    title = 'Moja lokalizacja';
    sub = hasGps ? `${region ? region.name + ' · ' : ''}${radius} km wokół` : gpsError ? 'GPS niedostępny – dotknij, żeby wybrać miejsce' : 'szukam sygnału GPS…';
  } else {
    title = 'Skąd startujesz?';
    sub = 'wybierz pasmo, miejscowość lub GPS';
  }

  return (
    <button className={'loc-chip' + (mode === 'live' && !start ? ' live' : '')} onClick={() => open(true)}>
      <span className="loc-ic">
        <Icon d={icon} />
      </span>
      <span className="loc-txt">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      <span className="loc-change">Zmień</span>
    </button>
  );
}

/** Okno wyboru punktu startowego – wszystko w jednym miejscu */
export function StartSheet() {
  const s = useCalmStore();
  const close = () => s.setStartOpen(false);
  const origin = originOf(s);
  const [step, setStep] = useState<'main' | 'regions'>('main');
  const [q, setQ] = useState('');
  const [res, setRes] = useState<GeoResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState<'parking' | 'stay'>('parking');
  const current = regionById(s.regionId);
  const [group, setGroup] = useState(current?.group ?? 'karpaty');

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
      .slice(0, 25);
  }, [s.pois, show, origin?.[0], origin?.[1]]);

  const done = () => {
    s.setTab('trails');
    s.setSheet('half');
    close();
  };
  const choose = (p: Poi) => {
    s.setMode('plan');
    s.setStart({ lat: p.lat, lon: p.lon, label: p.name, kind: p.group === 'parking' ? 'parking' : 'stay' });
    done();
  };

  if (step === 'regions')
    return (
      <Sheet title="Wybierz pasmo" onClose={close} onBack={() => setStep('main')}>
        <div className="chips">
          {GROUPS.map((g) => (
            <button key={g.id} className={'chip-btn' + (group === g.id ? ' on' : '')} onClick={() => setGroup(g.id)}>
              {g.name}
            </button>
          ))}
        </div>
        <ul className="regions">
          {REGIONS.filter((r) => r.group === group).map((r) => (
            <li key={r.id}>
              <button
                className={'region' + (r.id === s.regionId && s.start?.kind === 'region' ? ' on' : '')}
                onClick={() => {
                  s.setRegion(r.id);
                  done();
                }}
              >
                <strong>{r.name}</strong>
                <small>{r.note}</small>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    );

  const liveOn = s.mode === 'live' && !s.start;
  return (
    <Sheet title="Skąd startujesz?" onClose={close}>
      <div className="big-opts">
        <button
          className={'big-opt' + (liveOn ? ' on' : '')}
          onClick={() => {
            s.setMode('live');
            done();
          }}
        >
          <Icon d={IC.gps} size={26} />
          <b>Moja lokalizacja</b>
          <small>{liveOn && s.gps ? `GPS ±${Math.round(s.gps.acc)} m` : 'na żywo, z GPS'}</small>
        </button>
        <button className={'big-opt' + (s.start?.kind === 'region' ? ' on' : '')} onClick={() => setStep('regions')}>
          <Icon d={IC.mountain} size={26} />
          <b>Pasmo górskie</b>
          <small>{s.start?.kind === 'region' ? s.start.label : 'Tatry, Karkonosze…'}</small>
        </button>
        <button
          className={'big-opt' + (s.start?.kind === 'map' ? ' on' : '')}
          onClick={() => {
            s.setPicking(true);
            s.setSheet('peek');
            close();
          }}
        >
          <Icon d={IC.tap} size={26} />
          <b>Wskaż na mapie</b>
          <small>dotknij dowolnego miejsca</small>
        </button>
      </div>

      <form className="searchbox" onSubmit={search}>
        <Icon d={IC.search} size={20} />
        <input placeholder="Miejscowość, ulica, hotel… np. Karpacz" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
        <button className="primary small" disabled={busy || q.trim().length < 2}>
          {busy ? '…' : 'Szukaj'}
        </button>
      </form>
      {err && <p className="error">{err}</p>}
      {res && (
        <ul className="rows">
          {!res.length && <li className="muted pad-s">Nic nie znaleziono.</li>}
          {res.map((r, i) => (
            <li key={i}>
              <button
                className="row-btn"
                onClick={() => {
                  s.setMode('plan');
                  s.setStart({ lat: r.lat, lon: r.lon, label: r.short, kind: 'place' });
                  done();
                }}
              >
                <Icon d={IC.pin} size={18} />
                <span>
                  <b>{r.short}</b>
                  <small>{r.label}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {s.start?.kind !== 'region' && (origin || s.mode === 'live') && (
        <section className="card">
          <RadiusSlider />
        </section>
      )}

      {origin && (
        <section className="card">
          <div className="row spread">
            <h3>Start z parkingu lub noclegu</h3>
          </div>
          <div className="chips">
            <button className={'chip-btn' + (show === 'parking' ? ' on' : '')} onClick={() => setShow('parking')}>
              <Icon d={IC.car} size={16} /> Parkingi
            </button>
            <button className={'chip-btn' + (show === 'stay' ? ' on' : '')} onClick={() => setShow('stay')}>
              <Icon d={IC.bed} size={16} /> Noclegi
            </button>
          </div>
          <p className="hint">{show === 'parking' ? 'Zostaw auto – odległości i dojście do szlaków będą liczone od parkingu.' : 'Hotel lub pensjonat jako punkt startowy dnia.'}</p>
          <ul className="rows">
            {!near.length && <li className="muted pad-s">{s.loading ? 'Wczytuję…' : 'Brak w pobliżu.'}</li>}
            {near.map(({ p, d }) => (
              <li key={p.id}>
                <button className={'row-btn' + (s.start?.label === p.name ? ' on' : '')} onClick={() => choose(p)}>
                  <span className={'dot g-' + p.group} />
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {poiSubtitle(p)} · {fmtKm(d)}
                      {p.tags.fee === 'yes' ? ' · płatny' : p.tags.fee === 'no' ? ' · bezpłatny' : ''}
                    </small>
                  </span>
                  <em>{s.start?.label === p.name ? '✓' : 'Start'}</em>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}
