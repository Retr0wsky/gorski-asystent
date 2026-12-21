import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useStore, type Tab } from './store/store';
import { keepAwake, isNative, watchGps } from './lib/gps';
import { joinSession, resumeHostingIfNeeded, useHost } from './lib/share';
import { regionById } from './data/regions';
import MapView from './components/MapView';
import TrailsPanel from './components/TrailsPanel';
import PoisPanel from './components/PoisPanel';
import StartPanel from './components/StartPanel';
const HistoryPanel = lazy(() => import('./components/HistoryPanel'));
const SharePanel = lazy(() => import('./components/SharePanel'));
import RegionPicker from './components/RegionPicker';
import HikeBar from './components/HikeBar';
const Viewer = lazy(() => import('./components/Viewer'));
import { Spinner } from './components/ui';

const I = (d: string) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'trails', label: 'Szlaki', icon: I('M3 20l6-14 4 8 3-5 5 11z') },
  { id: 'food', label: 'Jedzenie', icon: I('M7 3v8a2 2 0 0 0 4 0V3M9 11v10M17 3c-2 0-3 2-3 6s1 5 3 5v7') },
  { id: 'sights', label: 'Atrakcje', icon: I('M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z') },
  { id: 'start', label: 'Start', icon: I('M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z') },
  { id: 'history', label: 'Historia', icon: I('M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2') },
  { id: 'share', label: 'Udostępnij', icon: I('M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4') },
];

export default function App() {
  const mode = useStore((s) => s.mode);
  const hike = useStore((s) => s.hike);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const mapBig = useStore((s) => s.mapBig);
  const setMapBig = useStore((s) => s.setMapBig);
  const loading = useStore((s) => s.loading);
  const error = useStore((s) => s.error);
  const picking = useStore((s) => s.picking);
  const setPicking = useStore((s) => s.setPicking);
  const regionId = useStore((s) => s.regionId);
  const start = useStore((s) => s.start);
  const gps = useStore((s) => s.gps);
  const gpsError = useStore((s) => s.gpsError);
  const hostOn = useHost((h) => h.status === 'on');
  const [regionOpen, setRegionOpen] = useState(false);

  // start: link do podglądu (?sesja=KOD) otwiera tryb podglądu; wznowienie udostępniania
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    if (p.has('sesja') && !isNative()) useStore.getState().setMode('viewer');
    try {
      const v = JSON.parse(sessionStorage.getItem('ga-view') || 'null');
      if (v?.code && v?.password) {
        useStore.getState().setMode('viewer');
        joinSession(v.code, v.password);
      }
    } catch {
      /* */
    }
    resumeHostingIfNeeded();
    const st = useStore.getState();
    if (st.mode === 'plan' && st.start) st.loadArea(true);
  }, []);

  // GPS – w trybie „na żywo”, podczas przejścia i przy udostępnianiu
  const needGps = mode === 'live' || !!hike || hostOn;
  // przy przejściu lub udostępnianiu – GPS w tle (działa przy zgaszonym ekranie)
  const bgGps = !!hike || hostOn;
  useEffect(() => {
    if (!needGps) return;
    let stop: (() => void) | null = null;
    let alive = true;
    watchGps(
      (f) => alive && useStore.getState().setGps(f),
      (msg) => alive && useStore.setState({ gpsError: msg }),
      bgGps,
    ).then((s) => (alive ? (stop = s) : s()));
    return () => {
      alive = false;
      stop?.();
    };
  }, [needGps, bgGps]);

  useEffect(() => {
    keepAwake(!!hike);
  }, [!!hike]);

  if (mode === 'viewer')
    return (
      <Suspense fallback={<div className="viewer-join"><Spinner label="Wczytuję podgląd…" /></div>}>
        <Viewer />
      </Suspense>
    );

  const region = regionById(regionId);
  const where = start && start.kind !== 'region' ? start.label : region ? region.name : mode === 'live' ? (gps ? 'Moja lokalizacja' : gpsError ? 'GPS niedostępny' : 'Szukam GPS…') : 'Wybierz pasmo';

  return (
    <div className={'app' + (mapBig ? ' map-big' : '')}>
      <header className="top">
        <div className="brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden>
            <rect width="32" height="32" rx="7" fill="#d7261e" />
            <path d="M4 25l8-13 5 8 3-4 8 9z" fill="#fff" />
            <rect x="4" y="5" width="24" height="3" fill="#fff" />
          </svg>
          <span>Górski Asystent</span>
        </div>
        <div className="seg mode" role="tablist" aria-label="Tryb">
          <button className={mode === 'live' ? 'on' : ''} onClick={() => useStore.getState().setMode('live')}>
            Na żywo
          </button>
          <button
            className={mode === 'plan' ? 'on' : ''}
            onClick={() => {
              useStore.getState().setMode('plan');
              if (!useStore.getState().start) setRegionOpen(true);
            }}
          >
            Planowanie
          </button>
        </div>
        <button className="where" onClick={() => (mode === 'plan' ? setRegionOpen(true) : setTab('start'))} title="Zmień obszar">
          <span>{where}</span>
          <small>{region && start?.kind !== 'region' ? region.name : 'zmień'}</small>
        </button>
      </header>

      <div className="main">
        <div className="map-wrap">
          <MapView />
          <div className="map-tools">
            <button className="icon-btn" onClick={() => setMapBig(!mapBig)} aria-label={mapBig ? 'Zmniejsz mapę' : 'Powiększ mapę'}>
              {mapBig ? '↙' : '↗'}
            </button>
            {gps && (
              <button className="icon-btn" aria-label="Pokaż moją pozycję" onClick={() => useStore.getState().setFocus(gps.lat, gps.lon, 15)}>
                ◎
              </button>
            )}
          </div>
          {picking && (
            <div className="banner">
              Dotknij mapy, żeby ustawić punkt startowy.
              <button onClick={() => setPicking(false)}>Anuluj</button>
            </div>
          )}
          {loading && (
            <div className="map-loading">
              <Spinner label={loading} />
            </div>
          )}
        </div>

        <aside className="panel">
          <HikeBar />
          <nav className="tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? 'on' : ''}
                onClick={() => {
                  setTab(t.id);
                  if (mapBig) setMapBig(false);
                }}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
          {error && (
            <div className="error-bar">
              {error} <button onClick={() => useStore.getState().loadArea(true)}>Ponów</button>
            </div>
          )}
          <div className="panel-scroll">
            <Suspense fallback={<div className="panel-inner"><Spinner label="Wczytuję…" /></div>}>
            {mode === 'plan' && !start && (tab === 'trails' || tab === 'food' || tab === 'sights') ? (
              <Welcome onRegion={() => setRegionOpen(true)} />
            ) : tab === 'trails' ? (
              <TrailsPanel />
            ) : tab === 'food' ? (
              <PoisPanel group="food" />
            ) : tab === 'sights' ? (
              <PoisPanel group="sight" />
            ) : tab === 'start' ? (
              <StartPanel onPickRegion={() => setRegionOpen(true)} />
            ) : tab === 'history' ? (
              <HistoryPanel />
            ) : (
              <SharePanel />
            )}
            </Suspense>
          </div>
        </aside>
      </div>
      {regionOpen && <RegionPicker onClose={() => setRegionOpen(false)} />}
    </div>
  );
}

function Welcome({ onRegion }: { onRegion: () => void }) {
  const setTab = useStore((s) => s.setTab);
  return (
    <div className="panel-inner welcome">
      <h2>Zaplanuj dzień w górach</h2>
      <p>Wybierz pasmo (np. Tatry, Karkonosze, Bieszczady) albo wpisz miejscowość, ulicę lub hotel, od którego zaczynasz.</p>
      <div className="row wrap">
        <button className="primary" onClick={onRegion}>
          Wybierz pasmo górskie
        </button>
        <button onClick={() => setTab('start')}>Wpisz miejsce startu</button>
        <button onClick={() => useStore.getState().setMode('live')}>Użyj mojej lokalizacji</button>
      </div>
    </div>
  );
}
