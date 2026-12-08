// Builds every campus map from the OpenStreetMap state and province files that
// Geofabrik publishes, instead of asking the public Overpass servers campus by
// campus. One download per state, one cut per state (osmium), no rate limits.
// Needs: curl, osmium-tool, python3 with `pip install osmium`.
//   node scripts/build-from-osm-files.mjs --shard=0 --shards=10   (one slice of the states)
//   node scripts/build-from-osm-files.mjs --states=FL,GA          (just these)
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { campusFromElements } from '../assets/js/osm-core.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
const slugify = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const US = { AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado', CT: 'connecticut', DE: 'delaware', DC: 'district-of-columbia', FL: 'florida', GA: 'georgia', HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa', KS: 'kansas', KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan', MN: 'minnesota', MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new-hampshire', NJ: 'new-jersey', NM: 'new-mexico', NY: 'new-york', NC: 'north-carolina', ND: 'north-dakota', OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode-island', SC: 'south-carolina', SD: 'south-dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont', VA: 'virginia', WA: 'washington', WV: 'west-virginia', WI: 'wisconsin', WY: 'wyoming' };
const CA = { AB: 'alberta', BC: 'british-columbia', MB: 'manitoba', NB: 'new-brunswick', NL: 'newfoundland-and-labrador', NS: 'nova-scotia', ON: 'ontario', PE: 'prince-edward-island', QC: 'quebec', SK: 'saskatchewan' };
const urlFor = st => US[st] ? `https://download.geofabrik.de/north-america/us/${US[st]}-latest.osm.pbf`
  : CA[st] ? `https://download.geofabrik.de/north-america/canada/${CA[st]}-latest.osm.pbf` : null;

const campuses = JSON.parse(fs.readFileSync(path.join(root, 'data/campuses.json'), 'utf8'))
  .map(r => ({ name: r[0], lat: r[1], lng: r[2], st: r[3], slug: r[5] || slugify(r[0]) }))
  .filter(c => c.lat != null);
const byState = new Map();
for (const c of campuses) { if (!byState.has(c.st)) byState.set(c.st, []); byState.get(c.st).push(c); }

// which states this run handles: balance shards by campus count
let states = [...byState.keys()].sort((a, b) => byState.get(b).length - byState.get(a).length || a.localeCompare(b));
if (args.states) { const want = new Set(String(args.states).split(',')); states = states.filter(s => want.has(s)); }
else if (args.shards) {
  const n = Number(args.shards), me = Number(args.shard), load = Array(n).fill(0), mine = [];
  for (const st of states) { const i = load.indexOf(Math.min(...load)); load[i] += byState.get(st).length + 8; if (i === me) mine.push(st); }
  states = mine;
}

const out = path.join(root, 'data/osm');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cbosm-'));
const run = (cmd, a) => execFileSync(cmd, a, { stdio: 'inherit' });
let ok = 0, empty = 0, failed = [];

console.log(`states: ${states.join(', ')}`);
for (const st of states) {
  const list = byState.get(st), url = urlFor(st);
  if (!url) { console.log(`no OpenStreetMap file for ${st}`); failed.push(...list.map(c => c.slug)); continue; }
  const pbf = path.join(work, st + '.osm.pbf'), cut = path.join(work, st + '-cut'), raw = path.join(work, st + '-raw');
  try {
    console.log(`\n== ${st}: ${list.length} campuses, downloading ${url}`);
    run('curl', ['-fsSL', '--retry', '4', '--retry-delay', '10', '-o', pbf, url]);
    fs.mkdirSync(cut, { recursive: true });
    const extracts = list.map(c => {
      const d = 0.024, dl = d / Math.cos(c.lat * Math.PI / 180);   // about 2.7 km each way
      return { output: c.slug + '.osm.pbf', bbox: [c.lng - dl, c.lat - d, c.lng + dl, c.lat + d] };
    });
    fs.writeFileSync(path.join(work, st + '.json'), JSON.stringify({ directory: cut, extracts }));
    run('osmium', ['extract', '-c', path.join(work, st + '.json'), '-s', 'smart', '--overwrite', pbf]);
    fs.rmSync(pbf, { force: true });
    run('python3', [path.join(root, 'scripts/pbf_to_elements.py'), cut, raw]);
    for (const c of list) {
      const f = path.join(raw, c.slug + '.json');
      if (!fs.existsSync(f)) { failed.push(c.slug); continue; }
      const data = campusFromElements(JSON.parse(fs.readFileSync(f, 'utf8')), c);
      fs.writeFileSync(path.join(out, c.slug + '.json'), JSON.stringify(data));
      ok++; if (data.empty) empty++;
      console.log(`ok   ${c.slug}  halls=${data.d.filter(s => s[1]).length} spots=${data.d.length} buildings=${data.b.length}${data.campus ? '' : '  (no campus outline)'}`);
    }
  } catch (e) {
    console.log(`state ${st} failed: ${e.message}`);
    failed.push(...list.filter(c => !fs.existsSync(path.join(out, c.slug + '.json'))).map(c => c.slug));
  } finally {
    for (const p of [pbf, cut, raw]) fs.rmSync(p, { recursive: true, force: true });
  }
}
console.log(`\nsaved ${ok} (${empty} with nothing mapped), failed ${failed.length}`);
if (failed.length) console.log('failed: ' + failed.join(', '));
