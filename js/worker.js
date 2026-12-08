// Runs the pixel comparison off the main thread so the page stays responsive on large areas.
import { analyzePair, analyzeRadarPair } from './core/analysis.js';

self.onmessage = (e) => {
  const { id, kind, args } = e.data;
  try {
    const out = (kind === 'radar' ? analyzeRadarPair : analyzePair)(...args);
    self.postMessage({ id, out }, [out.classes.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
