# Data in this folder

| Files | Source | Licence |
|---|---|---|
| `solar.bin`, `panels/`, `onshore.bin` | Global Renewables Watch v1.0, solar farms and onshore turbines, 2017 Q4 – 2024 Q2. Robinson et al. 2025, arXiv:2503.14860. https://github.com/microsoft/global-renewables-watch | MIT, below |
| `offshore.bin` | DeepOWT v3.25.1, offshore turbines to 2025 Q1. Hoeser, Bachofer, Kuenzer 2026, DLR. https://doi.org/10.5281/zenodo.18735421 | CC BY 4.0 |
| `roof.bin`, `roof/` | © OpenStreetMap contributors: solar generators on roofs, fetched 23 December 2026 through Overpass. https://www.openstreetmap.org/copyright | ODbL 1.0; these files are offered under the same licence |
| `taipei.json` | 臺北市再生能源設置資料 (schools, agencies, state property), Taipei City Government. https://data.gov.tw/dataset/144658 | Open Government Data License, Taiwan, version 1.0 |
| `earth-day.webp`, `earth-lamps.webp`, `earth-relief.webp` | NASA Blue Marble, Earth at Night and topography, by way of the three-globe package; made by `tools/build_photo.py` | Public domain |
| `lines.bin`, `world.png`, `lands.png`, `lands.json` | Natural Earth 1:50m countries, by way of the world-atlas package; made by `tools/build_world.py` | Public domain |
| `plants.json` | © OpenStreetMap contributors: power plants other than solar and wind, fetched 24 December 2026 through Overpass. https://www.openstreetmap.org/copyright | ODbL 1.0; this file is offered under the same licence |
| `plants.json`, gaps | Global Power Plant Database v1.3.0, World Resources Institute and others, 2021. https://github.com/wri/global-power-plant-database | CC BY 4.0 |
| `tech.json`, `fabs` | World Semiconductor Fab Map, Xsciens, 19 December 2026. https://www.xsciens.com/en/semi-fab-map-en/ | CC BY 4.0 |
| `tech.json`, `dc`, `more`, `spots` | © OpenStreetMap contributors: data centres and technology factories, fetched 24 and 25 December 2026 | ODbL 1.0; these parts are offered under the same licence |

`tools/build_sites.mjs` makes these two files. A plant of the 2021 list is matched to one on OpenStreetMap by fuel, distance and name, and fills in a missing capacity, year or English name; those without a match are kept and marked as unconfirmed, except in Taiwan. Nuclear plants of Taiwan and Germany are marked as closed. Chip plants are placed at their city, with positions from GeoNames (CC BY 4.0) or set by hand; exact sites come from OpenStreetMap.

Changes made: positions rounded to about 2 m, outlines simplified to about 9 m, onshore points within 150 m of an offshore turbine removed.
The country of an offshore turbine is estimated from the nearest coast with land installations.

## MIT licence (Global Renewables Watch)
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE
