import { useEffect, useState } from 'react';
import { useStore } from '../store/store';

/** Suwak promienia wyszukiwania – lista i okrąg na mapie zmieniają się od razu */
export function RadiusSlider() {
  const radius = useStore((s) => s.radiusKm);
  const setRadius = useStore((s) => s.setRadius);
  const wholeRange = useStore((s) => s.start?.kind === 'region');
  const [v, setV] = useState(radius);
  useEffect(() => setV(radius), [radius]);
  useEffect(() => {
    if (v === radius) return;
    const t = setTimeout(() => setRadius(v), 250);
    return () => clearTimeout(t);
  }, [v]);
  if (wholeRange) return <p className="hint">Pokazuję całe pasmo. Ustaw start (GPS, miejscowość, parking), żeby szukać w wybranym promieniu.</p>;
  return (
    <label className="radius">
      <span>
        W promieniu <b>{v} km</b>
      </span>
      <input type="range" id="radius" min={1} max={30} step={1} value={v} onChange={(e) => setV(+e.target.value)} aria-label="Promień wyszukiwania w km" />
    </label>
  );
}

/** Jesteś poza pasmami górskimi – nic nie szukamy, podpowiadamy najbliższe pasmo */
export function OutsideBox() {
  const outside = useStore((s) => s.outside);
  const setRegion = useStore((s) => s.setRegion);
  if (!outside) return null;
  return (
    <section className="box outside">
      <h3>Jesteś poza pasmami górskimi</h3>
      <p className="muted">W pobliżu nie szukam szlaków ani atrakcji. Najbliższe pasmo: <b>{outside.name}</b>, ok. {outside.km} km stąd.</p>
      <div className="row wrap">
        <button className="primary" onClick={() => setRegion(outside.id)}>
          Pokaż {outside.name}
        </button>
      </div>
    </section>
  );
}
