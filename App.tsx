import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { useStore, type Tab } from './store/store';
import { keepAwake, isNative, watchGps } from './lib/gps';
import { joinSession, resumeHostingIfNeeded, useHost, useViewer } from './lib/share';
import { JoinForm, ViewerBar, ViewerHistory, ViewerMore, ViewerNote, ViewerSync } from './components/Viewer';
import MapView from './components/MapView';
import TrailsPanel from './components/TrailsPanel';
import PoisPanel from './components/PoisPanel';
import BottomSheet from './components/BottomSheet';
import { LocationChip, StartSheet } from './components/StartSheet';
import HikeBar from './components/HikeBar';
import { Icon, Spinner } from './components/ui';
const HistoryPanel = lazy(() => import('./components/HistoryPanel'));
const MorePanel = lazy(() => import('./components/MorePanel'));

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'trails', label: 'Szlaki', icon: <Icon d="M3 20l6-14 4 8 3-5 5 11z" /> },
  { id: 'near', label: 'W okolicy', icon: <Icon d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" /> },
  { id: 'history', label: 'Historia', icon: <Icon d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2" /> },
  { id: 'more', label: 'Więcej', icon: <Icon d="M4 6h16M4 12h16M4 18h16" /> },
];

export default function App() {
  const mode = useStore((s) => s.mode);
  const hike = useStore((s) => s.hike);
  const tab = useStore((s) => s.tab);
  const setTab = useStore((s) => s.setTab);
  const sheet = useStore((s) => s.sheet);
  const setSheet = useStore((s) => s.setSheet);
  const loading = useStore((s) => s.loading);
  const error = useStore((s) => s.error);
  const picking = useStore((s) => s.picking);
  const setPicking = useStore((s) => s.setPicking);
  const startOpen = useStore((s) => s.startOpen);
  const hostOn = useHost((h) => h.status === 'on');
  const hasSnap = useViewer((v) => !!v.snap);
  const viewer = mode === 'viewer';
  // wysokość górnego paska (zmienia się: przejście, podgląd) – panel i przyciski mapy układają się pod nim
  const topRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = topRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (innerWidth < 900) document.documentElement.style.setProperty('--top-real', el.offsetHeight + 'px');
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  // link do podglądu (?sesja=KOD) otwiera tryb podglądu; wznowienie udostępniania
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

  // GPS – w trybie „na żywo”, podczas przejścia i przy udostępnianiu (wtedy także w tle)
  const needGps = mode === 'live' || !!hike || hostOn;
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

  if (viewer && !hasSnap) return <JoinForm />;
  const tabs = viewer ? TABS.map((t) => (t.id === 'more' ? { ...t, label: 'Sesja' } : t)) : TABS;

  return (
    <div className={'app snap-' + sheet + (picking ? ' is-picking' : '') + (viewer ? ' is-viewer' : '')}>
      <header className="topbar" ref={topRef}>
        <div className="brand-row">
          <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
            <rect width="32" height="32" rx="8" fill="#d7261e" />
            <path d="M4 25l8-13 5 8 3-4 8 9z" fill="#fff" />
            <rect x="4" y="5" width="24" height="3" fill="#fff" />
          </svg>
          <span>Górski Asystent</span>
        </div>
        {viewer ? <ViewerBar /> : hike ? <HikeBar /> : <LocationChip />}
      </header>

      <div className="map-wrap">
        <MapView />
        {picking && (
          <div className="banner">
            <span>Dotknij mapy w miejscu, z którego startujesz</span>
            <button onClick={() => { setPicking(false); setSheet('half'); }}>Anuluj</button>
          </div>
        )}
        {loading && (
          <div className="map-loading">
            <Spinner label={loading} />
          </div>
        )}
      </div>

      <nav className="nav" role="tablist" aria-label="Sekcje">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'on' : ''}
            onClick={() => {
              if (tab === t.id) setSheet(sheet === 'peek' ? 'half' : sheet);
              else {
                setTab(t.id);
                if (sheet === 'peek') setSheet('half');
              }
            }}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <BottomSheet>
        {error && (
          <div className="error-bar">
            <span>{error}</span> <button className="small" onClick={() => useStore.getState().loadArea(true)}>Ponów</button>
          </div>
        )}
        <Suspense fallback={<div className="panel-inner"><Spinner label="Wczytuję…" /></div>}>
          {viewer && (tab === 'trails' || tab === 'near') && <ViewerNote />}
          {tab === 'trails' ? <TrailsPanel /> : tab === 'near' ? <PoisPanel /> : tab === 'history' ? viewer ? <ViewerHistory /> : <HistoryPanel /> : viewer ? <ViewerMore /> : <MorePanel />}
        </Suspense>
      </BottomSheet>
      {startOpen && !viewer && <StartSheet />}
      {viewer && <ViewerSync />}
    </div>
  );
}
