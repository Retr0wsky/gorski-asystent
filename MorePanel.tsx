import { useEffect, useState } from 'react';
import SharePanel from './SharePanel';
import { OfflinePacks } from './OfflineButton';
import { storageInfo } from '../lib/offline';

export default function MorePanel() {
  const [storage, setStorage] = useState<string | null>(null);
  useEffect(() => {
    storageInfo().then(setStorage);
  }, []);
  return (
    <div className="panel-inner">
      <div className="p-head">
        <h2>Więcej</h2>
      </div>
      <SharePanel />
      <section className="box">
        <h3>Mapy offline</h3>
        <OfflinePacks />
        {storage && <small className="muted">Pamięć aplikacji: {storage}</small>}
        <p className="hint">Paczki offline zapisują mapę turystyczną – bez zasięgu aplikacja otwiera się od razu na niej. Szlaki, schroniska i atrakcje z ostatnio przeglądanych obszarów też są zapisane w telefonie i działają bez zasięgu.</p>
      </section>
      <section className="box">
        <h3>O danych</h3>
        <p className="muted small">
          Szlaki, schroniska i atrakcje: © współtwórcy OpenStreetMap. Mapa: OpenTopoMap. Pogoda: Open-Meteo. Opisy: Wikipedia. Czasy przejścia są szacunkowe – w górach zawsze sprawdzaj warunki i komunikaty TOPR/GOPR.
        </p>
      </section>
    </div>
  );
}
