import { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import { GROUPS, REGIONS, regionById } from '../data/regions';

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
/** Poza górami: od razu wybór pasma (najbliższe na górze) */
export function OutsideBox() {
  const outside = useStore((s) => s.outside);
  const setRegion = useStore((s) => s.setRegion);
  const ro = useStore((s) => s.mode === 'viewer');
  const [group, setGroup] = useState<string | null>(null);
  if (!outside || ro) return null;
  const near = regionById(outside.id);
  const g = group ?? near?.group ?? GROUPS[0].id;
  const pick = (id: string) => {
    setRegion(id);
    const st = useStore.getState();
    st.setTab('trails');
    if (st.sheet === 'peek') st.setSheet('half');
  };
  return (
    <section className="outside-pick">
      <h3>Wybierz pasmo</h3>
      <p className="muted small">Jesteś poza górami, więc nie szukam niczego w okolicy. Wybierz pasmo, a pokażę jego szlaki, schroniska i atrakcje.</p>
      <button className="region near-region" onClick={() => pick(outside.id)}>
        <small>Najbliżej Ciebie · ok. {outside.km} km</small>
        <strong>{outside.name}</strong>
        {near?.note && <small>{near.note}</small>}
      </button>
      <div className="chips scroll">
        {GROUPS.map((x) => (
          <button key={x.id} className={'chip-btn' + (g === x.id ? ' on' : '')} onClick={() => setGroup(x.id)}>
            {x.name}
          </button>
        ))}
      </div>
      <ul className="regions">
        {REGIONS.filter((r) => r.group === g).map((r) => (
          <li key={r.id}>
            <button className="region" onClick={() => pick(r.id)}>
              <strong>{r.name}</strong>
              <small>{r.note}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
