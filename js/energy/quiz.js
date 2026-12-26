/** Five questions a day, the same for everybody: which of two countries has more? */
const mix = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const seedOf = (text) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
/** The reader's own calendar day, as 2026-12-26. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Below this a count says more about gaps in the lists than about the country. */
const LEAST = { solar: 500, onshore: 100, offshore: 20, plant: 5, fab: 4 };
/** boards: [[kind, Map(country -> amount)], …]. One question per kind, never the same country twice, never too close to call and never absurdly easy. */
export function questions(seed, boards, most = 30) {
  const rnd = mix(seed), used = new Set(), out = [];
  const order = boards.map((b) => [rnd(), b]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  for (const [kind, board] of order) {
    const top = [...board].filter(([c, v]) => c.length === 2 && v >= (LEAST[kind] || 0) && v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, most), pairs = [];
    for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) { const r = top[i][1] / top[j][1]; if (r >= 1.6 && r <= 9 && !used.has(top[i][0]) && !used.has(top[j][0])) pairs.push([top[i], top[j]]); }
    if (!pairs.length) continue;
    const [a, b] = pairs[Math.floor(rnd() * pairs.length)], flip = rnd() < 0.5; used.add(a[0]); used.add(b[0]);
    out.push({ kind, a: flip ? b[0] : a[0], b: flip ? a[0] : b[0], va: flip ? b[1] : a[1], vb: flip ? a[1] : b[1] });
  }
  return out;
}

/** Days in a row, after a day has been finished. */
export function streak(last, run, day) { if (last === day) return run; const [y, m, d] = day.split('-').map(Number); return last === today(new Date(y, m - 1, d - 1)) ? run + 1 : 1; }
