// Vercel function: builds one campus map from OpenStreetMap and lets the CDN
// cache it for 30 days, so each campus hits Overpass about once a month.
import { buildCampus } from '../assets/js/osm-core.js';

export default async function handler(req, res) {
  const u = new URL(req.url, 'http://x');
  const lat = Number(u.searchParams.get('lat')), lng = Number(u.searchParams.get('lng'));
  const name = String(u.searchParams.get('name') || '').slice(0, 160);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    res.statusCode = 400; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"bad coordinates"}');
  }
  try {
    const data = await buildCampus({ lat, lng, name });
    res.setHeader('Content-Type', 'application/json');
    // a campus with nothing on it may be a bad answer upstream: cache it briefly only
    res.setHeader('Cache-Control', data.empty ? 'public, s-maxage=600' : 'public, s-maxage=2592000, stale-while-revalidate=604800');
    res.end(JSON.stringify(data));
  } catch (e) {
    console.error('osm failed', lat, lng, e && e.message);
    res.statusCode = 502; res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'map data unavailable' }));
  }
}
