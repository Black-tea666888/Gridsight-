# GridSight

[![tests](https://github.com/Black-tea666888/Gridsight-/actions/workflows/test.yml/badge.svg)](https://github.com/Black-tea666888/Gridsight-/actions/workflows/test.yml)

The world's solar farms, solar roofs and wind turbines on one living map. Tap any light to see its size, power and age, find what is near you, or play the years since 2017.

It runs entirely in the browser: no server, no account, no cost. Data and licences: [data/SOURCES.md](data/SOURCES.md); how the files are built: `tools/build_energy.py`.

A second page, `watch.html`, compares two free Sentinel-2 photos of a place and shows what was built. The rest of this file describes that tool.

## Features

- **Radar mode**: switch the data source to Sentinel-1 radar to see through cloud (backscatter increase / decrease).
- **Change analysis**: pick an area (click the map, search a place, enter a bounding box, or choose an example site) and two dates. GridSight finds the clearest scenes, masks cloud and shadow, and classifies each pixel as new built/panel surface, vegetation loss, vegetation gain, water change or other change.
- **Results**: changed area in hectares and percent, per-class breakdown, NDVI/NDBI before and after, before/after/change thumbnails, and map overlays with an opacity slider.
- **Monitored sites**: save an area with a type, baseline date and alert threshold. "Check now" compares the baseline with the newest clear scene; sites over the threshold are flagged and counted in the header badge. History sparkline per site.
- **Construction timeline**: reads up to ten past scenes of a site and dates every patch of new ground: when building began, how fast it grew, whether it has stopped, with a playable build-date map.
- **Site dossier**: one page per site with status, KPIs, history chart, latest change map and every check.
- **Auto-check on open**: optionally re-checks due sites when you open GridSight and notifies you of alerts.
- **Site reports**: one-page printable report per site (history chart, table, latest images) — print or save as PDF.
- **Fleet report**: one printable document for the whole portfolio — summary KPIs and a site table, then a page per site.
- **Portfolio import**: load hundreds of sites at once from GeoJSON (points or outlines) or CSV (lat/lon or bounds; types like PV, BESS, coal recognised automatically).
- **Command palette**: ⌘K / Ctrl+K searches every action, site, example and setting.
- **Keyboard shortcuts**: R run, / search, D draw box, P polygon, 1–3 switch tabs, ? help.
- **Monthly trends**: one clear scene per month (up to 24 points), NDVI/NDBI chart and table, plus a time-lapse on the map that can be exported as a video.
- **Exports**: CSV, GeoJSON (area + changed pixels), report PNG, site backup JSON (import/export), shareable links, and the whole fleet as a table (CSV) or map (GeoJSON) with each site's status and latest check — both import back into GridSight.
- **Change hotspots**: connected areas of change ranked by size; tap one to zoom the map to it (also exported as GeoJSON polygons).
- **Scene timeline**: see every available scene for the area by date and cloud cover, and drag B/A handles to pick the exact pair.
- **Blink compare**: the map flips between before and after at an adjustable speed, the way astronomers spot moving objects.
- **Draw area / polygon / My location**: drag a rectangle, tap out a polygon (analysis counts only pixels inside), or centre on your position.
- **Solar panels (beta)**: experimental layer marking newly built ground that looks like PV arrays, with hectares.
- **Share by link**: send your monitored-site list to another phone or person; opening the link offers to import it.
- **Place suggestions** while typing, and a background worker that keeps the page responsive.
- **Recent analyses**: the last 10 runs are remembered in the browser.
- **Phone bottom sheet**: on phones the map fills the screen and controls live in a sheet you drag up or down.
- **Installable app**: add to the home screen on phones; the app shell opens offline.
- **English / 中文 / 日本語 / Español** interface, picked automatically from the phone's language.
- **Catalogue fallback**: Element 84 Earth Search first, Microsoft Planetary Computer if search or imagery reads fail.

See [methods.html](methods.html) for the processing rules and limits.

## Run locally

Any static server works, for example:

```bash
npx serve .
# or
python3 -m http.server 8000
```

## Deploy on GitHub Pages

1. Create a repository and push these files to `main`.
2. Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. The site is served at `https://<user>.github.io/<repo>/`.

## Tests

```bash
npm install
npm test                                  # unit tests (geometry, STAC, classification, exports, storage, i18n)
node tests/fixtures.mjs                   # synthetic GeoTIFFs (needs python3 + numpy + tifffile)
node tests/serve.mjs 8765 &
python3 tests/e2e.py                      # browser test with Playwright and a mocked catalogue
```

## Project layout

```
index.html (map), watch.html (before and after), methods.html   pages
css/style.css              styles
js/app.js                  UI
js/presets.js              example sites
js/core/                   pure logic: geo, stac, raster, analysis, pipeline, exporters, store, i18n
vendor/                    Leaflet, proj4, geotiff.js, Chart.js (bundled, no CDN needed)
tests/                     unit and end-to-end tests
```

## Data and licence

Contains modified Copernicus Sentinel data. Basemaps © OpenStreetMap contributors and © Esri. Results are screening indicators, not survey-grade measurements.

Code released under the MIT licence.
