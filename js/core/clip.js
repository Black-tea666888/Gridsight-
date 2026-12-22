// A short video drawn on a canvas and recorded in the browser. Nothing is uploaded.

/** The first format this browser can record; mp4 first, because chat apps and iPhones open it. '' when none. */
export function clipType(rec = globalThis.MediaRecorder) {
  if (!rec?.isTypeSupported || !globalThis.HTMLCanvasElement?.prototype?.captureStream) return '';
  return ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((m) => rec.isTypeSupported(m)) || '';
}

/** Where in the story second `s` falls: step k (0-based), how far the next picture has faded in, and overall progress. */
export function clipMoment(s, steps, hold = 0.75, end = 2) {
  const total = steps * hold + end, k = Math.min(steps - 1, Math.floor(s / hold)), into = s - k * hold;
  return { k, fade: k === 0 ? 1 : Math.min(1, into / 0.25), past: Math.min(1, Math.max(0, (into - 0.3) / (hold - 0.3))), total, at: Math.min(1, s / (steps * hold)), done: s >= total };
}

/** Records `draw(second)` until it returns true. onProgress gets seconds. Resolves to a Blob. */
export function recordClip(canvas, draw, { type, signal, fps = 30, onProgress = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(fps), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 }), parts = [];
    let failed = null, t0 = 0, last = 0, played = 0;
    const stop = (e) => { failed = failed || e || null; if (rec.state !== 'inactive') rec.stop(); };
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.onerror = (e) => stop(e.error || new Error('recording failed'));
    rec.onstop = () => { stream.getTracks().forEach((x) => x.stop()); if (failed) reject(failed); else resolve(new Blob(parts, { type: type.split(';')[0] })); };
    signal?.addEventListener('abort', () => stop(new DOMException('Cancelled', 'AbortError')));
    draw(0); rec.start(500);
    const step = (now) => {
      if (rec.state === 'inactive') return;
      if (!t0) { t0 = last = now; }
      played += Math.min(100, now - last) / 1000; last = now; // a hidden tab pauses the story instead of skipping it
      const over = draw(played); onProgress(played);
      if (over) stop(); else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
