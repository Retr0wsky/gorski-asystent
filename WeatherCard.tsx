import { useEffect, useState } from 'react';
import { avalancheFor, codeInfo, loadForecast, warningsFor, type Forecast } from '../lib/weather';
import type { LatLon } from '../lib/geo';
import { fmtDuration } from '../lib/geo';
import { regionForPoint } from '../data/regions';

const DAY_NAMES = ['Dziś', 'Jutro', 'Pojutrze'];

export default function WeatherCard({ point, maxElev, minutes, regionId }: { point: LatLon; maxElev?: number; minutes: number; regionId?: string | null }) {
  const [fc, setFc] = useState<Forecast | null | undefined>(undefined);
  const [day, setDay] = useState(0);
  const now = new Date();
  const defaultStart = day === 0 ? Math.max(now.getHours() * 60 + now.getMinutes() + 15, 6 * 60) : 8 * 60;
  const [start, setStart] = useState<number | null>(null);
  const startMin = start ?? defaultStart;

  useEffect(() => {
    setFc(undefined);
    loadForecast(point, maxElev)
      .then((f) => {
        setFc(f);
        // po zachodzie (albo tuż przed) planujemy na jutro
        const ss = f.days[0]?.sunset;
        if (ss) {
          const sunsetMin = +ss.slice(11, 13) * 60 + +ss.slice(14, 16);
          const n = new Date();
          if (n.getHours() * 60 + n.getMinutes() > sunsetMin - 120) setDay(1);
        }
      })
      .catch(() => setFc(null));
  }, [point[0].toFixed(3), point[1].toFixed(3), Math.round((maxElev ?? 0) / 50)]);

  const aval = avalancheFor(regionId ?? regionForPoint(point[0], point[1])?.id);
  const d = fc?.days[day];

  return (
    <section className="box weather">
      <div className="row spread">
        <h3>Pogoda na szlaku</h3>
        <div className="seg">
          {DAY_NAMES.map((n, i) => (
            <button key={n} className={day === i ? 'on' : ''} onClick={() => { setDay(i); setStart(null); }}>
              {n}
            </button>
          ))}
        </div>
      </div>
      {fc === undefined && <p className="muted">Wczytuję prognozę…</p>}
      {fc === null && <p className="muted">Prognoza niedostępna (brak internetu?).</p>}
      {d && (
        <>
          <div className="wx-head">
            <span className="wx-icon" aria-hidden>
              {codeInfo(d.code).icon}
            </span>
            <div>
              <b>{codeInfo(d.code).label}</b>
              <small className="muted">
                {' '}
                na wysokości {Math.round(fc!.elevation)} m · {Math.round(d.tMin)}…{Math.round(d.tMax)}°C · porywy do {Math.round(d.gustMax)} km/h · opady {d.rainProb}%
              </small>
              <small className="muted block">
                Wschód {d.sunrise.slice(11, 16)} · zachód {d.sunset.slice(11, 16)}
              </small>
            </div>
          </div>
          <div className="hours scroll">
            {d.hours
              .filter((h) => +h.t.slice(11, 13) >= 6 && +h.t.slice(11, 13) <= 21)
              .map((h) => (
                <div key={h.t} className={'hr' + (h.code >= 95 ? ' storm' : '')}>
                  <small>{h.t.slice(11, 13)}</small>
                  <span aria-hidden>{codeInfo(h.code).icon}</span>
                  <b>{Math.round(h.temp)}°</b>
                  <small>{Math.round(h.gust)}</small>
                  <i style={{ height: `${Math.min(100, h.rainProb)}%` }} title={`opady ${h.rainProb}%`} />
                </div>
              ))}
          </div>
          <p className="hint">Godzina · temp. · porywy km/h · słupek = szansa opadów</p>
          <label className="row">
            <span>Planowany start</span>
            <input
              type="time"
              id="wx-start"
              value={`${String(Math.floor(startMin / 60) % 24).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`}
              onChange={(e) => {
                const [hh, mm] = e.target.value.split(':').map(Number);
                if (!isNaN(hh)) setStart(hh * 60 + (mm || 0));
              }}
              style={{ width: 'auto' }}
            />
            <small className="muted">przejście ~{fmtDuration(minutes)}</small>
          </label>
          <ul className="warns">
            {warningsFor(d, maxElev, startMin, minutes).map((w, i) => (
              <li key={i} className={'w-' + w.level}>
                {w.text}
              </li>
            ))}
          </ul>
        </>
      )}
      {aval && (
        <div className="aval">
          <b>Sezon lawinowy – sprawdź komunikat {aval.service} przed wyjściem.</b>
          <p className="small">
            {aval.note} {d && d.snowSum > 5 ? `Prognozowany opad śniegu: ${d.snowSum.toFixed(0)} cm – zagrożenie może rosnąć. ` : ''}Na terenie lawiniastym zabierz ABC lawinowe (detektor, sonda, łopata).
          </p>
          <a className="link" href={aval.url} target="_blank" rel="noreferrer">
            Aktualny komunikat lawinowy {aval.service} ↗
          </a>
        </div>
      )}
      <small className="muted">Prognoza: Open-Meteo, przeliczona na najwyższy punkt szlaku.</small>
    </section>
  );
}
