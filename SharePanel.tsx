import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { newCode, startHosting, stopHosting, useHost } from '../lib/share';
import { isNative } from '../lib/gps';
import { useStore } from '../store/store';
import { cloudUrl, normalizeDbUrl, setCloudUrl, testCloud } from '../lib/cloud';

export function viewerBaseUrl(): string {
  const env = (import.meta.env.VITE_WEB_URL as string | undefined)?.trim();
  if (isNative()) return env || '';
  return env || location.origin + location.pathname;
}

export default function SharePanel() {
  const h = useHost();
  const setMode = useStore((s) => s.setMode);
  const [pwd, setPwd] = useState(h.password);
  const [code, setCode] = useState(h.code);
  const [copied, setCopied] = useState(false);
  const base = viewerBaseUrl();
  const [db, setDb] = useState(cloudUrl() ?? '');
  const [dbMsg, setDbMsg] = useState<string | null>(null);
  const cloud = cloudUrl();
  const link = base ? `${base}${base.includes('?') ? '&' : '?'}sesja=${h.code}${cloud ? '&db=' + encodeURIComponent(cloud.replace('https://', '')) : ''}` : '';
  const qr = useMemo(() => {
    if (!link) return '';
    const q = qrcode(0, 'M');
    q.addData(link);
    q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [link]);
  const on = h.status === 'on' || h.status === 'starting';

  const copy = async () => {
    const text = `Podgląd mojej wycieczki: ${link}\nKod sesji: ${h.code}\nHasło: ${h.password}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Górski Asystent – podgląd', text });
      else {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      /* anulowano */
    }
  };

  return (
    <div className="share">
      <section className="box">
        <h3>Udostępnij podgląd na żywo</h3>
        <p className="muted">
          Osoba z iPhone’em (lub dowolnym komputerem) otwiera stronę, wpisuje kod sesji i hasło i widzi Twoją pozycję, wybrany szlak, postęp trasy, historię i zdjęcia. Aplikacja musi być
          otwarta i mieć internet.
        </p>
        <label className="field">
          <span>Kod sesji</span>
          <div className="row">
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} disabled={on} className="mono" />
            <button onClick={() => setCode(newCode())} disabled={on}>
              Nowy
            </button>
          </div>
        </label>
        <label className="field">
          <span>Hasło (min. 4 znaki)</span>
          <input type="password" id="share-password" value={pwd} onChange={(e) => setPwd(e.target.value)} disabled={on} autoComplete="new-password" />
        </label>
        <div className="row wrap">
          {!on ? (
            <button className="primary" disabled={pwd.length < 4 || code.length < 4} onClick={() => startHosting(code, pwd)}>
              Rozpocznij udostępnianie
            </button>
          ) : (
            <>
              <button className="danger" onClick={() => stopHosting()}>
                Zatrzymaj udostępnianie
              </button>
              {cloud && (
                <button onClick={() => stopHosting(true, true)} title="Usuwa pozycję, historię i zdjęcia tej sesji z bazy">
                  Zatrzymaj i usuń z chmury
                </button>
              )}
            </>
          )}
          <span className={'status s-' + h.status}>
            {h.status === 'on' ? `Aktywne · oglądających: ${h.viewers}` : h.status === 'starting' ? 'Uruchamiam…' : h.status === 'error' ? 'Błąd' : 'Wyłączone'}
          </span>
        </div>
        {h.message && <p className="warn-t">{h.message}</p>}
        {on && cloud && h.cloud && <p className={h.cloud.ok ? 'ok small' : 'warn-t'}>Chmura: {h.cloud.msg}</p>}
      </section>

      {on && (
        <section className="box share-card">
          {qr ? <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
          <div>
            <p>
              Kod: <b className="mono big">{h.code}</b>
            </p>
            {link ? (
              <p className="break">
                Link: <a href={link}>{link}</a>
              </p>
            ) : (
              <p className="warn-t">Brak adresu strony podglądu – ustaw VITE_WEB_URL podczas budowania aplikacji (patrz README).</p>
            )}
            <button onClick={copy}>{copied ? 'Skopiowano' : 'Wyślij link, kod i hasło'}</button>
            {!cloud && (
              <p className="warn-t small">
                Bez chmury podgląd łączy się bezpośrednio z tym telefonem: działa tylko, gdy aplikacja jest otwarta na ekranie, a w sieci komórkowej często się nie udaje. Najpewniejszy jest „Podgląd przez chmurę” poniżej.
              </p>
            )}
          </div>
        </section>
      )}

      <details className="box">
        <summary>
          <b>Podgląd przez chmurę (Firebase)</b> <span className={cloud ? 'chip ok' : 'chip'}>{cloud ? 'włączony' : 'wyłączony'}</span>
        </summary>
        <p className="muted">
          {cloud
            ? 'Włączone: podgląd pokazuje ostatnią pozycję, historię i zdjęcia nawet wtedy, gdy ten telefon jest bez zasięgu albo wyłączony.'
            : 'Wyłączone: podgląd działa tylko, gdy ta aplikacja jest otwarta i online. Wklej adres swojej bazy Firebase, żeby to zmienić (instrukcja w README).'}
        </p>
        <label className="field">
          <span>Adres bazy Realtime Database</span>
          <input id="db-url" value={db} onChange={(e) => setDb(e.target.value)} placeholder="https://twoj-projekt-default-rtdb.europe-west1.firebasedatabase.app" disabled={on} />
        </label>
        <div className="row wrap">
          <button
            disabled={on}
            onClick={async () => {
              if (!db.trim()) {
                setCloudUrl(null);
                setDbMsg('Chmura wyłączona.');
                return;
              }
              const n = normalizeDbUrl(db);
              if (!n) return setDbMsg('To nie wygląda na adres bazy Firebase (…firebaseio.com lub …firebasedatabase.app).');
              setDbMsg('Sprawdzam bazę…');
              const err = await testCloud(n);
              if (err) return setDbMsg(err);
              setCloudUrl(n);
              setDb(n);
              setDbMsg('Baza działa – zapisano.');
            }}
          >
            Zapisz i sprawdź
          </button>
          {dbMsg && <span className="small">{dbMsg}</span>}
        </div>
      </details>

      <section className="box">
        <h3>Chcesz podejrzeć czyjąś sesję?</h3>
        <button onClick={() => setMode('viewer')}>Dołącz do sesji (kod + hasło)</button>
      </section>
    </div>
  );
}
