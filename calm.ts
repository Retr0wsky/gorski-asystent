// „Spokojny” odczyt stanu: komponent przerysowuje się przy zmianach danych,
// ale NIE przy każdym odczycie GPS (co 1–3 s) – dopiero po przejściu ok. 100 m.
// Oszczędza procesor i baterię; znacznik pozycji na mapie ma osobną, szybką subskrypcję.
import { useRef, useSyncExternalStore } from 'react';
import { useStore } from './store';
import { haversine } from '../lib/geo';

type S = ReturnType<typeof useStore.getState>;

function calmEqual(a: S, b: S): boolean {
  for (const k in a) {
    if (k === 'gps' || k === 'hike') continue;
    if ((a as any)[k] !== (b as any)[k]) return false;
  }
  if (!!a.gps !== !!b.gps) return false;
  if (a.gps && b.gps && haversine([a.gps.lat, a.gps.lon], [b.gps.lat, b.gps.lon]) > 100) return false;
  if (a.hike?.trailId !== b.hike?.trailId) return false;
  return true;
}

export function useCalmStore(): S {
  const ref = useRef<S>(useStore.getState());
  return useSyncExternalStore(useStore.subscribe, () => {
    const n = useStore.getState();
    if (n !== ref.current && !calmEqual(ref.current, n)) ref.current = n;
    return ref.current;
  });
}
