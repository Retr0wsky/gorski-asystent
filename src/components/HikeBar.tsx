import { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import { fmtDuration, fmtKm } from '../lib/geo';
import { Progress, Swatch } from './ui';
import { AddPhotos } from './Photos';
import { invalidateSharedHistory } from '../lib/share';

export default function HikeBar() {
  const h = useStore((s) => s.hike);
  const gps = useStore((s) => s.gps);
  const gpsError = useStore((s) => s.gpsError);
  const stopHike = useStore((s) => s.stopHike);
  const selectTrail = useStore((s) => s.selectTrail);
  const [ask, setAsk] = useState(false);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(id);
  }, []);
  if (!h) return null;
  const pct = Math.round(h.progress * 100);
  const elapsed = (Date.now() - h.startedAt) / 60000;
  const stop = async (done: boolean) => {
    await stopHike(done);
    invalidateSharedHistory();
    setAsk(false);
  };

  return (
    <div className={'hike' + (open ? '' : ' closed')}>
      <button className="hike-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Swatch color={h.color} />
        <span className="hike-name">{h.trailName}</span>
        <span className="hike-sub">{fmtKm(Math.max(0, h.totalM - h.doneM))} do celu · ok. {fmtDuration(h.etaMin)}</span>
        <b className="pct">{pct}%</b>
      </button>
      <Progress value={h.progress} color={h.color} />
      {!gps && <p className="warn-t">{gpsError ?? 'Czekam na sygnał GPS…'}</p>}
      {gps && h.offTrailM > 80 && <p className="warn-t">Jesteś {fmtKm(h.offTrailM)} od szlaku.</p>}
      {open && (
        <div className="hike-body">
          <div className="stats">
            <div className="stat">
              <b>{fmtKm(h.doneM)}</b>
              <span>z {fmtKm(h.totalM)} trasy</span>
            </div>
            <div className="stat">
              <b>{fmtKm(Math.max(0, h.totalM - h.doneM))}</b>
              <span>zostało · ok. {fmtDuration(h.etaMin)}</span>
            </div>
            <div className="stat">
              <b>{fmtKm(h.walkedM)}</b>
              <span>przebyte wg GPS</span>
            </div>
            <div className="stat">
              <b>{fmtDuration(elapsed)}</b>
              <span>w drodze</span>
            </div>
          </div>
          {h.finished && <p className="ok">Cel osiągnięty! Możesz zakończyć przejście i zapisać je w historii.</p>}
          <div className="row wrap">
            <AddPhotos visitId={h.visitId} label="Zrób / dodaj zdjęcie" camera />
            <button onClick={() => { selectTrail(h.trailId); useStore.getState().setTab('trails'); useStore.getState().setSheet('half'); setOpen(false); }}>Szczegóły szlaku</button>
            {ask ? (
              <>
                <button className="primary" onClick={() => stop(true)}>
                  Ukończony
                </button>
                <button onClick={() => stop(false)}>Przerwany</button>
                <button onClick={() => setAsk(false)}>Anuluj</button>
              </>
            ) : (
              <button className="danger" onClick={() => setAsk(true)}>
                Zakończ
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
