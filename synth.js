// synth.js: every drum sound is computed here from oscillators, resonators and noise. No samples.
// SYN.render(lane, variant, {sr, tune, decay, seed, attack, drop, glide, part}) returns [left] or [left, right] as Float32Arrays.
// attack: seconds to swell in. drop: how many semitones above its pitch a hit starts. glide: how long it takes to fall, times the sound's own time. part: the dial named in PART.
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
  const sr = P.sr, f1 = o.f1 * P.bend, tp = o.tp * P.btime; let ph = o.ph || 0; P.bent = true; P.tp = o.tp;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, f = o.f0 + (f1 - o.f0) * Math.exp(-t / tp);
    out[i] += Math.sin(TAU * ph) * (o.a || 1) * Math.exp(-t / o.dec) * (1 - Math.exp(-t / (o.at || 0.0007)));
    ph += f / sr;
  }
  return out;
}
function skin(out, P, f0, dec, list, drop, dropT, g = 1) {   // drum head: partials that share one pitch drop
  const sr = P.sr, n = out.length, ph = list.map(() => 0), env = new Float32Array(n);
  P.bent = true; P.tp = dropT; drop = (1 + drop) * P.bend - 1; dropT *= P.btime; for (let i = 0; i < n; i++) env[i] = (1 + drop * Math.exp(-i / sr / dropT)) / sr;
  list.forEach(([ratio, amp, dk], j) => {
    const d = dec * dk, f = f0 * ratio, end = Math.min(n, Math.ceil(d * sr * 9)); let p = 0;
    if (f > sr * 0.45) return;
    for (let i = 0; i < end; i++) { const t = i / sr; out[i] += g * amp * Math.sin(TAU * p) * Math.exp(-t / d) * (1 - Math.exp(-t / 0.0012)); p += f * env[i]; }
  });
  return out;
}
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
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

// ---------- painted sounds ----------
// The acoustic drums are painted from measurements of real ones. A sound is a picture: 17 pitch bands, half an octave each from 63 Hz up, by 18 moments.
// Each square says how loud that band is at that moment. The bands are then played by tuned sines (where the drum rings) and noise (where it rattles).
const MOM = [0, 2, 4, 8, 14, 22, 35, 55, 85, 130, 200, 300, 450, 700, 1100, 1700, 2600, 4000].map(t => t / 1000), INK = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const level = c => { const i = INK.indexOf(c); return i < 1 ? 0 : Math.pow(10, (i - 61) * 1.1 / 20); };
// K: e the picture, n how noisy each band is (0 to 9), f the rings in each band, g [pitch drop at the strike, its time], x which part the extra dial turns: 'top' is everything over 1 kHz, 'hit' is the first moments
function paint(out, P, K, o = {}) {
  const sr = P.sr, t0 = Math.floor((o.t || 0) * sr), G = o.g || 1, tk = o.tune ? Math.pow(2, o.tune / 12) : 1, k = P.k * tk, kn = K.x === 'hit' ? k : Math.pow(k, .6), dl = P.d * (o.d || 1), tw = t => t < .006 ? t : .006 + (t - .006) * dl;
  const ring1 = K.x !== 'hit', rel = ((1 + K.g[0]) * P.bend) - 1, rt = K.g[1] * P.btime; if (ring1) { P.bent = true; P.tp = K.g[1]; }
  for (let b = 0; b < 17; b++) {
    const row = []; for (let m = 0; m < 18; m++) { let v = level(K.e[b * 18 + m] || '0'); if (v && P.part !== 1 && (K.x === 'hit' ? m < 4 : b >= 8)) v *= P.part; row.push(v); } let end = 17; while (end >= 0 && !row[end]) end--; if (end < 0) continue;
    const T = MOM.map(tw), n = Math.min(out.length - t0, Math.ceil(T[Math.min(17, end + 1)] * sr)); if (n < 8) continue;
    const x = new Float32Array(n), nf = +K.n[b] / 9, fs = (K.f[b] || []).filter(f => f * k < sr * .45), fc = 63 * Math.pow(2, b / 2) * kn;
    if (nf > 0 || !fs.length) {
      const W = Math.min(4096, Math.ceil(sr * 4 / fc)), N = n + W, y = new Float32Array(N); for (let i = 0; i < N; i++) y[i] = P.r() * 2 - 1;
      const f = Math.min(fc, sr * .44); filt(y, P, 'bp', f, 2.1); filt(y, P, 'bp', f, 2.1); let e = 0; for (let i = W; i < N; i++) e += y[i] * y[i]; const s = Math.sqrt((fs.length ? nf : 1) / (e / n + 1e-12)); for (let i = 0; i < n; i++) x[i] = y[i + W] * s;
    }
    if (fs.length && nf < 1) {
      const as = fs.map((f, i) => (1 - i * .16 > .3 ? 1 - i * .16 : .3) * (.9 + .2 * P.r())), w = Math.sqrt((1 - nf) * 2 / as.reduce((a, v) => a + v * v, 0));
      fs.forEach((f, i) => {
        let ph = i && K.x === 'hit' ? P.r() : 0; const inc = f * k / sr, a = as[i] * w;
        if (Math.abs(rel) < .002 || K.x === 'hit') { const c = 2 * Math.cos(TAU * inc); let y1 = Math.sin(TAU * (ph - inc)), y2 = Math.sin(TAU * (ph - 2 * inc)); for (let j = 0; j < n; j++) { const y = c * y1 - y2; y2 = y1; y1 = y; x[j] += a * y; } }
        else { let q = rel; const r = Math.exp(-1 / (rt * sr)); for (let j = 0; j < n; j++) { x[j] += a * Math.sin(TAU * ph); ph += inc * (1 + q); q *= r; } }
      });
    }
    for (let m = 0; m < 17 && T[m] * sr < n; m++) {           // loudness moves in straight lines, in decibels, from one moment to the next
      const a = Math.floor(T[m] * sr), z = Math.min(n, Math.floor(T[m + 1] * sr)), v0 = Math.max(row[m], 3e-4), v1 = Math.max(row[m + 1], 3e-4), r = Math.pow(v1 / v0, 1 / Math.max(1, Math.floor(T[m + 1] * sr) - a)); let v = v0 * G; for (let i = a; i < z; i++) { out[t0 + i] += x[i] * v; v *= r; }
    }
  }
  const at = Math.ceil(sr * .0005); if (!o.t) for (let i = 0; i < at && i < out.length; i++) out[i] *= i / at;
  return out;
}
const span = (K, P) => { let m = 17; for (; m > 0; m--) { let any = false; for (let b = 0; b < 17; b++) if ((K.e[b * 18 + m] || '0') !== '0') any = true; if (any) break; } return MOM[Math.min(17, m + 1)] * Math.max(.3, P.d) + .03; };

// A roll is the same few strokes over and over, so they're painted once and laid down many times.
const grains = (P, K, n, d, wide) => Array.from({ length: n }, () => paint(new Float32Array(Math.ceil(P.sr * Math.min(2, span(K, P) * Math.max(d, .3)))), P, K, { d, tune: (P.r() - .5) * wide }));
const lay = (x, g, at, k) => { at = Math.floor(at); for (let i = 0, n = Math.min(g.length, x.length - at); i < n; i++) x[at + i] += g[i] * k; };

const REAL = {
  cajon: {
    0: { p: 1.95, n: '00000001129999999', g: [0.06, 0.03], x: 'top', f: [[75],[82],[116,133],[163],[217,300],[320,409],[424,514],[599,814],[848,1108],[1228,1450]],
      e: 'ZbYdfnrk0NL0000000zzzzzyrqiXC0000000wsyzzzqeiQB0000000uyxpknXMOB00000000twxmbaaMOD00000000hfldleWBLC00000000IXvSfXTKJ00000000000XcRYSOL000000000000HTIRJB00000000000WVMQOED0000000000gEUKQQLK0000000000XQLPSQEF000000000hnI0YOOQEB00000000BRZOXUSOID00000000TfYQXZWRKB00000000LYZNYYXQIB00000000GWRLUSTMC000000000' },
    1: { p: 1.70, n: '00001001129999999', g: [0.06, 0.03], x: 'top', f: [[75],[79,94],[116,131],[159],[212,294],[335,413],[515,424],[650,739],[848,1077],[1482,1665]],
      e: 'ggfilqrhLbE0000000zzzzzzzkjeRA000000yuzzzzzalTN0000000XZUIdqVLOJ00000000sqpNN0QOF000000000ijmkfbdQNK00000000syzkjgZSNK00000000mtfjifXSOF00000000DRbQOPSLHC000000000UcUSSSNHA00000000EbaGYWQPLD00000000DSVWDPNMFD00000000HebQaVUMGD00000000PZUTYYYOLH00000000JeZZYZaVOI00000000KhaXaYaUMG00000000EcVRXTVOHA00000000' },
    2: { p: 1.11, n: '00112234749999999', g: [0.04, 0.02], x: 'top', f: [[75,60],[79,106],[150,113,129],[159,174],[299,258,273],[309,336,423],[516,599,550],[601,626,743],[875,848,902],[1670,1222,1316]],
      e: 'YaZbcitUPL00000000ursvzukrfZK0000000jlfSMkqbg000000000ngiknwqT0F00000000dhjoa0MOHB00000000jmnnxidYPG00000000oyzzwmpdaK00000000kvsxrnadNJ00000000WisiOEGQH000000000pivmelYVPC00000000IgfbbZYUKD00000000CeijcXYKNB00000000IsbjefYUND00000000ghffcebUQC00000000hfbkkidXRE00000000LgagigbXQC00000000QYadbbWSK000000000' },
    3: { p: 1.69, n: '01111234449999999', g: [0.04, 0.02], x: 'top', f: [[75,60],[78,106],[130,115,150],[168,154,183],[300,212,285],[307,341,327],[512,497,482],[824,739,619],[1019,863,1046],[1235,1558,1363]],
      e: 'YYYacgrbPM00000000zwzzzudrhbJ0000000xzzzzzznhSH0000000pprsxzoNPPB0000000rqeZbbWePK00000000koxyxdoVXN00000000QcXvxxngVH00000000zzzvqoicVN00000000nzputeWSLG00000000IkemegXYMB00000000cmqnscfWRE00000000YxnpZbXTOC00000000djqplebVPF00000000pavhgjcYQH00000000gsomkleZUI00000000hlrkkleaSF00000000ZlfcidZVNA00000000' } },
  conga: {
    0: { p: 1.63, n: '00000001119999999', g: [0.03, 0.02], x: 'top', f: [[75],[82],[148,108],[212,182],[218],[349],[519],[696,810],[865,1000],[1379,1573]],
      e: 'QPRRUaihZQRN000000onnqssoplfZOC00000lnmiemqTWKKJ000000yyzzzfuinfcVC00000rqtwwwyvsjgcE00000bgprutomkiZV000000jmljblmfZOJD000000eijdfgWTMKC0000000XcPjadaOIF00000000InebURSKHB00000000VYgdaVNIGD00000000hceTWRQFFB00000000XdcUWMPE0000000000jggUWNKFA000000000bYhPVKJA0000000000bcZHSDD00000000000cVS0PB000000000000' },
    1: { p: 1.92, n: '40000001239999999', g: [0.03, 0.02], x: 'top', f: [[75],[82],[150,112],[165],[221,258],[379,324],[425,534],[676,788],[987,859],[1224,1405]],
      e: '00000CUYUIHD000000fdgjoicidXVI000000jmlgQmoUWPKL000000truwzzupnjcZI00000ljkgoWkTKLIE000000CRhrdncYLKEC000000cjrYOTUMKE00000000HdkVXYXIEF00000000RmiSUUMGA000000000000QLJEE0000000000ReNEQOG00000000000VUSLLEB00000000000TbR0NF000000000000AYJINF000000000000UUIGPC000000000000UYLBK00000000000000PF0I0000000000000' },
    2: { p: 1.95, n: '00000101219999999', g: [0.03, 0.02], x: 'top', f: [[75],[81,96],[146,128],[150,211],[212],[305],[522,585],[672,759],[989,870],[1673,1369]],
      e: 'GGHHKUgmpfbCK00000rrrxzzzrriWTH00000yxzzzzxvzrmbU00000zzzzmzsiUcXYJ00000QSScubJloagbO00000WbkhcgykkbWU000000jnvrVsceTOJE000000A0IgicebVFA00000000BZUfaJOGB000000000GfWVROHGB00000000knePcXQIIC00000000YhaYXOPHG000000000flmTURPIE000000000WkZBaMHG0000000000KchGcHHE0000000000UXd0NB000000000000KVY0U0000000000000' },
    3: { p: 1.82, n: '00000002219999999', g: [0.05, 0.02], x: 'top', f: [[75],[84],[120,135],[196,163],[300,212],[302,353],[515,453],[695],[850,987],[1407,1587]],
      e: 'EGDLRgsnbWQ0000000mpquyzzvoWUI000000wyupqzzTeWFC000000joqvwbeKWLF0000000RQE0fXKfSIG0000000siLznhjNPPG0000000nllzUlcNTGB0000000ooiggaXPFE00000000fuiYTSWSJF00000000snoTYWTKHE00000000MgiYdZROIG00000000joEWRRPFE000000000lhhPTPNCD000000000SlfGTQIGA000000000XneLWKFD0000000000GmK0SIB000000000000bVBSA000000000000' },
    4: { p: 1.20, n: '00000002119999999', g: [0.03, 0.02], x: 'top', f: [[75],[83],[150,113],[192,159],[224],[390,315],[568,487],[634],[888,1149],[1586,1373]],
      e: 'cedhjqvwmQ00000000mlopswzzubE0000000jkkjhapXZ000000000zzzzzjiZaF00000000potuvuohVG00000000stwnxyuhaE00000000hrzznnmfVJ00000000WTZwpphYPC00000000TegqedZTI000000000KZksYcWSL000000000nflsYZWTK000000000SUedbbQLE000000000RVejaTSKB000000000YXiiYSOJA000000000PVUnWSPIA000000000VRUgVNP00000000000QOTYOEI00000000000' },
    6: { p: 0.99, n: '01010002229999999', g: [0.03, 0.015], x: 'top', f: [[75,60],[106,91],[150,131],[201],[287],[316,398],[462],[669],[992],[1425]],
      e: '000000000000000000000000000000000000000000000000000000RPQQKcMXJF00000000oruvxrkbZZKD000000vzzzuumcebOG000000ekzzxyvtjmRE000000YfgfggaYYSJ0000000FbgeWdbXUND00000000tjdlZSNOJ00000000ZbjhbbOOKG00000000KXb00MDCA000000000dbTGJQHGB000000000RkXLMOGCB000000000eVQBIFD00000000000PVOFDJ000000000000IXM000000000000000' },
    7: { p: 1.29, n: '01000001459999999', g: [0.03, 0.015], x: 'top', f: [[75,60],[106,91],[150,131],[212,162],[264],[401,334],[516],[753],[1196],[1199]],
      e: '00000000000000000000000000000000000000000B000000000000jouudiTeTPC0000000quzzzuskhcOK000000owzzjrdfWaIF000000duxilkheedNC000000kikpfffXVSE00000000RPRLbaUROF00000000UeVbXTPKI00000000UdYeVYHC0000000000GUNC0K0DB000000000ccRQJMEB0000000000YXT0IO000000000000cSD0FB000000000000ZKI000000000000000QG0000000000000000' } },
  frame: {
    0: { p: 1.05, n: '00000001119999999', g: [0.04, 0.03], x: 'top', f: [[75,60],[96],[106],[175,150],[291,256],[300,376],[547,435],[669,782],[1087,863],[1273,1508]],
      e: 'cdbcaaK0EUWVRA0000mluwzzzyyxupjP0000rvtrkmzO0QQdbT0000sokfmeoiaaSQMA0000XbjxzcqifYXRL00000uyzjcpjhdeYTRC0000yzzmqomjheZUSB0000UzzkrlfjhcePK0000000uorohkfcWOD000000KRoxpjgeaRLC00000GUsmrjkdaPOH000000nNtjlccURLF0000000XmmkYYLKG000000000eWhUfSOGCB00000000RcfXfLNHD000000000KXSQXMJ00000000000OQLPP0000000000000' },
    1: { p: 1.10, n: '00010001119999999', g: [0.04, 0.03], x: 'top', f: [[75,60],[94],[106],[212,150],[299,263],[300,353],[500,599],[641,847],[960,1156],[1351,1593]],
      e: 'lmlmmlcRCH00000000rprsvyxtqlaG000000dcdbaifabZK0000000TWUOXdfaWTL0000000dflojdjfYUK0000000osvzahdbZZQB000000oyzunhihgXP0000000ecptulqicZN0000000YkwztqggbWL0000000BOTtomkaZRE0000000XSfppnhbWOF0000000dKXxifXVUOD0000000gWYoZcXOMH00000000VPelgTQPIE00000000XJUrWTPKHB00000000LKPhYMIB0000000000N0LPRDA00000000000' },
    2: { p: 1.09, n: '01001001219999999', g: [0.03, 0.02], x: 'top', f: [[67],[75,90],[132],[175,150],[228],[386,313],[557,435],[770,628],[1015,883],[1336,1525]],
      e: 'SSXUYVV0O000000000XZWXYbjK0K00000000QZXdlrqmmiaXE00000diinspmfZaRYXH0000qqptzsntrpdkhR0000CYzzwwjnhmkhXN0000bRnrzvsrqnigZL0000GfcvyrrpmldXQ0000000EmtmlifZUOE00000ONFkrtledWRMA00000KYEpuokdYTNI000000kc0jhmWSSFF0000000U00fegUGIFA0000000kE0fTcMHGA00000000WR0baRMCC000000000M00cOTI00000000000M00QOLC00000000000' },
    3: { p: 0.82, n: '00030003119999999', g: [0.03, 0.02], x: 'top', f: [[75,60],[86,101],[141],[150],[228,268],[396,348],[536],[767],[1073,859],[1237,1437]],
      e: 'RRRSTUV00000000000TWXacbUF0000000000TSVZejniVMB0000000efigVVTYTK00000000lopooTibYS00000000qvzzzehfeeM0000000srozuuqngXN0000000lqtuplhjcUE0000000PQqwnmjgbWD0000000erglqiiYXJ00000000PYpfnhdUSK00000000TbokZXRPNF00000000TdlbbSPII000000000KTZVYLLCB000000000UaSTSIGD0000000000OTRRUHE00000000000PRILL0000000000000' },
    5: { p: 0.61, n: '11010126669999999', g: [0, 0.03], x: 'top', f: [[75,54],[91,105,76],[106,121,142],[163,185,207],[219,300,259],[326,341,301],[530,476,545],[841,637,746],[969,848,875],[1602,1467,1642]],
      e: 'oqtrvwlkZeWdWM0000bZZbifRbzvzpbM0000HJMSabmorZYEXJ0000JMRfmS0giflbYI0000HD0IcLYgfehWXF0000VVSMgWYemjecUA0000ROPPRaZgzmmPN00000A00KYaelzpmQPB0000000S0PUgxgfQNC0000FOZMMTYgznfTQA0000RMWZagcpxeaSR00000jXSTedmioUUOOA0000MWUYZfnnqXVPPC0000UYUYZcjpnXVQQD0000YYYbbgkvpZUQQB0000RZYYaegnqVTRRE0000ZVVVVZchjSTRRB0000' } },
  kick: {
    0: { p: 1.03, n: '27545566999999999', g: [0.28, 0.022], x: 'top', f: [[58],[106,96],[117,146,139],[159,173,196],[271,216,259],[386,361,333],[488,455,544],[605,614,688]],
      e: 'yyxzyyyxxupiZI0000tsvrohaZYSPLQJ0000sotqqmmaQRQKDA0000PPNNQbaTUVLCB00000VadfSXWTUTJFB00000JLObaVWcVSMI000000ED8QXPWZRIDB000000HUWRdXZVQNH00000000ThZWNRUPLG0000000PVbdUTTPQLF0000000DSYfbaYTQMH0000000LOhcaVUSQMH0000000RUlbURSSOLH0000000ENFILLJHIEB0000000CJFCKKGFIC00000000BBC0C0000000000000A' },
    1: { p: 1.11, n: '29336566999999999', g: [0.5, 0.016], x: 'top', f: [[61],[102],[112,124,147],[155,169,183],[288,230,274],[409,383,354],[518,554,483],[730,651,668]],
      e: 'xywzyzyxwpnYL00000klmjheVTLHHLH00000upurpmpYYQMK000000PRQSbaTSdTLH000000NPQQISQPOFC0000000PTWXeRcaSMG0000000DBASWJXTOCB0000000DNcSfbWROIB00000005WhRONYTOK90000000HccgZXUSNLB0000000GZaiVcaYSME0000000OaqkifaaUPH0000000YZolZYZXTOH0000000TUTVQWQPOIC00000005UNIRJHPHD00000000055BGB0B' },
    2: { p: 1.44, n: '33825466999999999', g: [0.3, 0.035], x: 'top', f: [[53],[94,104,86],[130,142],[154,192,181],[292,239,231],[321,341,309],[500,513,473],[610,662,643]],
      e: 'wwzvxvspnkbWH8A000roupmfemdZZVVRPLE0dcbYWXeiUQUROKDA00JJGHScaVOJ80080000MPPLCNSWXTKFIC0000LUdbbbabXTQNE00000DCFUPQPMPMEA00000000QbXRSTTPC70000000NUNRUPIC7800000006BBQKIKMD800000000009MQLHE80000000000KOH90A800000000006NK6970000000000000QC6' },
    3: { p: 0.79, n: '26244556999999999', g: [0.22, 0.03], x: 'top', f: [[65],[75],[119,136,131],[174,165,194],[243,254,293],[406,390,370],[431,534,486],[775,831,810]],
      e: 'tsuwyzzytrfYJ00000lnomjfVPIC6C000000roqomljciXQRG00000bdgfWOUdaZSLA0000077DJVdZORJ70000000SYfeeUeZWLKB000000HJQJZdZaNHD000000007bROQRVKD0000000077WQIEDAC000000000DC5KIMBB000000000000DICA8000000000000008' },
    5: { p: 1.31, n: '25575667999999999', g: [0.4, 0.011], x: 'top', f: [[73],[75],[136,148],[176,183,202],[218,235,294],[346,365,424],[490,458,528],[621,671,758]],
      e: 'uvywzzwqkU50000000tvwwwtodYK00000000nmnkbVZSI500000000onoiWYVQJ900000000NMLRdXRQ6000000000PPTebSZLH000000000OXdbZZaOB000000000GIaeidTNA000000000OWcUXaUKB000000000FfgfZaRJB000000000OYYiTYUNC000000000MfmlgdUNG000000000alnkYZWPF000000000WiidYZRMD000000000HNLHOLHC0000000000BIE6QAHC000000000090008' } },
  funeral: {
    0: { p: 1.44, n: '33235569999999999', g: [0.1, 0.05], x: 'top', f: [[61],[99,86],[117,121,149],[184,176,155],[296,222,279],[396,317,418],[555,500,478]],
      e: 'nqssvxzxsdaJJ00000yuxuvrogqZYMD00000stqploocSTSIB00000aZacaJfiTTMG000000WXdhZhKUMDHA000000HLSgbdgZVQGA000000FUmjeiWVMJC0000000fZRKPFWQKI00000000ZHEHMPQLLB00000000YMZSKHCKE000000000dQdLKKJEB000000000dE7MELED0000000000iEB9DDA00000000000eA00A0000000000000d00000000000000000e00000000000000000d' },
    1: { p: 1.44, n: '00331359999999999', g: [0.1, 0.06], x: 'top', f: [[67,56,61],[78,84,97],[125,142,135],[155,168,174],[227,238,221],[368,420,384],[437,465,483]],
      e: 'hininkbnlhgbfbZXS0mlikjhkhkeiiddYUT0rttvwyptbfdabYUPL0tpvvxzshkaiieZUSL0eciklksahgfcZRSNC0ORZbSOXZZaXUMMHC00BCQbagbXWSSLKB7000C8XWXTSNNLNGC80000CBbPRSXSPIEE000000EJSSQULNHCB00000007BJFPADHA0000000006FOLIBFA000000000089C990000000000000900000000000000000F00000000000000000J00000000000000000DDCB9' },
    2: { p: 1.44, n: '34643576999999999', g: [0.1, 0.04], x: 'top', f: [[71],[90],[128,135],[181,188,170],[255,275,261],[371,318,332],[452,434,469],[684,703,678]],
      e: 'AA9BA980C000000000hemknopsqligcSL000sqsqmfZZYTOLH80000qywvqmnoYYZWURLA00ovzzvzvpodeYOF0000ejodRWZagZURMF9000NSdidQSZWVWSI00000KLYllgeWYSPKB00000IOgVJXacZTQG000000IOQgcaaYROE0000000aRXeXVTQNHD0000000bRWhZXUTOJC0000000aLTbZXRLKF90000000E9UaQIFDD0000000009AJAE9B0000000000000FCA' },
    3: { p: 1.32, n: '23231376999999999', g: [0.015, 0.05], x: 'top', f: [[75,62],[90],[107,138,122],[167,174,180],[247,253,227],[302,344,339],[538,575,459],[798,684,693]],
      e: 'FGIILMMEICC5870000mmvswyqrzukrlgcUE0rstvwqzkplnihbKEF0gbedcbfpTabSWWSNH0TYabbXbedUXSOMGC6000699URWNRPQKIB0007000IJK8CDE8A60000006JNQKAKGD8800000009AEFCEICE80000000009BBDAA800000000000006' } },
  snare: {
    0: { p: 0.61, n: '78876675999999999', g: [0.1, 0.014], x: 'top', f: [[75],[106],[150],[198,178],[230,218],[332,395,346],[545,485],[667,836,683]],
      e: '000000000000000000DDCCBCA5C800000000RRQOMMPFE680000000pvtrnkePSSJKC00000rtuvwzxukWaLF00000WVTQMKLQeaUIC00000rrwuorrmeVRPLB0000dbZZdfefdWOJB00000cUhkjkjdfbQJG70000kwsoroopkfZQK70000fppdovrmkhYTL00000mrrrsssutncVM00000ivyhnvvxxncUN80000lvoptwwvuoeTM70000jegXktstsmaOE00000hTPNajjkjeQD000000WI06ITSTSMC' },
    1: { p: 0.53, n: '64245457999999999', g: [0.1, 0.018], x: 'top', f: [[75],[91,77],[149,134,142],[197,168,157],[269,284,231],[364,370,353],[460,476,559],[722,745,634]],
      e: '0000000000000000009AABAAECB800000000NNOOOPQAHBH8000000nnpwzsongjWSF00000rsspsppkicRJB00000gfhglnpkcSQG800000ffmjqmmheXKK500000bkYXZfZdUTQC000000WZehhgjZYVPG500000nkmkmjmrhhVND00000ifghghimjjZPD00000snmnmoisnjbTH00000qmlonlpqrldQG00000pnqnoontpkdPE00000hfffdggjjeSH500000cYYYYabccWN6000000PMMNMPQQOJA' },
    4: { p: 0.73, n: '56864466999999999', g: [0.06, 0.012], x: 'top', f: [[75,54],[85],[130,115],[186],[255,275,225],[318,350,419],[586,577,545],[610,623,727]],
      e: '000000000000000000667667898000000000OMOMLJHE7A00000000hoprttunfYQC000000ttuqWZdieXPE000000lkZkgcfkfXOD000000zyxuwupjcVNB000000PReirkolbYK7000000JOmkcfffdYN9000000ItnoqppokbPC000000fprhmmopnhWI000000imfpqtvtqhXJ000000cheltrrsqkXK000000ZfcistuvtkXK000000UOUkssrpmfTE000000bFETjfhheWI7000000Z09BPNKJG86' },
    5: { p: 0.74, n: '45354666999999999', g: [0.07, 0.01], x: 'top', f: [[66,74],[78,92],[142,111,118],[211,189],[266,297,291],[313,322,367],[588,578,426],[729,755,620],[1007,1147,887]],
      e: '000000000000000000000000000000000000KHLJF597B000000000QQTWdaTMED80000000rvxxsklnbTE0000000ZbpzmohZXRJ0000000lsyryvojaQH0000000grxtwuniWSG0000000kqarinjbWND0000000WpsjwjkgbPG0000000rivsoxtrfWL8000000khjotwtslZOA000000lSVnnvsrjZNA000000jgkktvvsiXM9000000LcfpsxwrlYL7000000UXSnlqpleRC0000000dOLeijkfXH' },
    6: { p: 0.91, n: '03443366569999999', g: [0.06, 0.015], x: 'top', f: [[71,64,58],[85,77,94],[124,139,144],[194,207,200],[242,233,225],[337,356,349],[487,508,588],[665,629,838],[993,1192,886],[1341,1490,1629]],
      e: '000000000000000000000000000000000000AAA986009000000000bZcecCAVOPGA000000olpsspobaXRKD00000mkbiqphfdUTNB50000mkcSRRZSaXXUEF0000jiuvzspiebXTRKA000SWOcZchheaWQG90000luhlifkfgcTNF50000bvslppkqhdYQF00000elngohlggfZPH80000htolgjmkifWSJ70000KdmUbbfgeaVOF50000HfWUXbddcXSKC000000NSHMWWYWQJD600000GJJ9CLPONG95' },
    9: { p: 0.64, n: '34232546999999999', g: [0.12, 0.018], x: 'top', f: [[70,56],[102,82],[149,142,132],[206,183,189],[229,223,213],[322,316,372],[519,505,431],[821,835,790]],
      e: '000000000000000000FGEFECG0DD00000000QQNMKIGEIN9C000000tzzywplmnaYaFD0000nrtxzzzvrceWSB0000TXffQWfYbXUTFB0000fmxxplreheVPJD0000JKjokfdjcbUPHC0000QiXclkhdeaWKDA0000dqjhrrrthfdYRF0000ewoesurtojhbSE0000XqqkoppspokeWH0000bjkklqstqpkhVI0000ZcccehloolgaQE0000OaYOfjjmlgcWJ000009FHFSYbecaTJB00000OICBIPSSSOA' },
    12: { p: 1.25, n: '00000001129999999', g: [0.07, 0.014], x: 'top', f: [[65],[106,91],[142,109],[212],[219],[312,372],[568],[743,605],[911,1199],[1314]],
      e: '000000000000000000000000000CD0000000A000000UJIH0000000psvzyzrrtYXH000000norvvuyxwldWC00000mryzfdgaUSOG000000zwouvpfeYVOF000000DIdYUPYVUJK0000000JqgEXNXURNA0000000PcijjZULLFB0000000PUdRZZNKHB00000000bLMXBNLIF000000000ZPWQQOEDB000000000DPSQMJIF00000000000IJJKD000000000000UH0C00000000000000W00000000000000000' } },
  rim: {
    0: { p: 2.04, n: '34445567688898999', g: [0, 0.02], x: 'hit', f: [[57,65],[91,80],[126,140,109],[194,180,200],[242,268,253],[378,422,358],[478,434,471],[770,779,713],[1086,1095,1077],[1234,1662,1347],[2028,1848,1876],[2994,3002,3123],[3505,3421,3494],[5276,6583,4842]],
      e: '00000000000000000000005D9750000000009F9CAA0C8000000000VWWWRHBKGE60000000ZedcaDTQOHE0000000jklcfdVVQMA00000008FZeNRQRLB80000000aXZkVcVWOID0000000alfhlheaPRF8000000ZdtdikfaXSNA000000NzuqljdgeYQH000000KYdihdcZWTME000000bofZabdYWSLC000000YmgaZdZXUQK9000000KNOPPVVURLE0000000GPZLOQQPKG70000000BGDAFIJHB5' },
    1: { p: 1.96, n: '44354554469999999', g: [0.05, 0.012], x: 'top', f: [[74,56],[85,92],[129,122,139],[194,179],[235,253,218],[340,362,409],[554,487,574],[630,667,656],[887,995,892],[1652,1689,1668]],
      e: '000000000000000000000000000000000000AA99860A9000000000baeiWB9aFF00000000nknpqriZcPD0000000hmmgmmVVMBF0000000lmqjgYehXSPB000000pqpsslmmdbWOB00000YfWnhdfgcWPA000000LckgiYZUVQJ7000000YzrsqrnnlaSF000000ajflkmjkcXKB000000apljfekfeVPE000000OpoiegdebUMB000000MjcZXZYbXQI80000000KWRUUWVSMD0000000HQOGINOOKC' },
    2: { p: 2.01, n: '88778788888998999', g: [0, 0.02], x: 'hit', f: [[53],[106],[112],[185,211],[244,270],[370,305,421],[557,461,478],[758,828,669],[1139,1050],[1395,1449,1252],[2154,2061,2103],[3076,3159,2943],[4201,4278,4354],[5405,5433,5476]],
      e: '000000000000000000000000000000000000000000000000000000QPPRMD00000000000000000000000000000065080A0000000000007BKBD0000000000000BFHBHD6B0000000000auvvwibO0000000000doafNfOI0000000000ffprleSH0000000000mwyioeWP0000000000tvxvmiWN8000000000rzttkgXP0000000000knljeXOF0000000000WddYSMJ00000000000IHED6C' } },
  chat: {
    0: { p: 1.12, n: '13755566777777899', g: [0, 0.03], x: 'hit', f: [[75,64,69,61,57],[95,98,88,79,82],[133,120,115,118],[157,202,168,172,175],[260,268,217,281,284,287,238],[349,407,404,381,370,336,332],[456,556,426,478,443,538,436],[804,839,823,719,777,796,729],[849,994,855,1001,942,960,1047],[1204,1246,1558,1222,1565,1571,1281],[1760,2376,1805,1753,2379,2346,1770],[2703,2735,2725,2802,2731,2550,2656],[4604,4657,4664,4617,3643,4668,3638],[5179,4820,4866,5188,4860,4858,4830],[7919,9457,7835,7105,8288,7145,7541]],
      e: '000000000000000000000000000000000000FEFDD0000000000000dfcXGYLJE000000000cdecWaRJG000000000dfjhPTUQLC000000000ACANRLF0000000000cTOZYYUNIC00000000ZigbhUTNIC00000000LjhbdSWOJC00000000fiacVZRNIC00000000eklcbXWPLF00000000eqifcecVRLD0000000hxghjeeaUOF0000000knlijgdYSMC0000000uzmggheXPH00000000roiggeZSI' },
    1: { p: 0.45, n: '66575556667877899', g: [0, 0.03], x: 'hit', f: [[66,62,55],[79,98,89],[109,127,120,140],[174,183,199,158,156],[295,288,278,226,213,265,216],[361,391,348,302,411,326,419],[440,445,494,451,530,522,552],[603,800,662,634,625,629,743],[969,973,911,895,918,962,950],[1295,1689,1267,1361,1299,1683,1371],[2044,2035,1951,1957,1934,1931,2060],[3186,2917,2908,2873,2746,2878,3240],[3558,4592,4160,4255,4767,4169,4580],[5490,6442,6444,5060,5500,5789,5852],[6908,6913,7690,8046,8337,8853,7545]],
      e: '000000000000000000EGFLQNJF00000000000GDJQPDF0000000000ABAAKRHI0000000000edfeNVCJK000000000qssgUiaXOG00000000VafZfcWbMM00000000VbYbcabSOH00000000HRUSbXSVRLD0000000SeVhhjiYTIE0000000ekqclkgaVL00000000OptqhdfaSLE0000000ehqhkqpfZRM0000000gststsrkcQI0000000mqqrqqpjbQG0000000kvupvyrlbO00000000izxwuutkWH' },
    3: { p: 0.69, n: '34444545666768899', g: [0, 0.03], x: 'hit', f: [[62,54,58],[95,88,86,81],[131,123,108,111,114,140],[180,194,206,172,151,159,166],[263,282,246,252,225,273,297],[331,328,400,357,350,346,307],[427,533,487,436,477,580,493],[807,835,617,814,816,626,845],[876,974,978,920,996,900,964],[1288,1297,1300,1310,1329,1327,1283],[2054,2045,1946,2063,2049,1968,2038],[3203,2400,2808,2632,2413,2868,2409],[4448,4166,4505,3641,4174,4461,4665],[5521,6334,6230,5170,6717,6013,5176],[7559,7121,7805,7906,8470,7818,7093]],
      e: '0000000000000000009B9BAC0BC000000000KJPSWTJIHC00000000ebeieKDRQFC0000000immjkjYhaULC000000urchsiricWOH000000otqUgljedVJB000000QVmqrujhcSH0000000lzpplolhbUI0000000gqmnxmjgaWL0000000mgodfnlheYPD000000ohkpnkmkfaQC000000cooqtstpnhWL000000dtsotqpplgXJ000000YrlqtrsrmfVG000000WjnmqoonjcPA000000ZkpmpopogWC' },
    4: { p: 0.37, n: '02223344665756899', g: [0, 0.03], x: 'hit', f: [[58,67,64,54,62,72],[89,101,99,104,78,84,80],[149,126,119,123,109,111,137],[210,178,174,203,207,199,190],[297,280,225,292,264,278,269],[416,411,403,408,383,401,393],[463,473,571,456,458,431,564],[797,817,786,802,806,811,813],[951,873,875,1004,902,1115,966],[1410,1406,1340,1330,1393,1361,1396],[2106,2045,1752,2099,2128,2020,1770],[3206,3219,2695,2833,2839,3327,3176],[4566,4568,4563,4364,3657,3763,3766],[4890,4944,4863,4883,5165,5691,4873],[6873,7850,8505,8497,7609,9100,7617]],
      e: '000000000000000000000000000000000000000000000000000000MLPTQZXLIH00000000cbefUMXWQMD0000000mrrksuhjddUJ000000WghlsqkkgYOH000000jdnvilmhhgPD000000WnofspqlheSG000000gobmqpngjeXF000000ghlmrnqojfXL000000nnlorlqllgaSD00000gzsnttytrnbL000000autrtvvusodM000000oxnqsutsqndK000000qxqqtxxtrodI000000rnpouvwrplaF' },
    5: { p: 0.96, n: '67888767777788899', g: [0, 0.03], x: 'hit', f: [[68,73],[78],[150],[158],[279,253,216],[394,389,376,417,358],[515,487,446,432,537,563,555],[707,837,828,688,684,722,759],[1094,1090,1189,1174,1179,1078,848],[1388,1404,1374,1250,1236,1258,1215],[2239,1805,1764,1731,1748,1788,1793],[3343,3386,3375,2535,2452,2549,2443],[3416,3812,3735,3859,3750,4165,3473],[5585,5112,5118,5134,5140,6606,6600],[9097,7005,8390,8369,7530,7757,7627]],
      e: '000000000000000000000000000000000000YXZaaWRLO000000000FHKLOHGKO000000000agdkqfjlk000000000qrodhmfdeH00000000iidempkoeUK0000000qshtrplmoPK0000000khirtpjkkOJ0000000mqolmplkoPL0000000jmqnnqoopUM0000000pponppnoraO0000000vosspvrrtaUF000000poosstqprPJ0000000koooqqonqPJ0000000tvxvxyvwyLG0000000ttvvzwvvy' } },
  ohat: {
    0: { p: 0.59, n: '34313443345657799', g: [0, 0.03], x: 'hit', f: [[69,65,55,60],[94,105,86,78],[143,130,111,120,114,107,124],[192,210,194,197,199,202,165],[296,281,287,276,292,273,261],[411,419,391,378,374,359,401],[439,551,445,449,556,453,467],[611,635,602,606,651,648,654],[997,999,1009,994,988,1145,991],[1431,1445,1466,1448,1438,1455,1473],[2016,2082,2019,2024,2221,1885,2296],[2514,3176,3252,3230,3327,3188,2973],[3558,4579,3566,3780,4688,4282,4161],[5959,6450,5483,5821,5937,5931,5934],[8259,7716,7713,7297,8138,7270,8476]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000daZWXOGIKFF0000000UdlofWPOTXSMI00000PSLjqsrpmkgbSJ0000dprieiikgdbWSF0000TUIXYaijfiYUTI0000aeVjtqkopljfYO0000JnjkrpopnojfaR0000IhipljmonmkfZR0000cekttwwtttpkeTE000YqqvxyuttsqlfWF000JjnswutusrnicTF000cnsxwzwvusojeVF000YtuzzttsqpjeZR' },
    1: { p: 0.55, n: '54344444556667899', g: [0, 0.03], x: 'hit', f: [[62,60,55],[76,103,91],[117,113,107,131,144,149,135],[178,173,162,195,189,168,200],[292,279,298,275,227,283,287],[346,373,377,388,391,403,369],[553,550,430,426,434,490,532],[602,608,611,652,661,622,706],[989,967,922,955,977,1000,951],[1417,1435,1377,1426,1442,1392,1406],[2078,2081,2027,2038,2218,2004,2064],[3330,3252,3187,3231,3222,2941,3178],[3563,3556,3780,4597,4590,4161,4154],[5936,6453,5483,5819,6446,5454,6287],[7297,8261,7780,9251,9272,7794,9529]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000BCHORUQSGDBG000000sqogbYNeYXZXTG0000mjplghkjmiZVQE0000XZgXeeeidcZUO00000HLSbZUVWedeWQG0000gkojkooqkjkdWJ0000jbdfghmlkqjeXL0000RkptkjllmkkfWI0000orronoqruurnfR0000kvpwwwxtttsogP0000qwvsssuvusrnfO0000fuuvwyxwwvtpiL0000mxzvwwwussrpfD' },
    3: { p: 0.86, n: '14344434476677799', g: [0, 0.03], x: 'hit', f: [[70,74,67,63,57,61],[87,76,82,99,96],[131,113,115,146,150,107,140],[193,206,164,184,168,171,161],[263,267,239,281,245,232,251],[399,409,378,389,385,417,420],[574,556,577,565,561,569,541],[607,605,621,619,610,783,706],[1031,1025,955,1027,994,999,989],[1409,1683,1687,1676,1333,1371,1234],[2173,2133,2169,1795,1817,1820,2153],[2541,3213,3216,3011,3208,3237,3206],[4204,3647,3644,4365,4446,3427,4449],[4864,6513,4797,4856,5729,4807,5528],[7740,7466,7471,7239,7567,7563,7732]],
      e: '0000000000000000000000000000000000000000000000000000000000000000000000000009GLOS0000000000YcjioiWaWSIGD00000VUgrtrlktphjWTE000krqnlvngoigbTOB000jVadqpmnkiiZWPD000jhqkgihfecXVSK9000fdijnpkljffcXPF000nhdnljmrmlieYRE000njrnqqrqqqnkdVJ000dzinoqtsspmjdVG000spiomnnlnlheVMA000dfihgghihhcaQE0000cjhigjgiidUWL9' },
    4: { p: 0.74, n: '11224345665676899', g: [0, 0.03], x: 'hit', f: [[55,58,61,73,67],[87,89,92,97,82,77,102],[147,119,117,114,109,129,140],[205,179,202,210,190,196,171],[271,281,284,214,246,291,267],[412,406,418,393,389,402,379],[462,465,452,438,479,456,443],[614,810,800,633,813,794,790],[904,989,884,951,1174,860,955],[1409,1219,1343,1350,1200,1339,1412],[2103,2099,2128,2020,2110,2168,2084],[3211,2838,2876,2509,3328,3295,2809],[4570,4296,3873,4670,3657,3512,4362],[4863,4893,4943,4868,4898,5162,4850],[9099,9229,7605,6867,9214,9208,6802]],
      e: '000000000000000000000000000000000000000000000000000000DIJKFGNeWRHLHD0000jkifYXYdQOCJFG0000cgdTilmlmrkfeYM000ZhrjrwutpolfcTJ000TdioqrpqoplicYM000SnoinppknmlheZPB00XafqnmnpjmjfgWN000ijnksnlonmrkgcSC00lisllpplopqjiaQE00nkmttrsuvvtsohYF00gztutvvtuttupjYG00ttrttsrutttqojXD00uurxutuwwxuqpkXC00prouutvwvusonhU' },
    5: { p: 1.26, n: '01355556666778899', g: [0, 0.03], x: 'hit', f: [[69,72,63,66,53,56,58],[79,83,76,87,102,90,92],[138,142,146,133,130,120,116],[193,202,197,181,185,174,177],[281,278,273,285,288,293,291],[416,388,383,394,403,375,411],[483,513,486,562,444,518,537],[836,830,601,707,847,724,690],[1190,1185,1174,1171,1180,1198,906],[1456,1267,1262,1487,1202,1291,1215],[1870,1917,1878,1914,1926,1887,1778],[2452,2577,2459,2549,3376,2535,2487],[3415,3830,3461,3839,3457,3420,3468],[5585,5104,5118,5112,5134,5140,5110],[7006,6999,9097,6985,7533,7902,7900]],
      e: '000000000000000000000000000000000000YYYWUNKPN000000000DGLQRFMLQ000000000ZfahobdgiF00000000oniafrjXedaF000000iihkopospojlgE0000mngsopnhhmljVE0000ihiosppgijmgfD0000lmkiknokljmfWG0000lrmmmsmnmonqfH0000mrnopqqonrplZE0000qtsssvuwswuwgG0000rqqqpsuoqhkde00000lnmoqqqnoljeX00000wxwvuzxvxigbN00000ruutxwxtwUVZF' } },
  phat: {
    0: { p: 1.32, n: '86464566667788899', g: [0, 0.03], x: 'hit', f: [[62,54],[76],[109,129,142,145,120,117],[198,160,174,171,178],[279,249,240,284,294,264,257],[321,319,313,391,347,326,301],[549,568,562,537,477,533,441],[779,616,629,626,769,775,765],[910,920,923,1139,868,865,927],[1393,1385,1388,1377,1355,1400,1414],[2060,2028,2068,2056,2018,2033,1981],[3163,3174,3157,3135,3181,3179,3144],[4760,4763,4756,3777,4121,4116,4129],[5854,5859,5878,5881,5867,5871,6731],[8043,9520,7169,7004,7163,9200,9190]],
      e: 'KLLLLMNLH000000000OTQZdfUUT000000000DGIOWdWJLI00000000CDOYilOLWK00000000qpsskWjfbaRI000000ruvtooghZXPN000000IJbfVjegcSN0000000ENNWYafSSOH0000000WbSXVYYTVPKG000000SnroljhWSTKG000000PdkkvpkZUQO0000000SUlrngcYWUL0000000QnpqsumfdTPI000000SruvyvoidXPK000000hiuurwsieYOI000000fupyyvuldTK0000000etvzzwqeUM' },
    1: { p: 0.80, n: '45455666677878899', g: [0, 0.03], x: 'hit', f: [[72,64,59,57],[92,80,83,77,105],[120,135,112,109,131,141,148],[194,179,207,203,164,184],[262,256,268,273,242,282,292],[331,324,400,312,350,363,379],[536,555,573,426,566,466,545],[607,613,617,669,784,706,761],[970,963,1072,1078,991,978,1180],[1619,1235,1215,1230,1557,1256,1252],[1993,1997,2101,1963,1983,1978,1974],[2399,2402,3281,2652,3154,3157,3146],[3641,4492,4759,4544,4485,3616,4538],[4867,6144,5180,4821,4938,5191,6310],[7501,7118,7005,7238,7000,7854,6983]],
      e: '0EJFKII00000000000XaXbbZRLG000000000dZfeaJKK0000000000jghhaMTWSN00000000nqruysieYZQJ000000hoxzlqrhcUMI000000rqapmeeaUSH0000000QNgpfnjbXOH0000000UkkkpjfeVOG0000000ifbkhmfaYOH0000000NajkqlgcaTL0000000nhfhnifdYUK0000000ehhnnqlieaRF000000khhlqmmifZQ0000000ecglpnkhdXN0000000cdchlmjgbSI0000000jdejnlhcUJ' },
    2: { p: 0.88, n: '23434244666666899', g: [0, 0.03], x: 'hit', f: [[58,68,62,65,54],[103,88,90,76,80],[132,122,124,144,141,119,115],[178,205,212,174,171,151,191],[282,298,288,258,240,291,223],[405,419,388,415,385,409,398],[452,468,461,466,449,459,445],[795,798,805,608,817,814,617],[1061,957,953,1035,974,858,1014],[1347,1360,1394,1405,1334,1407,1357],[2129,2103,1788,1767,1760,2106,2109],[3211,3327,3217,2504,2702,3322,3320],[4569,4567,4364,4564,3510,4501,4371],[4891,4878,4864,4883,4802,4855,4807],[9468,7737,7611,7605,9022,9097,9025]],
      e: '000000000000000000000000000000000000000000000000000000KMLMRTCORMJ0000000USWcfRSYKDEB000000afjmprngoejZVM0000IMmlxsxnkhibTLD000VfirqrmopldcXNE000MijkkpqpnjjcWQJ000cegkmomlikaaVQG000lagejkmnpiggbTL000fpglgmnolmifcTK000eslkqsttqpllfWM000annnlnrrrqrmfXN000jxpoopppqnmidUI000lzljoprusqmkeSG000mhjlopopqmkhbPD' } },
  crash: {
    0: { p: 0.92, n: '20311245666677899', g: [0, 0.03], x: 'hit', f: [[70,68,74,60,63],[100,104,87,97],[138,148,118,120,144,131,126],[173,175,169],[259,256,285,288,252,268,265],[420,410,407,422,414,404,320],[463,424,474,466,470,435,535],[750,765,741,744,819,780,693],[1085,975,973,1055,1073,1030,1071],[1477,1468,1505,1470,1480,1482,1485],[1995,1881,1828,1866,1974,1877,1953],[3024,3077,3128,3133,3121,3136,3186],[3404,3768,4285,3710,4382,4658,4273],[5132,4916,4818,4948,5111,5055,5095],[7949,8312,6885,7327,7952,7184,7099]],
      e: '000000000000000000000000000000000000000000000000000000PTOLJTQNQMHKNGJE00SVXceVeeaaMRQPIE00ddXfekjaeTZYVUNJ00XcaglffflfeaeZUNE0koeujkihhgfgcaXPK0jhethjgnjjhhccZVP0flgggjihjgffgeZXR0fihhhihmjhiihegZV0tyyyvxwvxzxuspleZ0rttuututtwwwurnfX0swuvvvvvuxyxurldP0joommomnnnqqpldOE0spnnonopommmlfWG00nnpoqmnmnfddXQD' },
    1: { p: 1.10, n: '11112144656677899', g: [0, 0.03], x: 'hit', f: [[59,68,73,54,63,55,75],[97,101,105,88,82,79,91],[131,134,117,114,129,120,139],[172,181,183,175,189],[263,258,286,256,268,288,283],[413,420,422,401,416,398,315],[435,463,558,469,473,536,556],[693,696,698,820,744,818,742],[1052,1059,1006,955,987,1066,971],[1388,1472,1470,1482,1403,1423,1476],[1865,1875,1971,2374,1843,1831,1922],[3025,3180,3129,3220,3177,3019,3074],[3716,3707,3767,3609,3678,3452,3971],[5109,4881,4852,5738,5151,5199,5601],[7132,7323,7233,8472,6884,8037,7160]],
      e: '000000000000000000000000000000000000VTXWUKPNTNENKFJE00XRSRVdhTPVMUTQRPO0mpomffqpmjieeZXRO0srojvovtpoqkehaYS0cjmppuqusspmlhbYN0mqlytrwxustokmgcV0mqkrsnqvpsrrqokeZ0pplplpmoqnnoomifa0prqppoprsrrsrolif0xwyvvxwwxzzywvumf0owutstsutvvvwuojb0osrsqstrqssttsldN0qoqmmmmlmidcaVRC00opmlkmmmlifbTMC000gfmjljiijbXRFG' },
    2: { p: 1.27, n: '35555756666677899', g: [0, 0.03], x: 'hit', f: [[64,60,68,54],[92,88,84,96,103,100],[145,131,128,115],[184,208,190,200,165,161,194],[296,294,289,224,222,228,214],[412,331,312,315,346,361,363],[570,549,556,578,583,595,450],[645,800,755,680,808,664,705],[1106,1055,1141,1124,1076,1063,1119],[1600,1595,1589,1562,1444,1573,1470],[2374,1955,2370,2389,2380,2332,2334],[2505,2500,3260,2494,2460,2458,3273],[4632,4570,3689,4637,4576,4537,4641],[4978,5003,5117,5139,5069,5143,5443],[7643,7285,6889,9318,6854,6800,6840]],
      e: '000000000000000000000000000000000000000000000000000000MIMPOEHNO000000000GLUkjUSTS000000000dihhpghflE00000000VSQSdYigZXUEC00000poedojgnlmaYQF0000XjfZZolklgfTPF0000moopmopnrlhZRI0000bnhjkgmmkieVSG0000rsututuwsqlfTH0000pqqqssrtvuonWH0000ntqrrqvrstpkXK0000qttttxtsuokdTG0000oqpqttqqqlfYN00000vxvwzzuwxhcSG' },
    3: { p: 2.41, n: '14476556575778899', g: [0, 0.03], x: 'hit', f: [[69,66,57,60,72,63],[96,98,86,82,78],[138,142,146,123,121,108],[171,185,156,168,180,166,151],[248,259,271,277,236,234,283],[412,417,337,309,335,381,324],[484,509,565,427,498,528,453],[828,790,606,842,614,621,796],[1195,1190,1170,1081,1178,1101,1108],[1465,1241,1288,1248,1263,1279,1460],[1876,1873,1868,1843,1922,1917,1888],[2763,2442,2452,2481,2714,2769,3345],[3470,3729,3424,3748,3834,3428,3474],[5725,5457,5161,5094,5135,5468,5124],[6981,6985,8413,7483,7607,8231,6833]],
      e: '000000000000000000000000000000000000PPUXaaKIP000000000QUbhjSXXU000000000qupixumqq70C000000jljiopiklYTSJC0000injilumurtqfaVL000bjhglnnnollfXPF000emllhpotqqihYTI000hjkllikmnmkgXND000sqrqrsrrwrmibTG000osoppoorqsomgSG000krpsqssrttsqjUH000rtrqpvsrrpniaRD000rrnoosppqmieVK0000rvwwwzxvxnjbSF0000stssswusueVOG' } },
  ride: {
    0: { p: 2.47, n: '23334234334666899', g: [0, 0.03], x: 'hit', f: [[71,68,74,60,57],[103,97,80,84,90,78],[119,113,116,110,146,138,143],[183,209,206,192,190,188,201],[285,227,251,249,239,276,253],[383,396,402,400,405,390,415],[444,469,450,463,457,461,513],[838,847,820,762,843,786,645],[1194,1189,861,983,905,1165,876],[1221,1200,1237,1277,1285,1289,1255],[2170,2294,2341,2179,2167,2191,2077],[3289,3023,3351,3131,2619,2661,2511],[3465,3575,3651,3558,3718,3535,3445],[4901,4834,4974,6047,6195,5035,4877],[7369,9200,9060,9052,9286,9110,9517]],
      e: '000000000000000000EDDC00000000000000QNQNG0000000000000SMMD00000000000000TYYXZGHFFEFE000000JSZaZUQJSSROMMEB00hhSZYXPYVUXSVSNI00hSZVRQZPSVRSOQMF00TWaZcYObZVXRUSMKD0jtgPdYWcaaaXVVSNE0bjYVcZZZZbZZXWTPF0assgcYdaaaZYWTQJ00erhfcddcdcaXVTMF00cwffhccedcZVQLF000jumgghbbZXUQNF0000rzojijghebXTOI0000qqnhhfebYTOIGC' },
    1: { p: 1.59, n: '01224335542457599', g: [0, 0.03], x: 'hit', f: [[74,59,72,70,61,67,55],[90,104,96,93,99,101,86],[117,120,112,148,138,125,141],[176,151,211,208,181,206,178],[261,255,285,270,276,239,294],[401,361,379,383,393,392,368],[510,445,463,558,496,498,440],[820,838,801,847,755,799,762],[891,888,900,860,1161,955,946],[1580,1572,1611,1466,1622,1584,1620],[2061,2351,2099,2341,2075,2127,2137],[2959,3263,3361,2953,2640,2970,3381],[4122,3794,4120,3406,3694,3776,4159],[4813,5849,5744,5669,5121,4824,5776],[7290,8499,7374,8104,8506,8553,8431]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000SUUXeeVcKUKGDB9000QVcikdWYWaWSPHGD90baZSTRVUVUUSRQMHE0djhkTSUTTSPOLMLJI0YjoggcUNQWVPSROKG0pphliiiilgfggbaVQ0nmnijnoppqnmkifZS0mzpurqtrrrtqnjfYP0cvfoonmoomkiidXNC0QwtsvoonmkheaVNEA0SqljhjjlihfbVOE870XmjlomkkifbWPIEC80YpoljigdYUQNNLJGB' },
    2: { p: 1.15, n: '02355212243367799', g: [0, 0.03], x: 'hit', f: [[67,71,75,59,62,54,56],[86,78,82,80,103,92,106],[112,114,110,108,127,130,131],[207,194,192,186,182,179,177],[299,282,270,292,289,247,234],[333,349,345,422,327],[453,458,572],[614,647,683,603,655,653,753],[935,906,930,939,880,1188,904],[1364,1350,1306,1471,1469,1279,1477],[2362,2335,2379,2346,2358,2356,2364],[2477,2626,2562,2537,3197,2600,2585],[4696,4572,4674,3680,4665,3650,4533],[6319,6254,4988,6309,4904,5134,5425],[8285,6884,8647,9006,8643,8495,9381]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000cfeXF0B0EA00000000VYacfedigdfabXYVR0FBZYXYcdgZffaZYXY0pojZgocgbheeedcaZ0ijZikTWadcbbbbYXW0tndgZXeZcaaZZVVTS0LQbbcOUSQVVVXWVSN0llmpjqnlnmkkigbXQ0dzntoppnjhgfbZVPI0urwpmonljhfbYVOC00qlptllkljhfbYSH000iowsurpnkhcXNF0000dmvxleYME709' } },
  maracas: {
    0: { p: 0.46, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000O0TRMbSTP000000000fXbchbXcWQ00000000idrjpjgaYTN0000000pnnqyyxtpgXL000000ovlwxzwuldW0000000mYooqtqjfUN0000000tdjtsqnicU00000000ZaejlmieUQ' },
    1: { p: 1.71, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000M00000000000L0NMPVROL000000000PQUSaadSL000000000SQGPOTTON000000000XkThlnohaU00000000khmsoookcV00000000sqrxuzzrfU00000000pmrtuzxnYN' },
    2: { p: 1.29, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000L000LNN00000000000YaOcjadfWS000000000PWehkkgdWO0000000RfcilnolfZR0000000egahnlpneXS0000000befhmopniYR0000000hglsnsuslaS0000000ssqwyzzwmYP0000000opquuxwvhP' } },
  tamb: {
    0: { p: 0.95, n: '12456777777777889', g: [0, 0.03], x: 'hit', f: [[65,55,68,62,57,72],[81,100,92,86,90,95,78],[144,136,142,146,126,132,130],[193,164,182,173,189,170,153],[263,259,269,261,232,247,255],[307,310,304,313,300,423,315],[565,549,510,596,478,591,476],[812,778,821,806,781,800,760],[1072,1060,1087,1057,1140,1136,1143],[1564,1589,1527,1594,1608,1620,1573],[2305,1812,2171,2298,2031,1975,2314],[3052,3005,3040,3036,2936,3001,2988],[4042,4348,4201,4186,4135,4182,4174],[6056,6199,6024,6175,6099,5924,5886],[9584,9581,8733,6980,9488,7005,7009],[10519,10554,10542,10529,10491,10511,10389]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000ZMckVVVSNIF0000000BlmefVZWSNK0000000QipdYjaRMIDJ000000YcovunrtpoiYO00000WowyyzvxtrlaN00000LivonkihecYN000000LYxxxzxxupjaF00000LNzvxvuspleT' },
    1: { p: 1.00, n: '22346776677787889', g: [0, 0.03], x: 'hit', f: [[59,63,66,68,55],[99,79,96,90,76,86,93],[112,133,141,138,125,119,121],[162,169,153,151,195,212,209],[232,266,264,294,258,234,230],[320,382,339,402,359,369,343],[581,540,578,529,495,519,522],[809,811,804,807,813,753,844],[1198,1114,1146,1154,1118,1111,1100],[1676,1632,1594,1673,1503,1691,1635],[2285,2281,2324,2328,2321,2222,1707],[3269,3200,3207,3274,3122,3001,3212],[4292,4483,4262,4143,4057,4567,4090],[6123,6207,6058,6081,6037,6068,6279],[9588,9559,6820,6823,9571,6827,6802],[10529,10490,10766,10135,10788,10783,10573]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000ILYNMNML0000000000SagVTQLF0I00000000L0GWRVONL0J0000000acbokrwtnlZS000000YZtovutzuoZV000000XMiXYYbUVOG0000000WRnpqvxvqjUK000000YWsttsusofN' },
    2: { p: 1.02, n: '12456778777787889', g: [0, 0.03], x: 'hit', f: [[69,73,60,56,64,58],[81,98,93,85,90,105,77],[107,131,110,118,144,136,113],[176,174,160,182,208,165,155],[264,240,268,218,228,299,284],[390,392,327,380,341,407,365],[584,591,578,511,458,479,528],[844,842,807,819,790,809,793],[1185,1187,1198,1155,1190,1194,1151],[1457,1655,1495,1410,1659,1638,1381],[2366,2387,2115,2311,2112,1716,1931],[3076,2947,3027,3238,3265,3017,3120],[4492,4672,4434,4583,4447,4554,4456],[6649,6625,6292,6574,6642,6470,6468],[8693,8615,8188,8909,8901,8663,8544],[11402,11258,11514,11038,11206,10956,10910]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000JOZSMNPQMI00000000TYCXVRRXUOJ0000000JOhgWYbbZTKI000000JSOVNLLLJH0G000000ZdxxwuuwvsjdVM0000eqvvqrttvrfVOH0000csxplmnpmjYOI00000arzxwvvutqcSLG' },
    4: { p: 0.86, n: '02121212334332429', g: [0, 0.03], x: 'hit', f: [[55,74],[106,75,91],[119,133],[187,154,172,204],[298,269,229,255],[300,362,346,377,324,394],[546,599,561,446,502,582],[752,606,833,638,771,660],[1095,932,1033,1122,864,905],[1493,1393,1563,1668,1351,1273],[2291,1971,2346,1907,2237,2045],[3004,3098,3327,2606,2717,2918],[4368,4117,4008,4615,4244,4778],[6084,5933,4997,6336,5431,4811],[7285,6815,9590,7499,9146,7921],[10434,10063,10747,9732]],
      e: 'EGGGK00MAKQ0000000LGJHKK00Q0E000000000000FLBHBE000000000000000000000000000000BD0F0000000000000EHD0000000000000IMHOHF000000000000JHPJMII000000000JBBVQPMKICD0000000QAEaUQQQOCJ0000000GQW0VeVLP0N0000000HWQhcfZNG0V0000000ggeuoovrrne0000000bejszzzxurh0000000aVabfkhjiYR0000000gahutwzvvmc0000000MIYcgjghdWI0000000' },
    6: { p: 0.93, n: '01011112323323229', g: [0, 0.03], x: 'hit', f: [[74,55],[75,106,90],[110,134,150],[192,168,207,154],[296,260,218,232,282],[345,300,424,398,363,330],[479,535,588,438,501,550],[828,799,768,727,704,847],[1155,1184,1118,879,909,1070],[1559,1505,1680,1626,1468,1245],[1954,1755,2213,2334,1901,2010],[2579,3209,2504,3305,2678,2407],[4442,4325,4552],[5299,5094,6773,6025,5567,6491],[7055,7460,7674,6842],[11933,10372,11580,10683]],
      e: '000000BF000000000000000DB00000000000C00000000000000000LLMLJ0I00000000000000000000000000000D0000H000000000000UL0R0KC000000000000JSQFHD00000000000KEEW00HC0000000000IWYcRXUQ0000000000QZahneWF0000000000VXXhlVRKB000000000cgfwrswoXA00000000kikxzvvpZN00000000WnlyywztlR00000000ffnvxwzsiO00000000ZcgytnnmRF00000000' },
    7: { p: 1.05, n: '11111122332332239', g: [0, 0.03], x: 'hit', f: [[75,53],[101,75],[130,106,150],[153,177,207,191],[300,257,282,218,242],[335,313,409,394,350,375],[529,435,503,584,547,599],[834,813,632,600,657,706],[1078,1136,1051,849,975,1107],[1632,1440,1577,1317,1515,1233],[2268,2089,2192,2379,2325,1971],[3197,3308,2818,2899,3052,3383],[4516,4784,4630,4252,4370,3693],[4851,5499,5143,6190,5333],[7326,7005,7950,8595,8249,7718],[9745,13377,13033,10615,10218,12728]],
      e: 'EDHGJC000000000000PMPONB000000000000URQPE0000000000000OPK000000000000000LMKH00000000000000KLE0P0000000000000NB00LG000000000000UQNNLB00000000000000ARKNMGB0000000000YQNM0QEC000000000FWdJXTRNHG00000000fVk0R0F00000000000YkzrroljdZX0000000ZWlxxvnpkeb0000000Nbunslmlhgc0000000CVoingeaXYQ00000000IjfbdbcWSW0000000' } },
  clap: {
    0: { p: 1.49, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000EMNF00000000000MUbSYXYeG000000000TUQRaSTNHH000000000MaMllgeSOG0000000VjqXpvutcUM0000000esmYpvkubaQF000000ZejWeumpgZP0000000KqmefrkmfXP0000000EslokpkpYUJ00000000zvclwiobVK0000000SblTokiiTM00000000NkgWsljkSJ00000000McbOpghfK' },
    2: { p: 1.23, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000GEFFFHLL0000000000JEIJIFDH0000000000JEMNCLaZME00000000LJVgaZcbUOH0000000fTeTdimibUQG000000jZfzlnrtmfUP000000ZjbykrypneaRF00000LMexZhypndVQ000000LXRpbjoogYSJ000000TuknehpogaRL000000SpdxejtldYOF000000HucndiojbTN0000000LoarbhpjaPG0000000NkXlYeniYK' },
    3: { p: 2.06, n: '99999999999999999', g: [0, 0.03], x: 'top', f: [],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000LLI00000000000000000KI00000000000000VUMIJK000000000000nreSUUK00000000000lqTMfVRK0000000000bzkVUYTL0000000000dkVHSLK00000000000ImRGKMH00000000000elSLQLH00000000000LeMKQK000000000000NjR0L0000000000000KdL' } },
  cowbell: {
    0: { p: 1.50, n: '62467664867779899', g: [0, 0.03], x: 'hit', f: [[60],[102,97,82],[141,127,116],[201,194,186],[299,284,269],[420,411,390],[579,598,592],[694,686,674],[1177,850,902],[1357,1688,1340],[1844,1873,1883],[2832,3320,3184],[3445,3454,3430],[5413,5406,4799],[7509,7492,7357]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000bbWNCCB9D000000000XhruvzwigfdOJ00000MIEAHIDA0F00000000peXZPdYZPGED000000grvxuhfhZVLK000000mwrihjddaTPJ000000qpuprrjhbXOM000000furtpigYZSLG000000ZonelibYSLG0000000bpkdcZNKGD00000000HVOMC9E' },
    1: { p: 1.51, n: '12567547455887999', g: [0, 0.03], x: 'hit', f: [[75,69,64],[103,93,79],[141,121,107],[210,193,179],[288,269,224],[423,405,393],[454,483,492],[620,608,671],[1166,942],[1289,1280,1303],[1948,2332,2310],[3326,3309,3320],[4407,4399,4148],[4887,4897,4872],[7100,6806,7029]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000GGFEA0000000000000NWlqzkfkcOMF000000000000000000000000SUZROWWURKFA000000jdfbWdYNKHA0000000hkhgdfaXURHE000000hngmccWVPJF0000000hijVdbPOPJD0000000dojidaZSNID0000000gadZSUOKIB00000000cfaUONDB9000000000MSSIBE9' },
    2: { p: 2.10, n: '12467787476888999', g: [0, 0.03], x: 'hit', f: [[54,67,72],[87,102,79],[144,139,120],[204,212,182],[298,293,287],[420,411,384],[589,576,565],[817,830,836],[981,971,992],[1204,1280,1220],[1919,1931,1895],[2607,2600,2649],[4006,4015,4694],[4872,4885,4850],[7656,7665,6787]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000mhRGDBBA0D00000000enswyvplgeRL000000NIDELEC00000000000maZXbbbOICF0000000stzukfibWNK0000000numelfcaUPM0000000trtprifbZNM0000000jrsnmeXXSLG0000000jmjUkZXSLG00000000bjfUbMMFC' },
    3: { p: 1.65, n: '33456646776578999', g: [0, 0.03], x: 'hit', f: [[70,64],[95,100,76],[140,134,110],[207,201,191],[296,282,258],[420,410,384],[558,540,532],[762,776,768],[848,900,873],[1653,1685,1641],[1831,2181,2168],[2961,2956,2944],[3977,3967,4680],[5388,4803,6335],[7251,7271,7301]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000JHF000D00000000000imrsvwjlgOWL000000nkqsfncVeVUM000000STOLMVTPNFGC000000gXPKFKGMKJF0000000hzxyuspfgVTLD00000jjjlhjRQbVID000000nonnplgaTUKF000000iosoeiXVTNG0000000cuoqbfYUQID0000000lqncZbRLI000000000XiaRPQHE' } },
  block: {
    0: { p: 1.90, n: '62667788878899999', g: [0, 0.03], x: 'hit', f: [[57],[80,90,100],[147,122],[207,183,174],[280,224,239],[403,373,384],[593,552,567],[827,807,729],[1175,1142,1107],[1388,1369,1337],[1726,2170,2176],[3093,3168,3177],[3398,3995,3535],[5095,4927,4934],[6801,7991,8058]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000DB0000000000000IKKEE0GB0000000000guzrtehZSK00000000iSOQRGBDB000000000rtmcdYWQI000000000MPjcZTJG0000000000RYdYWRLE0000000000VPTSHBC00000000000QEAE00000000000000X' },
    1: { p: 2.14, n: '44556875578899999', g: [0, 0.03], x: 'hit', f: [[70],[101,82],[149,115,106],[188,174],[276,244,259],[358,330,377],[522,593,516],[826,814,796],[855,873,894],[1291,1269,1404],[1838,1870,1882],[2635,2574,3007],[3391,4000,3895],[5004,4928,5242],[6819,6783,6860]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000IIF90F0D0000000000mrvzvqjbaQE0000000pmutsfdeWK00000000vkZWaXOEB000000000uturigdVSK00000000RKZfZXSKE000000000jdQeVMOH0000000000NELOSDC00000000000S00000000000000000a00000000000000000XDD' },
    2: { p: 2.24, n: '45767634778889999', g: [0, 0.03], x: 'hit', f: [[68,54],[96,78],[118],[155,166,187],[277,261,213],[422,383,408],[584,576,563],[605,617,632],[913,994,999],[1300,1322,1330],[1864,1871,1786],[2781,2761,2827],[3393,3542,3552],[4917,4808,4946],[8936,6833,7067]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000JJID9HG0F000000000lmvzyyrifXUH000000qpmvrojchYL0000000qoaSfeVOIH00000000xuywlmhbYTK0000000aKReddUWMG00000000hcaeZXKQED00000000KCFTBQCE0000000000XD0000000000000000c00000000000000000c00000000000000000XFGG' },
    3: { p: 2.41, n: '34457887886798999', g: [0, 0.03], x: 'hit', f: [[60,69],[82,96],[136,148,129],[162,173,190],[257,263,279],[421,386,396],[481,526,447],[839,718,823],[1161,936,929],[1682,1694,1551],[2350,2312,2373],[2438,2418,2472],[4732,4651,4472],[5615,5600,5665],[7175,9522,7104]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000BC0000000000000000QNND000B0000000000esqkgrhfXI00000000ZkppiXYWOC00000000cmqdbaWTMA00000000kzpwYlYUPB00000000iggKNMKIC000000000JbgbMIBB0000000000FWMECC' },
    4: { p: 1.54, n: '03483776687899999', g: [0, 0.03], x: 'hit', f: [[59,65,72],[96,85,76],[131,137,120],[165,152],[232],[301],[468,493,438],[774,764,743],[856,868,863],[1408,1415,1399],[1925,1913,1958],[2874,2883,2864],[3848,4520,3747],[6116,6127,6089],[7430,7443,7361]],
      e: '000000000000000000000000000000000000000000000000000000USSPIE900C00000000wxzzuuwqqmhbP00000qrpljTLC0B00000000fddPQWON0000000000jlsqqYdKH900000000kiidbZUPGB00000000nobgQaJGF000000000amlihYQMD000000000mjNOFEBB0000000000WFZRFG000000000000fJTLG0000000000000H9LGD0000000000000HBGC' } },
  htom: {
    0: { p: 0.96, n: '53023345999999999', g: [0.11, 0.045], x: 'top', f: [[66],[79,96],[146,140,135],[162],[257,267,279],[392,356,403],[496],[676,606,750]],
      e: 'DCCDCBBIDAAC000000LLJLKQPQND0E900000injkkjfbNIC8B00000vpuuwxzxvrojdNC000qwyyxribjniieaTJ00ihgVVffdcfSB8D0000rvtennlmkjgeaRH000pwtkponmiigbYRK000XnhjqjhghdYTOA0000PysahghfdcZTI00000RqjgdgfbXVOGC00000OTmdidaaXUQK900000VwdeYZZZUROI900000QgWZVSTTQLGC000000LhRPJKMIFBA0000000MZR9ABADA000000000LKB' },
    1: { p: 1.23, n: '06354776999999999', g: [0.08, 0.03], x: 'top', f: [[69,59,54],[98],[143],[162,181],[231,268,241],[417,302,320],[473,424,452],[745,790,755]],
      e: '000000000000000000BACA95900000000000hfijopohZUJ0000000xxwxviiTNHF9000000rvwxzoqmbZME000000feeUbUJHJEA9000000NUfjkfWMF990000000blilaebZTJC0000000YcYcbWUSLGB0000000GaegcdYTPJ90000000emhecZYTQJ80000000UdeddYYUQLA0000000YiccdZVUOJ90000000HZaWXRTOLF00000000RbTRROJJD8000000007RIHEHAB0000000000EPCDCB' },
    2: { p: 1.70, n: '16836467999999999', g: [0.28, 0.055], x: 'top', f: [[73,60,55],[88],[126],[171,188,164],[225,276,246],[341,354,333],[472,430,526],[676,716,607]],
      e: '0000000000000000000000000000000000009A9980000005000000dhknsphifVTUMB0000psroedaUNC50600000ScmfhhgbbXRNKF9000YnwsieheZSMB500000eozldaXaWUPJ500000WUqjggfZTQA5000000DajhibaaTOF0000000bRmefbXSPI90000000aZaebbZUPH70000000UUjjgbWTNH70000000RWheZUQNKF60000000PXdcRNLKF800000000A5SLA87000000000000AE005' } },
  ltom: {
    0: { p: 1.26, n: '42424256999999999', g: [0.12, 0.055], x: 'top', f: [[70],[96],[114,128],[164,171,189],[244,225,234],[316,310,395],[472,529,541],[693,812,798]],
      e: 'EDEEEC906980000000imhmnpqstooljfZPB0upuqqkXYTB80005000ntsvwznoliZVVOG900ecjlSNPQXUNOHB9600RUbWRQWbeZYTSLC000ijmlSmkhfdcZTK8000MNPYicKObWMKF80000LbiaZebTWVNHA00000DchYabRZVPK90000008ecXYZUSQOHA000000UhYaYWTUONH8000000GbYWXTQONME6000000LTYOQOMGD980000000CORDJAFAA600000000FF67B6700000000000EC5' },
    1: { p: 1.56, n: '01546456999999999', g: [0.09, 0.035], x: 'top', f: [[64,72],[103,81],[119,127],[211,202,179],[226,242,235],[323,332,351],[437,428,493],[641,614,606]],
      e: 'cfgfimpskbaTK00000yxzyzootmfYUM90000okrqpnjZjdXVKB0000YbaUNdgXOLID800000OOVYVULNSII7000000RSYZnjWcTVOIB00000LQZfOcWTPPGB000000IFYaaZXXSNLD000000NMgdWYTVSQLE000000IMXXUWVSPOJD000000CAcVPMRRNLHC0000008XWVUOOMLID60000000TTGHPGHFB700000006QMMEBFB75000000000NMB998600000000000JD0A00000000000000DC' },
    2: { p: 1.60, n: '04342566999999999', g: [0.28, 0.065], x: 'top', f: [[72,67],[86],[142,120,128],[171,177,204],[241,260,246],[350,300,313],[427,443,499],[646,663,653]],
      e: '655650000000000000UVWbgmljjgecTRH000lkoonifbXD80000000swxwjfhiVQVRQLGB00lvzyxtnimaYXKE6000VWXUPPRUbVRQJC7000MRaVTTSUUURNH00000IFOjigdVUTOI900000GOYRQTXaYSND000000DVPgcaYZRQG9000000bRciaYVVSME7000000dZdjieaWROI8000000ZSaidcYSQKF8000000EHacZUOKHC80000000D7NHKF809000000000C0G009000000000000B' } },
  hand: {
    0: { p: 1.25, n: '63733357999999999', g: [0.03, 0.02], x: 'top', f: [[65],[81],[110],[207,183,189],[216],[348,359],[517,482,473],[709,698,842]],
      e: 'HGIHJNRN90A0000000abehnnhgdaSMD00000VWRPIVaIC0DB000000ttuvujsbhZcPL00000ttwzxvywrljdPB0000SUaousknilXVK00000acglcimiXE6D000000folZfdMFB7C0000000VXEdXhZHA800000000GjjaYPUIID00000000VRiecYOKHH00000000odiRbVVIKE00000000YjfXbRUIE900000000mjmYaSOKF900000000ZZkTbOOE9000000000chcJYFK00000000000eWV9UEB' },
    2: { p: 0.83, n: '55776767999999999', g: [0.03, 0.02], x: 'top', f: [[62],[90],[115],[195],[231],[370],[548,506,445],[753,619,773]],
      e: 'DDIGKIA09000000000bYcaddYQL000000000RTQOJMK7B000000000ttutria90000000000uxyzyxygWE00000000bcblsoVXOE00000000YckbSgcSA000000000kllbhXPA9000000000bVJeWjR50000000000algWQKKA0000000000MdieaUJ00000000000gefSdPE90000000000aqhXTQQ00000000000jgkZYLE00000000000feiVWOF00000000000YefLTGA00000000000dTSCOB' },
    3: { p: 1.20, n: '08952535679999999', g: [0.04, 0.015], x: 'top', f: [[71,62,57],[75],[106],[203,186,163],[289,283,275],[315,305,320],[462,455],[608,666,670],[975,991,986],[1425,1436,1449]],
      e: '000000000000000000000000000000000000000000000000000000USUSFKFVIC00000000nqqpqtrbdUQQM00000louzoxgZgcWVL00000nsyxvxvyplYQM00000XXdiWYNKQNLD000000KccWYbaSUMI9000000XisghcUNLHD0000000eijkcdOJNE90000000IZgNKQIHFB00000000efdQPWLJE900000000YmbQOTKIGA00000000eeYKOMID9000000000TZUJHNA00000000000MYTCFJ' },
    4: { p: 0.38, n: '82566567999999999', g: [0.1, 0.02], x: 'top', f: [[57],[80],[131,114],[160],[268,278,260],[309,336,323],[516,550,562],[600,743,623]],
      e: 'ikikklgXY7D0000000qnpnoljhdZOJ900000efXUYrpYbLGCG00000mhmmnojT6HD0000000ehhfTGKIFC00000000agkmhaaWKI90000000pxzwniobVLC0000000mwtssjdaNJ90000000WadXRGHMDA00000000gjrgbjWPNC00000000HWfWWXSRHC000000009ZiebSULJB00000000OiZebcWTJD00000000bdcbdaYTND00000000ZdYfhdZVOF00000000JZXcfdZUNC00000000LUWYYZUPI' } },
  stomp: {
    0: { p: 0.96, n: '46945637999999999', g: [0.12, 0.02], x: 'top', f: [[66],[92],[128],[153,169,159],[213,273,295],[415,360,312],[452,461,473],[614,766,637]],
      e: 'mlrqwwyuiaPH900000txxzzyoUaUNDB00000vwsqpmgkcVL8000000ruriNQIJ9500000000pnkXdZNJE580000000hjkgLlTONJHA000000DJLRNRYnTTOOH00000D9FVOQRCBCA90000000BKQMFNKKEB0000000CKBQGNWQFDA0000000IVR5LNRPJD90000000YbTAJURKHD90000000VUUOPWPOJE00000000EVVQMWQQNE00000000BSUWIXWSNF000000008NNNITPMH9000000000CDCBGJD9' },
    1: { p: 1.10, n: '27554567999999999', g: [0.08, 0.02], x: 'top', f: [[71],[105],[116],[212,183,188],[218,237,284],[366,398,389],[425,442,456],[662,612,744]],
      e: 'filimpppeaQMF00000wzuywqZiZK7AD90000xuwtsmqnaURA600000QQQQPNHD6070000000jklkbhKUME80000000hmqnkhhePTC0000000loqkvedVTHD5000000miYNOOKQED60000000PgieYbaQJD60000000COiSVRNPKE70000000FUTbXUPIFD50000000HbXWUXUQMC50000000UWYZXWURLH60000000IZVXaaVTNH90000000LQTVVZWRNH600000009UQUPTSOI9000000006FGGKKHH9' } },
  bell: {
    0: { p: 2.49, n: '10245677618314476', g: [0, 0.03], x: 'hit', f: [[53,66,58,63,71,73],[105,77,80,95,99,90,86],[141,112,145,135,117,123,126],[157,151,190,166,193,181,174],[235,281,219,224,261,278,212],[392,325,402,381,354,345,337],[444,453,542,504,547,523,592],[612,790,627,722,778,614,719],[1095,1100,1088,1143,1139,1145,1123],[1435,1269],[2068,1999,1995,2262,2063,2053,2006],[2524,3224,3220,3207,3236],[4020,4017],[5182,6569,6578],[7537,8959],[12967,9714,9722,9753,9772,9736,9732],[15815,14660,17777,14467,18603,18590,18618]],
      e: '000000000900099000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000CKJHKMNKNOONLIF900DCDFD0BAA900000000RWfbZigddYWQF00000blmjenmkmnnlmhcVJ0SrpqisqomlgYBB0000TlpkkmmkkjgYRK0000UzyriigebWQI000000YtlohigecXRG' },
    1: { p: 2.10, n: '01143267778282469', g: [0, 0.03], x: 'hit', f: [[60,62,72,56],[85,98,91,101,76,79,103],[120,124,117,110,138,129],[207,180,150,193,167,175,170],[240,246,242,224,235,263,248],[360,351,364,301,420,342],[456,545,577,475,434,584,507],[824,790,735,731,658,684,727],[1016,1034,917,919,966,908,914],[1380,1222,1553,1480,1319,1205,1456],[2256,2227,1739,2219,1979,2147,1896],[3171,3165,3101,3176,3095,3103,3161],[4286,4284,4110,4371,4288,4279,4469],[6704,6711,6715,6700,6721,6726,6693],[6895,6889,6902,6919,9293,6892,6899],[10708,11931,11998,11992,10716,10700,10720]],
      e: '000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000icWLF0000000000000iOcAKHD7C000000000mmjowstxuorkmifgY0zoqKdGCC98870FB000xtvntqprkpldcZNB00wxvstotoinodgaPB00trxuwxupmncW000000UmomrjidTB' } }
};

const HEAD = [[1, 1, 1], [1.593, .42, .62], [2.136, .26, .45], [2.296, .2, .4], [2.653, .13, .33], [2.918, .1, .28], [3.5, .06, .2]];
const TIMP = [[1, 1, 1], [1.504, .62, .8], [1.742, .16, .4], [2, .4, .62], [2.245, .1, .35], [2.494, .22, .5], [2.979, .12, .4]];

// ---------- voices ----------
const V = {
  kick(P, v) {
    if (v === 7) return dust(drive(real('kick', 0, P), 3.2), P, 3800);
    const o = [
      { f0: 50, f1: 190, tp: .020, dec: .20, ck: .35, cf: 3400, k: 1.6, body: .22 },
      { f0: 54, f1: 290, tp: .017, dec: .17, ck: .55, cf: 5200, k: 2.4 },
      { f0: 45, f1: 120, tp: .035, dec: .52, ck: .12, cf: 2400, k: 1.5 },
      { f0: 52, f1: 120, tp: .030, dec: .16, ck: .10, cf: 900, k: 1.3, body: .3 },
      { f0: 38, f1: 150, tp: .045, dec: .95, ck: .22, cf: 3000, k: 2.6 },
      { f0: 60, f1: 250, tp: .011, dec: .085, ck: .5, cf: 4400, k: 1.8, body: .18 },
      { f0: 49, f1: 340, tp: .024, dec: .30, ck: .3, cf: 6500, k: 2.1 },
      0,                                                       // Dusty is Studio through the old sampler
      { f0: 46, f1: 260, tp: .032, dec: .42, ck: .45, cf: 5200, k: 7 }][v];
    const x = buf(P, o.dec * P.d * 7 + .05);
    sweep(x, P, { f0: o.f0 * P.k, f1: o.f1 * P.k, tp: o.tp, dec: o.dec * P.d });
    if (o.body) ring(x, P, [[o.f0 * 1.62 * P.k, o.body, .07 * P.d], [o.f0 * 2.4 * P.k, o.body * .6, .045 * P.d]]);
    mix(x, noise(P, .06, .0045, { lp: o.cf, hp: 60 }), o.ck * 2.2 * P.part); return drive(x, o.k);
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
    if (v === 2) { const x = buf(P, 1.1 * P.d + .3); for (let i = 0; i < 8; i++) paint(x, P, REAL.stomp[i % 3 ? 0 : 1], { t: i ? .002 + P.r() * .05 : .003, g: .3 + .3 * P.r(), tune: P.r() * 7 - 3 }); return drive(x, 1.2); }
    const one = (x, t, g, j) => { ring(x, P, [[62 * P.k * j, 1.1, .075 * P.d], [104 * P.k * j, .6, .05 * P.d], [171 * P.k * j, v === 1 ? .7 : .25, .045 * P.d], [263 * P.k * j, v === 1 ? .5 : .12, .035 * P.d], [390 * P.k * j, v === 1 ? .22 : .05, .025 * P.d]], t, g); mix(x, noise(P, t + .2, .014 * P.d, { t, lp: 900 }), 1.5 * g); mix(x, noise(P, t + .1, .003, { t: t + .004, bp: 2400, q: .8 }), .5 * g); };
    const x = buf(P, .75 * P.d + .2);
    if (v === 2) for (let i = 0; i < 9; i++) one(x, i ? P.r() * .05 : .004, .3 + .25 * P.r(), .8 + P.r() * .5); else one(x, 0, 1, 1);
    return drive(x, 1.6);
  },
  snare(P, v) {
    if (v === 10) return V.swish(P); if (v === 11) return V.buzz(P);
    if (v === 8) return dust(real('snare', 0, P), P, 5200);
    const o = [
      { f: 196, td: .075, nd: .105, hp: 1500, pk: 4800, n: .85, t: .75 },
      { f: 162, td: .13, nd: .165, hp: 700, pk: 3200, n: .75, t: .95 },
      { f: 180, td: .085, nd: .12, hp: 1900, pk: 6500, n: .7, t: .7 },
      { f: 205, td: .045, nd: .085, hp: 420, pk: 2600, n: .9, t: .3, at: .010, lp: 7200 },
      { f: 262, td: .05, nd: .17, hp: 2300, pk: 5600, n: .95, t: .6 },
      { f: 296, td: .05, nd: .08, hp: 2600, pk: 6900, n: .8, t: .85 },
      { f: 208, td: .15, nd: .12, hp: 1400, pk: 4300, n: .55, t: 1, ring: 1 },
      { f: 176, td: .10, nd: .014, hold: .15, hp: 600, pk: 3000, n: .8, t: .85 },
      0,
      { f: 172, td: .09, nd: .10, hp: 1700, pk: 4200, n: .75, t: .7, loose: 1 }][v];
    const x = buf(P, ((o.hold || 0) + Math.max(o.nd, o.ring ? .2 : 0) * 7 + (o.loose ? .35 : 0)) * P.d + .05), k = P.k;
    skin(x, P, o.f * k, o.td * P.d, [[1, 1, 1], [1.77, .6, .7], [2.6, .22, .4]], .16, .016, o.t);
    const n = noise(P, ((o.hold || 0) + o.nd * 7) * P.d, o.nd * P.d, { hp: o.hp * Math.sqrt(k), at: o.at, hold: (o.hold || 0) * P.d });
    filt(n, P, 'pk', o.pk * Math.sqrt(k), .8, 5); if (o.lp) filt(n, P, 'lp', o.lp); mix(x, n, o.n * .75 * P.part);
    if (!o.at) mix(x, noise(P, .03, .0035, { hp: 2500 }), .7);
    if (v === 4) mix(x, noise(P, .3, .05 * P.d, { t: .021, hp: 3000 }), .4);      // wires rattling back
    if (o.ring) ring(x, P, [[o.f * 1.47 * k, .3, .20 * P.d], [o.f * 2.33 * k, .22, .15 * P.d], [o.f * 3.16 * k, .12, .09 * P.d]]);
    if (o.loose) for (let i = 0; i < 7; i++) mix(x, noise(P, (.06 + i * .045) * P.d + .06, .012 * P.d, { t: (.03 + i * .043 + P.r() * .012) * P.d, hp: 2600 }), .42 * Math.exp(-i * .42));
    return drive(x, 1.5);
  },
  swish(P) { const x = buf(P, .5 * P.d + .1), L = .34 * P.d, n = noise(P, L + .08, 9, { hp: 1500, lp: 9000 }), b = noise(P, L + .08, 9, { bp: 420 * P.k, q: .8 }); filt(n, P, 'pk', 3200, .7, 5); let g = 1, c = 0; for (let i = 0; i < n.length && i < x.length; i++) { const u = i / P.sr / L; if (--c < 0) { g = .7 + .6 * P.r(); c = P.sr * .002; } const e = u < 1 ? Math.pow(Math.sin(Math.PI * Math.pow(u, .62)), 1.25) : 0; x[i] = e * (n[i] * g * P.part + b[i] * .3); } return x; },
  buzz(P) { const x = buf(P, .6 * P.d + .2), K = REAL.snare[0]; const g = grains(P, K, 4, .45, .5); let t = 0, gap = .031; for (let i = 0; t < .42 * P.d; i++) { lay(x, g[i % 4], t * P.sr, Math.pow(.86, i) * (.85 + .3 * P.r())); t += gap; gap = Math.max(.015, gap * .93) * (.95 + .1 * P.r()); } return drive(x, 1.4); },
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
    const J = REAL.tamb, K3 = REAL.frame[3];
    if (v === 5) { const x = buf(P, .55 * P.d + .15); paint(x, P, K3, { tune: 5, d: .8, g: .9 * P.part }); paint(x, P, J[0], { t: .002, g: .62 }); return x; }   // struck on the skin with the flat of the hand
    if (v === 8) { const x = buf(P, .85 * P.d + .2); const g = grains(P, J[6], 5, .5, .8); let t = 0, i = 0; while (t < .62 * P.d) { const u = t / (.62 * P.d); lay(x, g[i % 5], t * P.sr, (.16 + .84 * Math.pow(u, 1.5)) * (i++ % 2 ? .8 : 1)); t += .030 + P.r() * .006; } paint(x, P, J[6], { t, g: 1.15 }); return x; }   // a thumb dragged round the edge
    if (v === 9) { const x = buf(P, .22 * P.d + .1); paint(x, P, J[6], { d: .6, tune: 1.5, g: .8 }); paint(x, P, K3, { tune: 9, d: .3, g: .3 * P.part }); return x; }
    if (v === 3) { const x = buf(P, .5 + .4 * P.d); for (let i = 0; i < 10; i++) paint(x, P, REAL.tamb[1], { t: .001 + i * .046 + P.r() * .006, g: (i % 2 ? .5 : .78) * (i === 9 ? 1.3 : 1), d: .55 }); return x; }
    const x = buf(P, [.6, .5, 1.5, .75][v] * P.d + .15), jd = [.045, .03, .16, .03][v];
    const jingle = (t, g) => { const L = []; for (let i = 0; i < 4; i++) L.push([(4700 + 8300 * P.r()) * P.k, .5 + .5 * P.r(), jd * (.5 + P.r()) * P.d]); ring(x, P, L, t, g * .3); };
    const times = v === 3 ? Array.from({ length: 11 }, (_, i) => [i * .043 + P.r() * .006, i % 2 ? .5 : .8]) : v === 1 ? [[.0, .25], [.018, .4], [.032, .9], [.041, .7], [.055, .4], [.07, .25]] : [[0, 1], [.004, .8], [.013, .6], [.024, .55], [.039, .35], [.057, .22]];
    for (const [t, g] of times) { jingle(t, g); jingle(t + .002, g * .8); mix(x, noise(P, t + .12, .012 * P.d, { t, hp: 6800, at: v === 1 ? .004 : .0008 }), g * .4); }
    if (v === 0) ring(x, P, [[238 * P.k, .5, .035 * P.d], [410 * P.k, .25, .02 * P.d]]);
    return x;
  },
  maracas(P, v) {
    if (v === 3) { const x = buf(P, .4 * P.d + .25); paint(x, P, REAL.maracas[0], { t: .0005, g: .42, d: .6, tune: 1.5 }); paint(x, P, REAL.maracas[0], { t: .07, g: 1 }); return x; }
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
    mix(x, noise(P, .06, .006, { lp: 3800 }), o.c * P.part);
    return drive(x, 1.5);
  },
  htom(P, v) { return V.tom(P, v, 158); },
  ltom(P, v) { return V.tom(P, v, 90); },
  hand(P, v) {
    const x = buf(P, [1.1, .4, .3, .6, .8][v] * P.d + .05), k = P.k;
    if (v === 0) { skin(x, P, 208 * k, .14 * P.d, HEAD, .05, .02); mix(x, noise(P, .05, .004, { bp: 1600, q: .7 }), .7); }
    if (v === 1) { ring(x, P, [[335 * k, .4, .03 * P.d], [790 * k, .7, .024 * P.d], [1530 * k, .55, .018 * P.d], [2600 * k, .3, .012 * P.d]]); mix(x, noise(P, .2, .014 * P.d, { bp: 2400, q: .6 }), 1.3 * P.part); }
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
      [[1046, .9, 1.1], [2884, .42, .5], [5650, .2, .18]]][v], x = buf(P, [8, 8, 8, 7][v] * d);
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
  bottle(P, v) {                                             // only heard if the recordings haven't loaded: a hollow note
    const x = buf(P, .6 * P.d + .1), f = [108, 169, 203][v] * P.k; ring(x, P, [[f, 1, (v === 2 ? .3 : .09) * P.d], [f * 2.6, .12, .03 * P.d]]); mix(x, noise(P, .05, .004, { bp: 900, q: .8 }), .3); return x;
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
  // An udu is a clay pot with two holes. The low notes are the air inside it: 73 Hz with one hole covered, 113 with the palm held down, 137 with both open, so a hand that
  // opens or closes a hole slides the note. The high ones are the clay: near 556 Hz at the lip of the side hole and 970 at the shoulder. Measured by Brigham Young University on a real one.
  udu(P, v) {
    const x = buf(P, [1.3, .95, .4, 1.5, 1.25, .6, .95, .6, .3, .55][v] * Math.max(.5, P.d) + .1), k = P.k * (.996 + .008 * P.r()), clay = P.part;
    const air = (f, td, tg, dec, g, o = {}) => { P.bent = true; let ph = 0; const bt = .04 * P.btime; for (let i = 0; i < x.length; i++) { const t = i / P.sr, u = clamp01((t - td) / tg), z = u * u * (3 - 2 * u), w = k * f[0] * Math.pow(f[1] / f[0], z) * (1 + (o.dip === undefined ? .07 : o.dip) * Math.exp(-t / .016)) * (1 + (P.bend - 1) * Math.exp(-t / bt)); const y = Math.sin(TAU * ph) + .26 * Math.sin(TAU * 2 * ph + .6) + .1 * Math.sin(TAU * 3 * ph + 1.1); x[i] += g * y * (1 - Math.exp(-t / .0032)) * (t < td ? 1 : Math.exp(-(t - td) / (dec * P.d))) * (o.sw ? 1 + o.sw * z : 1); ph += w / P.sr; } };
    const puff = (g, f = 420) => { mix(x, noise(P, .12, .013, { bp: f, q: .7, at: .0015 }), g); mix(x, noise(P, .03, .004, { bp: 1500, q: .6 }), g * .3); };
    const pot = (list, g) => ring(x, P, list.map(([f, a, d]) => [f * k * (.998 + .004 * P.r()), a * (.85 + .3 * P.r()), d * P.d]), 0, g * clay), LIP = [[556, 1, .125], [1108, .5, .07], [1644, .27, .045], [2730, .1, .02]], SHOULDER = [[970, 1, .08], [1898, .45, .042], [1378, .2, .05], [3050, .12, .018]], TIP = [[1378, .8, .034], [1470, .7, .031], [1898, .5, .024], [2860, .34, .016], [4120, .18, .009]];
    if (v === 0) { air([73, 73], .02, .01, .19, 1); puff(.5, 330); pot(LIP, .035); }
    if (v === 1) { air([104, 137], .004, .034, .14, 1, { dip: 0 }); puff(.5); pot(LIP, .05); }
    if (v === 2) { air([118, 113], 0, .03, .045, 1, { dip: .16 }); puff(.8, 360); pot(SHOULDER, .03); }
    if (v === 3) { air([73, 137], .05 * P.d, .24 * P.d, .24, .9, { sw: .25 }); puff(.5, 330); pot(LIP, .035); }
    if (v === 4) { air([70, 140], .085 * P.d, .06, .15, .85, { dip: .04, sw: .35 }); puff(.55, 340); pot(LIP, .03); }
    if (v === 5) { air([137, 137], 0, .01, .05, .5); mix(x, noise(P, .2, .013, { bp: 1150, q: .55 }), 2.1 * clay); mix(x, noise(P, .05, .003, { hp: 2200 }), .5 * clay); pot(SHOULDER, .34); pot(LIP, .2); }
    if (v === 6) { pot(LIP, .95); mix(x, noise(P, .03, .0022, { bp: 2600, q: .7 }), .7); air([137, 137], 0, .01, .1, .12); }
    if (v === 7) { pot(SHOULDER, .95); mix(x, noise(P, .03, .0024, { bp: 1900, q: .7 }), .6); air([137, 137], 0, .01, .09, .16); }
    if (v === 8) { pot(TIP, .8); mix(x, noise(P, .02, .0016, { bp: 3400, q: .7 }), .8); air([137, 137], 0, .01, .04, .07); }
    if (v === 9) { const L = .3 * P.d, n = noise(P, L + .1, 9, { hp: 700, lp: 4200 }), a = noise(P, L + .1, 9, { bp: 970 * k, q: 5 }), b = noise(P, L + .1, 9, { bp: 137 * k, q: 7 }); let g = 1, c = 0; for (let i = 0; i < n.length && i < x.length; i++) { const u = i / P.sr / L; if (--c < 0) { g = .55 + .9 * P.r(); c = P.sr * .0035; } const e = u < 1 ? Math.pow(Math.sin(Math.PI * Math.pow(u, .7)), 1.4) : 0; x[i] += e * (n[i] * g * .5 + a[i] * 1.6 * clay + b[i] * 1.4); } }
    return drive(x, v < 5 ? 1.7 : 1.15);
  },
  cajon(P, v) {                                              // the plain strokes are measured. These are made out of them
    const K = REAL.cajon, x = buf(P, [0, 0, 0, 0, .5, .25, .45, .9][v] * P.d + .12);
    if (v === 4) { paint(x, P, K[3]); let e = noise(P, .42 * P.d, .052 * P.d, { t: .003, hp: 1900, at: .002 }); filt(e, P, 'pk', 4200, .8, 5); mix(x, e, .42 * P.part); }
    if (v === 5) { paint(x, P, K[2], { tune: 3, d: .45, g: 1 }); filt(x, P, 'hp', 170); }
    if (v === 6) { let t = 0; [.5, .62, .78, 1].forEach((g, i) => { paint(x, P, K[2], { t: i ? t : 0, tune: [5, 3.5, 2, 0][i], d: .45, g }); t += .052 + P.r() * .004; }); filt(x, P, 'hp', 150); }
    if (v === 7) { paint(x, P, K[1], { d: .7, g: .7 }); P.bent = true; let ph = 0; for (let i = 0; i < x.length; i++) { const t = i / P.sr, u = clamp01((t - .03) / (.2 * P.d)), f = 78 * P.k * Math.pow(1.75, u * u * (3 - 2 * u)) * (1 + (P.bend - 1) * Math.exp(-t / (.04 * P.btime))); x[i] += .62 * (Math.sin(TAU * ph) + .16 * Math.sin(TAU * 2 * ph)) * (1 - Math.exp(-t / .004)) * Math.exp(-Math.max(0, t - .05) / (.12 * P.d)); ph += f / P.sr; } }
    return drive(x, 1.3);
  },
  conga(P, v) { return V.hand(P, 1); },
  frame(P, v) {                                              // a hand drum on a hoop, as for a bodhran
    const K = REAL.frame, x = buf(P, [0, 0, 0, 0, .25, 0, .6, .55][v] * P.d + .15), k = P.k;
    if (v === 4) { ring(x, P, [[612 * k, .5, .02 * P.d], [1180 * k, 1, .017 * P.d], [1930 * k, .7, .012 * P.d], [3240 * k, .4, .007 * P.d]]); mix(x, noise(P, .02, .0014, { bp: 2800, q: .7 }), .7); paint(x, P, K[3], { g: .18, d: .6 }); }
    if (v === 6) [0, .078, .156].forEach((t, i) => paint(x, P, K[i === 1 ? 3 : 1], { t: t ? t + P.r() * .003 : 0, tune: i === 1 ? -5 : 0, d: i === 2 ? 1 : .6, g: [.8, .5, 1][i] }));
    if (v === 7) { let t = 0; for (let i = 0; i < 6; i++) { paint(x, P, K[3], { t, tune: -4 + i * .5, d: .5, g: .35 + .65 * Math.pow(i / 5, 1.3) }); t += .044 + P.r() * .004; } }
    return drive(x, 1.25);
  },
  laser(P, v) {
    const [f0, f1, tp, dec] = [[110, 3400, .042, .085], [38, 900, .16, .28], [2600, 120, .16, .13], [880, 1800, .012, .04]][v], x = buf(P, dec * P.d * 7 + .03);
    sweep(x, P, { f0: f0 * P.k, f1: f1 * P.k, tp: tp * P.d, dec: dec * P.d, at: .0012 });
    return drive(x, 2.2);
  }
};

// lane id, name, sounds (syn: borrows another lane's sounds, def: which one it starts on), default level / pan / reverb, loudness trim, and the pitch the tuner shows
const HATS = ['Tight', 'Crisp', 'Analog', 'Dark', 'Sizzle', 'Trash', 'Real rusty'];
const SNARES = ['Crisp', 'Fat', 'Analog', 'Brush', 'Marching', 'Piccolo', 'Ringy', 'Gated', 'Dusty', 'Loose', 'Brush swish', 'Buzz roll', 'Wires off', 'Real fat', 'Real crack', 'Real old wood', 'Real giant'], SNARE_HZ = [0, 0, 180, 204.9, 0, 0, 664.8, 176.3, 0, 0, 0, 0, 218.7, 194.6, 205.9, 132.4, 0];   // a new version goes at the end: beats remember theirs by its place here
const BASE = [
  { id: 'kick', name: 'Kick 1', def: 9, vars: ['Studio', 'Punch', 'Deep', 'Felt', 'Boom', 'Tight', 'Club', 'Dusty', 'Distorted', 'Real thump', 'Real marching'], vol: .9, pan: 0, verb: .04, lvl: 1, takes: 3, ref: 2, hz: [58.2, 60.9, 53.2, 64.9, 38, 73.7, 49.1, 57.9, 46.1, 57.5, 71.4] },
  { id: 'kick2', name: 'Kick 2', syn: 'kick', def: 10, vars: ['Studio', 'Punch', 'Deep', 'Felt', 'Boom', 'Tight', 'Club', 'Dusty', 'Distorted', 'Real thump', 'Real marching'], vol: .9, pan: 0, verb: .04, lvl: 1, takes: 3, ref: 2, hz: [58.2, 60.9, 53.2, 64.9, 38, 73.7, 49.1, 57.9, 46.1, 57.5, 71.4] },
  { id: 'funeral', name: 'Funeral', def: 4, vars: ['Muffled', 'Long boom', 'Field', 'Timpani', 'Real boom', 'Real muffled', 'Real thunder', 'Real swell', 'Real moan', 'Real groan', 'Real timpani'], vol: .85, pan: 0, verb: .35, lvl: 1, takes: 2, hz: [61.2, 0, 90.2, 90.2, 43.1, 43.1, 0, 0, 128.7, 98.1, 90.8] },
  { id: 'snare', name: 'Snare 1', def: 13, vars: SNARES, vol: .75, pan: 0, verb: .16, lvl: .85, takes: 4, ref: 3, hz: SNARE_HZ },
  { id: 'snare2', name: 'Snare 2', syn: 'snare', def: 14, vars: SNARES, vol: .75, pan: 0, verb: .16, lvl: .85, takes: 4, ref: 3, hz: SNARE_HZ },
  { id: 'snare3', name: 'Snare 3', syn: 'snare', def: 3, vars: SNARES, vol: .75, pan: 0, verb: .16, lvl: .85, takes: 4, ref: 3, hz: SNARE_HZ },
  { id: 'rim', name: 'Side stick', def: 3, vars: ['Cross-stick', 'Rimshot', 'Sticks', 'Real knock', 'Real rimshot', 'Real cannon'], vol: .7, pan: .1, verb: .14, lvl: .6, takes: 3 },
  { id: 'chat', name: 'Closed hat', def: 6, vars: HATS, vol: .6, pan: .18, verb: .05, lvl: .6, takes: 4, ref: 3 },
  { id: 'ohat', name: 'Open hat', def: 6, vars: HATS, vol: .55, pan: .18, verb: .08, lvl: .45, takes: 2 },
  { id: 'phat', name: 'Pedal hat', def: 3, vars: ['Chick', 'Soft', 'Splash', 'Real rusty'], vol: .6, pan: .18, verb: .05, lvl: .45, takes: 2 },
  { id: 'crash', name: 'Crash', def: 4, vars: ['Bright', 'Dark', 'Splash', 'China', 'Real crash'], vol: .6, pan: -.25, verb: .18, lvl: .6, st: 1 },
  { id: 'ride', name: 'Ride', def: 3, vars: ['Ping', 'Bell', 'Wash', 'Real ride'], vol: .55, pan: -.3, verb: .1, lvl: .5, takes: 2, st: 1 },
  { id: 'maracas', pre: .006, name: 'Maracas', vars: ['Maraca', 'Egg shaker', 'Cabasa', 'Double'], vol: .6, pan: -.35, verb: .08, lvl: .4, takes: 3, ref: 2 },
  { id: 'tamb', name: 'Tambourine', def: 10, vars: ['Hit', 'Shake', 'Ring', 'Roll', 'Shake back', 'On the skin', 'Muted', 'Brass', 'Thumb roll', 'Finger tap', 'Real slap', 'Real jingle', 'Real shake', 'Real twirl', 'Real thumb roll'], vol: .6, pan: .35, verb: .14, lvl: .45, takes: 3, st: 1 },
  { id: 'cowbell', name: 'Cowbell', vars: ['Classic', 'Big', 'Small', 'Muted'], vol: .55, pan: .25, verb: .1, lvl: .5, takes: 2, hz: [694.4, 0, 981.1, 0] },
  { id: 'block', name: 'Wood block', vars: ['High', 'Low', 'Temple', 'Claves', 'Log drum'], vol: .65, pan: -.2, verb: .16, lvl: .6, takes: 3, hz: [1390.2, 0, 583.8, 2350.1, 232.2] },
  { id: 'clap', pre: .008, name: 'Claps', vars: ['Studio', 'Analog', 'Crowd', 'Tight'], vol: .7, pan: 0, verb: .2, lvl: .7, takes: 2, st: 1 },
  { id: 'snap', pre: .012, name: 'Snaps', vars: ['Dry', 'Fat', 'Crowd', 'Soft'], vol: .65, pan: -.08, verb: .22, lvl: .55, takes: 2, st: 1 },
  { id: 'stomp', name: 'Stomp', vars: ['Boot', 'Wood floor', 'Crowd'], vol: .85, pan: 0, verb: .12, lvl: 1, takes: 2 },
  { id: 'spoons', name: 'Spoons', vars: ['Clack', 'Double', 'Knee roll', 'Finger rake', 'Real clack', 'Real light', 'Real double', 'Real run'], def: 4, vol: .62, pan: .16, verb: .12, lvl: .62, takes: 3, ref: 2 },
  { id: 'wash', name: 'Washboard', vars: ['Down', 'Up', 'Thimble tap', 'Down and up', 'Chuck'], vol: .6, pan: -.18, verb: .08, lvl: .52, takes: 3, ref: 2 },
  { id: 'bones', name: 'Bones', vars: ['Click', 'Triplet', 'Long roll', 'Low pair'], vol: .62, pan: .24, verb: .12, lvl: .6, takes: 3, ref: 2 },
  { id: 'bottle', name: 'Bottle', vars: ['Cork pop', 'Clay cork pop', 'Blown'], vol: .78, pan: -.1, verb: .16, lvl: .85, takes: 5, hz: [108, 169.3, 203.2] },
  { id: 'htom', name: 'High tom', def: 4, vars: ['Round', 'Dead', 'Roto', 'Analog', 'Real round'], vol: .75, pan: .22, verb: .14, lvl: .85, takes: 3, ref: 2, hz: [162.2, 0, 171.9, 158.1, 181.2] },
  { id: 'ltom', name: 'Low tom', def: 4, vars: ['Round', 'Dead', 'Roto', 'Analog', 'Real round', 'Real floor'], vol: .8, pan: -.22, verb: .14, lvl: .9, takes: 3, ref: 2, hz: [95.9, 103, 86.5, 90.2, 113.5, 61.9] },
  { id: 'hand', name: 'Hand drum', vars: ['Conga', 'Slap', 'Muted', 'Bongo', 'Cajon'], vol: .7, pan: .15, verb: .12, lvl: .75, takes: 3, ref: 2, hz: [216, 335.1, 0, 461.3, 80.1] },
  { id: 'udu', name: 'Udu', vars: ['Low', 'Open', 'Palm', 'Bend up', 'Bloop', 'Slap', 'Rim', 'Shoulder', 'Fingertip', 'Rub'], vol: .8, pan: 0, verb: .16, lvl: .85, takes: 4, ref: 2, hz: [73, 136.9, 113, 136.9, 139.6, 0, 554.8, 970.7, 1378.8, 0] },
  { id: 'cajon', name: 'Cajon', vars: ['Bass', 'Full', 'Edge', 'Slap', 'Wires', 'Finger tap', 'Finger roll', 'Heel slide'], vol: .78, pan: 0, verb: .12, lvl: .85, takes: 3, ref: 2, hz: [83.8, 93.9, 0, 0, 0, 0, 0, 0] },
  { id: 'conga', name: 'Conga', vars: ['Quinto', 'Conga', 'Tumba', 'Bass', 'Muted', 'Slap', 'High bongo', 'Low bongo'], vol: .72, pan: 0, verb: .12, lvl: .75, takes: 3, ref: 2, hz: [217.7, 165.2, 146, 84.1, 0, 335.1, 462, 264.1] },
  { id: 'frame', name: 'Frame drum', vars: ['Low', 'Low, muted', 'High', 'High, muted', 'Rim', 'Hand brush', 'Triplet', 'Finger roll'], vol: .75, pan: 0, verb: .16, lvl: .85, takes: 3, ref: 2, hz: [95.9, 94.2, 228.1, 536.3, 1180, 0, 94.9, 0] },
  { id: 'bell', name: 'Bell', vars: ['Triangle', 'Finger cymbal', 'Tolling bell', 'Chime', 'Real toll', 'Real gong', 'Real gong scrape'], vol: .5, pan: -.12, verb: .3, lvl: .45, hz: [4020, 3171.1, 220, 1046, 1068.6, 0, 0] },
  { id: 'laser', name: 'Laser', vars: ['Pew', 'Drop', 'Rise', 'Blip'], vol: .5, pan: 0, verb: .15, lvl: .55 }
];

// every voice comes as a pair: the second starts on a different sound and sits on the other side
const PAIR = { funeral: 5, rim: 4, chat: 4, ohat: 4, phat: 2, crash: 2, ride: 1, maracas: 1, tamb: 12, cowbell: 1, block: 1, clap: 2, snap: 1, stomp: 1, spoons: 6, wash: 1, bones: 1, htom: 2, ltom: 3, hand: 3, bell: 4, laser: 1 };
const LANES = BASE.flatMap(l => PAIR[l.id] === undefined ? [l] : [{ ...l, name: l.name + ' 1' }, { ...l, id: l.id + '2', name: l.name + ' 2', syn: l.id, def: PAIR[l.id], pan: -l.pan }]);

const WARM = { kick: 2.8, funeral: 1.9, snare: 2.6, htom: 2, ltom: 2.1, hand: 1.4, stomp: 2.4, cajon: 1.3, conga: 1.3, frame: 1.2 };   // a little push, as a desk would give it
const real = (kind, v, P) => { const K = REAL[kind][v], x = paint(new Float32Array(Math.ceil(P.sr * Math.min(8, span(K, P)))), P, K); if (!WARM[kind]) return x; let p = 1e-6; for (const q of x) p = Math.max(p, Math.abs(q)); for (let i = 0; i < x.length; i++) x[i] /= p; return drive(x, WARM[kind]); };
// What the extra dial turns, by instrument. Voices that aren't listed get Snap: more or less of the first few thousandths of a second.
const EVEN = { maracas3: .57, stomp2: .78, udu0: 0.86, udu1: 0.75, udu2: 1.05, udu3: 0.71, udu4: 0.66, udu5: 0.66, udu6: 0.33, udu7: 0.27, udu8: 0.29, udu9: 0.29, cajon4: 0.69, cajon5: 0.45, cajon6: 0.48, cajon7: 0.88, conga5: 0.94, frame4: 0.50, frame6: 0.52, frame7: 0.50, tamb5: 1.43, tamb8: 1.08, tamb9: 0.85, snare10: 0.60, snare11: 0.39 };
const PART = { kick: 'Beater', funeral: 'Mallet', snare: 'Wires', rim: 'Stick', chat: 'Stick', ohat: 'Stick', phat: 'Chick', crash: 'Stick', ride: 'Stick', tamb: 'Smack', cowbell: 'Stick', block: 'Stick', htom: 'Stick', ltom: 'Stick', hand: 'Slap', udu: 'Clay', cajon: 'Slap', conga: 'Slap', frame: 'Slap', stomp: 'Heel', bell: 'Striker' };
const OWNPART = { kick: 1, snare: 1, htom: 1, ltom: 1, tamb: 1, stomp: 1, udu: 1, cajon: 1, frame: 1 };      // these turn it inside the sound even when it isn't painted
// What Tone does, by instrument: [darkest: a low-pass at this many Hz, brightest: the kind of lift, where, and how many dB]. A kick gets brighter at the beater, a cymbal up in the air.
const TONE = { kick: [170, 'peaking', 3300, 15], funeral: [120, 'peaking', 1500, 14], snare: [1100, 'highshelf', 3600, 10], rim: [900, 'highshelf', 3000, 10], chat: [3800, 'highshelf', 8500, 10], ohat: [3200, 'highshelf', 8500, 10], phat: [2200, 'highshelf', 7000, 10], crash: [1700, 'highshelf', 6500, 10], ride: [1900, 'highshelf', 6000, 10],
  maracas: [3600, 'highshelf', 8000, 10], tamb: [3600, 'highshelf', 9000, 9], cowbell: [750, 'highshelf', 2600, 10], block: [700, 'highshelf', 2800, 11], clap: [1000, 'highshelf', 3200, 10], snap: [1300, 'highshelf', 3600, 10], stomp: [130, 'peaking', 1900, 15], spoons: [1900, 'highshelf', 5500, 9], wash: [2300, 'highshelf', 6000, 9], bones: [1300, 'highshelf', 3200, 10],
  htom: [260, 'peaking', 3200, 14], ltom: [170, 'peaking', 2800, 14], hand: [380, 'peaking', 2800, 13], udu: [240, 'peaking', 2300, 13], cajon: [260, 'peaking', 3000, 13], conga: [380, 'peaking', 2800, 13], frame: [240, 'peaking', 2600, 13], bell: [2000, 'highshelf', 6500, 9] };
// How a hit's strength colours it, by instrument: a real drum is duller when it's tapped and sharper when it's struck. [from this many Hz up, dB for a soft hit, dB for an accent]
const TOUCH = { kick: [1500, -9, 3], funeral: [400, -7, 3], snare: [2500, -7, 2.5], rim: [2500, -6, 2], chat: [5000, -6, 2], ohat: [4500, -6, 2], phat: [4000, -5, 2], crash: [2600, -9, 3], ride: [3500, -6, 2.5], maracas: [5000, -5, 2], tamb: [5500, -5, 2], cowbell: [1600, -8, 3], block: [2200, -7, 2.5], clap: [2500, -5, 2], snap: [2500, -5, 2], stomp: [500, -7, 3], spoons: [3500, -6, 2], wash: [4000, -5, 2], bones: [2200, -6, 2], htom: [1200, -9, 3], ltom: [900, -9, 3], hand: [1000, -8, 3], udu: [700, -8, 3.5], cajon: [900, -8, 3], conga: [1000, -8, 3], frame: [800, -8, 3], bell: [3500, -8, 3] };
const PLAIN = { kick: [4, 6, 8], snare: [2, 7], chat: [2], ohat: [2], clap: [1], htom: [3], ltom: [3] };   // the drum-machine versions, which play every hit the same colour
// Reads the sound faster at the start, so the whole of it begins high and falls. For voices with no drumhead of their own to bend.
function warped(x, sr, st, tau) {
  const n = x.length, y = new Float32Array(Math.ceil(n * (st < 0 ? Math.pow(2, -st / 12) : 1)) + 8); let p = 0, q = st, i = 0; const r = Math.exp(-1 / (tau * sr));
  for (; i < y.length && p < n - 2; i++) { const k = Math.floor(p), t = p - k, a = k ? x[k - 1] : 0, b = x[k], c = x[k + 1], d = k + 2 < n ? x[k + 2] : 0; y[i] = b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); p += Math.pow(2, q / 12); q *= r; }
  return y.slice(0, i);
}
function front(x, sr, part, attack) {                         // Snap, then a swell in
  if (part !== 1) for (let i = 0, n = Math.min(x.length, Math.ceil(sr * .06)); i < n; i++) x[i] *= 1 + (part - 1) * (part > 1 ? 1.6 : .95) * Math.exp(-i / sr / .007);
  if (attack > .0005) { const n = Math.min(x.length, Math.ceil(sr * attack)); for (let i = 0; i < n; i++) { const t = i / n; x[i] *= t * t * (3 - 2 * t); } }
  return x;
}
function finish(x, sr, lvl) {
  let pk = 0, end = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > pk) pk = a; }
  if (!(pk > 0)) return x;
  const g = lvl * .9 / pk; for (let i = 0; i < x.length; i++) { x[i] *= g; if (Math.abs(x[i]) > .0004) end = i; }
  const n = Math.min(x.length, end + Math.ceil(sr * .01)), y = x.slice(0, n), f = Math.min(n, Math.ceil(n > x.length * .98 ? n * .3 : sr * .008));   // one still ringing at the end is faded out, not cut
  for (let i = 0; i < f; i++) y[n - 1 - i] *= i / f;
  return y;
}
// the same two for a recording: what comes in is a finished clip
const shaped = (x, sr, { attack = 0, drop = 0, glide = 1, part = 1, hard = 0, grit: dirt = 0 }) => { if (drop) x = warped(x, sr, drop, .04 * glide); if (part !== 1 || attack > .0005) { x = front(Float32Array.from(x), sr, part, attack); let p = 1e-6; for (const q of x) p = Math.max(p, Math.abs(q)); if (p > 1) for (let i = 0; i < x.length; i++) x[i] /= p; } return grit(harden(x, sr, hard), sr, dirt); };
const falls = {};                                             // how long this version's own pitch drop takes, in seconds
function fallTime(id, v) { const lane = LANES.find(l => l.id === id), kind = lane ? lane.syn || id : '', k = kind + v; if (!lane || taped(id, v)) return .04; if (falls[k] === undefined) { const K = REAL[kind] && REAL[kind][v], P = { sr: 2000, k: 1, d: 1, r: rng(1), bend: 1, btime: 1, part: 1, bent: false, tp: .04 }; if (K) P.tp = K.x === 'hit' ? .04 : K.g[1]; else { V[kind](P, v); if (!P.bent) P.tp = .04; } falls[k] = P.tp; } return falls[k]; }
const kindKey = id => { const l = LANES.find(x => x.id === id); return l ? l.syn || l.id : ''; };
const partName = id => PART[kindKey(id)] || 'Snap', toneOf = id => TONE[kindKey(id)], touchOf = (id, v) => { const k = kindKey(id); return PLAIN[k] && PLAIN[k].includes(v) ? null : TOUCH[k] || null; };
// ---------- real recordings ----------
// porch.wav holds every take end to end, 44100 samples a second. Each entry is [first sample, how many, how loud to play it], and takes turns like the painted ones do. like is the made-up version to use if the file isn't there. lay is how many of the takes are an ordinary stroke, then a soft one, then a hard one: a real drum changes colour with the arm behind it, so those are separate recordings. by is 2 or 4 for dark sounds kept at a half or a quarter of the samples, which are filled back in here.
const TAPE = {
  wash: { 0: { like: 0, at: [[4796850, 10143, 1.33], [4807033, 10143, 1.11], [4817216, 10143, 1.9], [4827399, 10143, 1.69]] }, 1: { like: 1, at: [[4837582, 7497, 1.54], [4845119, 7497, 1.22], [4852656, 7497, 1.24], [4860193, 7497, 1.18]] }, 2: { like: 2, at: [[4867730, 6615, 1.18], [4874385, 6615, 1.57], [4881040, 6615, 1.15], [4887695, 6615, 1.49]] }, 3: { like: 3, at: [[4894350, 13671, 1.39], [4908061, 13671, 1.9], [4921772, 13671, 1.44], [4935483, 13671, 1.9]] }, 4: { like: 0, at: [[4949194, 5292, 1.9], [4954526, 5292, 1.9], [4959858, 5292, 1.63], [4965190, 5292, 1.9]] } },
  rim: { 3: { like: 0, lay: [3, 2, 2], at: [[4431744, 13230, 1.27], [4445014, 13230, 1.5], [4458284, 13230, 1.26], [4471554, 13230, 1.35], [4484824, 13230, 1.45], [4498094, 13230, 1.5], [4511364, 13230, 1.49]] }, 4: { like: 1, lay: [3, 2, 2], at: [[4524634, 17640, 1.73], [4542314, 17640, 1.6], [4559994, 17640, 1.62], [4577674, 17640, 1.71], [4595354, 17640, 1.68], [4613034, 17640, 1.82], [4630714, 17640, 1.83]] }, 5: { like: 1, lay: [3, 2, 2], at: [[4648394, 21168, 1.08], [4669602, 21168, 1.26], [4690810, 21168, 1.24], [4712018, 21168, 1.23], [4733226, 21168, 1.17], [4754434, 21168, 1.09], [4775642, 21168, 1.27]] } },
  kick: { 9: { like: 1, by: 2, lay: [3, 2, 2], at: [[1410134, 10143, 1.15], [1421199, 10143, 1.14], [1432264, 10143, 1.1], [1443329, 10143, 0.88], [1454394, 10143, 0.9], [1465459, 10143, 1.15], [1476524, 10143, 1.15]] }, 10: { like: 4, by: 2, lay: [3, 2, 2], at: [[1487589, 14553, 1.01], [1504167, 14553, 0.89], [1520745, 14553, 0.89], [1537323, 14553, 0.91], [1553901, 14553, 0.88], [1570479, 14553, 1.15], [1587057, 14553, 1.13]] } },
  htom: { 4: { like: 0, by: 2, lay: [3, 2, 2], at: [[1603635, 17640, 0.94], [1621315, 17640, 1.02], [1638995, 17640, 0.96], [1656675, 17640, 0.93], [1674355, 17640, 0.9], [1692035, 17640, 1.15], [1709715, 17640, 1.02]] } },
  ltom: { 4: { like: 0, by: 2, lay: [3, 2, 2], at: [[1727395, 25357, 0.93], [1752792, 25357, 0.91], [1778189, 25357, 0.91], [1803586, 25357, 0.93], [1828983, 25357, 0.92], [1854380, 25357, 0.95], [1879777, 25357, 0.9]] }, 5: { like: 0, by: 2, lay: [3, 2, 2], at: [[1905174, 20948, 1.16], [1926162, 20948, 1.17], [1947150, 20948, 1.15], [1968138, 20948, 1.16], [1989126, 20948, 1.12], [2010114, 20948, 1.26], [2031102, 20948, 1.22]] } },
  funeral: { 4: { like: 1, by: 4, lay: [2, 2, 2], at: [[2052090, 28665, 1.15], [2080795, 28665, 1.22], [2109500, 28665, 1.19], [2138205, 28665, 1.24], [2166910, 28665, 1.34], [2195615, 28665, 1.44]] }, 5: { like: 0, by: 4, lay: [2, 2, 2], at: [[2224320, 7277, 1.33], [2231637, 7277, 1.32], [2238954, 7277, 1.4], [2246271, 7277, 1.29], [2253588, 7277, 1.34], [2260905, 7277, 1.53]] }, 6: { like: 1, by: 4, at: [[2268222, 34178, 1.11], [2302440, 34178, 1.19]] }, 7: { like: 1, by: 4, at: [[2336658, 27563, 1.55], [2364261, 27563, 1.28]] }, 8: { like: 1, by: 4, at: [[2391864, 26460, 0.68]] }, 9: { like: 1, by: 4, at: [[2418364, 31973, 0.91]] }, 10: { like: 3, by: 4, lay: [2, 2, 2], at: [[2450377, 24255, 1.22], [2474672, 24255, 1.04], [2498967, 24255, 0.84], [2523262, 24255, 0.86], [2547557, 24255, 1.08], [2571852, 24255, 1.18]] } },
  tamb: { 10: { like: 5, lay: [4, 2, 2], at: [[2596147, 18522, 1.28], [2614709, 18522, 1.34], [2633271, 18522, 1.15], [2651833, 18522, 1.1], [2670395, 18522, 1.02], [2688957, 18522, 1.14], [2707519, 18522, 1.15], [2726081, 18522, 1.64]] }, 11: { like: 0, at: [[2744643, 15876, 1.0], [2760559, 12498, 0.9], [2773097, 12219, 1.07], [2785356, 12490, 0.98]] }, 12: { like: 1, lay: [5, 5], at: [[2797886, 11466, 1.01], [2809392, 11466, 0.82], [2820898, 11466, 0.77], [2832404, 11466, 0.79], [2843910, 11466, 0.88], [2855416, 11466, 0.85], [2866922, 11466, 0.92], [2878428, 11466, 0.88], [2889934, 11466, 0.87], [2901440, 11466, 0.89]] }, 13: { like: 3, at: [[2912946, 50714, 0.9], [2963700, 50714, 0.87], [3014454, 50714, 1.01]] }, 14: { like: 8, at: [[3065208, 41895, 1.01], [3107143, 41895, 1.26], [3149078, 41895, 1.34]] } },
  chat: { 6: { like: 0, lay: [3, 2, 2], at: [[3191013, 13230, 0.48], [3204283, 13230, 0.73], [3217553, 13230, 0.72], [3230823, 13230, 0.52], [3244093, 13230, 0.66], [3257363, 13230, 0.57], [3270633, 13230, 0.75]] } },
  ohat: { 6: { like: 0, lay: [2, 1, 1], at: [[3283903, 55125, 0.76], [3339068, 55125, 0.85], [3394233, 55125, 0.83], [3449398, 55125, 0.68]] } },
  phat: { 3: { like: 0, lay: [2, 1, 1], at: [[3504563, 10584, 0.57], [3515187, 10584, 0.59], [3525811, 10584, 0.55], [3536435, 10584, 0.62]] } },
  crash: { 4: { like: 1, by: 2, lay: [1, 1, 1], at: [[3547059, 72765, 0.67], [3619864, 72765, 0.6], [3692669, 72765, 0.61]] } },
  ride: { 3: { like: 0, lay: [2, 1, 1], at: [[3765474, 79380, 1.3], [3844894, 79380, 1.33], [3924314, 79380, 0.68], [4003734, 79380, 1.31]] } },
  bell: { 4: { like: 2, by: 2, at: [[4083154, 101430, 1.42]] }, 5: { like: 2, by: 4, lay: [1, 1, 1], at: [[4184624, 52920, 1.9], [4237584, 52920, 1.9], [4290544, 52920, 1.9]] }, 6: { like: 2, by: 2, at: [[4343504, 88200, 1.32]] } },
  snare: { 13: { like: 1, lay: [4, 5, 3], at: [[492350, 21168, 1.06], [513678, 21168, 1.01], [535006, 21168, 1.06], [556334, 21168, 1.07], [577662, 15876, 1.01], [593698, 15876, 0.97], [609734, 15876, 0.98], [625770, 15876, 0.95], [641806, 15876, 0.99], [657842, 21168, 1.14], [679170, 21168, 1.16], [700498, 21168, 1.16]] }, 14: { like: 6, lay: [4, 5, 3], at: [[721826, 21168, 1.11], [743154, 21168, 1.23], [764482, 21168, 1.05], [785810, 21168, 1.21], [807138, 15876, 0.91], [823174, 15876, 0.89], [839210, 15876, 0.89], [855246, 15876, 0.89], [871282, 15876, 0.87], [887318, 21168, 1.22], [908646, 21168, 1.16], [929974, 21168, 1.17]] }, 15: { like: 9, lay: [4, 5, 3], at: [[951302, 21168, 1.12], [972630, 21168, 1.16], [993958, 21168, 1.16], [1015286, 21168, 1.3], [1036614, 15876, 1.1], [1052650, 15876, 1.16], [1068686, 15876, 1.04], [1084722, 15876, 0.95], [1100758, 15876, 0.93], [1116794, 21168, 1.32], [1138122, 21168, 1.17], [1159450, 21168, 1.23]] }, 16: { like: 7, lay: [4, 5, 3], at: [[1180778, 21168, 1.18], [1202106, 21168, 1.2], [1223434, 21168, 1.12], [1244762, 21168, 1.07], [1266090, 15876, 0.97], [1282126, 15876, 1.0], [1298162, 15876, 1.0], [1314198, 15876, 0.89], [1330234, 15876, 0.89], [1346270, 21168, 1.12], [1367598, 21168, 1.08], [1388926, 21168, 1.24]] } },
  spoons: { 4: { like: 0, at: [[498, 5574, 3.27], [31173, 5906, 5], [209684, 11025, 2.86], [6513, 11025, 4.49], [132265, 11025, 2.47], [37521, 11025, 4.33], [160860, 11025, 4.69], [24841, 5442, 6.8]] }, 5: { like: 0, at: [[18837, 5563, 6.05], [173074, 6621, 5.38], [49365, 6818, 6.74], [222266, 5641, 4.48], [56624, 4805, 7.29], [240435, 4921, 5.08], [144057, 4316, 7.29]] }, 6: { like: 1, at: [[498, 17640, 3.56], [31173, 17640, 4.68], [155203, 17430, 5.16], [114928, 16895, 3.32], [80077, 16853, 4.54], [191920, 17322, 6.43]] }, 7: { like: 2, at: [[103398, 28425, 3.32], [180137, 29105, 5.8], [228348, 28873, 4.84]] } },
  bottle: { 0: { like: 0, at: [[269362, 18522, 1.18], [288060, 18522, 1.06], [306758, 18522, 1.03], [325456, 17595, 0.96], [343227, 18522, 0.91]] }, 1: { like: 1, at: [[361925, 19845, 1.01], [381946, 16773, 2.09], [398895, 14445, 2.16]] }, 2: { like: 2, at: [[413516, 78498, 0.48]] } }
};
// The real one nearest to each made-up one, for swapping a whole beat over at once. Ones with a character of their own, like the drum machines and the brushes, have none.
const REALER = { kick: { 0: 9, 1: 9, 2: 10, 4: 10, 5: 9, 7: 9 }, funeral: { 0: 5, 1: 4, 2: 5, 3: 10 }, snare: { 0: 13, 1: 13, 4: 15, 5: 14, 6: 14, 8: 15, 9: 15 }, tamb: { 0: 10, 1: 12, 2: 11, 3: 13, 4: 12, 5: 10, 7: 10, 8: 14 }, chat: { 0: 6, 1: 6, 3: 6 }, ohat: { 0: 6, 1: 6, 3: 6 }, phat: { 0: 3 }, crash: { 0: 4, 1: 4 }, ride: { 0: 3, 2: 3 }, htom: { 0: 4, 1: 4 }, ltom: { 0: 4, 1: 5 }, bell: { 2: 4 }, spoons: { 0: 4, 1: 6 }, rim: { 0: 3, 1: 4 } }, realOf = (id, v) => (REALER[kindKey(id)] || {})[v];
// The made-up sounds that a recording replaced are off the menus. They still play in a beat that was saved with one. Boom stays: nothing recorded goes that low.
const gone = (id, v) => realOf(id, v) !== undefined && !(kindKey(id) === 'kick' && v === 4), RETIRED = ['hand'];   // a whole voice: every one of its sounds is also a conga's or a cajon's
let reel = null; const thread = pcm => { reel = pcm; }, taped = (id, v) => !!(TAPE[kindKey(id)] && TAPE[kindKey(id)][v]), rolling = () => !!reel, layers = (id, v) => taped(id, v) && TAPE[kindKey(id)][v].lay || null, takesOf = (id, v, all) => { if (!taped(id, v)) return 0; const T = TAPE[kindKey(id)][v]; return T.lay ? all ? T.at.length : T.lay[0] : Math.min(8, T.at.length); };
const FILL = Float32Array.from({ length: 10 }, (_, j) => Math.sin(Math.PI * (j + .5)) / (Math.PI * (j + .5)) * Math.cos(Math.PI * (j + .5) / 21) ** 2), FSUM = 2 * FILL.reduce((a, b) => a + b);
function twice(x) { const n = x.length, y = new Float32Array(n * 2); for (let i = 0; i < n; i++) { y[i * 2] = x[i]; let s = 0; for (let j = 0; j < 10; j++) s += FILL[j] * ((i - j >= 0 ? x[i - j] : 0) + (i + 1 + j < n ? x[i + 1 + j] : 0)); y[i * 2 + 1] = s / FSUM; } return y; }
function cut(T, P, seed) {                                     // one take, at the pitch and length asked for. Pitch and speed move together, as they do on a sampler
  const [s, m, g = 1] = T.at[(seed - 1) % T.at.length], q = 44100 / P.sr * P.k, n = m * (T.by || 1); let x = new Float32Array(m); for (let i = 0; i < m; i++) x[i] = (reel[s + i] || 0) / 32768; for (let b = T.by || 1; b > 1; b /= 2) x = twice(x); for (let i = 0; i < n; i++) { const v = x[i] * g, a = Math.abs(v); x[i] = (a < .8 ? v : Math.sign(v) * (.8 + .8 * Math.tanh((a - .8) / .8))) * Math.min(1, i / 12, (n - i) / 350); }   // real strikes have a spike a thousandth of a second long. Rounding it off lets the rest be heard
  if (q > 1.05) { const k = 1 - Math.exp(-6.2832 * .42 / q); for (let j = 0; j < 2; j++) { let y = 0; for (let i = 0; i < n; i++) { y += k * (x[i] - y); x[i] = y; } } }
  if (Math.abs(q - 1) > 1e-6) { const N = Math.max(1, Math.floor((n - 1) / q)), y = new Float32Array(N); for (let i = 0; i < N; i++) { const p = i * q, k = Math.floor(p), t = p - k, a = k ? x[k - 1] : 0, b = x[k], c = k + 1 < n ? x[k + 1] : 0, d = k + 2 < n ? x[k + 2] : 0; y[i] = b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); } x = y; }
  if (P.d < .999) { const N = Math.max(32, Math.round(x.length * P.d)), k = Math.round(N * .35); x = x.slice(0, N); for (let i = k; i < N; i++) x[i] *= Math.cos((i - k) / (N - k) * Math.PI / 2) ** 2; }
  if (P.d > 1.001) { const at = Math.min(x.length >> 2, Math.round(P.sr * .03)), tail = x.slice(at), z = tail.length > P.sr * .12 ? stretch([tail], P.sr, 1 / P.d)[0] : null; if (z) { const y = new Float32Array(at + z.length), f = Math.round(P.sr * .02); y.set(x.subarray(0, at)); y.set(z, at); for (let i = 0; i < f && i < y.length; i++) y[y.length - 1 - i] *= i / f; x = y; } }
  return x;
}
// The Wires dial on a recorded snare: everything above the drum's own body, turned up or down once the stick has landed.
function wires(x, sr, part) {
  if (part === 1) return x; const k = 1 - Math.exp(-6.2832 * 2200 / sr), g = part < 1 ? (part - 1) * .97 : (part - 1) * 1.1; let a = 0, b = 0, p0 = 0, p1 = 0; for (let i = 0; i < x.length; i++) { p0 = Math.max(p0, Math.abs(x[i])); a += k * (x[i] - a); b += k * (a - b); x[i] += (x[i] - b) * g * (1 - .6 * Math.exp(-i / sr / .006)); p1 = Math.max(p1, Math.abs(x[i])); } return p1 > p0 * 1.1 ? scaled(x, p0 * 1.1 / p1) : x;
}
const scaled = (x, g) => { for (let i = 0; i < x.length; i++) x[i] *= g; return x; };
// ---------- how hard it's struck, and how dirty it gets ----------
// hard: above 0 the first hundredth of a second gets brighter and a small tick lands with it, like a hard stick. Below 0 the strike is muffled and opens up, like felt or a thumb. How bright the sound is to begin with sets how far down that goes.
function harden(x, sr, h) {
  if (Math.abs(h) < .005) return x; const n = x.length, y = Float32Array.from(x); let pk = 0; for (const v of x) { const a = Math.abs(v); if (a > pk) pk = a; } if (!pk) return x; let s = 0; while (s < n && Math.abs(x[s]) < pk * .04) s++;
  if (h > 0) {
    const a = 1 - Math.exp(-6.2832 * 1600 / sr), b1 = 1 - Math.exp(-6.2832 * 2400 / sr), b2 = 1 - Math.exp(-6.2832 * 9000 / sr), r = rng(77), N = Math.min(n, s + Math.ceil(sr * .06)), top = pk * 1.05; let l1 = 0, l2 = 0, t1 = 0, t2 = 0;
    for (let i = s; i < N; i++) { const t = (i - s) / sr; l1 += a * (x[i] - l1); l2 += a * (l1 - l2); t1 += b2 * (r() * 2 - 1 - t1); t2 += b1 * (t1 - t2); const v = x[i] + h * (2.4 * (x[i] - l2) * Math.exp(-t / .009) + 1.7 * pk * (t1 - t2) * Math.exp(-t / .0018)), q = Math.abs(v); y[i] = q < top ? v : Math.sign(v) * (top + pk * .3 * Math.tanh((q - top) / (pk * .3))); }
    const E = Math.min(n, s + Math.ceil(sr * .15)); let e0 = 0, e1 = 0; for (let i = s; i < E; i++) { e0 += x[i] * x[i]; e1 += y[i] * y[i]; } const g = Math.pow(e0 / (e1 || 1e-9), .32); if (g < .999) for (let i = 0; i < n; i++) y[i] *= g; return y;
  }
  const H = -h, M = Math.min(n, s + Math.ceil(sr * .05)); let z = 0, e0 = 0, e1 = 0, l1 = 0, l2 = 0; for (let i = s + 1; i < M; i++) if (x[i] * x[i - 1] < 0) z++; const f0 = Math.min(3200, Math.max(200, z / 2 / Math.max(.004, (M - s) / sr) * .4)), on = H * .005 * sr;
  for (let i = s; i < n; i++) { const t = (i - s) / sr, w = H * Math.exp(-t / .05), k = 1 - Math.exp(-6.2832 * Math.min(sr * .4, 18000 * Math.pow(f0 / 18000, w)) / sr); l1 += k * (x[i] - l1); l2 += k * (l1 - l2); const m = Math.min(1, w * 14); y[i] = (l2 * m + x[i] * (1 - m)) * (i - s < on ? (i - s) / on : 1); }
  const E = Math.min(n, s + Math.ceil(sr * .15)); for (let i = s; i < E; i++) { e0 += x[i] * x[i]; e1 += y[i] * y[i]; } const g = Math.min(4, Math.pow(e0 / (e1 || 1e-9), .42)); for (let i = 0; i < n; i++) y[i] *= g; return y;
}
// grit: a worn-out amp, then a worn-out sampler. It's worked out at four times the rate so it stays warm and not glassy, and kept about as loud as it was. The first quarter of the dial blends it in.
function grit(x, sr, a) {
  if (!(a > .005)) return x; const n = x.length, y = new Float32Array(n); let pk = 0; for (const v of x) { const q = Math.abs(v); if (q > pk) pk = q; } if (!pk) return x;
  const g = 1 + 4 * a + 26 * a * a, b = .2 * a, tb = Math.tanh(b), w = Math.max(0, a - .45) * 1.3, st = Math.pow(2, 6.5 * a - 10), lp = 1 - Math.exp(-6.2832 * Math.min(sr * .45, 22000 - 15000 * a) / sr), hp = Math.exp(-6.2832 * 22 / sr), wet = Math.min(1, a * 4), z = i => i >= 0 && i < n ? x[i] : 0; let l = 0, d0 = 0, d1 = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let q = 0; q < 4; q++) { const t = (q - 1.5) / 4, k = t < 0 ? i - 1 : i, f = t < 0 ? t + 1 : t, A = z(k - 1), B = z(k), C = z(k + 1), D = z(k + 2), u = (B + .5 * f * (C - A + f * (2 * A - 5 * B + 4 * C - D + f * (3 * (B - C) + D - A)))) / pk * g; s += (Math.tanh(u + b) - tb) * (1 - w) + Math.max(-1, Math.min(1, u * 1.6)) * w; } s /= 4; const c = s + (Math.round(s / st) * st - s) * Math.min(1, a * 1.1); l += lp * (c - l); d1 = hp * (d1 + l - d0); d0 = l; y[i] = d1; }
  const W = Math.max(1, Math.round(sr * .06)), loud = z => { let e = 0, m = 0; for (let i = 0; i < n; i++) { e += z[i] * z[i] - (i >= W ? z[i - W] * z[i - W] : 0); if (e > m) m = e; } return Math.sqrt(m); }; let q = 0; for (const v of y) q = Math.max(q, Math.abs(v)); const k = Math.min(loud(x) / (loud(y) || 1) * (1 + .12 * a), pk * 1.12 / (q || 1)), f = Math.min(n, Math.round(sr * .03)); for (let i = 0; i < n; i++) y[i] = y[i] * k * wet + x[i] * (1 - wet); for (let i = 0; i < f; i++) y[n - 1 - i] *= i / f; return y;
}

function render(id, v, o = {}) {
  const lane = LANES.find(l => l.id === id), sr = o.sr || 44100, out = [];
  for (let c = 0; c < (lane.st ? 2 : 1); c++) {
    const part = o.part === undefined ? 1 : o.part, drop = o.drop || 0, tp1 = taped(id, v) && TAPE[lane.syn || id][v], P = { sr, k: Math.pow(2, (o.tune || 0) / 12), d: o.decay || 1, r: rng((o.seed || 1) * 31 + c * 977 + v * 7), bend: Math.pow(2, drop / 12), btime: o.glide || 1, part: PART[lane.syn || id] ? part : 1, bent: false, tp: .04 };
    const kind = lane.syn || id, w = tp1 ? tp1.like : Math.min(v, lane.vars.length - 1), K = REAL[kind] && REAL[kind][w]; let x = tp1 && reel ? cut(tp1, P, o.seed || 1) : K ? real(kind, w, P) : V[kind](P, w);
    if (drop && !P.bent) x = warped(x, sr, drop, P.tp * P.btime);
    out.push(grit(harden(tp1 && reel ? scaled(kind === 'snare' ? front(wires(x, sr, part), sr, 1, o.attack || 0) : front(x, sr, part, o.attack || 0), lane.lvl) : finish(front(x, sr, PART[kind] && (K || OWNPART[kind]) ? 1 : part, o.attack || 0), sr, lane.lvl * (K ? K.p : EVEN[kind + w] || 1)), sr, o.hard || 0), sr, o.grit || 0));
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

// Work out the home note of a recording: which notes ring and for how long, what the bass and the chords do, and where it starts and comes to rest. n counts up from C, m is 1 for minor, c is how many hundredths of a semitone the recording sits from A = 440, and sure says whether it came well ahead of the next home note.
function findKey(x, sr) {
  const D = Math.max(1, Math.round(sr / 11025)), R = sr / D, T = 16 * D + 1, fir = new Float32Array(T); let fs = 0;
  for (let i = 0; i < T; i++) { const k = i - (T - 1) / 2, a = Math.PI * k * .9 / D; fs += fir[i] = (k ? Math.sin(a) / a : 1) * (.54 - .46 * Math.cos(6.2831853 * i / (T - 1))); }
  const n = Math.floor((x.length - T) / D); if (n < R) return null; const y = new Float32Array(n); for (let i = 0, p = 0; i < n; i++, p += D) { let s = 0; for (let j = 0; j < T; j++) s += x[p + j] * fir[j]; y[i] = s / fs; }
  const N = 8192, H = N / 2, hop = Math.max(2048, Math.floor(n / 1400)), win = new Float32Array(N), re = new Float64Array(N), im = new Float64Array(N), cs = new Float64Array(H), sn = new Float64Array(H); for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(6.2831853 * i / N); for (let i = 0; i < H; i++) { cs[i] = Math.cos(6.283185307 * i / N); sn[i] = -Math.sin(6.283185307 * i / N); }
  const fft = () => { for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } } for (let L = 2; L <= N; L <<= 1) { const h = L >> 1, st = N / L; for (let i = 0; i < N; i += L) for (let j = 0, k = 0; j < h; j++, k += st) { const a = i + j, b = a + h, ur = re[b] * cs[k] - im[b] * sn[k], ui = re[b] * sn[k] + im[b] * cs[k]; re[b] = re[a] - ur; im[b] = im[a] - ui; re[a] += ur; im[a] += ui; } } };
  const lo = Math.ceil(60 * N / R), hi = Math.min(H - 2, Math.floor(2200 * N / R)), mag = new Float64Array(H), F = []; let top = 0;
  for (let p = 0; p + N <= Math.max(n, N); p += hop) {
    let e = 0; for (let i = 0; i < N; i++) { const v = p + i < n ? y[p + i] : 0; re[i] = v * win[i]; im[i] = 0; e += re[i] * re[i]; } e = Math.sqrt(e / N); fft(); for (let i = lo - 2; i <= hi + 2 && i < H; i++) mag[i] = Math.hypot(re[i], im[i]);
    let mx = 0; for (let i = lo; i <= hi; i++) if (mag[i] > mx) mx = mag[i]; const P = []; for (let i = lo; i <= hi; i++) { const a = mag[i - 1], b = mag[i], c = mag[i + 1]; if (b <= a || b < c || b < mx * .02) continue; let s = 0, q = 0; for (let j = Math.max(lo, i - 14); j <= Math.min(hi, i + 14); j++) if (Math.abs(j - i) > 3) { s += mag[j]; q++; } if (b < 2.2 * s / q) continue; const la = Math.log(a + 1e-12), lb = Math.log(b + 1e-12), lc = Math.log(c + 1e-12), d = .5 * (la - lc) / (la - 2 * lb + lc); P.push([69 + 12 * Math.log2((i + d) * R / N / 440), Math.sqrt(b / mx)]); }
    F.push({ e, P }); if (e > top) top = e;
  }
  const loud = F.filter(f => f.e > top * .03 && f.P.length); if (!loud.length) return null;
  let a = 0, b = 0, ww = 0; for (const f of loud) for (const [m, w] of f.P) if (m > 45) { const u = 6.283185307 * m; a += w * w * Math.cos(u); b += w * w * Math.sin(u); ww += w * w; } const c = Math.atan2(b, a) / 6.283185307, hold = Math.hypot(a, b) / (ww || 1); if (hold < .16) return null;   // notes line up with one tuning. Talk and hiss don't
  // each peak could be a note, or the 2nd to 5th overtone of a lower one, so it votes for all of them
  const OV = [[0, 1], [12, .5], [19.02, .35], [24, .2], [27.86, .12]], chroma = fr => { const v = new Float64Array(12); for (const [m, w] of fr.P) for (const [h, g] of OV) { const z = m - c - h, k = Math.round(z), d = z - k; if (z > 34 && Math.abs(d) < .4) v[(k % 12 + 12) % 12] += w * g * Math.pow(Math.cos(Math.PI * d), 2); } let s = 0; for (const q of v) s += q; if (s) for (let i = 0; i < 12; i++) v[i] /= s; return v; };
  const bassOf = fr => { const v = new Float64Array(12), L = fr.P.filter(q => q[0] < 57 && q[1] > .3).sort((p, q) => p[0] - q[0])[0]; if (L) v[((Math.round(L[0] - c)) % 12 + 12) % 12] = L[1]; return v; };
  const all = new Float64Array(12), bass = new Float64Array(12), end = new Float64Array(12), start = new Float64Array(12), chords = new Float64Array(24), last = loud.length, tail = Math.max(1, Math.round(3.5 * R / hop)); const V = loud.map(chroma); loud.forEach((f, i) => { const w = Math.sqrt(f.e / top), v = V[i], l = bassOf(f); for (let k = 0; k < 12; k++) { all[k] += v[k] * w; bass[k] += l[k] * w; if (i >= last - tail) end[k] += v[k] + l[k]; if (i < tail) start[k] += v[k] + l[k]; }
    const z = new Float64Array(12); for (let j = Math.max(0, i - 2); j <= Math.min(last - 1, i + 2); j++) { const q = V[j]; for (let k = 0; k < 12; k++) z[k] += q[k]; } let bs = -1, bk = 0, nr = 0; for (const q of z) nr += q * q; for (let r = 0; r < 12; r++) for (let m = 0; m < 2; m++) { const s = z[r] + .9 * z[(r + (m ? 3 : 4)) % 12] + .95 * z[(r + 7) % 12] + .15 * z[r] + .6 * l[r]; if (s > bs) { bs = s; bk = r * 2 + m; } } chords[bk] += w; });
  const unit = v => { let s = 0; for (const q of v) s += q; return v.map(q => s ? q / s : 0); }, A = unit(all), B = unit(bass), E = unit(end), O = unit(start), K = unit(chords);
  const PRO = [[.748, .06, .488, .082, .67, .46, .096, .715, .104, .366, .057, .4], [.712, .084, .474, .618, .049, .46, .105, .747, .404, .067, .133, .33]], L = [];
  for (let r = 0; r < 12; r++) for (const m of [0, 1]) {
    const p = PRO[m], th = (r + (m ? 3 : 4)) % 12, f = (r + 7) % 12, q = (r + 5) % 12, rest = v => v[r] + .8 * v[f] + .6 * v[th], ch = (d, o) => K[(r + d) % 12 * 2 + o]; let ma = 0, mp = 0, s = 0, u = 0, w = 0; for (let i = 0; i < 12; i++) { ma += A[i] / 12; mp += p[i] / 12; } for (let i = 0; i < 12; i++) { const g = A[(i + r) % 12] - ma, z = p[i] - mp; s += g * z; u += g * g; w += z * z; }
    L.push({ n: r, m, s: s / Math.sqrt(u * w || 1) + .3 * B[r] + .1 * B[f] + .9 * rest(E) + .8 * rest(O) + .5 * ch(0, m) + .2 * (K[f * 2] + (m ? .5 * K[f * 2 + 1] : 0)) + .5 * (K[q * 2 + m] + .5 * K[q * 2 + 1 - m]) + .5 * (m ? ch(10, 0) + ch(8, 0) : ch(9, 1) + .5 * ch(2, 1)) });
  }
  L.sort((p, q) => q.s - p.s); const top1 = L[0], alt = []; for (const q of L) if (q.n !== top1.n && !alt.some(z => z.n === q.n) && alt.length < 3) alt.push({ n: q.n, m: q.m });
  return { n: top1.n, m: top1.m, c: Math.round(c * 100), sure: hold > .35 && top1.s - L.find(q => q.n !== top1.n).s > .3, alt };
}

// The steady note in one recorded sound, in Hz, or 0 if it doesn't hold one. A hum or a string repeats itself exactly, so look for that first. A drum doesn't, so look next for one tone standing clear of the rest.
function findNote(x, sr) {
  const D = Math.max(1, Math.round(sr / 11025)), R = sr / D, n = Math.floor(x.length / D); if (n < R * .05) return 0; const y = new Float32Array(n); let top = 0, at = 0; for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < D; j++) s += x[i * D + j]; y[i] = s / D; const v = Math.abs(y[i]); if (v > top) { top = v; at = i; } } if (top < 1e-4) return 0;
  const from = Math.min(at + Math.round(R * (n > R * .3 ? .045 : .012)), n >> 1), W = 512, far = Math.floor(R / 34), got = []; let all = 0;
  for (let p = from; p + W + far < n && p < from + R * 2; p += 256) {
    let e = 0; for (let i = 0; i < W; i++) e += y[p + i] * y[p + i]; if (e < top * top * W * 2e-4) continue; all += e; const z = new Float32Array(far + 1); for (let l = 4; l <= far; l++) { let c = 0, q = 0; for (let i = 0; i < W; i++) { const b = y[p + i + l]; c += y[p + i] * b; q += b * b; } z[l] = c / Math.sqrt(e * q || 1); }
    let l = 4; while (l < far && z[l] > 0) l++; let hi = 0; for (let i = l; i < far; i++) if (z[i] > hi) hi = z[i]; if (hi < .86) continue; while (l < far - 1 && !(z[l] > hi * .93 && z[l] >= z[l - 1] && z[l] > z[l + 1])) l++; if (l >= far - 1) continue; const a = z[l - 1], b = z[l], c = z[l + 1]; got.push([R / (l + .5 * (a - c) / (a - 2 * b + c || 1)), e]);
  }
  const N = 8192, m = new Float64Array(N / 2), len = Math.min(n - from, N), lo = Math.ceil(34 * N / R), hi2 = Math.min(N / 2 - 1, Math.floor(2600 * N / R)); if (len < R * .03) return 0; let b = lo, sum = 0; const u = new Float32Array(len); for (let i = 0; i < len; i++) u[i] = y[from + i] * (.5 + .5 * Math.cos(3.14159265 * i / len));
  for (let q = lo; q < hi2; q++) { let re = 0, im = 0; const w = 6.283185307 * q / N, cw = 2 * Math.cos(w); let s1 = 0, s2 = 0; for (let i = 0; i < len; i++) { const s0 = u[i] + cw * s1 - s2; s2 = s1; s1 = s0; } re = s1 - s2 * Math.cos(w); im = s2 * Math.sin(w); m[q] = re * re + im * im; sum += m[q]; if (m[q] > m[b]) b = q; }
  got.sort((a, b) => a[0] - b[0]); const held = got.reduce((s, g) => s + g[1], 0); if (got.length && held > all * .5) { const mark = f => { let s = 0; for (const g of got) if ((s += g[1]) >= held * f) return g[0]; return got[got.length - 1][0]; }; const f = mark(.5), near = h => { let s = 0; for (let q = Math.max(lo, Math.floor(f * h * .965 * N / R)); q <= Math.min(hi2, f * h * 1.036 * N / R); q++) s += m[q]; return s; }; if (Math.log2(mark(.75) / mark(.25)) * 1200 < 120 && near(1) + near(2) > sum * .3) return f; }   // its own note or the octave above has to be there, or it's only a coincidence
  let e = 0; for (let q = Math.floor(b * .965); q <= b * 1.036; q++) e += m[q]; const side = []; for (let q = Math.max(lo, Math.floor(b * .8)); q <= Math.min(hi2, b * 1.25); q++) if (q < b * .93 || q > b * 1.07) side.push(m[q]); side.sort((p, q) => p - q);
  return side.length && e / sum > .28 && m[b] > 14 * (side[side.length >> 1] || 1e-12) ? b * R / N : 0;
}

// Listen to a whole recording for where its parts change. Runs in the worker, so it leans on nothing outside itself. Gives, 100 times a second, how loud 24 bands are, which of the 12 notes ring and where things get struck, and lists the stops.
function hearSong(x, sr) {
  const D = Math.max(1, Math.round(sr / 11025)), R = sr / D, T = 8 * D + 1, fir = new Float32Array(T); let fs = 0; for (let i = 0; i < T; i++) { const k = i - (T - 1) / 2, a = Math.PI * k * .92 / D; fs += fir[i] = (k ? Math.sin(a) / a : 1) * (.54 - .46 * Math.cos(6.2831853 * i / (T - 1))); }
  const n = Math.floor(x.length / D), y = new Float32Array(n), half = (T - 1) >> 1; for (let i = 0; i < n; i++) { let s = 0; const p = i * D - half; for (let j = 0; j < T; j++) { const q = p + j; if (q >= 0 && q < x.length) s += x[q] * fir[j]; } y[i] = s / fs; }
  const N = 1024, H = N / 2, hop = Math.round(R / 100), fr = R / hop, M = Math.max(4, Math.floor(n / hop)), re = new Float64Array(N), im = new Float64Array(N), cs = new Float64Array(H), sn = new Float64Array(H), win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = .5 - .5 * Math.cos(6.2831853 * i / N); for (let i = 0; i < H; i++) { cs[i] = Math.cos(6.283185307 * i / N); sn[i] = -Math.sin(6.283185307 * i / N); }
  const fft = () => { for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } } for (let L = 2; L <= N; L <<= 1) { const h = L >> 1, st = N / L; for (let i = 0; i < N; i += L) for (let j = 0, k = 0; j < h; j++, k += st) { const a = i + j, b = a + h, ur = re[b] * cs[k] - im[b] * sn[k], ui = re[b] * sn[k] + im[b] * cs[k]; re[b] = re[a] - ur; im[b] = im[a] - ui; re[a] += ur; im[a] += ui; } } };
  const BN = 24, edge = []; for (let b = 0; b <= BN; b++) edge.push(Math.min(H, Math.round(Math.max(b + 2, 45 * Math.pow(5200 / 45, b / BN) * N / R)))); const bands = new Float32Array(M * BN), notes = new Float32Array(M * 12), pc = new Int8Array(H).fill(-1); for (let k = 8; k < H; k++) { const f = k * R / N; if (f > 110 && f < 1800) pc[k] = ((Math.round(69 + 12 * Math.log2(f / 440)) % 12) + 12) % 12; }
  const put = (m, P) => { for (let b = 0; b < BN; b++) { let s = 0; for (let k = edge[b]; k < edge[b + 1]; k++) s += P(k); bands[m * BN + b] = Math.sqrt(s / Math.max(1, edge[b + 1] - edge[b])); } for (let k = 8; k < H; k++) if (pc[k] >= 0) notes[m * 12 + pc[k]] += Math.sqrt(P(k)); };
  for (let m = 0; m < M; m += 2) {                            // two frames to a transform, one in each half of it
    const p = m * hop - H, q = p + hop; for (let i = 0; i < N; i++) { re[i] = p + i >= 0 && p + i < n ? y[p + i] * win[i] : 0; im[i] = q + i >= 0 && q + i < n ? y[q + i] * win[i] : 0; } fft();
    put(m, k => { const j = N - k, a = (re[k] + re[j]) / 2, b = (im[k] - im[j]) / 2; return a * a + b * b; }); if (m + 1 < M) put(m + 1, k => { const j = N - k, a = (im[k] + im[j]) / 2, b = (re[j] - re[k]) / 2; return a * a + b * b; });
  }
  const level = new Float32Array(M); for (let m = 0; m < M; m++) { let s = 0, c = 0; for (let i = m * hop - (hop >> 1); i < m * hop + hop / 2; i++) if (i >= 0 && i < n) { s += y[i] * y[i]; c++; } level[m] = Math.sqrt(s / Math.max(1, c)); }
  let ref = 0; for (const v of bands) ref += v; ref = ref / bands.length * .1 + 1e-9; const lg = bands.map(v => Math.log(1 + v / ref)), hit = new Float32Array(M), low = new Float32Array(M);
  for (let m = 3; m < M; m++) for (let b = 0; b < BN; b++) { const d = lg[m * BN + b] - lg[(m - 3) * BN + b]; if (d > 0) { hit[m] += d; if (b < 7) low[m] += d; } }
  for (const v of [hit, low]) { const W = Math.round(fr * .6), c = new Float64Array(M + 1), o = new Float32Array(M); for (let i = 0; i < M; i++) c[i + 1] = c[i] + v[i]; let s = 0, k = 0; for (let i = 0; i < M; i++) { const a = Math.max(0, i - W), b = Math.min(M, i + W); o[i] = Math.max(0, v[i] - (c[b] - c[a]) / (b - a)); if (o[i] > 0) { s += o[i] * o[i]; k++; } } s = Math.sqrt(s / Math.max(1, k)) || 1; for (let i = 0; i < M; i++) v[i] = Math.min(4, o[i] / s); }
  const loud = [...level].sort((a, b) => a - b)[Math.floor(M * .9)], th = Math.max(1e-6, loud * .085), gaps = []; let i = 0, end = M; while (i < M && level[i] < th) i++; const head = i; if (head >= M) return null;
  while (i < M) { if (level[i] >= th) { i++; continue; } let j = i; while (j < M && (level[j] < th || j + 3 < M && level[j + 1] < th && level[j + 2] < th && level[j + 3] < th)) j++; if (j >= M - 2) { end = i; break; } if ((j - i) / fr >= .13) gaps.push([i / fr, j / fr]); i = j; }
  return { M, fr, BN, bands, notes, level, hit, low, gaps, head: head / fr, end: end / fr };
}
const middle = a => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; }, scored = v => { const n = v.length || 1; let m = 0, s = 0; for (const x of v) m += x / n; for (const x of v) s += (x - m) * (x - m) / n; s = Math.sqrt(s) || 1; return Array.from(v, x => (x - m) / s); };
// Every beat, in seconds: the run of evenly spaced strikes that fits best, free to breathe a little with the player
function beatLine(H, bpm) {
  const { M, fr, hit } = H, W = Math.round(fr * 3), sq = new Float64Array(M + 1); for (let i = 0; i < M; i++) sq[i + 1] = sq[i] + hit[i] * hit[i];
  const v = hit.map((h, i) => { const a = Math.max(0, i - W), b = Math.min(M, i + W); return h / (.3 + Math.sqrt((sq[b] - sq[a]) / (b - a)) * 1.2); });   // so a quiet passage counts as much as a loud one
  const pk = i => Math.max(v[i], v[i - 1] || 0, v[i + 1] || 0), run = P => { const D = new Float32Array(M), B = new Int32Array(M).fill(-1); for (let i = 0; i < M; i++) { const lo = Math.max(2, Math.round(P[i] * .7)), hi = Math.round(P[i] * 1.4); let b = 0, k = -1; for (let l = lo; l <= hi && l <= i; l++) { const q = Math.log(l / P[i]), s = D[i - l] - 220 * q * q; if (s > b) { b = s; k = i - l; } } D[i] = v[i] + b; B[i] = k; } let e = M - 1; for (let i = Math.max(0, M - Math.round(P[M - 1] * 1.4)); i < M; i++) if (D[i] > D[e]) e = i; const out = []; while (e >= 0) { out.push(e); e = B[e]; } return out.reverse(); };
  const P = new Float32Array(M).fill(60 / bpm * fr); let out = run(P); for (let go = 0; go < 2 && out.length > 24; go++) { const gap = out.slice(1).map((q, i) => q - out[i]); let j = 0; for (let i = 0; i < M; i++) { while (j + 1 < gap.length && out[j + 1] <= i) j++; if (!i || out[j] === i) { const g = []; let all = 0; for (let q = Math.max(0, j - 20); q < Math.min(gap.length, j + 21); q++) { const w = .02 + Math.min(pk(out[q]), pk(out[q + 1])); g.push([gap[q], w]); all += w; } g.sort((p, q) => p[0] - q[0]); let c = 0, s = 0, t = 0; for (const [d, w] of g) { const u = Math.max(0, Math.min(c + w, all * .75) - Math.max(c, all * .25)); s += d * u; t += u; c += w; } P[i] = s / t; } else P[i] = P[i - 1]; } out = run(P); }   // then again, at the speed it was going just there
  return out.map(e => { let a = 0; if (e > 0 && e < M - 1 && hit[e] > hit[e - 1] && hit[e] >= hit[e + 1]) a = .5 * (hit[e - 1] - hit[e + 1]) / (hit[e - 1] - 2 * hit[e] + hit[e + 1]); return (e + a) / fr + .007; });   // the long window hears a strike 7 ms early
}
// Which beats are "one". Low strikes, chord changes and coming back from a stop all point to it. It may slip if the song drops a beat, but only when a long run of bars says so. lead is how clearly one beat stood out.
function findOnes(H, T, nb) {
  const { M, fr, notes } = H, n = T.length, W = Math.round(fr * .4), at = T.map(t => Math.min(M - 1, Math.max(0, Math.round((t - .007) * fr)))), pk = (v, i) => { let m = 0; for (let k = Math.max(0, i - 3); k <= Math.min(M - 1, i + 3); k++) if (v[k] > m) m = v[k]; return m; };
  const turn = i => { const a = new Float64Array(12), c = new Float64Array(12); for (let m = Math.max(0, i - W); m < i; m++) for (let k = 0; k < 12; k++) a[k] += notes[m * 12 + k]; for (let m = i; m < Math.min(M, i + W); m++) for (let k = 0; k < 12; k++) c[k] += notes[m * 12 + k]; let d = 0, p = 1e-9, q = 1e-9; for (let k = 0; k < 12; k++) { d += a[k] * c[k]; p += a[k] * a[k]; q += c[k] * c[k]; } return Math.min(.6, 1 - d / Math.sqrt(p * q)); };
  const A = scored(at.map(i => pk(H.hit, i))), L = scored(at.map(i => pk(H.low, i))), C = scored(at.map(turn)), e = A.map((v, i) => (v * .6 + L[i] + C[i] * 1.6) / 3.2); for (const [a, b] of H.gaps) if (b - a > .4) { let k = 0; for (let i = 1; i < n; i++) if (Math.abs(T[i] - b) < Math.abs(T[k] - b)) k = i; if (Math.abs(T[k] - b) < .12) e[k] += 4; }
  let cur = Array(nb).fill(0); const back = []; for (let i = 0; i < n; i++) { const nx = [], bk = []; for (let p = 0; p < nb; p++) { let b = (p + nb - 1) % nb, s = cur[b]; for (let q = 0; q < nb; q++) if (cur[q] - 7 > s) { s = cur[q] - 7; b = q; } nx.push(s + (p ? 0 : e[i])); bk.push(b); } cur = nx; back.push(bk); }
  let p = cur.indexOf(Math.max(...cur)); const ones = []; for (let i = n - 1; i >= 0; i--) { if (!p) ones.unshift(i); p = back[i][p]; } const f = Array(nb).fill(0), c = Array(nb).fill(0); e.forEach((v, i) => { f[i % nb] += v; c[i % nb]++; }); const s = f.map((v, i) => v / Math.max(1, c[i])).sort((a, b) => b - a); return { ones, lead: s[0] - (s[1] || 0) };
}
// Bar lines in seconds, from the first sound to the last, with the jitter ironed out over five bars
function lineUp(H, T, ones, nb) {
  const g = middle(T.slice(1).map((v, i) => v - T[i])), bar = g * nb, t = ones.filter(i => i >= 0 && i < T.length).map(i => T[i]); if (t.length < 3) return null; const even = i => i > 0 && i < t.length && Math.abs(t[i] - t[i - 1] - bar) < bar * .12;
  const s = t.map((v, i) => { let a = i, b = i; while (a > i - 2 && even(a)) a--; while (b < i + 2 && even(b + 1)) b++; let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let j = a; j <= b; j++) { const w = 3 - Math.abs(i - j), x = j - i; sw += w; sx += w * x; sy += w * t[j]; sxx += w * x * x; sxy += w * x * t[j]; } const d = sw * sxx - sx * sx; return d ? (sy * sxx - sx * sxy) / d : v; });
  while (s[0] - bar > H.head - g * .6 && s[0] - bar > -g * .6) s.unshift(Math.max(0, s[0] - bar)); const out = s.filter((v, i) => v < H.end - g * .9 && (!i || v > s[i - 1] + .05)).map(v => Math.round(v * 10000) / 10000); return out.length > 2 ? { t: out, end: H.end, beat: g, bar } : null;
}
// Cut the bars into parts. Each bar gets a row of numbers: how loud, what colour, how busy, which notes. The cuts go where they leave each part most like itself, and prefer phrases of four bars. more: below 0 for fewer parts, above for more.
function findParts(H, L, more = 0) {
  const { M, fr, BN, bands, notes, level } = H, n = L.t.length, till = i => i + 1 < n ? L.t[i + 1] : Math.min(L.end, L.t[i] + L.bar), rows = []; let top = -99;
  for (let i = 0; i < n; i++) { const a = Math.min(M - 1, Math.max(0, Math.round(L.t[i] * fr))), z = Math.max(a + 1, Math.min(M, Math.round(till(i) * fr))), w = z - a, e = new Float64Array(BN), c = new Float64Array(12); let r = 0, o = 0, l = 0; for (let m = a; m < z; m++) { for (let k = 0; k < BN; k++) e[k] += bands[m * BN + k] * bands[m * BN + k]; for (let k = 0; k < 12; k++) c[k] += notes[m * 12 + k]; r += level[m] * level[m]; o += H.hit[m]; l += H.low[m]; } let q = 1e-9; for (const v of c) q += v * v; q = Math.sqrt(q); const db = 10 * Math.log10(r / w + 1e-12), f = [db]; for (let k = 0; k < BN; k += 3) f.push((10 * Math.log10(e[k] / w + 1e-12) + 10 * Math.log10(e[k + 1] / w + 1e-12) + 10 * Math.log10(e[k + 2] / w + 1e-12)) / 3); f.push(o / w, l / w, ...Array.from(c, v => v / q)); rows.push(f); top = Math.max(top, db); }
  const still = rows.map((_, i) => { const a = L.t[i], z = till(i); let q = 0; for (const [p, s] of H.gaps) q += Math.max(0, Math.min(z, s) - Math.max(a, p)); return q / Math.max(.05, z - a) > .6; }), dim = rows[0].length, W = d => d === 0 ? 1.3 : d < 9 ? .55 : d === 9 ? .9 : d === 10 ? .5 : .28, Z = rows.map(() => Array(dim).fill(0));
  for (const f of rows) { f[0] = Math.max(top - 32, f[0]); for (let d = 1; d < 9; d++) f[d] = Math.max(-45, f[d]); } for (let d = 0; d < dim; d++) { const v = rows.filter((_, i) => !still[i]).map(f => f[d]); let m = 0, s = 0; for (const q of v) m += q / v.length; for (const q of v) s += (q - m) * (q - m) / v.length; s = Math.max(Math.sqrt(s), d < 9 ? 1.5 : d < 11 ? .02 : .05); rows.forEach((f, i) => { Z[i][d] = still[i] ? 0 : Math.max(-2.5, Math.min(2.5, (f[d] - m) / s)) * W(d); }); }
  const P = Array.from({ length: dim }, () => new Float64Array(n + 1)), Q = new Float64Array(n + 1); for (let i = 0; i < n; i++) { let s = 0; for (let d = 0; d < dim; d++) { P[d][i + 1] = P[d][i] + Z[i][d]; s += Z[i][d] * Z[i][d]; } Q[i + 1] = Q[i] + s; } const spread = (a, b) => { let s = Q[b] - Q[a]; for (let d = 0; d < dim; d++) { const t = P[d][b] - P[d][a]; s -= t * t / (b - a); } return Math.max(0, s); };
  const back = Array(n + 1).fill(0); for (const [a, b] of H.gaps) if (b - a > .4) for (let i = 1; i < n; i++) if (Math.abs(L.t[i] - b) < L.beat * .6) back[i] = 1;   // coming back in after a stop is nearly always a new part
  const jump = scored(rows.map((_, i) => { if (!i || still[i] || still[i - 1]) return 0; let s = 0; for (let d = 0; d < dim; d++) s += (Z[i][d] - Z[i - 1][d]) ** 2; return Math.sqrt(s); })), four = jump.map((_, i) => { const s = [0, 0, 0, 0], c = [0, 0, 0, 0]; for (let j = Math.max(1, i - 24); j < Math.min(n, i + 25); j++) { const q = (j - i) / 14, g = Math.exp(-q * q), k = ((j - i) % 4 + 4) % 4; s[k] += g * jump[j]; c[k] += g; } const v = s.map((q, k) => q / (c[k] || 1)); return v[0] - (v[1] + v[2] + v[3]) / 3; });
  const price = 15 * Math.pow(1.45, -1.25 - more), odd = l => l < 4 ? (4 - l) * 5 : l % 8 === 0 ? -1 : l % 4 === 0 ? 0 : l % 2 === 0 ? 3 : 5, best = new Float64Array(n + 1).fill(1e18), from = new Int32Array(n + 1); best[0] = 0;
  for (let b = 1; b <= n; b++) { if (still[b - 1]) { best[b] = best[b - 1]; from[b] = b - 1; continue; } for (let a = b - 1; a >= 0 && b - a <= 64 && !still[a]; a--) { const c = best[a] + spread(a, b) + (a === 0 || still[a - 1] ? 0 : price * (1 - back[a]) - Math.max(-3, Math.min(4, four[a] * 4))) + odd(b - a) * (b === n || still[b] ? .4 : 1); if (c < best[b]) { best[b] = c; from[b] = a; } } }
  const parts = []; for (let b = n; b > 0; b = from[b]) { const a = from[b], l = parts[0]; if (still[a] && l && l.stop && l.a === b) l.a = a; else parts.unshift({ a, b, stop: still[a] ? 1 : 0 }); } return { parts, rows, Z, still, top };
}
// Give parts that sound alike the same family: close in sound, and closer still if the notes run the same way bar by bar
function likeParts(parts, F) {
  const { Z, rows } = F, n = rows.length, dim = Z[0].length, mean = Array(12).fill(0); for (const f of rows) for (let k = 0; k < 12; k++) mean[k] += f[11 + k] / n; const tune = rows.map(f => { const c = mean.map((m, k) => f[11 + k] - m), q = Math.sqrt(c.reduce((a, v) => a + v * v, 1e-9)); return c.map(v => v / q); }), avg = p => Array.from({ length: dim }, (_, d) => { let s = 0; for (let i = p.a; i < p.b; i++) s += Z[i][d]; return s / (p.b - p.a); }), m = parts.map(avg), K = parts.length;
  const sung = (p, o) => { if (p.b - p.a > o.b - o.a) [p, o] = [o, p]; const l = p.b - p.a, far = Math.min(8, o.b - o.a - l); if (l < 2) return 0; let best = 0; for (let h = 0; h <= far; h++) { let s = 0; for (let k = 0; k < l; k++) for (let j = 0; j < 12; j++) s += tune[p.a + k][j] * tune[o.a + h + k][j]; best = Math.max(best, s / l); } return best; };
  const D = parts.map((p, i) => parts.map((o, j) => { if (i === j) return 0; if (p.stop || o.stop) return p.stop && o.stop ? 0 : 99; let s = 0; for (let d = 0; d < dim; d++) s += (m[i][d] - m[j][d]) ** 2; return Math.sqrt(s) * (1.6 - sung(p, o)); })), G = parts.map((_, i) => [i]), size = i => parts[i].b - parts[i].a;
  for (;;) { let k = [1.05, -1, -1]; for (let a = 0; a < G.length; a++) for (let b = a + 1; b < G.length; b++) { let s = 0, w = 0; for (const i of G[a]) for (const j of G[b]) { const q = size(i) * size(j); s += D[i][j] * q; w += q; } if (s / w < k[0]) k = [s / w, a, b]; } if (k[1] < 0) break; G[k[1]].push(...G[k[2]]); G.splice(k[2], 1); }
  G.forEach(g => g.sort((a, b) => a - b)); G.sort((a, b) => a[0] - b[0]); G.forEach((g, f) => { for (const i of g) parts[i].f = f; });
  for (const p of parts) { let r = 0; for (let i = p.a; i < p.b; i++) r += rows[i][0] / (p.b - p.a); p.db = r; } return parts;
}

root.SYN = { hearSong, beatLine, findOnes, lineUp, findParts, likeParts, LANES, render, impulse, stretch, findTempo, findKey, findNote, thread, taped, rolling, takesOf, layers, realOf, gone, RETIRED, rng, shaped, fallTime, partName, toneOf, touchOf };
if (typeof module !== 'undefined') module.exports = root.SYN;
})(typeof self !== 'undefined' ? self : globalThis);
