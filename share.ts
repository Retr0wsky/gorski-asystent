// Udostępnianie sesji na żywo: aplikacja główna (Android) = gospodarz, strona WWW (iPhone) = podgląd.
// Połączenie peer-to-peer (WebRTC) przez publiczny serwer sygnalizacyjny PeerJS – bez własnego backendu.
// Dostęp chroni kod sesji + hasło (wyzwanie-odpowiedź SHA-256, hasło nie jest przesyłane).
import type Peer from 'peerjs';
import type { DataConnection } from 'peerjs';

// biblioteka PeerJS ładowana dopiero, gdy ktoś udostępnia albo ogląda sesję (mniejszy start aplikacji)
const loadPeer = () => import('peerjs').then((m) => m.default);
import { create } from 'zustand';
import { db, type Visit } from './db';
import { simplify, type Line } from './geo';
import { sha256 } from './sha256';
import { useStore } from '../store/store';
import type { Poi } from './osm';
import { regionById } from '../data/regions';
import { CloudHost, CloudViewer, cloudKey, cloudUrl, mediumDataUrl } from './cloud';

const PREFIX = 'gorski-asystent-v1-';

// Opcjonalnie własny serwer PeerJS (domyślnie publiczny 0.peerjs.com)
const env = import.meta.env;
const peerOpts = () => ({
  debug: 0,
  ...(env.VITE_PEER_HOST
    ? {
        host: env.VITE_PEER_HOST as string,
        port: env.VITE_PEER_PORT ? +env.VITE_PEER_PORT : undefined,
        path: (env.VITE_PEER_PATH as string) || '/',
        secure: env.VITE_PEER_SECURE !== 'false',
      }
    : {}),
});
const peerId = (code: string) => PREFIX + code.toLowerCase();

export interface Snapshot {
  ts: number;
  mode: string;
  region?: string;
  start?: { lat: number; lon: number; label: string; kind: string } | null;
  gps?: { lat: number; lon: number; acc: number; ts: number } | null;
  trail?: { id: string; name: string; color: string; colorName: string; lengthM: number; lines: Line[] } | null;
  hike?: {
    trailName: string;
    color: string;
    progress: number;
    doneM: number;
    totalM: number;
    walkedM: number;
    etaMin: number;
    startedAt: number;
    offTrailM: number;
    finished: boolean;
    track: [number, number][];
  } | null;
  history: { id: string; name: string; type: string; color?: string; startedAt: number; walkedM?: number; progress?: number; completed?: boolean; photos: number }[];
  /** co gospodarz ma teraz otwarte – podgląd przechodzi tam sam */
  view?: {
    regionId: string | null;
    radiusKm: number;
    tab: string;
    nearGroup: string;
    trailId: string | null;
    poi: { id: string; name: string; lat: number; lon: number; group: string; kind: string } | null;
  };
  /** miejsca przypięte przez gospodarza */
  pins?: Poi[];
}

export interface SharedPhoto {
  id: string;
  visitId: string;
  thumb: string;
  takenAt: number;
  lat?: number;
  lon?: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');

// ————————————————— GOSPODARZ —————————————————

interface HostState {
  status: 'off' | 'starting' | 'on' | 'error';
  code: string;
  password: string;
  viewers: number;
  message: string | null;
  /** tryb chmury: ostatni stan wysyłki */
  cloud: { ok: boolean; msg: string } | null;
}

export const useHost = create<HostState>(() => {
  let saved: Partial<HostState> = {};
  try {
    saved = JSON.parse(localStorage.getItem('ga-host') || '{}');
  } catch {
    /* */
  }
  return { status: 'off', code: saved.code || newCode(), password: saved.password || '', viewers: 0, message: null, cloud: null };
});

let peer: Peer | null = null;
const authed = new Set<DataConnection>();
let unsub: (() => void) | null = null;
let pushTimer: number | null = null;
let historyCache: Snapshot['history'] = [];
let historyAt = 0;
const failures: number[] = [];

async function buildHistory(): Promise<Snapshot['history']> {
  if (Date.now() - historyAt < 15000) return historyCache;
  const visits: Visit[] = await db.visits.orderBy('startedAt').reverse().limit(40).toArray();
  const out = [];
  for (const v of visits) {
    const photos = await db.photos.where('visitId').equals(v.id).count();
    out.push({ id: v.id, name: v.name, type: v.type, color: v.color, startedAt: v.startedAt, walkedM: v.walkedM, progress: v.progress, completed: v.completed, photos });
  }
  historyCache = out;
  historyAt = Date.now();
  return out;
}

export function invalidateSharedHistory() {
  historyAt = 0;
  schedulePush();
  cloudHost?.syncPhotos();
}

async function snapshot(): Promise<Snapshot> {
  const s = useStore.getState();
  const tid = s.hike?.trailId ?? s.selectedTrailId;
  const t = s.trails.find((x) => x.id === tid);
  return {
    ts: Date.now(),
    mode: s.mode,
    region: regionById(s.regionId)?.name,
    start: s.start,
    gps: s.gps ? { lat: s.gps.lat, lon: s.gps.lon, acc: s.gps.acc, ts: s.gps.ts } : null,
    trail: t ? { id: t.id, name: t.name, color: t.color, colorName: t.colorName, lengthM: t.lengthM, lines: t.lines.map((l) => simplify(l, 3)) } : s.hike ? { id: s.hike.trailId, name: s.hike.trailName, color: s.hike.color, colorName: '', lengthM: s.hike.totalM, lines: [simplify(s.hike.line, 3)] } : null,
    hike: s.hike
      ? {
          trailName: s.hike.trailName,
          color: s.hike.color,
          progress: s.hike.progress,
          doneM: s.hike.doneM,
          totalM: s.hike.totalM,
          walkedM: s.hike.walkedM,
          etaMin: s.hike.etaMin,
          startedAt: s.hike.startedAt,
          offTrailM: s.hike.offTrailM,
          finished: s.hike.finished,
          track: simplify(s.hike.track.map((p) => [p[0], p[1]] as [number, number]), 2),
        }
      : null,
    history: await buildHistory(),
    pins: s.pins,
    view: (() => {
      const p = s.pois.find((x) => x.id === s.selectedPoiId) ?? s.pins.find((x) => x.id === s.selectedPoiId);
      return {
        regionId: s.regionId,
        radiusKm: s.radiusKm,
        tab: s.tab,
        nearGroup: s.nearGroup,
        trailId: s.selectedTrailId,
        poi: p ? { id: p.id, name: p.name, lat: p.lat, lon: p.lon, group: p.group, kind: p.kind } : null,
      };
    })(),
  };
}

/** zmiana tego, co gospodarz ogląda – wysyłamy od razu, a nie co kilka sekund */
type St = ReturnType<typeof useStore.getState>;
const viewChanged = (a: St, b: St) =>
  a.selectedTrailId !== b.selectedTrailId || a.selectedPoiId !== b.selectedPoiId || a.tab !== b.tab || a.nearGroup !== b.nearGroup || a.start !== b.start || a.radiusKm !== b.radiusKm || a.regionId !== b.regionId || a.mode !== b.mode || !!a.hike !== !!b.hike || a.pins !== b.pins;

let cloudHost: CloudHost | null = null;
let cloudTimer: number | null = null;

function schedulePush(urgent = false) {
  if (urgent) {
    if (cloudTimer) clearTimeout(cloudTimer);
    if (pushTimer) clearTimeout(pushTimer);
    cloudTimer = pushTimer = null;
  }
  if (cloudHost) {
    // zbieramy zmiany przez 4 s i dopiero wtedy budujemy stan (nie przy każdym odczycie GPS)
    if (cloudTimer) return;
    cloudTimer = window.setTimeout(() => {
      cloudTimer = null;
      snapshot().then((snap) => cloudHost?.push(snap));
    }, urgent ? 250 : 4000);
  }
  if (!authed.size || pushTimer) return;
  pushTimer = window.setTimeout(async () => {
    pushTimer = null;
    const snap = await snapshot();
    for (const c of authed) if (c.open) c.send({ t: 'snap', snap });
  }, urgent ? 150 : 1500);
}

function handleConn(conn: DataConnection) {
  const nonce = Math.random().toString(36).slice(2) + Date.now();
  let ok = false;
  conn.on('open', () => conn.send({ t: 'challenge', nonce }));
  conn.on('data', async (raw: unknown) => {
    const m = raw as any;
    if (!ok) {
      if (m?.t !== 'auth') return;
      const now = Date.now();
      while (failures.length && now - failures[0] > 60000) failures.shift();
      if (failures.length >= 6) {
        conn.send({ t: 'denied', reason: 'Zbyt wiele prób. Spróbuj za minutę.' });
        return setTimeout(() => conn.close(), 300);
      }
      const { code, password } = useHost.getState();
      const expected = sha256(`${password}:${nonce}:${code}`);
      if (m.hash !== expected) {
        failures.push(now);
        conn.send({ t: 'denied', reason: 'Nieprawidłowe hasło.' });
        return setTimeout(() => conn.close(), 300);
      }
      ok = true;
      authed.add(conn);
      useHost.setState({ viewers: authed.size });
      conn.send({ t: 'ok' });
      conn.send({ t: 'snap', snap: await snapshot() });
      return;
    }
    if (m?.t === 'photos') {
      const photos = await db.photos.where('visitId').equals(m.visitId).toArray();
      conn.send({ t: 'photos', visitId: m.visitId, photos: photos.map((p) => ({ id: p.id, visitId: p.visitId, thumb: p.thumb, takenAt: p.takenAt, lat: p.lat, lon: p.lon })) });
    } else if (m?.t === 'photo') {
      const p = await db.photos.get(m.id);
      if (p) conn.send({ t: 'photo', id: p.id, type: p.blob.type, data: await p.blob.arrayBuffer() });
    }
  });
  const drop = () => {
    authed.delete(conn);
    useHost.setState({ viewers: authed.size });
  };
  conn.on('close', drop);
  conn.on('error', drop);
}

export function startHosting(code: string, password: string) {
  stopHosting(false);
  useHost.setState({ code, password, status: 'starting', message: null, cloud: null });
  localStorage.setItem('ga-host', JSON.stringify({ code, password, on: true }));
  const base = cloudUrl();
  if (base) {
    // tryb chmury – podgląd działa nawet, gdy ten telefon jest offline
    cloudHost = new CloudHost(
      base,
      cloudKey(code, password),
      (ok, msg) => useHost.setState({ cloud: { ok, msg }, status: 'on' }),
      async (already) => {
        const visits = await db.visits.orderBy('startedAt').reverse().limit(40).toArray();
        const ids = new Set(visits.map((v) => v.id));
        const photos = (await db.photos.toArray()).filter((p) => ids.has(p.visitId) && !already.has(p.id));
        return photos.map((p) => ({ id: p.id, visitId: p.visitId, thumb: p.thumb, takenAt: p.takenAt, lat: p.lat, lon: p.lon, full: () => mediumDataUrl(p.blob) }));
      },
    );
    useHost.setState({ status: 'on' });
    historyAt = 0;
    schedulePush();
    // „bicie serca” co minutę – podgląd wie, że telefon jest online, nawet gdy stoisz w miejscu
    const hb = window.setInterval(() => schedulePush(), 60000);
    cloudHb = hb;
  }
  // połączenie bezpośrednie działa zawsze (także obok chmury) – dla podglądów bez adresu bazy
  let retry = 0;
  const open = async () => {
    const PeerCls = await loadPeer();
    if (useHost.getState().status === 'off') return; // zatrzymano w międzyczasie
    peer = new PeerCls(peerId(code), peerOpts());
    peer.on('open', () => {
      retry = 0;
      useHost.setState({ status: 'on', message: null });
    });
    peer.on('connection', handleConn);
    peer.on('disconnected', () => {
      if (peer && !peer.destroyed) setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 3000);
    });
    peer.on('error', (err: any) => {
      if (err?.type === 'unavailable-id') {
        // poprzednia sesja jeszcze wisi na serwerze – ponów za chwilę
        if (!cloudHost) useHost.setState({ status: 'starting', message: 'Odnawiam sesję…' });
        peer?.destroy();
        peer = null;
        if (retry++ < 12) setTimeout(open, 5000);
        else useHost.setState({ status: 'error', message: 'Ten kod sesji jest zajęty. Wygeneruj nowy.' });
      } else if (err?.type === 'network' || err?.type === 'server-error' || err?.type === 'socket-error') {
        useHost.setState({ message: 'Brak połączenia z serwerem – ponawiam…' });
      }
    });
  };
  open();
  const unsubStore = useStore.subscribe((a, b) => schedulePush(viewChanged(a, b)));
  unsub = () => {
    if (cloudHb) clearInterval(cloudHb);
    cloudHb = null;
    unsubStore();
  };
}
let cloudHb: number | null = null;

export function stopHosting(forget = true, deleteCloud = false) {
  unsub?.();
  unsub = null;
  cloudHost?.stop(deleteCloud);
  cloudHost = null;
  for (const c of authed) c.close();
  authed.clear();
  peer?.destroy();
  peer = null;
  useHost.setState({ status: 'off', viewers: 0, message: null });
  if (forget) {
    const { code, password } = useHost.getState();
    localStorage.setItem('ga-host', JSON.stringify({ code, password, on: false }));
  }
}

export function resumeHostingIfNeeded() {
  try {
    const s = JSON.parse(localStorage.getItem('ga-host') || '{}');
    if (s.on && s.code && s.password) startHosting(s.code, s.password);
  } catch {
    /* */
  }
}

// ————————————————— PODGLĄD (np. iPhone w przeglądarce) —————————————————

interface ViewerState {
  status: 'idle' | 'connecting' | 'live' | 'offline' | 'denied';
  code: string;
  message: string | null;
  snap: Snapshot | null;
  photos: Record<string, SharedPhoto[]>;
  full: Record<string, string>; // id -> objectURL
}

export const useViewer = create<ViewerState>(() => ({ status: 'idle', code: '', message: null, snap: null, photos: {}, full: {} }));

let vCloud: CloudViewer | null = null;
let vPeer: Peer | null = null;
let vConn: DataConnection | null = null;
let vTimer: number | null = null;
let vCreds: { code: string; password: string } | null = null;

/** W pole kodu można wkleić cały link z aplikacji – wyciągamy z niego kod i adres bazy */
export function parseSessionInput(raw: string): { code: string; db: string | null } {
  const t = raw.trim();
  const m = t.match(/[?&]sesja=([A-Za-z0-9]+)/);
  if (m) {
    const db = t.match(/[?&]db=([^&#\s]+)/);
    return { code: m[1].toUpperCase(), db: db ? decodeURIComponent(db[1]) : null };
  }
  return { code: t.replace(/[^A-Za-z0-9]/g, '').toUpperCase(), db: null };
}

let p2pTries = 0;

export function joinSession(code: string, password: string) {
  leaveSession();
  p2pTries = 0;
  code = code.trim().toUpperCase();
  vCreds = { code, password };
  useViewer.setState({ status: 'connecting', code, message: 'Łączę z aplikacją…', snap: null });
  sessionStorage.setItem('ga-view', JSON.stringify(vCreds));
  const base = cloudUrl();
  if (base) {
    vCloud = new CloudViewer(base, cloudKey(code, password), {
      snap: (snap: Snapshot) => useViewer.setState({ snap, status: Date.now() - (snap.ts || 0) < 120000 ? 'live' : 'offline', message: null }),
      missing: () => {
        useViewer.setState({ status: 'denied', message: 'Nie znaleziono sesji. Sprawdź kod i hasło albo poczekaj, aż aplikacja główna wyśle dane.' });
      },
      error: (msg) => {
        const st = useViewer.getState();
        if (st.status === 'denied') return; // zostaw komunikat o złym kodzie/haśle
        if (st.snap) useViewer.setState({ status: 'offline' });
        else useViewer.setState({ status: 'connecting', message: msg });
      },
    });
    return;
  }
  loadPeer().then((PeerCls) => {
    if (!vCreds) return;
    vPeer = new PeerCls(peerOpts());
    vPeer.on('open', connect);
    vPeer.on('error', onViewerPeerError);
  });
}

function onViewerPeerError(err: any) {
  {
    if (err?.type === 'peer-unavailable') {
      useViewer.setState({ status: 'offline', message: 'Nie widzę telefonu z tym kodem. Sprawdź kod oraz czy w aplikacji jest włączone udostępnianie i czy jest otwarta na ekranie. Ponawiam co 10 s…' });
      scheduleReconnect();
    } else if (err?.type === 'network' || err?.type === 'server-error') {
      useViewer.setState({ status: 'offline', message: 'Brak połączenia z serwerem. Ponawiam…' });
      scheduleReconnect();
    }
  }
}

function scheduleReconnect() {
  if (vTimer || !vCreds) return;
  vTimer = window.setTimeout(() => {
    vTimer = null;
    if (!vPeer || vPeer.destroyed) return vCreds && joinSession(vCreds.code, vCreds.password);
    if (vPeer.disconnected) vPeer.reconnect();
    connect();
  }, 10000);
}

function connect() {
  if (!vPeer || !vCreds) return;
  const creds = vCreds;
  vConn?.close();
  const conn = vPeer.connect(peerId(creds.code), { reliable: true });
  vConn = conn;
  // jeśli połączenie nie zestawi się w 12 s – spróbuj ponownie
  window.setTimeout(() => {
    if (vConn === conn && vCreds && (useViewer.getState().status === 'connecting' || useViewer.getState().status === 'offline') && !conn.open) {
      conn.close();
      vConn = null;
      p2pTries++;
      if (p2pTries >= 2)
        useViewer.setState({
          status: 'connecting',
          message:
            'Telefon z aplikacją jest online, ale nie da się z nim połączyć bezpośrednio – sieć komórkowa często to blokuje. Sprawdź, czy aplikacja jest otwarta na ekranie. Najpewniej działa „Podgląd przez chmurę” (Firebase) – włącz go w aplikacji i wyślij nowy link. Ponawiam…',
        });
      connect();
    }
  }, 12000);
  conn.on('data', (raw: unknown) => {
    const m = raw as any;
    if (m.t === 'challenge') conn.send({ t: 'auth', hash: sha256(`${creds.password}:${m.nonce}:${creds.code}`) });
    else if (m.t === 'ok') useViewer.setState({ status: 'live', message: null });
    else if (m.t === 'denied') {
      vCreds = null;
      sessionStorage.removeItem('ga-view');
      useViewer.setState({ status: 'denied', message: m.reason });
    } else if (m.t === 'snap') useViewer.setState({ snap: m.snap, status: 'live' });
    else if (m.t === 'photos') useViewer.setState({ photos: { ...useViewer.getState().photos, [m.visitId]: m.photos } });
    else if (m.t === 'photo') {
      const url = URL.createObjectURL(new Blob([m.data], { type: m.type || 'image/jpeg' }));
      useViewer.setState({ full: { ...useViewer.getState().full, [m.id]: url } });
    }
  });
  conn.on('close', () => {
    if (conn !== vConn) return;
    if (vCreds && useViewer.getState().status !== 'denied') {
      useViewer.setState({ status: 'offline', message: 'Połączenie przerwane – aplikacja główna mogła zostać zamknięta. Ponawiam…' });
      scheduleReconnect();
    }
  });
}

export function requestPhotos(visitId: string) {
  if (vCloud) {
    vCloud
      .photos(visitId)
      .then((m) => {
        const photos: SharedPhoto[] = Object.entries(m || {}).map(([id, p]) => ({ id, visitId, thumb: p.thumb, takenAt: p.takenAt, lat: p.lat, lon: p.lon }));
        photos.sort((a, b) => a.takenAt - b.takenAt);
        useViewer.setState({ photos: { ...useViewer.getState().photos, [visitId]: photos } });
      })
      .catch(() => {});
    return;
  }
  vConn?.open && vConn.send({ t: 'photos', visitId });
}
export function requestPhoto(id: string) {
  if (vCloud) {
    vCloud
      .full(id)
      .then((url) => url && useViewer.setState({ full: { ...useViewer.getState().full, [id]: url } }))
      .catch(() => {});
    return;
  }
  vConn?.open && vConn.send({ t: 'photo', id });
}

export function leaveSession() {
  vCloud?.close();
  vCloud = null;
  if (vTimer) clearTimeout(vTimer);
  vTimer = null;
  vConn?.close();
  vConn = null;
  vPeer?.destroy();
  vPeer = null;
}

export function forgetViewer() {
  vCreds = null;
  sessionStorage.removeItem('ga-view');
  leaveSession();
  useViewer.setState({ status: 'idle', snap: null, message: null, photos: {}, full: {} });
}
