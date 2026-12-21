import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface Fix {
  lat: number;
  lon: number;
  acc: number;
  alt?: number | null;
  heading?: number | null;
  speed?: number | null;
  ts: number;
}

export const isNative = () => Capacitor.isNativePlatform();

type Stop = () => void;

/** Ciągłe śledzenie pozycji – natywnie (Android) przez plugin Capacitor, w przeglądarce przez Geolocation API. */
export async function watchGps(onFix: (f: Fix) => void, onError: (msg: string) => void): Promise<Stop> {
  if (isNative()) {
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm.location !== 'granted') {
        const r = await Geolocation.requestPermissions();
        if (r.location !== 'granted') {
          onError('Brak zgody na lokalizację. Włącz ją w ustawieniach aplikacji.');
          return () => {};
        }
      }
      const id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 3000 }, (pos, err) => {
        if (err || !pos) return onError(err?.message || 'Brak sygnału GPS');
        onFix({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          acc: pos.coords.accuracy,
          alt: pos.coords.altitude,
          heading: pos.coords.heading,
          speed: pos.coords.speed,
          ts: pos.timestamp,
        });
      });
      return () => {
        Geolocation.clearWatch({ id });
      };
    } catch (e) {
      onError((e as Error).message || 'Błąd GPS');
      return () => {};
    }
  }
  if (!('geolocation' in navigator)) {
    onError('Ta przeglądarka nie obsługuje lokalizacji.');
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (pos) =>
      onFix({
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        acc: pos.coords.accuracy,
        alt: pos.coords.altitude,
        heading: pos.coords.heading,
        speed: pos.coords.speed,
        ts: pos.timestamp,
      }),
    (err) => onError(err.code === 1 ? 'Przeglądarka nie ma dostępu do lokalizacji.' : 'Brak sygnału GPS – spróbuj na zewnątrz.'),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 3000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

/** Blokada wygaszania ekranu podczas przejścia (jeśli dostępna) */
let lock: any = null;
export async function keepAwake(on: boolean) {
  try {
    if (on && 'wakeLock' in navigator) lock = await (navigator as any).wakeLock.request('screen');
    else if (!on && lock) {
      await lock.release();
      lock = null;
    }
  } catch {
    /* nieobsługiwane */
  }
}
