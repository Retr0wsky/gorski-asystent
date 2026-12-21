// Prognoza pogody dla szlaku (Open-Meteo – darmowe, bez klucza) + informacje lawinowe TOPR/GOPR.
import { cached } from './db';
import type { LatLon } from './geo';

export interface Hour {
  t: string; // ISO lokalny
  temp: number;
  feels: number;
  rainProb: number;
  rain: number;
  snow: number;
  code: number;
  wind: number;
  gust: number;
  cloud: number;
  freezing: number;
  vis: number;
}

export interface Day {
  date: string;
  code: number;
  tMax: number;
  tMin: number;
  rainSum: number;
  rainProb: number;
  gustMax: number;
  snowSum: number;
  sunrise: string;
  sunset: string;
  hours: Hour[];
}

export interface Forecast {
  elevation: number;
  days: Day[];
  fetchedAt: number;
}

export async function loadForecast(p: LatLon, elevation?: number): Promise<Forecast> {
  const key = `wx:${p[0].toFixed(2)},${p[1].toFixed(2)}:${Math.round((elevation ?? 0) / 50)}`;
  const { data } = await cached(key, 60 * 60 * 1000, async () => {
    const hourly = 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,snowfall,weather_code,wind_speed_10m,wind_gusts_10m,cloud_cover,freezing_level_height,visibility';
    const daily = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,snowfall_sum,sunrise,sunset';
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${p[0].toFixed(4)}&longitude=${p[1].toFixed(4)}` +
      (elevation != null ? `&elevation=${Math.round(elevation)}` : '') +
      `&hourly=${hourly}&daily=${daily}&timezone=Europe%2FWarsaw&forecast_days=3&wind_speed_unit=kmh`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Brak prognozy');
    const j = await r.json();
    const H = j.hourly;
    const hours: Hour[] = H.time.map((t: string, i: number) => ({
      t,
      temp: H.temperature_2m[i],
      feels: H.apparent_temperature[i],
      rainProb: H.precipitation_probability?.[i] ?? 0,
      rain: H.precipitation[i],
      snow: H.snowfall?.[i] ?? 0,
      code: H.weather_code[i],
      wind: H.wind_speed_10m[i],
      gust: H.wind_gusts_10m[i],
      cloud: H.cloud_cover[i],
      freezing: H.freezing_level_height?.[i] ?? 9999,
      vis: H.visibility?.[i] ?? 99999,
    }));
    const D = j.daily;
    const days: Day[] = D.time.map((d: string, i: number) => ({
      date: d,
      code: D.weather_code[i],
      tMax: D.temperature_2m_max[i],
      tMin: D.temperature_2m_min[i],
      rainSum: D.precipitation_sum[i],
      rainProb: D.precipitation_probability_max?.[i] ?? 0,
      gustMax: D.wind_gusts_10m_max[i],
      snowSum: D.snowfall_sum?.[i] ?? 0,
      sunrise: D.sunrise[i],
      sunset: D.sunset[i],
      hours: hours.filter((h) => h.t.startsWith(d)),
    }));
    return { elevation: j.elevation, days, fetchedAt: Date.now() } as Forecast;
  });
  return data as Forecast;
}

const CODES: [number[], string, string][] = [
  [[0], 'Bezchmurnie', '☀'],
  [[1, 2], 'Częściowe zachmurzenie', '⛅'],
  [[3], 'Pochmurno', '☁'],
  [[45, 48], 'Mgła', '🌫'],
  [[51, 53, 55, 56, 57], 'Mżawka', '🌦'],
  [[61, 63, 65, 66, 67, 80, 81, 82], 'Deszcz', '🌧'],
  [[71, 73, 75, 77, 85, 86], 'Śnieg', '🌨'],
  [[95, 96, 99], 'Burza', '⛈'],
];
export function codeInfo(c: number): { label: string; icon: string } {
  const f = CODES.find(([cs]) => cs.includes(c));
  return f ? { label: f[1], icon: f[2] } : { label: '–', icon: '·' };
}

export interface Warning {
  level: 'info' | 'warn' | 'danger';
  text: string;
}

const hhmm = (iso: string) => iso.slice(11, 16);

/** Ostrzeżenia dla dnia przejścia; startMin = minuty od północy (planowany start), durationMin = czas przejścia */
export function warningsFor(day: Day, maxElev: number | undefined, startMin: number, durationMin: number): Warning[] {
  const w: Warning[] = [];
  const endMin = startMin + durationMin;
  const inTrip = day.hours.filter((h) => {
    const m = +h.t.slice(11, 13) * 60;
    return m >= startMin - 60 && m <= endMin + 60;
  });
  const hrs = inTrip.length ? inTrip : day.hours.filter((h) => +h.t.slice(11, 13) >= 8 && +h.t.slice(11, 13) <= 18);

  const storm = hrs.find((h) => h.code >= 95);
  if (storm) w.push({ level: 'danger', text: `Ryzyko burzy od ok. ${hhmm(storm.t)}. Zejdź z grani i odsłoniętych miejsc przed burzą.` });

  const gust = Math.max(...hrs.map((h) => h.gust));
  if (gust >= 70) w.push({ level: 'danger', text: `Bardzo silny wiatr – porywy do ${Math.round(gust)} km/h. Odpuść grań i eksponowane odcinki.` });
  else if (gust >= 45) w.push({ level: 'warn', text: `Silny wiatr na otwartych odcinkach – porywy do ${Math.round(gust)} km/h.` });

  const rain = Math.max(...hrs.map((h) => h.rainProb));
  if (rain >= 60) w.push({ level: 'warn', text: `Duża szansa opadów (${rain}%). Śliskie skały i korzenie – zabierz kurtkę przeciwdeszczową.` });

  const minFeel = Math.min(...hrs.map((h) => h.feels));
  if (minFeel <= -15) w.push({ level: 'danger', text: `Odczuwalna temperatura do ${Math.round(minFeel)}°C na szczycie – ryzyko odmrożeń.` });
  else if (minFeel <= -5) w.push({ level: 'warn', text: `Odczuwalnie do ${Math.round(minFeel)}°C na szczycie – ubierz się warstwowo, czapka i rękawiczki.` });

  const freezing = Math.min(...hrs.map((h) => h.freezing));
  const snow = day.snowSum + hrs.reduce((s, h) => s + h.snow, 0);
  if (maxElev && (freezing < maxElev || snow > 0)) {
    w.push({ level: 'warn', text: `Na wyższych partiach szlaku możliwy śnieg i lód${snow >= 1 ? ` (opad śniegu ~${snow.toFixed(0)} cm)` : ''}. Raczki/raki i kijki.` });
  }

  const fog = hrs.find((h) => h.vis < 1000 || h.code === 45 || h.code === 48);
  if (fog) w.push({ level: 'warn', text: 'Mgła / słaba widoczność – trzymaj się znaków szlaku, miej mapę offline.' });

  const sunset = +day.sunset.slice(11, 13) * 60 + +day.sunset.slice(14, 16);
  if (endMin > sunset - 15) {
    const latest = sunset - 30 - durationMin;
    w.push({
      level: 'danger',
      text:
        latest > 0
          ? `Nie zdążysz przed zmrokiem (zachód ${hhmm(day.sunset)}). Wyjdź najpóźniej o ${String(Math.floor(latest / 60)).padStart(2, '0')}:${String(Math.round(latest % 60)).padStart(2, '0')} albo wybierz krótszą trasę. Czołówka obowiązkowo.`
          : `Trasa jest dłuższa niż dzień (zachód ${hhmm(day.sunset)}). Podziel ją albo wybierz krótszą.`,
    });
  }
  if (!w.length) w.push({ level: 'info', text: 'Brak szczególnych zagrożeń pogodowych w prognozie.' });
  return w;
}

// ——— lawiny ———
export interface AvalancheInfo {
  service: string;
  url: string;
  note: string;
}

const AVALANCHE: Record<string, AvalancheInfo> = {
  tatry: { service: 'TOPR', url: 'https://lawiny.topr.pl', note: 'Tatry: komunikat lawinowy TOPR publikowany codziennie w sezonie zimowym.' },
  karkonosze: { service: 'GOPR', url: 'https://lawiny.gopr.pl', note: 'Karkonosze: m.in. Kocioł Łomniczki, Biały Jar, Śnieżne Kotły.' },
  'beskid-zywiecki': { service: 'GOPR', url: 'https://lawiny.gopr.pl', note: 'Babia Góra i Pilsko – zagrożenie na stromych, odsłoniętych stokach.' },
  bieszczady: { service: 'GOPR', url: 'https://lawiny.gopr.pl', note: 'Bieszczady: połoniny i stoki Tarnicy, Halicza.' },
  'masyw-snieznika': { service: 'GOPR', url: 'https://lawiny.gopr.pl', note: 'Masyw Śnieżnika – strome stoki w rejonie szczytu.' },
};

/** Informacja lawinowa dla pasma w sezonie (listopad–maj) */
export function avalancheFor(regionId: string | null | undefined, date = new Date()): AvalancheInfo | null {
  const m = date.getMonth() + 1;
  if (!regionId || !(m >= 11 || m <= 5)) return null;
  return AVALANCHE[regionId] ?? null;
}
