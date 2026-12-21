# Górski Asystent – planowanie dnia w górach

Jedna aplikacja w dwóch postaciach:

- **Android (aplikacja główna)** – plik APK zbudowany przez Capacitor. GPS, zdjęcia z aparatu, nagrywanie trasy, udostępnianie sesji.
- **Strona WWW (iPhone / komputer)** – ta sama aplikacja w przeglądarce (GitHub Pages). Na iPhonie służy przede wszystkim do **podglądu sesji** po kodzie i haśle, ale działa też jako pełna aplikacja (PWA – „Dodaj do ekranu początkowego”).

## Co potrafi

| Funkcja | Gdzie |
|---|---|
| Tryb **Na żywo** – lokalizacja GPS i najbliższe szlaki | nagłówek → „Na żywo” |
| Tryb **Planowanie** – wybór pasma (Karpaty / Sudety / Góry Świętokrzyskie → Tatry, Pieniny, Karkonosze…), miejscowości, ulicy, hotelu lub punktu na mapie | nagłówek → „Planowanie”, zakładka **Start** |
| Szlaki: kolor, długość, czas przejścia, przewyższenia, profil wysokości, trudność, opłaty „płatne teraz” | zakładka **Szlaki** |
| Punkt startowy z noclegu albo z **parkingu** („Zostawiam tu auto” – odległości liczone od auta) | **Start**, szczegóły szlaku |
| Knajpy, kawiarnie i **schroniska** w okolicy i po drodze | **Jedzenie** |
| Ciekawe miejsca z opisami (Wikipedia), ceną wstępu, godzinami | **Atrakcje** |
| Mapa z wszystkimi szlakami, podświetlenie wybranego, warstwa Waymarked Trails | mapa (przycisk ↗ powiększa) |
| Postęp przejścia w % i km, dystans wg GPS, pozostały czas, ostrzeżenie o zejściu ze szlaku | „Rozpocznij przejście” |
| Historia przebytych szlaków i odwiedzonych miejsc + zdjęcia i notatki | **Historia** |
| Podgląd na żywo dla innej osoby (kod sesji + hasło, link i kod QR) | **Udostępnij** |

Część wspólna obu trybów: lista szlaków, szczegóły, knajpy, atrakcje, mapa i historia są te same – tryb zmienia tylko punkt odniesienia (GPS albo wybrany punkt/pasmo).

## Najprostsza droga: GitHub (bez instalowania niczego)

1. Załóż nowe repozytorium na GitHubie (np. `gorski-asystent`) i wrzuć do niego zawartość tego folderu (gałąź `main`).
2. W repozytorium: **Settings → Pages → Source: GitHub Actions**.
3. Każdy push uruchamia workflow **Build** (zakładka *Actions*), który:
   - publikuje stronę: `https://TWOJ-LOGIN.github.io/gorski-asystent/`
   - buduje APK – do pobrania jako artefakt **gorski-asystent-apk** w podsumowaniu przebiegu.
4. Na telefonie z Androidem: pobierz `gorski-asystent.apk`, zezwól na instalację z nieznanych źródeł, zainstaluj.

APK jest podpisany stałym kluczem z `signing/debug.keystore`, więc kolejne wersje instalują się jako aktualizacja (historia i zdjęcia zostają). To klucz do użytku prywatnego – nie do publikacji w Google Play.

## Jak działa podgląd dla iPhone'a

1. Na Androidzie: **Udostępnij** → ustaw hasło → „Rozpocznij udostępnianie”.
2. Wyślij link (albo pokaż kod QR) + hasło. Link ma postać `…/gorski-asystent/?sesja=KOD`.
3. Na iPhonie link otwiera ekran „Podgląd wycieczki” → hasło → widać pozycję na mapie, szlak, postęp w %, czas, historię i zdjęcia (miniatury, po dotknięciu pełny rozmiar).

Technicznie to połączenie peer-to-peer (WebRTC) zestawiane przez publiczny serwer PeerJS – nie ma własnego backendu ani bazy w chmurze. Dane (w tym zdjęcia) leżą tylko na telefonie z Androidem. Hasło nie jest przesyłane: podgląd odpowiada na losowe wyzwanie skrótem SHA‑256, a po 6 błędnych próbach w minucie aplikacja główna przestaje przyjmować próby.

**Ograniczenie:** podgląd działa, gdy aplikacja na Androidzie jest otwarta i ma internet. Na czas przejścia aplikacja blokuje wygaszanie ekranu. Gdy telefon straci zasięg, podgląd pokazuje ostatni znany stan i sam łączy się ponownie.

## Praca lokalna

Wymagany Node.js 24+ (Capacitor 9). Do budowy APK potrzebny jest Android Studio (JDK 21 + Android SDK).

```bash
npm install
npm run dev               # http://localhost:5173 – podgląd w przeglądarce
cp .env.example .env.local  # ustaw VITE_WEB_URL
npm run build
npm run android:init      # jednorazowo: tworzy folder android/ + uprawnienia + ikony
npm run android:sync      # po każdej zmianie kodu
npm run android:open      # otwiera Android Studio → Run
```

## Skąd są dane

- **Szlaki, schroniska, knajpy, parkingi, noclegi, atrakcje** – OpenStreetMap (Overpass API). Przebieg szlaku to pełna geometria ścieżek z OSM (każdy zakręt i serpentyna), sklejana w kolejności odcinków relacji; warianty i dojścia (role `alternative`, `approach`) są rysowane osobno i nie liczą się do długości. Jakość zależy od OSM; w polskich górach szlaki PTTK są opisane bardzo dobrze.
- **Dojście do szlaku** (od parkingu, hotelu, GPS) – prawdziwa trasa piesza z silnika Valhalla (serwer FOSSGIS, ten sam co na openstreetmap.org). Bez internetu aplikacja pokazuje linię prostą.
- **Wysokości i przewyższenia** – Open‑Meteo Elevation API (model terenu ok. 90 m). Czas przejścia liczony wg normy 4 km/h + 300 m/h podejścia + 500 m/h zejścia, z mnożnikiem dla Tatr.
- **Opisy miejsc** – Wikipedia (przez tag `wikipedia`/`wikidata` w OSM).
- **Opłaty w parkach narodowych** – tabela w `src/data/parks.ts`. Cena TPN wpisana (9 zł / 4,50 zł). Dla pozostałych parków są informacje i linki do cenników – **uzupełnij ceny, jeśli chcesz je widzieć w aplikacji**. W 2026 r. trwają prace nad doliczaniem 15% opłaty na GOPR/TOPR, więc ceny mogą się zmienić.
- **Mapa** – OpenTopoMap + nakładka Waymarked Trails.

Pobrane dane zapisują się w telefonie (IndexedDB): szlaki na 7 dni, miejsca na 3 dni. Jeśli wczytasz okolicę przed wyjściem, lista szlaków i postęp działają też bez zasięgu. Kafelki mapy wymagają internetu.

## Struktura

```
src/
  App.tsx                 układ, zakładki, GPS
  store/store.ts          stan aplikacji, ładowanie obszaru, logika przejścia (postęp %)
  lib/osm.ts              Overpass, wysokości, Wikipedia, wyszukiwarka adresów, czas i trudność
  lib/geo.ts              geometria: długość, sklejanie odcinków, rzutowanie punktu na szlak
  lib/share.ts            udostępnianie sesji (PeerJS) – gospodarz i podgląd
  lib/db.ts               baza lokalna: historia, zdjęcia, cache
  lib/gps.ts              GPS natywny (Android) / przeglądarka
  data/regions.ts         pasma górskie i ich granice
  data/parks.ts           opłaty w parkach narodowych
  components/             mapa, panele, podgląd
scripts/android-setup.mjs uprawnienia GPS/aparatu i ikony w projekcie Android
.github/workflows/build.yml  GitHub Pages + APK
```

## Pomysły na dalszy rozwój

- GPS w tle przy zgaszonym ekranie (`@capacitor-community/background-geolocation` + usługa pierwszoplanowa).
- Mapy offline (zapis kafelków dla wybranego pasma).
- Własny serwer PeerJS lub Firebase, żeby podgląd pokazywał historię także wtedy, gdy telefon jest wyłączony (`VITE_PEER_*` w `.env.example`).
- Pogoda i komunikat lawinowy TOPR dla wybranego pasma.
