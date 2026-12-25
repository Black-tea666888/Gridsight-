// A globe in three dimensions, drawn with plain WebGL. It holds the wide views; the flat map takes over close to the ground at the same scale.
import { unpack } from './data.js';
const G = 2 ** 24, TAU = Math.PI * 2, RAD = Math.PI / 180, EYE = 4; // the eye stands four radii from the middle
export const DIVE = 4.5; // the zoom at which the flat map takes over

/** Unit vector of a place: x to 90° east, y to the north pole, z to 0°, 0°. */
export const vec = (lat, lon) => { const c = Math.cos(lat * RAD); return [c * Math.sin(lon * RAD), Math.sin(lat * RAD), c * Math.cos(lon * RAD)]; };
/** Pixels per radius at the middle of the globe for a zoom of the flat map there, and back. */
export const radiusAt = (z, lat) => (256 * 2 ** z) / (TAU * Math.cos(lat * RAD));
export const zoomAt = (r, lat) => Math.log2((TAU * r * Math.cos(lat * RAD)) / 256);
/** Where the sun stands overhead, good to about a quarter of a degree. */
export function sunAt(date) {
  const d = date / 864e5 - 10957.5, g = (357.529 + 0.98560028 * d) * RAD, L = 280.459 + 0.98564736 * d, l = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / RAD, lat = Math.asin(Math.sin(e) * Math.sin(l)) / RAD, sidereal = 280.46062 + 360.98564737 * d;
  return { lat, lon: ((((ra - sidereal) % 360) + 540) % 360) - 180 };
}
/** From a point on the screen, in radii from the middle, to a place; null beside the globe. */
export function unproject(x, y, lat0, lon0) {
  const a = x / (EYE - 1), b = -y / (EYE - 1), A = a * a + b * b + 1, q = EYE * EYE - A * (EYE * EYE - 1); if (q < 0) return null;
  const s = (EYE - Math.sqrt(q)) / A, px = a * s, py = b * s, pz = EYE - s, c = Math.cos(lat0 * RAD), n = Math.sin(lat0 * RAD), Y = py * c + pz * n, Z = pz * c - py * n;
  return { lat: Math.asin(Math.max(-1, Math.min(1, Y))) / RAD, lon: ((((Math.atan2(px, Z) / RAD + lon0) % 360) + 540) % 360) - 180 };
}
/** From a place to the screen in radii, y downwards; front says whether it faces the eye. */
export function project(v, lat0, lon0, up = 1) {
  const c = Math.cos(lat0 * RAD), n = Math.sin(lat0 * RAD), cl = Math.cos(lon0 * RAD), sl = Math.sin(lon0 * RAD), x = v[0] * cl - v[2] * sl, z1 = v[0] * sl + v[2] * cl, y = v[1] * c - z1 * n, z = v[1] * n + z1 * c, k = (EYE - 1) / (EYE - z * up);
  return { x: x * up * k, y: -y * up * k, front: z > 1 / EYE };
}
/** Nearby points of the same year become one brighter point: the globe never shows them apart, and phones draw a tenth. */
export function gather(set, colour, cells = 1440) {
  const { n, x, y, q, s } = set, seen = new Map(), step = G / (cells * 2), out = [];
  for (let i = 0; i < n; i++) {
    const year = q ? Math.ceil(q[i] / 4) : 0, key = n < 8000 ? i : (Math.floor(x[i] / step) * 4096 + Math.floor(y[i] / step)) * 16 + year; let o = seen.get(key);
    if (!o) { seen.set(key, o = { x: x[i], y: y[i], w: 0, q: q ? q[i] : 0, s: 0, i }); out.push(o); }
    o.w++; if (s && s[i] > o.s) o.s = s[i];
  }
  const a = new Float32Array(out.length * 6), col = new Uint8Array(out.length * 4);
  out.forEach((o, i) => { const lat = 2 * Math.atan(Math.exp(Math.PI - (TAU * o.y) / G)) / RAD - 90, lon = (o.x / G) * 360 - 180; a.set([...vec(lat, lon), o.w, o.q, o.s], i * 6); const c = typeof colour === 'function' ? colour(o.i) : colour; col.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], i * 4); });
  return { a, col, n: out.length };
}

const HEAD = `precision highp float; uniform vec2 view, mid; uniform float R, dpr; uniform mat3 M;
vec3 see(vec3 p) { vec3 v = M * p; float k = R * 3. / (4. - v.z); return vec3((mid + vec2(v.x, -v.y) * k) / view * 2. - 1., v.z); }
vec4 put(vec3 s) { return vec4(s.x, -s.y, 0., 1.); }`;
const QUAD = `attribute vec2 c; void main() { gl_Position = vec4(c, 0., 1.); }`;
const WORLD = `#extension GL_OES_standard_derivatives : enable
precision highp float; uniform vec2 view, mid; uniform float R, dpr, chosen, warm, photo, lined, time; uniform mat3 M; uniform vec3 sun; uniform sampler2D world, lands, dayPic, lamps, relief;
float isit(vec2 at) { return step(abs(floor(texture2D(lands, (at + .5) / vec2(2048., 1024.)).r * 255. + .5) - chosen), .5); }
void main() {
  vec2 p = (vec2(gl_FragCoord.x, view.y * dpr - gl_FragCoord.y) / dpr - mid) / R * vec2(1., -1.);
  float r = length(p), rim = 3. / sqrt(15.);
  vec3 toSun = M * sun; vec2 d = p / 3.; float A = dot(d, d) + 1., q = 16. - A * 15.;
  float side = smoothstep(-.55, .75, dot(normalize(vec3(p, .25)), toSun));
  float edge = (r - rim) * R; // pixels outside the rim
  float halo = exp(-max(edge, 0.) / (R * .045)) * (.16 + .7 * side) + exp(-max(edge, 0.) / (R * .17)) * (.07 + .14 * side);
  vec3 air = mix(vec3(.12, .22, .74), vec3(.36, .66, 1.), side) * halo;
  air += vec3(.95, .40, .16) * exp(-pow((side - .42) / .15, 2.)) * halo * .55; // evening where day meets night
  // The sun itself, when it stands behind the globe, and the light it spills over the rim.
  if (toSun.z < -.05) { vec2 to = p - toSun.xy / -toSun.z * 3.; float far = dot(to, to), low = smoothstep(-.05, -.3, toSun.z); air += (vec3(1., .93, .80) * (exp(-far * 900.) * 1.2 + .010 / (far + .012)) + vec3(1., .62, .34) * exp(-far * 5.) * (.10 + halo * 1.1)) * low; }
  float cover = clamp(.5 - edge * dpr, 0., 1.);
  if (edge > 4.) { gl_FragColor = vec4(air, clamp(max(air.r, max(air.g, air.b)), 0., 1.)); return; }
  float s = (4. - sqrt(max(q, 0.))) / A; vec3 v = vec3(d * s, 4. - s), w = normalize(v * M); // v * M is the way back, as M only turns
  float sunny = dot(w, sun), day = smoothstep(-.1, .2, sunny);
  // Two ways to count the turns; the one without a jump here keeps the date line free of a seam.
  float u0 = atan(w.x, w.z) / 6.2831853 + .5, u1 = fract(u0 + .5) - .5; vec2 uv = vec2(fwidth(u0) <= fwidth(u1) + 1e-5 ? u0 : u1, .5 - asin(clamp(w.y, -1., 1.)) / 3.14159265), at = vec2(fract(uv.x), uv.y);
  vec3 t = texture2D(world, uv).bgr; float close = smoothstep(120., 520., R);
  vec3 c = mix(mix(vec3(.012, .02, .055), vec3(.03, .075, .17), day), mix(vec3(.075, .09, .175), vec3(.15, .215, .37), day), t.b);
  if (photo > 0.) {
    // Hills catch the light: the ground leans by the slope of the relief.
    vec3 east = normalize(vec3(w.z, 0., -w.x) + vec3(1e-5, 0., 0.)), north = cross(w, east); vec2 e = vec2(1. / 2048., 1. / 1024.);
    float dx = texture2D(relief, uv + vec2(e.x, 0.)).r - texture2D(relief, uv - vec2(e.x, 0.)).r, dy = texture2D(relief, uv - vec2(0., e.y)).r - texture2D(relief, uv + vec2(0., e.y)).r;
    float lit = dot(normalize(w - (east * dx + north * dy) * 2.4), sun), slope = clamp(lit - sunny, -.35, .35);
    vec3 pic = texture2D(dayPic, uv).rgb; pic = mix(vec3(dot(pic, vec3(.3, .59, .11))), pic, 1.12); pic = pic / (1. + .55 * pic); // snow and sand do not outshine the data
    vec3 bright = pic * (.34 + .72 * clamp(sunny, 0., 1.) + slope * .9) + vec3(.02, .035, .07);
    vec3 dark = pic * vec3(.17, .22, .36) + vec3(.010, .015, .036);
    float dusk = exp(-pow((sunny - .03) / .09, 2.));
    vec3 real = mix(dark, bright, day) + vec3(.34, .13, .05) * dusk * (.25 + dot(pic, vec3(.5))) * .5;
    real += vec3(1., .80, .56) * texture2D(lamps, uv).r * (1. - smoothstep(-.12, .06, sunny)) * .55 + vec3(1., .56, .22) * (texture2D(lamps, uv, 2.5).r + texture2D(lamps, uv, 4.).r) * (1. - smoothstep(-.12, .06, sunny)) * .30; // the lamps, and their glow in the air
    c = mix(c, real, photo);
  }
  c += (t.g * mix(vec3(.10, .15, .34), vec3(.24, .40, .66), day) * (.55 + .45 * close) + t.r * vec3(.16, .2, .34) * (.25 + .75 * close)) * (1. - lined);
  if (chosen > .5 && warm > 0.) {
    vec2 g = at * vec2(2048., 1024.) - .5, f = fract(g), o = floor(g); // the four nearest cells, blended, give the country a smooth edge
    float inside = smoothstep(.3, .7, mix(mix(isit(o), isit(o + vec2(1., 0.)), f.x), mix(isit(o + vec2(0., 1.)), isit(o + 1.), f.x), f.y));
    c = mix(c, c * 1.15 + vec3(.11, .15, .40), inside * warm); c *= 1. - .42 * warm * (1. - inside); c += vec3(.45, .78, 1.) * 4. * inside * (1. - inside) * warm * (.55 + .2 * sin(time * 2.2));
  }
  vec3 eye = normalize(vec3(0., 0., 4.) - v); float shine = max(dot(reflect(-toSun, v), eye), 0.);
  c += (vec3(1., .92, .78) * pow(shine, 90.) * .30 + vec3(.55, .66, .85) * pow(shine, 14.) * .13) * (1. - t.b) * day; // the sun on the sea
  float turn = clamp(dot(eye, v), 0., 1.); c = mix(c, vec3(.30, .55, 1.) * (.10 + .85 * day), pow(1. - turn, 2.6) * .78);
  gl_FragColor = vec4(mix(air, c, cover), 1.);
}`;
const LINEV = `${HEAD} attribute vec2 a; uniform vec3 sun; varying float l; void main() { float o = a.x * .000095897; float n = a.y * .000047949; vec3 p = vec3(cos(n) * sin(o), sin(n), cos(n) * cos(o)), s = see(p * 1.0006); gl_Position = s.z < .25 ? vec4(9., 9., 9., 1.) : put(s); l = smoothstep(.25, .5, s.z) * (.55 + .45 * smoothstep(-.1, .2, dot(p, sun))); }`;
const LINEF = `precision mediump float; uniform vec4 ink; varying float l; void main() { float g = ink.a * l; gl_FragColor = vec4(ink.rgb * g, g); }`;
const STARV = `${HEAD} attribute vec4 a; uniform float drift, time; varying float l; varying vec3 tint; void main() { vec2 s = fract(a.xy + vec2(drift * a.z, 0.)) * 2. - 1.; gl_Position = vec4(s, 0., 1.); float h = fract(a.x * 91.7 + a.y * 53.3); gl_PointSize = a.w * dpr; if (a.w > 8.) { l = a.z * .30; tint = mix(vec3(.30, .36, .95), vec3(.72, .34, .80), h); } else { l = a.z * (.78 + .22 * sin(time * (.6 + 2. * h) + h * 40.)); tint = h < .62 ? vec3(.74, .84, 1.) : h < .85 ? vec3(1.) : vec3(1., .80, .58); } }`;
const STARF = `precision mediump float; varying float l; varying vec3 tint; void main() { float g = smoothstep(1., 0., length(gl_PointCoord - .5) * 2.) * l; gl_FragColor = vec4(tint * g, g); }`;
const DOTV = `${HEAD} attribute vec3 p; attribute vec3 e; attribute vec4 col; uniform float t, base, grow, a, flash, sunny; uniform vec3 sun; varying vec4 c;
void main() {
  vec3 s = see(p); float face = smoothstep(.25, .42, s.z), hot = flash * step(.5, e.y) * clamp(1. - (t - e.y) / 3., 0., 1.);
  float day = smoothstep(-.12, .2, dot(p, sun)), v = (1. - pow(1. - a, pow(e.x, .45))) * face * mix(1., .3 + .9 * day, sunny);
  gl_Position = e.y > t || s.z < .25 ? vec4(9., 9., 9., 1.) : put(s); gl_PointSize = clamp(base * (1. + grow * e.z / 160.) * (.8 + .2 * face) * (1. + .1 * log2(e.x)), 1., 48.) * (1. + hot);
  c = vec4(mix(col.rgb, vec3(1.), hot * .7), min(1., v * (1. + hot)));
}`;
const DOTF = `precision mediump float; varying vec4 c; void main() { float d = length(gl_PointCoord - .5) * 2., h = max(0., 1. - d), g = min(1., smoothstep(.62, .3, d) * .85 + h * h * .5) * c.a; if (g < .01) discard; gl_FragColor = vec4(c.rgb * g * (1. + .25 * h * h), g * .86); }`;
// A tower is a flat ribbon that always turns its face to the eye. k: which end, which edge, when it starts to rise.
const TOWV = `${HEAD} attribute vec3 p; attribute vec4 k; attribute vec4 col; uniform float rise, wide; varying vec4 c; varying vec2 at;
void main() {
  float up = 1. - pow(1. - clamp(rise * 1.7 - k.w * .7, 0., 1.), 3.); vec3 b = see(p), q = see(p * (1. + k.z * up)); vec2 px = (q.xy - b.xy) * view, n = length(px) > .5 ? normalize(vec2(-px.y, px.x)) : vec2(1., 0.);
  vec3 s = mix(b, q, k.x); s.xy += n * k.y * wide * 2. / view * 2.; gl_Position = up <= 0. || b.z < .25 ? vec4(9., 9., 9., 1.) : put(s); c = vec4(col.rgb, smoothstep(.25, .4, b.z)); at = k.xy;
}`;
const TOWF = `precision mediump float; uniform float time; varying vec4 c; varying vec2 at;
void main() { float y = abs(at.y), edge = smoothstep(.62, .18, y) + (1. - y) * (1. - y) * .34, run = smoothstep(.16, 0., abs(at.x - fract(time * .35 + c.r * 3.) * 1.4)) * .5, top = smoothstep(.8, 1., at.x), g = (.05 + .5 * at.x * at.x + run * .6 + top * .5) * edge * c.a; gl_FragColor = vec4(mix(c.rgb, vec3(1.), top * .22 + run * .10) * g, g * .8); }`;

const STARS = 2900, ENDS = [0, 0, 1, 1, 0, 1], SIDES = [-1, 1, -1, -1, 1, 1];

export class Globe {
  /** room() → { x, y, r }: the middle and the size the free part of the screen allows. */
  constructor(canvas, { room, onTap, onLand, onCarry, onMove, calm }) {
    Object.assign(this, { canvas, room, onTap, onLand, onCarry, carry: false, onMove, calm, on: false, lat: 18, lon: 100, spinning: true, layers: new Map(), towers: null, t: 99, flash: 0, rise: 0, chosen: 0, warm: 0, vx: 0, vy: 0, touched: 0, last: 0, pace: 16, sharp: 3, codes: [], photo: 0, lined: 0 });
    const gl = this.gl = canvas.getContext('webgl', { alpha: false, antialias: true, powerPreference: 'high-performance' }); if (!gl) throw new Error('webgl');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(this.raf); this.raf = 0; });
    canvas.addEventListener('webglcontextrestored', () => { this.photo = this.lined = 0; this.pics = this.lines = null; this.setup(); this.layers.forEach((l) => this.upload(l)); if (this.stand) this.build(this.stand); this.textures(); if (this.asked) this.sharpen(); this.wake(); });
    this.setup(); this.hands(); this.fit(); this.r = this.room().r; this.cx = this.room().x; this.cy = this.room().y;
    addEventListener('resize', () => { this.fit(); this.wake(); });
  }

  setup() {
    this.gl.getExtension('OES_standard_derivatives'); this.fine = this.gl.getExtension('EXT_texture_filter_anisotropic');
    const gl = this.gl, make = (v, f, attrs) => {
      const pr = gl.createProgram(); for (const [ty, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(ty); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(pr, s); }
      attrs.forEach((n, i) => gl.bindAttribLocation(pr, i, n)); gl.linkProgram(pr); const u = {}, n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS) || 0; for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(pr, i); u[name] = gl.getUniformLocation(pr, name); } return { pr, u };
    };
    this.P = { world: make(QUAD, WORLD, ['c']), star: make(STARV, STARF, ['a']), line: make(LINEV, LINEF, ['a']), dot: make(DOTV, DOTF, ['p', 'e', 'col']), tower: make(TOWV, TOWF, ['p', 'k', 'col']) };
    const buf = (d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; }; this.buf = buf;
    this.quad = buf(new Float32Array([-1, -1, 3, -1, -1, 3])); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    this.stars = buf(new Float32Array(Array.from({ length: STARS }, (_, i) => { // stars everywhere, more of them along the Milky Way, and its faint clouds
      const x = rnd(), way = 0.5 + 0.24 * Math.sin(TAU * x + 0.6), off = (rnd() + rnd() + rnd() - 1.5) * 0.17; return i < 1100 ? [x, rnd(), 0.1 + rnd() ** 5 * 0.85, 1 + rnd() ** 4 * 2] : i < STARS - 130 ? [x, way + off, 0.12 + rnd() ** 4 * 0.4, 0.9 + rnd() ** 5 * 1.3] : [x, way + off * 0.6, 0.1 + rnd() * 0.1, 46 + rnd() * 60]; }).flat())); this.white = [this.pixel([40, 0, 0]), this.pixel([0, 0, 0])]; gl.enable(gl.BLEND);
  }

  pixel(c) { const gl = this.gl, x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(c)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); return x; }

  async textures() {
    const gl = this.gl, get = async (f) => createImageBitmap(await (await fetch(f)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const [world, lands, codes] = await Promise.all([get('data/world.png'), get('data/lands.png'), fetch('data/lands.json').then((r) => r.json())]); this.codes = codes;
    const load = (img, how) => { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, how], [gl.TEXTURE_MAG_FILTER, how], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return x; };
    this.white = [load(world, gl.LINEAR), load(lands, gl.NEAREST)];
    const c = document.createElement('canvas'); c.width = lands.width; c.height = lands.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(lands, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; this.ids = new Uint8Array(d.length / 4); for (let i = 0; i < this.ids.length; i++) this.ids[i] = d[i * 4]; this.idw = c.width; this.idh = c.height; this.wake();
  }

  /** Real pictures of the ground, relief and exact borders. They come after everything else and fade in. */
  async sharpen() {
    this.asked = true; const gl = this.gl, small = gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096 || (navigator.deviceMemory || 4) < 3;
    const get = async (f) => createImageBitmap(await (await fetch(f)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...(small ? { resizeWidth: 2048, resizeHeight: 1024, resizeQuality: 'high' } : {}) });
    const load = (img, how) => {
      const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texImage2D(gl.TEXTURE_2D, 0, how, how, gl.UNSIGNED_BYTE, img); img.close?.(); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (this.fine) gl.texParameterf(gl.TEXTURE_2D, this.fine.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this.fine.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); return x;
    };
    const [day, lamps, relief, raw] = await Promise.all([get('data/earth-day.webp'), get('data/earth-lamps.webp'), get('data/earth-relief.webp'), unpack('data/lines.bin')]);
    const coast = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true), all = new Int16Array(raw.slice(4).buffer), xy = new Int16Array(all.length), rest = all.length / 2 - coast;
    for (let i = 0; i < coast; i++) { xy[i * 2] = all[i]; xy[i * 2 + 1] = all[coast + i]; } for (let i = 0, o = coast * 2; i < rest; i++) { xy[o + i * 2] = all[o + i]; xy[o + i * 2 + 1] = all[o + rest + i]; }
    this.lines = { b: this.buf(xy), coast, rest }; this.pics = [load(day, gl.RGB), load(lamps, gl.LUMINANCE), load(relief, gl.LUMINANCE)]; this.wake();
  }

  /** The country at a place, as a two-letter code. */
  landAt(lat, lon) { if (!this.ids) return ''; const x = Math.min(this.idw - 1, Math.floor(((lon + 180) / 360) * this.idw)), y = Math.min(this.idh - 1, Math.floor(((90 - lat) / 180) * this.idh)); return this.codes[this.ids[y * this.idw + x]] || ''; }
  choose(code) { const i = code ? this.codes.indexOf(code) : 0; if (i > 0) { this.chosen = i; this.lit = true; } else this.lit = false; this.wake(); }

  set(k, set, colour, look, sunny = 0) { const l = { k, ...gather(set, colour), look, sunny, visible: true }; const old = this.layers.get(k); if (old) { l.visible = old.visible; old.b?.forEach((b) => this.gl.deleteBuffer(b)); } this.layers.set(k, l); this.upload(l); this.wake(); return l; }
  upload(l) { l.b = [this.buf(l.a), this.buf(l.col)]; }

  /** list: { v, h, c, i }: unit vector, height in radii, colour, and whatever the tap should get back. */
  build(list, grow = true) {
    const gl = this.gl, n = list.length, a = new Float32Array(n * 6 * 7), col = new Uint8Array(n * 6 * 4); this.stand = list;
    for (let i = 0, p = 0, q = 0; i < n; i++) {
      const { v, h, c } = list[i];
      for (let j = 0; j < 6; j++) { a[p++] = v[0]; a[p++] = v[1]; a[p++] = v[2]; a[p++] = ENDS[j]; a[p++] = SIDES[j]; a[p++] = h; a[p++] = i / n; col[q++] = c[0] * 255; col[q++] = c[1] * 255; col[q++] = c[2] * 255; col[q++] = 255; }
    }
    this.towers?.b.forEach((b) => gl.deleteBuffer(b)); this.towers = { n: n * 6, b: [this.buf(a), this.buf(col)] }; if (grow) this.rise = this.calm ? 1 : 0; this.wake();
  }

  fit() { const d = Math.min(this.sharp, window.devicePixelRatio || 1); this.w = innerWidth; this.h = innerHeight; this.dpr = d; this.canvas.width = Math.round(this.w * d); this.canvas.height = Math.round(this.h * d); }
  get zoom() { return zoomAt(this.r, this.lat); }
  touch() { this.touched = performance.now(); this.move?.done?.(false); this.move = null; this.wake(); }

  /** The opening: the globe comes near from far away, turning. */
  arrive() { if (this.calm || !this.on) return; const { lat, lon } = this, r = this.room().r; this.r = r * 0.28; this.lon = lon - 110; const way = this.turn(lat, lon, zoomAt(r, lat), 2400); this.move.wait = performance.now(); way.then((whole) => { if (whole) this.own = false; }); }

  /** Shows the globe above the flat map, at the same place and scale when given. */
  enter(at) {
    if (this.on) return; this.on = true; document.body.classList.add('space'); this.vx = this.vy = 0; this.fit();
    if (at) { const m = this.room(); this.lat = Math.max(-75, Math.min(75, at.lat)); this.lon = at.lng ?? at.lon; this.r = radiusAt(at.zoom, this.lat); this.cx = this.w / 2; this.cy = this.h / 2; this.turn(this.lat, this.lon, zoomAt(m.r, this.lat), 900).then(() => { this.own = false; }); }
    this.touched = performance.now() - (at ? 0 : 9e3); this.wake();
  }
  leave() { if (!this.on) return; this.on = false; this.move = null; document.body.classList.remove('space'); }

  /** Flies to a place. A dive ends in the middle of the screen, where the flat map will be. */
  turn(lat, lon, zoom, ms = 1300, dive = false) {
    this.own = true;     this.vx = this.vy = 0; this.touched = performance.now(); const from = [this.lat, this.lon, Math.log(this.r)], dl = ((((lon - this.lon) % 360) + 540) % 360) - 180; lat = Math.max(-82, Math.min(82, lat)); this.move?.done?.(false);
    return new Promise((done) => { this.move = { from, to: [lat, this.lon + dl, Math.log(radiusAt(zoom, lat))], t0: 0, ms: this.calm ? 1 : ms, dive, done }; this.wake(); });
  }

  wake() { if (this.on && !this.raf && !this.gl.isContextLost()) this.raf = requestAnimationFrame((n) => this.frame(n)); }

  frame(now) {
    this.raf = 0; if (!this.on) return; const gap = Math.min(80, now - (this.last || now)), dt = gap / 1000; this.last = now;
    if (gap > 0 && gap < 80) this.pace += (gap - this.pace) * 0.06; if (this.pace > 27 && this.sharp > 1) { this.sharp = this.sharp > 2 ? Math.min(2, this.dpr * 0.75) : this.sharp > 1.5 ? 1.4 : 1; this.pace = 16; this.fit(); }
    const m = this.room(), idle = now - this.touched; let busy = false; const ease = (a, b, k) => { const d = b - a; if (Math.abs(d) < 0.002) return b; busy = true; return a + d * (1 - Math.exp(-dt * k)); };
    if (this.move?.wait && !this.ids && now - this.move.wait < 3000) busy = true; // the opening waits for the picture of the world
    else if (this.move) {
      const o = this.move; o.t0 ||= now; const u = Math.min(1, (now - o.t0) / o.ms), e = u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2; busy = true;
      this.lat = o.from[0] + (o.to[0] - o.from[0]) * e; this.lon = o.from[1] + (o.to[1] - o.from[1]) * e; const z = o.dive ? e * e : e; this.r = Math.exp(o.from[2] + (o.to[2] - o.from[2]) * z);
      if (u >= 1) { this.move = null; this.touched = now; o.done(true); if (!this.on) return; }
    } else if (!this.fingers.size) {
      const s = Math.exp(-dt * 2.6); this.lon += this.vx * dt; this.lat += this.vy * dt; this.vx *= s; this.vy *= s; if (Math.hypot(this.vx, this.vy) > 0.15) busy = true; else this.vx = this.vy = 0;
      // Left alone it turns slowly, for a minute and a half.
      if (this.spinning && !this.calm && !document.body.classList.contains('has-card') && idle > 2500 && idle < 9e4 && this.r < m.r * 1.5) { this.lon += dt * 4 * Math.min(1, (idle - 2500) / 1500); busy = true; } else if (idle <= 2500 && this.spinning && !this.calm) busy = true;
      const least = m.r * 0.72; if (!this.own) { if (Math.abs(this.r - m.r) > 0.5) this.r = ease(this.r, m.r, 4); } else if (this.r < least) this.r = ease(this.r, least, 7); // the size is ours to choose until somebody zooms
    }
    this.lat = Math.max(-82, Math.min(82, this.lat)); this.lon = (((this.lon % 360) + 540) % 360) - 180;
    const [tx, ty] = this.move?.dive ? [this.w / 2, this.h / 2] : [m.x, m.y]; this.cx = ease(this.cx, tx, 5); this.cy = ease(this.cy, ty, 5);
    this.warm = ease(this.warm, this.lit ? 1 : 0, 7); if (this.towers && this.rise < 1) { this.rise = Math.min(1, this.rise + dt / 1.9); busy = true; }
    if (this.pics && this.photo < 1) { this.photo = this.calm ? 1 : Math.min(1, this.photo + dt / 1.4); this.lined = this.photo; busy = true; }
    this.draw(now); this.onMove?.(this);
    if (busy || this.fingers.size || (this.towers && this.showTowers !== false && idle < 9e4 && !this.calm)) this.wake(); else this.last = 0;
  }

  draw(now) {
    const { gl, P } = this, la = this.lat * RAD, lo = this.lon * RAD, c = Math.cos(la), n = Math.sin(la), cl = Math.cos(lo), sl = Math.sin(lo), s = sunAt(Date.now()), clock = this.calm ? 0.9 : (now / 1000) % 1000, sun = vec(s.lat, s.lon);
    const M = [cl, -n * sl, c * sl, 0, c, n, -sl, -n * cl, c * cl]; // columns
    const use = (p) => { gl.useProgram(p.pr); const { u } = p; if (u.view) gl.uniform2f(u.view, this.w, this.h); if (u.mid) gl.uniform2f(u.mid, this.cx, this.cy); if (u.R) gl.uniform1f(u.R, this.r); if (u.dpr) gl.uniform1f(u.dpr, this.dpr); if (u.M) gl.uniformMatrix3fv(u.M, false, M); if (u.sun) gl.uniform3f(u.sun, ...sun); return u; };
    const at = (b, list, stride) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); for (const [i, size, type, norm, off] of list) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, type, norm, stride, off); } };
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0.012, 0.016, 0.038, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
    gl.blendFunc(gl.ONE, gl.ONE); let u = use(P.star); gl.uniform1f(u.drift, -this.lon / 900); at(this.stars, [[0, 4, gl.FLOAT, false, 0]], 0); gl.uniform1f(u.time, clock); gl.drawArrays(gl.POINTS, 0, STARS);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); u = use(P.world); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.white[0]); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.white[1]); gl.uniform1i(u.world, 0); gl.uniform1i(u.lands, 1); gl.uniform1f(u.chosen, this.chosen); gl.uniform1f(u.warm, this.warm); gl.uniform1f(u.photo, this.photo); gl.uniform1f(u.time, clock); gl.uniform1f(u.lined, this.lined);
    ['dayPic', 'lamps', 'relief'].forEach((k, i) => { gl.activeTexture(gl.TEXTURE2 + i); gl.bindTexture(gl.TEXTURE_2D, this.pics?.[i] || this.white[1]); gl.uniform1i(u[k], 2 + i); });
    at(this.quad, [[0, 2, gl.FLOAT, false, 0]], 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.lines) {
      u = use(P.line); at(this.lines.b, [[0, 2, gl.SHORT, false, 0]], 0); const near = Math.min(1, Math.max(0, (this.r - 150) / 450)); gl.uniform4f(u.ink, 0.62, 0.8, 1, (0.3 + 0.4 * near) * this.lined); gl.drawArrays(gl.LINES, 0, this.lines.coast); gl.uniform4f(u.ink, 0.86, 0.9, 1, (0.12 + 0.36 * near) * this.lined); gl.drawArrays(gl.LINES, this.lines.coast, this.lines.rest);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); u = use(P.dot); // covering, not adding: crowded places keep their colour instead of turning white
    gl.uniform1f(u.t, this.t); gl.uniform1f(u.flash, this.flash); const z = Math.max(2, this.zoom);
    for (const l of this.layers.values()) {
      const v = l.visible && l.look(Math.min(z, 7)); if (!v) continue; gl.uniform1f(u.base, v.base * this.dpr); gl.uniform1f(u.a, Math.min(0.95, v.alpha * (0.62 + 0.38 * Math.min(1, Math.max(0, (z - 2.4) / 2))))); gl.uniform1f(u.grow, v.grow || 0); gl.uniform1f(u.sunny, l.sunny);
      at(l.b[0], [[0, 3, gl.FLOAT, false, 0], [1, 3, gl.FLOAT, false, 12]], 24); at(l.b[1], [[2, 4, gl.UNSIGNED_BYTE, true, 0]], 0); gl.drawArrays(gl.POINTS, 0, l.n);
    }
    if (this.towers?.n && this.showTowers !== false) {
      u = use(P.tower); gl.uniform1f(u.rise, this.rise); gl.uniform1f(u.wide, Math.min(2.5, Math.max(1.25, this.r / 210))); gl.uniform1f(u.time, clock);
      at(this.towers.b[0], [[0, 3, gl.FLOAT, false, 0], [1, 4, gl.FLOAT, false, 12]], 28); at(this.towers.b[1], [[2, 4, gl.UNSIGNED_BYTE, true, 0]], 0); gl.drawArrays(gl.TRIANGLES, 0, this.towers.n);
    }
  }

  /** The tower under a finger, by its whole length on the screen. */
  towerAt(x, y, reach = 18) {
    let best = reach, hit = null; const X = (x - this.cx) / this.r, Y = (y - this.cy) / this.r;
    for (const o of this.stand || []) { const a = project(o.v, this.lat, this.lon); if (!a.front) continue; const b = project(o.v, this.lat, this.lon, 1 + o.h), dx = b.x - a.x, dy = b.y - a.y, u = Math.max(0, Math.min(1, ((X - a.x) * dx + (Y - a.y) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(X - a.x - dx * u, Y - a.y - dy * u) * this.r; if (d < best) { best = d; hit = o; } }
    return hit;
  }

  hands() {
    const c = this.canvas; this.fingers = new Map(); let far = 0, t0 = 0, prev = null;
    const turnBy = (dx, dy) => { const k = 1 / (this.r * RAD); this.lon -= (dx * k) / Math.max(0.35, Math.cos(this.lat * RAD)); this.lat += dy * k; return k; };
    const scale = (f) => { this.own = true; this.r = Math.max(this.room().r * 0.5, this.r * f); if (this.zoom >= DIVE) { this.carry = this.fingers.size > 1; this.onLand(this.lat, this.lon); } };
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture?.(e.pointerId); this.touch(); this.fingers.set(e.pointerId, [e.clientX, e.clientY]); if (this.fingers.size === 1) { far = 0; t0 = e.timeStamp; prev = [e.clientX, e.clientY, performance.now()]; } else far = 99; this.vx = this.vy = 0; });
    c.addEventListener('pointermove', (e) => {
      const a = this.fingers.get(e.pointerId); if (!a || !(this.on || this.carry)) return; const dx = e.clientX - a[0], dy = e.clientY - a[1]; this.touch();
      if (this.fingers.size === 1) { far += Math.hypot(dx, dy); if (far > 4) turnBy(dx, dy); const now = performance.now(), dt = Math.max(8, now - prev[2]) / 1000, k = 1 / (this.r * RAD); this.vx = this.vx * 0.6 - ((e.clientX - prev[0]) * k) / Math.max(0.35, Math.cos(this.lat * RAD)) / dt * 0.4; this.vy = this.vy * 0.6 + ((e.clientY - prev[1]) * k) / dt * 0.4; prev = [e.clientX, e.clientY, now]; a[0] = e.clientX; a[1] = e.clientY; return; }
      const span = () => { const [p, q] = [...this.fingers.values()]; return Math.hypot(p[0] - q[0], p[1] - q[1]); }, was = span(); a[0] = e.clientX; a[1] = e.clientY;
      if (this.carry) { if (was > 10) this.onCarry(span() / was, dx / 2, dy / 2); return; } // the same pinch goes on in the flat map
      turnBy(dx / 2, dy / 2); if (was > 10) scale(span() / was);
    });
    const up = (e) => { if (!this.fingers.delete(e.pointerId)) return; if (this.carry) { this.carry = false; this.fingers.clear(); this.onCarry(0); return; } const now = performance.now(); if (e.type === 'pointerup' && far < 8 && e.timeStamp - t0 < 450 && !this.fingers.size) { this.vx = this.vy = 0; this.touch(); this.onTap(e.clientX, e.clientY); return; } else if (now - prev[2] > 90 || far > 98) this.vx = this.vy = 0; if (this.calm) this.vx = this.vy = 0; const top = 260; this.vx = Math.max(-top, Math.min(top, this.vx)); this.vy = Math.max(-top, Math.min(top, this.vy)); this.touch(); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.touch(); scale(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022)); }, { passive: false });
    c.addEventListener('keydown', (e) => { const s = { ArrowLeft: [-9, 0], ArrowRight: [9, 0], ArrowUp: [0, 7], ArrowDown: [0, -7] }[e.key]; if (s) { e.preventDefault(); this.turn(this.lat + s[1], this.lon + s[0], this.zoom, 260); } else if (e.key === '+' || e.key === '=') { this.touch(); scale(1.35); } else if (e.key === '-') { this.touch(); scale(1 / 1.35); } else if (e.key === 'Enter') { e.preventDefault(); this.onTap(this.cx, this.cy); } });
  }

  /** The place under a point of the screen. */
  placeAt(x, y) { return unproject((x - this.cx) / this.r, (y - this.cy) / this.r, this.lat, this.lon); }
}
