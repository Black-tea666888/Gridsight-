// Builds data/plants.json and data/tech.json.
// node tools/build_sites.mjs <wri.csv> <fab csv en> <fab csv ja> <equipment csv en> <folder of OpenStreetMap extracts> <all-the-cities folder>
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { FUELS, NUKE, OWN, CITY, MAKER, TW_NOT, TW_TECH, EA_NOT, EA_TECH } from './names_sites.mjs';
const [wri, fabEn, fabJa, eqEn, osmDir, citiesDir] = process.argv.slice(2), here = new URL('../data/', import.meta.url);
const csv = (f) => { const s = readFileSync(f, 'utf8').replace(/^\uFEFF/, ''), rows = [[]]; let v = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { v += c; i++; } else q = false; } else v += c; } else if (c === '"') q = true; else if (c === ',') { rows.at(-1).push(v); v = ''; } else if (c === '\n') { rows.at(-1).push(v.replace(/\r$/, '')); v = ''; rows.push([]); } else v += c; } if (v || rows.at(-1).length) rows.at(-1).push(v); const h = rows.shift(); return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
const iso = Object.fromEntries(JSON.parse(readFileSync(new URL('./iso3.json', import.meta.url))));
const cities = createRequire(import.meta.url)(citiesDir);

// Chinese names as readers in Taiwan write them. The optional last argument is the folder of opencc-js.
const traditional = process.argv[8] ? (await import(pathToFileURL(`${process.argv[8]}/dist/esm/full.js`))).Converter({ from: 'cn', to: 'tw' }) : (s) => s, fixed = (s) => traditional(s).replace(/髮電/g, '發電').replace(/西鹹/g, '西咸');
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’-]/g, '');
const osm = (f) => JSON.parse(gunzipSync(readFileSync(`${osmDir}/${f}.json.gz`))).filter((r) => Math.abs(r[1]) < 85);
/** A square index: near(lat, lon, km, test) gives the closest row that passes. */
function index(rows, at) {
  const g = new Map(), key = (a, b) => `${a},${b}`; for (const r of rows) { const [la, lo] = at(r), k = key(Math.floor(la * 5), Math.floor(lo * 5)); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return (lat, lon, km, test = () => true) => { let best = km, hit = null; const dy = Math.ceil(km / 22), dx = Math.ceil(km / (22 * Math.cos(lat / 57.3))); for (let a = -dy; a <= dy; a++) for (let b = -dx; b <= dx; b++) for (const r of g.get(key(Math.floor(lat * 5) + a, Math.floor(lon * 5) + b)) || []) { const [la, lo] = at(r), d = Math.hypot(la - lat, (lo - lon) * Math.cos(lat / 57.3)) * 111.2; if (d < best && test(r)) { best = d; hit = r; } } return hit; };
}
const cityNear = index(cities, (c) => [c.loc.coordinates[1], c.loc.coordinates[0]]), countryAt = (lat, lon) => (cityNear(lat, lon, 40) || cityNear(lat, lon, 300))?.country || '';

// ---- power plants ----
// OpenStreetMap first; the older list of the World Resources Institute fills in capacity, year and plants not found there.
const FROM = { nuclear: 0, hydro: 1, tidal: 1, wave: 1, coal: 2, 'petroleum coke': 2, lignite: 2, gas: 3, 'coal gas': 3, oil: 4, diesel: 4, gasoline: 4, geothermal: 5, biomass: 6, biogas: 6, biofuel: 6, waste: 6, wood: 6, firewood: 6, landfill_gas: 6, waste_heat: 6 };
const megawatts = (t) => { const m = /^([\d.,\s]+)(k|m|g)?w?/i.exec(t || ''); if (!m || !m[2]) return 0; const v = Number(m[1].replace(/\s/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.')), mw = v * { k: 0.001, m: 1, g: 1000 }[m[2].toLowerCase()]; return mw > 0 && mw < 23000 ? mw : 0; };
const plants = [], SKIP = /^(變電所|台電大潭發電廠|微水力測試平台|正達國際光電股份有限公司)$/, fuelOf = (f) => FUELS.findIndex((x) => x.includes(f)), round = (v) => Math.round(v * 10) / 10;
// lat, lon, MW (0 = unknown), fuel, country, year (0 = unknown), local name, English name, Chinese name, state: 0 fine, 1 closed, 2 only in the list of 2021
for (const [, lat, lon, t] of osm('plants')) {
  const src = t['plant:source'].split(';').map((x) => x.trim()); if (/^(solar|wind)$/.test(src[0]) || SKIP.test(t.name || '') || t.disused || t.abandoned) continue;
  const fuel = FROM[src[0]] ?? 7, name = (t.name || '').slice(0, 90), y = Number(/\b(1[89]\d\d|20[0-2]\d)\b/.exec(t.start_date || '')?.[1]) || 0;
  plants.push([Number(lat.toFixed(4)), Number(lon.toFixed(4)), round(megawatts(t['plant:output:electricity'])), fuel, '', y, name, t['name:en'] === name ? '' : t['name:en'] || '', t['name:zh-Hant'] || t['name:zh'] || '', 0]);
}
{ // the same plant drawn twice
  const seen = index(plants, (r) => r), drop = new Set(); for (const r of plants) if (!drop.has(r) && r[6]) { let o; while ((o = seen(r[0], r[1], 1.5, (x) => x !== r && !drop.has(x) && x[6] === r[6] && x[3] === r[3]))) { r[2] = Math.max(r[2], o[2]); r[5] ||= o[5]; drop.add(o); } }
  for (const r of plants) if (!r[6] && seen(r[0], r[1], 1.5, (x) => x !== r && x[6] && x[3] === r[3])) drop.add(r); // an unnamed part of a named plant
  for (let i = plants.length - 1; i >= 0; i--) if (drop.has(plants[i])) plants.splice(i, 1);
}
const drawn = plants.length, find = index(plants, (r) => r), taken = new Set(), burns = (f) => [2, 3, 4, 6].includes(f); let matched = 0;
for (const r of csv(wri).sort((a, b) => b.capacity_mw - a.capacity_mw)) {
  const fuel = fuelOf(r.primary_fuel), mw = Number(r.capacity_mw), lat = Number(r.latitude), lon = Number(r.longitude); if (fuel < 0 || !(mw >= 1) || !(Math.abs(lat) < 85) || !(Math.abs(lon) <= 180)) continue;
  const name = r.name.trim(), y = Math.round(Number(r.commissioning_year)) || 0, year = y > 1880 && y < 2023 ? y : 0, cc = iso[r.country] || '', w = plain(name).split(/[^a-z0-9]+/).filter((x) => x.length > 3 && !/^(power|plant|station|hydro|central|thermal|energy|project|dam)$/.test(x)), alike = (x) => w.length && w.some((v) => plain(`${x[6]} ${x[7]}`).includes(v));
  const hit = find(lat, lon, 25, (x) => x[3] === fuel && alike(x)) || find(lat, lon, 3, (x) => x[3] === fuel) || find(lat, lon, 1.5, (x) => burns(x[3]) && burns(fuel)) || (mw >= 100 ? find(lat, lon, 8, (x) => x[3] === fuel && (x[2] >= mw / 3)) : null);
  if (hit) { matched++; hit[4] ||= cc; if (!taken.has(hit)) { taken.add(hit); hit[2] ||= round(mw); hit[5] ||= year; if (!hit[7] && !/[a-z]{3}/i.test(hit[6]) && plain(name) !== plain(hit[6])) hit[7] = name; } continue; }
  if (r.country === 'TWN') continue; // Taiwan is fully mapped; what is left over is out of date or misplaced
  if (name === 'Baihetan Dam') continue;
  plants.push([Number(lat.toFixed(4)), Number(lon.toFixed(4)), round(mw), fuel, cc, year, name.slice(0, 90), '', '', r.primary_fuel === 'Nuclear' && r.country === 'DEU' ? 1 : 2]);
}
for (const p of plants) { p[4] ||= countryAt(p[0], p[1]); if (p[3] === 0 && ['TW', 'DE'].includes(p[4])) p[9] = 1; if (p[4] === 'TW' && NUKE[p[6]]) p[8] = NUKE[p[6]]; if (p[4] === 'CN' && /[\u4e00-\u9fff]/.test(p[8] || p[6])) { const z = fixed(p[8] || p[6]); if (z !== p[6]) p[8] = z; } }
plants.sort((a, b) => b[2] - a[2]);
writeFileSync(new URL('plants.json', here), JSON.stringify(plants));
console.log(drawn, 'from OpenStreetMap,', matched, 'of the older list matched,', plants.filter((p) => p[9] === 2).length, 'only in it,', plants.filter((p) => !p[2]).length, 'without capacity');

// ---- chip plants, by city ----
const miss = new Set();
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

// ---- data centres and other factories ----
const box = (rows, d) => { const seen = new Set(); return rows.filter((r) => { const k = `${r[1].toFixed(d)},${r[2].toFixed(d)}`; if (seen.has(k)) return false; seen.add(k); return true; }); };
const dc = box(osm('dc'), 3).map(([, lat, lon, t]) => { const name = t['name:zh-Hant'] && /[\u4e00-\u9fff]/.test(t.name || '') ? t.name : t.name || ''; return [Number(lat.toFixed(5)), Number(lon.toFixed(5)), /^(data ?cent(er|re)|rechenzentrum|server ?room|unnamed.*|unknown.*)$/i.test(name) ? '' : name.slice(0, 80), (t.operator || '').slice(0, 60), countryAt(lat, lon)]; });
const NOT = /變電所|물류|北京东方|subesta|pita|tortilla|nutrition|石油|再生水|umspann|substation|parking|停車|potato|wood|vegetable|throwable|writing_surf|宿舍|dormitor|solar ?park|spielplatz/i, spots = [], more = [];
const twType = (name) => TW_TECH.find(([re]) => re.test(name))?.[1], taiwan = osm('taiwan').filter(([, , , t]) => !TW_NOT.test(t.name) && twType(t.name) !== undefined);
const eaType = (name) => EA_TECH.find(([re]) => re.test(name))?.[1], east = osm('eastasia').filter(([, , , t]) => !EA_NOT.test(t.name) && eaType(t.name) !== undefined);
for (const [id, lat, lon, t] of box([...osm('works'), ...osm('named'), ...taiwan, ...east].filter((r, i, a) => a.findIndex((x) => x[0] === r[0]) === i), 3)) {
  const names = [t.name, t['name:en'], t.operator, t['operator:en'], t.brand].filter(Boolean).join(' '), what = `${t.product || ''} ${t.industrial || ''}`; if (NOT.test(names + what) || (countryAt(lat, lon) === 'TW' && TW_NOT.test(t.name || '')) || t.disused || t.abandoned || !names.trim() || /^\W*chips\W*$/i.test(t.product || '')) continue;
  const name = t.name || t['name:en'] || t.operator || t.brand || t['operator:en'];
  const who = OWN.find(([re]) => re.test(names))?.[1], at = [Number(lat.toFixed(5)), Number(lon.toFixed(5))], cc = countryAt(lat, lon);
  const c = who && [...byCity.values()].filter((x) => x.cc === cc && x.list.some((f) => f[0] === who)).map((x) => [Math.hypot(x.lat - lat, (x.lon - lon) * Math.cos(lat / 57.3)) * 111, x]).filter(([d]) => d < 45).sort((a, b) => a[0] - b[0])[0]?.[1];
  if (c) { (c.spots ||= []).push([...at, (/^P\d+$/.test(t.name || '') ? `${who} ${t.name}` : cc === 'CN' ? fixed(name) : name).slice(0, 70)]); spots.push(id); continue; }
  const type = cc === 'TW' && twType(name) !== undefined ? twType(name) : ['CN', 'KR'].includes(cc) && eaType(name) !== undefined ? eaType(name) : /batter|catl|宁德|gigafactory/i.test(what + names) ? 1 : /display|lcd|panel_|友達|群創|(?<!北)京东方|\bboe\b|디스플레이/i.test(what + names) ? 2 : /solar/i.test(what) ? 3 : /semicon|integrated|chips|microelec|microchip|wafer|華邦|旺宏|世界先進|南亞科|矽品|半導體|半导体|ローム/i.test(what + names) || (who && who !== 'Samsung') ? 0 : 4;
  const shown = cc === 'CN' && /[\u4e00-\u9fff]/.test(name) ? fixed(name) : name; more.push([...at, shown.slice(0, 80), t['name:en'] && t['name:en'] !== t.name ? t['name:en'].slice(0, 80) : shown !== name ? name.slice(0, 80) : '', type, cc]);
}
{ const at = index(more, (r) => r); for (let i = more.length - 1; i >= 0; i--) if (at(more[i][0], more[i][1], 3, (x) => x !== more[i] && x[2] === more[i][2] && more.indexOf(x) < i)) more.splice(i, 1); }
for (const c of byCity.values()) if (c.spots) { const seen = new Set(); c.spots = c.spots.filter((x) => !seen.has(x[2]) && seen.add(x[2])).sort((a, b) => a[2].localeCompare(b[2], 'zh-Hant', { numeric: true })); }
writeFileSync(new URL('tech.json', here), JSON.stringify({ fabs: [...byCity.values()].sort((a, b) => b.list.length - a.list.length), dc, more }));
console.log(spots.length, 'exact sites of the makers;', more.length, 'other factories', [0, 1, 2, 3, 4, 5].map((x) => more.filter((m) => m[4] === x).length));

const n = {}; for (const p of plants) n[p[3]] = (n[p[3]] || 0) + 1;
console.log(plants.length, n, plants.filter((p) => !p[4]).length, 'no country;', byCity.size, 'cities', [...byCity.values()].reduce((s, c) => s + c.list.length, 0), 'chip plants;', dc.length, 'data centres'); console.log([...byCity.values()].filter((c) => !c.zh).map((c) => `${c.name}|${c.cc}`).join('; '));
