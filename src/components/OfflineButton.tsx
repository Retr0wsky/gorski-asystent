import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { deletePack, downloadPack, estimate } from '../lib/offline';
import type { Line } from '../lib/geo';
import type { Trail } from '../lib/osm';

export default function OfflineButton({ trail, extra }: { trail: Trail; extra?: Line }) {
  const pack = useLiveQuery(() => db.packs.filter((p) => p.refId === trail.id).first(), [trail.id]);
  const lines = useMemo(() => [...trail.lines, ...(extra ? [extra] : [])], [trail.id, extra?.length]);
  const est = useMemo(() => estimate(lines), [lines]);
  const [prog, setProg] = useState<[number, number] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (pack)
    return (
      <span className="row tight">
        <span className="chip ok">mapa offline zapisana</span>
        <button className="small" onClick={() => deletePack(pack.id)}>
          Usuń mapę
        </button>
      </span>
    );
  if (prog)
    return (
      <span className="offline-prog">
        Pobieram mapę… {Math.round((prog[0] / prog[1]) * 100)}%
        <span className="bar">
          <i style={{ width: `${(prog[0] / prog[1]) * 100}%` }} />
        </span>
      </span>
    );
  return (
    <>
      <button
        onClick={async () => {
          setErr(null);
          setProg([0, est.tiles]);
          try {
            await downloadPack(trail.name, lines, trail.id, (d, t) => setProg([d, t]));
          } catch (e) {
            setErr((e as Error).message);
          }
          setProg(null);
        }}
      >
        Pobierz mapę offline (~{Math.max(1, Math.round(est.mb))} MB)
      </button>
      {err && <p className="error">{err}</p>}
    </>
  );
}

export function OfflinePacks() {
  const packs = useLiveQuery(() => db.packs.orderBy('createdAt').reverse().toArray(), []) ?? [];
  if (!packs.length) return <p className="muted">Brak zapisanych map. W szczegółach szlaku kliknij „Pobierz mapę offline” – mapa zadziała bez zasięgu.</p>;
  return (
    <ul className="mini">
      {packs.map((p) => (
        <li key={p.id}>
          <span>
            <b>{p.name}</b>
            <small className="muted">
              {' '}
              · {(p.bytes / 1048576).toFixed(1)} MB · {new Date(p.createdAt).toLocaleDateString('pl-PL')}
            </small>
          </span>
          <button className="small" onClick={() => deletePack(p.id)}>
            Usuń
          </button>
        </li>
      ))}
    </ul>
  );
}
