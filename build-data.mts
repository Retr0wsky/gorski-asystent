// Nocne przygotowanie danych pasm: szlaki (tylko Polska), parki, schroniska, knajpy, atrakcje, parkingi, noclegi.
// Źródło: plik OpenStreetMap dla Polski z Geofabrik (stabilny, niezależny od przeciążonych serwerów Overpass),
// przetwarzany narzędziem osmium. Uruchamiane w GitHub Actions (workflow „Dane pasm”).
//
//   node scripts/build-data.mts --pbf poland-latest.osm.pbf [id-pasma ...]
//
// Wynik: public/data/<pasmo>.json + public/data/index.json
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { REGIONS } from '../src/data/regions.ts';
import { assignParks, parseParks, parsePois, parseTrails, withFees, type BBox, type RegionData } from '../src/lib/parse.ts';

const args = process.argv.slice(2);
const pbfIdx = args.indexOf('--pbf');
const PBF = pbfIdx >= 0 ? args[pbfIdx + 1] : null;
const only = args.filter((a, i) => a !== '--pbf' && i !== pbfIdx + 1);
if (!PBF || !fs.existsSync(PBF)) {
  console.error('Podaj plik: --pbf poland-latest.osm.pbf');
  process.exit(1);
}

const OUT = path.resolve('public/data');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pasma-'));
const regions = REGIONS.filter((r) => !only.length || only.includes(r.id));
const osmium = (...a: string[]) => execFileSync('osmium', a, { stdio: ['ignore', 'inherit', 'inherit'] });

// ——— 1. wycinek południowej Polski (wszystkie pasma) – dalej pracujemy na małym pliku ———
const PAD = 0.05;
const U = regions.reduce((u, r) => [Math.min(u[0], r.bbox[0]), Math.min(u[1], r.bbox[1]), Math.max(u[2], r.bbox[2]), Math.max(u[3], r.bbox[3])], [90, 180, -90, -180]);
const south = path.join(TMP, 'south.osm.pbf');
console.log('→ wycinam obszar pasm…');
osmium('extract', '-b', `${U[1] - PAD},${U[0] - PAD},${U[3] + PAD},${U[2] + PAD}`, '-s', 'smart', '-S', 'types=boundary,multipolygon', PBF, '-o', south, '--overwrite');

function filterToOpl(name: string, exprs: string[]): string {
  const pbf = path.join(TMP, name + '.osm.pbf');
  const opl = path.join(TMP, name + '.opl');
  osmium('tags-filter', south, ...exprs, '-o', pbf, '--overwrite');
  osmium('cat', pbf, '-f', 'opl,add_metadata=false', '-o', opl, '--overwrite');
  return opl;
}

console.log('→ filtruję szlaki, parki i miejsca…');
const routesOpl = filterToOpl('routes', ['r/route=hiking,foot']);
const parksOpl = filterToOpl('parks', ['r/boundary=national_park', 'r/protect_class=2']);
const poisOpl = filterToOpl('pois', [
  'nwr/amenity=restaurant,cafe,pub,bar,fast_food,biergarten,parking',
  'nwr/tourism=alpine_hut,wilderness_hut,hotel,guest_house,hostel,apartment,chalet,motel,attraction,viewpoint,museum,zoo',
  'n/natural=peak',
  'nwr/natural=waterfall,cave_entrance',
  'nwr/waterway=waterfall',
  'nwr/man_made=tower',
  'nwr/historic=castle,ruins,monument,archaeological_site,manor,church',
  'n/aerialway=station',
]);

// ——— 2. odczyt OPL (format tekstowy osmium) ———
type Tags = Record<string, string>;
interface Osm {
  nodes: Map<number, { lat: number; lon: number; tags?: Tags }>;
  ways: Map<number, { nodes: number[]; tags: Tags }>;
  rels: Map<number, { members: { type: string; ref: number; role: string }[]; tags: Tags }>;
}
const unesc = (s: string) => s.replace(/%([0-9a-fA-F]+)%/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
function parseTags(s: string): Tags {
  const t: Tags = {};
  if (!s) return t;
  for (const kv of s.split(',')) {
    const i = kv.indexOf('=');
    if (i > 0) t[unesc(kv.slice(0, i))] = unesc(kv.slice(i + 1));
  }
  return t;
}
async function readOpl(file: string): Promise<Osm> {
  const o: Osm = { nodes: new Map(), ways: new Map(), rels: new Map() };
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    const f: Record<string, string> = {};
    const parts = line.split(' ');
    for (const p of parts.slice(1)) f[p[0]] = p.slice(1);
    const id = +parts[0].slice(1);
    if (line[0] === 'n') {
      const n: { lat: number; lon: number; tags?: Tags } = { lat: +f.y, lon: +f.x };
      if (f.T) n.tags = parseTags(f.T);
      o.nodes.set(id, n);
    } else if (line[0] === 'w') o.ways.set(id, { nodes: f.N ? f.N.split(',').map((x) => +x.slice(1)) : [], tags: parseTags(f.T) });
    else if (line[0] === 'r')
      o.rels.set(id, {
        tags: parseTags(f.T),
        members: (f.M ? f.M.split(',') : []).map((m) => {
          const at = m.indexOf('@');
          return { type: m[0] === 'n' ? 'node' : m[0] === 'w' ? 'way' : 'relation', ref: +m.slice(1, at), role: unesc(m.slice(at + 1)) };
        }),
      });
  }
  return o;
}

const inB = (b: BBox, lat: number, lon: number) => lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
const geom = (o: Osm, w: { nodes: number[] }) => w.nodes.map((id) => o.nodes.get(id)).filter(Boolean).map((n) => ({ lat: n!.lat, lon: n!.lon }));

/** Elementy jak z Overpass: relacje szlaków z członkami + drogi (tylko te w obszarze clip) z geometrią */
function trailsJson(o: Osm, b: BBox, clip: BBox) {
  const els: any[] = [];
  const wayIn = new Map<number, boolean>();
  const touches = (wid: number, box: BBox) => {
    const w = o.ways.get(wid);
    return !!w && w.nodes.some((id) => {
      const n = o.nodes.get(id);
      return n && inB(box, n.lat, n.lon);
    });
  };
  for (const [id, r] of o.rels) {
    const ws = r.members.filter((m) => m.type === 'way');
    if (!ws.some((m) => touches(m.ref, b))) continue;
    els.push({ type: 'relation', id, tags: r.tags, members: r.members });
    for (const m of ws) {
      if (wayIn.has(m.ref)) continue;
      const ok = touches(m.ref, clip);
      wayIn.set(m.ref, ok);
      if (ok) {
        const w = o.ways.get(m.ref)!;
        els.push({ type: 'way', id: m.ref, tags: w.tags, geometry: geom(o, w) });
      }
    }
  }
  return { elements: els };
}

function parksJson(o: Osm, b: BBox) {
  const els: any[] = [];
  for (const [id, r] of o.rels) {
    if (!(r.tags.boundary === 'national_park' || (r.tags.boundary === 'protected_area' && r.tags.protect_class === '2'))) continue;
    const members = r.members
      .filter((m) => m.type === 'way' && o.ways.has(m.ref))
      .map((m) => ({ type: 'way', ref: m.ref, role: m.role, geometry: geom(o, o.ways.get(m.ref)!) }));
    if (!members.some((m) => m.geometry.some((g) => inB(b, g.lat, g.lon)))) continue;
    els.push({ type: 'relation', id, tags: r.tags, members });
  }
  return { elements: els };
}

const NAMELESS_OK = (t: Tags) => t.amenity === 'parking' || t.tourism === 'alpine_hut' || t.tourism === 'wilderness_hut' || (t.man_made === 'tower' && t['tower:type'] === 'observation');
function poisJson(o: Osm, b: BBox) {
  const els: any[] = [];
  const push = (type: string, id: number, lat: number, lon: number, tags: Tags) => {
    if (!inB(b, lat, lon)) return;
    if (!tags.name && !NAMELESS_OK(tags)) return;
    if (tags.man_made === 'tower' && tags['tower:type'] !== 'observation') return;
    if (tags.amenity === 'parking' && /^(private|no|customers)$/.test(tags.access || '')) return;
    els.push({ type, id, center: { lat, lon }, tags });
  };
  for (const [id, n] of o.nodes) if (n.tags && Object.keys(n.tags).length) push('node', id, n.lat, n.lon, n.tags);
  for (const [id, w] of o.ways) {
    const g = geom(o, w);
    if (!g.length || !Object.keys(w.tags).length) continue;
    push('way', id, g.reduce((s, p) => s + p.lat, 0) / g.length, g.reduce((s, p) => s + p.lon, 0) / g.length, w.tags);
  }
  return { elements: els };
}

// ——— 3. pliki pasm ———
const [routes, parksO, poisO] = [await readOpl(routesOpl), await readOpl(parksOpl), await readOpl(poisOpl)];
console.log(`   szlaki: ${routes.rels.size} relacji, miejsca: ${poisO.nodes.size + poisO.ways.size} obiektów`);

fs.mkdirSync(OUT, { recursive: true });
const indexFile = path.join(OUT, 'index.json');
const index: Record<string, { builtAt: string; trails: number; pois: number; kb: number }> = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
let failed = 0;
for (const r of regions) {
  try {
    const b = r.bbox as BBox;
    const clip: BBox = [b[0] - 0.02, b[1] - 0.02, b[2] + 0.02, b[3] + 0.02];
    const parksRaw = parseParks(parksJson(parksO, clip));
    const trails = parseTrails(trailsJson(routes, b, clip));
    const pois = parsePois(poisJson(poisO, b));
    assignParks(trails, withFees(parksRaw));
    if (!trails.length) throw new Error('0 szlaków – zostawiam poprzedni plik');
    const data: RegionData = { v: 1, region: r.id, builtAt: new Date().toISOString(), parks: parksRaw, trails: trails.map(({ main, ...t }) => t), pois };
    const json = JSON.stringify(data);
    fs.writeFileSync(path.join(OUT, r.id + '.json'), json);
    index[r.id] = { builtAt: data.builtAt, trails: trails.length, pois: pois.length, kb: Math.round(json.length / 1024) };
    console.log(`✓ ${r.name}: ${trails.length} szlaków, ${pois.length} miejsc, ${Math.round(json.length / 1024)} KB`);
  } catch (e) {
    failed++;
    console.log(`✗ ${r.name}: ${(e as Error).message}`);
  }
}
fs.writeFileSync(indexFile, JSON.stringify(index, null, 1));
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`Gotowe. Błędy: ${failed}/${regions.length}`);
if (failed === regions.length) process.exit(1);
