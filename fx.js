// fx.js: the effects you can put on one voice, on a bus, or on all the drums. Built from the browser's own audio parts, so they work offline and in the finished track.
// FXR.chain(ctx) gives { in, out, set(list, quarter, now), kill() }. A list is [{ t: kind, on: 1, ...its sliders }], played in order.
(function (root) {
'use strict';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), pct = v => Math.round(v * 100) + '%', hz = v => v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz', db = v => (v > 0 ? '+' : '') + Math.round(v) + ' dB';
// echo times, in quarter notes
const DIV = [[.25, '1/16'], [1 / 3, '1/8 triplet'], [.5, '1/8'], [2 / 3, '1/4 triplet'], [.75, 'Dotted 1/8'], [1, '1/4'], [1.5, 'Dotted 1/4'], [2, '1/2']];
const MAX = 4;                                                // effects in one chain

// kind: name, what it does, and its sliders [key, label, min, max, step, start, how to show it]
const KINDS = {
  drive: { name: 'Overdrive', say: 'Warm grit, like a tube amp pushed hard.', p: [['amt', 'Drive', 0, 1, .01, .45, pct], ['tone', 'Tone', 0, 1, .01, .6, pct], ['lvl', 'Level', 0, 1.5, .01, 1, pct]] },
  fuzz: { name: 'Fuzz', say: 'Torn speaker. Buzzy and rude.', p: [['amt', 'Fuzz', 0, 1, .01, .6, pct], ['tone', 'Tone', 0, 1, .01, .5, pct], ['lvl', 'Level', 0, 1.5, .01, 1, pct]] },
  amp: { name: 'Amp and cabinet', say: 'Plays it through a small guitar amp.', p: [['amt', 'Gain', 0, 1, .01, .35, pct], ['low', 'Bass', -12, 12, 1, 0, db], ['high', 'Treble', -12, 12, 1, 0, db], ['lvl', 'Level', 0, 1.5, .01, 1, pct]] },
  eq: { name: 'EQ', say: 'Turn the lows, the middle and the highs up or down.', p: [['low', 'Low', -15, 15, 1, 0, db], ['mid', 'Middle', -15, 15, 1, 0, db], ['mf', 'Middle is at', 200, 6000, 10, 900, hz], ['high', 'High', -15, 15, 1, 0, db]] },
  comp: { name: 'Compressor', say: 'Evens it out. Short attack tames it, long attack adds snap.', p: [['amt', 'Squeeze', 0, 1, .01, .5, pct], ['att', 'Attack', 1, 50, 1, 12, v => v + ' ms'], ['lvl', 'Level', 0, 1.5, .01, 1, pct]] },
  echo: { name: 'Echo', say: 'Repeats that stay in time with the beat.', p: [['time', 'Time', 0, DIV.length - 1, 1, 4, v => DIV[v | 0][1]], ['rep', 'Repeats', 0, .9, .01, .4, pct], ['mix', 'How much', 0, 1, .01, .35, pct]] },
  chorus: { name: 'Chorus', say: 'Two players not quite together.', p: [['rate', 'Speed', .1, 6, .1, .8, v => v.toFixed(1) + ' Hz'], ['dep', 'Depth', 0, 1, .01, .5, pct], ['mix', 'How much', 0, 1, .01, .5, pct]] },
  phaser: { name: 'Phaser', say: 'A slow sweep. Best on hats, cymbals and shakers.', p: [['rate', 'Speed', .05, 6, .05, .4, v => v.toFixed(2) + ' Hz'], ['dep', 'Depth', 0, 1, .01, .7, pct], ['mix', 'How much', 0, 1, .01, .5, pct]] },
  trem: { name: 'Tremolo', say: 'Wobbles the volume, like an old amp.', p: [['rate', 'Speed', 1, 16, .1, 6, v => v.toFixed(1) + ' Hz'], ['dep', 'Depth', 0, 1, .01, .6, pct]] },
  wah: { name: 'Auto wah', say: 'Opens its mouth wider the harder you hit.', p: [['sens', 'Reach', 0, 1, .01, .5, pct], ['base', 'Starts at', 150, 1500, 10, 350, hz], ['q', 'Vowel', 0, 1, .01, .5, pct], ['mix', 'How much', 0, 1, .01, .8, pct]] },
  crush: { name: 'Crusher', say: 'An old, cheap sampler.', p: [['bits', 'Bits', 2, 10, 1, 5, v => v + ''], ['tone', 'Tone', 0, 1, .01, .6, pct], ['mix', 'How much', 0, 1, .01, 1, pct]] },
  ring: { name: 'Ring', say: 'Turns drums into struck metal and robots.', p: [['f', 'Pitch', 40, 2000, 5, 320, hz], ['mix', 'How much', 0, 1, .01, .5, pct]] }
};
for (const k in KINDS) KINDS[k].by = Object.fromEntries(KINDS[k].p.map(q => [q[0], q]));

// ---------- bending curves ----------
const curves = new Map;
function bend(key, f, n = 2049) { if (!curves.has(key)) { if (curves.size > 90) curves.clear(); const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = f(i / (n - 1) * 2 - 1); curves.set(key, c); } return curves.get(key); }
const tube = a => { const g = 1 + a * a * 34 + a * 3, o = .16 * a; return bend('t' + a.toFixed(2), x => { const y = Math.tanh(x * g + o) - Math.tanh(o); return y * (x < 0 ? 1 : .92); }); };   // a little lopsided, as a tube is
const torn = a => { const g = 12 + a * a * 260, dead = .004 + .012 * a; return bend('f' + a.toFixed(2), x => { const m = Math.abs(x); return m < dead ? 0 : Math.sign(x) * Math.min(1, Math.pow(Math.min(1, (m - dead) * g), .7)) * .82; }, 8193); };
const steps = b => { const n = Math.pow(2, b - 1); return bend('c' + b, x => Math.round(x * n) / n, 8193); };
const FOLD = bend('abs', Math.abs, 1025);

// ---------- one effect ----------
// Each maker returns { in, out, set(params, put, quarter), osc: [things to stop], lag }. put(param, value) moves a setting smoothly.
const make = (c, t) => {
  const G = v => { const g = c.createGain(); g.gain.value = v === undefined ? 1 : v; return g; }, B = (type, f, q, g) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q !== undefined) b.Q.value = q; if (g !== undefined) b.gain.value = g; return b; }, W = () => c.createWaveShaper(), run = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };
  const O = f => { const o = c.createOscillator(); o.frequency.value = f; o.start(0); return o; }, nodes = [], wet = (i, o) => { const d = G(1), w = G(0); i.connect(d); d.connect(o); w.connect(o); return { d, w }; };
  const I = G(), U = G(), toneHz = v => 700 * Math.pow(16, v);
  switch (t) {
    case 'drive': { const w = W(), h = B('highpass', 18, .5), l = B('lowpass', 5000, .6); run(I, w, h, l, U); return { in: I, out: U, set(p, put) { w.curve = tube(p.amt); put(l.frequency, toneHz(p.tone)); put(U.gain, p.lvl * 1.05 / (1 + 2.6 * Math.pow(p.amt, .8))); } }; }
    case 'fuzz': { const h = B('highpass', 70, .6), w = W(), s = B('peaking', 650, .8, -5), l = B('lowpass', 4000, .7); run(I, h, w, s, l, U); return { in: I, out: U, set(p, put) { w.curve = torn(p.amt); put(l.frequency, toneHz(p.tone)); put(U.gain, p.lvl * .3 / (1 + .55 * p.amt)); } }; }
    case 'amp': { const h = B('highpass', 70, .6), w = W(), lo = B('lowshelf', 190), hi = B('highshelf', 2300), sc = B('peaking', 520, .8, -4), c1 = B('highpass', 88, .9), c2 = B('peaking', 2500, 1.1, 6), c3 = B('lowpass', 4700, .9), c4 = B('lowpass', 5600, .6); run(I, h, w, lo, hi, sc, c1, c2, c3, c4, U); return { in: I, out: U, set(p, put) { w.curve = tube(p.amt); put(lo.gain, p.low); put(hi.gain, p.high); put(U.gain, p.lvl * 1.25 / (1 + 2.6 * Math.pow(p.amt, .8))); } }; }
    case 'eq': { const a = B('lowshelf', 130), m = B('peaking', 900, .9), z = B('highshelf', 5200); run(I, a, m, z, U); return { in: I, out: U, set(p, put) { put(a.gain, p.low); put(m.gain, p.mid); put(m.frequency, p.mf); put(z.gain, p.high); } }; }
    case 'comp': { const k = c.createDynamicsCompressor(); k.knee.value = 6; k.release.value = .14; run(I, k, U); return { in: I, out: U, lag: .006, set(p, put) { put(k.threshold, -4 - p.amt * 38); put(k.ratio, 1.5 + p.amt * 10); put(k.attack, p.att / 1000); put(U.gain, p.lvl * (1 - p.amt * .25)); } }; }
    case 'echo': { const d = c.createDelay(4), f = G(0), h = B('highpass', 170, .5), l = B('lowpass', 3600, .5), w = G(0); I.connect(U); run(I, d, h, l, w, U); l.connect(f); f.connect(d); return { in: I, out: U, tail: p => DIV[p.time | 0][0] * 4, set(p, put, q) { put(d.delayTime, clamp(DIV[p.time | 0][0] * q, .01, 3.9)); put(f.gain, p.rep); put(w.gain, p.mix * 1.1); } }; }
    case 'chorus': { const m = wet(I, U), o = O(.8), mg = c.createChannelMerger(2), a = c.createDelay(.06), b = c.createDelay(.06), ga = G(0), gb = G(0), mono = G(); mono.channelCount = 1; mono.channelCountMode = 'explicit'; a.delayTime.value = .013; b.delayTime.value = .0185; I.connect(mono); mono.connect(a); mono.connect(b); a.connect(mg, 0, 0); b.connect(mg, 0, 1); mg.connect(m.w); o.connect(ga); o.connect(gb); ga.connect(a.delayTime); gb.connect(b.delayTime); return { in: I, out: U, osc: [o], set(p, put) { put(o.frequency, p.rate); put(ga.gain, p.dep * .0055); put(gb.gain, -p.dep * .0055); put(m.w.gain, p.mix); put(m.d.gain, 1 - p.mix * .35); } }; }
    case 'phaser': { const m = wet(I, U), o = O(.4), g = G(0), A = Array.from({ length: 6 }, (_, i) => B('allpass', 420 * Math.pow(1.55, i), .6)); run(I, ...A, m.w); o.connect(g); for (const a of A) g.connect(a.detune); return { in: I, out: U, osc: [o], set(p, put) { put(o.frequency, p.rate); put(g.gain, p.dep * 2200); put(m.w.gain, p.mix); put(m.d.gain, 1 - p.mix * .5); } }; }
    case 'trem': { const a = G(1), o = O(6), g = G(0); run(I, a, U); o.connect(g); g.connect(a.gain); return { in: I, out: U, osc: [o], set(p, put) { put(o.frequency, p.rate); put(g.gain, p.dep * .5); put(a.gain, 1 - p.dep * .5); put(U.gain, 1 + p.dep * .3); } }; }
    case 'wah': { const m = wet(I, U), f = B('bandpass', 350, 4), e = W(), s = B('lowpass', 11, .4), g = G(0), k = G(1); e.curve = FOLD; run(I, f, k, m.w); run(I, e, s, g); g.connect(f.frequency); return { in: I, out: U, set(p, put) { put(f.frequency, p.base); put(f.Q, 1 + p.q * 9); put(g.gain, p.sens * 30000); put(k.gain, 2.4 + p.q * 2.4); put(m.w.gain, p.mix); put(m.d.gain, 1 - p.mix); } }; }
    case 'crush': { const m = wet(I, U), w = W(), l = B('lowpass', 6000, .6); run(I, w, l, m.w); return { in: I, out: U, set(p, put) { w.curve = steps(p.bits | 0); put(l.frequency, toneHz(p.tone)); put(m.w.gain, p.mix); put(m.d.gain, 1 - p.mix); } }; }
    case 'ring': { const m = wet(I, U), o = O(320), a = G(0); run(I, a, m.w); o.connect(a.gain); return { in: I, out: U, osc: [o], set(p, put) { put(o.frequency, p.f); put(m.w.gain, p.mix * 1.3); put(m.d.gain, 1 - p.mix); } }; }
  }
};

// ---------- a chain of them ----------
function chain(c) {
  const I = c.createGain(), O = c.createGain(); I.connect(O); let units = [], sig = '';
  const drop = () => { I.disconnect(); for (const u of units) { u.out.disconnect(); for (const o of u.osc || []) try { o.stop(); o.disconnect(); } catch (e) {} } units = []; };
  return {
    in: I, out: O,
    set(list, quarter, now) {
      const L = (list || []).filter(x => x.on && KINDS[x.t]), s = L.map(x => x.t).join();
      if (s !== sig) { drop(); units = L.map(x => make(c, x.t)); let n = I; for (const u of units) { n.connect(u.in); n = u.out; } n.connect(O); sig = s; now = true; }
      const put = (p, v) => now ? (p.value = v) : p.setTargetAtTime(v, c.currentTime, .015); units.forEach((u, i) => u.set(L[i], put, quarter));
    },
    flush() { drop(); I.connect(O); sig = ''; },              // forget what's still echoing. The next set() builds them again
    kill() { drop(); O.disconnect(); }
  };
}
const lag = list => (list || []).reduce((a, x) => a + (x.on && x.t === 'comp' ? .006 : 0), 0);                          // a compressor looks ahead, which makes it late
const tail = (list, quarter) => (list || []).reduce((a, x) => Math.max(a, x.on && x.t === 'echo' ? Math.min(12, clamp(DIV[x.time | 0][0] * quarter, .01, 3.9) * (1 + (x.rep > .02 ? Math.log(.02) / Math.log(x.rep) : 0))) : 0), 0);   // how long it rings after the last hit
const fresh = t => ({ t, on: 1, ...Object.fromEntries(KINDS[t].p.map(q => [q[0], q[5]])) });
const num = (v, d, a, b) => Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, a, b) : d;
const clean = a => (Array.isArray(a) ? a : []).filter(x => x && typeof x === 'object' && Object.hasOwn(KINDS, x.t)).slice(0, MAX).map(x => ({ t: x.t, on: x.on === 0 ? 0 : 1, ...Object.fromEntries(KINDS[x.t].p.map(([k, , a, b, , d]) => [k, num(x[k], d, a, b)])) }));
const fmt = (t, k, v) => KINDS[t].by[k][6](v);
root.FXR = { KINDS, DIV, MAX, chain, lag, tail, fresh, clean, fmt };
if (typeof module !== 'undefined') module.exports = root.FXR;
})(typeof self !== 'undefined' ? self : globalThis);
