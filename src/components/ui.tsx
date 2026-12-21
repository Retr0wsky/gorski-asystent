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

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'sheet' + (wide ? ' wide' : '')} ref={ref} role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Zamknij">
            ✕
          </button>
        </header>
        <div className="sheet-body">{children}</div>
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
