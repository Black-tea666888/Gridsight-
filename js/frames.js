// Satellite frames of construction timelines, kept in IndexedDB (too large for localStorage).
// Everything fails soft: without IndexedDB the timeline still works, just without pictures.
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('gridsight-frames', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('frames');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function run(mode, fn) {
  try {
    const db = await open();
    return await new Promise((res, rej) => {
      const tx = db.transaction('frames', mode), q = fn(tx.objectStore('frames'));
      tx.oncomplete = () => { db.close(); res(q?.result); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
    });
  } catch { return undefined; }
}
export const putFrames = (id, frames) => run('readwrite', (s) => s.put(frames, id));
export const getFrames = (id) => run('readonly', (s) => s.get(id));
/** Remove frames of sites that no longer exist. */
export async function pruneFrames(ids) {
  const keep = new Set(ids), keys = (await run('readonly', (s) => s.getAllKeys())) || [];
  for (const k of keys) if (!keep.has(k)) await run('readwrite', (s) => s.delete(k));
}
