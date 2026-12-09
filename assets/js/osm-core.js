// CampusBite campus maps: OpenStreetMap fetch + compaction.
// Shared by the browser (assets/js/map.js) and the Vercel function (api/osm.js),
// so the cached API response and the direct fallback produce the same shape.

// Public Overpass servers, best first. Some answer with an error page or a
// "banned" message while still saying 200 OK, so every answer is checked.
export const ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter'
];

const FOOD = /^(food_court|restaurant|cafe|fast_food|canteen|ice_cream)$/;
const HALL_NAME = /(dining|commons|cafeteria|refectory|mess hall|food hall|marketplace|dining hall|eatery|servery|buffet)/i;
// buildings: "Commons" alone is usually a residence-hall lounge, so it needs food inside to count
const HALL_BUILDING = /(dining|cafeteria|refectory|mess hall|food hall|food court|marketplace|eatery|servery)/i;
const ROADS = 'primary|secondary|tertiary|residential|unclassified|service|pedestrian|footway|path|cycleway|living_street|steps|track';

export async function overpass(q, fetchImpl = fetch, endpoints = ENDPOINTS, timeoutMs = 40000) {
  let last;
  for (const url of endpoints) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl && setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q),
        signal: ctl ? ctl.signal : undefined
      });
      if (!r.ok) throw new Error('Overpass ' + r.status);
      const text = await r.text();
      let j;
      try { j = JSON.parse(text); } catch (e) { throw new Error('Overpass sent a non-JSON answer'); }
      if (!j || !Array.isArray(j.elements)) throw new Error('Overpass: ' + (j && j.error || 'no elements'));
      if (j.remark && /runtime error|timed out|out of memory/i.test(j.remark)) throw new Error('Overpass: ' + j.remark);
      return j;
    } catch (e) { last = e; }
    finally { if (timer) clearTimeout(timer); }
  }
  throw last || new Error('Overpass unavailable');
}

// Ask the first `n` servers at once and keep the first good answer; if they
// all fail, fall back to the rest one by one. Used by the browser, where one
// person is waiting; the batch job asks one server at a time.
export async function overpassRace(q, fetchImpl = fetch, endpoints = ENDPOINTS, n = 2) {
  const first = endpoints.slice(0, n), rest = endpoints.slice(n);
  try { return await Promise.any(first.map(u => overpass(q, fetchImpl, [u]))); }
  catch (e) { if (!rest.length) throw e; return overpass(q, fetchImpl, rest); }
}

// ---------- geometry helpers (lat/lng) ----------
const R = 6371008.8, rad = Math.PI / 180;
function dist(a, b) { // [lat,lng]
  const x = (b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * R;
}
function inRing(p, ring) { // p=[lat,lng], ring=[[lat,lng]...]
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < (xj - xi) * (p[0] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inPoly = (p, rings) => rings.reduce((c, r) => c !== inRing(p, r), false);
function ringArea(ring) { // m², approx
  const lat0 = ring[0][0], k = Math.cos(lat0 * rad) * 111320;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    a += (ring[j][1] * k) * (ring[i][0] * 110540) - (ring[i][1] * k) * (ring[j][0] * 110540);
  return Math.abs(a / 2);
}
function edgeDist(p, rings) {
  let m = Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += Math.max(1, r.length >> 6)) m = Math.min(m, dist(p, r[i]));
  return m;
}
function bboxOf(rings) {
  const b = [90, 180, -90, -180];
  for (const r of rings) for (const [la, ln] of r) { b[0] = Math.min(b[0], la); b[1] = Math.min(b[1], ln); b[2] = Math.max(b[2], la); b[3] = Math.max(b[3], ln); }
  return b;
}
const g2 = (geom) => (geom || []).filter(Boolean).map(p => [p.lat, p.lon]);

// Join relation member ways into closed rings.
function joinRings(ways) {
  const segs = ways.map(w => w.slice()).filter(w => w.length > 1), rings = [];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  while (segs.length) {
    let ring = segs.shift(), grew = true;
    while (!same(ring[0], ring[ring.length - 1]) && grew) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], end = ring[ring.length - 1];
        if (same(end, s[0])) ring = ring.concat(s.slice(1));
        else if (same(end, s[s.length - 1])) ring = ring.concat(s.slice(0, -1).reverse());
        else if (same(ring[0], s[s.length - 1])) ring = s.concat(ring.slice(1));
        else if (same(ring[0], s[0])) ring = s.slice().reverse().concat(ring.slice(1));
        else continue;
        segs.splice(i, 1); grew = true; break;
      }
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
}
function ringsOf(el) {
  if (el.type === 'way') { const r = g2(el.geometry); return r.length > 3 ? [r] : []; }
  if (el.type === 'relation') {
    const outer = (el.members || []).filter(m => m.type === 'way' && m.role !== 'inner').map(m => g2(m.geometry));
    const inner = (el.members || []).filter(m => m.type === 'way' && m.role === 'inner').map(m => g2(m.geometry));
    return { outer: joinRings(outer), inner: joinRings(inner) };
  }
  return [];
}

const words = s => new Set(String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
  .filter(w => w.length > 2 && !['the', 'and', 'university', 'college', 'campus', 'school', 'state', 'institute'].includes(w)));
function nameScore(a, b) {
  const A = words(a), B = words(b); if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

// ---------- step 1: which polygon is the campus ----------
export function campusQuery(lat, lng) {
  return `[out:json][timeout:25];(way(around:1600,${lat},${lng})[amenity~"^(university|college)$"];relation(around:1600,${lat},${lng})[amenity~"^(university|college)$"];);out geom;`;
}
export function pickCampus(els, lat, lng, name) {
  const p = [lat, lng]; let best = null;
  for (const el of els || []) {
    let rings;
    if (el.type === 'relation') { const r = ringsOf(el); rings = r.outer; if (!rings.length) continue; }
    else { rings = ringsOf(el); if (!rings.length) continue; }
    const area = rings.reduce((a, r) => a + ringArea(r), 0);
    if (area < 4000 || area > 3.5e7) continue;
    const inside = rings.some(r => inRing(p, r));
    const d = inside ? 0 : edgeDist(p, rings);
    if (d > 900) continue;
    const t = el.tags || {};
    const ns = Math.max(nameScore(name, t.name), nameScore(name, t['name:en']), nameScore(name, t.alt_name), nameScore(name, t.short_name));
    const score = ns * 3 + (inside ? 2 : 0) + (t.amenity === 'university' ? .8 : 0) - d / 450 + Math.log10(area) * .25;
    if (!best || score > best.score) best = { score, rings, name: t.name || '', id: el.type + '/' + el.id };
  }
  return best;
}

// ---------- step 2: what is on the campus ----------
export function detailQuery(b) { // [s,w,n,e]
  return `[out:json][timeout:90][maxsize:268435456][bbox:${b.map(v => v.toFixed(5)).join(',')}];(` +
    `way[building];relation[building];` +
    `way[highway~"^(${ROADS})$"];` +
    `way[leisure~"^(pitch|park|garden|stadium|track|sports_centre|common)$"];` +
    `way[landuse~"^(grass|recreation_ground|forest|meadow|village_green)$"];` +
    `way[natural~"^(water|wood|scrub)$"];relation[natural=water];way[waterway=riverbank];` +
    `way[amenity=parking];` +
    `nwr[amenity~"^(food_court|restaurant|cafe|fast_food|canteen|ice_cream)$"];` +
    `);out geom;`;
}

const CAP = 0.019; // half-size of the largest window we draw, in degrees of latitude (about 2.1 km)
function isHuge(campus) {
  if (!campus) return false;
  const b = bboxOf(campus.rings);
  return (b[2] - b[0]) > 2 * CAP || (b[3] - b[1]) * Math.cos((b[0] + b[2]) / 2 * rad) > 2 * CAP;
}
function campusBox(campus, lat, lng) {
  // Huge outlines (a university plus its airport and farms) would drift the
  // window off the main campus, so those use a window around the school's own point.
  if (!campus || isHuge(campus)) {
    const h = campus ? CAP : 0.0085, g = h / Math.cos(lat * rad);
    return [lat - h, lng - g, lat + h, lng + g];
  }
  const b = bboxOf(campus.rings), pad = 0.0012;
  return [b[0] - pad, b[1] - pad / Math.cos(lat * rad), b[2] + pad, b[3] + pad / Math.cos(lat * rad)];
}

// Douglas-Peucker on projected ints
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const n = pts.length - 1;
  if (pts[0][0] === pts[n][0] && pts[0][1] === pts[n][1]) { // closed ring: split at the farthest vertex
    let fi = 1, fd = -1;
    for (let i = 1; i < n; i++) { const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2; if (d > fd) { fd = d; fi = i; } }
    const a = simplifyOpen(pts.slice(0, fi + 1), tol), b = simplifyOpen(pts.slice(fi), tol);
    return a.concat(b.slice(1));
  }
  return simplifyOpen(pts, tol);
}
function simplifyOpen(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Two requests per campus: which outline is the campus, then what is inside it.
// `ask` is overpass (one server at a time) or overpassRace (browser).
export async function buildCampus({ lat, lng, name }, fetchImpl = fetch, { ask = overpass, endpoints = ENDPOINTS } = {}) {
  const step1 = await ask(campusQuery(lat, lng), fetchImpl, endpoints);
  const campus = pickCampus(step1.elements, lat, lng, name);
  const box = campusBox(campus, lat, lng);
  const step2 = await ask(detailQuery(box), fetchImpl, endpoints);
  return compact(step2.elements || [], campus, lat, lng, box);
}

// Same result from elements already in hand (the OpenStreetMap file job).
export function campusFromElements(els, { lat, lng, name }) {
  const candidates = els.filter(e => (e.type === 'way' || e.type === 'relation') && /^(university|college)$/.test((e.tags || {}).amenity || ''));
  const campus = pickCampus(candidates, lat, lng, name);
  const box = campusBox(campus, lat, lng);
  const inBox = p => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
  const keep = els.filter(e => {
    if (e.type === 'node') return inBox([e.lat, e.lon]);
    const g = e.geometry || (e.members || []).flatMap(m => m.geometry || []);
    return g.some(q => q && inBox([q.lat, q.lon]));
  });
  return compact(keep, campus, lat, lng, box);
}

export function compact(els, campus, lat, lng, box) {
  // projection centre = campus centroid (bbox centre) or the point
  const huge = isHuge(campus);
  const c0 = campus && !huge ? (() => { const b = bboxOf(campus.rings); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; })() : [lat, lng];
  const kx = Math.cos(c0[0] * rad) * 111320, ky = 110540;
  const P = ([la, ln]) => [Math.round((ln - c0[1]) * kx), Math.round((c0[0] - la) * ky)];
  const ring = (r, tol) => simplify(r.map(P), tol);
  const inside = campus ? (pt => inPoly(pt, campus.rings) || edgeDist(pt, campus.rings) < 40) : (pt => dist(pt, [lat, lng]) < 850);

  const out = { v: 2, c: c0, k: [kx, ky], box, campus: campus ? { name: campus.name, id: campus.id, rings: campus.rings.map(r => ring(r, 2)) } : null,
    b: [], r: [], g: [], w: [], pk: [], d: [] };
  // the window the page should open on (huge campuses only)
  if (huge && box) { const a = P([box[2], box[1]]), z = P([box[0], box[3]]); out.view = [a[0], a[1], z[0], z[1]]; }
  const hallBuildings = [];
  for (const el of els) {
    const t = el.tags || {};
    if (t.building && (el.type === 'way' || el.type === 'relation')) {
      const rs = el.type === 'way' ? ringsOf(el) : ringsOf(el).outer;
      for (const r of rs) {
        if (r.length < 4) continue;
        const centre = r[0], isIn = inside(centre);
        const pr = ring(r, 0.8); if (pr.length < 3) continue;
        const nm = t.name || '';
        const hall = HALL_BUILDING.test(nm) || /^(dining|canteen|food_court)$/.test(t.amenity || '');
        if (!isIn && campus && edgeDist(centre, campus.rings) > 220) continue;
        out.b.push(isIn ? (hall ? [pr, 1, nm] : nm ? [pr, 0, nm] : [pr]) : [pr, -1]);
        if (hall && isIn) hallBuildings.push({ r, nm, t });
      }
      continue;
    }
    if (t.highway && el.type === 'way') {
      const cls = /^(primary|secondary|tertiary)$/.test(t.highway) ? 2 : /^(residential|unclassified|service|living_street)$/.test(t.highway) ? 1 : 0;
      const pts = simplify(g2(el.geometry).map(P), 1.2); if (pts.length > 1) out.r.push([cls, pts]);
      continue;
    }
    if ((t.leisure || t.landuse || (t.natural && t.natural !== 'water')) && el.type === 'way') {
      const rs = ringsOf(el); for (const r of rs) out.g.push(ring(r, 1.5)); continue;
    }
    if ((t.natural === 'water' || t.waterway === 'riverbank')) {
      const rs = el.type === 'way' ? ringsOf(el) : ringsOf(el).outer; for (const r of rs) out.w.push(ring(r, 2)); continue;
    }
    if (t.amenity === 'parking' && el.type === 'way') { const rs = ringsOf(el); for (const r of rs) out.pk.push(ring(r, 1.5)); continue; }
  }
  // dining spots: food amenities + buildings named like a dining hall
  const spots = [];
  for (const el of els) {
    const t = el.tags || {};
    if (!FOOD.test(t.amenity || '') || !t.name) continue;
    let pt;
    if (el.type === 'node') pt = [el.lat, el.lon];
    else if (el.type === 'way') { const g = g2(el.geometry); if (!g.length) continue; pt = g.reduce((a, p) => [a[0] + p[0] / g.length, a[1] + p[1] / g.length], [0, 0]); }
    else if (el.bounds) pt = [(el.bounds.minlat + el.bounds.maxlat) / 2, (el.bounds.minlon + el.bounds.maxlon) / 2];
    else continue;
    if (!inside(pt)) continue;
    const inHall = hallBuildings.find(h => inRing(pt, h.r));
    const hall = /^(food_court|canteen)$/.test(t.amenity) || HALL_NAME.test(t.name) || (inHall && t.amenity !== 'cafe' && !t.brand);
    spots.push({ n: t.name, a: t.amenity, h: hall ? 1 : 0, p: pt, in: inHall ? inHall.nm : '', hrs: t.opening_hours || '', cu: t.cuisine || '' });
  }
  for (const h of hallBuildings) {
    if (spots.some(s => s.h && inRing(s.p, h.r))) continue;
    const pt = h.r.reduce((a, p) => [a[0] + p[0] / h.r.length, a[1] + p[1] / h.r.length], [0, 0]);
    spots.push({ n: h.nm, a: 'dining_hall', h: 1, p: pt, in: '', hrs: h.t.opening_hours || '', cu: '' });
  }
  const seen = [];
  for (const s of spots) {
    const key = s.n.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seen.some(o => o.key === key && dist(o.p, s.p) < 60)) continue;
    seen.push({ key, p: s.p });
    const [x, y] = P(s.p);
    out.d.push([s.n, s.h, x, y, s.a, s.in, s.hrs, s.cu]);
  }
  out.d.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  out.empty = !out.b.length && !out.d.length;
  return out;
}
