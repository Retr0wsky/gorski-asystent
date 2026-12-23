import { useEffect, useRef, useState } from 'react';
import { forgetViewer, joinSession, parseSessionInput, requestPhoto, requestPhotos, useViewer, type Snapshot } from '../lib/share';
import { ownSettings, useStore, type NearGroup, type StartPoint, type Tab } from '../store/store';
import { fmtDuration, fmtKm, haversine } from '../lib/geo';
import { regionForPoint } from '../data/regions';
import { Progress, Stat, Swatch } from './ui';
import { Lightbox } from './Photos';
import { cloudUrl, normalizeDbUrl, setCloudUrl } from '../lib/cloud';

const S = () => useStore.getState();

/** Wyjście z podglądu – przywróć własne ustawienia tego urządzenia */
export function exitViewer() {
  forgetViewer();
  const p = new URLSearchParams(location.search);
  if (p.has('sesja')) history.replaceState(null, '', location.pathname);
  const o = ownSettings() as Partial<ReturnType<typeof S>>;
  useStore.setState({
    mode: o.mode && o.mode !== 'viewer' ? o.mode : 'live',
    start: o.start ?? null,
    regionId: o.regionId ?? null,
    radiusKm: o.radiusKm ?? 6,
    hike: o.hike ?? null,
    pins: (o.pins as ReturnType<typeof S>['pins']) ?? [],
    gps: null,
    area: null,
    trails: [],
    pois: [],
    selectedTrailId: null,
    selectedPoiId: null,
    overlay: null,
    viewerFollow: true,
  });
  if (S().start) S().loadArea(true);
}

/** Ekran logowania do podglądu */
export function JoinForm() {
  const v = useViewer();
  const params = new URLSearchParams(location.search);
  const [code, setCode] = useState(v.code || params.get('sesja') || '');
  const [pwd, setPwd] = useState('');
  const [dbUrl, setDbUrl] = useState('');
  return (
    <div className="viewer-join">
      <form
        className="join-card"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseSessionInput(code);
          const db = dbUrl.trim() || parsed.db;
          if (db) {
            const n = normalizeDbUrl(db);
            if (n) setCloudUrl(n);
          }
          if (parsed.code !== code) setCode(parsed.code);
          joinSession(parsed.code, pwd);
        }}
      >
        <h1>Podgląd wycieczki</h1>
        <p className="muted">Wpisz kod sesji i hasło, które dostałeś od osoby w górach.</p>
        <label className="field">
          <span>Kod sesji (albo cały link)</span>
          <input className="mono big" id="join-code" value={code} onChange={(e) => setCode(e.target.value.includes('://') || e.target.value.includes('sesja=') ? e.target.value : e.target.value.toUpperCase())} placeholder="np. 7GCVLB lub wklej link" autoCapitalize="characters" autoComplete="off" />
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
        <button type="button" className="linkish" onClick={exitViewer}>
          ← Przejdź do pełnej aplikacji
        </button>
      </form>
    </div>
  );
}

// ——————————— synchronizacja: stan gospodarza → ekran podglądu ———————————

let applying = false;
const apply = (fn: () => void) => {
  applying = true;
  try {
    fn();
  } finally {
    applying = false;
  }
};

function wantedStart(s: Snapshot): StartPoint | null {
  if (s.start) return s.start as StartPoint;
  if (s.gps) return { lat: s.gps.lat, lon: s.gps.lon, label: 'Pozycja w górach', kind: 'gps' };
  return null;
}

/** Obszar (pasmo / promień wokół startu) – zawsze taki jak u gospodarza */
function syncArea(s: Snapshot) {
  const st = S();
  const want = wantedStart(s);
  if (!want) return;
  const follow = st.viewerFollow;
  const radius = follow ? (s.view?.radiusKm ?? st.radiusKm) : st.radiusKm;
  const regionId = s.view?.regionId ?? regionForPoint(want.lat, want.lon)?.id ?? null;
  const cur = st.start;
  let changed = !cur || cur.kind !== want.kind || radius !== st.radiusKm;
  if (!changed && cur) {
    const d = haversine([cur.lat, cur.lon], [want.lat, want.lon]);
    // pozycja GPS: przeładuj dopiero, gdy gospodarz odejdzie spory kawałek
    changed = want.kind === 'gps' ? d > radius * 1000 * 0.4 : d > 15 || cur.label !== want.label;
  }
  if (!changed) return;
  useStore.setState({ start: want, regionId, radiusKm: radius });
  st.loadArea();
}

const TAB_OF: Record<string, Tab> = { trails: 'trails', near: 'near', history: 'history' };

/** To, co gospodarz ma otwarte (szlak, miejsce, zakładka) */
function syncView(s: Snapshot, force: boolean, last: { current: string }) {
  const st = S();
  const v = s.view;
  if (!v) return;
  // widz czyta historię / informacje o sesji – nie wyrywaj go z tej zakładki
  if ((st.tab === 'history' || st.tab === 'more') && v.tab !== 'history') return;
  const key = JSON.stringify([v.tab, v.nearGroup, v.trailId, v.poi?.id]);
  const trailReady = !v.trailId || st.trails.some((t) => t.id === v.trailId);
  const poiReady = !v.poi || st.pois.some((p) => p.id === v.poi!.id) || (v.nearGroup === 'pinned' && st.pins.some((p) => p.id === v.poi!.id));
  if (!force && key === last.current && trailReady && poiReady) return;
  // czekamy, aż wczytają się dane obszaru
  if (!trailReady || !poiReady) {
    if (st.loading) return;
  }
  const done = key + (trailReady ? '' : '?') + (poiReady ? '' : '?');
  if (!force && done === last.current) return;
  last.current = done;
  apply(() => {
    const tab = TAB_OF[v.tab];
    if (!v.trailId || trailReady) st.setOverlay(null);
    if (v.poi) {
      if (st.tab !== 'near') st.setTab('near');
      if (st.nearGroup !== v.nearGroup) st.setNearGroup(v.nearGroup as NearGroup);
      if (poiReady) st.selectPoi(v.poi.id, true);
      else st.setFocus(v.poi.lat, v.poi.lon, 16);
    } else if (v.trailId) {
      if (st.tab !== 'trails') st.setTab('trails');
      if (trailReady) st.selectTrail(v.trailId, true);
      else if (s.trail) {
        // szlaku nie ma w danych podglądu – narysuj ten od gospodarza
        st.setOverlay({ lines: s.trail.lines, color: s.trail.color, label: s.trail.name });
        const mid = s.trail.lines[0]?.[Math.floor((s.trail.lines[0]?.length ?? 0) / 2)];
        if (mid) st.setFocus(mid[0], mid[1], 14);
      }
    } else {
      if (st.selectedTrailId) st.selectTrail(null);
      if (st.selectedPoiId) st.selectPoi(null);
      if (tab && st.tab !== tab) st.setTab(tab);
      if (tab === 'near' && st.nearGroup !== v.nearGroup) st.setNearGroup(v.nearGroup as NearGroup);
    }
    if (st.sheet === 'peek' && (v.poi || v.trailId)) st.setSheet('half');
  });
}

export function ViewerSync() {
  const snap = useViewer((v) => v.snap);
  const follow = useStore((s) => s.viewerFollow);
  const trails = useStore((s) => s.trails);
  const pois = useStore((s) => s.pois);
  const loading = useStore((s) => s.loading);
  const tab = useStore((s) => s.tab);
  const last = useRef('');
  const lastPan = useRef<[number, number] | null>(null);

  // wejście w podgląd: własne przejście tego urządzenia nie może się mieszać z cudzym
  useEffect(() => {
    useStore.setState({ hike: null, pins: [], selectedTrailId: null, selectedPoiId: null, overlay: null, viewerFollow: true, startOpen: false });
    // klik widza w trybie śledzenia = przejście na samodzielne przeglądanie
    return useStore.subscribe((a, b) => {
      if (applying || !a.viewerFollow) return;
      // samo przełączanie zakładek nie wyłącza śledzenia – dopiero otwarcie szlaku / miejsca albo zmiana kategorii
      if (a.selectedTrailId !== b.selectedTrailId || a.selectedPoiId !== b.selectedPoiId || (a.nearGroup !== b.nearGroup && a.tab === b.tab)) useStore.setState({ viewerFollow: false });
    });
  }, []);

  useEffect(() => {
    if (!snap) return;
    // pozycja gospodarza (niebieska kropka)
    // pinezki gospodarza – widoczne na mapie i w zakładce „Przypięte”
    if (snap.pins && snap.pins !== S().pins) useStore.setState({ pins: snap.pins });
    if (snap.gps) useStore.setState({ gps: { lat: snap.gps.lat, lon: snap.gps.lon, acc: snap.gps.acc, ts: snap.gps.ts } });
    syncArea(snap);
    if (S().viewerFollow) {
      syncView(snap, false, last);
      // podczas przejścia mapa jedzie za gospodarzem
      if (snap.hike && snap.gps) {
        const p: [number, number] = [snap.gps.lat, snap.gps.lon];
        if (!lastPan.current || haversine(lastPan.current, p) > 40) {
          lastPan.current = p;
          if (!S().selectedPoiId) S().setFocus(p[0], p[1], 0);
        }
      }
    }
  }, [snap?.ts]);

  // dane obszaru doszły – dokończ otwieranie szlaku / miejsca
  useEffect(() => {
    if (snap && S().viewerFollow && !loading) syncView(snap, false, last);
  }, [trails, pois, loading]);

  // powrót z historii na listę – dogoń admina
  useEffect(() => {
    if (snap && S().viewerFollow && (tab === 'trails' || tab === 'near')) syncView(snap, true, last);
  }, [tab]);

  // powrót do śledzenia – od razu pokaż to, co ma gospodarz
  useEffect(() => {
    if (follow && snap) {
      last.current = '';
      syncArea(snap);
      syncView(snap, true, last);
    }
  }, [follow]);

  return null;
}

// ——————————— elementy ekranu podglądu ———————————

function useAgeTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 20000);
    return () => clearInterval(id);
  }, []);
}

/** Pasek u góry: sesja, „Śledź / Przeglądaj sam”, postęp przejścia */
export function ViewerBar() {
  useAgeTick();
  const v = useViewer();
  const follow = useStore((s) => s.viewerFollow);
  const setFollow = useStore((s) => s.setViewerFollow);
  const s = v.snap!;
  const updAge = Math.round((Date.now() - s.ts) / 60000);
  const fresh = updAge < 3;
  return (
    <div className="vbar">
      <div className="vbar-top">
        <span className={'live-dot' + (fresh ? ' on' : '')} />
        <span className="vbar-txt">
          <b>Podgląd sesji {v.code}</b>
          <small>{fresh ? 'na żywo' : `ostatnio ${updAge < 60 ? updAge + ' min' : Math.round(updAge / 60) + ' h'} temu – telefon może być bez zasięgu`}</small>
        </span>
      </div>
      <div className="vseg" role="group" aria-label="Tryb podglądu">
        <button className={follow ? 'on' : ''} onClick={() => setFollow(true)}>
          Pokazuj to co admin
        </button>
        <button className={!follow ? 'on' : ''} onClick={() => setFollow(false)}>
          Przeglądam sam
        </button>
      </div>
      {s.hike && (
        <div className="vhike">
          <span className="vhike-row">
            <Swatch color={s.hike.color} />
            <b>{s.hike.trailName}</b>
            <b className="pct">{Math.round(s.hike.progress * 100)}%</b>
          </span>
          <Progress value={s.hike.progress} color={s.hike.color} />
          <small>
            {fmtKm(s.hike.doneM)} z {fmtKm(s.hike.totalM)} · do celu ok. {fmtDuration(s.hike.etaMin)}
            {s.hike.finished ? ' · cel osiągnięty!' : ''}
            {s.hike.offTrailM > 80 ? ` · poza szlakiem (${fmtKm(s.hike.offTrailM)})` : ''}
          </small>
        </div>
      )}
    </div>
  );
}

/** Pasek nad listą w podglądzie */
export function ViewerNote() {
  const follow = useStore((s) => s.viewerFollow);
  const setFollow = useStore((s) => s.setViewerFollow);
  const snap = useViewer((v) => v.snap);
  if (follow) {
    const v = snap?.view;
    const what = v?.poi ? v.poi.name : snap?.trail && v?.trailId ? snap.trail.name : null;
    return <p className="vnote">{what ? <>Admin ogląda: <b>{what}</b></> : 'Pokazuję na bieżąco to, co ogląda admin sesji.'}</p>;
  }
  return (
    <p className="vnote browse">
      Przeglądasz samodzielnie – możesz otwierać szlaki i miejsca, ale niczego nie zmieniasz w sesji.{' '}
      <button className="linkish" onClick={() => setFollow(true)}>
        Wróć do admina
      </button>
    </p>
  );
}

/** Historia gospodarza ze zdjęciami */
export function ViewerHistory() {
  const v = useViewer();
  const [openVisit, setOpenVisit] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const s = v.snap!;
  const visit = s.history.find((x) => x.id === openVisit);
  const photos = openVisit ? v.photos[openVisit] : undefined;
  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>Historia</h2>
        <span className="count">{s.history.length}</span>
      </div>
      {!s.history.length && <p className="muted">Brak wpisów.</p>}
      <ul className="cards">
        {s.history.map((h) => (
          <li key={h.id}>
            <button
              className="pcard"
              onClick={() => {
                setOpenVisit(openVisit === h.id ? null : h.id);
                if (h.photos) requestPhotos(h.id);
              }}
            >
              {h.type === 'trail' ? <Swatch color={h.color ?? '#777'} /> : <span className="dot g-sight" />}
              <span className="tmain">
                <b className="tname">{h.name}</b>
                <small className="muted">
                  {new Date(h.startedAt).toLocaleDateString('pl-PL')}
                  {h.walkedM ? ` · ${fmtKm(h.walkedM)}` : ''}
                  {h.type === 'trail' && h.progress != null ? ` · ${Math.round(h.progress * 100)}%` : ''}
                  {h.photos ? ` · zdjęć: ${h.photos}` : ''}
                </small>
              </span>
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
      {photo && <Lightbox src={v.full[photo] ?? Object.values(v.photos).flat().find((p) => p.id === photo)?.thumb} onClose={() => setPhoto(null)} />}
    </div>
  );
}

/** Zakładka „Więcej” w podglądzie */
export function ViewerMore() {
  useAgeTick();
  const v = useViewer();
  const s = v.snap!;
  const age = s.gps ? Math.round((Date.now() - s.gps.ts) / 60000) : null;
  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>Sesja</h2>
      </div>
      <section className="box">
        <h3>Podgląd sesji {v.code}</h3>
        <div className="stats">
          <Stat label="pasmo" value={s.region ?? '–'} />
          <Stat label="start" value={s.start?.label ?? (s.gps ? 'GPS' : '–')} />
          <Stat label="pozycja sprzed" value={age == null ? '–' : age < 1 ? 'chwili' : `${age} min`} />
          <Stat label="dokładność" value={s.gps ? `±${Math.round(s.gps.acc)} m` : '–'} />
        </div>
        <p className="muted small">Widzisz to samo co admin sesji. Twoje kliknięcia nie zmieniają niczego w jego aplikacji.</p>
        <button onClick={exitViewer}>Rozłącz i przejdź do własnej aplikacji</button>
      </section>
    </div>
  );
}
