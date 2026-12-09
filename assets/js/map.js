// CampusBite campus map: three levels in one stage.
// 1. US & Canada  2. one state or province  3. one campus with its dining halls.
import { buildCampus, overpassRace } from './osm-core.js?v=6';

{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington, D.C.', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon' };
const PROV = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
const FOOD_LABEL = { food_court: 'Food court', restaurant: 'Restaurant', cafe: 'Café', fast_food: 'Quick bite', canteen: 'Dining hall', ice_cream: 'Ice cream', dining_hall: 'Dining hall' };
const slugify = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const initials = s => s.replace(/\(.*?\)/g, '').split(/[\s-]+/).filter(w => /^[A-Z]/.test(w) && !/^(Of|The|And|At)$/.test(w)).slice(0, 2).map(w => w[0]).join('') || s[0];

const app = $('app'), stage = $('stage'), svgEl = $('na'), tip = $('tip');
const S = { level: 'world', region: null, campus: null, filter: 'all', data: null, cam: null };
let campuses = [], byRegion = new Map(), bySlug = new Map(), features = [], featById = new Map();
let svg, gRoot, gMap, gDots, zoom, path, pathHI, projection, projHI, curT = d3.zoomIdentity, W = 0, H = 0;

// ---------- nav (same behaviour as the main site) ----------
$('navToggle').addEventListener('click', e => {
  const open = $('navLinks').classList.toggle('open');
  e.currentTarget.setAttribute('aria-expanded', String(open));
});
$('year').textContent = new Date().getFullYear();

// ---------- data ----------
const loading = (on, text) => { $('loading').hidden = !on; if (text) $('loadingText').textContent = text; };
loading(true, 'Loading campuses');
Promise.all([fetch('data/campuses.json').then(r => r.json()), fetch('data/na.topo.json').then(r => r.json())])
  .then(([cdata, topo]) => { init(cdata, topo); })
  .catch(() => { loading(false); $('panelBody').innerHTML = '<div class="empty-note"><b>The map could not load.</b>Refresh the page to try again.</div>'; });

function init(cdata, topo) {
  campuses = cdata.map((r, i) => ({ i, name: r[0], lat: r[1], lng: r[2], st: r[3], city: r[4], slug: r[5] || slugify(r[0]), country: PROV.has(r[3]) ? 'CA' : 'US' }));
  for (const c of campuses) {
    bySlug.set(c.slug, c);
    if (c.lat == null) continue;
    if (!byRegion.has(c.st)) byRegion.set(c.st, []);
    byRegion.get(c.st).push(c);
  }
  for (const l of byRegion.values()) l.sort((a, b) => a.name.localeCompare(b.name));
  const placed = campuses.filter(c => c.lat != null);
  $('liveCount').textContent = campuses.length.toLocaleString();
  $('stUS').textContent = campuses.filter(c => c.country === 'US').length;
  $('stCA').textContent = campuses.filter(c => c.country === 'CA').length;
  $('stRG').textContent = byRegion.size;

  const fc = topojson.feature(topo, topo.objects.regions);
  features = fc.features; features.forEach(f => featById.set(f.id, f));
  buildMap(topo, placed);
  loading(false);
  route();
  window.addEventListener('hashchange', route);
  new ResizeObserver(() => { const w = stage.clientWidth, h = stage.clientHeight; if (w && h && (Math.abs(w - W) > 2 || Math.abs(h - H) > 2)) { layout(); if (S.level === 'campus') camFit(false); } }).observe(stage);
}

// ---------- level 1 + 2: the North America map ----------
function buildMap(topo, placed) {
  svg = d3.select(svgEl);
  gRoot = svg.append('g');
  gMap = gRoot.append('g');
  gDots = gRoot.append('g');
  zoom = d3.zoom().scaleExtent([1, 60]).on('zoom', e => { curT = e.transform; gRoot.attr('transform', curT); sizeDots(); hideTip(); });
  svg.call(zoom).on('dblclick.zoom', null);
  S.topo = topo; S.placed = placed;
  layout();
}

function layout() {
  W = stage.clientWidth; H = stage.clientHeight;
  svg.attr('viewBox', `0 0 ${W} ${H}`);
  const pad = Math.min(W, H) * .05;
  projection = d3.geoConicConformal().rotate([96, 0]).parallels([33, 58]);
  projection.fitExtent([[pad, pad], [W - pad, H - pad]], { type: 'MultiPoint', coordinates: [[-125, 25], [-67, 25], [-128, 55], [-56, 52], [-95, 58], [-80, 49]] });
  path = d3.geoPath(projection);
  const iw = Math.min(150, W * .22), ih = iw * .62;
  S.hiBox = [pad * .4, H - ih - pad * .4, iw, ih];
  projHI = d3.geoMercator().fitExtent([[S.hiBox[0] + 8, S.hiBox[1] + 8], [S.hiBox[0] + iw - 8, S.hiBox[1] + ih - 8]], featById.get('HI'));
  pathHI = d3.geoPath(projHI);
  const P = c => c.st === 'HI' ? projHI([c.lng, c.lat]) : projection([c.lng, c.lat]);
  S.P = P;
  gMap.selectAll('*').remove(); gDots.selectAll('*').remove();
  const other = topojson.feature(S.topo, S.topo.objects.other);
  gMap.append('g').selectAll('path').data(other.features).join('path').attr('class', 'other').attr('d', path);
  gMap.append('g').selectAll('path').data(features).join('path')
    .attr('class', f => { const n = (byRegion.get(f.id) || []).length; return 'rg' + (n ? ' has ' + (n > 20 ? 't3' : n > 5 ? 't2' : 't1') : ''); })
    .attr('d', f => f.id === 'HI' ? pathHI(f) : path(f))
    .attr('data-id', f => f.id)
    .on('click', (e, f) => { if ((byRegion.get(f.id) || []).length) go('#' + f.id.toLowerCase()); })
    .on('mousemove', (e, f) => { if (S.level === 'world') showTip(e, NAMES[f.id] || f.id, countLabel((byRegion.get(f.id) || []).length)); })
    .on('mouseleave', hideTip);
  gMap.append('g').selectAll('path').data(topojson.feature(S.topo, S.topo.objects.lakes).features).join('path').attr('class', 'lake').attr('d', path);
  gMap.append('path').attr('class', 'border').attr('d', path(topojson.mesh(S.topo, S.topo.objects.regions, (a, b) => a !== b && a.properties.c !== b.properties.c)));
  gMap.append('rect').attr('class', 'inset-frame').attr('x', S.hiBox[0]).attr('y', S.hiBox[1]).attr('width', S.hiBox[2]).attr('height', S.hiBox[3]).attr('rx', 10);
  S.selLine = gMap.append('path').attr('class', 'sel-line');
  gDots.selectAll('circle').data(S.placed, c => c.slug).join('circle').attr('class', 'dot')
    .attr('cx', c => P(c)[0]).attr('cy', c => P(c)[1])
    .on('click', (e, c) => { e.stopPropagation(); go('#campus-' + c.slug); })
    .on('mousemove', (e, c) => showTip(e, c.name, c.city + ', ' + c.st))
    .on('pointerenter', (e, c) => prefetch(c))
    .on('mouseleave', hideTip);
  applyRegionStyle();
  if (S.level === 'region' || S.level === 'campus') zoomRegion(S.region, false); else svg.call(zoom.transform, d3.zoomIdentity);
}

const countLabel = n => n ? n + (n === 1 ? ' campus' : ' campuses') : 'Coming soon';
function sizeDots() {
  const k = curT.k;
  gDots.selectAll('circle').attr('r', c => (S.level === 'world' ? 3.1 : c.st === S.region ? 6.5 : 2.6) / k)
    .attr('stroke-width', c => (S.level !== 'world' && c.st === S.region ? 1.8 : 1));
}
function applyRegionStyle() {
  gMap.selectAll('.rg').classed('sel', f => S.level !== 'world' && f.id === S.region).classed('dim', f => S.level !== 'world' && f.id !== S.region);
  const f = S.region && featById.get(S.region);
  S.selLine.attr('d', S.level !== 'world' && f ? (f.id === 'HI' ? pathHI(f) : path(f)) : null);
  gDots.selectAll('circle').style('opacity', c => S.level === 'world' || c.st === S.region ? 1 : .35);
  sizeDots();
}
function zoomRegion(id, animate = true) {
  const f = featById.get(id); if (!f) return;
  let [[x0, y0], [x1, y1]] = (id === 'HI' ? pathHI : path).bounds(f);
  // big regions (AK, the territories, Quebec, Ontario): fit their campuses, not the whole land
  const pts = (byRegion.get(id) || []).map(S.P);
  if (pts.length && ((x1 - x0) * (y1 - y0) > W * H * .08)) {
    x0 = d3.min(pts, p => p[0]) - 40; x1 = d3.max(pts, p => p[0]) + 40; y0 = d3.min(pts, p => p[1]) - 40; y1 = d3.max(pts, p => p[1]) + 40;
  }
  const k = Math.min(40, .86 / Math.max((x1 - x0) / W, (y1 - y0) / H));
  const t = d3.zoomIdentity.translate(W / 2, H / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  (animate ? svg.transition().duration(900).ease(d3.easeCubicInOut) : svg).call(zoom.transform, t);
}
function showTip(e, a, b) {
  const r = stage.getBoundingClientRect();
  tip.innerHTML = `${esc(a)}<small>${esc(b)}</small>`; tip.hidden = false;
  tip.style.left = (e.clientX - r.left) + 'px'; tip.style.top = (e.clientY - r.top) + 'px';
}
function hideTip() { tip.hidden = true; }

// ---------- routing ----------
function go(h) { if (location.hash === h) route(); else location.hash = h; }
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('campus-') && bySlug.get(h.slice(7))?.lat != null) return showCampus(bySlug.get(h.slice(7)));
  const id = h.toUpperCase();
  if (byRegion.has(id)) return showRegion(id);
  showWorld();
}

function crumbs(items) {
  $('crumbs').innerHTML = items.map((it, i) => it.h ? `<button type="button" data-h="${esc(it.h)}">${i === 0 ? '<svg aria-hidden="true"><use href="#i-back"/></svg>' : ''}${esc(it.t)}</button>` : `<span>${esc(it.t)}</span>`).join('<span aria-hidden="true">/</span>');
}
$('crumbs').addEventListener('click', e => { const b = e.target.closest('button[data-h]'); if (b) go(b.dataset.h); });

function setLevel(l) {
  S.level = l; app.dataset.level = l;
  const campus = l === 'campus';
  $('campus').hidden = !campus; svgEl.style.visibility = campus ? 'hidden' : '';
  $('panelTools').hidden = !campus;
  hideTip();
}

function showWorld() {
  setLevel('world'); S.region = null;
  crumbs([{ t: 'Everywhere we cover' }]);
  $('panelTitle').textContent = 'US & Canada';
  $('panelSub').textContent = 'Tap a state or province to zoom in.';
  const regions = [...byRegion.keys()].map(id => ({ id, n: byRegion.get(id).length })).sort((a, b) => b.n - a.n || NAMES[a.id].localeCompare(NAMES[b.id]));
  const row = r => `<button type="button" class="row" data-r="${r.id}"><span class="ini">${r.id}</span><span><b>${esc(NAMES[r.id])}</b><small>${PROV.has(r.id) ? 'Canada' : 'United States'}</small></span><span class="n">${r.n}</span></button>`;
  $('panelBody').innerHTML = `<p class="group-h">United States</p><div class="rows">${regions.filter(r => !PROV.has(r.id)).map(row).join('')}</div>` +
    `<p class="group-h">Canada</p><div class="rows">${regions.filter(r => PROV.has(r.id)).map(row).join('')}</div>`;
  $('panelFoot').textContent = `${S.placed.length.toLocaleString()} campuses across ${byRegion.size} states and provinces.`;
  applyRegionStyle();
  svg.transition().duration(800).ease(d3.easeCubicInOut).call(zoom.transform, d3.zoomIdentity);
}

function showRegion(id) {
  setLevel('region'); S.region = id;
  const list = byRegion.get(id);
  crumbs([{ t: 'US & Canada', h: '#atlas-all' }, { t: NAMES[id] }]);
  $('panelTitle').textContent = NAMES[id];
  $('panelSub').textContent = countLabel(list.length) + ' on CampusBite. Pick one to see its dining halls.';
  $('panelBody').innerHTML = `<div class="rows">${list.map(c => `<button type="button" class="row" data-c="${esc(c.slug)}"><span class="ini">${esc(initials(c.name))}</span><span><b>${esc(c.name)}</b><small>${esc(c.city)}</small></span><svg aria-hidden="true"><use href="#i-arrow"/></svg></button>`).join('')}</div>`;
  $('panelFoot').textContent = '';
  applyRegionStyle();
  zoomRegion(id, true);
}

$('panelBody').addEventListener('click', e => {
  const b = e.target.closest('.row'); if (!b) return;
  if (b.dataset.r) go('#' + b.dataset.r.toLowerCase());
  else if (b.dataset.c) go('#campus-' + b.dataset.c);
  else if (b.dataset.d != null) focusSpot(+b.dataset.d);
});
$('panelBody').addEventListener('pointerover', e => { const b = e.target.closest('.row[data-c]'); if (b) prefetch(bySlug.get(b.dataset.c)); });
$('panelBody').addEventListener('mouseover', e => {
  const b = e.target.closest('.row');
  if (S.level === 'region') gDots.selectAll('circle').classed('hot', c => b && c.slug === b.dataset.c);
  if (S.level === 'campus') document.querySelectorAll('.pin').forEach(p => p.classList.toggle('hot', !!b && p.dataset.d === b.dataset.d));
  if (S.level === 'world') gMap.selectAll('.rg').classed('sel', f => b && f.id === b.dataset.r);
});
$('panelBody').addEventListener('mouseleave', () => {
  if (S.level === 'region') gDots.selectAll('circle').classed('hot', false);
  if (S.level === 'world') gMap.selectAll('.rg').classed('sel', false);
});

// ---------- level 3: the campus ----------
const cache = new Map();      // slug -> map data
const pending = new Map();    // slug -> promise of the saved file, so a hover and a click share one download
async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) throw new Error(url + ' ' + r.status);
  const d = await r.json();
  if (!d || d.error || !Array.isArray(d.d)) throw new Error(url + ' unusable');
  return d;
}
// drop copies saved by older versions of the page
try { for (const k of Object.keys(localStorage)) if (/^cbmap[0-3]:/.test(k)) localStorage.removeItem(k); } catch (e) { }
function savedMap(c) {
  if (!pending.has(c.slug)) pending.set(c.slug, getJSON(`data/osm/${encodeURIComponent(c.slug)}.json?v=7`).catch(() => null));
  return pending.get(c.slug);
}
// start downloading a campus as soon as someone points at it
function prefetch(c) { if (c && c.lat != null && !cache.has(c.slug)) savedMap(c); }
async function getCampus(c) {
  if (cache.has(c.slug)) return cache.get(c.slug);
  const key = 'cbmap4:' + c.slug;
  try { const s = localStorage.getItem(key); if (s) { const d = JSON.parse(s); if (Date.now() - d.t < 1209600000) { cache.set(c.slug, d.v); return d.v; } } } catch (e) { }
  let data = await savedMap(c);   // saved in the repo: instant
  if (!data || data.empty) data = await buildCampus({ lat: c.lat, lng: c.lng, name: c.name }, fetch, { ask: overpassRace });
  cache.set(c.slug, data);
  if (!data.empty) try { const s = JSON.stringify({ t: Date.now(), v: data }); if (s.length < 1.8e6) localStorage.setItem(key, s); } catch (e) { }
  return data;
}

let campusToken = 0;
async function showCampus(c) {
  const token = ++campusToken;
  if (S.region !== c.st || S.level === 'world') { S.region = c.st; applyRegionStyle(); zoomRegion(c.st, false); }
  setLevel('campus'); S.campus = c; S.data = null; S.filter = 'all';
  document.querySelectorAll('.chip').forEach(b => { b.classList.toggle('on', b.dataset.f === 'all'); b.setAttribute('aria-pressed', String(b.dataset.f === 'all')); });
  crumbs([{ t: NAMES[c.st], h: '#' + c.st.toLowerCase() }, { t: c.name }]);
  $('panelTitle').textContent = c.name;
  $('panelSub').textContent = c.city + ', ' + NAMES[c.st];
  $('panelBody').innerHTML = '';
  $('panelFoot').textContent = '';
  $('cworld').innerHTML = ''; $('pins').innerHTML = ''; $('cstate').hidden = true;
  loading(true, 'Drawing ' + c.name);
  let data;
  try { data = await getCampus(c); }
  catch (e) {
    if (token !== campusToken) return;
    loading(false);
    $('cstate').hidden = false;
    $('cstate').innerHTML = `<b>Couldn't load this campus map.</b>OpenStreetMap didn't answer. Give it a few seconds and try again.<br><button type="button" class="btn btn-forest btn-sm" id="retry">Try again</button>`;
    $('retry').onclick = () => showCampus(c);
    return;
  }
  if (token !== campusToken) return;
  loading(false);
  S.data = data;
  drawCampus(data);
  campusPanel(data);
  camFit(true);
}

function pathOf(pts, close) {
  let s = 'M' + pts[0][0] + ' ' + pts[0][1];
  for (let i = 1; i < pts.length; i++) s += 'L' + pts[i][0] + ' ' + pts[i][1];
  return close ? s + 'Z' : s;
}
function drawCampus(d) {
  const parts = [];
  const rings = d.campus?.rings || [];
  if (rings.length) parts.push(`<path class="grounds" d="${rings.map(r => pathOf(r, true)).join('')}" fill-rule="evenodd"/>`);
  else parts.push(`<circle class="grounds" cx="0" cy="0" r="850"/>`);
  if (d.g.length) parts.push(`<path class="green" d="${d.g.map(r => pathOf(r, true)).join('')}"/>`);
  if (d.pk.length) parts.push(`<path class="park" d="${d.pk.map(r => pathOf(r, true)).join('')}"/>`);
  if (d.w.length) parts.push(`<path class="water" d="${d.w.map(r => pathOf(r, true)).join('')}"/>`);
  for (const cls of [2, 1]) { const rs = d.r.filter(r => r[0] === cls); if (rs.length) parts.push(`<path class="rdc" stroke-width="${cls === 2 ? 8 : 5.6}" d="${rs.map(r => pathOf(r[1])).join('')}"/>`); }
  for (const cls of [0, 1, 2]) { const rs = d.r.filter(r => r[0] === cls); if (rs.length) parts.push(`<path class="rd${cls}" d="${rs.map(r => pathOf(r[1])).join('')}"/>`); }
  const out = d.b.filter(b => b[1] === -1), on = d.b.filter(b => b[1] !== -1 && b[1] !== 1), hall = d.b.filter(b => b[1] === 1);
  if (out.length) parts.push(`<path class="bd-out" d="${out.map(b => pathOf(b[0], true)).join('')}"/>`);
  const onAll = on.concat(hall);
  if (onAll.length) parts.push(`<path class="shadow" transform="translate(1.8 2.6)" d="${onAll.map(b => pathOf(b[0], true)).join('')}"/>`);
  if (on.length) parts.push(`<path class="bd" d="${on.map(b => pathOf(b[0], true)).join('')}"/>`);
  if (hall.length) parts.push(`<path class="bd-hall" d="${hall.map(b => pathOf(b[0], true)).join('')}"/>`);
  $('cworld').innerHTML = parts.join('');
  $('pins').innerHTML = d.d.map((s, i) => `<button type="button" class="pin${s[1] ? '' : ' cafe'}" data-d="${i}" aria-label="${esc(s[0])}"><i><svg aria-hidden="true"><use href="#i-${s[1] ? 'plate' : 'cup'}"/></svg></i><span>${esc(s[0])}</span></button>`).join('');
  // extent for fitting: campus grounds, else buildings + spots
  let xs = [], ys = [];
  const add = pts => { for (const p of pts) { xs.push(p[0]); ys.push(p[1]); } };
  if (d.view) add([[d.view[0], d.view[1]], [d.view[2], d.view[3]]]);
  else if (rings.length) rings.forEach(add); else { d.b.filter(b => b[1] !== -1).forEach(b => add(b[0])); add(d.d.map(s => [s[2], s[3]])); }
  if (!xs.length) add([[-500, -500], [500, 500]]);
  S.ext = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (!d.campus && !d.b.length) {
    $('cstate').hidden = false;
    $('cstate').innerHTML = `<b>This campus isn't drawn on OpenStreetMap yet.</b>Its menus are still in the CampusBite app.`;
  }
}

function campusPanel(d) {
  const halls = d.d.map((s, i) => [s, i]).filter(([s]) => s[1]), cafes = d.d.map((s, i) => [s, i]).filter(([s]) => !s[1]);
  const row = ([s, i]) => `<button type="button" class="row" data-d="${i}" data-k="${s[1] ? 'hall' : 'cafe'}"><span class="ico${s[1] ? '' : ' cafe'}"><svg aria-hidden="true"><use href="#i-${s[1] ? 'plate' : 'cup'}"/></svg></span><span><b>${esc(s[0])}</b><small>${esc([s[5] && s[5] !== s[0] ? 'In ' + s[5] : FOOD_LABEL[s[4]] || 'Dining', s[6]].filter(Boolean).join(' · '))}</small></span><svg aria-hidden="true"><use href="#i-pin"/></svg></button>`;
  let html = '';
  if (!d.d.length) html = `<div class="empty-note"><b>No dining spots mapped here yet.</b>OpenStreetMap doesn't list this campus's dining halls so far. Its menus are still in the CampusBite app.</div>`;
  else {
    if (halls.length) html += `<p class="group-h" data-k="hall">Dining halls · ${halls.length}</p><div class="rows" data-k="hall">${halls.map(row).join('')}</div>`;
    else html += `<div class="empty-note" data-k="hall"><b>No dining halls tagged yet.</b>The spots below are the food places mapped on campus.</div>`;
    if (cafes.length) html += `<p class="group-h" data-k="cafe">Cafés &amp; more · ${cafes.length}</p><div class="rows" data-k="cafe">${cafes.map(row).join('')}</div>`;
  }
  $('panelBody').innerHTML = html;
  $('panelSub').textContent = `${S.campus.city}, ${NAMES[S.campus.st]} · ${halls.length} dining hall${halls.length === 1 ? '' : 's'}${cafes.length ? `, ${cafes.length} more` : ''}`;
  $('panelFoot').innerHTML = `Map data &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>. <a href="https://www.openstreetmap.org/#map=17/${S.campus.lat}/${S.campus.lng}" target="_blank" rel="noopener">Improve this campus</a>`;
}

$('chips').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return;
  S.filter = b.dataset.f;
  document.querySelectorAll('.chip').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  document.querySelectorAll('#panelBody [data-k]').forEach(el => { if (!el.classList.contains('row')) el.hidden = S.filter !== 'all' && el.dataset.k !== S.filter; });
  document.querySelectorAll('.pin').forEach(p => p.classList.toggle('hide', S.filter !== 'all' && (p.classList.contains('cafe') ? 'cafe' : 'hall') !== S.filter));
});

// camera: centre (x,y) in metres, k = pixels per metre
const cview = $('campus');
function camApply() {
  const { x, y, k } = S.cam, w = cview.clientWidth, h = cview.clientHeight;
  $('cworld').setAttribute('transform', `translate(${w / 2 - x * k} ${h / 2 - y * k}) scale(${k})`);
  const showLabels = k > .85 || (S.data && S.data.d.filter(s => s[1]).length <= 6);
  const pins = $('pins').children;
  for (const p of pins) {
    const s = S.data.d[+p.dataset.d];
    p.style.transform = `translate(${(s[2] - x) * k + w / 2}px, ${(s[3] - y) * k + h / 2}px) translate(-50%, -${p.classList.contains('cafe') ? 28 : 36}px)`;
    p.querySelector('span').style.visibility = showLabels || p.classList.contains('hot') ? '' : 'hidden';
  }
}
function camFit(animate) {
  if (!S.ext) return;
  const [x0, y0, x1, y1] = S.ext, w = cview.clientWidth || stage.clientWidth, h = cview.clientHeight || stage.clientHeight;
  const k = Math.min(6, .88 / Math.max((x1 - x0 || 1) / w, (y1 - y0 || 1) / h));
  camTo({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, k }, animate);
}
let camAnim = 0;
function camTo(t, animate) {
  cancelAnimationFrame(camAnim);
  if (!S.cam || !animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { S.cam = t; return camApply(); }
  const f = { ...S.cam }, t0 = performance.now(), dur = 650;
  const step = now => {
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    const k = Math.exp(Math.log(f.k) + (Math.log(t.k) - Math.log(f.k)) * e);
    S.cam = { x: f.x + (t.x - f.x) * e, y: f.y + (t.y - f.y) * e, k };
    camApply(); if (p < 1) camAnim = requestAnimationFrame(step);
  };
  camAnim = requestAnimationFrame(step);
}
function camZoomAt(factor, sx, sy) {
  const { x, y, k } = S.cam, w = cview.clientWidth, h = cview.clientHeight;
  const nk = Math.max(.08, Math.min(14, k * factor));
  const mx = x + (sx - w / 2) / k, my = y + (sy - h / 2) / k;
  S.cam = { x: mx - (sx - w / 2) / nk, y: my - (sy - h / 2) / nk, k: nk }; camApply();
}
function focusSpot(i) {
  const s = S.data.d[i];
  document.querySelectorAll('.pin').forEach(p => p.classList.toggle('hot', +p.dataset.d === i));
  document.querySelectorAll('#panelBody .row').forEach(r => r.classList.toggle('hot', +r.dataset.d === i));
  camTo({ x: s[2], y: s[3], k: Math.max(S.cam.k, 2.4) }, true);
}
$('pins').addEventListener('click', e => {
  const p = e.target.closest('.pin'); if (!p) return;
  focusSpot(+p.dataset.d);
  const r = document.querySelector(`#panelBody .row[data-d="${p.dataset.d}"]`); if (r) r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

// drag, wheel, pinch on the campus
const ptrs = new Map(); let pinch0 = null;
cview.addEventListener('pointerdown', e => {
  if (e.target.closest('.pin, .cstate')) return;
  cview.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); cview.classList.add('drag');
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: S.cam.k }; }
});
cview.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !S.cam) return;
  const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptrs.size === 1) { S.cam.x -= (e.clientX - prev[0]) / S.cam.k; S.cam.y -= (e.clientY - prev[1]) / S.cam.k; camApply(); }
  else if (ptrs.size === 2 && pinch0) {
    const [a, b] = [...ptrs.values()], r = cview.getBoundingClientRect();
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    camZoomAt((pinch0.k * d / pinch0.d) / S.cam.k, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
  }
});
const endPtr = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch0 = null; if (!ptrs.size) cview.classList.remove('drag'); };
cview.addEventListener('pointerup', endPtr); cview.addEventListener('pointercancel', endPtr);
cview.addEventListener('wheel', e => {
  if (!S.cam) return; e.preventDefault();
  const r = cview.getBoundingClientRect();
  camZoomAt(Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0022)), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
cview.addEventListener('dblclick', e => { if (!S.cam || e.target.closest('.pin')) return; const r = cview.getBoundingClientRect(); camZoomAt(1.8, e.clientX - r.left, e.clientY - r.top); });

// zoom buttons serve whichever level is showing
$('zIn').onclick = () => S.level === 'campus' ? S.cam && camZoomAt(1.6, cview.clientWidth / 2, cview.clientHeight / 2) : svg.transition().duration(350).call(zoom.scaleBy, 1.6);
$('zOut').onclick = () => S.level === 'campus' ? S.cam && camZoomAt(1 / 1.6, cview.clientWidth / 2, cview.clientHeight / 2) : svg.transition().duration(350).call(zoom.scaleBy, 1 / 1.6);
$('zFit').onclick = () => S.level === 'campus' ? camFit(true) : S.level === 'region' ? zoomRegion(S.region) : svg.transition().duration(600).call(zoom.transform, d3.zoomIdentity);

// ---------- search ----------
const q = $('q'), list = $('searchList'), box = $('searchBox');
let hits = [], sel = -1;
function norm(s) { return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' '); }
function renderHits() {
  list.hidden = !q.value.trim(); box.setAttribute('aria-expanded', String(!list.hidden));
  $('qClear').hidden = !q.value;
  if (list.hidden) return;
  if (!hits.length) { list.innerHTML = `<li class="none" role="option" aria-disabled="true">No campus matches “${esc(q.value)}” yet.</li>`; return; }
  const terms = norm(q.value).split(/\s+/).filter(Boolean);
  const mark = s => { let h = esc(s); for (const t of terms) { if (t.length < 2) continue; h = h.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i'), '<mark>$1</mark>'); } return h; };
  list.innerHTML = hits.map((c, i) => `<li role="option" id="opt${i}" data-c="${esc(c.slug)}" aria-selected="${i === sel}"><span class="ini">${esc(initials(c.name))}</span><span><b>${mark(c.name)}</b><small>${esc(c.city)}, ${esc(NAMES[c.st])}</small></span></li>`).join('');
  q.setAttribute('aria-activedescendant', sel >= 0 ? 'opt' + sel : '');
}
q.addEventListener('input', () => {
  if (!S.placed) return;
  const terms = norm(q.value).split(/\s+/).filter(Boolean);
  hits = terms.length ? S.placed.filter(c => { const n = norm(c.name + ' ' + c.city + ' ' + c.st + ' ' + (NAMES[c.st] || '')); return terms.every(t => n.includes(t)); })
    .sort((a, b) => (norm(b.name).startsWith(terms[0]) - norm(a.name).startsWith(terms[0])) || a.name.length - b.name.length).slice(0, 8) : [];
  sel = hits.length ? 0 : -1; renderHits();
  if (hits[0]) prefetch(hits[0]);
});
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; renderHits(); } }
  else if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); pick(hits[sel]); }
  else if (e.key === 'Escape') { list.hidden = true; box.setAttribute('aria-expanded', 'false'); }
});
list.addEventListener('mousedown', e => { const li = e.target.closest('li[data-c]'); if (li) { e.preventDefault(); pick(bySlug.get(li.dataset.c)); } });
q.addEventListener('blur', () => setTimeout(() => { list.hidden = true; box.setAttribute('aria-expanded', 'false'); }, 120));
$('qClear').onclick = () => { q.value = ''; hits = []; renderHits(); q.focus(); };
function pick(c) {
  q.value = c.name; list.hidden = true; box.setAttribute('aria-expanded', 'false');
  go('#campus-' + c.slug);
  $('atlas').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}
}
