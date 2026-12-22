import { useCalmStore } from '../store/calm';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { originOf, useStore } from '../store/store';
import { trailStat, poisNearLine, poisNearPoint, osmLink, mapsLink, type TrailStat } from '../lib/stats';
import { fmtDuration, fmtKm, sample } from '../lib/geo';
const WeatherCard = lazy(() => import('./WeatherCard'));
import OfflineButton from './OfflineButton';
import { OutsideBox, RadiusSlider } from './AreaControls';
import { DIFF_COLOR, DIFF_LABEL, type Difficulty } from '../lib/osm';
import { feeLabel } from '../data/parks';
import { Diff, ElevationChart, Empty, IC, Icon, Swatch } from './ui';
import { db, uid } from '../lib/db';
import { invalidateSharedHistory } from '../lib/share';

type Sort = 'near' | 'short' | 'long' | 'easy';

const SORTS: [Sort, string][] = [
  ['near', 'Najbliżej'],
  ['short', 'Najkrótsze'],
  ['easy', 'Najłatwiejsze'],
  ['long', 'Najdłuższe'],
];

export default function TrailsPanel() {
  const s = useCalmStore();
  const origin = originOf(s);
  const [sort, setSort] = useState<Sort>('near');
  const [q, setQ] = useState('');
  const [more, setMore] = useState(false);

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

  const nFilters = (s.filters.diff.length < 4 ? 1 : 0) + (s.filters.maxKm ? 1 : 0) + (s.filters.freeOnly ? 1 : 0);
  const ro = s.mode === 'viewer';
  const noStart = s.mode === 'plan' && !s.start;
  const gpsProblem = s.mode === 'live' && !s.gps && s.gpsError && !s.start;

  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>Szlaki</h2>
        {s.trails.length > 0 && (
          <span className="count">
            {list.length}
            {list.length !== s.trails.length ? ` z ${s.trails.length}` : ''}
          </span>
        )}
      </div>
      <OutsideBox />
      {noStart && <StartChoices />}
      {gpsProblem && (
        <section className="card warn-card">
          <b>{s.gpsError}</b>
          <p className="muted small">Zezwól aplikacji na lokalizację (na komputerze: ikona kłódki przy adresie → Lokalizacja) albo wybierz miejsce ręcznie.</p>
          <button className="primary" onClick={() => s.setStartOpen(true)}>
            Wybierz miejsce startu
          </button>
        </section>
      )}
      {!noStart && !gpsProblem && !s.outside && (
        <>
          {!(ro && s.viewerFollow) && <RadiusSlider />}
          <div className="searchbox">
            <Icon d={IC.search} size={20} />
            <input placeholder="Szukaj szlaku, koloru, szczytu…" value={q} onChange={(e) => setQ(e.target.value)} />
            {q && (
              <button className="round sm" onClick={() => setQ('')} aria-label="Wyczyść">
                <Icon d={IC.close} size={16} />
              </button>
            )}
          </div>
          <div className="chips scroll">
            {SORTS.map(([id, label]) => (
              <button key={id} className={'chip-btn' + (sort === id ? ' on' : '')} onClick={() => setSort(id)}>
                {label}
              </button>
            ))}
            <button className={'chip-btn outline' + (more || nFilters ? ' on-o' : '')} onClick={() => setMore(!more)} aria-expanded={more}>
              <Icon d={IC.filter} size={16} /> Filtry{nFilters ? ` (${nFilters})` : ''}
            </button>
          </div>
          {more && (
            <div className="card filters">
              <span className="lbl">Trudność</span>
              <div className="chips">
                {([1, 2, 3, 4] as Difficulty[]).map((d) => (
                  <button
                    key={d}
                    className={'chip-btn' + (s.filters.diff.includes(d) ? ' on' : '')}
                    onClick={() => s.setFilters({ diff: s.filters.diff.includes(d) ? s.filters.diff.filter((x) => x !== d) : [...s.filters.diff, d] })}
                  >
                    <i className="ddot" style={{ background: DIFF_COLOR[d] }} />
                    {DIFF_LABEL[d]}
                  </button>
                ))}
              </div>
              <span className="lbl">Długość</span>
              <div className="chips">
                {[0, 5, 10, 15, 25].map((k) => (
                  <button key={k} className={'chip-btn' + (s.filters.maxKm === k ? ' on' : '')} onClick={() => s.setFilters({ maxKm: k })}>
                    {k ? `do ${k} km` : 'dowolna'}
                  </button>
                ))}
              </div>
              <label className="switch">
                <input type="checkbox" checked={s.filters.freeOnly} onChange={(e) => s.setFilters({ freeOnly: e.target.checked })} />
                <span>Tylko bez opłat za wstęp</span>
              </label>
            </div>
          )}
        </>
      )}
      {!s.loading && !s.trails.length && !s.error && !s.outside && !noStart && !gpsProblem && (
        <Empty>{origin || s.area ? 'Brak znakowanych szlaków w tym obszarze. Zwiększ promień albo wybierz inne miejsce.' : 'Czekam na sygnał GPS…'}</Empty>
      )}
      {s.trails.length > 0 && !list.length && <Empty>Żaden szlak nie pasuje do filtrów.</Empty>}
      <ul className="cards">
        {list.map((x) => (
          <li key={x.trail.id}>
            <button className="tcard" onClick={() => s.selectTrail(x.trail.id)}>
              <i className="tbar" style={{ background: x.trail.color }} />
              <span className="tmain">
                <b className="tname">{x.trail.name}</b>
                <span className="tmeta">
                  <span>
                    <Icon d={IC.clock} size={15} />
                    {x.approx ? '~' : ''}
                    {fmtDuration(x.minutes)}
                  </span>
                  <span>
                    <Icon d={IC.ruler} size={15} />
                    {fmtKm(x.trail.lengthM)}
                    {x.trail.clipped ? '*' : ''}
                  </span>
                  {x.profile && (
                    <span>
                      <Icon d={IC.up} size={15} />
                      {Math.round(x.profile.ascent)} m
                    </span>
                  )}
                </span>
                <span className="tfoot">
                  <Diff d={x.diff} />
                  {x.paidNow && <span className="chip fee">płatny wstęp</span>}
                  {x.entryDist != null && <span className="from">{x.entryDist < 60 ? 'tuż obok' : fmtKm(x.entryDist) + ' od startu'}</span>}
                </span>
              </span>
              <Icon d={IC.chev} size={20} />
            </button>
          </li>
        ))}
      </ul>
      {list.length > 0 && (
        <p className="hint">
          Dotknij szlaku na liście albo na mapie. Czas wg normy 4 km/h + 300 m/h podejścia; „~” – jeszcze bez profilu wysokości; „*” – fragment w wybranym obszarze.
          {s.dataInfo ? ` ${s.dataInfo}.` : ''}
        </p>
      )}
    </div>
  );
}

/** Pierwsze uruchomienie / brak punktu startowego */
export function StartChoices() {
  const s = useStore.getState();
  return (
    <section className="welcome">
      <h3>Zaplanuj dzień w górach</h3>
      <p className="muted">Skąd zaczynasz? Pokażę szlaki, schroniska i atrakcje w okolicy.</p>
      <div className="big-opts">
        <button className="big-opt" onClick={() => s.setMode('live')}>
          <Icon d={IC.gps} size={26} />
          <b>Moja lokalizacja</b>
          <small>na żywo, z GPS</small>
        </button>
        <button className="big-opt" onClick={() => s.setStartOpen(true)}>
          <Icon d={IC.mountain} size={26} />
          <b>Pasmo lub miejsce</b>
          <small>Tatry, Karpacz, hotel…</small>
        </button>
      </div>
    </section>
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

  const near = st.entryDist != null && st.entryDist < 40;
  const ro = s.mode === 'viewer';
  return (
    <div className="panel-inner detail">
      <div className="d-top">
        <button className="round" onClick={() => s.selectTrail(null)} aria-label="Wróć do listy">
          <Icon d={IC.back} size={20} />
        </button>
        <span className="muted">Szlaki</span>
      </div>
      <div className="title-row">
        <Swatch color={t.color} />
        <div>
          <h2>{t.name}</h2>
          <p className="muted small">
            Szlak {t.colorName}
            {t.ref ? ` ${t.ref}` : ''}
            {t.from && t.to ? ` · ${t.from} → ${t.to}` : ''}
            {t.roundtrip ? ' · pętla' : ''}
          </p>
        </div>
      </div>

      <div className="kpis">
        <div className="kpi">
          <Icon d={IC.clock} size={18} />
          <b>{(st.approx ? '~' : '') + fmtDuration(st.minutes)}</b>
          <span>czas</span>
        </div>
        <div className="kpi">
          <Icon d={IC.ruler} size={18} />
          <b>{fmtKm(t.lengthM)}</b>
          <span>{t.clipped ? 'w obszarze' : 'długość'}</span>
        </div>
        <div className="kpi">
          <Icon d={IC.up} size={18} />
          <b>{st.profile ? `${Math.round(st.profile.ascent)} m` : '…'}</b>
          <span>w górę</span>
        </div>
        <div className="kpi">
          <Icon d="M4 6l6 6 4-4 6 8M15 16h5v-5" size={18} />
          <b>{st.profile ? `${Math.round(st.profile.descent)} m` : '…'}</b>
          <span>w dół</span>
        </div>
      </div>
      <div className="chips">
        <Diff d={st.diff} />
        {st.paidNow && <span className="chip fee">płatny wstęp</span>}
        {t.sac >= 3 && <span className="chip warn">łańcuchy / ekspozycja</span>}
        {t.totalKm && t.clipped && <span className="chip">cały szlak: {t.totalKm} km</span>}
      </div>

      <div className="cta">
        {hikingThis ? (
          <p className="ok">Jesteś w trakcie przejścia tego szlaku.</p>
        ) : !s.hike && !ro ? (
          <>
            <button className="primary big-btn" onClick={() => s.startHike(t, reverse)}>
              <Icon d={IC.play} size={18} /> Rozpocznij przejście
            </button>
            <label className="switch sm">
              <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} />
              <span>
                w drugą stronę{t.from && t.to ? ` (${reverse ? t.to + ' → ' + t.from : t.from + ' → ' + t.to})` : ''}
              </span>
            </label>
          </>
        ) : null}
        <div className="act-row">
          <button
            className="act"
            onClick={() => {
              s.selectTrail(t.id, true);
              s.setSheet('peek');
            }}
          >
            <Icon d={IC.map} size={20} />
            <span>Na mapie</span>
          </button>
          <a className="act" href={mapsLink(entry[0], entry[1])} target="_blank" rel="noreferrer">
            <Icon d={IC.car} size={20} />
            <span>Dojazd</span>
          </a>
          {!ro && (
            <button className="act" onClick={markDone} disabled={saved}>
              <Icon d={IC.check} size={20} />
              <span>{saved ? 'Zapisano' : 'Przebyty'}</span>
            </button>
          )}
        </div>
      </div>

      {st.profile && <ElevationChart elev={st.profile.elev} dist={st.profile.dist} color={t.color} />}

      <section className="card">
        <h3>Jak dojść do szlaku</h3>
        <p>
          {st.entryDist == null ? (
            <span className="muted">Ustaw punkt startowy (GPS, miejscowość, parking), żeby policzyć dojście.</span>
          ) : near ? (
            <b>Jesteś przy szlaku.</b>
          ) : appr && !appr.straight ? (
            <>
              Od <b>{s.start?.label ?? 'Twojej lokalizacji'}</b>: <b>{fmtKm(appr.distM)}</b> pieszo, ok. <b>{fmtDuration(appr.minutes)}</b> – pomarańczowa linia na mapie.
            </>
          ) : appr ? (
            <>
              Od <b>{s.start?.label ?? 'Twojej lokalizacji'}</b>: <b>{fmtKm(st.entryDist)}</b> w linii prostej.
            </>
          ) : (
            <>
              <b>{fmtKm(st.entryDist)}</b> – wyznaczam drogę dojścia…
            </>
          )}
        </p>
        {parkings.length > 0 && (
          <>
            <span className="lbl">Parkingi przy wejściu na szlak</span>
            <ul className="rows">
              {parkings.map(({ poi, dist }) => (
                <li key={poi.id}>
                  <button className={'row-btn' + (s.start?.label === poi.name ? ' on' : '')} onClick={() => (ro ? s.selectPoi(poi.id) : s.setStart({ lat: poi.lat, lon: poi.lon, label: poi.name, kind: 'parking' }))}>
                    <span className="dot g-parking" />
                    <span>
                      <b>{poi.name}</b>
                      <small>
                        {fmtKm(dist)} od szlaku{poi.tags.fee === 'yes' ? ' · płatny' : poi.tags.fee === 'no' ? ' · bezpłatny' : ''}
                        {poi.tags.capacity ? ` · ${poi.tags.capacity} miejsc` : ''}
                      </small>
                    </span>
                    {!ro && <em>{s.start?.label === poi.name ? '✓ tu parkuję' : 'Tu parkuję'}</em>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <Suspense fallback={<section className="card muted">Wczytuję pogodę…</section>}>
        <WeatherCard point={topPoint} maxElev={st.profile?.max} minutes={st.minutes} regionId={s.regionId} />
      </Suspense>

      <section className="card">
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
          <p className="muted">Szlak nie przechodzi przez płatny park narodowy (wg OpenStreetMap). Opłaty mogą dotyczyć parkingów i atrakcji.</p>
        )}
      </section>

      {food.length > 0 && (
        <section className="card">
          <h3>Gdzie zjeść po drodze</h3>
          <ul className="rows">
            {food.map(({ poi, dist }) => (
              <li key={poi.id}>
                <button className="row-btn" onClick={() => { s.setTab('near'); s.setNearGroup('food'); s.selectPoi(poi.id); }}>
                  <span className="dot g-food" />
                  <span>
                    <b>{poi.name}</b>
                    <small>
                      {poi.kind} · {dist < 60 ? 'przy szlaku' : fmtKm(dist) + ' od szlaku'}
                    </small>
                  </span>
                  <Icon d={IC.chev} size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {sights.length > 0 && (
        <section className="card">
          <h3>Na trasie</h3>
          <ul className="rows">
            {sights.map(({ poi }) => (
              <li key={poi.id}>
                <button className="row-btn" onClick={() => { s.setTab('near'); s.setNearGroup('sight'); s.selectPoi(poi.id); }}>
                  <span className="dot g-sight" />
                  <span>
                    <b>{poi.name}</b>
                    <small>
                      {poi.kind}
                      {poi.tags.ele ? ` · ${Math.round(+poi.tags.ele)} m` : ''}
                    </small>
                  </span>
                  <Icon d={IC.chev} size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {t.description && <p className="muted">{t.description}</p>}

      {!ro && <section className="card">
        <h3>Mapa bez internetu</h3>
        <p className="muted small">Zapisz mapę wzdłuż szlaku, żeby działała w miejscach bez zasięgu.</p>
        <OfflineButton trail={t} extra={appr && !appr.straight ? appr.line : undefined} />
      </section>}
      <a className="link" href={osmLink(t.id)} target="_blank" rel="noreferrer">
        Szlak w OpenStreetMap ↗
      </a>
    </div>
  );
}
