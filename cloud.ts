// Podgląd przez chmurę: Firebase Realtime Database (darmowy plan Spark) przez REST + strumień SSE.
// Dane sesji leżą pod kluczem = SHA-256(kod + hasło) – kto nie zna obu, nie znajdzie sesji
// (reguły bazy blokują listowanie). Dzięki temu podgląd pokazuje ostatni stan, nawet gdy telefon jest offline.
import { CapacitorHttp } from '@capacitor/core';
import { sha256 } from './sha256';
import { isNative } from './gps';

const LS = 'ga-db';

export function normalizeDbUrl(v: string): string | null {
  let s = v.trim();
  if (!s) return null;
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  s = s.replace(/\/+$/, '').replace(/\.json$/, '');
  try {
    const u = new URL(s);
    if (!/(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Adres bazy: z linku (?db=), z ustawień aplikacji albo z konfiguracji budowania */
export function cloudUrl(): string | null {
  try {
    const p = new URLSearchParams(location.search).get('db');
    if (p) return normalizeDbUrl(p);
    const ls = localStorage.getItem(LS);
    if (ls) return normalizeDbUrl(ls);
  } catch {
    /* */
  }
  const env = import.meta.env.VITE_SYNC_URL as string | undefined;
  return env ? normalizeDbUrl(env) : null;
}

export function setCloudUrl(v: string | null) {
  if (v) localStorage.setItem(LS, v);
  else localStorage.removeItem(LS);
}

export const cloudKey = (code: string, password: string) => sha256(`gorski-asystent:${code.trim().toUpperCase()}:${password}`);

const path = (base: string, key: string, p = '') => `${base}/sessions/${key}${p ? '/' + p : ''}.json`;

/** Zapytanie HTTP – na Androidzie natywne (WebView ogranicza zapytania w tle po kilku minutach) */
async function http(method: 'GET' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<any> {
  if (isNative()) {
    const r = await CapacitorHttp.request({ url, method, data: body, headers: { 'Content-Type': 'application/json' }, connectTimeout: 15000, readTimeout: 30000 });
    if (r.status >= 400) throw new Error('HTTP ' + r.status);
    return typeof r.data === 'string' && r.data ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? undefined : { 'Content-Type': 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.status === 204 ? null : r.json();
}

/** Sprawdzenie, czy baza działa i reguły pozwalają na zapis */
export async function testCloud(base: string): Promise<string | null> {
  const key = cloudKey('TEST', String(Math.random()));
  try {
    await http('PUT', path(base, key, 'ping'), { ts: Date.now() });
    await http('DELETE', path(base, key));
    return null;
  } catch (e) {
    const m = (e as Error).message;
    if (m.includes('401') || m.includes('403')) return 'Baza odrzuca zapis – wklej reguły z instrukcji (Realtime Database → Rules → Publish).';
    if (m.includes('404')) return 'Nie znaleziono bazy – sprawdź adres.';
    return 'Brak połączenia z bazą – sprawdź adres i internet.';
  }
}

// ———————————————— GOSPODARZ ————————————————

export class CloudHost {
  private lastJson = '';
  private pending: unknown = null;
  private timer: number | null = null;
  private photoTimer: number | null = null;
  private stopped = false;
  constructor(
    private base: string,
    private key: string,
    private onStatus: (ok: boolean, msg: string) => void,
    private photoSource: (already: Set<string>) => Promise<{ id: string; visitId: string; thumb: string; takenAt: number; lat?: number; lon?: number; full: () => Promise<string> }[]>,
  ) {
    this.photoTimer = window.setInterval(() => this.syncPhotos(), 30000);
    setTimeout(() => this.syncPhotos(), 3000);
  }

  /** Wyślij stan (najwyżej co 4 s; jeśli brak sieci – ponów później najnowszy) */
  push(snap: unknown) {
    this.pending = snap;
    if (this.timer || this.stopped) return;
    this.timer = window.setTimeout(() => this.flush(), 1000);
  }

  private async flush() {
    this.timer = null;
    if (this.stopped || this.pending == null) return;
    const json = JSON.stringify(this.pending);
    if (json === this.lastJson) return;
    const body = this.pending;
    try {
      await http('PUT', path(this.base, this.key, 'snap'), body);
      this.lastJson = json;
      this.onStatus(true, 'Wysłano ' + new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch {
      this.onStatus(false, 'Brak zasięgu – wyślę, gdy wróci internet');
      if (!this.timer && !this.stopped) this.timer = window.setTimeout(() => this.flush(), 20000);
    }
  }

  private uploaded(): Set<string> {
    try {
      return new Set(JSON.parse(localStorage.getItem('ga-up:' + this.key) || '[]'));
    } catch {
      return new Set();
    }
  }

  private photoBusy = false;
  async syncPhotos() {
    if (this.photoBusy || this.stopped) return;
    this.photoBusy = true;
    try {
      const done = this.uploaded();
      const list = await this.photoSource(done);
      for (const p of list.slice(0, 10)) {
        if (this.stopped) break;
        await http('PUT', path(this.base, this.key, `photos/${p.visitId}/${p.id}`), { thumb: p.thumb, takenAt: p.takenAt, lat: p.lat ?? null, lon: p.lon ?? null });
        await http('PUT', path(this.base, this.key, `full/${p.id}`), await p.full());
        done.add(p.id);
        localStorage.setItem('ga-up:' + this.key, JSON.stringify([...done]));
      }
    } catch {
      /* spróbujemy za 30 s */
    }
    this.photoBusy = false;
  }

  async stop(deleteData: boolean) {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.photoTimer) clearInterval(this.photoTimer);
    if (deleteData) {
      await http('DELETE', path(this.base, this.key)).catch(() => {});
      localStorage.removeItem('ga-up:' + this.key);
    }
  }
}

// ———————————————— PODGLĄD ————————————————

export class CloudViewer {
  private es: EventSource | null = null;
  constructor(
    private base: string,
    private key: string,
    private on: { snap: (s: any) => void; missing: () => void; error: (msg: string) => void },
  ) {
    this.open();
  }
  private open() {
    this.es?.close();
    const es = new EventSource(path(this.base, this.key, 'snap'));
    this.es = es;
    es.addEventListener('put', (ev) => {
      try {
        const m = JSON.parse((ev as MessageEvent).data);
        if (m.path === '/') m.data ? this.on.snap(m.data) : this.on.missing();
        else this.refetch();
      } catch {
        /* */
      }
    });
    es.addEventListener('patch', () => this.refetch());
    es.addEventListener('cancel', () => this.on.error('Baza odmówiła dostępu – sprawdź reguły bazy.'));
    es.onerror = () => this.on.error('Brak połączenia z bazą – ponawiam…');
  }
  private async refetch() {
    try {
      const s = await http('GET', path(this.base, this.key, 'snap'));
      if (s) this.on.snap(s);
    } catch {
      /* */
    }
  }
  photos(visitId: string) {
    return http('GET', path(this.base, this.key, `photos/${visitId}`)) as Promise<Record<string, { thumb: string; takenAt: number; lat?: number; lon?: number }> | null>;
  }
  full(id: string) {
    return http('GET', path(this.base, this.key, `full/${id}`)) as Promise<string | null>;
  }
  close() {
    this.es?.close();
    this.es = null;
  }
}

/** Zdjęcie średniej wielkości (dataURL JPEG) do wysłania do bazy */
export async function mediumDataUrl(blob: Blob, max = 1280): Promise<string> {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  let q = 0.75;
  let url = c.toDataURL('image/jpeg', q);
  while (url.length > 650000 && q > 0.35) url = c.toDataURL('image/jpeg', (q -= 0.1));
  return url;
}
