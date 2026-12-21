import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore, type Snap } from '../store/store';

const PEEK = 92;
const mobile = () => innerWidth < 900;

/** Ile pikseli od dołu mapy zasłania panel (telefon) – do centrowania mapy */
export let sheetInset = 0;

function visibleFor(snap: Snap, avail: number) {
  return snap === 'peek' ? PEEK : snap === 'half' ? Math.round(avail * 0.48) : avail;
}

/**
 * Telefon: panel wysuwany od dołu nad mapą (3 pozycje, przeciąganie za uchwyt).
 * Komputer: zwykła kolumna z lewej strony.
 */
export default function BottomSheet({ children }: { children: ReactNode }) {
  const snap = useStore((s) => s.sheet);
  const setSheet = useStore((s) => s.setSheet);
  const ref = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ y: number; vis: number; t: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setAvail(el.clientHeight));
    ro.observe(el);
    setAvail(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const isMobile = mobile();
  const vis = drag ?? visibleFor(snap, avail);

  useEffect(() => {
    const inset = isMobile ? visibleFor(snap, avail) : 0;
    sheetInset = inset;
    document.documentElement.style.setProperty('--sheet-vis', inset + 'px');
  }, [snap, avail, isMobile]);

  // nowa zawartość (inna zakładka, szczegóły szlaku) – zacznij od góry
  const tab = useStore((s) => s.tab);
  const trail = useStore((s) => s.selectedTrailId);
  const poi = useStore((s) => s.selectedPoiId);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [tab, trail, poi]);

  const down = (e: React.PointerEvent) => {
    if (!isMobile) return;
    start.current = { y: e.clientY, vis, t: Date.now(), moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const dy = s.y - e.clientY;
    if (Math.abs(dy) > 6) s.moved = true;
    if (s.moved) setDrag(Math.max(PEEK - 30, Math.min(avail, s.vis + dy)));
  };
  const up = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    if (!s.moved) {
      // dotknięcie uchwytu: przełącz wysokość
      setSheet(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half');
      setDrag(null);
      return;
    }
    const v = (s.y - e.clientY) / Math.max(1, Date.now() - s.t); // px/ms, + w górę
    const now = drag ?? s.vis;
    let target: Snap;
    if (v > 0.6) target = snap === 'peek' ? 'half' : 'full';
    else if (v < -0.6) target = snap === 'full' ? 'half' : 'peek';
    else {
      const opts: Snap[] = ['peek', 'half', 'full'];
      target = opts.reduce((a, b) => (Math.abs(visibleFor(b, avail) - now) < Math.abs(visibleFor(a, avail) - now) ? b : a));
    }
    setSheet(target);
    setDrag(null);
  };

  return (
    <section
      ref={ref}
      className={'sheet-panel' + (drag != null ? ' dragging' : '')}
      style={isMobile && avail ? { transform: `translateY(${avail - vis}px)` } : undefined}
      aria-label="Panel"
    >
      <div className="grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <i />
      </div>
      <div className="sheet-scroll" ref={scrollRef} style={isMobile && avail ? { paddingBottom: avail - visibleFor(snap, avail) } : undefined}>
        {children}
      </div>
    </section>
  );
}
