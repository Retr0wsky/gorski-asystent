import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, processPhoto, uid, type Photo } from '../lib/db';
import { useStore } from '../store/store';
import { invalidateSharedHistory } from '../lib/share';

export function AddPhotos({ visitId, label = 'Dodaj zdjęcia', camera = false }: { visitId: string; label?: string; camera?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const gps = useStore.getState().gps;
    setBusy(files.length);
    for (const f of Array.from(files)) {
      try {
        const { blob, thumb } = await processPhoto(f);
        await db.photos.put({ id: uid(), visitId, blob, thumb, takenAt: f.lastModified || Date.now(), lat: camera ? gps?.lat : undefined, lon: camera ? gps?.lon : undefined });
      } catch {
        /* pomiń uszkodzony plik */
      }
      setBusy((b) => b - 1);
    }
    invalidateSharedHistory();
    if (ref.current) ref.current.value = '';
  };
  return (
    <>
      <input ref={ref} type="file" accept="image/*" multiple {...(camera ? { capture: 'environment' } : {})} hidden onChange={(e) => onFiles(e.target.files)} />
      <button onClick={() => ref.current?.click()} disabled={busy > 0}>
        {busy > 0 ? `Zapisuję (${busy})…` : label}
      </button>
    </>
  );
}

export function PhotoGrid({ visitId, editable = true }: { visitId: string; editable?: boolean }) {
  const photos = useLiveQuery(() => db.photos.where('visitId').equals(visitId).sortBy('takenAt'), [visitId]) ?? [];
  const [open, setOpen] = useState<Photo | null>(null);
  if (!photos.length) return <p className="muted">Brak zdjęć.</p>;
  return (
    <>
      <div className="photos">
        {photos.map((p) => (
          <button key={p.id} className="ph" onClick={() => setOpen(p)}>
            <img src={p.thumb} alt="" loading="lazy" />
          </button>
        ))}
      </div>
      {open && (
        <Lightbox
          blob={open.blob}
          caption={new Date(open.takenAt).toLocaleString('pl-PL')}
          onClose={() => setOpen(null)}
          onDelete={
            editable
              ? async () => {
                  await db.photos.delete(open.id);
                  invalidateSharedHistory();
                  setOpen(null);
                }
              : undefined
          }
        />
      )}
    </>
  );
}

export function Lightbox({ blob, src, caption, onClose, onDelete }: { blob?: Blob; src?: string; caption?: string; onClose: () => void; onDelete?: () => void }) {
  const [url, setUrl] = useState(src ?? '');
  useEffect(() => {
    if (!blob) return setUrl(src ?? '');
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob, src]);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="lightbox" onClick={(e) => e.target === e.currentTarget && onClose()}>
      {url ? <img src={url} alt={caption ?? ''} /> : <p>Wczytuję…</p>}
      <div className="lb-bar">
        <span>{caption}</span>
        {onDelete &&
          (confirm ? (
            <button className="danger" onClick={onDelete}>
              Na pewno usuń
            </button>
          ) : (
            <button onClick={() => setConfirm(true)}>Usuń</button>
          ))}
        <button onClick={onClose}>Zamknij</button>
      </div>
    </div>
  );
}
