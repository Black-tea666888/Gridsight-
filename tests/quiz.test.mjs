import test from 'node:test'; import assert from 'node:assert/strict';
import { questions, seedOf, streak, today } from '../js/energy/quiz.js';
const codes = Array.from({ length: 40 }, (_, i) => String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + (i >> 2)));
const boards = ['a', 'b', 'c', 'd', 'e'].map((k, n) => [k, new Map(codes.map((c, i) => [c, 1000 / (1 + ((i * 7 + n * 5) % 40))]))]);
test('a day has the same five questions for everybody', () => { assert.deepEqual(questions(seedOf('2026-12-26'), boards), questions(seedOf('2026-12-26'), boards)); assert.notDeepEqual(questions(seedOf('2026-12-26'), boards), questions(seedOf('2026-12-27'), boards)); });
test('every question can be answered, for a year of days', () => {
  for (let i = 0; i < 366; i++) { const q = questions(seedOf(today(new Date(2027, 0, 1 + i))), boards); assert.equal(q.length, 5); assert.equal(new Set(q.map((x) => x.kind)).size, 5); assert.equal(new Set(q.flatMap((x) => [x.a, x.b])).size, 10);
    for (const x of q) { const r = Math.max(x.va, x.vb) / Math.min(x.va, x.vb); assert.ok(r >= 1.6 && r <= 9); } }
});
test('the larger one is not always on the same side', () => { const n = Array.from({ length: 200 }, (_, i) => questions(i, boards)).flat().filter((x) => x.va > x.vb).length; assert.ok(n > 400 && n < 600, String(n)); });
test('days in a row survive the turn of a month, and a gap starts again', () => { assert.equal(streak('2026-12-31', 4, '2027-01-01'), 5); assert.equal(streak('2027-02-28', 1, '2027-03-01'), 2); assert.equal(streak('2026-12-29', 4, '2027-01-01'), 1); assert.equal(streak('2027-01-01', 4, '2027-01-01'), 4); assert.equal(streak(undefined, 0, '2027-01-01'), 1); });
