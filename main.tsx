import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './styles.css';
import App from './App';
import { isNative } from './lib/gps';
import { patchLeafletForOffline } from './lib/offline';

patchLeafletForOffline();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// PWA (strona WWW / iPhone „Dodaj do ekranu początkowego”) – w aplikacji Android niepotrzebne
if ('serviceWorker' in navigator && !isNative() && import.meta.env.PROD) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
