// Pasma górskie w Polsce. bbox = [południe, zachód, północ, wschód] (przybliżone granice polskiej części pasma)
export type BBox = [number, number, number, number];

export interface Region {
  id: string;
  name: string;
  group: 'karpaty' | 'sudety' | 'swietokrzyskie';
  bbox: BBox;
  /** krótki opis do listy wyboru */
  note?: string;
  /** współczynnik tempa – w wysokich górach idziemy wolniej (1 = norma) */
  pace?: number;
}

export const GROUPS: { id: Region['group']; name: string }[] = [
  { id: 'karpaty', name: 'Karpaty' },
  { id: 'sudety', name: 'Sudety' },
  { id: 'swietokrzyskie', name: 'Góry Świętokrzyskie' },
];

export const REGIONS: Region[] = [
  // ——— Karpaty ———
  { id: 'tatry', name: 'Tatry', group: 'karpaty', bbox: [49.165, 19.73, 49.33, 20.24], note: 'Rysy, Giewont, Kasprowy Wierch', pace: 1.25 },
  { id: 'pieniny', name: 'Pieniny', group: 'karpaty', bbox: [49.37, 20.2, 49.47, 20.62], note: 'Trzy Korony, Sokolica, Dunajec' },
  { id: 'gorce', name: 'Gorce', group: 'karpaty', bbox: [49.47, 19.95, 49.63, 20.35], note: 'Turbacz, Lubań' },
  { id: 'beskid-slaski', name: 'Beskid Śląski', group: 'karpaty', bbox: [49.55, 18.74, 49.8, 19.1], note: 'Skrzyczne, Barania Góra, Czantoria' },
  { id: 'beskid-zywiecki', name: 'Beskid Żywiecki', group: 'karpaty', bbox: [49.4, 18.95, 49.66, 19.75], note: 'Babia Góra, Pilsko, Rysianka', pace: 1.1 },
  { id: 'beskid-maly', name: 'Beskid Mały', group: 'karpaty', bbox: [49.72, 19.12, 49.86, 19.55], note: 'Leskowiec, Czupel' },
  { id: 'beskid-makowski', name: 'Beskid Makowski (Średni)', group: 'karpaty', bbox: [49.67, 19.55, 49.86, 20.05], note: 'Lubomir, Kamiennik' },
  { id: 'beskid-wyspowy', name: 'Beskid Wyspowy', group: 'karpaty', bbox: [49.6, 20.0, 49.86, 20.62], note: 'Mogielica, Ćwilin, Luboń Wielki' },
  { id: 'beskid-sadecki', name: 'Beskid Sądecki', group: 'karpaty', bbox: [49.33, 20.5, 49.56, 20.98], note: 'Radziejowa, Jaworzyna Krynicka' },
  { id: 'beskid-niski', name: 'Beskid Niski', group: 'karpaty', bbox: [49.4, 20.95, 49.66, 22.05], note: 'Lackowa, Magura Wątkowska' },
  { id: 'bieszczady', name: 'Bieszczady', group: 'karpaty', bbox: [49.05, 22.1, 49.45, 22.88], note: 'Tarnica, Połonina Wetlińska', pace: 1.05 },

  // ——— Sudety ———
  { id: 'karkonosze', name: 'Karkonosze', group: 'sudety', bbox: [50.7, 15.45, 50.87, 15.86], note: 'Śnieżka, Szrenica', pace: 1.1 },
  { id: 'gory-izerskie', name: 'Góry Izerskie', group: 'sudety', bbox: [50.8, 15.2, 50.96, 15.56], note: 'Stóg Izerski, Wysoki Kamień' },
  { id: 'rudawy-janowickie', name: 'Rudawy Janowickie', group: 'sudety', bbox: [50.77, 15.84, 50.9, 16.0], note: 'Sokolik, Skalnik' },
  { id: 'gory-kaczawskie', name: 'Góry Kaczawskie', group: 'sudety', bbox: [50.92, 15.78, 51.08, 16.15], note: 'Skopiec, Ostrzyca' },
  { id: 'gory-walbrzyskie', name: 'Góry Wałbrzyskie i Kamienne', group: 'sudety', bbox: [50.62, 16.05, 50.82, 16.38], note: 'Chełmiec, Waligóra, Zamek Książ' },
  { id: 'gory-sowie', name: 'Góry Sowie', group: 'sudety', bbox: [50.57, 16.35, 50.76, 16.66], note: 'Wielka Sowa, Osówka' },
  { id: 'gory-stolowe', name: 'Góry Stołowe', group: 'sudety', bbox: [50.4, 16.2, 50.56, 16.5], note: 'Szczeliniec, Błędne Skały' },
  { id: 'bystrzyckie-orlickie', name: 'Góry Bystrzyckie i Orlickie', group: 'sudety', bbox: [50.18, 16.3, 50.46, 16.66], note: 'Orlica, Jagodna' },
  { id: 'masyw-snieznika', name: 'Masyw Śnieżnika', group: 'sudety', bbox: [50.14, 16.72, 50.32, 16.96], note: 'Śnieżnik, Jaskinia Niedźwiedzia' },
  { id: 'gory-zlote', name: 'Góry Złote i Bialskie', group: 'sudety', bbox: [50.2, 16.85, 50.5, 17.12], note: 'Kowadło, Złoty Stok' },
  { id: 'gory-opawskie', name: 'Góry Opawskie', group: 'sudety', bbox: [50.22, 17.33, 50.34, 17.56], note: 'Biskupia Kopa' },
  { id: 'sleza', name: 'Masyw Ślęży', group: 'sudety', bbox: [50.81, 16.63, 50.91, 16.79], note: 'Ślęża, Radunia' },

  // ——— Góry Świętokrzyskie ———
  { id: 'lysogory', name: 'Łysogóry', group: 'swietokrzyskie', bbox: [50.83, 20.82, 50.94, 21.15], note: 'Łysica, Święty Krzyż' },
  { id: 'pasmo-jeleniowskie', name: 'Pasmo Jeleniowskie', group: 'swietokrzyskie', bbox: [50.86, 21.1, 50.96, 21.32], note: 'Szczytniak, Jeleniowska' },
  { id: 'pasmo-maslowskie', name: 'Pasma Masłowskie i Klonowskie', group: 'swietokrzyskie', bbox: [50.86, 20.62, 51.04, 21.06], note: 'Klonówka, Radostowa' },
  { id: 'swietokrzyskie-cale', name: 'Całe Góry Świętokrzyskie', group: 'swietokrzyskie', bbox: [50.72, 20.45, 51.05, 21.35], note: 'cały obszar (dłuższe ładowanie)' },
];

export const regionById = (id?: string | null) => REGIONS.find((r) => r.id === id);

export const bboxCenter = (b: BBox): [number, number] => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

/** znajdź pasmo, w którym leży punkt (pierwsze pasujące) */
export function regionForPoint(lat: number, lon: number): Region | undefined {
  return REGIONS.find((r) => r.id !== 'swietokrzyskie-cale' && lat >= r.bbox[0] && lat <= r.bbox[2] && lon >= r.bbox[1] && lon <= r.bbox[3]);
}

/** Najbliższe pasmo i odległość do jego granic (km) – podpowiedź, gdy jesteś poza górami */
export function nearestRegion(lat: number, lon: number): { region: Region; km: number } | null {
  let best: { region: Region; km: number } | null = null;
  for (const r of REGIONS) {
    if (r.id === 'swietokrzyskie-cale') continue;
    const cl = Math.min(Math.max(lat, r.bbox[0]), r.bbox[2]);
    const co = Math.min(Math.max(lon, r.bbox[1]), r.bbox[3]);
    const dy = (lat - cl) * 111.2;
    const dx = (lon - co) * 111.3 * Math.cos((lat * Math.PI) / 180);
    const km = Math.hypot(dx, dy);
    if (!best || km < best.km) best = { region: r, km };
  }
  return best;
}
