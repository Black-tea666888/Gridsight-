// Draws hundreds of thousands of glowing points over a Leaflet map with WebGL.
const VS = `precision highp float;
attribute vec2 p; attribute float q, s; uniform vec2 ci, cf, view; uniform float k, t, base, grow, shift, flash, unit;
varying float hot;
void main() {
  vec2 d = (p + vec2(shift, 0.) - ci - cf) * k;
  gl_Position = vec4(d.x * 2. / view.x, -d.y * 2. / view.y, 0., 1.);
  hot = flash * step(.5, q) * clamp(1. - (t - q) / 2.5, 0., 1.); // what stood before 2018 does not flash
  float real = unit > 0. ? sqrt(exp2((s - 1.) / 12.) * 10000. / 3.1416) * 2. * unit : 0.;
  gl_PointSize = clamp(max(base * (1. + grow * s / 160.), real), 1., 64.) * (1. + hot * 1.6);
  if (q > t) gl_Position = vec4(9., 9., 9., 1.);
}`;
const FS = `precision mediump float; uniform vec3 col; uniform float a, core; varying float hot;
void main() {
  float r = length(gl_PointCoord - .5) * 2.;
  float g = mix(smoothstep(1., 0., r), 1. - smoothstep(.72, 1., r), core) * a;
  if (g < .01) discard;
  vec3 c = mix(col, vec3(1.), hot * .75 + (1. - core) * .12 * smoothstep(.5, 0., r));
  gl_FragColor = vec4(c * g, g);
}`;
const LV = `precision highp float; attribute vec2 p; attribute float q; uniform vec2 ci, cf, view; uniform float k, t, shift;
void main() { vec2 d = (p + vec2(shift, 0.) - ci - cf) * k; gl_Position = q > t ? vec4(9., 9., 9., 1.) : vec4(d.x * 2. / view.x, -d.y * 2. / view.y, 0., 1.); }`;
const LF = `precision mediump float; uniform vec3 col; uniform float a; void main() { gl_FragColor = vec4(col * a, a); }`;

const STRIPES = 4096, WORLD = 2 ** 24;
/** Orders points by north-south stripe, so a close view draws only the stripes it shows and not the whole world. */
export function stripes(x, n) {
  const starts = new Uint32Array(STRIPES + 1), order = new Uint32Array(n), at = (i) => Math.min(STRIPES - 1, Math.max(0, Math.floor(x[i] / WORLD * STRIPES)));
  for (let i = 0; i < n; i++) starts[at(i) + 1]++;
  for (let i = 0; i < STRIPES; i++) starts[i + 1] += starts[i];
  const next = starts.slice(); for (let i = 0; i < n; i++) order[next[at(i)]++] = i;
  return { order, starts };
}
/** The run of points between two x positions, with a stripe to spare on each side. */
export function span(starts, from, to) {
  const s = (v) => Math.min(STRIPES, Math.max(0, Math.floor(v / WORLD * STRIPES)));
  return [starts[Math.max(0, s(from) - 1)], starts[Math.min(STRIPES, s(to) + 2)]];
}

export class Glow {
  constructor(map, canvas) {
    this.map = map; this.canvas = canvas; this.layers = []; this.lines = new Map(); this.t = 99; this.flash = 0; this.lineColor = [1, .8, .3]; this.showLines = true;
    const gl = this.gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) throw new Error('webgl');
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { this.setup(); for (const l of this.layers) this.upload(l); this.lines.forEach((l) => this.uploadLine(l)); this.draw(); });
    this.setup();
    const go = () => this.soon();
    map.on('move zoom viewreset', go); map.on('resize', () => { this.fit(); go(); });
    map.on('zoomanim', (e) => this.follow(e.center, e.zoom));
    this.fit();
  }

  setup() {
    const gl = this.gl;
    const make = (v, f, names) => {
      const pr = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(pr, s); }
      gl.bindAttribLocation(pr, 0, 'p'); gl.bindAttribLocation(pr, 1, 'q'); gl.bindAttribLocation(pr, 2, 's'); gl.linkProgram(pr);
      return { pr, u: Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(pr, n)])) };
    };
    this.dot = make(VS, FS, ['ci', 'cf', 'view', 'k', 't', 'base', 'grow', 'shift', 'flash', 'unit', 'col', 'a', 'core']);
    this.line = make(LV, LF, ['ci', 'cf', 'view', 'k', 't', 'shift', 'col', 'a']);
    gl.enable(gl.BLEND);
  }

  fit() {
    const { x, y } = this.map.getSize(), d = Math.min(this.moving && this.slow ? 1 : this.slow ? 2 : 3, window.devicePixelRatio || 1);
    this.w = x; this.h = y; this.dpr = d; this.canvas.width = Math.round(x * d); this.canvas.height = Math.round(y * d);
  }

  /** set: { x, y, q?, s?, n }; look(zoom) → { base, alpha, grow, real, on } */
  add(set, color, look) { const l = { set, color, look, visible: true }; this.layers.push(l); this.upload(l); this.soon(); return l; }

  upload(l) {
    const gl = this.gl, { set } = l, { order, starts } = stripes(set.x, set.n), xy = new Float32Array(set.n * 2), by = (a) => { if (!a) return null; const o = new Uint8Array(set.n); for (let i = 0; i < set.n; i++) o[i] = a[order[i]]; return o; };
    for (let i = 0; i < set.n; i++) { xy[i * 2] = set.x[order[i]]; xy[i * 2 + 1] = set.y[order[i]]; }
    l.starts = starts; l.buf = [xy, by(set.q), by(set.s)].map((a) => { if (!a) return null; const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW); return b; });
  }

  remove(l) { const i = this.layers.indexOf(l); if (i >= 0) this.layers.splice(i, 1); l.buf?.forEach((b) => b && this.gl.deleteBuffer(b)); }

  uploadLine(l) { const gl = this.gl; l.buf = [l.p, l.q].map((a) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW); return b; }); }

  /** While the picture moves, a phone that cannot keep up draws fewer pixels; it sharpens again on stopping. */
  move(on) {
    if (this.moving === on) return; this.moving = on; this.beat = 0; this.pace = 16;
    if (this.slow) { this.fit(); this.draw(); }
  }

  keepPace() {
    if (!this.moving || this.slow) return;
    const now = performance.now(), gap = now - (this.beat || now); this.beat = now;
    if (gap > 0 && gap < 250) this.pace += (gap - this.pace) * 0.15;
    if (this.pace > 30) { this.slow = true; this.fit(); }
  }

  soon() { if (!this.wait) this.wait = requestAnimationFrame(() => { this.wait = 0; this.draw(); }); }

  /** Leaflet animates its tiles with CSS for a quarter second; the points travel along the same curve. */
  follow(center, zoom) {
    const from = { c: this.map.project(this.map.getCenter(), 0), z: this.map.getZoom() }, to = { c: this.map.project(center, 0), z: zoom }, t0 = performance.now();
    cancelAnimationFrame(this.fly);
    const step = (now) => {
      const u = Math.min(1, (now - t0) / 250), e = 1 - (1 - u) ** 3, s0 = 2 ** from.z, s1 = 2 ** to.z, s = s0 + (s1 - s0) * e;
      // the point both views share stays still on screen, as it does in the CSS transform
      const f = s1 === s0 ? e : (1 / s - 1 / s0) / (1 / s1 - 1 / s0);
      this.draw({ x: from.c.x + (to.c.x - from.c.x) * f, y: from.c.y + (to.c.y - from.c.y) * f }, Math.log2(s));
      if (u < 1) this.fly = requestAnimationFrame(step);
    };
    this.fly = requestAnimationFrame(step);
  }

  draw(center, zoom) {
    const gl = this.gl; if (gl.isContextLost()) return;
    this.keepPace();
    const z = zoom ?? this.map.getZoom(), c = center || this.map.project(this.map.getCenter(), 0), G = 2 ** 24;
    const X = c.x / 256 * G, Y = c.y / 256 * G, ci = [Math.floor(X), Math.floor(Y)], cf = [X - ci[0], Y - ci[1]], k = 256 * 2 ** z / G;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const half = this.w / 2 / k, shifts = [-1, 0, 1].filter((s) => X + half > s * G && X - half < (s + 1) * G);
    const world = (u) => { gl.uniform2f(u.ci, ...ci); gl.uniform2f(u.cf, ...cf); gl.uniform2f(u.view, this.w, this.h); gl.uniform1f(u.k, k); gl.uniform1f(u.t, this.t); };
    const bind = (b, i, size, type) => { if (!b) { gl.disableVertexAttribArray(i); gl.vertexAttrib1f(i, 0); return; } gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, type, false, 0, 0); };
    // Lights build up in the wide view without burning out to white; close up each point is a plain disc.
    gl.blendFunc(gl.ONE, z < 10 ? gl.ONE_MINUS_SRC_COLOR : gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.dot.pr); const u = this.dot.u; world(u);
    for (const l of this.layers) {
      const v = l.visible && l.look(z); if (!v) continue;
      gl.uniform3f(u.col, ...l.color); gl.uniform1f(u.a, v.alpha); gl.uniform1f(u.base, v.base * this.dpr); gl.uniform1f(u.grow, v.grow || 0); gl.uniform1f(u.core, z < 9 ? 0 : 1); gl.uniform1f(u.flash, l.set.q ? this.flash : 0);
      gl.uniform1f(u.unit, 0);
      bind(l.buf[0], 0, 2, gl.FLOAT); bind(l.buf[1], 1, 1, gl.UNSIGNED_BYTE); bind(l.buf[2], 2, 1, gl.UNSIGNED_BYTE);
      for (const s of shifts) {
        const [first, end] = span(l.starts, X - half * 1.1 - s * G, X + half * 1.1 - s * G); if (end <= first) continue;
        gl.uniform1f(u.shift, s * G); gl.drawArrays(gl.POINTS, first, end - first);
      }
    }
    if (this.showLines && z >= 10.5 && this.lines.size) {
      gl.useProgram(this.line.pr); const w = this.line.u; world(w); gl.uniform3f(w.col, ...this.lineColor); gl.uniform1f(w.a, 1); gl.disableVertexAttribArray(2);
      this.lines.forEach((l) => { bind(l.buf[0], 0, 2, gl.FLOAT); bind(l.buf[1], 1, 1, gl.FLOAT); for (const s of shifts) { gl.uniform1f(w.shift, s * G); gl.drawArrays(gl.LINES, 0, l.n); } });
    }
  }
}
