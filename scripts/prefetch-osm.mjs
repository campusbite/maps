// Saves every campus map from OpenStreetMap into data/osm/<slug>.json, so the
// site does not depend on the public Overpass servers when someone visits.
// Run by .github/workflows/osm-data.yml, or locally: node scripts/prefetch-osm.mjs
//   --force          refetch campuses that already have a file
//   --before=MS      refetch files saved before this time (epoch ms); newer ones are kept
//   --only=slug,...  just these campuses
//   --minutes=N      stop after N minutes (default 320); a rerun picks up where it stopped
import fs from 'fs';
import path from 'path';
import { buildCampus } from '../assets/js/osm-core.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v] = a.replace(/^--/, '').split('='); return [k, v ?? true]; }));
const slugify = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const outDir = path.join(root, 'data/osm');
fs.mkdirSync(outDir, { recursive: true });

let list = JSON.parse(fs.readFileSync(path.join(root, 'data/campuses.json'), 'utf8'))
  .map(r => ({ name: r[0], lat: r[1], lng: r[2], slug: r[5] || slugify(r[0]) }))
  .filter(c => c.lat != null);
if (args.only) { const want = new Set(String(args.only).split(',')); list = list.filter(c => want.has(c.slug)); }
const fileOf = c => path.join(outDir, c.slug + '.json');
if (args.before) list = list.filter(c => !fs.existsSync(fileOf(c)) || fs.statSync(fileOf(c)).mtimeMs < Number(args.before));
else if (!args.force) list = list.filter(c => !fs.existsSync(fileOf(c)));

const deadline = Date.now() + Number(args.minutes || 320) * 60000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let done = 0, empty = 0, failed = [];

async function one(c) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await buildCampus(c);
      fs.writeFileSync(path.join(outDir, c.slug + '.json'), JSON.stringify(data));
      done++; if (data.empty) empty++;
      console.log(`ok   ${c.slug}  halls=${data.d.filter(s => s[1]).length} spots=${data.d.length} buildings=${data.b.length}`);
      return;
    } catch (e) {
      console.log(`fail ${c.slug} (try ${attempt}): ${e.message}`);
      await sleep(15000 * attempt);
    }
  }
  failed.push(c.slug);
}

console.log(`${list.length} campuses to fetch`);
const queue = list.slice();
await Promise.all([0, 1].map(async () => {   // two at a time keeps us polite to the public servers
  while (queue.length && Date.now() < deadline) { await one(queue.shift()); await sleep(2000); }
}));
console.log(`saved ${done} (${empty} with nothing mapped), failed ${failed.length}, left ${queue.length}`);
if (failed.length) console.log('failed: ' + failed.join(', '));
// how many are still to do (failed ones count, so a later round retries them)
fs.writeFileSync(path.join(root, '.osm-left'), String(queue.length + failed.length));
