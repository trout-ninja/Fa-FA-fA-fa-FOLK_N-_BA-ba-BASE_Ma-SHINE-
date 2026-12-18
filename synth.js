// synth.js: every drum sound is computed here from oscillators, resonators and noise. No samples.
// SYN.render(lane, variant, {sr, tune, decay, seed}) returns [left] or [left, right] as Float32Arrays.
(function (root) {
'use strict';
const TAU = Math.PI * 2;
function rng(seed) { let s = (seed * 7919 + 13) >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------- building blocks ----------
const buf = (P, s) => new Float32Array(Math.ceil(P.sr * Math.min(8, s)));
function filt(x, P, type, f, q = 0.707, db = 0) {           // RBJ biquad, in place
  f = Math.min(f, P.sr * 0.46);
  const w = TAU * f / P.sr, c = Math.cos(w), a = Math.sin(w) / (2 * q), A = Math.pow(10, db / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else if (type === 'bp') { b0 = a; b1 = 0; b2 = -a; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else { b0 = 1 + a * A; b1 = -2 * c; b2 = 1 - a * A; a0 = 1 + a / A; a1 = -2 * c; a2 = 1 - a / A; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  return x;
}
function noise(P, len, dec, o = {}) {                        // filtered noise burst
  const n = buf(P, len), sr = P.sr, at = o.at || 0.0006, st = Math.floor((o.t || 0) * sr), hold = o.hold || 0;
  for (let i = st; i < n.length; i++) { const t = (i - st) / sr; n[i] = (P.r() * 2 - 1) * (1 - Math.exp(-t / at)) * (t < hold ? 1 : Math.exp(-(t - hold) / dec)); }
  if (o.hp) filt(n, P, 'hp', o.hp, o.hq || 0.707);
  if (o.bp) filt(n, P, 'bp', o.bp, o.q || 1);
  if (o.lp) filt(n, P, 'lp', o.lp, 0.707);
  return n;
}
function mix(out, x, g = 1) { const n = Math.min(out.length, x.length); for (let i = 0; i < n; i++) out[i] += x[i] * g; return out; }
function ring(out, P, list, t0 = 0, g = 1) {                 // decaying partials: [hz, amp, decay seconds]
  const sr = P.sr, st = Math.floor(t0 * sr);
  for (const [f, a, d] of list) {
    if (f > sr * 0.45) continue;
    const w = TAU * f / sr, r = Math.exp(-1 / (d * sr)), k = 2 * r * Math.cos(w), r2 = r * r;
    let y1 = 0, y2 = -a * g * Math.sin(w) / r;             // starts at zero crossing, so no click
    const end = Math.min(out.length, st + Math.ceil(d * sr * 8));
    for (let i = st; i < end; i++) { const y = k * y1 - r2 * y2; y2 = y1; y1 = y; out[i] += y; }
  }
  return out;
}
function sweep(out, P, o) {                                  // sine whose pitch falls from f1 to f0
  const sr = P.sr; let ph = o.ph || 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, f = o.f0 + (o.f1 - o.f0) * Math.exp(-t / o.tp);
    out[i] += Math.sin(TAU * ph) * (o.a || 1) * Math.exp(-t / o.dec) * (1 - Math.exp(-t / (o.at || 0.0007)));
    ph += f / sr;
  }
  return out;
}
function skin(out, P, f0, dec, list, drop, dropT, g = 1) {   // drum head: partials that share one pitch drop
  const sr = P.sr, n = out.length, ph = list.map(() => 0), env = new Float32Array(n);
  for (let i = 0; i < n; i++) env[i] = (1 + drop * Math.exp(-i / sr / dropT)) / sr;
  list.forEach(([ratio, amp, dk], j) => {
    const d = dec * dk, f = f0 * ratio, end = Math.min(n, Math.ceil(d * sr * 9)); let p = 0;
    if (f > sr * 0.45) return;
    for (let i = 0; i < end; i++) { const t = i / sr; out[i] += g * amp * Math.sin(TAU * p) * Math.exp(-t / d) * (1 - Math.exp(-t / 0.0012)); p += f * env[i]; }
  });
  return out;
}
function drive(x, k) { const m = Math.tanh(k); for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) / m; return x; }
function dust(x, P, lp) {                                    // an old sampler: fewer samples, fewer bits, dull top
  const h = Math.max(1, Math.round(P.sr / 11500)); let m = 1e-6; for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < x.length; i += h) { const v = Math.round(x[i] / m * 46) / 46 * m; for (let j = i; j < i + h && j < x.length; j++) x[j] = v; }
  return filt(x, P, 'lp', lp);
}
function metal(P, len, k, fs = [205.3, 304.4, 369.6, 522.7, 540, 800]) { // six clashing square waves
  const n = buf(P, len), ph = fs.map(() => P.r()), inc = fs.map(f => f * k / P.sr);
  for (let i = 0; i < n.length; i++) { let s = 0; for (let j = 0; j < fs.length; j++) { s += ph[j] < 0.5 ? 1 : -1; ph[j] += inc[j]; if (ph[j] >= 1) ph[j] -= 1; } n[i] = s / fs.length; }
  return n;
}
function env(x, P, fn) { for (let i = 0; i < x.length; i++) x[i] *= fn(i / P.sr); return x; }
function cloud(P, n, lo, hi, dlo, dhi) { const a = []; for (let i = 0; i < n; i++) { const u = P.r(), f = lo * Math.pow(hi / lo, u); a.push([f * P.k, (0.4 + 0.6 * P.r()) / Math.sqrt(n), (dhi + (dlo - dhi) * u) * (0.7 + 0.6 * P.r()) * P.d]); } return a; }

const HEAD = [[1, 1, 1], [1.593, .42, .62], [2.136, .26, .45], [2.296, .2, .4], [2.653, .13, .33], [2.918, .1, .28], [3.5, .06, .2]];
const TIMP = [[1, 1, 1], [1.504, .62, .8], [1.742, .16, .4], [2, .4, .62], [2.245, .1, .35], [2.494, .22, .5], [2.979, .12, .4]];

// ---------- voices ----------
const V = {
  kick(P, v) {
    const o = [
      { f0: 50, f1: 190, tp: .020, dec: .20, ck: .35, cf: 3400, k: 1.6, body: .22 },
      { f0: 54, f1: 290, tp: .017, dec: .17, ck: .55, cf: 5200, k: 2.4 },
      { f0: 45, f1: 120, tp: .035, dec: .52, ck: .12, cf: 2400, k: 1.5 },
      { f0: 52, f1: 120, tp: .030, dec: .16, ck: .10, cf: 900, k: 1.3, body: .3 },
      { f0: 38, f1: 150, tp: .045, dec: .95, ck: .22, cf: 3000, k: 2.6 },
      { f0: 60, f1: 250, tp: .011, dec: .085, ck: .5, cf: 4400, k: 1.8, body: .18 },
      { f0: 49, f1: 340, tp: .024, dec: .30, ck: .3, cf: 6500, k: 2.1 },
      { f0: 56, f1: 175, tp: .026, dec: .18, ck: .5, cf: 1900, k: 3, body: .3, dust: 1 },
      { f0: 46, f1: 260, tp: .032, dec: .42, ck: .45, cf: 5200, k: 7 }][v];
    const x = buf(P, o.dec * P.d * 7 + .05);
    sweep(x, P, { f0: o.f0 * P.k, f1: o.f1 * P.k, tp: o.tp, dec: o.dec * P.d });
    if (o.body) ring(x, P, [[o.f0 * 1.62 * P.k, o.body, .07 * P.d], [o.f0 * 2.4 * P.k, o.body * .6, .045 * P.d]]);
    mix(x, noise(P, .06, .0045, { lp: o.cf, hp: 60 }), o.ck * 2.2); drive(x, o.k);
    return o.dust ? dust(x, P, 3800) : x;
  },
  funeral(P, v) {
    const o = [
      { f0: 58, dec: .40, up: .75, mal: .55, mf: 260, k: 1.8 },
      { f0: 46, dec: 1.25, up: 1.0, mal: .5, mf: 340, k: 1.9 },
      { f0: 92, dec: .42, up: 1.5, mal: .5, mf: 900, k: 1.5 },
      { f0: 98, dec: 1.15, up: 1.0, mal: .3, mf: 420, k: 1.3, t: 1 }][v];
    const x = buf(P, o.dec * P.d * 6.5 + .1), L = (o.t ? TIMP : HEAD).map(([r, a, d], i) => [r, i ? a * o.up : a, d]);
    skin(x, P, o.f0 * P.k, o.dec * P.d, L, o.t ? .015 : .10, .05);
    mix(x, noise(P, .25, .028, { lp: o.mf, at: .003 }), o.mal * 5);
    if (v === 0) mix(x, noise(P, .12, .02, { bp: 700, q: .6, at: .004 }), .5);   // cloth over the head
    return drive(x, o.k);
  },
  stomp(P, v) {
    const one = (x, t, g, j) => { ring(x, P, [[62 * P.k * j, 1.1, .075 * P.d], [104 * P.k * j, .6, .05 * P.d], [171 * P.k * j, v === 1 ? .7 : .25, .045 * P.d], [263 * P.k * j, v === 1 ? .5 : .12, .035 * P.d], [390 * P.k * j, v === 1 ? .22 : .05, .025 * P.d]], t, g); mix(x, noise(P, t + .2, .014 * P.d, { t, lp: 900 }), 1.5 * g); mix(x, noise(P, t + .1, .003, { t: t + .004, bp: 2400, q: .8 }), .5 * g); };
    const x = buf(P, .75 * P.d + .2);
    if (v === 2) for (let i = 0; i < 9; i++) one(x, i ? P.r() * .05 : .004, .3 + .25 * P.r(), .8 + P.r() * .5); else one(x, 0, 1, 1);
    return drive(x, 1.6);
  },
  snare(P, v) {
    const o = [
      { f: 196, td: .075, nd: .105, hp: 1500, pk: 4800, n: .85, t: .75 },
      { f: 162, td: .13, nd: .165, hp: 700, pk: 3200, n: .75, t: .95 },
      { f: 180, td: .085, nd: .12, hp: 1900, pk: 6500, n: .7, t: .7 },
      { f: 210, td: .04, nd: .10, hp: 900, pk: 3800, n: .9, t: .12, at: .013 },
      { f: 262, td: .05, nd: .17, hp: 2300, pk: 5600, n: .95, t: .6 },
      { f: 296, td: .05, nd: .08, hp: 2600, pk: 6900, n: .8, t: .85 },
      { f: 208, td: .15, nd: .12, hp: 1400, pk: 4300, n: .55, t: 1, ring: 1 },
      { f: 176, td: .10, nd: .014, hold: .15, hp: 600, pk: 3000, n: .8, t: .85 },
      { f: 188, td: .09, nd: .11, hp: 900, pk: 3300, n: .85, t: .8, dust: 1 },
      { f: 172, td: .09, nd: .10, hp: 1700, pk: 4200, n: .75, t: .7, loose: 1 }][v];
    const x = buf(P, ((o.hold || 0) + Math.max(o.nd, o.ring ? .2 : 0) * 7 + (o.loose ? .35 : 0)) * P.d + .05), k = P.k;
    skin(x, P, o.f * k, o.td * P.d, [[1, 1, 1], [1.77, .6, .7], [2.6, .22, .4]], .16, .016, o.t);
    const n = noise(P, ((o.hold || 0) + o.nd * 7) * P.d, o.nd * P.d, { hp: o.hp * Math.sqrt(k), at: o.at, hold: (o.hold || 0) * P.d });
    filt(n, P, 'pk', o.pk * Math.sqrt(k), .8, 5); mix(x, n, o.n * .75);
    if (!o.at) mix(x, noise(P, .03, .0035, { hp: 2500 }), .7);
    if (v === 4) mix(x, noise(P, .3, .05 * P.d, { t: .021, hp: 3000 }), .4);      // wires rattling back
    if (o.ring) ring(x, P, [[o.f * 1.47 * k, .3, .20 * P.d], [o.f * 2.33 * k, .22, .15 * P.d], [o.f * 3.16 * k, .12, .09 * P.d]]);
    if (o.loose) for (let i = 0; i < 7; i++) mix(x, noise(P, (.06 + i * .045) * P.d + .06, .012 * P.d, { t: (.03 + i * .043 + P.r() * .012) * P.d, hp: 2600 }), .42 * Math.exp(-i * .42));
    drive(x, 1.5); return o.dust ? dust(x, P, 5200) : x;
  },
  rim(P, v) {
    const x = buf(P, .3 * P.d + .1), k = P.k;
    if (v === 0) { ring(x, P, [[430 * k, .55, .014 * P.d], [1690 * k, 1, .020 * P.d], [2740 * k, .45, .011 * P.d]]); mix(x, noise(P, .03, .002, { bp: 3000, q: .7 }), 1); }
    else if (v === 1) { ring(x, P, [[225 * k, .6, .06 * P.d], [820 * k, .8, .035 * P.d], [1760 * k, .8, .028 * P.d], [3150 * k, .4, .015 * P.d]]); mix(x, noise(P, .3, .05 * P.d, { hp: 1800 }), .6); }
    else { ring(x, P, [[2250 * k, 1, .012 * P.d], [3900 * k, .6, .009 * P.d], [5600 * k, .25, .006 * P.d]]); mix(x, noise(P, .02, .0012, { hp: 3000 }), .7); }
    return drive(x, 1.5);
  },
  clap(P, v) {
    const x = buf(P, (v === 1 ? 1.1 : .7) * P.d + .1), k = P.k;
    if (v === 2) { for (let i = 0; i < 14; i++) mix(x, noise(P, .3 * P.d + .06, (.012 + .022 * P.r()) * P.d, { t: P.r() * P.r() * .055, bp: (850 + 1300 * P.r()) * k, q: 1.1 }), .55 + .5 * P.r()); return x; }
    const tail = [.062, .125, 0, .026][v] * P.d, gaps = [[0, .011, .0205], [0, .010, .0201, .030], 0, [0, .009]][v];
    gaps.forEach((t, i) => mix(x, noise(P, t + .06, .0045, { t }), i ? .9 : .7));
    mix(x, noise(P, x.length / P.sr, tail, { t: gaps[gaps.length - 1] + .004 }), .62);
    filt(x, P, 'hp', 480 * k); filt(x, P, 'pk', 1250 * k, 1.1, 11); filt(x, P, 'lp', 8500);
    return x;
  },
  snap(P, v) {
    const one = (x, t, g, j) => { mix(x, noise(P, t + .03, .004, { t, bp: 3800, q: .8, at: .003 }), .25 * g); ring(x, P, [[1480 * P.k * j, .7, .007 * P.d], [2350 * P.k * j, 1, .008 * P.d], [3600 * P.k * j, .4, .004 * P.d]], t + .012, g); mix(x, noise(P, t + .25 * P.d, [.017, .035, .015, .012][v] * P.d, { t: t + .012, bp: [2300, 1700, 2300, 2100][v] * P.k * j, q: 1.6 }), 1.7 * g); };
    const x = buf(P, .35 * P.d + .1);
    if (v === 2) for (let i = 0; i < 9; i++) one(x, P.r() * P.r() * .05, .35 + .3 * P.r(), .8 + .45 * P.r()); else one(x, 0, 1, 1);
    if (v === 3) filt(x, P, 'lp', 3200);
    return x;
  },
  hat(P, v, base) {                                          // shared by closed, open and pedal hats
    const o = [
      { m: .55, n: .6, hp: 7800, d: 1 }, { m: .25, n: .9, hp: 9300, d: .85 }, { m: 1, n: .08, hp: 7000, d: 1.25 },
      { m: .6, n: .5, hp: 4200, lp: 8800, d: 1.15 }, { m: .5, n: .8, hp: 6200, d: 1.9, rip: 1 }, { m: 1, n: .35, hp: 2600, d: 1.3, cr: 1 }][v];
    const dec = base * o.d * P.d, len = dec * 7 + .02, x = buf(P, len), m = metal(P, len, 1.35 * P.k, o.cr ? [317, 465, 611, 787, 1123, 1499] : undefined);
    if (o.cr) env(m, P, t => Math.sin(TAU * 1870 * P.k * t) * 1.4);
    filt(m, P, 'hp', o.hp * Math.sqrt(P.k)); filt(m, P, 'hp', o.hp * .8 * Math.sqrt(P.k)); mix(x, m, o.m * 1.6);
    mix(x, noise(P, len, 9, { hp: o.hp * Math.sqrt(P.k) }), o.n * .55);
    if (o.lp) filt(x, P, 'lp', o.lp);
    let g = 1, c = 0;
    return env(x, P, t => { if (o.rip && --c < 0) { g = .55 + .9 * P.r(); c = P.sr * .004; } return g * (1 - Math.exp(-t / .0005)) * (.45 * Math.exp(-t / (dec * .28)) + .55 * Math.exp(-t / dec)); });
  },
  chat(P, v) { return V.hat(P, v, .034); },
  ohat(P, v) { return V.hat(P, v, .27); },
  phat(P, v) {
    const x = buf(P, (v === 2 ? 2.4 : .5) * P.d + .05);
    mix(x, env(V.hat(P, 3, .05), P, t => 1 - Math.exp(-t / .004)), v === 1 ? .6 : 1);
    mix(x, noise(P, .05, .006, { bp: 1500, q: .8, at: .002 }), v === 1 ? .9 : .5);
    if (v === 1) filt(x, P, 'lp', 5200);
    if (v === 2) mix(x, env(V.hat(P, 0, .34), P, t => 1 - Math.exp(-t / .02)), .8);
    return x;
  },
  crash(P, v) {
    const o = [{ lo: 900, hi: 13000, d: 1.05, hp: 3600, n: .8 }, { lo: 420, hi: 8000, d: 1.5, hp: 1500, lp: 7500, n: .7 }, { lo: 1800, hi: 14000, d: .26, hp: 5200, n: .85 }, { lo: 600, hi: 9000, d: .55, hp: 1300, n: .8, k: 3.2 }][v];
    const len = o.d * P.d * 5 + .2, x = buf(P, len);
    ring(x, P, cloud(P, 44, o.lo, o.hi, o.d * .3, o.d));
    mix(x, env(noise(P, len, 99, { hp: o.hp * Math.sqrt(P.k) }), P, t => .75 * Math.exp(-t / (.11 * P.d)) + .4 * Math.exp(-t / (o.d * .62 * P.d))), o.n);
    if (o.lp) filt(x, P, 'lp', o.lp);
    if (o.k) drive(x, o.k);
    return env(x, P, t => 1 - Math.exp(-t / .0018));
  },
  ride(P, v) {
    const len = [3, 2.6, 4][v] * P.d + .1, x = buf(P, len), k = P.k;
    if (v === 1) ring(x, P, [[812, .8, .7], [1248, .9, .62], [1835, .7, .5], [2470, .6, .42], [3340, .45, .32], [4260, .35, .25], [5410, .25, .2]].map(([f, a, d]) => [f * k, a * .5, d * P.d]));
    else ring(x, P, cloud(P, 18, 2300, 10500, .25, v === 2 ? 1 : .75), 0, v === 2 ? .7 : 1);
    mix(x, noise(P, .03, .0028, { bp: 6200, q: .7 }), v === 2 ? .5 : 1.1);
    mix(x, env(noise(P, len, 99, { hp: 5200 }), P, t => (1 - Math.exp(-t / .006)) * Math.exp(-t / ((v === 2 ? .95 : .5) * P.d))), [.07, .05, .26][v]);
    return x;
  },
  tamb(P, v) {
    const x = buf(P, [.6, .5, 1.5, .75][v] * P.d + .15), jd = [.045, .03, .16, .03][v];
    const jingle = (t, g) => { const L = []; for (let i = 0; i < 4; i++) L.push([(4700 + 8300 * P.r()) * P.k, .5 + .5 * P.r(), jd * (.5 + P.r()) * P.d]); ring(x, P, L, t, g * .3); };
    const times = v === 3 ? Array.from({ length: 11 }, (_, i) => [i * .043 + P.r() * .006, i % 2 ? .5 : .8]) : v === 1 ? [[.0, .25], [.018, .4], [.032, .9], [.041, .7], [.055, .4], [.07, .25]] : [[0, 1], [.004, .8], [.013, .6], [.024, .55], [.039, .35], [.057, .22]];
    for (const [t, g] of times) { jingle(t, g); jingle(t + .002, g * .8); mix(x, noise(P, t + .12, .012 * P.d, { t, hp: 6800, at: v === 1 ? .004 : .0008 }), g * .4); }
    if (v === 0) ring(x, P, [[238 * P.k, .5, .035 * P.d], [410 * P.k, .25, .02 * P.d]]);
    return x;
  },
  maracas(P, v) {
    const x = buf(P, .55 * P.d + .08), k = Math.sqrt(P.k);
    if (v === 0) mix(x, noise(P, .3 * P.d, .019 * P.d, { hp: 5200 * k, at: .0035 }));
    if (v === 1) mix(x, filt(noise(P, .45 * P.d, .036 * P.d, { hp: 4200 * k, at: .012 }), P, 'pk', 7200 * k, 1, 6));
    if (v === 2) { let g = 0; for (let i = 0; i < 34; i++) { const t = P.r() * .085 * P.d; g = Math.exp(-Math.pow((t / P.d - .035) / .03, 2)); ring(x, P, [[(3600 + 5200 * P.r()) * k, g * .5, .0022]], t); } mix(x, noise(P, .3 * P.d, .03 * P.d, { hp: 5000 * k, at: .015 }), .35); }
    if (v === 3) { mix(x, noise(P, .12, .014, { hp: 5000 * k, at: .006 }), .45); mix(x, noise(P, .45 * P.d, .026 * P.d, { t: .062, hp: 4800 * k, at: .005 })); }
    return x;
  },
  cowbell(P, v) {
    const [a, b, d, bp] = [[540, 800, .17, 1900], [365, 548, .22, 1400], [812, 1204, .12, 2800], [540, 800, .035, 1700]][v], k = P.k;
    const x = metal(P, d * P.d * 7 + .05, k, [a, b]); filt(x, P, 'bp', bp * k, .55); filt(x, P, 'hp', a * k * .8);
    return drive(env(x, P, t => (1 - Math.exp(-t / .0004)) * (.6 * Math.exp(-t / .012) + .55 * Math.exp(-t / (d * P.d)))), 1.6);
  },
  block(P, v) {
    const [f, d, r2, g2] = [[1240, .026, 2.63, .4], [760, .036, 2.55, .42], [505, .062, 2.9, .22], [2480, .034, 2.2, .12], [295, .13, 2.7, .35]][v], x = buf(P, d * P.d * 8 + .05), k = P.k;
    skin(x, P, f * k, d * P.d, [[1, 1, 1], [r2, g2, .35], [4.3, .12, .2]], v === 2 ? .07 : .015, .012);
    mix(x, noise(P, .02, .0016, { bp: Math.min(9000, f * 2.4), q: .7 }), v === 4 ? .25 : .5);
    return drive(x, 1.3);
  },
  tom(P, v, f0) {
    const o = [{ d: .23, dr: .28, t: .045, c: .35 }, { d: .085, dr: .18, t: .03, c: .5 }, { d: .30, dr: .55, t: .07, c: .3, m: 1.55 }, { d: .34, dr: .35, t: .05, c: .05, pure: 1 }][v];
    const x = buf(P, o.d * P.d * 7 + .05);
    skin(x, P, f0 * (o.m || 1) * P.k, o.d * P.d, o.pure ? [[1, 1, 1]] : HEAD, o.dr, o.t);
    mix(x, noise(P, .06, .006, { lp: 3800 }), o.c);
    return drive(x, 1.5);
  },
  htom(P, v) { return V.tom(P, v, 158); },
  ltom(P, v) { return V.tom(P, v, 90); },
  hand(P, v) {
    const x = buf(P, [1.1, .4, .3, .6, .8][v] * P.d + .05), k = P.k;
    if (v === 0) { skin(x, P, 208 * k, .14 * P.d, HEAD, .05, .02); mix(x, noise(P, .05, .004, { bp: 1600, q: .7 }), .7); }
    if (v === 1) { ring(x, P, [[335 * k, .4, .03 * P.d], [790 * k, .7, .024 * P.d], [1530 * k, .55, .018 * P.d], [2600 * k, .3, .012 * P.d]]); mix(x, noise(P, .2, .014 * P.d, { bp: 2400, q: .6 }), 1.3); }
    if (v === 2) { skin(x, P, 228 * k, .035 * P.d, HEAD, .03, .01); mix(x, noise(P, .05, .005, { lp: 1400 }), .8); }
    if (v === 3) { skin(x, P, 405 * k, .065 * P.d, HEAD, .06, .012); mix(x, noise(P, .04, .003, { bp: 3000, q: .7 }), .7); }
    if (v === 4) { skin(x, P, 82 * k, .085 * P.d, [[1, 1, 1], [1.9, .4, .6], [3.3, .2, .4]], .35, .02); mix(x, noise(P, .2, .032 * P.d, { hp: 2400, lp: 7000 }), .3); mix(x, noise(P, .05, .005, { bp: 900, q: .7 }), .7); }
    return drive(x, 1.4);
  },
  bell(P, v) {
    const k = P.k, d = P.d, L = [
      [[1318, .16, 1.7], [2763, .5, 2.1], [4210, .62, 1.6], [5893, .5, 1.1], [7821, .35, .7], [10120, .2, .4]],
      [[3105, .7, 1.2], [3121, .6, 1.1], [6230, .4, .6], [8740, .25, .35]],
      [[110, .34, 3.2], [220, .62, 2.2], [262, .55, 1.9], [331, .28, 1.2], [440, .66, 1.4], [553, .22, .7], [664, .24, .6], [922, .16, .35], [1230, .1, .22]],
      [[1046, .9, 1.1], [2884, .42, .5], [5650, .2, .18]]][v], x = buf(P, [4.5, 3.2, 7, 3][v] * d);
    ring(x, P, L.map(([f, a, t]) => [f * k, a, t * d])); mix(x, noise(P, .03, .0016, { bp: v === 2 ? 1800 : 6000, q: .7 }), .35);
    return x;
  },
  spoons(P, v) {                                             // two spoons back to back: bright metal, stopped short by the hand, with a thigh under some of the hits
    const x = buf(P, [.42, .46, .62, .62][v] * P.d + .12), k = P.k;
    const clack = (t, g, j, leg) => {
      j *= k * (.985 + .03 * P.r()); const d = P.d * (.85 + .3 * P.r());
      ring(x, P, [[1790 * j, .34, .011 * d], [3080 * j, 1, .021 * d], [4630 * j, .78, .017 * d], [6240 * j, .5, .012 * d], [8710 * j, .28, .007 * d]], t, g * .62);
      ring(x, P, [[3165 * j, .55, .016 * d], [4790 * j, .4, .012 * d]], t + .0011, g * .5);               // the second bowl lands just after the first
      mix(x, noise(P, t + .03, .0011, { t, hp: 2600, at: .0002 }), g * .9);
      mix(x, noise(P, t + .06, .006 * P.d, { t, bp: 1080 * k, q: 1.4 }), g * .8);                          // the air cupped between them
      if (leg) { ring(x, P, [[168 * k, .42, .02 * P.d], [262 * k, .3, .015 * P.d]], t, g * leg); mix(x, noise(P, t + .08, .006, { t, lp: 900 }), g * leg * .8); }
    };
    if (v === 0) clack(0, 1, 1, .5);
    if (v === 1) { clack(0, .62, .97, .7); clack(.072, 1, 1.03, 0); }
    if (v === 2) [[0, .7, .97, .8], [.064, .5, 1.04, 0], [.128, .72, .97, .8], [.192, .52, 1.04, 0], [.256, 1, .98, .9]].forEach(a => clack(...a));
    if (v === 3) { let t = 0; [.42, .5, .58, .68, 1].forEach((g, i) => { clack(t, g, .94 + i * .035, i === 4 ? .6 : 0); t += [.046, .041, .036, .044][i] || 0; }); }
    return drive(x, 1.25);
  },
  wash(P, v) {                                               // a washboard: thimbles dragged over tin ribs, inside a wooden frame
    const x = buf(P, [.42, .42, .3, .46][v] * P.d + .1), k = P.k;
    const rib = (t, g, b) => { const j = k * (.96 + .08 * P.r()); ring(x, P, [[2280 * j * b, .5, .0042], [3710 * j * b, .8, .0036], [5460 * j * b, .6, .0027], [7600 * j * b, .35, .0018]], t, g); mix(x, noise(P, t + .012, .0016, { t, hp: 3400, at: .0002 }), g * .55); };
    const drag = (t0, len, n, up, g) => { for (let i = 0; i < n; i++) { const u = i / (n - 1), e = Math.sin(Math.PI * Math.pow(u, .62) * .94 + .12); rib(t0 + len * (u + .12 * u * (1 - u)) + P.r() * .0012, g * (.28 + .72 * e) * (.8 + .4 * P.r()), up ? .9 + .24 * u : 1.12 - .24 * u); } ring(x, P, [[318 * k, .18, .03 * P.d], [742 * k, .2, .022 * P.d]], t0 + len * .35, g * .5); };
    if (v === 0) drag(0, .115 * P.d, 21, false, .6);
    if (v === 1) drag(0, .092 * P.d, 18, true, .6);
    if (v === 2) { ring(x, P, [[312 * k, .24, .026 * P.d], [745 * k, .16, .018 * P.d], [1480 * k, .42, .015 * P.d], [2460 * k, .95, .017 * P.d], [4030 * k, .8, .012 * P.d], [6100 * k, .4, .007 * P.d]]); mix(x, noise(P, .03, .0016, { hp: 2400 }), .7); }
    if (v === 3) { drag(0, .07 * P.d, 13, false, .62); drag(.118 * P.d, .055 * P.d, 11, true, .46); }
    return drive(x, 1.5);
  },
  bones(P, v) {                                              // rhythm bones: two dry, hollow sticks held between the fingers
    const x = buf(P, [.2, .34, .6, .24][v] * P.d + .08), k = P.k * (v === 3 ? .7 : 1);
    const click = (t, g, j) => { j *= k * (.98 + .04 * P.r()); ring(x, P, [[905 * j, .42, .012 * P.d], [1395 * j, 1, .0125 * P.d], [2240 * j, .62, .0085 * P.d], [3560 * j, .3, .005 * P.d]], t, g); mix(x, noise(P, t + .015, .0014, { t, bp: 3100, q: .7 }), g * .75); };
    if (v === 0 || v === 3) click(0, 1, 1);
    if (v === 1) [[0, .7, .98], [.058, .55, 1.05], [.116, 1, 1]].forEach(a => click(...a));
    if (v === 2) { let t = 0; for (let i = 0; i < 9; i++) { click(t, i === 8 ? 1 : .45 + .3 * (i % 2 ? .3 : 1) * (.8 + .4 * P.r()), i % 2 ? 1.05 : .98); t += .0425 + P.r() * .003; } }
    return drive(x, 1.35);
  },
  laser(P, v) {
    const [f0, f1, tp, dec] = [[110, 3400, .042, .085], [38, 900, .16, .28], [2600, 120, .16, .13], [880, 1800, .012, .04]][v], x = buf(P, dec * P.d * 7 + .03);
    sweep(x, P, { f0: f0 * P.k, f1: f1 * P.k, tp: tp * P.d, dec: dec * P.d, at: .0012 });
    return drive(x, 2.2);
  }
};

// lane id, name, sounds (syn: borrows another lane's sounds, def: which one it starts on), default level / pan / reverb, loudness trim, and the pitch the tuner shows
const HATS = ['Tight', 'Crisp', 'Analog', 'Dark', 'Sizzle', 'Trash'];
const BASE = [
  { id: 'kick', name: 'Kick 1', vars: ['Studio', 'Punch', 'Deep', 'Felt', 'Boom', 'Tight', 'Club', 'Dusty', 'Distorted'], vol: .9, pan: 0, verb: .04, lvl: 1, hz: [50, 54, 45, 52, 38, 60, 49, 56, 46] },
  { id: 'kick2', name: 'Kick 2', syn: 'kick', def: 2, vars: ['Studio', 'Punch', 'Deep', 'Felt', 'Boom', 'Tight', 'Club', 'Dusty', 'Distorted'], vol: .9, pan: 0, verb: .04, lvl: 1, hz: [50, 54, 45, 52, 38, 60, 49, 56, 46] },
  { id: 'funeral', name: 'Funeral', vars: ['Muffled', 'Long boom', 'Field', 'Timpani'], vol: .85, pan: 0, verb: .35, lvl: 1, hz: [58, 46, 92, 98] },
  { id: 'snare', name: 'Snare 1', vars: ['Crisp', 'Fat', 'Analog', 'Brush', 'Marching', 'Piccolo', 'Ringy', 'Gated', 'Dusty', 'Loose'], vol: .75, pan: 0, verb: .16, lvl: .85, takes: 2, hz: [196, 162, 180, 210, 262, 296, 208, 176, 188, 172] },
  { id: 'snare2', name: 'Snare 2', syn: 'snare', def: 1, vars: ['Crisp', 'Fat', 'Analog', 'Brush', 'Marching', 'Piccolo', 'Ringy', 'Gated', 'Dusty', 'Loose'], vol: .75, pan: 0, verb: .16, lvl: .85, takes: 2, hz: [196, 162, 180, 210, 262, 296, 208, 176, 188, 172] },
  { id: 'snare3', name: 'Snare 3', syn: 'snare', def: 3, vars: ['Crisp', 'Fat', 'Analog', 'Brush', 'Marching', 'Piccolo', 'Ringy', 'Gated', 'Dusty', 'Loose'], vol: .75, pan: 0, verb: .16, lvl: .85, takes: 2, hz: [196, 162, 180, 210, 262, 296, 208, 176, 188, 172] },
  { id: 'rim', name: 'Side stick', vars: ['Cross-stick', 'Rimshot', 'Sticks'], vol: .7, pan: .1, verb: .14, lvl: .6 },
  { id: 'chat', name: 'Closed hat', vars: HATS, vol: .6, pan: .18, verb: .05, lvl: .6, takes: 2 },
  { id: 'ohat', name: 'Open hat', vars: HATS, vol: .55, pan: .18, verb: .08, lvl: .45 },
  { id: 'phat', name: 'Pedal hat', vars: ['Chick', 'Soft', 'Splash'], vol: .6, pan: .18, verb: .05, lvl: .45 },
  { id: 'crash', name: 'Crash', vars: ['Bright', 'Dark', 'Splash', 'China'], vol: .6, pan: -.25, verb: .18, lvl: .6, st: 1 },
  { id: 'ride', name: 'Ride', vars: ['Ping', 'Bell', 'Wash'], vol: .55, pan: -.3, verb: .1, lvl: .5, st: 1 },
  { id: 'maracas', pre: .006, name: 'Maracas', vars: ['Maraca', 'Egg shaker', 'Cabasa', 'Double'], vol: .6, pan: -.35, verb: .08, lvl: .4, takes: 2 },
  { id: 'tamb', name: 'Tambourine', vars: ['Hit', 'Shake', 'Ring', 'Roll'], vol: .6, pan: .35, verb: .14, lvl: .45, st: 1 },
  { id: 'cowbell', name: 'Cowbell', vars: ['Classic', 'Big', 'Small', 'Muted'], vol: .55, pan: .25, verb: .1, lvl: .5, hz: [540, 365, 812, 540] },
  { id: 'block', name: 'Wood block', vars: ['High', 'Low', 'Temple', 'Claves', 'Log drum'], vol: .65, pan: -.2, verb: .16, lvl: .6, hz: [1240, 760, 505, 2480, 295] },
  { id: 'clap', pre: .008, name: 'Claps', vars: ['Studio', 'Analog', 'Crowd', 'Tight'], vol: .7, pan: 0, verb: .2, lvl: .7, takes: 2, st: 1 },
  { id: 'snap', pre: .012, name: 'Snaps', vars: ['Dry', 'Fat', 'Crowd', 'Soft'], vol: .65, pan: -.08, verb: .22, lvl: .55, takes: 2, st: 1 },
  { id: 'stomp', name: 'Stomp', vars: ['Boot', 'Wood floor', 'Crowd'], vol: .85, pan: 0, verb: .12, lvl: 1 },
  { id: 'spoons', name: 'Spoons', vars: ['Clack', 'Double', 'Knee roll', 'Finger rake'], vol: .62, pan: .16, verb: .12, lvl: .62, takes: 2 },
  { id: 'wash', name: 'Washboard', vars: ['Down', 'Up', 'Thimble tap', 'Down and up'], vol: .6, pan: -.18, verb: .08, lvl: .52, takes: 2 },
  { id: 'bones', name: 'Bones', vars: ['Click', 'Triplet', 'Long roll', 'Low pair'], vol: .62, pan: .24, verb: .12, lvl: .6, takes: 2 },
  { id: 'htom', name: 'High tom', vars: ['Round', 'Dead', 'Roto', 'Analog'], vol: .75, pan: .22, verb: .14, lvl: .85, hz: [158, 158, 245, 158] },
  { id: 'ltom', name: 'Low tom', vars: ['Round', 'Dead', 'Roto', 'Analog'], vol: .8, pan: -.22, verb: .14, lvl: .9, hz: [90, 90, 140, 90] },
  { id: 'hand', name: 'Hand drum', vars: ['Conga', 'Slap', 'Muted', 'Bongo', 'Cajon'], vol: .7, pan: .15, verb: .12, lvl: .75, hz: [208, 335, 228, 405, 82] },
  { id: 'bell', name: 'Bell', vars: ['Triangle', 'Finger cymbal', 'Tolling bell', 'Chime'], vol: .5, pan: -.12, verb: .3, lvl: .45, hz: [1318, 3105, 220, 1046] },
  { id: 'laser', name: 'Laser', vars: ['Pew', 'Drop', 'Rise', 'Blip'], vol: .5, pan: 0, verb: .15, lvl: .55 }
];

// every voice comes as a pair: the second starts on a different sound and sits on the other side
const PAIR = { funeral: 1, rim: 1, chat: 3, ohat: 4, phat: 2, crash: 1, ride: 1, maracas: 1, tamb: 1, cowbell: 1, block: 1, clap: 2, snap: 1, stomp: 1, spoons: 1, wash: 1, bones: 1, htom: 2, ltom: 3, hand: 3, bell: 2, laser: 1 };
const LANES = BASE.flatMap(l => PAIR[l.id] === undefined ? [l] : [{ ...l, name: l.name + ' 1' }, { ...l, id: l.id + '2', name: l.name + ' 2', syn: l.id, def: PAIR[l.id], pan: -l.pan }]);

function finish(x, sr, lvl) {
  let pk = 0, end = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > pk) pk = a; }
  if (!(pk > 0)) return x;
  const g = lvl * .9 / pk; for (let i = 0; i < x.length; i++) { x[i] *= g; if (Math.abs(x[i]) > .0004) end = i; }
  const n = Math.min(x.length, end + Math.ceil(sr * .01)), y = x.slice(0, n), f = Math.min(n, Math.ceil(sr * .008));
  for (let i = 0; i < f; i++) y[n - 1 - i] *= i / f;
  return y;
}
function render(id, v, o = {}) {
  const lane = LANES.find(l => l.id === id), sr = o.sr || 44100, out = [];
  for (let c = 0; c < (lane.st ? 2 : 1); c++) {
    const P = { sr, k: Math.pow(2, (o.tune || 0) / 12), d: o.decay || 1, r: rng((o.seed || 1) * 31 + c * 977 + v * 7) };
    out.push(finish(V[lane.syn || id](P, Math.min(v, lane.vars.length - 1)), sr, lane.lvl));
  }
  return out;
}

// reverb impulse: noise that decays and darkens, with a few early bounces
const ROOMS = { room: [.45, .55, .004], plate: [1.3, .25, .002], spring: [1.6, .5, .012], hall: [2.4, .5, .022], church: [5, .62, .035] };
function impulse(type, size, sr) {
  const [t60, damp, pre] = ROOMS[type] || ROOMS.hall, T = t60 * (.4 + size * 1.2), n = Math.ceil(sr * Math.min(7, T * 1.05 + pre)), p = Math.floor(pre * sr);
  return [0, 1].map(c => {
    const r = rng(101 + c * 57), x = new Float32Array(n); let lp = 0, bounce = 0;
    for (let i = p; i < n; i++) {
      const t = (i - p) / sr, a = Math.min(.985, damp * (.35 + 1.1 * t / T)); lp = lp * a + (r() * 2 - 1) * (1 - a);
      let e = Math.exp(-6.9 * t / T) * (1 - Math.exp(-t / (type === 'plate' ? .0008 : .006)));
      if (type === 'spring') { bounce = (t % .037) / .037; e *= .35 + 1.3 * Math.exp(-bounce * 5); }
      x[i] = lp * e / Math.sqrt(1 - a + .02);
    }
    if (type !== 'plate') for (let j = 0; j < 7; j++) { const i = Math.floor((pre * .5 + .006 + r() * .05 * (1 + size)) * sr); if (i < n) x[i] += (r() < .5 ? -1 : 1) * .5 * (1 - j / 9); }
    if (type === 'spring') { const P = { sr }; filt(x, P, 'hp', 280); filt(x, P, 'lp', 3600); }
    return x;
  });
}

// change speed without changing pitch (WSOLA: overlap short slices where they line up best)
function stretch(ch, sr, r) {
  const seq = Math.round(sr * .06), ov = Math.round(sr * .012), seek = Math.round(sr * .012), hop = seq - ov, n = ch[0].length, N = Math.floor(n / r);
  const out = ch.map(() => new Float32Array(N)), L = ch[0], R = ch[1] || ch[0], at = i => i >= 0 && i < n ? L[i] + R[i] : 0;
  ch.forEach((x, c) => out[c].set(x.subarray(0, Math.min(seq, N, n))));
  let prev = 0;
  const score = (a, b, st) => { let s = 0, e = 1e-9; for (let j = 0; j < ov; j += st) { const y = at(b + j); s += at(a + j) * y; e += y * y; } return s / Math.sqrt(e); };
  for (let o = hop; o < N; o += hop) {
    const nat = prev + hop, nom = Math.round(o * r + (hop + ov) / 2 * (r - 1)); let best = 0, bs = -Infinity;
    for (let d = -seek; d <= seek; d += 6) { const s = score(nat, nom + d, 4); if (s > bs) { bs = s; best = d; } }
    const mid = best; bs = -Infinity;
    for (let d = mid - 6; d <= mid + 6; d++) { const s = score(nat, nom + d, 2); if (s > bs) { bs = s; best = d; } }
    const p = nom + best;
    ch.forEach((x, c) => { const y = out[c]; for (let j = 0; j < seq && o + j < N; j++) { const v = p + j >= 0 && p + j < n ? x[p + j] : 0; if (j < ov) { const w = j / ov, u = nat + j < n ? x[nat + j] : 0; y[o + j] = u * (1 - w) + v * w; } else y[o + j] = v; } });
    prev = p;
  }
  return out;
}

// estimate tempo and where beats fall, from jumps in loudness across three bands
function findTempo(x, sr) {
  const hop = 256, fr = sr / hop, n = Math.floor(x.length / hop), B = [0, 1, 2].map(() => new Float32Array(n)); let l1 = 0, l2 = 0;
  const a1 = 1 - Math.exp(-6.2832 * 180 / sr), a2 = 1 - Math.exp(-6.2832 * 2200 / sr);
  for (let i = 0; i < n; i++) for (let j = i * hop, q = j + hop; j < q; j++) { const v = x[j]; l1 += a1 * (v - l1); l2 += a2 * (v - l2); const m = l2 - l1, h = v - l2; B[0][i] += l1 * l1; B[1][i] += m * m; B[2][i] += h * h; }
  const flux = new Float32Array(n), lag = 3;                  // compare 4-frame averages so steady tones read as flat
  for (const e of B) { let av = 1e-9; for (let i = 0; i < n; i++) av += e[i] / n; let s = 0; const g = new Float32Array(n); for (let i = 0; i < n; i++) { s += e[i] - (i > 3 ? e[i - 4] : 0); g[i] = Math.log(1 + 4 * Math.max(0, s) / 4 / av); } for (let i = lag; i < n; i++) flux[i - 1] += Math.max(0, g[i] - g[i - lag]); }
  const W = Math.round(fr * .5); let sum = 0; const cs = new Float64Array(n + 1); for (let i = 0; i < n; i++) cs[i + 1] = (sum += flux[i]);
  const f = new Float32Array(n); for (let i = 0; i < n; i++) { const a = Math.max(0, i - W), b = Math.min(n, i + W); f[i] = Math.max(0, flux[i] - 1.3 * (cs[b] - cs[a]) / (b - a)); }
  const max = Math.min(n - 1, Math.round(fr * 5)), ac = new Float32Array(max + 2); for (let l = 1; l <= max; l++) { let s = 0; for (let i = l; i < n; i++) s += f[i] * f[i - l]; ac[l] = s / (n - l); }
  const A = l => { const i = Math.floor(l); return i + 1 <= max ? ac[i] + (ac[i + 1] - ac[i]) * (l - i) : 0; };
  let top = [0, -1]; for (let b = 55; b <= 215; b += .25) { const l = 60 / b * fr; let s = 0; for (let h = 1; h <= 4; h++) s += A(l * h) / h; s *= Math.exp(-.5 * Math.pow(Math.log2(b / 118) / .75, 2)); if (s > top[1]) top = [b, s]; }
  const mag = b => { let t = 0; for (const h of [1, 2, 4]) { const w = 6.283185307 * h * b / 60 / fr; let c = 0, s = 0; for (let i = 0; i < n; i++) if (f[i] > 0) { c += f[i] * Math.cos(w * i); s += f[i] * Math.sin(w * i); } t += Math.hypot(c, s); } return t; };
  let best = top[0], bs = -1; for (let b = top[0] * .99; b <= top[0] * 1.01; b += .02) { const m = mag(b); if (m > bs) { bs = m; best = b; } }
  let mx = 0; for (let i = 0; i < n; i++) if (f[i] > mx) mx = f[i];
  let first = 0; while (first < n && f[first] < mx * .3) first++;
  const beat = 60 / best * fr, K = 48, bin = new Float32Array(K), end = Math.min(n, first + Math.round(fr * 40));   // fold the opening onto one beat and take its tallest point
  for (let i = first; i < end; i++) bin[Math.floor(((i - first) % beat) / beat * K) % K] += f[i];
  let pk = 0, pv = -1; for (let k = 0; k < K; k++) { const v = bin[k] + .6 * (bin[(k + 1) % K] + bin[(k + K - 1) % K]); if (v > pv) { pv = v; pk = k; } }
  let sh = (pk + .5) / K * beat; if (sh > beat * .65) sh -= beat;
  return { bpm: Math.round(best * 10) / 10, off: Math.max(0, (first + sh) / fr) };
}

root.SYN = { LANES, render, impulse, stretch, findTempo, rng };
if (typeof module !== 'undefined') module.exports = root.SYN;
})(typeof self !== 'undefined' ? self : globalThis);
