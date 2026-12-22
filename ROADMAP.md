# GridSight roadmap

Work top to bottom. Each upgrade must keep `npm test` and `tests/e2e.py` passing, add tests for new logic, and be logged in CHANGELOG.md. Tick items here when shipped.

## Done
- [x] Change analysis, monitored sites, monthly trends, exports, EN/中文
- [x] Redesign distinct from Earth Diff (white / cobalt / signal orange, full-width map, dashboard)
- [x] Change hotspots, swipe compare, draw area, my location, recent analyses, installable app (PWA)

## Next
- [x] Mobile: collapse the map layer tools into one toggle button so they don't cover the map
- [x] Web Worker for pixel classification and hotspots so the page never freezes on 20 km areas
- [x] Solar-panel likelihood layer (spectral rule for PV arrays) with its own class and legend
- [x] Time-lapse: animate the monthly trend scenes on the map, with play/pause and export as WebM
- [x] Printable site report (one page per monitored site: map, history chart, latest stats)
- [x] Polygon drawing (not only rectangles); stats limited to the polygon
- [x] Place search suggestions while typing
- [x] Share a monitored-site list by link (encoded in the URL hash) and import it
- [x] Dark basemap in dark mode
- [x] More interface languages for the global market: 日本語, Español
- [x] Accessibility pass: keyboard shortcuts, screen-reader labels on map controls, contrast check
- [x] Sentinel-1 radar mode for areas that are cloudy for months (Planetary Computer RTC, same-orbit pairing)
- [x] Performance budget: lazy-load Chart.js (geotiff stays eager; it is needed for every analysis)

## Ideas for later
- [x] Construction timeline (change-point per pixel over up to ten scenes)
- [x] Finer start dates: search extra scenes inside the interval where building began
- [x] Alerts that do not repeat for the same change after you dismiss them
- [x] Radar mode for monitored-site checks and monthly trends (VV/VH dB chart, radar time-lapse)
- [ ] Wind turbine counting from radar bright points — tried 2026-12-20 and not shipped: on real Sentinel-1 RTC (read at ~13 m) only about half the bright points at Alta Wind stay put between dates and a solar control site showed spurious ones, so a count would mislead. Needs full-resolution GRD or a higher-resolution source.
- [ ] Optional email alerts through a small serverless function (needs a free backend account)
