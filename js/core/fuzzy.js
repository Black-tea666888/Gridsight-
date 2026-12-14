// Small fuzzy matcher for the command palette: characters in order, rewarding word starts and runs.

/** Returns { score, hits } or null when q does not match text. Higher score is better. */
export function fuzzy(q, text) {
  const query = q.trim().toLowerCase();
  if (!query) return { score: 0, hits: [] };
  const s = text.toLowerCase();
  const direct = s.indexOf(query);
  if (direct >= 0) {
    return { score: 1000 - direct + (direct === 0 || /\W/.test(s[direct - 1]) ? 200 : 0), hits: Array.from(query, (_, i) => direct + i) };
  }
  const hits = [];
  let i = 0, score = 0, prev = -2;
  for (const ch of query) {
    if (ch === ' ') continue;
    i = s.indexOf(ch, i);
    if (i < 0) return null;
    score += i === prev + 1 ? 15 : (i === 0 || /\W/.test(s[i - 1]) ? 10 : 1);
    hits.push(i);
    prev = i++;
  }
  return { score: score - s.length * 0.1, hits };
}

/** Wrap matched characters in <mark>, escaping everything. */
export function highlight(text, hits, esc) {
  const set = new Set(hits);
  return Array.from(text, (c, i) => (set.has(i) ? `<mark>${esc(c)}</mark>` : esc(c))).join('');
}
