// Generates synthetic Sentinel-2-like GeoTIFFs for the end-to-end test.
// Before: vegetation everywhere. After: a 1 km block in the centre becomes bright panel surface,
// and the north-west corner is cloud in the SCL layer. Rasters are written by write_tif.py.
import proj4 from 'proj4';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { utmProjString } from '../js/core/geo.js';

const CENTER = { lat: 23.13, lon: 120.09 };
const EPSG = 32651, HALF = 3000;
const here = new URL('.', import.meta.url).pathname;
const out = `${here}fixtures`;
mkdirSync(out, { recursive: true });
const [cx, cy] = proj4('EPSG:4326', utmProjString(EPSG), [CENTER.lon, CENTER.lat]);
execFileSync('python3', [`${here}write_tif.py`, out, String(Math.round(cx - HALF)), String(Math.round(cy + HALF)), String(HALF), String(EPSG)], { stdio: 'inherit' });
console.log('fixtures written to', out);
