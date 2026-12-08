// Build: copies the static site into dist/. Anything missing from a slim
// checkout (CampusBite brand files, the North America base map) is fetched
// or generated, so the folder deploys the same way from a zip or from git.
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const at = p => path.join(root, p);
const BRAND = 'https://raw.githubusercontent.com/campusbite/campusbite-website/HEAD/';
const brandFiles = {
  'assets/css/site.css': 'assets/css/site.css',
  'assets/fonts/satoshi-variable.woff2': 'assets/fonts/satoshi-variable.woff2',
  'assets/img/mark.svg': 'assets/img/mark.svg',
  'favicon.png': 'favicon.png'
};

for (const [local, remote] of Object.entries(brandFiles)) {
  if (fs.existsSync(at(local))) continue;
  const r = await fetch(BRAND + remote);
  if (!r.ok) throw new Error('Could not fetch ' + remote + ' (' + r.status + ')');
  fs.mkdirSync(path.dirname(at(local)), { recursive: true });
  fs.writeFileSync(at(local), Buffer.from(await r.arrayBuffer()));
  console.log('fetched', local);
}

if (!fs.existsSync(at('data/na.topo.json'))) {
  const tc = await import('topojson-client'), ts = await import('topojson-server'), tsi = await import('topojson-simplify');
  const src = JSON.parse(fs.readFileSync(at('node_modules/sane-topojson/dist/north-america_50m.json')));
  const sub = tc.feature(src, src.objects.subunits);
  sub.features = sub.features.filter(f => ['USA', 'CAN'].includes(f.properties.gu));
  sub.features.forEach(f => { f.properties = { c: f.properties.gu === 'USA' ? 'US' : 'CA' }; });
  const other = tc.feature(src, src.objects.countries);
  other.features = other.features.filter(f => ['MEX', 'GRL', 'CUB', 'BHS'].includes(f.id));
  other.features.forEach(f => { f.properties = {}; });
  const lakes = tc.feature(src, src.objects.lakes);
  const bb = f => { const a = [180, 90, -180, -90]; JSON.stringify(f.geometry.coordinates, (k, v) => { if (Array.isArray(v) && typeof v[0] === 'number') { a[0] = Math.min(a[0], v[0]); a[1] = Math.min(a[1], v[1]); a[2] = Math.max(a[2], v[0]); a[3] = Math.max(a[3], v[1]); } return v; }); return a; };
  lakes.features = lakes.features.filter(f => { const b = bb(f); return (b[2] - b[0]) * (b[3] - b[1]) > 1.2; });
  lakes.features.forEach(f => { f.properties = {}; });
  let topo = ts.topology({ regions: sub, other, lakes }, 2e4);
  topo = tsi.presimplify(topo);
  topo = tsi.simplify(topo, tsi.quantile(topo, 0.12));
  topo = tsi.filter(topo, tsi.filterWeight(topo, 0.02));
  fs.mkdirSync(at('data'), { recursive: true });
  fs.writeFileSync(at('data/na.topo.json'), JSON.stringify(topo));
  console.log('generated data/na.topo.json');
}

const out = at('dist');
fs.rmSync(out, { recursive: true, force: true });
for (const p of ['index.html', 'favicon.png', 'assets', 'data']) fs.cpSync(at(p), path.join(out, p), { recursive: true });
console.log('built dist/');
