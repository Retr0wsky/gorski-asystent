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
          <div className="wx-sum">
            <span className="wx-big" aria-hidden>
              {codeInfo(d.code).icon}
            </span>
            <div className="wx-main">
              <b className="wx-label">{codeInfo(d.code).label}</b>
              <span className="wx-temp">
                {Math.round(d.tMin)}…{Math.round(d.tMax)}°C
              </span>
            </div>
          </div>
          <div className="wx-chips">
            <span title="porywy wiatru">💨 do {Math.round(d.gustMax)} km/h</span>
            <span title="szansa opadów">💧 {d.rainProb}%</span>
            <span title="wschód i zachód słońca">
              ☀ {d.sunrise.slice(11, 16)}–{d.sunset.slice(11, 16)}
            </span>
            <span title="prognoza dla wysokości">⛰ {Math.round(fc!.elevation)} m</span>
          </div>

          <div className="wx-hours" role="list" aria-label="Prognoza godzinowa">
            {d.hours
              .filter((h) => +h.t.slice(11, 13) >= 6 && +h.t.slice(11, 13) <= 21)
              .map((h) => {
                const hm = +h.t.slice(11, 13) * 60;
                const inTrip = hm + 59 >= startMin && hm <= startMin + minutes;
                return (
                  <div key={h.t} role="listitem" className={'wh' + (inTrip ? ' trip' : '') + (h.code >= 95 ? ' storm' : '')}>
                    <span className="wh-t">{h.t.slice(11, 13)}:00</span>
                    <span className="wh-i" aria-hidden>
                      {codeInfo(h.code).icon}
                    </span>
                    <b className="wh-temp">{Math.round(h.temp)}°</b>
                    <span className="wh-w">💨{Math.round(h.gust)}</span>
                    <span className="wh-r" title={`opady ${h.rainProb}%`}>
                      <i style={{ width: `${Math.min(100, h.rainProb)}%` }} />
                      <em>{h.rainProb}%</em>
                    </span>
                  </div>
                );
              })}
          </div>
          <p className="wx-legend">
            <span className="lg-trip" /> godziny Twojego przejścia · 💨 porywy km/h · pasek = szansa opadów
          </p>

          <div className="wx-start">
            <label htmlFor="wx-start">Start</label>
            <input
              type="time"
              id="wx-start"
              value={`${String(Math.floor(startMin / 60) % 24).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`}
              onChange={(e) => {
                const [hh, mm] = e.target.value.split(':').map(Number);
                if (!isNaN(hh)) setStart(hh * 60 + (mm || 0));
              }}
            />
            <span className="muted">
              → koniec ok. {String(Math.floor((startMin + minutes) / 60) % 24).padStart(2, '0')}:{String(Math.round(startMin + minutes) % 60).padStart(2, '0')}
              <br />
              <small>przejście ~{fmtDuration(minutes)}</small>
            </span>
          </div>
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
