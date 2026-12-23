import { useEffect, useRef, type ReactNode } from 'react';
import { DIFF_COLOR, DIFF_LABEL, type Difficulty } from '../lib/osm';

export function Swatch({ color }: { color: string }) {
  return (
    <span className="swatch" aria-hidden>
      <i style={{ background: color }} />
    </span>
  );
}

export function Diff({ d }: { d: Difficulty }) {
  return (
    <span className="chip" style={{ color: DIFF_COLOR[d], borderColor: DIFF_COLOR[d] }}>
      {DIFF_LABEL[d]}
    </span>
  );
}

export function Sheet({ title, onClose, onBack, children, wide }: { title: string; onClose: () => void; onBack?: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} ref={ref} role="dialog" aria-label={title}>
        <header>
          {onBack && (
            <button className="round" onClick={onBack} aria-label="Wstecz">
              <Icon d={IC.back} size={20} />
            </button>
          )}
          <h2>{title}</h2>
          <button className="round" onClick={onClose} aria-label="Zamknij">
            <Icon d={IC.close} size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <div className="loading">
      <span className="spin" /> {label}
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function ElevationChart({ elev, dist, color = '#d7261e' }: { elev: number[]; dist: number[]; color?: string }) {
  if (elev.length < 2) return null;
  const W = 320;
  const H = 90;
  const min = Math.min(...elev);
  const max = Math.max(...elev);
  const span = Math.max(20, max - min);
  const L = dist[dist.length - 1] || 1;
  const pts = elev.map((e, i) => `${((dist[i] / L) * W).toFixed(1)},${(H - 6 - ((e - min) / span) * (H - 18)).toFixed(1)}`);
  return (
    <figure className="elev">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Profil wysokości">
        <polygon points={`0,${H} ${pts.join(' ')} ${W},${H}`} fill={color} opacity="0.18" />
        <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>
        <span>{Math.round(min)} m</span>
        <span>profil wysokości · maks. {Math.round(max)} m n.p.m.</span>
      </figcaption>
    </figure>
  );
}

export function Progress({ value, color }: { value: number; color?: string }) {
  return (
    <div className="bar" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.min(100, value * 100)}%`, background: color }} />
    </div>
  );
}

export function Icon({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="ic">
      <path d={d} />
    </svg>
  );
}

export const IC = {
  pinned: 'M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v6',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  gps: 'M12 2v3M12 19v3M2 12h3M19 12h3M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  mountain: 'M3 20l6-14 4 8 3-5 5 11z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
  tap: 'M9 11V5a2 2 0 0 1 4 0v6M13 10a2 2 0 0 1 4 0v2M17 11a2 2 0 0 1 4 0v4a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3l-3-5a2 2 0 0 1 3-2l2 2',
  car: 'M5 17h14M6 17v2M18 17v2M4 13l2-6h12l2 6v4H4zM7 13h.01M17 13h.01',
  bed: 'M3 18V7M3 14h18v4M21 14v-3a3 3 0 0 0-3-3h-7v6M7 11a1.5 1.5 0 1 0 0-.01',
  back: 'M15 18l-6-6 6-6',
  chev: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  up: 'M4 18l6-6 4 4 6-8M15 8h5v5',
  ruler: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  walk: 'M13 4a1.5 1.5 0 1 0 0-.01M10 21l2-6 3 3v3M8 12l2-4 4 1 2 3M12 15l-1-4',
  play: 'M7 4l13 8-13 8z',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
  check: 'M4 12l5 5L20 6',
  download: 'M12 3v12M7 10l5 5 5-5M4 20h16',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  food: 'M7 3v8a2 2 0 0 0 4 0V3M9 11v10M17 3c-2 0-3 2-3 6s1 5 3 5v7',
  star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z',
  filter: 'M4 5h16M7 12h10M10 19h4',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  cloud: 'M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z',
};
