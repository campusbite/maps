// Copies built campus maps from a folder into data/osm, keeping only files
// that parse and look like a campus map. Used by the workflow's commit step.
//   node scripts/merge-maps.mjs out/osm
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.resolve(root, process.argv[2] || 'out/osm'), dst = path.join(root, 'data/osm');
fs.mkdirSync(dst, { recursive: true });
let ok = 0, bad = [];
for (const f of fs.existsSync(src) ? fs.readdirSync(src) : []) {
  if (!f.endsWith('.json')) continue;
  const text = fs.readFileSync(path.join(src, f), 'utf8');
  try {
    const d = JSON.parse(text);
    if (!Array.isArray(d.d) || !Array.isArray(d.b)) throw new Error('not a campus map');
    fs.writeFileSync(path.join(dst, f), text);
    ok++;
  } catch (e) { bad.push(f); }
}
// also catch any broken file already in data/osm
for (const f of fs.readdirSync(dst)) {
  try { JSON.parse(fs.readFileSync(path.join(dst, f), 'utf8')); } catch (e) { fs.rmSync(path.join(dst, f)); bad.push(f + ' (removed)'); }
}
console.log(`merged ${ok} maps`);
if (bad.length) console.log('skipped: ' + bad.join(', '));
