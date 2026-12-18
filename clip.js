// clip.js: turning any recording into a drum voice. No page code in here, only sound and file handling.
'use strict';
self.CLIP = (() => {
const LONG = 6;                                               // the longest a voice can be, in seconds
const peak = x => { let p = 0; for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; } return p; };
function mono(buf, secs) { const n = Math.min(buf.length, Math.round(secs * buf.sampleRate)), c = buf.numberOfChannels, x = new Float32Array(n); for (let j = 0; j < c; j++) { const d = buf.getChannelData(j); for (let i = 0; i < n; i++) x[i] += d[i] / c; } return x; }

// Find the separate sounds in a recording: [[start, end], ...] in seconds.
function hits(x, sr) {
  const hop = Math.max(1, Math.round(sr * .004)), n = Math.floor(x.length / hop), e = new Float32Array(n); if (n < 3) return [[0, x.length / sr]];
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { const v = Math.abs(x[j]); if (v > m) m = v; } e[i] = m; }
  const P = peak(e), q = Float32Array.from(e).sort(), F = q[Math.floor(n * .2)]; if (P < 1e-4) return [];
  const on = Math.min(P * .5, Math.max(P * .06, F * 4)), off = Math.min(on * .7, Math.max(P * .010, F * 1.8)), quiet = Math.max(F * 1.6, P * .004), hold = 13, out = [];
  const back = (i, lim) => { let j = i; while (j > lim && i - j < 4 && e[j - 1] > quiet && e[j - 1] < e[j]) j--; return j; };
  for (let i = 0; i < n && out.length < 24;) {
    if (e[i] < on) { i++; continue; } const a = back(i, out.length ? Math.ceil(out[out.length - 1][1] * sr / hop) : 0); let k = i + 1, low = 0, b = n, again = false;
    for (; k < n; k++) {
      if ((k - a) * hop >= LONG * sr) { b = k; break; } if (e[k] < off) { if (++low >= hold) { b = k - hold + 4; break; } } else low = 0;
      if (k - i > 15 && e[k] >= on) { let m = 1e9; for (let j = k - 10; j < k - 1; j++) if (e[j] < m) m = e[j]; if (e[k] > m * 3.2) { b = back(k, i + 1); again = true; break; } }   // struck again before it died away
    }
    if ((b - a) * hop > sr * .012) out.push([a * hop / sr, Math.min(x.length, b * hop) / sr]); i = again ? b : Math.max(b, i + 1); if (!again) while (i < n && e[i] >= on) i++;
  }
  for (const h of out) { const s = Math.round(h[0] * sr), e = Math.min(x.length, s + Math.round(sr * .06)); let p = 0; for (let i = s; i < e; i++) p = Math.max(p, Math.abs(x[i])); let i = s; while (i < e && Math.abs(x[i]) < Math.max(p * .1, F * 1.3)) i++; h[0] = Math.max(h[0], (i - sr * .0015) / sr); }   // start right on the attack, so the voice never sounds late
  return out;
}
// One take from end to end: [start, end] in seconds with the quiet trimmed off both sides, or null if there was nothing to hear. A swell or a pause in the middle stays in.
function ends(x, sr) {
  const hop = Math.max(1, Math.round(sr * .005)), n = Math.floor(x.length / hop), e = new Float32Array(n); if (n < 4) return null;
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * hop; j < (i + 1) * hop; j++) { const v = Math.abs(x[j]); if (v > m) m = v; } e[i] = m; }
  const P = peak(e), F = Float32Array.from(e).sort()[Math.floor(n * .1)]; if (P < .006) return null;
  const on = Math.max(P * .04, Math.min(F * 3, P * .3)), loud = i => e[i] >= on; let a = 0, b = n - 1;
  while (a < n - 1 && !(loud(a) && loud(a + 1))) a++; while (b > a && !(loud(b) && loud(b - 1))) b--; if (b <= a) { a = b = e.indexOf(P); }
  return [Math.max(0, a * hop / sr - .01), Math.min(x.length / sr, (b + 1) * hop / sr + .06)];
}
// The chosen stretch as 16-bit mono: centred, at full level, with ends too short to hear that stop clicks.
function cut(x, sr, a, b) {
  const s = Math.max(0, Math.round(a * sr)), y = x.slice(s, Math.min(x.length, Math.round(b * sr), s + LONG * sr)), n = y.length; let dc = 0; for (let i = 0; i < n; i++) dc += y[i]; dc /= n || 1; for (let i = 0; i < n; i++) y[i] -= dc;
  const p = peak(y) || 1, fi = Math.min(n >> 2, Math.round(sr * .0007)), fo = Math.min(n >> 2, Math.round(sr * .012)), o = new Int16Array(n);
  for (let i = 0; i < n; i++) o[i] = Math.round(y[i] / p * .89 * 32767 * (i < fi ? i / fi : 1) * (n - 1 - i < fo ? (n - 1 - i) / fo : 1)); return o;
}
function low(x, f, sr) { const k = 1 - Math.exp(-2 * Math.PI * Math.min(.45, f / sr)); for (let r = 0; r < 2; r++) { let y = 0; for (let i = 0; i < x.length; i++) { y += k * (x[i] - y); x[i] = y; } } return x; }
function punch(x, sr) { const f1 = Math.exp(-1 / (sr * .012)), s1 = 1 - Math.exp(-1 / (sr * .02)); let f = 0, s = 0; const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); f = Math.max(v, f * f1); s += s1 * (v - s); y[i] = Math.tanh(x[i] * Math.min(3, Math.max(.8, f / (s * 2.2 + .02))) * 1.3); } const p = peak(y) || 1; for (let i = 0; i < y.length; i++) y[i] *= .92 / p; return y; }
function dusty(x, sr) { const st = sr / 12000, y = new Float32Array(x.length); let h = 0, at = 0; for (let i = 0; i < x.length; i++) { if (i >= at) { h = Math.round(Math.tanh(x[i] * 1.5) * 44) / 44; at += st; } y[i] = h; } low(y, 5200, sr); const p = peak(y) || 1; for (let i = 0; i < y.length; i++) y[i] *= .85 / p; return y; }
// Change speed and pitch together, the way a sampler does, and land on the rate we play at.
function repitch(x, ratio) { if (Math.abs(ratio - 1) < 1e-6) return x; if (ratio > 1.05) x = low(Float32Array.from(x), .42 / ratio, 1); const n = Math.max(1, Math.floor((x.length - 1) / ratio)), y = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * ratio, k = Math.floor(p), t = p - k, a = k ? x[k - 1] : 0, b = x[k], c = k + 1 < x.length ? x[k + 1] : 0, d = k + 2 < x.length ? x[k + 2] : 0; y[i] = b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); } return y; }
// v: 0 natural, 1 punchy, 2 dusty, 3 backwards. Length under 1 closes it early; over 1 stretches what follows the attack, at the same pitch.
function shape(pcm, rate, sr, { v = 0, tune = 0, dec = 1 }, stretch) {
  let x = Float32Array.from(pcm, s => s / 32768); if (v === 1) x = punch(x, rate); if (v === 2) x = dusty(x, rate); if (v === 3) x.reverse(); x = repitch(x, rate / sr * 2 ** (tune / 12));
  if (dec < .999) { const n = Math.max(32, Math.round(x.length * dec)), k = Math.round(n * .35); x = x.slice(0, n); for (let i = k; i < n; i++) x[i] *= Math.cos((i - k) / (n - k) * Math.PI / 2) ** 2; }
  if (dec > 1.001 && stretch) {
    const at = Math.min(x.length >> 2, Math.round(sr * .03)), tail = x.slice(at), s = tail.length > sr * .15 ? stretch([tail], sr, 1 / dec)[0] : null;
    if (s) { const ov = Math.min(at, Math.round(sr * .008)), y = new Float32Array(at + s.length); y.set(x.subarray(0, at)); y.set(s, at); for (let i = 0; i < ov; i++) y[at + i] = s[i]; const f = Math.round(sr * .02); for (let i = 0; i < f && i < y.length; i++) y[y.length - 1 - i] *= i / f; x = y; }
  }
  return x;
}

// ---------- files ----------
function wav(pcm, rate) { const w = new DataView(new ArrayBuffer(44 + pcm.length * 2)), t = (o, s) => [...s].forEach((c, i) => w.setUint8(o + i, c.charCodeAt(0))); t(0, 'RIFF'); w.setUint32(4, 36 + pcm.length * 2, true); t(8, 'WAVEfmt '); w.setUint32(16, 16, true); w.setUint16(20, 1, true); w.setUint16(22, 1, true); w.setUint32(24, rate, true); w.setUint32(28, rate * 2, true); w.setUint16(32, 2, true); w.setUint16(34, 16, true); t(36, 'data'); w.setUint32(40, pcm.length * 2, true); new Int16Array(w.buffer, 44).set(pcm); return new Uint8Array(w.buffer); }
function unwav(ab) { const v = new DataView(ab); if (ab.byteLength < 46 || v.getUint32(0) !== 0x52494646 || v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint16(34, true) !== 16) return null; const rate = v.getUint32(24, true), n = Math.min(v.getUint32(40, true), ab.byteLength - 44) >> 1; return rate >= 8000 && rate <= 96000 ? { rate, pcm: new Int16Array(ab.slice(44, 44 + n * 2)) } : null; }

// A phone's video holds its sound as AAC. If the browser won't open the whole video, lift that sound out and hand it over on its own.
function aac(ab) {
  try {
    const v = new DataView(ab), u = new Uint8Array(ab), name = p => String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
    const kids = (s, e) => { const o = []; while (s + 8 <= e) { let z = v.getUint32(s), h = 8; if (z === 1) { z = Number(v.getBigUint64(s + 8)); h = 16; } if (z === 0) z = e - s; if (z < h) break; o.push({ t: name(s + 4), s: s + h, e: Math.min(e, s + z) }); s += z; } return o; };
    const get = (b, ...p) => p.reduce((c, t) => c && kids(c.s, c.e).find(k => k.t === t), b), moov = kids(0, ab.byteLength).find(k => k.t === 'moov'); if (!moov) return null;
    for (const tr of kids(moov.s, moov.e).filter(k => k.t === 'trak')) {
      const hd = get(tr, 'mdia', 'hdlr'), st = get(tr, 'mdia', 'minf', 'stbl'); if (!hd || !st || name(hd.s + 8) !== 'soun') continue; const B = Object.fromEntries(kids(st.s, st.e).map(k => [k.t, k])), en = B.stsd.s + 8; if (name(en + 4) !== 'mp4a') continue;
      let q = en + 8; const end = en + v.getUint32(en); while (q < end - 4 && name(q) !== 'esds') q++; if (q >= end - 4) continue; q += 8;
      const desc = () => { const tag = u[q++]; let n = 0, b; do { b = u[q++]; n = n << 7 | b & 127; } while (b & 128); return [tag, n]; }; let cfg = null;
      while (q < end) { const [tag, n] = desc(); if (tag === 3) { const f = u[q + 2]; q += 3 + (f & 128 ? 2 : 0) + (f & 64 ? 1 + u[q + 3] : 0) + (f & 32 ? 2 : 0); } else if (tag === 4) q += 13; else if (tag === 5) { cfg = u.subarray(q, q + n); break; } else q += n; }
      if (!cfg || cfg.length < 2) continue; const fi = (cfg[0] & 7) << 1 | cfg[1] >> 7, ch = cfg[1] >> 3 & 15; if (fi > 12 || !ch) continue;
      const same = v.getUint32(B.stsz.s + 4), count = v.getUint32(B.stsz.s + 8), size = i => same || v.getUint32(B.stsz.s + 12 + i * 4), big = !B.stco, ck = B.stco || B.co64, nc = v.getUint32(ck.s + 4), ns = v.getUint32(B.stsc.s + 4), parts = []; let i = 0, r = 0;
      for (let c = 0; c < nc && i < count; c++) { while (r + 1 < ns && v.getUint32(B.stsc.s + 8 + (r + 1) * 12) <= c + 1) r++; let p = big ? Number(v.getBigUint64(ck.s + 8 + c * 8)) : v.getUint32(ck.s + 8 + c * 4); for (let k = v.getUint32(B.stsc.s + 12 + r * 12); k > 0 && i < count; k--, i++) { const z = size(i), f = z + 7; parts.push(new Uint8Array([255, 241, 64 | fi << 2 | ch >> 2, (ch & 3) << 6 | f >> 11, f >> 3 & 255, (f & 7) << 5 | 31, 252]), u.subarray(p, p + z)); p += z; } }
      const o = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let at = 0; for (const x of parts) { o.set(x, at); at += x.length; } return o.buffer;
    }
  } catch (e) {} return null;
}
return { LONG, mono, hits, ends, cut, shape, wav, unwav, aac };
})();
