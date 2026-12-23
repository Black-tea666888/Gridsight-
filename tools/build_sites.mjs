// Builds data/plants.json and data/tech.json.
// node tools/build_sites.mjs <wri.csv> <fab csv en> <fab csv ja> <equipment csv en> <data_centers.json> <all-the-cities folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { FUELS, TW, CITY, MAKER } from './names_sites.mjs';
const [wri, fabEn, fabJa, eqEn, dcs, citiesDir] = process.argv.slice(2), here = new URL('../data/', import.meta.url);
const csv = (f) => { const s = readFileSync(f, 'utf8').replace(/^\uFEFF/, ''), rows = [[]]; let v = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { v += c; i++; } else q = false; } else v += c; } else if (c === '"') q = true; else if (c === ',') { rows.at(-1).push(v); v = ''; } else if (c === '\n') { rows.at(-1).push(v.replace(/\r$/, '')); v = ''; rows.push([]); } else v += c; } if (v || rows.at(-1).length) rows.at(-1).push(v); const h = rows.shift(); return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const iso = Object.fromEntries(JSON.parse(readFileSync(new URL('./iso3.json', import.meta.url))));
const cities = createRequire(import.meta.url)(citiesDir);

// ---- power plants ----
const plants = [], fuelOf = (f) => FUELS.findIndex((x) => x.includes(f));
for (const r of csv(wri)) {
  const f = fuelOf(r.primary_fuel); if (f < 0) continue; // solar and wind come from the satellite lists
  const mw = Number(r.capacity_mw), lat = Number(r.latitude), lon = Number(r.longitude), year = Math.round(Number(r.commissioning_year)) || 0, cc = iso[r.country] || '';
  if (!(mw >= 1) || !(Math.abs(lat) < 85) || !(Math.abs(lon) <= 180)) continue;
  let name = r.name.trim(), zh = '', fuel = f, cap = mw, shut = 0;
  if (r.country === 'TWN') { const t = TW[name]; if (t === null) continue; if (t) { zh = t[0]; if (t[1]) [fuel, cap] = t[1]; } }
  if (name === 'Baihetan Dam') { plants.push([27.2236, 102.9036, cap, fuel, cc, 0, name, '白鶴灘水壩', 0]); continue; } // listed at the position of Xiluodu
  if (r.primary_fuel === 'Nuclear' && ['TWN', 'DEU'].includes(r.country)) shut = 1; // the last ones stopped in 2025 and 2023
  plants.push([Number(lat.toFixed(4)), Number(lon.toFixed(4)), Math.round(cap * 10) / 10, fuel, cc, year > 1880 && year < 2023 ? year : 0, name, zh, shut]);
}
plants.sort((a, b) => b[2] - a[2]);
writeFileSync(new URL('plants.json', here), JSON.stringify(plants));

// ---- chip plants, by city ----
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’-]/g, ''), miss = new Set();
function locate(city, cc) {
  const fixed = CITY[`${city}|${cc}`]; if (fixed?.at) return { lat: fixed.at[0], lon: fixed.at[1], zh: fixed.zh, name: fixed.name || city };
  const base = plain((fixed?.as || city).split(/[,(]/)[0].trim()), hit = cities.filter((c) => c.country === cc && (plain(c.name) === base)).filter((c) => !fixed?.adm || c.adminCode === fixed.adm).sort((a, b) => b.population - a.population)[0];
  if (!hit) { miss.add(`${city}|${cc}`); return null; }
  return { lat: hit.loc.coordinates[1], lon: hit.loc.coordinates[0], zh: fixed?.zh || '', name: city.split(/[,(]/)[0].trim() };
}
const byCity = new Map(), ja = csv(fabJa), TYPES = ['Logic / foundry', 'Memory', 'Analog / power / sensors', 'Back-end', 'Equipment', 'Materials'], STATUS = ['Operating', 'Under construction', 'Planned'];
const put = (r, maker, i) => {
  const p = locate(r.city, r.country_code); if (!p) return; const key = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
  if (!byCity.has(key)) byCity.set(key, { lat: Number(p.lat.toFixed(3)), lon: Number(p.lon.toFixed(3)), name: p.name, zh: p.zh, cc: r.country_code, list: [] });
  const ty = TYPES.indexOf(r.type), st = Math.max(0, STATUS.indexOf(r.status)), jn = i >= 0 ? Object.values(ja[i])[1] : '';
  byCity.get(key).list.push([maker, MAKER[maker] || '', r.site, jn === r.site ? '' : jn, ty, st, Number.parseInt(r.start_year, 10) || 0, r.process_node_nm || '', Number(r.wafer_mm) || 0]);
};
const en = csv(fabEn); const col = (r, k) => Object.values(r)[k]; if (en.length !== ja.length || en.some((r, i) => [6, 7, 9].some((k) => col(r, k) !== col(ja[i], k)))) throw new Error('the two language files do not line up');
en.forEach((r, i) => put(r, r.maker, i)); csv(eqEn).forEach((r) => put(r, r.company, -1));
if (miss.size) throw new Error(`no position for ${[...miss].join('; ')}`);

// ---- data centres ----
const grid = new Map(); for (const c of cities) { const k = `${Math.floor(c.loc.coordinates[1])},${Math.floor(c.loc.coordinates[0])}`; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c); }
const near = (lat, lon) => { let best = 1e9, hit = null; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const c of grid.get(`${Math.floor(lat) + a},${Math.floor(lon) + b}`) || []) { const d = (c.loc.coordinates[1] - lat) ** 2 + ((c.loc.coordinates[0] - lon) * Math.cos(lat / 57.3)) ** 2; if (d < best) { best = d; hit = c; } } return hit; };
const raw = JSON.parse(readFileSync(dcs)), rows = Array.isArray(raw) ? raw : Object.values(raw).find(Array.isArray), seen = new Set();
const dc = rows.filter((r) => { const k = `${r.latitude.toFixed(3)},${r.longitude.toFixed(3)}`; if (seen.has(k)) return false; seen.add(k); return true; }).map((r) => { const c = near(r.latitude, r.longitude), generic = /^(data ?cent(er|re)|rechenzentrum|server ?room|unnamed.*|unknown.*)$/i.test(r.name || ''); return [Number(r.latitude.toFixed(5)), Number(r.longitude.toFixed(5)), generic ? '' : (r.name || '').slice(0, 80), (r.operator || '').slice(0, 60), c?.country || '']; });
writeFileSync(new URL('tech.json', here), JSON.stringify({ fabs: [...byCity.values()].sort((a, b) => b.list.length - a.list.length), dc }));
const n = {}; for (const p of plants) n[p[3]] = (n[p[3]] || 0) + 1;
console.log(plants.length, n, plants.filter((p) => !p[4]).length, 'no country;', byCity.size, 'cities', [...byCity.values()].reduce((s, c) => s + c.list.length, 0), 'chip plants;', dc.length, 'data centres'); console.log([...byCity.values()].filter((c) => !c.zh).map((c) => `${c.name}|${c.cc}`).join('; '));
