import { useCalmStore } from '../store/calm';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { originOf, useStore } from '../store/store';
import { trailStat, poisNearLine, poisNearPoint, osmLink, mapsLink, type TrailStat } from '../lib/stats';
import { fmtDuration, fmtKm, sample } from '../lib/geo';
const WeatherCard = lazy(() => import('./WeatherCard'));
import OfflineButton from './OfflineButton';
import { OutsideBox, RadiusSlider } from './AreaControls';
import { DIFF_LABEL, type Difficulty } from '../lib/osm';
import { feeLabel } from '../data/parks';
import { Diff, ElevationChart, Empty, Stat, Swatch } from './ui';
import { db, uid } from '../lib/db';
import { invalidateSharedHistory } from '../lib/share';

type Sort = 'near' | 'short' | 'long' | 'easy';

export default function TrailsPanel() {
  const s = useCalmStore();
  const origin = originOf(s);
  const [sort, setSort] = useState<Sort>('near');
  const [q, setQ] = useState('');

  const stats = useMemo(() => s.trails.map((t) => trailStat(t, origin, s.profiles[t.id])), [s.trails, s.profiles, origin?.[0], origin?.[1]]);

  const list = useMemo(() => {
    let l = stats.filter((x) => s.filters.diff.includes(x.diff));
    if (s.filters.maxKm) l = l.filter((x) => x.trail.lengthM <= s.filters.maxKm * 1000);
    if (s.filters.freeOnly) l = l.filter((x) => !x.paidNow);
    if (q.trim()) {
      const n = q.trim().toLowerCase();
      l = l.filter((x) => (x.trail.name + ' ' + (x.trail.from ?? '') + ' ' + (x.trail.to ?? '') + ' ' + x.trail.colorName).toLowerCase().includes(n));
    }
    const by: Record<Sort, (a: TrailStat, b: TrailStat) => number> = {
      near: (a, b) => (a.entryDist ?? 0) - (b.entryDist ?? 0),
      short: (a, b) => a.trail.lengthM - b.trail.lengthM,
      long: (a, b) => b.trail.lengthM - a.trail.lengthM,
      easy: (a, b) => a.diff - b.diff || a.minutes - b.minutes,
    };
    return l.sort(by[sort]);
  }, [stats, s.filters, sort, q]);

  const sel = stats.find((x) => x.trail.id === s.selectedTrailId);
  if (sel) return <TrailDetail st={sel} />;

  return (
    <div className="panel-inner">
      <OutsideBox />
      <div className="filters">
        <RadiusSlider />
        <input className="search" placeholder="Szukaj szlaku, koloru, szczytu…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row wrap">
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sortowanie">
            <option value="near">Najbliżej</option>
            <option value="short">Najkrótsze</option>
            <option value="long">Najdłuższe</option>
            <option value="easy">Najłatwiejsze</option>
          </select>
          <select value={s.filters.maxKm} onChange={(e) => s.setFilters({ maxKm: +e.target.value })} aria-label="Długość">
            <option value={0}>Dowolna długość</option>
            <option value={5}>do 5 km</option>
            <option value={10}>do 10 km</option>
            <option value={15}>do 15 km</option>
            <option value={25}>do 25 km</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={s.filters.freeOnly} onChange={(e) => s.setFilters({ freeOnly: e.target.checked })} /> bez opłat
          </label>
        </div>
        <div className="row wrap">
          {([1, 2, 3, 4] as Difficulty[]).map((d) => (
            <button
              key={d}
              className={'toggle' + (s.filters.diff.includes(d) ? ' on' : '')}
              onClick={() => s.setFilters({ diff: s.filters.diff.includes(d) ? s.filters.diff.filter((x) => x !== d) : [...s.filters.diff, d] })}
            >
              {DIFF_LABEL[d]}
            </button>
          ))}
        </div>
      </div>
      {s.mode === 'live' && !s.gps && s.gpsError && !s.start && (
        <div className="box">
          <p className="warn-t">{s.gpsError}</p>
          <p className="muted">
            Zezwól stronie na lokalizację (ikona kłódki przy adresie → Lokalizacja). Na komputerze z Windows włącz też lokalizację w Ustawienia → Prywatność → Lokalizacja. Możesz też wybrać
            miejsce ręcznie:
          </p>
          <div className="row wrap">
            <button className="primary" onClick={() => { s.setMode('plan'); s.setTab('start'); }}>
              Wpisz miejsce startu
            </button>
          </div>
        </div>
      )}
      {!s.loading && !s.trails.length && !s.error && !s.outside && !(s.mode === 'live' && s.gpsError && !s.start) && <Empty>{origin || s.area ? 'Brak znakowanych szlaków w tym obszarze. Zwiększ promień albo wybierz inne pasmo.' : 'Wybierz pasmo górskie, miejscowość lub włącz GPS, żeby zobaczyć szlaki.'}</Empty>}
      <ul className="list">
        {list.map((x) => (
          <li key={x.trail.id}>
            <button className="item" onClick={() => s.selectTrail(x.trail.id)}>
              <Swatch color={x.trail.color} />
              <div className="item-main">
                <strong>{x.trail.name}</strong>
                <small>
                  {fmtKm(x.trail.lengthM)}
                  {x.trail.clipped ? ' (fragment)' : ''} · {x.approx ? '~' : ''}
                  {fmtDuration(x.minutes)}
                  {x.profile ? ` · ↑${Math.round(x.profile.ascent)} m` : ''}
                  {x.entryDist != null ? ` · ${fmtKm(x.entryDist)} od startu` : ''}
                </small>
                <span className="row tight">
                  <Diff d={x.diff} />
                  {x.paidNow && <span className="chip fee">płatny wstęp</span>}
                </span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {list.length > 0 && s.dataInfo && <p className="hint">{s.dataInfo} (odświeżane co noc).</p>}
      {list.length > 0 && <p className="hint">Czas przejścia liczony wg normy 4 km/h + 300 m/h podejścia. „~” = jeszcze bez profilu wysokości.</p>}
    </div>
  );
}

function TrailDetail({ st }: { st: TrailStat }) {
  const s = useCalmStore();
  const t = st.trail;
  const [reverse, setReverse] = useState(false);
  const [saved, setSaved] = useState(false);
  const entry = st.entryPoint ?? t.main[0];
  const parkings = useMemo(() => poisNearPoint(s.pois, entry, 1500, ['parking']).slice(0, 5), [s.pois, t.id]);
  const food = useMemo(() => poisNearLine(s.pois, t.main, 350, ['food']).slice(0, 12), [s.pois, t.id]);
  const sights = useMemo(() => poisNearLine(s.pois, t.main, 300, ['sight']).slice(0, 12), [s.pois, t.id]);
  const hikingThis = s.hike?.trailId === t.id;
  useEffect(() => {
    s.loadApproach(t.id);
  }, [t.id, s.start?.lat, s.start?.lon, s.mode === 'live' && !s.start ? Math.round((s.gps?.lat ?? 0) * 500) : 0]);
  const appr = s.approach?.key.startsWith(t.id + '|') ? s.approach : null;
  // najwyższy punkt szlaku – tam liczymy pogodę
  const topPoint = useMemo(() => {
    if (!st.profile) return t.main[Math.floor(t.main.length / 2)];
    const pts = sample(t.main, 100);
    const i = st.profile.elev.indexOf(st.profile.max);
    return pts[Math.min(pts.length - 1, Math.max(0, i))];
  }, [t.id, !!st.profile]);

  const markDone = async () => {
    await db.visits.put({ id: uid(), type: 'trail', refId: t.id, name: t.name, color: t.color, regionId: s.regionId ?? undefined, startedAt: Date.now(), endedAt: Date.now(), plannedM: t.lengthM, progress: 1, completed: true, geometry: t.lines });
    invalidateSharedHistory();
    setSaved(true);
  };

  return (
    <div className="panel-inner detail">
      <button className="back" onClick={() => s.selectTrail(null)}>
        ← Wszystkie szlaki
      </button>
      <div className="title-row">
        <Swatch color={t.color} />
        <h2>{t.name}</h2>
      </div>
      <p className="muted">
        Szlak {t.colorName}
        {t.ref ? ` ${t.ref}` : ''}
        {t.from && t.to ? ` · ${t.from} → ${t.to}` : ''}
        {t.roundtrip ? ' · pętla' : ''}
      </p>
      <div className="stats">
        <Stat label={t.clipped ? 'długość w obszarze' : 'długość'} value={fmtKm(t.lengthM)} />
        <Stat label="czas przejścia" value={(st.approx ? '~' : '') + fmtDuration(st.minutes)} />
        <Stat label="podejścia" value={st.profile ? `${Math.round(st.profile.ascent)} m` : '…'} />
        <Stat label="zejścia" value={st.profile ? `${Math.round(st.profile.descent)} m` : '…'} />
      </div>
      <div className="row wrap">
        <Diff d={st.diff} />
        {t.sac >= 3 && <span className="chip warn">odcinki eksponowane / łańcuchy</span>}
        {t.totalKm && t.clipped && <span className="chip">cały szlak: {t.totalKm} km</span>}
      </div>
      {st.profile && <ElevationChart elev={st.profile.elev} dist={st.profile.dist} color={t.color} />}

      <Suspense fallback={<p className="muted">Wczytuję pogodę…</p>}>
        <WeatherCard point={topPoint} maxElev={st.profile?.max} minutes={st.minutes} regionId={s.regionId} />
      </Suspense>

      <section className="box">
        <h3>Opłaty</h3>
        {st.fees.length ? (
          st.fees.map((f) => (
            <p key={f.match}>
              <b>{f.name}:</b> {feeLabel(f)}. {f.note}{' '}
              <a href={f.url} target="_blank" rel="noreferrer">
                Cennik parku
              </a>
            </p>
          ))
        ) : (
          <p>Szlak nie przechodzi przez płatny park narodowy (wg danych OSM). Opłaty mogą dotyczyć parkingów i atrakcji.</p>
        )}
      </section>

      <section className="box">
        <h3>Start i dojście</h3>
        <p>
          {st.entryDist != null ? (
            <>
              Od punktu startowego <b>{s.start?.label ?? 'Twojej lokalizacji'}</b> do szlaku:{' '}
              {st.entryDist < 40 ? (
                <b>jesteś przy szlaku</b>
              ) : appr && !appr.straight ? (
                <>
                  <b>{fmtKm(appr.distM)}</b> pieszo ścieżkami i drogami, ok. <b>{fmtDuration(appr.minutes)}</b> (pomarańczowa linia na mapie).
                </>
              ) : appr ? (
                <>
                  <b>{fmtKm(st.entryDist)}</b> w linii prostej (nie udało się wyznaczyć trasy dojścia).
                </>
              ) : (
                <>
                  <b>{fmtKm(st.entryDist)}</b> – wyznaczam trasę dojścia…
                </>
              )}
            </>
          ) : (
            'Wybierz punkt startowy, żeby policzyć dojście.'
          )}
        </p>
        {parkings.length > 0 && (
          <>
            <p className="muted">Parkingi przy wejściu na szlak – wybierz, gdzie zostawisz auto, a liczenie trasy zacznie się stamtąd:</p>
            <ul className="mini">
              {parkings.map(({ poi, dist }) => (
                <li key={poi.id}>
                  <span>
                    <b>{poi.name}</b> · {fmtKm(dist)} od szlaku{poi.tags.fee === 'yes' ? ' · płatny' : poi.tags.fee === 'no' ? ' · bezpłatny' : ''}
                    {poi.tags.capacity ? ` · ${poi.tags.capacity} miejsc` : ''}
                  </span>
                  <button className="small" onClick={() => s.setStart({ lat: poi.lat, lon: poi.lon, label: poi.name, kind: 'parking' })}>
                    {s.start?.label === poi.name ? '✓ tu parkuję' : 'Zostawiam tu auto'}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <a className="link" href={mapsLink(entry[0], entry[1])} target="_blank" rel="noreferrer">
          Nawiguj autem do wejścia na szlak ↗
        </a>
      </section>

      {food.length > 0 && (
        <section className="box">
          <h3>Gdzie zjeść po drodze</h3>
          <ul className="mini">
            {food.map(({ poi, dist }) => (
              <li key={poi.id}>
                <button className="linkish" onClick={() => { s.selectPoi(poi.id); s.setTab('food'); }}>
                  {poi.kind === 'Schronisko' ? '⛰ ' : ''}
                  <b>{poi.name}</b> <small>· {poi.kind} · {fmtKm(dist)} od szlaku</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {sights.length > 0 && (
        <section className="box">
          <h3>Na trasie</h3>
          <ul className="mini">
            {sights.map(({ poi }) => (
              <li key={poi.id}>
                <button className="linkish" onClick={() => { s.selectPoi(poi.id); s.setTab('sights'); }}>
                  <b>{poi.name}</b> <small>· {poi.kind}{poi.tags.ele ? ` ${Math.round(+poi.tags.ele)} m` : ''}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {t.description && <p className="muted">{t.description}</p>}

      <div className="actions">
        {!hikingThis && !s.hike && (
          <>
            <label className="check">
              <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} /> idę w przeciwnym kierunku
            </label>
            <button className="primary" onClick={() => s.startHike(t, reverse)}>
              Rozpocznij przejście
            </button>
          </>
        )}
        {hikingThis && <p className="ok">Jesteś w trakcie przejścia tego szlaku.</p>}
        <button onClick={markDone} disabled={saved}>
          {saved ? '✓ Zapisano w historii' : 'Oznacz jako przebyty'}
        </button>
        <button onClick={() => s.selectTrail(t.id, true)}>Pokaż na mapie</button>
        <OfflineButton trail={t} extra={appr && !appr.straight ? appr.line : undefined} />
        <a className="link" href={osmLink(t.id)} target="_blank" rel="noreferrer">
          Szlak w OpenStreetMap ↗
        </a>
      </div>
    </div>
  );
}
