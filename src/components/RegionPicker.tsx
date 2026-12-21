import { useCalmStore } from '../store/calm';
import { useState } from 'react';
import { GROUPS, REGIONS } from '../data/regions';
import { useStore } from '../store/store';
import { Sheet } from './ui';

export default function RegionPicker({ onClose }: { onClose: () => void }) {
  const s = useCalmStore();
  const current = REGIONS.find((r) => r.id === s.regionId);
  const [group, setGroup] = useState(current?.group ?? 'karpaty');
  return (
    <Sheet title="Wybierz pasmo górskie" onClose={onClose}>
      <div className="seg big">
        {GROUPS.map((g) => (
          <button key={g.id} className={group === g.id ? 'on' : ''} onClick={() => setGroup(g.id)}>
            {g.name}
          </button>
        ))}
      </div>
      <ul className="regions">
        {REGIONS.filter((r) => r.group === group).map((r) => (
          <li key={r.id}>
            <button
              className={'region' + (r.id === s.regionId ? ' on' : '')}
              onClick={() => {
                s.setRegion(r.id);
                s.setTab('trails');
                onClose();
              }}
            >
              <strong>{r.name}</strong>
              <small>{r.note}</small>
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">Wybranie pasma przełącza w tryb planowania i pokazuje szlaki, schroniska i atrakcje w całym paśmie. Możesz potem zawęzić start do miejscowości, hotelu lub parkingu.</p>
    </Sheet>
  );
}
