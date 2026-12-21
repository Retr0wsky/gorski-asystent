import { useCalmStore } from '../store/calm';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import L from 'leaflet';
import { db, type Visit } from '../lib/db';
import { fmtDuration, fmtKm, type Line } from '../lib/geo';
import { useStore } from '../store/store';
import { regionById } from '../data/regions';
import { invalidateSharedHistory } from '../lib/share';
import { AddPhotos, PhotoGrid } from './Photos';
import { Empty, Progress, Stat, Swatch , IC, Icon } from './ui';

const fmtDate = (t: number) => new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });

export default function HistoryPanel() {
  const [filter, setFilter] = useState<'all' | 'trail' | 'place'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const visits = useLiveQuery(() => db.visits.orderBy('startedAt').reverse().toArray(), []) ?? [];
  const counts = useLiveQuery(async () => {
    const all = await db.photos.toArray();
    const m: Record<string, string[]> = {};
    for (const p of all) (m[p.visitId] ??= []).push(p.thumb);
    return m;
  }, []) ?? {};
  const list = visits.filter((v) => filter === 'all' || v.type === filter);
  const open = visits.find((v) => v.id === openId);
  if (open) return <VisitDetail v={open} onBack={() => setOpenId(null)} />;

  const trails = visits.filter((v) => v.type === 'trail');
  const km = trails.reduce((s, v) => s + (v.walkedM || (v.completed ? v.plannedM ?? 0 : 0)), 0);

  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>Historia</h2>
      </div>
      <div className="stats">
        <Stat label="przebyte szlaki" value={trails.filter((v) => v.completed).length} />
        <Stat label="kilometrów" value={(km / 1000).toFixed(1).replace('.', ',')} />
        <Stat label="odwiedzone miejsca" value={visits.filter((v) => v.type === 'place').length} />
        <Stat label="zdjęć" value={Object.values(counts).reduce((s, a) => s + a.length, 0)} />
      </div>
      <div className="chips">
        <button className={'chip-btn' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>
          Wszystko
        </button>
        <button className={'chip-btn' + (filter === 'trail' ? ' on' : '')} onClick={() => setFilter('trail')}>
          Szlaki
        </button>
        <button className={'chip-btn' + (filter === 'place' ? ' on' : '')} onClick={() => setFilter('place')}>
          Miejsca
        </button>
      </div>
      {!list.length && <Empty>Tu pojawią się przebyte szlaki i odwiedzone miejsca. Rozpocznij przejście albo oznacz szlak lub miejsce jako odwiedzone.</Empty>}
      <ul className="cards">
        {list.map((v) => (
          <li key={v.id}>
            <button className="pcard" onClick={() => setOpenId(v.id)}>
              {v.type === 'trail' ? <Swatch color={v.color ?? '#777'} /> : <span className="dot g-sight" />}
              <div className="tmain">
                <b className="tname">{v.name}</b>
                <small className="muted">
                  {fmtDate(v.startedAt)}
                  {v.type === 'trail' && v.walkedM ? ` · ${fmtKm(v.walkedM)}` : ''}
                  {v.type === 'trail' && v.progress != null ? ` · ${Math.round(v.progress * 100)}%` : ''}
                  {v.category ? ` · ${v.category}` : ''}
                  {!v.endedAt && v.type === 'trail' ? ' · w trakcie' : ''}
                </small>
                {counts[v.id]?.length ? (
                  <span className="thumbs">
                    {counts[v.id].slice(0, 4).map((t, i) => (
                      <img key={i} src={t} alt="" />
                    ))}
                    {counts[v.id].length > 4 && <em>+{counts[v.id].length - 4}</em>}
                  </span>
                ) : null}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function VisitDetail({ v, onBack }: { v: Visit; onBack: () => void }) {
  const s = useCalmStore();
  const [note, setNote] = useState(v.note ?? '');
  const [del, setDel] = useState(false);
  const dur = v.endedAt && v.endedAt - v.startedAt > 60000 ? (v.endedAt - v.startedAt) / 60000 : null;
  const showOnMap = () => {
    const lines: Line[] = v.geometry ?? [];
    const track: Line | undefined = v.track?.map((p) => [p[0], p[1]]);
    if (v.point) {
      s.setOverlay(null);
      s.setFocus(v.point[0], v.point[1], 15);
      return;
    }
    s.setOverlay({ lines, track, color: v.color, label: v.name });
    const pts = [...lines.flat(), ...(track ?? [])];
    if (pts.length) {
      const c = L.latLngBounds(pts as [number, number][]).getCenter();
      s.setFocus(c.lat, c.lng, 13);
    }
  };
  return (
    <div className="panel-inner detail">
      <div className="d-top">
        <button className="round" onClick={() => { s.setOverlay(null); onBack(); }} aria-label="Wróć">
          <Icon d={IC.back} size={20} />
        </button>
        <span className="muted">Historia</span>
      </div>
      <div className="title-row">
        {v.color && <Swatch color={v.color} />}
        <h2>{v.name}</h2>
      </div>
      <p className="muted">
        {fmtDate(v.startedAt)}
        {v.regionId ? ` · ${regionById(v.regionId)?.name ?? ''}` : ''}
        {v.category ? ` · ${v.category}` : ''}
      </p>
      {v.type === 'trail' && (
        <>
          <div className="stats">
            <Stat label="postęp" value={`${Math.round((v.progress ?? 0) * 100)}%`} />
            <Stat label="przebyte (GPS)" value={v.walkedM ? fmtKm(v.walkedM) : '–'} />
            <Stat label="długość trasy" value={v.plannedM ? fmtKm(v.plannedM) : '–'} />
            <Stat label="czas" value={dur ? fmtDuration(dur) : '–'} />
          </div>
          <Progress value={v.progress ?? 0} color={v.color} />
        </>
      )}
      <section className="box">
        <h3>Zdjęcia</h3>
        <PhotoGrid visitId={v.id} />
        <div className="row">
          <AddPhotos visitId={v.id} />
        </div>
      </section>
      <section className="box">
        <h3>Notatka</h3>
        <textarea
          id={'note-' + v.id}
          rows={3}
          value={note}
          placeholder="Jak było? Warunki, z kim, co polecasz…"
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => db.visits.update(v.id, { note })}
        />
      </section>
      <div className="actions">
        <button onClick={showOnMap}>Pokaż na mapie</button>
        {v.type === 'trail' && !v.completed && v.endedAt && (
          <button onClick={() => db.visits.update(v.id, { completed: true, progress: 1 }).then(invalidateSharedHistory)}>Oznacz jako ukończony</button>
        )}
        {del ? (
          <button
            className="danger"
            onClick={async () => {
              await db.photos.where('visitId').equals(v.id).delete();
              await db.visits.delete(v.id);
              invalidateSharedHistory();
              s.setOverlay(null);
              onBack();
            }}
          >
            Usuń wpis i zdjęcia na zawsze
          </button>
        ) : (
          <button onClick={() => setDel(true)}>Usuń z historii</button>
        )}
      </div>
    </div>
  );
}
