// Uzupełnia wygenerowany projekt Android (npx cap add android): uprawnienia GPS/aparatu i ikony.
// Uruchamiane automatycznie w GitHub Actions oraz przez `npm run android:init`.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || 'android');
const manifest = path.join(root, 'app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifest)) {
  console.error('Brak projektu Android – najpierw uruchom: npx cap add android');
  process.exit(1);
}

let xml = fs.readFileSync(manifest, 'utf8');
const perms = [
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-feature android:name="android.hardware.location.gps" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
];
const missing = perms.filter((p) => !xml.includes(p.match(/name="([^"]+)"/)[1]));
if (missing.length) {
  xml = xml.replace('</manifest>', '    ' + missing.join('\n    ') + '\n</manifest>');
  fs.writeFileSync(manifest, xml);
  console.log('Dodano uprawnienia:', missing.length);
}

// ikona powiadomienia GPS w tle
const strings = path.join(root, 'app/src/main/res/values/strings.xml');
if (fs.existsSync(strings)) {
  let sx = fs.readFileSync(strings, 'utf8');
  if (!sx.includes('capacitor_background_geolocation_notification_icon')) {
    sx = sx.replace('</resources>', '    <string name="capacitor_background_geolocation_notification_icon">drawable/ic_tracking</string>\n</resources>');
    fs.writeFileSync(strings, sx);
  }
}

// ikony aplikacji
const res = path.join(root, 'app/src/main/res');
const src = path.resolve('resources/android');
for (const dir of fs.readdirSync(src)) {
  for (const f of fs.readdirSync(path.join(src, dir))) {
    fs.mkdirSync(path.join(res, dir), { recursive: true });
    fs.copyFileSync(path.join(src, dir, f), path.join(res, dir, f));
  }
}
// ikony adaptacyjne z szablonu zastąpione naszymi PNG
fs.rmSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true, force: true });
console.log('Ikony skopiowane. Projekt Android gotowy.');
