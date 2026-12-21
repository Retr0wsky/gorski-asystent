// Opłaty za wstęp do górskich parków narodowych.
// UWAGA: ceny zmieniają się (w 2026 r. trwają prace nad doliczaniem opłaty na GOPR/TOPR).
// Edytuj ten plik, żeby zaktualizować ceny – aplikacja zawsze pokazuje link do cennika parku.

export interface ParkFee {
  /** fragment nazwy parku w OpenStreetMap (porównanie bez wielkości liter) */
  match: string;
  name: string;
  /** czy na szlakach pobierana jest opłata */
  paid: boolean;
  /** cena biletu normalnego w zł, jeśli znana; null = sprawdź cennik */
  normal: number | null;
  reduced: number | null;
  /** miesiące (1-12), w których pobiera się opłaty; pusty = cały rok */
  months: number[];
  /** dodatkowe informacje (np. płatne tylko wybrane miejsca) */
  note: string;
  url: string;
}

export const PARK_FEES: ParkFee[] = [
  {
    match: 'tatrzański',
    name: 'Tatrzański Park Narodowy',
    paid: true,
    normal: 9,
    reduced: 4.5,
    months: [],
    note: 'Bilet jednodniowy, kupisz w kasach przy wejściach lub online (eBilet TPN). Jaskinia Mroźna płatna osobno.',
    url: 'https://tpn.gov.pl',
  },
  {
    match: 'karkonoski',
    name: 'Karkonoski Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [],
    note: 'Opłata za wstęp na szlaki – kasy przy wejściach i bilety online.',
    url: 'https://kpnmab.pl',
  },
  {
    match: 'bieszczadzki',
    name: 'Bieszczadzki Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [],
    note: 'Opłata za wstęp na szlaki parku (kasy przy wejściach, aplikacja).',
    url: 'https://www.bdpn.gov.pl',
  },
  {
    match: 'babiogórski',
    name: 'Babiogórski Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [],
    note: 'Opłata za wstęp na szlaki – kasy przy głównych wejściach.',
    url: 'https://www.bgpn.pl',
  },
  {
    match: 'gorczański',
    name: 'Gorczański Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [],
    note: 'Opłata pobierana przy wybranych wejściach na szlaki.',
    url: 'https://www.gorczanskipark.pl',
  },
  {
    match: 'pieniński',
    name: 'Pieniński Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [4, 5, 6, 7, 8, 9, 10],
    note: 'Płatne wybrane obiekty i odcinki (m.in. Trzy Korony, Sokolica) – głównie w sezonie.',
    url: 'https://www.pieninypn.pl',
  },
  {
    match: 'gór stołowych',
    name: 'Park Narodowy Gór Stołowych',
    paid: true,
    normal: null,
    reduced: null,
    months: [4, 5, 6, 7, 8, 9, 10],
    note: 'Płatne: Szczeliniec Wielki i Błędne Skały (w sezonie). Pozostałe szlaki bez opłat.',
    url: 'https://www.pngs.com.pl',
  },
  {
    match: 'magurski',
    name: 'Magurski Park Narodowy',
    paid: false,
    normal: null,
    reduced: null,
    months: [],
    note: 'Większość szlaków bez opłat – sprawdź komunikaty parku.',
    url: 'https://www.magurskipn.pl',
  },
  {
    match: 'świętokrzyski',
    name: 'Świętokrzyski Park Narodowy',
    paid: true,
    normal: null,
    reduced: null,
    months: [],
    note: 'Opłata za wstęp m.in. na szlak na Łysicę i Święty Krzyż.',
    url: 'https://www.swietokrzyskipn.org.pl',
  },
];

export function feeForParkName(osmName: string): ParkFee | undefined {
  const n = osmName.toLowerCase();
  return PARK_FEES.find((p) => n.includes(p.match));
}

export function isPaidNow(fee: ParkFee, date = new Date()): boolean {
  if (!fee.paid) return false;
  if (!fee.months.length) return true;
  return fee.months.includes(date.getMonth() + 1);
}

export function feeLabel(fee: ParkFee, date = new Date()): string {
  if (!fee.paid) return 'Bez opłat';
  const now = isPaidNow(fee, date);
  const price = fee.normal != null ? `${fmtZl(fee.normal)} (ulg. ${fmtZl(fee.reduced ?? fee.normal / 2)})` : 'wg cennika parku';
  return now ? `Płatne teraz: ${price}` : `Teraz poza sezonem opłat (w sezonie: ${price})`;
}

export const fmtZl = (v: number) => `${v.toFixed(v % 1 ? 2 : 0).replace('.', ',')} zł`;
