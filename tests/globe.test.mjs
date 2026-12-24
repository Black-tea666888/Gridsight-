import test from 'node:test';
import assert from 'node:assert/strict';
import { vec, project, unproject, sunAt, gather, radiusAt, zoomAt } from '../js/energy/globe.js';

test('a place drawn on the globe is found again under the finger', () => {
  for (const [lat0, lon0] of [[0, 0], [24, 121], [-40, -170], [70, 10]]) for (const [a, b] of [[0, 0], [12, 20], [-15, -30]]) {
    const lat = lat0 + a, lon = lon0 + b, p = project(vec(lat, lon), lat0, lon0); assert.ok(p.front);
    const q = unproject(p.x, p.y, lat0, lon0); assert.ok(Math.abs(q.lat - lat) < 1e-6 && Math.abs((((q.lon - lon) % 360) + 540) % 360 - 180) < 1e-6, `${lat},${lon} came back as ${q.lat},${q.lon}`);
  }
  assert.equal(unproject(0.9, 0, 0, 0), null); assert.equal(project(vec(0, 180), 0, 0).front, false);
  assert.ok(project(vec(10, 0), 0, 0).y < 0 && project(vec(0, 10), 0, 0).x > 0, 'north is up and east is right');
});
test('the sun stands where it should', () => {
  const near = (a, b, d) => Math.abs((((a - b) % 360) + 540) % 360 - 180) < d;
  const june = sunAt(Date.UTC(2026, 5, 21, 12)), dec = sunAt(Date.UTC(2026, 11, 22, 0)), march = sunAt(Date.UTC(2026, 2, 20, 14, 46));
  assert.ok(near(june.lat, 23.43, 0.1) && near(june.lon, 0.5, 1.5), JSON.stringify(june)); assert.ok(near(dec.lat, -23.43, 0.1) && near(dec.lon, 180, 1.5), JSON.stringify(dec)); assert.ok(near(march.lat, 0, 0.1), JSON.stringify(march));
});
test('gathering keeps every facility and the two views share one scale', () => {
  const n = 60000, x = Float32Array.from({ length: n }, (_, i) => (i % 300) * 9000), y = Float32Array.from({ length: n }, (_, i) => (i % 200) * 9000 + 4e6), q = Uint8Array.from({ length: n }, (_, i) => i % 27), g = gather({ n, x, y, q }, [1, 0, 0]);
  let w = 0; for (let i = 0; i < g.n; i++) { w += g.a[i * 6 + 3]; assert.ok(Math.abs(Math.hypot(g.a[i * 6], g.a[i * 6 + 1], g.a[i * 6 + 2]) - 1) < 1e-5); } assert.equal(w, n); assert.ok(g.n < n);
  assert.ok(Math.abs(zoomAt(radiusAt(4.5, 24), 24) - 4.5) < 1e-9);
});
