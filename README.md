# CampusBite Campus Map

A standalone site in the getcampusbite.com style: a US and Canada map of every
campus, a zoom into each state or province, and an illustrated campus map with
its dining halls.

## Deploy on Vercel

Import this folder as a new project. No settings to change: `vercel.json` and
`npm run build` handle it. The build copies the site into `dist/` and serves
`api/osm.js` as a function.

## How the campus maps work

- `data/campuses.json` holds 945 campuses as `[name, lat, lng, state, city, slug?]`.
  Coordinates come from the US Department of Education IPEDS directory, with
  hand-placed fixes for multi-campus schools and all Canadian campuses.
- Each campus map is saved in `data/osm/<slug>.json` by the **Save campus maps**
  GitHub Action (Actions tab, Run workflow). It downloads each state's
  OpenStreetMap file from Geofabrik, cuts out every campus with osmium, and
  builds all of them in 10 parallel jobs. It refreshes on the 1st of every month.
  `scripts/prefetch-osm.mjs --only=slug` refreshes single campuses through Overpass.
  The site reads these files first, so visitors never wait on OpenStreetMap.
- For a campus without a saved file, `/api/osm` asks OpenStreetMap (Overpass) for the
  campus outline, buildings, paths and food places, shrinks it, and the Vercel
  CDN caches the answer for 30 days. If the function is unavailable the browser
  asks Overpass directly.
- Dining halls are food courts, canteens, and places or buildings named like a
  dining hall (Dining, Commons, Cafeteria, Marketplace...). Other food places on
  campus show as "Cafés & more".

## Not on the map yet

Five entries from the campus sheet have no confirmed location: the US-tab
"Concordia University" (Dine On Campus, slug `concordia`; it duplicates the
Montreal one by name), Linbrook School, Parkside, Saint John Paul A. II and
UNISUS. Add a row to `data/campuses.json` once you know where they are.

## Files

- `index.html`, `assets/css/map.css`, `assets/js/map.js`: the page
- `assets/js/osm-core.js`: OpenStreetMap queries, shared by the page and the API
- `assets/css/site.css`, fonts, logo: copied from campusbite-website
- `data/na.topo.json`: US states and Canadian provinces (Natural Earth)
