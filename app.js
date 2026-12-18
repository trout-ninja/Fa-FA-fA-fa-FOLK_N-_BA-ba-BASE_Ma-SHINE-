// app.js: state, audio engine, screens, saving.
'use strict';
{
const { LANES: BASE, render, impulse, stretch, findTempo } = SYN;
const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), num = (v, d, a, b) => Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, a, b) : d;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const isO = o => !!o && typeof o === 'object' && !Array.isArray(o);
// ---------- voices: the built-in ones, plus any made from recordings, which belong to the beat (S.own[id] = { n: name, k: sound, d: seconds, at }) ----------
const OWNID = /^own-[a-z0-9]{4,24}$/, OWNK = /^[\w-]{3,60}$/, OWNV = ['Natural', 'Punchy', 'Dusty', 'Backwards'], MAXO = 16;
for (const l of BASE) l.nm = l.name; const BY = Object.fromEntries(BASE.map(l => [l.id, l]));
let RS = { k: null };
function roster(o) { const k = JSON.stringify(o || {}); if (RS.k === k) return RS; const mine = Object.entries(o || {}).sort((a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1)).map(([id, x]) => ({ id, name: x.n, nm: esc(x.n), own: x.k, mono: !!x.m, vars: OWNV, vol: .8, pan: 0, verb: .25 })); return RS = { k, mine, all: [...mine, ...BASE], by: { ...BY, ...Object.fromEntries(mine.map(l => [l.id, l])) } }; }
const LANES = () => roster(S.own).all, lane = id => roster(S.own).by[id];
function cleanOwn(o) { const out = {}; for (const id of Object.keys(isO(o) ? o : {}).sort().slice(0, 200)) { const x = o[id]; if (OWNID.test(id) && isO(x) && OWNK.test(x.k) && Object.keys(out).length < MAXO) out[id] = { n: String(x.n || 'My voice').slice(0, 20), k: x.k, d: num(x.d, 0, 0, 10), at: num(x.at, 0, 0, 1e14), ...(x.m ? { m: 1 } : {}) }; } return out; }

// ---------- music data ----------
// A hit's slot is a 1/64 note. Triplets fall between slots, so a hit may carry a third value: how many thirds of a slot it sits past it (1 or 2).
// That puts 48 exact places in a 1/4 note: every 1/64 and every triplet down to 1/32.
// steps are 1/64 notes; beat = steps per beat (24 when the beat is a dotted quarter)
const SIGS = { '2/4': [32, 16], '3/4': [48, 16], '4/4': [64, 16], '5/4': [80, 16], '6/4': [96, 16], '6/8': [48, 24], '7/8': [56, 16], '9/8': [72, 24], '12/8': [96, 24] };
const BAR = 128, MAXP = 300, MAXL = 12, PC = ['#f0e2c4', '#e0ab48', '#86b4c4', '#dc9c98', '#93bf9c', '#de8a52', '#c3a6dc', '#c4ad86'], col = k => PC[k % PC.length];
const lab = i => i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26);   // A to Z, then AA, AB: a section's letter is its place in the song
// grooves: each string covers the groove's bars evenly. x hit, X accent, o soft, f flam
const GROOVES = [
  ['3/4', 'Folk waltz', 1, { kick: 'X.....', rim: '..o.o.', maracas: 'xoxoxo' }],
  ['3/4', 'Driving three', 1, { kick: 'X....x......', snare: '......X...o.', chat: 'x.o.x.o.x.o.' }],
  ['3/4', 'Slow procession', 2, { funeral: 'X.....x.X...', snare: '....o.......', bell: 'o...........' }],
  ['3/4', 'Brush waltz', 1, { kick: 'x.....', snare: '..x.x.', phat: '..x.x.' }, { snare: 3 }],
  ['3/4', 'Half-time three', 2, { kick: 'X....x......X...........', snare: '............X.........oo', chat: 'x.o.x.o.x.o.x.o.x.o.x.o.' }],
  ['3/4', 'Stomp and clap', 1, { stomp: 'X.....', clap: '..x.x.', tamb: '..o.o.' }],
  ['4/4', 'Straight rock', 1, { kick: 'X.......x.x.....', snare: '....X.......X...', chat: 'x.o.x.o.x.o.x.o.' }],
  ['4/4', 'Four on the floor', 1, { kick: 'X...X...X...X...', clap: '....x.......x...', ohat: '..x...x...x...x.', chat: 'o.......o.......' }],
  ['4/4', 'Boom bap', 1, { kick: 'X......x..x.....', snare: '....X.......X..o', chat: 'x.o.x.o.x.o.x.o.' }, {}, 59],
  ['4/4', 'Train beat', 1, { kick: 'X...x...X...x...', snare: 'ooXooooXooXooooX' }, { snare: 3 }],
  ['4/4', 'Bossa', 2, { kick: 'x..xx..xx..xx..xx..xx..xx..xx..x', rim: 'x..x..x...x..x..x..x..x...x..x..', maracas: 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.' }],
  ['4/4', 'Trap rolls', 1, { kick: 'X.............x.....x...........', snare: '................X...............', chat: 'x...x...x...xxxxx...x...xoxoxxxx' }, { kick: 2, snare: 2, chat: 2 }],
  ['4/4', 'Stomp, stomp, clap', 1, { stomp: 'X.x.....X.x.....', clap: '....X.......X...' }, { clap: 2, stomp: 1 }],
  ['4/4', 'Funeral march', 2, { funeral: 'X.......x..xX...X.......x.......', snare: 'x...o.oox...o...x...o.oox.ooxoxo' }, { snare: 4 }],
  ['4/4', 'One drop', 1, { kick: '........X.......', rim: '........X.......', chat: 'x.o.x.o.x.o.x.ox' }, {}, 60],
  ['4/4', 'Shuffle', 1, { kick: 'X.....X....x', snare: '...X.....X..', chat: 'x.xx.xx.xx.x' }],
  ['4/4', 'Half-time shuffle', 1, { kick: 'X....x.....x', snare: '.o..o.Xo..o.', chat: 'x.xx.xx.xx.x' }],
  ['4/4', 'Triplet toms', 1, { kick: 'X.....X.....', htom: '.xx......xx.', ltom: '...xxx.....x', tamb: 'o..o..o..o..' }],
  ['6/8', 'Six-eight ballad', 1, { kick: 'X.....', snare: '...X..', chat: 'xoxxox' }],
  ['6/8', 'Rolling six', 2, { kick: 'X....xx....x', snare: '...X.....X..', tamb: 'x.ox.ox.ox.o' }],
  ['6/8', 'Dirge', 2, { funeral: 'X....xx.....', snare: '...o.....oxx' }, { snare: 4 }],
  ['5/4', 'Five, three and two', 1, { kick: 'X.....X...', snare: '...x....X.', chat: 'xoxoxoxoxo' }],
  ['7/8', 'Seven, two two three', 1, { kick: 'X...X..', snare: '..x..x.', cowbell: 'x.x.x..' }],
  ['9/8', 'Nine-eight sway', 1, { kick: 'X.....x..', rim: '...x..x..', maracas: 'xooxooxoo' }],
  ['12/8', 'Slow blues', 1, { kick: 'X.....X.x...', snare: '...X.....X..', ride: 'x.xx.xx.xx.x' }],
  ['2/4', 'Polka two', 1, { kick: 'X...x...', snare: '..x...x.', chat: 'x.x.x.x.' }],
  ['6/4', 'Long six', 1, { kick: 'X.....x.....', snare: '....X.....X.', chat: 'xoxoxoxoxoxo' }]
];
// A song is a list of sections laid end to end. Each section has its own hits (hits[lane][bar * 128 + step] = [strength, pitch]).
// g marks copies of one another, and k is the colour they share.
const newPat = (bars = 4, k = 0) => ({ id: uid(), g: uid(), k, name: '', bars, hits: {} });
function groove(g) {
  const [sig, name, bars, lanes] = g, spb = SIGS[sig][0], hits = {};
  for (const id in lanes) { const str = lanes[id], w = spb * 3 * bars / str.length, h = hits[id] = {}; [...str].forEach((c, i) => { const lv = ' oxXf'.indexOf(c); if (lv > 0) { const q = Math.round(i * w), s = Math.floor(q / 3); h[Math.floor(s / spb) * BAR + s % spb] = mk(lv, 0, q % 3); } }); }
  return { name, bars, hits };
}
function tile(hits, from, to) { const o = {}; for (const id in hits) { const t = {}; for (const k in hits[id]) { const b = Math.floor(k / BAR); if (b < from) for (let m = b; m < to; m += from) t[m * BAR + k % BAR] = [...hits[id][k]]; } if (Object.keys(t).length) o[id] = t; } return o; }   // the first bars, repeated to a new length
const newTracks = (list = BASE) => Object.fromEntries(list.map(l => [l.id, { v: l.def || 0, vol: l.vol, pan: l.pan, verb: l.verb, tune: 0, dec: 1, tone: 0, mute: 0, solo: 0 }]));
function fresh(demo) {
  const s = { v: 3, id: uid(), name: 'Untitled beat', bpm: 137, sig: '3/4', swing: 50, swon: 4, human: .2, speed: 1, share: null, loop: null, rep: { beat: 0, song: 1 }, pats: [newPat()], park: [], own: {}, tracks: newTracks(), fx: { type: 'hall', size: .45, amt: .8, drive: .1, glue: .35, drums: 1, master: .85 }, song: null };
  if (demo) s.pats = ['Folk waltz', 'Driving three', 'Slow procession'].map((n, k) => { const g = groove(GROOVES.find(x => x[1] === n)); return { ...newPat(4, k), name: n, hits: tile(g.hits, g.bars, 4) }; });
  return s;
}
const mk = (lv, p, o) => o ? [lv, p, o] : [lv, p];              // a hit: strength, pitch, thirds past its slot
const OKID = /^[a-z0-9][\w-]{0,39}$/i;
function cleanPat(q, i, list = BASE) {
  const bars = num(q.bars, 4, 1, MAXL) | 0, hits = {};
  for (const l of list) { const h = q.hits && q.hits[l.id]; if (!h) continue; const t = {}; for (const k in h) { const n = +k; if (n >= 0 && n < bars * BAR && Array.isArray(h[k])) t[n | 0] = mk(num(h[k][0], 2, 1, 4) | 0, num(h[k][1], 0, -24, 24) | 0, num(h[k][2], 0, 0, 2) | 0); } if (Object.keys(t).length) hits[l.id] = t; }
  return { id: OKID.test(q.id) ? q.id : uid(), g: OKID.test(q.g) ? q.g : uid(), k: num(q.k, i % PC.length, 0, 99) | 0, name: String(q.name || '').slice(0, 40), bars, hits };
}
// Beats saved before the grid became one long song kept patterns and a separate playing order. Lay that order out as sections that play the same.
function unroll(o) {
  const P = Array.isArray(o.pats) ? o.pats.map(p => p || {}) : [], wide = i => [1, 2, 4].includes(+(P[i] || {}).bars) ? +P[i].bars : 1, has = i => !!P[i] && Object.values(P[i].hits || {}).some(h => Object.values(h || {}).some(Boolean)), made = P.map((p, i) => i).filter(has);
  let arr = (Array.isArray(o.arr) ? o.arr : []).slice(0, 2000).map(v => num(v, 0, -1, Math.max(0, P.length - 1)) | 0); const sig = SIGS[o.sig] || SIGS['4/4'], song = o.song && o.song.key && o.song;
  if (o.fill === undefined || o.fill) {                       // the order was never set by hand, or its last section ran on to the end
    if (o.starter || arr.join() === '0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2') { if (!song) arr = [0, 1, 2].flatMap(i => Array(wide(i)).fill(i)); }
    else if (new Set(arr).size < 2 && !song) arr = made.flatMap(i => Array(wide(i)).fill(i));
    else { let n = num(o.bars, 16, 1, 2000) | 0; if (song) { const bd = sig[0] / sig[1] * 60 / num(o.bpm, 120, 20, 400), m = Array.isArray(song.map) && song.map.length > 2 ? song.map : null, d = num(song.dur, 1, .1, 36000) - .15; if (m) { const g = m.slice(1).map((v, i) => v - m[i]).sort((a, b) => a - b)[(m.length - 1) >> 1]; n = m.length + Math.floor((d - m[m.length - 1]) / g); } else n = Math.floor((d - num(song.off, 0, -60, 36000)) / bd + 1e-9) + 1; } n = clamp(n, 1, 2000); const z = arr.length ? arr[arr.length - 1] : 0; while (arr.length < n) arr.push(z); if (song) arr.length = Math.min(arr.length, n); }
  }
  const out = []; for (let i = 0; i < arr.length;) {
    const p = arr[i]; let e = i; while (e < arr.length && arr[e] === p) e++; const w = p < 0 ? MAXL : wide(p), size = p < 0 ? MAXL : w >= 4 ? w : 8;
    for (let a = i; a < e; a += size) { const bars = Math.min(size, e - a); out.push({ id: 'c' + out.length, g: p < 0 ? 'rest' : 'g' + p, k: p < 0 ? 7 : p % PC.length, name: p < 0 ? 'Rest' : P[p].name, bars, hits: p < 0 ? {} : tile(P[p].hits || {}, w, bars) }); } i = e; }
  const park = made.filter(i => !arr.includes(i)).map(i => ({ id: 'p' + i, g: 'g' + i, k: i % PC.length, name: P[i].name, bars: wide(i), hits: P[i].hits }));
  return { pats: out, park };
}
// Beats saved at 1/32 stored a hit as bar * 64 + step. Move each to the same moment on the 1/64 grid.
function finer(p) { const hits = {}; for (const id in p && p.hits || {}) { const h = p.hits[id], t = hits[id] = {}; for (const k in h || {}) t[Math.floor(k / 64) * BAR + k % 64 * 2] = h[k]; } return { ...p, hits }; }
const swung = o => +o.swing > 50 ? 8 : o.swon;                 // back then "16ths" really swung the 8ths, so keep what was heard
function sane(o) {                                            // rebuild state from a file or store; nothing unexpected gets through
  const b = fresh(), s = { ...b }; if (!o || typeof o !== 'object') return b;
  if (o.v !== 3) { o = { ...o, pats: (Array.isArray(o.pats) ? o.pats : []).map(finer), park: (Array.isArray(o.park) ? o.park : []).map(finer), swon: swung(o) }; if (o.v !== 2) o = { ...o, ...unroll(o), loop: null }; }
  s.id = /^[\w-]{4,40}$/.test(o.id) ? o.id : b.id; s.name = String(o.name || b.name).slice(0, 80); s.sig = SIGS[o.sig] ? o.sig : '4/4';
  s.bpm = num(o.bpm, 120, 20, 400); s.swing = num(o.swing, 50, 50, 75); s.swon = +o.swon === 8 ? 8 : 4; s.human = num(o.human, .2, 0, 1); s.speed = num(o.speed, 1, .5, 1.5);
  s.own = cleanOwn(o.own); const R = roster(s.own).all; Object.assign(s.tracks, newTracks(roster(s.own).mine)); const ids = new Set, uniq = p => { if (ids.has(p.id)) p.id = uid(); ids.add(p.id); return p; }, list = a => (Array.isArray(a) ? a : []).slice(0, MAXP).filter(isO).map((q, i) => uniq(cleanPat(q, i, R))); s.pats = list(o.pats); if (!s.pats.length) s.pats = [cleanPat({ id: 'first', g: 'first', k: 0, bars: 4 }, 0)]; s.park = list(o.park);
  s.loop = s.pats.some(p => p.id === o.loop) ? o.loop : null;
  for (const l of R) { const t = (o.tracks || {})[l.id] || {}, d = s.tracks[l.id]; Object.assign(d, { v: num(t.v, d.v, 0, l.vars.length - 1) | 0, vol: num(t.vol, d.vol, 0, 1.5), pan: num(t.pan, d.pan, -1, 1), verb: num(t.verb, d.verb, 0, 1), tune: num(t.tune, 0, -24, 24), dec: num(t.dec, 1, .2, 3), tone: num(t.tone, 0, -1, 1), mute: t.mute ? 1 : 0, solo: t.solo ? 1 : 0 }); }
  const rp = o.rep || {}; s.rep = { beat: num(rp.beat, 0, 0, 99) | 0, song: num(rp.song, 1, 0, 99) | 0 }; s.share = /^[\w-]{4,40}$/.test(o.share) ? o.share : null;
  const x = o.fx || {}; s.fx = { type: ['room', 'plate', 'spring', 'hall', 'church'].includes(x.type) ? x.type : 'hall', size: num(x.size, .45, 0, 1), amt: num(x.amt, .8, 0, 1.5), drive: num(x.drive, .1, 0, 1), glue: num(x.glue, .35, 0, 1), drums: num(x.drums, 1, 0, 1.5), master: num(x.master, .85, 0, 1.2) };
  if (o.song && o.song.key) { const m = Array.isArray(o.song.map) ? o.song.map.map(Number).filter(Number.isFinite).slice(0, 3000) : null; s.song = { name: String(o.song.name || 'Song').slice(0, 200), key: String(o.song.key).slice(0, 80), dur: num(o.song.dur, 1, .1, 36000), off: num(o.song.off, 0, -60, 36000), vol: num(o.song.vol, .85, 0, 1.5), mute: o.song.mute ? 1 : 0, map: m && m.length > 2 ? m : null }; }
  return s;
}

let S = fresh(true);
const ui = { tab: 'beat', zoom: 4, tri: false, say: true, set: 1, brush: 2, bar: 0, used: false, follow: true, hold: false, mix: 'vol', lane: 'kick', scope: 'bar', click: false, rec: false, pos: 0, hint: null, pitch: {}, sec: null };
try { const v = localStorage.getItem('drums-say'); if (v !== null) ui.say = v === '1'; } catch (e) {}
const steps = () => SIGS[S.sig][0], beat = () => SIGS[S.sig][1];
const beats = () => S.sig === '7/8' ? [0, 16, 32] : Array.from({ length: Math.ceil(steps() / beat()) }, (_, i) => i * beat());
const barDur = () => steps() / beat() * 60 / S.bpm;

// ---------- audio ----------
const AC = window.AudioContext || window.webkitAudioContext;
const ctx = new AC({ latencyHint: 'interactive' });
let audio = null;                                             // { key, name, type, bytes, buf, peaks, st:{r,buf} }
const hasSong = () => !!(S.song && audio && audio.key === S.song.key);
const speed = () => hasSong() && audio.st && Math.abs(audio.st.r - S.speed) < 1e-6 ? audio.st.r : 1;
const LAG = .012;                                             // the two compressors each look ahead 6 ms
const heard = () => ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - LAG;

const bufs = {};
const own = new Map;                                          // sound key -> { rate, pcm }
function voice(id) {
  const l = lane(id), t = S.tracks[id]; if (!l || !t) return null; const key = [l.own || '', t.v, t.tune, t.dec].join(), b = bufs[id]; if (b && b.key === key) return b;
  if (l.own) { const o = own.get(l.own); if (!o) return null; const y = CLIP.shape(o.pcm, o.rate, ctx.sampleRate, t, stretch), a = ctx.createBuffer(1, y.length, ctx.sampleRate); a.copyToChannel(y, 0); return bufs[id] = { key, takes: [a], n: 0 }; }
  const takes = []; for (let i = 0; i < (l.takes || 1); i++) { const ch = render(id, t.v, { sr: ctx.sampleRate, tune: t.tune, decay: t.dec, seed: i + 1 + (l.syn ? 10 : 0) }), a = ctx.createBuffer(ch.length, Math.max(...ch.map(c => c.length)), ctx.sampleRate); ch.forEach((c, j) => a.copyToChannel(c, j)); takes.push(a); }
  return bufs[id] = { key, takes, n: 0 };
}
const irs = {};
function ir() { const k = S.fx.type + S.fx.size.toFixed(2); if (irs.k !== k) { const c = impulse(S.fx.type, S.fx.size, ctx.sampleRate), b = ctx.createBuffer(2, c[0].length, ctx.sampleRate); b.copyToChannel(c[0], 0); b.copyToChannel(c[1], 1); irs.k = k; irs.b = b; } return irs.b; }
function curve(k) { if (k < .01) return null; const n = 1025, c = new Float32Array(n), g = 1 + k * 7; for (let i = 0; i < n; i++) { const x = i / 512 - 1; c[i] = Math.tanh(x * g) / Math.tanh(g) * (1 - k * .35) ; } return c; }

const SOFT = Float32Array.from({ length: 4097 }, (_, i) => { const x = (i / 2048 - 1) * 2, a = Math.abs(x); return a < .78 ? x : Math.sign(x) * (.78 + .2 * Math.tanh((a - .78) / .2)); });   // rounds off peaks instead of clipping
function graph(c) {                                           // same mixer for live sound and for export
  const G = { c, t: {}, v: {}, open: {} }, gain = v => { const g = c.createGain(); g.gain.value = v === undefined ? 1 : v; return g; };
  G.master = gain(); G.lim = c.createDynamicsCompressor(); G.lim.threshold.value = -2; G.lim.knee.value = 0; G.lim.ratio.value = 20; G.lim.attack.value = .002; G.lim.release.value = .12; G.master.connect(G.lim); G.half = gain(.5); G.clip = c.createWaveShaper(); G.clip.curve = SOFT; G.lim.connect(G.half); G.half.connect(G.clip); G.clip.connect(c.destination);
  G.out = gain(); G.out.connect(G.master); G.glue = c.createDynamicsCompressor(); G.glue.knee.value = 8; G.glue.attack.value = .012; G.glue.release.value = .16; G.glue.connect(G.out);
  G.drive = c.createWaveShaper(); G.drive.connect(G.glue); G.bus = gain(); G.bus.connect(G.drive);
  G.vin = gain(); G.conv = c.createConvolver(); G.vout = gain(); G.vd = c.createDelay(.1); G.vd.delayTime.value = .006; G.vin.connect(G.conv); G.conv.connect(G.vout); G.vout.connect(G.vd); G.vd.connect(G.out);
  G.song = gain(); G.sd = c.createDelay(.1); G.sd.delayTime.value = .006; G.song.connect(G.sd); G.sd.connect(G.master);   // song waits 6 ms so it stays level with the drum bus
  G.clk = gain(.5); G.clk.connect(G.sd);
  const strip = (l, now) => { const s = S.tracks[l.id], t = G.t[l.id], set = (p, v) => now ? (p.value = v) : p.setTargetAtTime(v, c.currentTime, .012), any = LANES().some(x => S.tracks[x.id].solo); set(t.in.gain, s.mute || (any && !s.solo) ? 0 : s.vol * s.vol * 1.25); set(t.send.gain, s.verb * s.verb * 1.6); if (t.pan) set(t.pan.pan, s.pan);
    if (s.tone < -.01) { t.f.type = 'lowpass'; set(t.f.frequency, 18000 * Math.pow(.022, -s.tone)); } else { t.f.type = 'highshelf'; set(t.f.frequency, 2600); set(t.f.gain, Math.max(0, s.tone) * 14); } };
  G.track = id => { if (G.t[id]) return G.t[id]; const t = G.t[id] = { in: gain(0), f: c.createBiquadFilter(), send: gain(0) }; t.in.connect(t.f); let o = t.f; if (c.createStereoPanner) { t.pan = c.createStereoPanner(); t.f.connect(t.pan); o = t.pan; } o.connect(G.bus); o.connect(t.send); t.send.connect(G.vin); strip(lane(id), true); return t; };
  G.apply = now => {
    const set = (p, v) => now ? (p.value = v) : p.setTargetAtTime(v, c.currentTime, .012);
    for (const l of LANES()) if (G.t[l.id]) strip(l, now);
    const x = S.fx; set(G.vout.gain, x.amt * 1.5); set(G.out.gain, x.drums); set(G.master.gain, x.master); const dk = x.drive.toFixed(2); if (G.dk !== dk) { G.dk = dk; G.drive.curve = curve(x.drive); }
    set(G.glue.threshold, -x.glue * 30); set(G.glue.ratio, 1 + x.glue * 5); const b = ir(); if (G.conv.buffer !== b) G.conv.buffer = b;
    set(G.song.gain, S.song && !S.song.mute ? S.song.vol * S.song.vol * 1.2 : 0);
  };
  return G;
}
const LV = [0, .34, .72, 1.1, .85];
function hit(G, id, t, lv, pitch = 0, loose = 0) {
  const c = G.c, b = voice(id), L = lane(id); if (!b) return; const now = c === ctx ? c.currentTime : 0; t = Math.max(now, t - (L.pre || 0));
  if (lv === 4) hit(G, id, t + (L.pre || 0) - .03, 1, pitch);
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = b.takes[b.n++ % b.takes.length];
  s.playbackRate.value = Math.pow(2, pitch / 12) * (1 + (Math.random() - .5) * .016 * loose); g.gain.value = LV[lv] * (1 + (Math.random() - .5) * .5 * loose);
  s.connect(g); g.connect(G.track(id).in); s.start(t); const V = G.v[id] || (G.v[id] = []); if (L.mono) for (const [os, og] of V) { og.gain.setTargetAtTime(0, t, .012); try { os.stop(t + .12); } catch (e) {} } V.push([s, g]);   // one note at a time: the new one ends the last, the way a bass string does if (V.length > 14) { const [os, og] = V.shift(); og.gain.setTargetAtTime(0, t, .03); try { os.stop(t + .2); } catch (e) {} }
  const hat = /^(chat|phat|ohat)(2?)$/.exec(id); if (hat) { const o = G.open[hat[2]]; if (o) o.gain.setTargetAtTime(0, t, .012); G.open[hat[2]] = hat[1] === 'ohat' ? g : null; }   // a closed or pedal hat cuts off the open hat of its own pair
  s.onended = () => { g.disconnect(); const i = V.findIndex(x => x[0] === s); if (i >= 0) V.splice(i, 1); if (hat && G.open[hat[2]] === g) G.open[hat[2]] = null; };
}
let ckb; function tick1(G, t, hi) { if (!ckb) { ckb = ctx.createBuffer(1, 1800, ctx.sampleRate); const d = ckb.getChannelData(0); for (let i = 0; i < 1800; i++) d[i] = Math.sin(i * .16) * Math.exp(-i / 260); } const s = G.c.createBufferSource(), g = G.c.createGain(); s.buffer = ckb; s.playbackRate.value = hi ? 1.5 : 1; g.gain.value = hi ? 1 : .6; s.connect(g); g.connect(G.clk); s.start(t); }

// ---------- where things fall in time ----------
const when = (s, o) => o ? s + o / 3 : warp(s);                // triplets are already uneven, so swing leaves them alone
function warp(s) { const pr = S.swon * 2, h = S.swon, sp = pr * S.swing / 100, p = s % pr, b = s - p; return b + (p < h ? p * sp / h : sp + (p - h) * (pr - sp) / h); }
function median(a) { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 1; }
function mapDur() { const m = S.song.map, d = m.slice(1).map((v, i) => v - m[i]); return median(d); }
function barF(i) { if (!hasSong()) return i * barDur(); const m = S.song.map; if (!m) return S.song.off + i * barDur(); if (i < m.length) return i < 0 ? m[0] + i * mapDur() : m[i]; return m[m.length - 1] + (i - m.length + 1) * mapDur(); }
function barAt(f) { const m = hasSong() && S.song.map; if (!m) return Math.floor((f - barF(0)) / barDur() + 1e-9); if (f < m[0]) return -1; const n = m.length - 1; if (f >= m[n]) return n + Math.floor((f - m[n]) / mapDur() + 1e-9); let a = 0, b = n; while (b - a > 1) { const c = (a + b) >> 1; if (m[c] <= f) a = c; else b = c; } return a; }
let LY = { k: null }; function lay() { const k = S.pats.map(p => p.bars).join(); if (LY.k !== k) { const st = [], at = []; S.pats.forEach((p, i) => { st.push(at.length); for (let b = 0; b < p.bars; b++) at.push([i, b]); }); LY = { k, st, at, n: at.length }; } return LY; }   // which section and which of its bars each bar of the song is
const nbars = () => lay().n, recBars = () => hasSong() ? clamp(barAt(audio.buf.duration - .15) + 1, 1, 4000) : 0, endF = () => hasSong() ? Math.max(audio.buf.duration, barF(nbars())) : barF(nbars());
const patAt = i => i >= 0 && i < nbars() ? lay().at[i][0] : -1, pageAt = i => i >= 0 && i < nbars() ? lay().at[i][1] : 0;
const blocks = () => S.pats.map((p, i) => ({ p: i, a: lay().st[i], len: p.bars })), cur = () => Math.max(0, patAt(clamp(ui.bar, 0, nbars() - 1)));
function loopBars() { const i = S.loop ? S.pats.findIndex(p => p.id === S.loop) : -1; return i < 0 ? null : [lay().st[i], lay().st[i] + S.pats[i].bars]; }

// ---------- sequencer ----------
const E = { on: false, log: [], skip: null }, LOOK = .13; let G = null;
function fire(p, pb, s, t, bar, o = 0) {                    // o: 0 for hits on the slot, 1 or 2 for triplets that many thirds past it
  const e = { t, p, pb, s: s + o / 3, bar, h: [] }, P = p >= 0 && S.pats[p];
  if (P) for (const id in P.hits) { const h = P.hits[id][pb * BAR + s]; if (!h || (h[2] | 0) !== o) continue; if (E.skip && E.skip.id === id && E.skip.p === p && E.skip.k === pb * BAR + s && performance.now() - E.skip.at < 400) { E.skip = null; continue; } hit(G, id, t + Math.random() * S.human * .014, h[0], h[1], S.human); if (!S.tracks[id].mute) e.h.push(id); }
  if (o && !e.h.length) return; if (!o && ui.click && beats().includes(s)) tick1(G, t, s === 0);
  E.log.push(e); if (E.log.length > 800) E.log.splice(0, 400);
}
function seg(T, f) { // start the song file at file time f, at clock time T
  if (E.src) { try { E.srcg.gain.setTargetAtTime(0, T, .004); E.src.stop(T + .03); } catch (e) {} E.src = null; }
  E.T = T; E.f0 = E.nf = f; E.r = speed();
  if (hasSong() && f < audio.buf.duration - .01) { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = E.r === 1 ? audio.buf : audio.st.buf; s.connect(g); g.connect(G.song); s.start(T, f / E.r); E.src = s; E.srcg = g; }
}
const fileAt = t => E.f0 + (t - E.T) * E.r;
function range(a, b) {
  const n = Math.max(nbars(), recBars()), N = steps();
  for (let i = Math.max(0, barAt(a)); i < n; i++) { const f0 = barF(i), d = barF(i + 1) - f0; if (f0 >= b) break; const p = patAt(i), pb = pageAt(i); for (let s = 0; s < N; s++) for (let o = 0; o < 3; o++) { const f = f0 + d * when(s, o) / N; if (f >= a && f < b) fire(p, pb, s, E.T + (f - E.f0) / E.r, i, o); } }
}
function pump() {
  if (!E.on) return; const now = ctx.currentTime, end = now + LOOK;
  for (let guard = 0; guard < 8; guard++) {
    const L = E.tap ? null : loopBars(), lim = L ? barF(L[1]) : endF(), from = L ? Math.max(0, barF(L[0])) : 0, to = E.f0 + (end - E.T) * E.r, x = Math.min(to, lim), reps = L ? S.rep.beat : S.rep.song;
    if (x > E.nf) { if (!E.tap) range(E.nf, x); E.nf = x; }
    if (to < lim || lim - from < .1) return; const at = E.T + (lim - E.f0) / E.r;
    if (!E.tap && (!reps || E.pass < reps)) { E.pass++; seg(Math.max(now, at), from); continue; }
    if (now > at + .25) { stop(); ui.pos = from; if (ui.follow && !ui.hold) goBar(L ? L[0] : 0); mark(); paintPos(); } return;
  }
}
let timer = 0, quiet = null;
async function unlock() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; else if (!quiet) { const n = 8000, b = new Uint8Array(44 + n), d = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, i) => b[o + i] = c.charCodeAt(0)); w(0, 'RIFF'); d.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); w(36, 'data'); d.setUint32(40, n, true); b.fill(128, 44); quiet = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); quiet.loop = true; quiet.setAttribute('playsinline', ''); } if (quiet) quiet.play().catch(() => {}); } catch (e) {}
  if (ctx.state !== 'running') { const ok = await Promise.race([ctx.resume().then(() => true, () => false), new Promise(r => setTimeout(r, 1500, false))]); if (!ok && ctx.state !== 'running') { toast('Sound is blocked. Tap Play again.'); return false; } }
  return true;
}
function ready() { if (!G) { G = graph(ctx); G.apply(true); } return G; }
function startAt() {                                         // from the paused spot if it's on screen, otherwise from the first bar in view
  const L = loopBars(); let f = ui.pos; if (ui.tab === 'beat' && !$('d-map').open) { const x = xOf(f), sl = $('gs').scrollLeft; if (x < sl - 2 || x > sl + view()) { const b = Math.min(nbars() - 1, Math.round(sl / bw())); f = b ? Math.max(0, barF(b)) : 0; } }
  if (L && (f < barF(L[0]) - .01 || f >= barF(L[1]) - .05)) f = Math.max(0, barF(L[0])); return f >= endF() - .05 ? 0 : f;
}
async function play(o = {}) {
  ready(); if (!await unlock()) return; const f = o.tap ? 0 : o.at !== undefined ? o.at : E.on ? (halt(), ui.pos) : startAt(); halt(); E.on = true; E.log = []; E.tap = !!o.tap; E.pass = 1; if (!o.keep) ui.hold = false; seg(ctx.currentTime + .09, f);
  clearInterval(timer); timer = setInterval(pump, 25); pump(); drawPlay(); cancelAnimationFrame(E.raf); E.raf = requestAnimationFrame(frame);
}
function halt() { if (E.on && !E.tap) ui.pos = clamp(fileAt(Math.max(E.T, heard())), 0, endF()); E.on = false; clearInterval(timer); if (E.src) { try { E.srcg.gain.setTargetAtTime(0, ctx.currentTime, .006); E.src.stop(ctx.currentTime + .05); } catch (e) {} E.src = null; } }
function stop() { halt(); E.tap = false; if (quiet) quiet.pause(); drawPlay(); mark(); paintPos(); }
function jump(f, keep) { f = clamp(f, 0, endF()); if (E.on) { halt(); ui.pos = f; play({ at: f, keep }); } else { ui.pos = f; mark(); paintPos(); } }
const restart = () => { if (E.on && !E.tap) { halt(); play({ at: ui.pos, keep: true }); } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && E.on && ctx.state !== 'running') ctx.resume().catch(() => {}); });

// ---------- worker for the heavy song maths ----------
let wk, jobs = {}, jid = 0;
function job(m, tr) {
  if (wk === undefined) try { wk = new Worker(URL.createObjectURL(new Blob(['const stretch=' + stretch + ';const findTempo=' + findTempo + ';onmessage=e=>{const m=e.data;if(m.k==="st"){const o=stretch(m.ch,m.sr,m.r);postMessage({id:m.id,o},o.map(x=>x.buffer))}else postMessage({id:m.id,o:findTempo(m.x,m.sr)})}'], { type: 'text/javascript' }))); wk.onmessage = e => { jobs[e.data.id](e.data.o); delete jobs[e.data.id]; }; wk.onerror = () => { wk = null; for (const i in jobs) jobs[i](null); jobs = {}; }; } catch (e) { wk = null; }
  if (!wk) return new Promise(r => setTimeout(() => r(m.k === 'st' ? stretch(m.ch, m.sr, m.r) : findTempo(m.x, m.sr)), 30));
  return new Promise(r => { const id = ++jid; jobs[id] = r; wk.postMessage({ ...m, id }, tr || []); });
}
async function retime() {
  if (!hasSong()) return; const r = S.speed, a = audio; if (r === 1) { a.st = null; restart(); drawSpeed(); return; } if (a.st && a.st.r === r) return;
  a.want = r; drawSpeed('Re-timing the song…'); const ch = []; for (let i = 0; i < Math.min(2, a.buf.numberOfChannels); i++) ch.push(a.buf.getChannelData(i).slice());
  const o = await job({ k: 'st', ch, sr: a.buf.sampleRate, r }, ch.map(c => c.buffer)); if (!o || audio !== a || a.want !== r || S.speed !== r) return;
  const b = ctx.createBuffer(o.length, o[0].length, a.buf.sampleRate); o.forEach((c, i) => b.copyToChannel(c, i)); if (E.on) ui.pos = fileAt(heard()); a.st = { r, buf: b }; restart(); drawSpeed();
}

// ---------- history and drafts ----------
let last = '', undo = [], redo = [], saveT = 0, dirty = false;
function commit() { const j = JSON.stringify(S); if (j === last) return; if (C.id) undo.push(diff(toTree(S), toTree(JSON.parse(last))) || {}); else undo.push(last); if (undo.length > 80) undo.shift(); redo = []; last = j; dirty = true; drawHead(); draft(); if (C.id) { push(); sendClips(); } }
function draft() { clearTimeout(saveT); saveT = setTimeout(() => store.put('kv', { id: 'draft', j: last, dirty, pend: unsent() }), 500); }
function step(a, b) { if (!a.length) return; if (C.id) { const t = toTree(S), n = norm(fold(t, a.pop())); b.push(diff(n, t) || {}); S = stateOf(n); last = JSON.stringify(S); after(); draft(); push(); return; } const sp = S.speed; b.push(last); last = a.pop(); S = sane(JSON.parse(last)); dirty = true; after(); draft(); if (S.speed !== sp) retime(); }

// ---------- storage: this phone (IndexedDB), and nowhere else ----------
const store = { mem: { kv: new Map, beats: new Map, audio: new Map }, ok: true, db: null,
  open() { return this.p || (this.p = new Promise(r => { try { const q = indexedDB.open('drum-sequencer', 1); q.onupgradeneeded = () => { for (const n of ['kv', 'beats', 'audio']) q.result.createObjectStore(n, { keyPath: 'id' }); }; q.onsuccess = () => { this.db = q.result; r(this.db); }; q.onerror = q.onblocked = () => { this.ok = false; r(null); }; } catch (e) { this.ok = false; r(null); } setTimeout(r, 4000, null); })); },
  async run(n, m, f) { const d = await this.open(); if (!d) return f(null); return new Promise(r => { try { const t = d.transaction(n, m), q = f(t.objectStore(n)); t.oncomplete = () => r(q ? q.result : true); t.onerror = t.onabort = () => r(null); } catch (e) { r(null); } }); },
  async put(n, v) { this.mem[n].set(v.id, n === 'audio' ? v : { ...v }); const d = await this.open(); if (!d) return false; return !!(await this.run(n, 'readwrite', s => s && s.put(v))); },
  async get(n, id) { return (await this.run(n, 'readonly', s => s && s.get(id))) || this.mem[n].get(id) || null; },
  async all(n) { return (await this.run(n, 'readonly', s => s && s.getAll())) || [...this.mem[n].values()]; },
  async del(n, id) { this.mem[n].delete(id); await this.run(n, 'readwrite', s => s && s.delete(id)); } };
let cloud = null, dl = null;
// Live sharing needs a server. Nothing sets `cloud` here, so everything stays on this device.
const late = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(r, ms, new Error('slow')))]);

async function pack(x) { if (x.j.length < 180000 || !self.CompressionStream) return x; const u = new Uint8Array(await new Response(new Blob([x.j]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); let b = ''; for (let i = 0; i < u.length; i += 8192) b += String.fromCharCode(...u.subarray(i, i + 8192)); return { id: x.id, name: x.name, at: x.at, z: btoa(b) }; }
async function unpack(x) { if (typeof x.j === 'string') return x.j; return new Response(new Blob([Uint8Array.from(atob(x.z), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); }
async function save(copy) {
  keepSafe();
  if (C.id && !copy) { push(); const ok = await sendNow(); if (ok) dirty = false; drawHead(); toast(ok ? 'Saved for everyone on this song' : 'Not sent yet. It goes out as soon as you’re back online.'); return; }
  if (copy) { await part(); S.share = null; S.id = uid(); S.name = (S.name + ' copy').slice(0, 80); }
  last = JSON.stringify(S); const rec = { id: S.id, name: S.name, at: Date.now(), j: last }; let ok = await store.put('beats', rec), song = true;
  if (hasSong()) song = !!(await store.get('audio', audio.key)) && store.ok && !!store.db;
  let up = false; if (cloud && C.lib) try { await late(cloud.doc(C.lib + '/' + rec.id).set(await pack(rec)), 8000); up = true; bankAll(); } catch (e) {}
  dirty = false; drawHead(); store.put('kv', { id: 'draft', j: last, dirty });
  toast(!ok && !up ? 'This browser can’t keep saves. Use “Save as one file” instead.' : hasSong() && !song ? 'Beat saved, but the song didn’t fit here. Use “Save as one file”.' : hasSong() ? 'Saved, with the song' : 'Saved');
}
async function openRec(j) { const o = sane(JSON.parse(j)); await adopt(o, null); dirty = false; drawHead(); }
async function adopt(o, given, pend) { F.name = undefined;                              // switch to another beat, with its song if we have it
  stop(); await part(); S = o; undo = []; redo = []; last = JSON.stringify(S); ui.pos = 0; ui.bar = 0; ui.hint = null; ui.hold = false; $('gs').scrollLeft = 0;
  if (S.song && !(audio && audio.key === S.song.key)) { audio = null; drawAll(); const a = given || await store.get('audio', S.song.key); if (a) try { audio = await decode(a); if (given) store.put('audio', { id: a.id, name: a.name, type: a.type, bytes: a.bytes, fp: a.fp }); } catch (e) { audio = null; } if (!audio) pullSong(); }
  ready().apply(); drawAll(); if (S.speed !== 1) retime(); draft(); if (S.share) connect(S.share, pend);
}

// ---------- working together: one shared copy that every Editor changes live ----------
// The song's settings are one document and each section is another. Only what changed is sent, down to the single hit,
// so two people can work in different places, or even the same section, without undoing each other. A removed hit is sent as 0.
const C = { id: null, can: false, lib: null, room: null, user: null, who: [], un: [], raw: null, base: null, pend: null, sent: [], clips: {}, down: false, wait: false, fail: 0, busy: null, made: {} };
function diff(a, b) { const d = {}; let n = 0; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[k], y = b[k]; if (isO(x) && (isO(y) || y === undefined)) { const q = diff(x, y || {}); if (q) { d[k] = q; n++; } } else if (JSON.stringify(x) !== JSON.stringify(y)) { d[k] = y === undefined ? 0 : y; n++; } } return n ? d : null; }
function fold(a, p) { const o = { ...a }; for (const k in p) o[k] = isO(p[k]) ? fold(isO(o[k]) ? o[k] : {}, p[k]) : p[k]; return o; }
const META = ['name', 'bpm', 'sig', 'swing', 'swon', 'human', 'fx', 'tracks', 'own'], MINE = ['id', 'share', 'loop', 'rep', 'speed'];   // MINE stays personal: what you loop and how you listen
function toTree(s) { const t = { meta: { r: 64, song: s.song || 0, order: s.pats.map(p => p.id) }, secs: {} }; for (const k of META) t.meta[k] = s[k]; for (const [l, on] of [[s.pats, 1], [s.park, 2]]) for (const p of l) t.secs[p.id] = { r: 64, g: p.g, k: p.k, name: p.name, bars: p.bars, on, hits: p.hits }; return JSON.parse(JSON.stringify(t)); }   // on: 1 in the song, 2 set aside, 0 deleted
function stateOf(t) {
  const o = { ...t.meta }, has = k => t.secs[k] && t.secs[k].on === 1, sec = k => ({ ...(t.secs[k].r === 64 ? t.secs[k] : finer(t.secs[k])), id: k }); for (const k of MINE) o[k] = S[k];
  if (Array.isArray(o.order)) { const seen = new Set(o.order); o.v = 3; if (o.r !== 64) o.swon = swung(o); o.pats = [...new Set(o.order)].filter(has).concat(Object.keys(t.secs).filter(k => has(k) && !seen.has(k)).sort()).map(sec); o.park = Object.keys(t.secs).filter(k => t.secs[k].on === 2).sort().map(sec); }   // a section someone else added in the same moment still shows up, at the end
  else o.pats = Array.from({ length: clamp(+o.n || 8, 8, 200) }, (_, i) => t.secs['s' + i] || {}); return sane(o);
}
const norm = t => toTree(stateOf(t)), unsent = () => [...C.sent, C.pend].reduce((a, p) => p ? (a ? fold(a, p) : p) : a, null);
function after() { ui.bar = clamp(ui.bar, 0, nbars() - 1); if (G) G.apply(); drawAll(); if ($('d-pat').open) { if (S.pats.some(p => p.id === ui.sec)) { if (document.activeElement.id !== 'pname') drawPat(); } else $('d-pat').close(); } if ($('d-map').open) drawMap(); fetchSong(); }
async function fetchSong() { const k = S.song && S.song.key; if (!k || hasSong() || C.looking === k) return; C.looking = k; const a = await store.get('audio', k); if (a) try { const d = await decode(a); if (S.song && S.song.key === k) { d.key = k; audio = d; if (G) G.apply(); drawAll(); } } catch (e) {} C.looking = null; }
// A saved beat can have its recording stored beside it, in pieces, where only the owner of the page can read it.
const pull = { key: null, pct: 0 };
async function pullSong() {
  const song = S.song, k = song && song.key; if (!k || hasSong() || pull.key === k || !cloud || C.lib !== 'beats') return; pull.key = k; pull.pct = 0; const mine = () => S.song && S.song.key === k && !hasSong(); let got = null;
  try {
    const a = await late(cloud.doc(`recs/${k}_0`).get(), 15000); if (a.exists) {
      const h = a.data(), n = num(h.n, 0, 0, 200) | 0, part = [h.d]; let next = 1, done = 1; pull.on = true; drawSong(); toast('Getting the recording…', 60000);
      await Promise.all([0, 1, 2, 3].map(async () => { while (next < n && mine()) { const i = next++; let q = null; for (let t = 0; t < 3 && !q; t++) try { q = await late(cloud.doc(`recs/${k}_${i}`).get(), 30000); } catch (e) { if (t === 2) throw e; } if (!q.exists) throw 0; part[i] = q.data().d; pull.pct = Math.round(++done / n * 100); const w = $('pulln'); if (w) w.textContent = pull.pct + '%'; } }));
      if (mine()) { const bs = part.map(d => Uint8Array.from(atob(d), c => c.charCodeAt(0))), b = new Uint8Array(bs.reduce((t, x) => t + x.length, 0)); let at = 0; for (const x of bs) { b.set(x, at); at += x.length; } got = { id: k, name: song.name, type: String(h.type || 'audio/mpeg'), bytes: b.buffer, fp: h.fp }; const d = await decode(got); if (mine()) { audio = d; store.put('audio', got); ready().apply(); drawAll(); toast('The recording is here. Press Play.'); if (S.speed !== 1) retime(); } }
    }
  } catch (e) { if (pull.on) toast('The recording didn’t come through. Load the file on the Song tab instead.', 4200); }
  pull.on = false; pull.key = null; if (S.song) drawSong();
}
async function dropRec(k) { if (!cloud || C.lib !== 'beats' || [...ui.lib.values()].some(x => x.j.includes('"key":"' + k + '"'))) return; try { const a = await late(cloud.doc(`recs/${k}_0`).get(), 12000); if (a.exists) for (let i = num(a.data().n, 1, 1, 200) - 1; i >= 0; i--) await cloud.doc(`recs/${k}_${i}`).delete(); } catch (e) {} }
async function setup(d, u) {
  cloud = d; C.user = u; if (!d) return; try { C.can = !!u && await u.canEdit(); C.lib = u && await u.isOwner() ? 'beats' : u && await u.id() ? 'data/users/' + await u.id() : null; } catch (e) {}
  tries = {}; fetchOwn(); pullSong(); if (C.want) { const w = C.want; C.want = null; if (S.share === w[0]) connect(...w); } if ($('d-file').open) drawFile();
}
function push() { if (!C.id || !C.base) return; const t = toTree(S), d = diff(C.base, t); if (!d) return; C.pend = C.pend ? fold(C.pend, d) : d; C.base = t; clearTimeout(C.ft); C.ft = setTimeout(flush, 350); }
async function flush() {
  if (C.busy) return C.busy; if (!C.pend || !C.id || !cloud) return true; clearTimeout(C.ft); const p = C.pend, id = C.id, raw = C.raw, made = C.made, base = C.base; C.pend = null; C.sent.push(p);
  C.busy = (async () => {
    try {
      for (const k in p.secs || {}) { const ref = cloud.doc(`songs/${id}/secs/${k}`); if (made[k] || (raw.secs[k] && raw.secs[k].r === 64)) await late(ref.update(p.secs[k]), 12000); else { await late(ref.set(base.secs[k] || p.secs[k]), 12000); made[k] = 1; } }
      if (p.meta || Date.now() - (C.at || 0) > 30000) { C.at = Date.now(); await late(cloud.doc('songs/' + id).update({ ...p.meta, ...(raw.meta.r === 64 ? {} : { r: 64, swon: base.meta.swon }), at: C.at }), 12000); } C.fail = 0; return true;
    } catch (e) { if (C.id === id) { C.sent = C.sent.filter(x => x !== p); C.pend = C.pend ? fold(p, C.pend) : p; C.fail++; clearTimeout(C.ft); if (C.fail < 12) C.ft = setTimeout(flush, Math.min(30000, 1000 * 2 ** C.fail)); } return false; }
  })(); const ok = await C.busy; C.busy = null; if (C.id !== id) return ok; drawWho(); draft();
  if (ok) { if (!C.pend) dirty = false; setTimeout(() => { C.sent = C.sent.filter(x => x !== p); if (C.id === id) merge(); }, 1200); if (C.pend) { clearTimeout(C.ft); C.ft = setTimeout(flush, 350); } } return ok;
}
async function sendNow() { for (let i = 0; i < 4 && (C.pend || C.busy); i++) { if (!await flush()) return false; } return !C.pend; }
async function part() { if (!C.id && !C.want) return; C.want = null; if (C.id && (C.pend || C.busy)) await Promise.race([sendNow(), new Promise(r => setTimeout(r, 4000))]); drop(); }
function drop() { C.un.forEach(f => f()); clearTimeout(C.ft); clearTimeout(C.ot); Object.assign(C, { un: [], id: null, raw: null, base: null, pend: null, sent: [], made: {}, clips: {}, fail: 0, up: false, who: [] }); here(); }
function connect(id, pend) {
  if (!cloud || !C.can) { C.want = [id, pend]; return; } drop(); C.id = id; C.raw = { meta: null, secs: null }; C.pend = isO(pend) ? pend : null; C.start = toTree(S); undo = []; redo = [];
  const bad = e => { if (C.id !== id) return; const keep = unsent(); C.un = []; if (e && e.code === 'unavailable') setTimeout(() => { if (C.id === id) connect(id, keep); }, 15000); else toast('Lost the connection to the shared song. Reload the page to pick it up again.', 5000); };
  C.un = [cloud.doc('songs/' + id).onSnapshot(s => { if (C.id !== id) return; if (!s.exists) { if (!s.metadata.fromCache) gone(); return; } C.raw.meta = s.data(); merge(); }, bad), cloud.collection('songs/' + id + '/secs').onSnapshot(q => { if (C.id !== id) return; C.raw.secs = Object.fromEntries(q.docs.map(d => [d.id, d.data()])); merge(); }, bad)];
  C.ot = setTimeout(() => { if (C.id === id && !C.base) toast('Can’t reach the shared song yet. Still trying.', 4000); }, 10000); here();
}
function merge() {                                            // what the store holds, plus what we've sent or are about to send, plus a change still under the finger
  if (!C.raw || !C.raw.meta || !C.raw.secs) return; if (C.down) { C.wait = true; return; } const first = !C.base, mine = diff(first ? C.start : C.base, toTree(S)); let t = norm(C.raw); if (!Array.isArray(C.raw.meta.order) && !C.up) { C.up = true; C.pend = C.pend ? fold(t, C.pend) : t; } const u = unsent(); if (u) t = norm(fold(t, u)); C.base = t; const n = mine ? norm(fold(t, mine)) : t;
  if (!first && !diff(toTree(S), n)) return; S = stateOf(n); last = JSON.stringify(mine && !first ? stateOf(t) : S); if (first) { clearTimeout(C.ot); dirty = false; push(); if (C.pend) { clearTimeout(C.ft); C.ft = setTimeout(flush, 350); } } after(); draft(); sendClips();
}
for (const x of ['pointerup', 'pointercancel']) document.addEventListener(x, () => { C.down = false; if (C.wait) setTimeout(() => { if (!C.down && C.wait) { C.wait = false; merge(); } }, 60); }, true); document.addEventListener('pointerdown', () => { C.down = true; }, true);
addEventListener('pagehide', () => { if (C.pend) flush(); }); document.addEventListener('visibilitychange', () => { if (document.hidden && C.pend) flush(); });
function gone() { drop(); S.share = null; undo = []; redo = []; last = JSON.stringify(S); dirty = true; drawAll(); draft(); toast('Someone took this song out of sharing. You still have a copy here.', 5000); }
async function startShare() {
  if (!cloud || !C.can) return; const id = uid(), t = toTree(S); try { for (const k in t.secs) await late(cloud.doc(`songs/${id}/secs/${k}`).set(t.secs[k]), 12000); await late(cloud.doc('songs/' + id).set({ ...t.meta, at: Date.now() }), 12000); } catch (e) { toast(e.code === 'quota_exceeded' ? 'The shared space is full. Delete an old shared song first.' : 'Sharing didn’t go through. Try again in a moment.'); return; }
  S.share = id; last = JSON.stringify(S); draft(); connect(id); drawHead(); toast('Shared. Anyone you invited as an Editor can open it now.', 4000);
}
async function joinSong(id) { stop(); await part(); S = fresh(); S.share = id; S.name = 'Opening…'; last = JSON.stringify(S); undo = []; redo = []; ui.pos = 0; ui.bar = 0; ui.hint = null; drawAll(); tab('beat'); connect(id); }
// who else is here, and which section they have open
function here() { const sec = S.pats[cur()].id, k = (C.id || '') + '/' + sec; if (!C.room || C.hk === k) return; C.hk = k; C.room.presence({ song: C.id, sec }).catch(() => {}); }
function greet() { if (!C.room) return; C.hk = ''; here(); C.room.onPeers(async ({ peers }) => { const o = peers.filter(p => !p.sameTab && p.kind === 'viewer' && C.id && p.presence.song === C.id), ids = [...new Set(o.map(p => p.by).filter(Boolean))], ps = C.user && ids.length ? await C.user.profiles(ids) : {}; const was = C.who.map(w => w.peer); C.who = C.id ? o.map(p => { const q = ps[p.by] || {}, nm = p.isMe ? 'You, on another screen' : q.name || 'Someone'; return { peer: p.peer, sec: String(p.presence.sec), name: nm, ini: nm[0].toUpperCase(), color: /^#[0-9a-f]{3,8}$/i.test(q.color) ? q.color : '#b99aff' }; }) : []; const nw = C.who.find(w => !was.includes(w.peer)); if (nw) toast(nw.name + (nw.name.startsWith('You') ? '' : ' is working on this with you')); drawWho(); drawPats(); }, () => { C.who = []; drawWho(); }); }
function drawWho() { const w = $('who'); w.hidden = !C.id && !S.share; w.innerHTML = C.who.length && C.fail < 2 ? C.who.slice(0, 3).map(x => `<em style="background:${x.color}">${esc(x.ini)}</em>`).join('') : `<span>${C.fail > 1 ? 'Waiting to send' : 'Shared'}</span>`; w.setAttribute('aria-label', C.who.length ? 'Shared, with ' + C.who.map(x => x.name).join(', ') : 'Shared song'); }

// ---------- song file ----------
async function decode(a) {
  let buf = await ctx.decodeAudioData(a.bytes.slice(0)); if (a.fp) buf = settleIn(buf, a.fp); const sr = buf.sampleRate, hop = Math.round(sr / 100), n = Math.ceil(buf.length / hop), pk = new Float32Array(n), x = buf.getChannelData(0); let m = 1e-4;
  for (let i = 0; i < n; i++) { let s = 0; const e = Math.min(buf.length, (i + 1) * hop); for (let j = i * hop; j < e; j += 2) { const v = Math.abs(x[j]); if (v > s) s = v; } pk[i] = s; if (s > m) m = s; }
  for (let i = 0; i < n; i++) pk[i] /= m; return { key: a.id, name: a.name, type: a.type, bytes: a.bytes, fp: a.fp, buf, pk };
}
// A compressed copy starts a few hundredths late, by an amount that differs between phones. fp is a short piece of the original and where it belongs, so the copy can be slid back exactly.
function settleIn(buf, fp) {
  const R = buf.sampleRate, u = Uint8Array.from(atob(fp.d), c => c.charCodeAt(0)), e = new Int16Array(u.buffer, 0, u.length >> 1), k = fp.rate / R, n = Math.floor((e.length - 2) / k), y = new Float32Array(n), x = buf.getChannelData(0), x2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : x, s0 = Math.round(fp.at * R), far = Math.round(R * .09);
  for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), t = p - j; y[i] = (e[j] * (1 - t) + e[j + 1] * t) / 32768; } let best = 0, top = 0, ee = 0; for (const v of y) ee += v * v;
  for (let lag = -far; lag <= far; lag++) { let c = 0, q = 0; for (let i = 0, j = s0 + lag; i < n; i++, j++) { const v = ((x[j] || 0) + (x2[j] || 0)) / 2; c += v * y[i]; q += v * v; } c /= Math.sqrt(q * ee) || 1; if (c > top) { top = c; best = lag; } }
  if (top < .6) best = 0; const N = Math.round(fp.dur * R), o = ctx.createBuffer(buf.numberOfChannels, N, R); for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c), w = o.getChannelData(c); if (best >= 0) w.set(d.subarray(best, best + N)); else w.set(d.subarray(0, N + best), -best); } return o;
}
function hash(b) { const u = new Uint8Array(b), st = Math.max(1, Math.floor(u.length / 60000)); let h = 2166136261; for (let i = 0; i < u.length; i += st) h = Math.imul(h ^ u[i], 16777619); return (h >>> 0).toString(36) + '-' + u.length.toString(36); }
async function takeFile(f) {
  if (!f) return; toast('Reading ' + f.name + '…', 8000); let bytes; try { bytes = await f.arrayBuffer(); } catch (e) { toast('That file couldn’t be read.'); return; }
  const u = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)); if (u[0] === 80 && u[1] === 75) return openZip(bytes);
  const a = { id: hash(bytes), name: f.name.slice(0, 200), type: f.type, bytes }; let d; try { d = await decode(a); } catch (e) { toast('This phone can’t play that file. MP3, M4A and WAV work.'); return; }
  stop(); const old = S.song, again = old && !hasSong() && (old.key === a.id || old.name === a.name || Math.abs(old.dur - d.buf.duration) < .15);
  if (again) a.id = d.key = old.key; audio = d; S.song = again ? { ...old } : { name: a.name, key: a.id, dur: d.buf.duration, off: 0, vol: .85, mute: 0, map: null }; if (!again) { S.speed = 1; S.loop = null; } ui.pos = 0; ui.hint = null;
  ready().apply(); store.put('audio', a); commit(); drawAll(); tab('song'); toast(again ? 'Song is back, lined up as before' : 'Song loaded'); if (again) { retime(); return; } guess();
}
async function guess() { const a = audio; ui.hint = 'busy'; drawSong(); const L = a.buf.getChannelData(0), x = L.slice(); if (a.buf.numberOfChannels > 1) { const R = a.buf.getChannelData(1); for (let i = 0; i < x.length; i++) x[i] = (x[i] + R[i]) / 2; } const o = await job({ k: 'bpm', x, sr: a.buf.sampleRate }, [x.buffer]); if (audio !== a) return; ui.hint = o; drawSong(); }

// ---------- one-file saving: a .zip holding beat.json and the song, untouched ----------
const CT = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; } return t; })();
const crc = u => { let c = -1; for (let i = 0; i < u.length; i++) c = CT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function zip(files) {
  const parts = [], dir = [], te = new TextEncoder(); let off = 0; const d = new Date(), tm = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, dt = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  for (const [name, data] of files) { const n = te.encode(name), c = crc(data), h = new DataView(new ArrayBuffer(30)), e = new DataView(new ArrayBuffer(46)), f = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, tm, true); v.setUint16(o + 8, dt, true); v.setUint32(o + 10, c, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, n.length, true); };
    h.setUint32(0, 0x04034b50, true); f(h, 4); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); f(e, 6); e.setUint32(42, off, true); parts.push(new Uint8Array(h.buffer), n, data); dir.push(new Uint8Array(e.buffer), n); off += 30 + n.length + data.length; }
  const ds = dir.reduce((a, x) => a + x.length, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, ds, true); z.setUint32(16, off, true);
  return new Blob([...parts, ...dir, new Uint8Array(z.buffer)], { type: 'application/zip' });
}
async function unzip(bytes) {
  const v = new DataView(bytes), u = new Uint8Array(bytes), out = {}; let e = bytes.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw 0;
  let p = v.getUint32(e + 16, true); for (let i = v.getUint16(e + 10, true); i > 0; i--) { const m = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true), name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl)), st = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true); let d = bytes.slice(st, st + cs); if (m === 8) d = await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); if (!/(^|\/)(__MACOSX|\.)/.test(name) && d.byteLength) out[name.split('/').pop()] = d; p += 46 + nl + xl + cl; }
  return out;
}
async function openZip(bytes) {
  try { const z = await unzip(bytes); if (!z['beat.json']) { toast('That zip has no beat in it.'); return; } const o = JSON.parse(new TextDecoder().decode(z['beat.json'])), s = sane(o.beat); s.share = null; const mine = await store.get('beats', s.id), twin = !!mine && JSON.stringify(sane(JSON.parse(mine.j))) !== JSON.stringify(s); if (twin) s.id = uid(); for (const x of Object.values(s.own)) { const f = z['voice-' + x.k + '.wav'], c = f && CLIP.unwav(f); if (c) keep(x.k, c); } let a = null; if (s.song && z[o.file]) a = { id: s.song.key, name: s.song.name, type: String(o.type || ''), bytes: z[o.file], fp: isO(o.fp) ? o.fp : undefined }; await adopt(s, a); $('d-file').close(); toast((a ? 'Opened “' + S.name + '” with its song.' : 'Opened “' + S.name + '”.') + (twin ? ' You have a different version saved, so this one will save beside it.' : ''), twin ? 5200 : 2600); } catch (e) { toast('That file couldn’t be opened.'); }
}
const fname = s => s.replace(/['’]/g, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'beat';
async function give(blob, name) {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare) try { const f = new File([blob], name, { type: blob.type }); if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return true; } } catch (e) { if (e.name === 'AbortError') return false; }   // the phone's own share sheet: Messages, AirDrop, Save to Files
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
function oneFile() { const te = new TextEncoder(), fs = [], o = { app: 'drum-sequencer', beat: { ...S, share: null } }; if (hasSong()) { o.file = fname(audio.fp ? audio.name.replace(/\.[^.]*$/, '') + '.mp3' : audio.name); o.type = audio.type; o.fp = audio.fp; } fs.push(['beat.json', te.encode(JSON.stringify(o))]); for (const k of new Set(Object.values(S.own).map(x => x.k))) { const c = own.get(k); if (c) fs.push(['voice-' + k + '.wav', CLIP.wav(c.pcm, c.rate)]); } if (o.file) fs.push([o.file, new Uint8Array(audio.bytes)]); return zip(fs); }

// ---------- mixing down: time 0 of the result is time 0 of the recording ----------
async function mixdown(withSong) {
  stop(); if (hasSong() && S.speed !== 1 && speed() === 1) await retime(); const sr = ctx.sampleRate, song = hasSong(), r = song ? speed() : 1, total = endF() / r + 2.5, oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, Math.ceil((total + LAG) * sr), sr), g = graph(oc); g.apply(true);
  if (withSong && song) { const s = oc.createBufferSource(); s.buffer = r === 1 ? audio.buf : audio.st.buf; s.connect(g.song); s.start(0); }
  const n = nbars(), N = steps(), lay1 = i => { const p = patAt(i), f0 = barF(i), d = barF(i + 1) - f0, pb = pageAt(i), H = S.pats[p].hits, list = []; for (const id in H) for (let s = 0; s < N; s++) { const h = H[id][pb * BAR + s]; if (h) list.push([when(s, h[2]), id, h]); } list.sort((a, b) => a[0] - b[0]); for (const [w, id, h] of list) hit(g, id, (f0 + d * w / N) / r + Math.random() * S.human * .014, h[0], h[1], S.human); };
  // Hand over each bar half a second before it's due. Thousands of hits queued from the start made a long, busy song slow to render.
  let seen = 0; for (let i = 0; i < n; i++) { const t = barF(i) / r - .5; if (t > seen + .05 && oc.suspend) try { oc.suspend(t).then(() => { try { lay1(i); } finally { oc.resume(); } }); seen = t; continue; } catch (e) {} lay1(i); }
  const b = await oc.startRendering(), skip = Math.round(LAG * sr); return { l: b.getChannelData(0).slice(skip), r: b.getChannelData(1).slice(skip), sr };
}
function level(m) { let p = 1e-6; for (const c of [m.l, m.r]) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > p) p = v; } const g = Math.min(8, .891 / p); for (const c of [m.l, m.r]) for (let i = 0; i < c.length; i++) c[i] *= g; return m; }   // loudest moment sits at -1 dB
function toWav({ l, r, sr }) {
  const m = l.length, w = new DataView(new ArrayBuffer(44 + m * 4)), t = (o, s) => [...s].forEach((c, i) => w.setUint8(o + i, c.charCodeAt(0)));
  t(0, 'RIFF'); w.setUint32(4, 36 + m * 4, true); t(8, 'WAVEfmt '); w.setUint32(16, 16, true); w.setUint16(20, 1, true); w.setUint16(22, 2, true); w.setUint32(24, sr, true); w.setUint32(28, sr * 4, true); w.setUint16(32, 4, true); w.setUint16(34, 16, true); t(36, 'data'); w.setUint32(40, m * 4, true);
  const q = new Int16Array(w.buffer, 44); for (let i = 0; i < m; i++) { q[i * 2] = clamp(l[i], -1, 1) * 32767; q[i * 2 + 1] = clamp(r[i], -1, 1) * 32767; } return new Uint8Array(w.buffer);
}
const bounce = async withSong => toWav(await mixdown(withSong));
async function toMp3(m, title, progress) {
  if (m.sr !== 44100 && m.sr !== 48000) { const n = Math.ceil(m.l.length * 48000 / m.sr), oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, n, 48000), b = oc.createBuffer(2, m.l.length, m.sr), s = oc.createBufferSource(); b.copyToChannel(m.l, 0); b.copyToChannel(m.r, 1); s.buffer = b; s.connect(oc.destination); s.start(); const o = await oc.startRendering(); m = { l: o.getChannelData(0).slice(), r: o.getChannelData(1).slice(), sr: 48000 }; }
  return new Promise((ok, no) => { const w = new Worker('mp3.js'), end = f => { w.terminate(); f(); }; w.onmessage = e => { const d = e.data; if (d.p !== undefined) progress(d.p); else if (d.f) end(() => ok(d.f)); else end(() => no(Error(d.bad))); }; w.onerror = () => end(() => no(Error('worker'))); w.postMessage({ l: m.l, r: m.r, rate: m.sr, kbps: 320, title }, [m.l.buffer, m.r.buffer]); });
}

// ---------- the finished track: the recording and its drums as one new file ----------
const F = { what: 'mix', kind: 'mp3', busy: '', out: null, more: false };
function forget() { if (F.out) URL.revokeObjectURL(F.out.url); F.out = null; }
function openFin() { forget(); F.busy = ''; F.what = hasSong() ? 'mix' : 'drums'; F.kind = 'mp3'; F.more = false; drawFin(); $('d-fin').showModal(); $('d-fin').scrollTop = 0; }
function drawFin() {
  const song = hasSong(), o = F.out, mix = song && F.what === 'mix', len = t => Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0');
  $('finb').innerHTML = `<div class="r"><h2 class="x">Make the finished track</h2><button data-a="close">Done</button></div>
  <p>${song ? (mix ? `One new file with ${esc(audio.name)} and its drums mixed together. Your recording and your beat stay as they are.` : 'One new file with just the drums, timed so they line up with your recording.') : S.song ? `This device doesn’t have ${esc(S.song.name)}, so this will be just the drums. Load it on the Song tab to mix the two.` : 'There’s no recording in this beat, so this will be just the drums. Load one on the Song tab to mix the two.'}</p>
  <label class="sl"><span>Track name</span><output></output><input type="text" id="fname" maxlength="80" value="${esc(F.name === undefined ? S.name : F.name)}" style="grid-column:1/-1" ${F.busy ? 'disabled' : ''}></label>
  ${mix ? `<div class="card"><div class="r"><h3 class="x">Balance</h3><button data-a="listen">${E.on ? 'Pause' : 'Listen'}</button></div>${slide('Recording', 'song.vol', 0, 1.5, .01)}${slide('Drums', 'fx.drums', 0, 1.5, .01)}</div>` : ''}
  ${song && S.speed !== 1 ? `<p>It will play at ${pct(S.speed)} speed, the way you have it set now.</p>` : ''}
  ${F.busy ? `<div class="card" role="status"><p id="finp">${F.busy}</p><div class="bar1"><i id="finbar"></i></div></div>` : o ? `<div class="card"><h3>It’s ready</h3><p style="overflow-wrap:anywhere">${esc(o.name)}, ${len(o.secs)}, ${(o.blob.size / 1048576).toFixed(1)} MB</p>${o.play ? `<audio controls src="${o.play}" id="finau"></audio>` : ''}<button class="go" data-a="save">Save or send it</button></div>` : ''}
  <button class="${o ? '' : 'go'}" data-a="make" ${F.busy ? 'disabled' : ''}>${o ? 'Make it again' : 'Make the track'}</button>
  <button data-a="more" aria-expanded="${F.more}">${F.more ? 'Fewer choices' : 'Other versions'}</button>
  ${F.more ? `<div class="card">${song ? `<h3>What goes in it</h3>${chips('fw', [['mix', 'Recording and drums'], ['drums', 'Just the drums']], F.what)}` : ''}<h3>Kind of file</h3>${chips('fk', [['mp3', 'MP3, plays anywhere'], ['wav', 'WAV, for recording programs']], F.kind)}${F.kind === 'wav' ? '<p>It comes inside a .zip, at full quality. It starts exactly where your recording starts, so it lines up on a track.</p>' : ''}</div>` : ''}`;
}
async function makeFin() {
  forget(); const say = (t, p) => { F.busy = t; const e = $('finp'); if (!e) drawFin(); else e.textContent = t; $('finbar').style.width = Math.round(p * 100) + '%'; }, name = (F.name === undefined ? S.name : F.name).trim() || 'Untitled beat', mix = hasSong() && F.what === 'mix', base = fname(name) + (mix || !S.song ? '' : ' drums');
  F.busy = 'Mixing…'; drawFin(); await new Promise(r => setTimeout(r, 60));
  try {
    const m = await mixdown(mix), secs = m.l.length / m.sr; if (mix || F.kind === 'mp3') level(m); say(F.kind === 'mp3' ? 'Making the MP3…' : 'Writing the WAV…', .3); await new Promise(r => setTimeout(r, 30));
    if (F.kind === 'mp3') { const f = await toMp3(m, name, p => say('Making the MP3… ' + Math.round(p * 100) + '%', .3 + p * .7)), blob = new Blob([f], { type: 'audio/mpeg' }), url = URL.createObjectURL(blob); F.out = { blob, url, play: url, name: base + '.mp3', secs }; }
    else { const w = toWav(m), url = URL.createObjectURL(new Blob([w], { type: 'audio/wav' })); F.out = { blob: zip([[base + '.wav', w]]), url, play: url, name: base + '.zip', secs }; }
  } catch (e) { toast('That didn’t finish. The phone may be short on memory. Close other apps and try again.', 5000); }
  F.busy = ''; drawFin(); const b = $('finb').querySelector('[data-a=save]'); if (b) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
$('finb').addEventListener('input', e => { if (e.target.id === 'fname') F.name = e.target.value; });
$('finb').addEventListener('change', e => { if (F.busy) return; if (e.target.type === 'range' || e.target.id === 'fname') { if (F.out) { forget(); setTimeout(drawFin, 0); } } });
$('finb').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || F.busy && b.dataset.a !== 'close') return; const a = b.dataset.a, x = b.parentNode.dataset.box; if (a === 'close') { $('d-fin').close(); return; }
  if (a === 'listen') { if (E.on) stop(); else { S.loop = null; drawHead(); play({ at: 0 }).then(drawFin); } drawFin(); } if (a === 'more') { F.more = !F.more; drawFin(); } if (x === 'fw' || x === 'fk') { F[x === 'fw' ? 'what' : 'kind'] = b.dataset.v; forget(); drawFin(); }
  if (a === 'make') makeFin(); if (a === 'save' && F.out) { const au = $('finau'); if (au) au.pause(); give(F.out.blob, F.out.name).then(ok => ok && toast('“' + F.out.name + '” is on its way')); }
});
$('d-fin').addEventListener('close', () => { if (!F.busy) forget(); if (E.on) stop(); });

// ---------- drawing ----------
let toastT; function toast(m, ms = 2600) { const t = $('toast'); t.textContent = m; try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (e) {} t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => { t.classList.remove('on'); try { t.hidePopover(); } catch (e) {} }, ms); }
const press = (box, v) => box.querySelectorAll('[data-v]').forEach(b => b.setAttribute(box.id === 'tabs' ? 'aria-selected' : 'aria-pressed', b.dataset.v === String(v)));
const count = p => Object.values(p.hits).reduce((a, h) => a + Object.keys(h).length, 0);
const PLAY = 'M7 3.500v17l14-8.500z', PAUSE = 'M5 3.500h5v17H5zM14 3.500h5v17h-5z';
function drawPlay() { if ($('d-map').open) { mapInfo(); if (!E.on) $('maph').hidden = true; } $('pi').setAttribute('d', E.on ? PAUSE : PLAY); $('play').setAttribute('aria-label', E.on ? 'Pause' : 'Play'); const p = $('sp'); if (p) p.textContent = E.on ? 'Pause' : 'Play'; const q = $('finb').querySelector('[data-a=listen]'); if (q) q.textContent = E.on ? 'Pause' : 'Listen'; }
const times = n => n === 0 ? 'plays until you stop it' : n === 1 ? 'plays once' : 'plays ' + n + ' times';
const bpmText = v => (Math.round(v * 100) / 100).toString();
function drawHead() {
  $('nm').textContent = S.name + (dirty && !C.id ? ' •' : ''); drawWho(); $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; if (document.activeElement !== $('bpm')) $('bpm').value = bpmText(S.bpm);
  const r = hasSong() ? S.speed : 1; $('bl').textContent = hasSong() && S.song.map ? 'BPM from your taps' : r !== 1 ? 'BPM, sounding at ' + bpmText(Math.round(S.bpm * r * 10) / 10) : beat() === 24 ? 'BPM, dotted quarter' : 'BPM'; const lp = S.loop ? S.pats.findIndex(p => p.id === S.loop) : -1; $('loop').textContent = lp < 0 ? 'Loop ' + lab(cur()) : 'Looping ' + lab(lp); $('loop').setAttribute('aria-pressed', lp >= 0); const rp = lp < 0 ? S.rep.song : S.rep.beat; $('repn').textContent = rp ? rp + '×' : '∞'; $('rep').setAttribute('aria-label', 'Repeat: ' + times(rp)); $('sig').value = S.sig; $('click').setAttribute('aria-pressed', ui.click);
}
function drawPats() {
  const el = $('pats'), x = el.scrollLeft, c = cur(); el.innerHTML = S.pats.map((p, i) => `<button data-i="${i}" style="--c:${col(p.k)}" class="${i === c ? 'on' : ''}" aria-pressed="${i === c}" aria-label="Section ${lab(i)} ${esc(p.name)}${i === c ? ', tap for its settings' : ''}"><i${count(p) ? '' : ' class="e"'}></i>${lab(i)}${i === c && p.name ? ' ' + esc(p.name) : ''}${C.who.filter(w => w.sec === p.id).map(w => `<em style="background:${w.color}">${esc(w.ini)}</em>`).join('')}</button>`).join('');
  el.scrollLeft = x; here(); const on = el.querySelector('.on'); if (on) { if (on.offsetLeft < el.scrollLeft + 10) el.scrollLeft = on.offsetLeft - 10; else if (on.offsetLeft + on.offsetWidth > el.clientWidth + el.scrollLeft) el.scrollLeft = on.offsetLeft + on.offsetWidth - el.clientWidth + 10; }
}

// The grid is the whole song. Only the bars near the screen exist as elements; the rest is empty width.
// A column is Z3 thirds of a slot wide: in triplet view three columns take the room of two.
const GW = 104, RH = 40, CW = { 8: 44, 4: 36, 2: 34, 1: 34 }, cw = () => CW[ui.zoom], Z3 = () => ui.zoom * (ui.tri ? 2 : 3), bw = () => steps() * 3 / Z3() * cw(), view = () => Math.max(60, $('gs').clientWidth - GW), hd = () => hasSong() ? 82 : 54, shown = new Map;
const gridLanes = () => LANES().filter(l => !ui.used || S.pats.some(p => p.hits[l.id]));
function cellHTML(H, o, c, bt) {                              // class and inner markup for one cell
  const z = Z3(), q = c * z, s0 = Math.floor(q / 3), off = q % 3; let bi = 0; while (bi + 1 < bt.length && bt[bi + 1] * 3 <= q) bi++;
  let h = H && H[o + s0]; if (h && (h[2] | 0) !== off) h = null; let cls = 'c' + (bi % 2 ? '' : ' b') + (!off && bt.includes(s0) ? ' q' : ui.zoom < 4 && q % 24 === 0 ? ' m' : ''), inn = ''; if (h) { cls += ' l' + h[0]; if (h[1]) inn = `<b>${h[1] > 0 ? '+' : ''}${h[1]}</b>`; }
  if (H) for (let s = s0; s * 3 < q + z; s++) { const e = H[o + s], at = e && s * 3 + (e[2] | 0) - q; if (e && at > 0 && at < z) inn += `<i style="left:${at / z * 100}%"></i>`; } return [cls, inn, h];   // thin lines are hits that fall between this view's columns
}
const spotOf = c => { const q = c * Z3(); return [Math.floor(q / 3), q % 3]; };                                  // column to slot and thirds
const unit = () => /8$/.test(S.sig) ? 24 : 48;                   // what gets a number when you count: 1/8 notes in the eighth meters, else 1/4 notes
function called(c) {                                          // the name over a column, as you'd count it out loud
  if (!ui.say) return c + 1; const q = c * Z3(), u = unit(), n = Math.floor(q / u) + 1, f = q % u / u; if (!f) return n;
  if (!ui.tri) return { .25: 'e', .5: '&amp;', .75: 'a' }[f] || '·';
  const z = Z3(), w = z * 3 === u ? [n, 'trip', 'let'] : [n, 'trip', 'let', '&amp;', 'trip', 'let'], i = f * w.length; return Math.abs(i - Math.round(i)) < 1e-6 ? w[Math.round(i)] : '·';
}
const fits = z => beats().concat(steps()).every(b => b * 3 % (z * 2) === 0);                                    // do this size's triplets land on every beat here?
function settle() { if (!ui.tri) return; if (ui.zoom === 1) ui.zoom = 2; if (ui.zoom === 8 && !fits(8)) ui.zoom = 4; }
const parts = () => { const N = steps(); if (ui.zoom > 2) return [[0, N]]; const b = beats(); return b.map((x, i) => [x, b[i + 1] || N]); };   // pieces of a bar, in steps
function partHTML(i, from, to) {
  const [si, pb] = lay().at[i], P = S.pats[si], z = Z3() / 3, bt = beats(), N = steps(); let h = `<div class="hd"><button class="st" data-s="${si}" aria-label="Section ${lab(si)}, bar ${i + 1}, settings"><span>${from ? `Bar ${i + 1}, beat ${bt.indexOf(from) + 1}` : `<b>${lab(si)}</b> ${pb || !P.name ? '' : esc(P.name) + ', '}${pb || !P.name ? 'Bar' : 'bar'} ${i + 1}`}</span>${to === N ? `<small>${pb + 1} of ${P.bars}</small>` : ''}</button><button class="rl" data-r="${i}" aria-label="Play from bar ${i + 1}">`;
  for (let c = Math.round(from / z), e = Math.round(to / z); c < e; c++) { const t = called(c); h += `<span${(ui.say ? typeof t === 'number' : bt.includes(Math.round(c * z * 3) / 3)) ? ' class="n"' : t === '·' ? ' class="d"' : ''}>${t}</span>`; } h += '</button>' + (hasSong() ? '<canvas class="wv"></canvas>' : '') + '</div>';   // every column is named, counted from the start of its bar
  return h;
}
let GL = [];                                                  // the lanes the grid is showing
function rowHTML(j, i, from, to, any) {
  const l = GL[j], [si, pb] = lay().at[i], H = S.pats[si].hits[l.id], t = S.tracks[l.id], z = Z3() / 3, bt = beats(); let h = `<div class="rw${t.mute || (any && !t.solo) ? ' off' : ''}" data-id="${l.id}" data-j="${j}" style="top:${hd() + j * RH}px">`;
  for (let c = Math.round(from / z), e = Math.round(to / z); c < e; c++) { const [k, inn, on] = cellHTML(H, pb * BAR, c, bt); h += `<button class="${k}" data-c="${c}" aria-label="${l.nm}, bar ${i + 1}, step ${c + 1}" aria-pressed="${!!on}">${inn}</button>`; } return h + '</div>';
}
function fillRows(el, [i, from, to], a, b) { const have = new Set; for (const r of el.querySelectorAll('.rw')) { const j = +r.dataset.j; if (j < a || j >= b) r.remove(); else have.add(j); } let h = ''; const any = LANES().some(l => S.tracks[l.id].solo); for (let j = a; j < b; j++) if (!have.has(j)) h += rowHTML(j, i, from, to, any); if (h) el.insertAdjacentHTML('beforeend', h); }
function fillBars() {
  const w = bw(), x = $('gs').scrollLeft, v = view(), n = nbars(), lo = x - v * .7, hi = x + v * 1.7, ps = parts(), px = w / steps(), want = new Map, gy = $('gs').scrollTop, ra = Math.max(0, Math.floor(gy / RH / 4 - .6) * 4), rb = Math.min(GL.length, Math.ceil((gy + $('gs').clientHeight - hd()) / RH / 4 + .6) * 4), moved = ra !== ui.ra || rb !== ui.rb; ui.ra = ra; ui.rb = rb;
  for (let i = Math.max(0, Math.floor(lo / w)); i < Math.min(n, Math.ceil(hi / w)); i++) ps.forEach(([a, b], j) => { if (i * w + b * px > lo && i * w + a * px < hi) want.set(i * 8 + j, [i, a, b]); });
  for (const [k, el] of shown) if (!want.has(k)) { el.remove(); shown.delete(k); }
  if (moved) for (const [k, el] of shown) fillRows(el, want.get(k), ra, rb);
  for (const [k, [i, a, b]] of want) if (!shown.has(k)) { const el = document.createElement('div'), [si, pb] = lay().at[i]; el.className = 'bar' + (pb || a ? '' : ' s0'); el.dataset.b = i; el.style.cssText = `left:${i * w + a * px}px;width:${(b - a) * px}px;--c:${col(S.pats[si].k)}`; el.innerHTML = partHTML(i, a, b); fillRows(el, [i, a, b], ra, rb); $('bb').append(el); shown.set(k, el); if (hasSong()) wave(el.querySelector('.wv'), i, a / steps(), b / steps(), (b - a) * px); }
}
function wave(cv, i, from, to, w) { const H = 28, dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'), a0 = barF(i), all = barF(i + 1) - a0, a = a0 + all * from, d = all * (to - from), pk = audio.pk; cv.width = w * dpr; cv.height = H * dpr; g.scale(dpr, dpr); g.fillStyle = '#b99aff'; for (let x = 0; x < w; x += 3) { const k = Math.floor((a + d * x / w) * 100), e = Math.max(k + 1, Math.floor((a + d * (x + 3) / w) * 100)); let m = 0; for (let j = Math.max(0, k); j < e && j < pk.length; j++) if (pk[j] > m) m = pk[j]; const v = Math.max(.6, m * 12); g.fillRect(x, 14 - v, 2, v * 2); } }
function drawGrid() {
  settle(); const L = GL = gridLanes(), any = LANES().some(l => S.tracks[l.id].solo), g = $('grid'), w = bw(), n = nbars(), x = $('gs').scrollLeft, h = hd(); g.style.setProperty('--cw', cw() + 'px'); g.style.width = GW + n * w + Math.max(176, view() - w) + 'px'; g.style.height = h + L.length * RH + 'px';
  $('labs').innerHTML = `<div class="cn" style="height:${h}px"><button id="addv">+ New voice</button><button id="say" aria-label="Column names: ${ui.say ? 'counting, 1 e and a. Switch to step numbers' : 'step numbers. Switch to counting, 1 e and a'}">${ui.say ? '1 e &amp; a' : '1 2 3 4'}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l-2.5-2.5L4 5M2 7.5h9M12 6l2.5 2.5L12 11M14 8.5H5" transform="translate(0 .5)"/></svg></button>${hasSong() ? '<span>Recording</span>' : ''}</div>` + L.map(l => { const t = S.tracks[l.id]; return `<button class="lab${t.mute || (any && !t.solo) ? ' off' : ''}" data-id="${l.id}"><span>${l.own ? `<em>${l.nm}</em>` : `<em>${l.name.replace(/ \d$/, '')}</em>${l.name.slice(-1)}`}</span><small>${l.own && !own.has(l.own) ? 'Sound not here yet' : l.vars[t.v]}${t.tune ? ' ' + (t.tune > 0 ? '+' : '') + t.tune : ''}</small></button>`; }).join('');
  for (const el of shown.values()) el.remove(); shown.clear(); mark(); $('gs').scrollLeft = x; fillBars(); $('endadd').style.left = GW + n * w + 14 + 'px'; $('endadd').style.top = h + 14 + 'px'; press($('zoom'), ui.zoom); for (const b of $('zoom').children) { const v = +b.dataset.v; b.textContent = '1/' + 64 / v + (ui.tri ? 'T' : ''); b.setAttribute('aria-label', '1/' + 64 / v + (ui.tri ? ' triplets' : ' notes')); b.hidden = ui.tri && v === 1; b.disabled = ui.tri && v === 8 && !fits(8); } $('tri').setAttribute('aria-pressed', ui.tri); press($('brush'), ui.brush); $('used').setAttribute('aria-pressed', ui.used); drawFollow();
}
function patch(i, id, c) { const b = $('bb').querySelector(`.bar[data-b="${i}"] [data-id="${id}"] [data-c="${c}"]`); if (!b) return; const [si, pb] = lay().at[i], [k, inn, on] = cellHTML(S.pats[si].hits[id], pb * BAR, c, beats()); b.className = k; b.innerHTML = inn; b.setAttribute('aria-pressed', !!on); }
const following = () => ui.follow && !ui.hold, drawFollow = () => $('follow').setAttribute('aria-pressed', following());
function xOf(f) { const b = barAt(f); if (b < 0) return 0; const o = barF(b); return (b + (f - o) / (barF(b + 1) - o)) * bw(); }
function mark() { const p = $('ph'); if (!E.on) ui.pos = clamp(ui.pos, 0, endF()); if (ui.tab !== 'beat') return; p.classList.toggle('go', E.on); p.style.transform = `translateX(${Math.min(xOf(ui.pos), nbars() * bw())}px)`; }   // the play line
function goBar(b, smooth) { const g = $('gs'), x = Math.max(0, b * bw()); if (smooth && Math.abs(g.scrollLeft - x) < view() * 6) g.scrollTo({ left: x, behavior: 'smooth' }); else g.scrollLeft = x; ui.bar = clamp(b, 0, nbars() - 1); fillBars(); drawPats(); drawHead(); }
function spot() { const b = clamp(E.on && !E.tap && following() ? barAt(ui.pos) : Math.floor(($('gs').scrollLeft + 20) / bw()), 0, nbars() - 1); if (b === ui.bar) return; const s = cur(); ui.bar = b; if (cur() !== s) { drawPats(); drawHead(); } }   // which bar you're looking at

const pct = v => Math.round(v * 100) + '%', NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const noteOf = f => { const m = 69 + 12 * Math.log2(f / 440), n = Math.round(m), c = Math.round((m - n) * 100); return NOTE[(n % 12 + 12) % 12] + (Math.floor(n / 12) - 1) + (Math.abs(c) > 9 ? (c > 0 ? ' +' : ' −') + Math.abs(c) + '¢' : ''); };
const semi = v => (v > 0 ? '+' : '') + (Math.round(v * 10) / 10) + ' st';
function fmt(p, v) { const k = p.split('.').pop(), id = p.split('.')[1]; if (k === 'tune') { const hz = lane(id) && lane(id).hz; return semi(v) + (hz ? ' · ' + noteOf(hz[S.tracks[id].v] * Math.pow(2, v / 12)) : ''); } if (k === 'pan') return Math.abs(v) < .02 ? 'Centre' : (v < 0 ? 'L ' : 'R ') + Math.round(Math.abs(v) * 100); if (k === 'tone') return Math.abs(v) < .02 ? 'Flat' : (v < 0 ? 'Darker ' : 'Brighter ') + Math.round(Math.abs(v) * 100); if (k === 'dec') return v.toFixed(2) + '×'; if (k === 'swing') return v < 51 ? 'Straight' : Math.round(v) + '%' + (Math.round(v) === 67 ? ' triplet' : ''); if (k === 'speed') return pct(v) + (v === 1 ? '' : ' · ' + bpmText(Math.round(S.bpm * v * 10) / 10) + ' BPM'); return pct(v); }
const path = p => p.split('.').reduce((o, k) => o[k], S);
const fill = (v, a, b) => `--f:${((v - a) / (b - a) * 100).toFixed(1)}%`;
const range1 = (p, a, b, st, label) => { const v = path(p); return `<input type="range" id="s-${p.replace(/\./g, '-')}" data-p="${p}" min="${a}" max="${b}" step="${st}" value="${v}" style="${fill(v, a, b)}" aria-label="${label}">`; };
const slide = (label, p, a, b, st) => `<div class="sl"><span>${label}</span><output>${fmt(p, path(p))}</output>${range1(p, a, b, st, label)}</div>`;
const chips = (box, list, on) => `<div class="chips" data-box="${box}">${list.map(([v, n]) => `<button data-v="${v}" aria-pressed="${String(v) === String(on)}">${n}</button>`).join('')}</div>`;

function drawMix() {
  press($('mixp'), ui.mix); const fx = ui.mix === 'fx', R = { vol: [0, 1.5, .01], verb: [0, 1, .01], pan: [-1, 1, .02] }[ui.mix]; $('mixl').hidden = fx; $('fx').hidden = !fx;
  if (!fx) $('mixl').innerHTML = LANES().map(l => { const t = S.tracks[l.id]; return `<div class="mr" data-id="${l.id}"><button data-open="1">${l.nm}</button>${range1('tracks.' + l.id + '.' + ui.mix, ...R, l.nm + ' ' + ui.mix)}<button class="m" aria-pressed="${!!t.mute}" aria-label="Mute ${l.nm}">M</button><button class="s" aria-pressed="${!!t.solo}" aria-label="Solo ${l.nm}">S</button></div>`; }).join('');
  else $('fx').innerHTML = `<div class="card"><h3>Reverb</h3>${chips('rv', [['room', 'Room'], ['plate', 'Plate'], ['spring', 'Spring'], ['hall', 'Hall'], ['church', 'Church']], S.fx.type)}${slide('Amount', 'fx.amt', 0, 1.5, .01)}${slide('Size', 'fx.size', 0, 1, .05)}<p>Each voice’s own send is under Reverb.</p></div><div class="card" style="margin-top:12px"><h3>Drum bus</h3>${slide('Drive', 'fx.drive', 0, 1, .01)}${slide('Compression', 'fx.glue', 0, 1, .01)}${slide('Drums', 'fx.drums', 0, 1.5, .01)}${slide('Everything', 'fx.master', 0, 1.2, .01)}</div><div class="card" style="margin-top:12px"><h3>Feel</h3>${slide('Swing', 'swing', 50, 75, 1)}${chips('sw', [[4, 'Swing the 16ths'], [8, 'Swing the 8ths']], S.swon)}${slide('Looseness', 'human', 0, 1, .01)}</div>`;
}
function drawPads() { $('pad').innerHTML = (ui.set === 3 ? roster(S.own).mine : BASE.filter(l => !!l.syn === (ui.set === 2))).map(l => `<button data-id="${l.id}">${l.nm}</button>`).join('') + (ui.set === 3 ? '<button data-new="1">+ New voice</button>' : ''); $('rec').setAttribute('aria-pressed', ui.rec); press($('pset'), ui.set); }

const clock = f => { f = Math.max(0, f); return Math.floor(f / 60) + ':' + String(Math.floor(f % 60)).padStart(2, '0') + '.' + Math.floor(f % 1 * 10); };
function drawSong() {
  const el = $('song'), song = S.song, have = hasSong(); let h = '';
  if (!song) h += `<button id="load1">Load a song<small>MP3, M4A or WAV from your phone. It plays while you build the beat and saves with it.</small></button>`;
  else if (!have && pull.on) h += `<div class="card" role="status"><h3>Getting ${esc(song.name)}… <span id="pulln" class="num">${pull.pct}%</span></h3><p>It was saved with this beat. After this it’s kept on this device.</p></div>`;
  else if (!have) h += `<button id="load1">Load ${esc(song.name)}<small>This beat was built on that file, and this device doesn’t have it. Load it and everything lines up again.</small></button><button id="sdrop">Remove the song from this beat</button>`;
  else {
    h += `<div class="card"><div class="r"><h3 class="x" style="overflow-wrap:anywhere">${esc(song.name)}</h3><button id="load1x">Change</button></div><div class="sl"><span id="stm">0:00.0</span><output>${clock(audio.buf.duration)}</output><input type="range" id="seek" min="0" max="${audio.buf.duration}" step="0.05" value="${ui.pos}" aria-label="Song position"></div><div class="r"><button id="sp" class="x go">${E.on ? 'Pause' : 'Play'}</button><button id="smute" aria-pressed="${!!song.mute}">Mute song</button></div>${slide('Song volume', 'song.vol', 0, 1.5, .01)}</div>`;
    h += `<div class="card"><h3>Line up the beat</h3>`;
    if (ui.hint === 'busy') h += '<p>Listening for the tempo…</p>'; else if (ui.hint && !song.map) h += `<p>Sounds like about ${ui.hint.bpm} BPM. A guess, so check it with the metronome up top.</p><div class="r"><button data-h="1" class="x">Use ${ui.hint.bpm}</button><button data-h=".5">${bpmText(Math.round(ui.hint.bpm * 5) / 10)}</button><button data-h="2">${bpmText(Math.round(ui.hint.bpm * 20) / 10)}</button></div>`;
    if (song.map) h += `<p>The grid follows your taps over ${song.map.length} bars, averaging ${bpmText(Math.round(S.bpm * 10) / 10)} BPM.</p><div class="r"><button id="retap" class="x">Tap again</button><button id="untap" class="x">Use a steady tempo</button></div>`;
    else h += `<p>Set the BPM up top, then put bar 1 where the first bar starts. If the recording has no click track, tap along so the grid follows you.</p><div class="r"><button id="one" class="x">Bar 1 starts here</button><button id="retap" class="x">Tap along</button></div>`;
    h += `<div class="sl"><span>Bar 1</span><output id="offo">${offText()}</output></div><div class="r">${[[-1, '− beat'], [-.02, '−20 ms'], [-.005, '−5'], [.005, '+5'], [.02, '+20 ms'], [1, '+ beat']].map(([v, n]) => `<button class="x" style="padding:0 4px" data-n="${v}">${n}</button>`).join('')}</div></div>`;
    h += `<div class="card">${slide('Speed, same pitch', 'speed', .5, 1.5, .01)}<p id="spn">Slows or speeds up the song and the beat together.</p></div>`;
  }
  h += secsHTML(have) + `<div class="card"><h3>All done?</h3><p>${have ? 'Mix your recording and its drums into one new song file.' : 'Turn the beat into one audio file.'}</p><button id="finish" class="go">Make the finished track</button></div>`;
  el.innerHTML = h; paintPos();
}
const plural = n => n + (n === 1 ? ' bar' : ' bars');
function secsHTML(have) {
  const n = nbars(), m = have ? recBars() : 0;
  return `<div class="card"><div class="r"><h3 class="x">Sections</h3><span class="num">${plural(n)}</span></div><p>They play left to right with no gap. Tap one to move, copy, resize or delete it.</p>
  <div class="chain">${S.pats.map((p, i) => `<button data-sec="${p.id}" style="--c:${col(p.k)}" aria-label="Section ${lab(i)} ${esc(p.name)}, ${plural(p.bars)}"><b>${lab(i)}</b>${p.name ? esc(p.name) + ' · ' : ''}${p.bars}</button>`).join('')}</div>
  <div class="r"><button id="addnew" class="x go">New section</button><button id="repo" class="x">Repeat some bars</button></div><button id="mapo">See the whole song</button>
  ${have && n < m ? `<p>Your drums cover ${n} of the recording’s ${plural(m)}.</p><button id="fillout">Repeat ${lab(S.pats.length - 1)} to the end of the recording</button>` : ''}
  ${S.park.length ? `<h3>Not in the song</h3><p>You made these before the grid became one long song.</p><ul class="lib">${S.park.map(p => `<li><div><strong>${esc(p.name || 'No name')}</strong><small>${plural(p.bars)}</small></div><button data-pa="${p.id}">Add to the end</button><button data-pd="${p.id}">Delete</button></li>`).join('')}</ul>` : ''}</div>`;
}
const offText = () => S.song.map ? 'taps moved ' + (S.song.off >= 0 ? '+' : '') + Math.round(S.song.off * 1000) + ' ms' : 'at ' + S.song.off.toFixed(3) + ' s';
function drawSpeed(busy) { const n = $('spn'); if (n) n.textContent = busy || 'Slows or speeds up the song and the beat together.'; drawHead(); }
function paintPos() { const s = $('seek'); if (s && !ui.seeking) { s.value = ui.pos; s.style.setProperty('--f', (ui.pos / s.max * 100).toFixed(2) + '%'); } const t = $('stm'); if (t) { const b = barAt(ui.pos); t.textContent = clock(ui.pos) + (b >= 0 ? ' · bar ' + (b + 1) : ' · before bar 1'); } }
function drawAll() { drawHead(); drawPats(); drawGrid(); drawMix(); drawPads(); drawSong(); if ($('d-voice').open) { if (lane(ui.lane)) drawVoice(); else $('d-voice').close(); } fetchOwn(); }

let seen = null;
function frame() {
  if (!E.on) return; E.raf = requestAnimationFrame(frame); if (E.tap) return; const t = heard(); ui.pos = clamp(fileAt(Math.max(t, E.T)), 0, endF());
  if (ui.tab === 'beat') { mark(); if (following()) { const x = Math.max(0, xOf(ui.pos) - view() * .3), g = $('gs'); if (Math.abs(g.scrollLeft - x) > .5) g.scrollLeft = x; spot(); } } else if (ui.tab === 'song') paintPos(); if ($('d-map').open) mapHead();
  if (ui.tab !== 'pads') return; let e = null; for (let i = E.log.length - 1; i >= 0; i--) if (E.log[i].t <= t) { e = E.log[i]; break; } if (e && e !== seen) { seen = e; e.h.forEach(lit); }
}
function lit(id) { const b = $('pad').querySelector(`[data-id="${id}"]`); if (!b) return; b.classList.add('lit'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('lit'), 110); }

// ---------- voice sheet ----------
function drawVoice() {
  const l = lane(ui.lane), t = S.tracks[l.id], k = 'tracks.' + l.id + '.', hp = ui.pitch[l.id] || 0, b = clamp(ui.vb, 0, nbars() - 1);
  $('voice').innerHTML = `<div class="r"><h2 class="x">${l.nm}</h2><button data-a="mute" aria-pressed="${!!t.mute}">Mute</button><button data-a="solo" aria-pressed="${!!t.solo}">Solo</button><button data-a="close">Done</button></div>${chips('var', l.vars.map((n, i) => [i, n]), t.v)}
  ${slide('Volume', k + 'vol', 0, 1.5, .01)}${slide('Pitch', k + 'tune', -24, 24, l.id === 'funeral' ? .5 : 1)}${slide('Length', k + 'dec', .2, 3, .05)}${slide('Tone', k + 'tone', -1, 1, .02)}${slide('Reverb', k + 'verb', 0, 1, .01)}${slide('Pan', k + 'pan', -1, 1, .02)}
  <div class="card"><div class="r"><h3 class="x">Pitch of the next hits you place</h3><button data-a="p-" aria-label="Lower">−</button><span class="num" style="min-width:52px;text-align:center">${semi(hp)}</span><button data-a="p+" aria-label="Higher">+</button></div><p>Lets one lane play a tune. The number shows on the step.</p></div>
  <div class="card"><h3>Fill this lane</h3>${chips('scope', [['bar', 'Just bar ' + (b + 1)], ['sec', 'All of section ' + lab(patAt(b))]], ui.scope)}<div class="chips"><button data-f="16">Every 1/4</button><button data-f="8">Every 1/8</button><button data-f="4">Every 1/16</button><button data-f="2">Every 1/32</button><button data-f="1">Every 1/64</button><button data-f="off">Off-beats</button></div><div class="chips">${[[16, '1/4'], [8, '1/8'], [4, '1/16'], [2, '1/32']].filter(([z]) => z === 16 ? steps() * 3 % 32 === 0 && beat() === 16 : fits(z)).map(([z, n]) => `<button data-f="t${z}">${n} triplets</button>`).join('')}</div><div class="chips"><button data-a="left">Shift left</button><button data-a="right">Shift right</button><button data-a="clear">Clear</button><button data-a="reset">Reset sound</button></div></div>${l.own ? `<div class="card"><h3>You made this voice</h3><label class="sl"><span>Name</span><output></output><input type="text" id="oname" maxlength="20" value="${l.nm}" style="grid-column:1/-1"></label>${chips('mono', [[0, 'Hits can overlap'], [1, 'One note at a time']], l.mono ? 1 : 0)}<p>One at a time is best for a bass line or a melody. Set each note with the pitch buttons above.</p><div class="r"><button data-a="trim" class="x">Trim it again</button><button data-a="drop" class="x">Delete voice</button></div></div>` : ''}`;
}
function openVoice(id) { ui.lane = id; ui.vb = ui.bar; drawVoice(); $('d-voice').showModal(); $('d-voice').scrollTop = 0; }
async function audition(id, lv = 2, p = 0) { ready(); if (await unlock()) hit(G, id, ctx.currentTime, lv, p); }
$('voice').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const id = ui.lane, t = S.tracks[id], at = clamp(ui.vb, 0, nbars() - 1), P = S.pats[patAt(at)], N = steps(), H = P.hits[id] || (P.hits[id] = {}), a = b.dataset.a, box = b.parentNode.dataset.box;
  if (box === 'var') { t.v = +b.dataset.v; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); drawGrid(); audition(id); return; } if (box === 'scope') { ui.scope = b.dataset.v; drawVoice(); return; } if (box === 'mono') { const x = { ...S.own[id] }; if (+b.dataset.v) x.m = 1; else delete x.m; S.own = { ...S.own, [id]: x }; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); return; }
  if (a === 'close') { if (!Object.keys(H).length) delete P.hits[id]; $('d-voice').close(); return; }
  if (a === 'trim' || a === 'drop') { if (!Object.keys(H).length) delete P.hits[id]; $('d-voice').close(); if (a === 'trim') openOwn(id); else dropOwn(id); return; }
  if (a === 'mute' || a === 'solo') { t[a] = t[a] ? 0 : 1; ready().apply(); }
  if (a === 'p+' || a === 'p-') { ui.pitch[id] = clamp((ui.pitch[id] || 0) + (a === 'p+' ? 1 : -1), -24, 24); audition(id, 2, ui.pitch[id]); }
  if (a === 'reset') { const d = newTracks([lane(id)])[id]; Object.assign(t, d, { v: t.v }); ready().apply(); audition(id); }
  for (const pb of ui.scope === 'sec' ? Array.from({ length: P.bars }, (_, i) => i) : [pageAt(at)]) {
    const o = pb * BAR, f = b.dataset.f; if (a === 'left' || a === 'right') { const n = {}, all = N * 3; for (let s = 0; s < N; s++) { const h = H[o + s]; if (!h) continue; const q = (s * 3 + (h[2] | 0) + (a === 'left' ? all - Z3() : Z3())) % all; n[o + Math.floor(q / 3)] = mk(h[0], h[1], q % 3); } for (let s = 0; s < BAR; s++) delete H[o + s]; Object.assign(H, n); }
    if (a === 'clear' || f) for (let s = 0; s < BAR; s++) delete H[o + s];
    if (f && f[0] === 't') for (let q = 0; q < N * 3; q += +f.slice(1) * 2) { const s = Math.floor(q / 3); H[o + s] = mk(q % 3 === 0 && beats().includes(s) ? 3 : 2, ui.pitch[id] || 0, q % 3); }
    else if (f) { const st = f === 'off' ? beat() : +f, s0 = f === 'off' ? (beat() === 24 ? 16 : 8) : 0; for (let s = s0; s < N; s += st) H[o + s] = [beats().includes(s) && +f < 16 ? 3 : 2, ui.pitch[id] || 0]; }
  }
  if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); drawGrid(); drawMix();
});

$('voice').addEventListener('change', e => { if (e.target.id !== 'oname' || !S.own[ui.lane]) return; const n = e.target.value.trim(); if (n) { S.own = { ...S.own, [ui.lane]: { ...S.own[ui.lane], n: n.slice(0, 20) } }; commit(); } drawAll(); });

// ---------- voices made from recordings ----------
// The sound itself is 16-bit mono, kept on this device under its own key, so a beat only stores the key. Saved and shared beats send a copy along in pieces.
let tries = {}; const looking = {}, PIECE = 150000;
const keep = (k, c) => { own.set(k, c); return store.put('audio', { id: 'v:' + k, rate: c.rate, pcm: c.pcm.buffer.slice(c.pcm.byteOffset, c.pcm.byteOffset + c.pcm.byteLength) }); };
const bank = () => C.lib === 'beats' ? 'clips' : C.lib ? C.lib + '/bank/clips' : null;
async function bankPut(path, k) {
  const c = own.get(k); if (!c) return; const u = new Uint8Array(c.pcm.buffer, c.pcm.byteOffset, c.pcm.byteLength); let b = ''; for (let i = 0; i < u.length; i += 8190) b += btoa(String.fromCharCode(...u.subarray(i, i + 8190))); const n = Math.ceil(b.length / PIECE);
  if ((await late(cloud.doc(`${path}/${k}_${n - 1}`).get(), 12000)).exists) return; for (let i = 0; i < n; i++) await late(cloud.doc(`${path}/${k}_${i}`).set({ n, rate: c.rate, d: b.slice(i * PIECE, (i + 1) * PIECE) }), 20000);
}
async function bankGet(path, k) {
  const a = await late(cloud.doc(`${path}/${k}_0`).get(), 12000); if (!a.exists) return null; const { n, rate, d } = a.data(), p = [d]; if (!(n > 0 && n < 14 && rate >= 8000 && rate <= 96000)) return null;
  for (let i = 1; i < n; i++) { const q = await late(cloud.doc(`${path}/${k}_${i}`).get(), 12000); if (!q.exists) return null; p.push(q.data().d); } const u = Uint8Array.from(atob(p.join('')), c => c.charCodeAt(0)); return { rate, pcm: new Int16Array(u.buffer, 0, u.length >> 1) };
}
async function sendClips() { if (!C.id || !cloud || !C.can || C.sending) return; C.sending = true; const id = C.id; try { for (const x of Object.values(S.own)) if (C.id === id && own.has(x.k) && !C.clips[x.k]) { await bankPut(`songs/${id}/clips`, x.k); if (C.id === id) C.clips[x.k] = 1; } } catch (e) { setTimeout(sendClips, 8000); } C.sending = false; if (C.id && C.id !== id) sendClips(); }
async function bankAll() { const p = bank(); if (!p || !cloud) return; for (const x of Object.values(S.own)) try { await bankPut(p, x.k); } catch (e) {} }
async function fetchOwn() {                                   // find the sound for each voice: this device first, then the shared song, then your own saves
  for (const { k } of Object.values(S.own)) {
    if (own.has(k) || looking[k]) continue; looking[k] = true; const r = await store.get('audio', 'v:' + k); let c = r && r.pcm ? { rate: r.rate, pcm: new Int16Array(r.pcm) } : null;
    if (c) own.set(k, c); else if (cloud) for (const p of [C.id && C.can ? `songs/${C.id}/clips` : null, bank()]) if (p && !c) try { c = await bankGet(p, k); if (c) keep(k, c); } catch (e) {}
    looking[k] = false; if (c) { drawGrid(); sendClips(); } else if (cloud && (tries[k] = (tries[k] || 0) + 1) < 7) setTimeout(fetchOwn, 2000 * 2 ** tries[k]);
  }
}
function dropOwn(id) { const n = S.own[id].n, o = { ...S.own }; delete o[id]; S.own = o; delete S.tracks[id]; for (const p of [...S.pats, ...S.park]) delete p.hits[id]; ready().apply(); commit(); drawAll(); toast('“' + n + '” is gone from this beat. Undo brings it back.', 3600); }

const V = { x: null };                                        // the recording being cut: x samples, sr, hits, sel (which hit), a and b (the cut), w0 and w1 (what the picture shows)
function openOwn(id) {
  if (!id && Object.keys(S.own).length >= MAXO) { toast('A beat can hold ' + MAXO + ' of your own voices. Delete one first.', 3600); return; } if (E.on) stop();
  const c = id && own.get(S.own[id].k); Object.assign(V, { id: c ? id : null, x: null, busy: '', list: [], file: '' }); if (c) { V.x = Float32Array.from(c.pcm, v => v / 32768); V.sr = c.rate; V.hits = [[0, V.x.length / V.sr]]; V.name = S.own[id].n; pick(0); }
  drawOwn(); if (!$('d-own').open) $('d-own').showModal(); $('d-own').scrollTop = 0; store.get('kv', 'voices').then(r => { V.list = (r && r.list || []).filter(v => !Object.values(S.own).some(x => x.k === v.k)); if (!V.x) drawOwn(); });
}
const span = () => V.x.length / V.sr;
function pick(i) { V.sel = i; [V.a, V.b] = V.hits[i]; V.b = Math.min(V.b, V.a + CLIP.LONG); near(); }
function near() { const d = V.b - V.a, m = Math.max(.06, d * .25); V.w0 = Math.max(0, V.a - m); V.w1 = Math.min(span(), V.b + m); V.all = V.w0 === 0 && V.w1 === span(); }
const secs = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
function drawOwn() {
  if (V.id && !S.own[V.id]) V.id = null;
  const has = !!V.x, n = has ? V.hits.length : 0, film = matchMedia('(pointer: coarse)').matches, edge = (id, label) => `<div class="sl"><span>${label}</span><output id="o${id}">${V[id].toFixed(3)} s</output><input type="range" id="v${id}" min="${V.w0}" max="${V.w1}" step="0.001" value="${V[id]}" style="${fill(V[id], V.w0, V.w1)}" aria-label="${label} of the sound"></div>`;
  $('ownb').innerHTML = `<div class="r"><h2 class="x">${V.id ? 'Trim “' + esc(S.own[V.id].n) + '”' : 'Make a new voice'}</h2><button data-a="close">Done</button></div>` + (R.on ? `
  <p>Make the sound a few times with a gap between each. You pick the best one next.</p>
  <div class="card"><div class="r"><h3 class="x">Recording</h3><span class="num" id="rt">0.0 s</span></div><canvas id="rw" role="img" aria-label="How loud the sound is"></canvas><button class="go" data-a="recstop">Stop</button></div>` : R.wait ? '<div class="card" role="status"><p>Starting the microphone. If your phone asks, tap Allow.</p></div>' : V.busy ? `<div class="card" role="status"><p>${V.busy}</p></div>` : !has ? `
  <p>Turn any sound into a drum: a door, a coffee can, your own mouth.${canMic ? '' : ' Record it in Voice Memos, save the memo to Files, then choose it here.'} Several sounds in one recording is fine, you pick the one you want.</p>
  ${canMic ? '<button class="go" data-a="mic">Record a sound</button><button data-a="file">Choose a recording</button>' : '<button class="go" data-a="file">Choose a recording</button>' + (film ? '<button data-a="film">Record with the camera<small>It uses only the sound, and the video isn’t uploaded.</small></button>' : '')}
  ${V.list.length ? `<h3>Voices you’ve made before</h3><ul class="lib">${V.list.map((v, i) => `<li><div><strong>${esc(v.n)}</strong><small>${secs(+v.d || 0)}</small></div><button data-hear="${i}">Play</button><button data-use="${i}">Add</button></li>`).join('')}</ul>` : ''}` : `
  ${n > 1 ? `<p>${n} sounds found in ${esc(V.file)}. Tap one to hear it.</p>${chips('pick', V.hits.map((h, i) => [i, 'Sound ' + (i + 1)]), V.sel)}` : V.id ? '' : `<p>${V.file === 'your recording' ? 'Your recording' : esc(V.file)}</p>`}
  <canvas id="vw" role="img" aria-label="Picture of the sound, with the part you’re keeping lit up"></canvas>
  ${edge('a', 'Start')}${edge('b', 'End')}
  <div class="r"><button data-a="hear" class="x go">Play it</button><button data-a="zoom" class="x">${V.all ? 'Zoom in on it' : 'See all of it'}</button></div><p class="num" id="vlen">${secs(V.b - V.a)} long</p>
  ${V.id ? '' : `<label class="sl"><span>Name</span><output></output><input type="text" id="vname" maxlength="20" value="${esc(V.name)}" style="grid-column:1/-1"></label>`}
  <button class="go" data-a="add">${V.id ? 'Use this trim' : 'Add this voice'}</button>${n > 1 ? '<button data-a="more">Add it and pick another</button>' : ''}${V.id ? '' : (canMic ? '<button data-a="mic">Record again</button>' : '') + '<button data-a="file">Choose a different recording</button>'}`);
  if (has && !V.busy) drawWave();
}
function drawWave() {
  const cv = $('vw'); if (!cv) return; const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'), d = V.w1 - V.w0, X = t => (t - V.w0) / d * w; cv.width = w * dpr; cv.height = h * dpr; g.scale(dpr, dpr);
  g.fillStyle = '#130b06'; g.fillRect(0, 0, w, h); g.fillStyle = '#4a3220'; g.fillRect(X(V.a), 0, Math.max(2, X(V.b) - X(V.a)), h);
  if (!V.pk) { V.pk = 1e-4; for (const v of V.x) if (Math.abs(v) > V.pk) V.pk = Math.abs(v); }
  for (let x = 0; x < w; x += 2) { const t = V.w0 + x / w * d, i0 = Math.max(0, Math.floor(t * V.sr)), i1 = Math.min(V.x.length, Math.max(i0 + 1, Math.floor((t + 2 / w * d) * V.sr))), st = Math.max(1, (i1 - i0) >> 7); let m = 0; for (let i = i0; i < i1; i += st) { const v = Math.abs(V.x[i]); if (v > m) m = v; } m = Math.max(.6, m / V.pk * (h / 2 - 8)); g.fillStyle = t >= V.a && t <= V.b ? '#e0ab48' : '#86674a'; g.fillRect(x, h / 2 - m, 1.5, m * 2); }
  g.fillStyle = '#f0e2c4'; for (const [t, s] of [[V.a, 1], [V.b, -1]]) { const x = clamp(X(t), 1, w - 1); g.fillRect(x - 1, 0, 2.5, h); g.beginPath(); g.moveTo(x, h); g.lineTo(x + 13 * s, h); g.lineTo(x, h - 16); g.fill(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 13 * s, 0); g.lineTo(x, 16); g.fill(); }
}
function edgeTo(id, t) { if (id === 'a') { V.a = clamp(t, V.w0, V.b - .01); V.b = Math.min(V.b, V.a + CLIP.LONG); } else { V.b = clamp(t, V.a + .01, V.w1); V.a = Math.max(V.a, V.b - CLIP.LONG); } for (const k of ['a', 'b']) { const i = $('v' + k); i.value = V[k]; i.style.setProperty('--f', ((V[k] - V.w0) / (V.w1 - V.w0) * 100).toFixed(1) + '%'); $('o' + k).textContent = V[k].toFixed(3) + ' s'; } $('vlen').textContent = secs(V.b - V.a) + ' long'; drawWave(); }
let heardClip = null; async function hear(pcm, rate) { ready(); if (!await unlock()) return; if (heardClip) try { heardClip.stop(); } catch (e) {} const b = ctx.createBuffer(1, pcm.length, rate), d = b.getChannelData(0); for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768; const s = heardClip = ctx.createBufferSource(); s.buffer = b; s.connect(G.clk); s.start(); }
const cutNow = () => CLIP.cut(V.x, V.sr, V.a, V.b), hearCut = () => hear(cutNow(), V.sr);
async function takeClip(f) {
  if (!f) return; V.busy = 'Listening to ' + esc(f.name) + '…'; V.x = null; drawOwn(); await new Promise(r => setTimeout(r, 40)); let buf = null;
  try { const b = await f.arrayBuffer(); try { buf = await ctx.decodeAudioData(b.slice(0)); } catch (e) { const a = CLIP.aac(b); if (a) buf = await ctx.decodeAudioData(a); } } catch (e) {} V.busy = '';
  if (!buf || !buf.length) { drawOwn(); toast('No sound could be read from that file. A Voice Memo, MP3, M4A or WAV works.', 4200); return; }
  if (buf.duration > 120) toast('That’s a long one. This shows the first two minutes.', 3600); landed(CLIP.mono(buf, 120), buf.sampleRate, f.name.slice(0, 60), f.name);
}
function landed(x, sr, label, file) {
  V.x = x; V.sr = sr; V.pk = 0; V.hits = CLIP.hits(V.x, V.sr); if (!V.hits.length) { V.x = null; drawOwn(); toast('That recording is silent.'); return; }
  V.file = label; V.name = nameFor(file); pick(0); drawOwn(); $('d-own').scrollTop = 0; hearCut();
}
// ---------- recording with the phone's microphone ----------
// Raw samples straight from the microphone, with the phone's voice-call clean-up turned off, since that eats drum hits.
const R = { on: false, wait: false, max: 30 }, canMic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && ctx.audioWorklet);
const route = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) {} };   // an iPhone has to be told before the microphone opens, and told again after, or everything plays back quiet
const TAPE = "registerProcessor('tape', class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(2048); this.n = 0; } process(i) { const x = i[0] && i[0][0]; if (x) for (let k = 0; k < x.length; k++) { this.b[this.n++] = x[k]; if (this.n === 2048) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; } })";
async function recStart() {
  if (R.on || R.wait) return; if (E.on) stop(); if (heardClip) try { heardClip.stop(); } catch (e) {} const me = R.me = {}; R.wait = true; V.x = null; drawOwn(); route('play-and-record'); ctx.resume().catch(() => {}); let st = null;
  try {
    st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); if (R.me !== me) throw 0;
    if (!R.mod) { const u = URL.createObjectURL(new Blob([TAPE], { type: 'text/javascript' })); await ctx.audioWorklet.addModule(u); URL.revokeObjectURL(u); R.mod = true; }
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); if (R.me !== me) throw 0;
  } catch (e) {
    if (st) st.getTracks().forEach(t => t.stop()); if (R.me !== me) return; R.wait = false; R.me = null; route('playback'); drawOwn(); const n = e && e.name;
    toast(n === 'NotAllowedError' || n === 'SecurityError' ? 'The microphone is turned off for this app. Close the app, open it again and tap Allow.' : n === 'NotFoundError' ? 'No microphone was found.' : 'The microphone didn’t start. Close other apps that use it and try again.', 5200); return;
  }
  Object.assign(R, { on: true, wait: false, st, got: [], n: 0, pk: [], src: ctx.createMediaStreamSource(st), node: new AudioWorkletNode(ctx, 'tape', { numberOfInputs: 1, numberOfOutputs: 1 }), end: ctx.createGain() }); R.end.gain.value = 0; R.src.connect(R.node); R.node.connect(R.end); R.end.connect(ctx.destination);
  R.node.port.onmessage = e => { if (!R.on || R.me !== me) return; const x = e.data; R.got.push(x); R.n += x.length; let p = 0; for (let i = 0; i < x.length; i += 4) { const v = Math.abs(x[i]); if (v > p) p = v; } R.pk.push(p); recDraw(); if (R.n / ctx.sampleRate >= R.max) recStop(); };
  st.getTracks()[0].onended = () => { if (R.me === me) recStop(); }; R.late = setTimeout(() => { if (R.on && R.me === me && !R.n) { recStop(true); toast('The microphone is on but nothing came through. Close the app, open it again and try once more.', 5200); } }, 3500); drawOwn();
}
function recStop(drop) {
  const was = R.on; R.me = null; R.on = R.wait = false; clearTimeout(R.late); if (!was) { route('playback'); return; } R.node.port.onmessage = null; for (const n of [R.src, R.node, R.end]) try { n.disconnect(); } catch (e) {} R.st.getTracks().forEach(t => { t.onended = null; t.stop(); }); route('playback');
  const sr = ctx.sampleRate, cut = R.n > sr ? Math.round(sr * .15) : 0, x = new Float32Array(Math.max(0, R.n - cut)); let at = 0; for (const c of R.got) { if (at >= x.length) break; x.set(at + c.length > x.length ? c.subarray(0, x.length - at) : c, at); at += c.length; } R.got = [];   // leave off the last moment, which is your finger landing on Stop
  if (drop) { if ($('d-own').open) drawOwn(); return; } if (!x.length) { drawOwn(); toast('That was too short. Try again and leave it running a little longer.', 3600); return; } landed(x, sr, 'your recording', '');
}
function recDraw() {
  const cv = $('rw'), t = $('rt'); if (!cv) return; t.textContent = (R.n / ctx.sampleRate).toFixed(1) + ' s'; const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = '#e0ab48';
  const n = Math.floor(w / 4), p = R.pk.slice(-n); p.forEach((v, i) => { const m = Math.max(1, Math.min(1, Math.sqrt(v)) * (h / 2 - 4)); g.fillRect(i * 4, h / 2 - m, 3, m * 2); });
}
$('d-own').addEventListener('close', () => { if (R.on || R.wait) recStop(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden && R.on) recStop(); });

function nameFor(file) { const b = String(file || '').replace(/\.[^.]*$/, '').replace(/[_]+/g, ' ').trim(); if (b && b.length <= 20 && !/^(new recording|img|mov|trim|recording|video|audio|untitled|[\d\s-]+$)/i.test(b)) return b; let n = 1; const used = new Set(Object.values(S.own).map(x => x.n)); while (used.has('My voice ' + n)) n++; return 'My voice ' + n; }
async function addOwn(n, pcm, rate, k, id) {
  k = k || hash(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength)) + '-' + rate.toString(36); await keep(k, { rate, pcm }); const d = pcm.length / rate, r = await store.get('kv', 'voices'), list = (r && r.list || []).filter(v => v.k !== k); list.unshift({ n, k, d }); store.put('kv', { id: 'voices', list: list.slice(0, 60) });
  if (id) S.own = { ...S.own, [id]: { ...S.own[id], k, d } }; else { id = 'own-' + uid(); S.own = { ...S.own, [id]: { n, k, d, at: Date.now() } }; Object.assign(S.tracks, newTracks([lane(id)])); } ready().apply(); commit(); drawAll(); return id;
}
function shown1(id, n) { $('d-own').close(); tab('beat'); $('gs').scrollTop = Math.max(0, GL.findIndex(l => l.id === id)) * RH; fillBars(); audition(id); toast('“' + n + '” is in the list. Tap its squares to play it, or its name to shape it.', 4600); }
$('ownb').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a, box = b.parentNode.dataset.box; if (a === 'close') { $('d-own').close(); return; } if (a === 'file') { $('fv').click(); return; } if (a === 'film') { $('fc').click(); return; } if (a === 'mic') { recStart(); return; } if (a === 'recstop') { recStop(); return; }
  if (box === 'pick') { pick(+b.dataset.v); drawOwn(); hearCut(); return; } if (a === 'hear') { hearCut(); return; } if (a === 'zoom') { if (V.all) near(); else { V.w0 = 0; V.w1 = span(); V.all = true; } drawOwn(); return; }
  const v = V.list[b.dataset.hear !== undefined ? b.dataset.hear : b.dataset.use]; if (v) { const r = await store.get('audio', 'v:' + v.k); if (!r || !r.pcm) { toast('That sound isn’t on this device any more.'); return; } const pcm = new Int16Array(r.pcm); if (b.dataset.hear !== undefined) hear(pcm, r.rate); else { const id = await addOwn(v.n, pcm, r.rate, v.k); shown1(id, v.n); } return; }
  if ((a === 'add' || a === 'more') && !V.saving) {
    V.saving = true; const n = (V.id ? S.own[V.id].n : $('vname').value.trim() || nameFor('')).slice(0, 20), id = await addOwn(n, cutNow(), V.sr, null, V.id); V.saving = false; if (a === 'add') { shown1(id, n); return; }
    if (Object.keys(S.own).length >= MAXO) { shown1(id, n); return; } V.name = nameFor(''); pick(Math.min(V.sel + 1, V.hits.length - 1)); drawOwn(); toast('“' + n + '” added. Here’s the next one.'); hearCut();
  }
});
$('ownb').addEventListener('input', e => { const i = e.target; if (i.id === 'va' || i.id === 'vb') { e.stopPropagation(); edgeTo(i.id[1], +i.value); } if (i.id === 'vname') V.name = i.value; });
$('ownb').addEventListener('change', e => { const i = e.target; if (i.id === 'va' || i.id === 'vb') { e.stopPropagation(); hearCut(); } });
$('ownb').addEventListener('pointerdown', e => { if (e.target.id !== 'vw') return; const cv = e.target, at = x => V.w0 + clamp((x - cv.getBoundingClientRect().left) / cv.clientWidth, 0, 1) * (V.w1 - V.w0), t = at(e.clientX), k = Math.abs(t - V.a) < Math.abs(t - V.b) ? 'a' : 'b'; try { cv.setPointerCapture(e.pointerId); } catch (x) {} edgeTo(k, t); cv.onpointermove = m => edgeTo(k, at(m.clientX)); cv.onpointerup = cv.onpointercancel = () => { cv.onpointermove = cv.onpointerup = cv.onpointercancel = null; hearCut(); }; });
for (const id of ['fv', 'fc']) $(id).addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; takeClip(f); });

// ---------- sections ----------
const clone = o => JSON.parse(JSON.stringify(o)), copyOf = p => ({ ...clone(p), id: uid() });
const newColour = () => { const u = PC.map(() => 0), seen = new Set; for (const p of S.pats) if (!seen.has(p.g)) { seen.add(p.g); u[p.k % PC.length]++; } return u.indexOf(Math.min(...u)); };
function changed(bar) { if (S.loop && !loopBars()) S.loop = null; ui.bar = clamp(ui.bar, 0, nbars() - 1); commit(); drawAll(); if (bar !== undefined) { if (ui.tab === 'beat') { ui.hold = E.on || ui.hold; goBar(bar); drawFollow(); } else ui.bar = clamp(bar, 0, nbars() - 1); } }
function full() { if (S.pats.length < MAXP) return false; toast('That’s the most sections one song can hold.'); return true; }
function addEnd(p, msg) { if (full()) return; S.pats.push(p); const i = S.pats.length - 1; changed(lay().st[i]); toast(msg || `Section ${lab(i)} is on the end`); }
function setLen(p, n) { n = clamp(n, 1, MAXL); if (n === p.bars) return; p.hits = n > p.bars ? tile(p.hits, p.bars, n) : tile(p.hits, n, n); p.bars = n; }
const lenRow = (n, box) => `<div class="r"><h3 class="x">Length</h3><button data-l="-" aria-label="One bar shorter" ${n < 2 ? 'disabled' : ''}>−</button><span class="num" style="min-width:62px;text-align:center">${plural(n)}</span><button data-l="+" aria-label="One bar longer" ${n >= MAXL ? 'disabled' : ''}>+</button></div>${chips(box, [1, 2, 4, 6, 8, 12].map(x => [x, x]), n)}`;
function openSec(i) { ui.sec = S.pats[i].id; drawPat(); $('d-pat').showModal(); $('d-pat').scrollTop = 0; }
function drawPat() {
  const i = Math.max(0, S.pats.findIndex(p => p.id === ui.sec)), p = S.pats[i], n = S.pats.length, twins = S.pats.map((q, j) => j).filter(j => j !== i && S.pats[j].g === p.g), sigs = [...new Set(GROOVES.map(g => g[0]))].sort((a, b) => (b === S.sig) - (a === S.sig)), T = twins.map(lab), names = T.length > 1 ? T.slice(0, -1).join(', ') + ' and ' + T[T.length - 1] : T[0];
  $('pat').innerHTML = `<div class="r"><h2 class="x">Section ${lab(i)}</h2><button data-a="close">Done</button></div><label class="sl"><span>Name this section</span><output></output><input type="text" id="pname" maxlength="40" value="${esc(p.name)}" placeholder="Verse, chorus, fill" style="grid-column:1/-1"></label>
  <button data-a="keep" class="go">Save to my sections</button><p>Keeps it, by name, to add to any song. You’ll find it under the + beside the section letters.</p>
  ${lenRow(p.bars, 'len')}<p>Making it longer repeats what’s there. Everything after it moves along.</p>
  <div class="chips"><button data-a="rep">Repeat it</button><button data-a="copy">Copy next to it</button><button data-a="end">Copy to the end</button><button data-a="l" ${i ? '' : 'disabled'}>Move earlier</button><button data-a="r" ${i < n - 1 ? '' : 'disabled'}>Move later</button><button data-a="clear">Clear</button><button data-a="del">${n > 1 ? 'Delete' : 'Empty it'}</button></div>
  ${T.length ? `<div class="card"><h3>Copies</h3><p>${names} started as ${T.length > 1 ? 'copies' : 'a copy'} of the same section. Each can be changed on its own.</p><button data-a="match">Make ${names} match this one</button></div>` : ''}
  ${p.bars > 1 ? `<div class="card"><h3>Repeat the start of it</h3><p>Copies the first bars through the rest of the section.</p><div class="chips">${[1, 2, 4, 6].filter(x => x < p.bars).map(x => `<button data-t="${x}">First ${x === 1 ? 'bar' : x + ' bars'}</button>`).join('')}</div></div>` : ''}
  <p>A groove replaces what’s in this section. Undo brings it back.</p>${sigs.map(sg => `<h3>${sg}${sg === S.sig ? '' : ' <span style="color:var(--mut)">switches the whole song</span>'}</h3><div class="chips">${GROOVES.map((g, j) => g[0] === sg ? `<button data-g="${j}">${g[1]}</button>` : '').join('')}</div>`).join('')}`;
}
$('pat').addEventListener('change', e => { const p = S.pats.find(q => q.id === ui.sec); if (e.target.id === 'pname' && p) { p.name = e.target.value.trim(); commit(); drawAll(); } });
$('pat').addEventListener('click', async e => {
  const b = e.target.closest('button'), i = S.pats.findIndex(p => p.id === ui.sec), p = S.pats[i]; if (!b || !p) return; const a = b.dataset.a, d = b.dataset, st = () => lay().st[S.pats.findIndex(q => q.id === ui.sec)]; if (a === 'close') { $('d-pat').close(); return; } if (a === 'rep') { $('d-pat').close(); openRep(i); return; }
  if (a === 'keep') {
    const nm = $('pname').value.trim().slice(0, 40); if (!nm) { toast('Give it a name first, so you can find it again.'); $('pname').focus(); return; } if (!count(p)) { toast('There’s nothing in this section yet.'); return; } if (p.name !== nm) { p.name = nm; commit(); drawAll(); }
    const l = await listSecs(), same = l.find(x => x.name.toLowerCase() === nm.toLowerCase()); if (same && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = `Replace the “${nm}” you saved ${when1(same.at)}?`; return; } b.disabled = true; await keepSec(p, same && same.id); if (b.isConnected) { b.disabled = false; delete b.dataset.sure; b.textContent = 'Saved'; } toast(`“${nm}” is in your sections`); return;
  }
  if (d.l) setLen(p, p.bars + (d.l === '+' ? 1 : -1)); if (b.parentNode.dataset.box === 'len') setLen(p, +d.v);
  if (a === 'copy' || a === 'end') { if (full()) return; const q = copyOf(p), at = a === 'copy' ? i + 1 : S.pats.length; S.pats.splice(at, 0, q); ui.sec = q.id; toast(`Copied. The new one is ${lab(at)}.`); }
  if (a === 'l' || a === 'r') { const j = i + (a === 'l' ? -1 : 1); S.pats[i] = S.pats[j]; S.pats[j] = p; }
  if (a === 'clear') p.hits = {}; if (a === 'match') { for (const q of S.pats) if (q !== p && q.g === p.g) { q.hits = clone(p.hits); q.bars = p.bars; } toast('Done. They all match now.'); }
  if (a === 'del') { if (S.pats.length > 1) { S.pats.splice(i, 1); $('d-pat').close(); toast(`Section ${lab(i)} deleted. Undo brings it back.`); changed(lay().st[Math.min(i, S.pats.length - 1)]); return; } p.hits = {}; }
  if (d.t) p.hits = tile(p.hits, +d.t, p.bars);
  if (d.g) { const g = GROOVES[+d.g], x = groove(g); if (g[0] !== S.sig) setSig(g[0]); p.hits = tile(x.hits, x.bars, p.bars); if (!p.name) p.name = x.name; for (const id in g[4] || {}) S.tracks[id].v = g[4][id]; if (g[5]) S.swing = g[5]; toast(g[1]); }
  changed(st()); drawPat();
});
// A saved section carries its hits, any voices you made that it uses, and how its voices were set. They live on this device and in your own private space.
const secBank = () => C.lib === 'beats' ? 'sections' : C.lib ? C.lib + '/bank/sections' : null;
const when1 = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
async function listSecs() {
  const r = await store.get('kv', 'sections'), m = new Map((r && r.list || []).map(x => [x.id, x])), p = secBank();
  if (cloud && p) try { const q = await late(cloud.collection(p).get(), 8000); for (const d of q.docs) { const x = d.data(), y = m.get(d.id); if (x && typeof x.j === 'string' && (!y || x.at > y.at)) m.set(d.id, { id: d.id, name: String(x.name), at: +x.at || 0, j: x.j }); } } catch (e) {}
  return ui.secs = [...m.values()].sort((a, b) => b.at - a.at);
}
async function keepSec(p, over) {
  const used = Object.keys(p.hits), mine = Object.fromEntries(Object.entries(S.own).filter(([id]) => used.includes(id))), list = (await store.get('kv', 'sections') || { list: [] }).list, rec = { id: over || uid(), name: p.name, at: Date.now(), j: JSON.stringify({ v: 3, sig: S.sig, name: p.name, bars: p.bars, k: p.k, hits: p.hits, own: mine, tracks: Object.fromEntries(used.map(id => [id, S.tracks[id]])) }) };
  await store.put('kv', { id: 'sections', list: [rec, ...list.filter(x => x.id !== rec.id)].slice(0, 200) }); const b = secBank(); if (cloud && b) try { await late(cloud.doc(b + '/' + rec.id).set(rec), 8000); for (const x of Object.values(mine)) await bankPut(bank(), x.k); } catch (e) {}
}
async function dropSec(id) { const r = await store.get('kv', 'sections'), b = secBank(); await store.put('kv', { id: 'sections', list: (r && r.list || []).filter(x => x.id !== id) }); if (cloud && b) try { await late(cloud.doc(b + '/' + id).delete(), 8000); } catch (e) {} }
function useSec(rec) {
  if (full()) return; let o; try { o = JSON.parse(rec.j); } catch (e) { return; } const t = sane({ v: 3, sig: o.sig, pats: [{ ...o, id: 'in', g: 'in' }], own: o.own, tracks: o.tracks }), p = t.pats[0], blank = !S.pats.some(count), busy = new Set(S.pats.flatMap(q => Object.keys(q.hits))), to = {}; let lost = 0;
  for (const id in t.own) { const x = t.own[id], have = Object.keys(S.own).find(k => S.own[k].k === x.k); if (have) to[id] = have; else if (Object.keys(S.own).length < MAXO) { const nid = S.own[id] ? 'own-' + uid() : id; S.own = { ...S.own, [nid]: { ...x, at: Date.now() } }; S.tracks[nid] = t.tracks[id]; to[id] = nid; } else { to[id] = null; lost++; } }
  const hits = {}; for (const id in p.hits) { const k = id in to ? to[id] : id; if (k) hits[k] = p.hits[id]; if (k && !(id in to) && !busy.has(id)) S.tracks[id] = { ...t.tracks[id], mute: 0, solo: 0 }; }   // a voice this song isn't using yet comes with its saved sound; one it is using keeps the song's
  const odd = t.sig !== S.sig; if (odd && blank) setSig(t.sig); const q = { id: uid(), g: uid(), k: p.k, name: p.name || rec.name, bars: p.bars, hits }; tab('beat'); ready().apply(); if (blank && S.pats.length === 1) { S.pats = [q]; changed(0); toast(`“${q.name}” is in`); } else addEnd(q, `“${q.name}” is on the end, as ${lab(S.pats.length)}`);
  if (odd && !blank) toast(`“${q.name}” was made in ${t.sig} and this song is in ${S.sig}, so it won’t sit the same.`, 5000); if (lost) toast('This beat is full of your own voices, so some hits were left out.', 4200);
}
function drawNew() {
  const seenG = new Set, kinds = S.pats.map((p, i) => [p, i]).filter(([p]) => count(p) && !seenG.has(p.g) && seenG.add(p.g));
  $('newb').innerHTML = `<div class="r"><h2 class="x">New section</h2><button data-a="close">Cancel</button></div>${lenRow(ui.nl, 'nl')}<button class="go" data-a="add">Add it to the end</button>${kinds.length ? `<h3>Or copy one to the end</h3><div class="chips">${kinds.map(([p, i]) => `<button data-c="${p.id}">${lab(i)}${p.name ? ' ' + esc(p.name) : ''} · ${p.bars}</button>`).join('')}</div>` : ''}${ui.secs && ui.secs.length ? `<h3>Your saved sections</h3><ul class="lib">${ui.secs.map(x => { let o = {}; try { o = JSON.parse(x.j); } catch (e) {} return `<li><div><strong>${esc(x.name)}</strong><small>${esc(String(o.sig || ''))} · ${plural(num(o.bars, 1, 1, 12) | 0)} · ${when1(x.at)}</small></div><button data-su="${esc(x.id)}">Add</button><button data-sx="${esc(x.id)}">Delete</button></li>`; }).join('')}</ul>` : `<h3>Your saved sections</h3><p>None yet. Tap a section’s letter, name it, then tap “Save to my sections”. It’ll be here for any song.</p>`}`;
}
function openNew() { ui.nl = S.pats[S.pats.length - 1].bars; drawNew(); $('d-new').showModal(); $('d-new').scrollTop = 0; listSecs().then(() => { if ($('d-new').open) drawNew(); }); }
$('newb').onclick = async e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (d.sx) { if (!d.sure) { d.sure = 1; b.textContent = 'Sure?'; return; } await dropSec(d.sx); await listSecs(); drawNew(); return; } if (d.su) { $('d-new').close(); useSec(ui.secs.find(x => x.id === d.su)); return; } if (d.l) { ui.nl = clamp(ui.nl + (d.l === '+' ? 1 : -1), 1, MAXL); drawNew(); return; } if (d.v) { ui.nl = +d.v; drawNew(); return; } $('d-new').close(); if (d.a === 'add') { tab('beat'); addEnd(newPat(ui.nl, newColour()), `Section ${lab(S.pats.length)}, ${plural(ui.nl)}, ready to fill`); } if (d.c) { tab('beat'); addEnd(copyOf(S.pats.find(p => p.id === d.c))); } };
function fillOut() { const p = S.pats[S.pats.length - 1]; let need = recBars() - nbars(); while (need > 0 && S.pats.length < MAXP) { const q = copyOf(p); setLen(q, Math.min(q.bars, need)); S.pats.push(q); need -= q.bars; } changed(); toast('Drums now run to the end of the recording'); }
function setSig(v) { const at = hasSong() ? 0 : ui.pos / barDur(); S.sig = v; if (S.song && S.song.map) { S.song.map = null; S.song.off = Math.max(0, S.song.off); } if (!hasSong()) ui.pos = at * barDur(); }

// ---------- repeating a run of bars ----------
// Real copies go in after the run, so every pass can still be changed on its own.
function sliceSec(p, a, b) { const hits = {}; for (const id in p.hits) { const t = {}; for (const k in p.hits[id]) { const m = Math.floor(k / BAR); if (m >= a && m < b) t[(m - a) * BAR + k % BAR] = [...p.hits[id][k]]; } if (Object.keys(t).length) hits[id] = t; } return { ...p, hits, bars: b - a }; }
function cutAt(L, bar) { let n = 0; for (let i = 0; i < L.length; i++) { const p = L[i]; if (bar <= n) return i; if (bar < n + p.bars) { const c = bar - n; L.splice(i, 1, { ...sliceSec(p, 0, c), g: uid() }, { ...sliceSec(p, c, p.bars), id: uid(), g: uid() }); return i + 1; } n += p.bars; } return L.length; }   // make a section start exactly here, splitting one if need be
const barKey = i => { const [si, pb] = lay().at[i], H = S.pats[si].hits, N = steps(), o = []; for (const l of LANES()) { const h = H[l.id]; if (h) for (let s = 0; s < N; s++) { const v = h[pb * BAR + s]; if (v) o.push(l.id, s, v[0], v[1], v[2] | 0); } } return o.join(); };
function runOf(a, b) { const n = b - a + 1, K = []; for (let i = a; i <= b; i++) K.push(barKey(i)); if (K.every(k => !k)) return 1; let t = 1; while (a + (t + 1) * n <= nbars() && K.every((k, j) => barKey(a + t * n + j) === k)) t++; return t; }   // how many times in a row these bars already play
function plan(a, b, times) {
  const n = b - a + 1, have = runOf(a, b), L = S.pats.map(p => ({ ...p })), fresh = new Set, end = a + have * n; let gone = null;
  if (times > have) { const part = []; let at = 0; for (const p of S.pats) { const lo = Math.max(a, at), hi = Math.min(b + 1, at + p.bars); if (lo < hi) { const q = sliceSec(p, lo - at, hi - at); part.push({ ...q, g: q.bars === p.bars ? p.g : uid() }); } at += p.bars; }
    const add = []; for (let t = have; t < times; t++) for (const q of part) { const c = { ...clone(q), id: uid() }; fresh.add(c.id); add.push(c); } L.splice(cutAt(L, end), 0, ...add); }
  if (times < have) { gone = [a + times * n, end - 1]; const j = cutAt(L, end), before = L.length, i = cutAt(L, gone[0]); L.splice(i, j + (L.length - before) - i); }
  return { L, fresh, have, end, gone, n, total: L.reduce((t, p) => t + p.bars, 0) };
}
const rng = (a, b) => a === b ? 'Bar ' + (a + 1) : `Bars ${a + 1} to ${b + 1}`, low = t => t[0].toLowerCase() + t.slice(1), xs = n => n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times';

// ---------- repeat sheet ----------
function pickBars(a, b) { ui.rp = { a, b, next: 'first', n: Math.max(2, runOf(a, b)) }; }
function openRep(i) { const k = i === undefined ? cur() : i, L = lay(); pickBars(L.st[k], L.st[k] + S.pats[k].bars - 1); ui.rp.sec = k; drawRep(); $('d-rep').showModal(); $('d-rep').scrollTop = 0; const t = $('repb').querySelector('.tile.in'); if (t) t.parentNode.scrollTop = t.offsetTop - 60; }
function drawRep() {
  const R = ui.rp, N = nbars(); if (R.b >= N) pickBars(0, Math.min(N, S.pats[0].bars) - 1); const { a, b, n, next } = ui.rp, P = plan(a, b, n), many = P.L.length > MAXP, B = lay(), old = $('tiles') ? $('tiles').scrollTop : 0, one = a === b;
  const row = (k, name, note) => { const v = S.rep[k]; return `<div class="card"><h3>${name}</h3><p>${note}</p><div class="r"><button data-k="${k}" data-n="1" aria-pressed="${v === 1}">Once</button><div class="r x" style="flex-wrap:nowrap;justify-content:center"><button data-k="${k}" data-n="-" aria-label="Fewer" ${v < 2 ? 'disabled' : ''}>−</button><span class="num" style="min-width:34px;text-align:center">${v ? v + '×' : '–'}</span><button data-k="${k}" data-n="+" aria-label="More">+</button></div><button data-k="${k}" data-n="0" aria-pressed="${!v}">Forever</button></div></div>`; };
  const strip = (L, nw) => `<div class="strip">${L.map((p, i) => `<i class="${nw && nw.has(p.id) ? 'nw' : ''}" style="flex:${p.bars};background:${col(p.k)}">${lab(i)}</i>`).join('')}</div>`;
  const ask = next === 'last' ? `Starting at bar ${a + 1}. Now tap the last bar.` : R.sec !== undefined ? `Section ${lab(R.sec)} is picked. To choose other bars, tap the first one.` : `${rng(a, b)} picked. Tap a bar to start over.`;
  const after = P.end < N, says = n === P.have && n === 1 ? `${rng(a, b)} play${one ? 's' : ''} once. Tap + to repeat ${one ? 'it' : 'them'}.` : n === P.have ? `${rng(a, b)} already play${one ? 's' : ''} ${xs(n)} in a row. Change the number to add or take away passes.` : P.gone ? `This takes out ${low(rng(...P.gone))}, so ${low(rng(a, b))} play${one ? 's' : ''} ${xs(n)}. The song goes from ${N} to ${plural(P.total)}.` : `${rng(a, b)} play${one ? 's' : ''} ${xs(n)} in a row, ${after ? `then what’s now bar ${P.end + 1} comes in as bar ${P.end + 1 + P.total - N}` : 'and that ends the song'}. The outlined ones are new. The song goes from ${N} to ${plural(P.total)}.`;
  $('repb').innerHTML = `<div class="r"><h2 class="x">Repeat</h2><button data-a="close">Done</button></div>
  <div class="card"><h3>Repeat some bars</h3><p aria-live="polite">${ask}</p><div class="tiles" id="tiles">${B.at.map(([si, pb], i) => `<button class="tile${i >= a && i <= b ? ' in' : ''}" data-b="${i}" style="--c:${col(S.pats[si].k)}" aria-label="Bar ${i + 1}, section ${lab(si)}${i >= a && i <= b ? ', picked' : ''}"><b>${pb ? '' : lab(si)}</b>${i + 1}</button>`).join('')}</div>
  ${next === 'last' ? '' : `<div class="r"><h3 class="x">Play ${one ? 'it' : 'them'}</h3><button data-t="-" aria-label="Fewer times" ${n < 2 ? 'disabled' : ''}>−</button><span class="num" style="min-width:74px;text-align:center;font-weight:600">${xs(n)}</span><button data-t="+" aria-label="More times" ${n > 31 || many ? 'disabled' : ''}>+</button></div>
  <div class="ba"><span>Now</span>${strip(S.pats)}<span>After</span>${strip(P.L, P.fresh)}</div><p>${says}${P.total !== N && hasSong() && after ? ' Your recording doesn’t repeat, so the drums after this will land at a different spot in it.' : ''}</p>
  <button class="go" data-a="do" ${n === P.have || many ? 'disabled' : ''}>${many ? 'Too many sections for one song' : n === P.have ? 'Nothing to change' : P.gone ? `Cut back to ${xs(n)}` : `Make ${low(rng(a, b))} play ${xs(n)}`}</button>`}</div>
  ${row('song', 'Repeat the whole song', 'When Play gets to the end. ' + times(S.rep.song).replace(/^p/, 'P') + '.')}${row('beat', 'The Loop button', 'For practising one section. It doesn’t change the song. ' + times(S.rep.beat).replace(/^p/, 'P') + '.')}`;
  $('tiles').scrollTop = old;
}
$('rep').onclick = () => openRep();
$('repb').onclick = e => {
  const x = e.target.closest('button'); if (!x) return; const d = x.dataset, R = ui.rp; if (d.a === 'close') { $('d-rep').close(); return; }
  if (d.b) { const i = +d.b; if (R.next === 'first') ui.rp = { a: i, b: i, n: 2, next: 'last' }; else pickBars(Math.min(R.a, i), Math.max(R.a, i)); drawRep(); return; }
  if (d.t) { R.n = clamp(R.n + (d.t === '+' ? 1 : -1), 1, 32); drawRep(); return; }
  if (d.a === 'do') { const { a, b, n } = R, P = plan(a, b, n), was = rng(a, b), one = a === b; S.pats = P.L; $('d-rep').close(); tab('beat'); const turn = P.gone ? a : P.end; changed(Math.max(0, turn - 1)); if (!E.on) { ui.pos = Math.max(0, barF(Math.max(0, turn - 1))); mark(); } toast(P.gone ? `${was} now play${one ? 's' : ''} ${xs(n)}. Undo puts the rest back.` : `${was} now play${one ? 's' : ''} ${xs(n)}. Press Play to hear it come around.`, 4200); return; }
  const k = d.k, v = d.n, n = S.rep[k]; if (!k) return; S.rep[k] = v === '+' ? Math.min(99, (n || 1) + 1) : v === '-' ? Math.max(1, n - 1) : +v; E.pass = 1; commit(); drawHead(); drawRep();
};

// ---------- whole song view: every voice across every bar ----------
const M = { z: 'fit', bar: -1, x0: 92, t: 0 };
function mapSize() { const v = $('mapv'), W = v.clientWidth - M.x0, n = Math.max(nbars(), recBars()); M.n = n; M.bw = M.z === 'fit' ? W / n : M.z === 'bar' ? Math.max(54, W / n) : Math.max(steps() * 8, W / n); M.L = LANES().filter(l => S.pats.some(p => p.hits[l.id])); M.top = hasSong() ? 86 : 46; M.rh = clamp((v.clientHeight - M.top - 4) / Math.max(1, M.L.length), 17, 38); $('mapsp').style.width = M.x0 + M.bw * n + 'px'; $('mapsp').style.height = M.top + M.L.length * M.rh + 'px'; }
function drawMap() {
  if (!$('d-map').open) return; mapSize(); const cv = $('mapc'), w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1); cv.width = w * dpr; cv.height = h * dpr; const g = cv.getContext('2d'), F = (s, b) => b + ' ' + s + 'px "Barlow Condensed","Avenir Next Condensed","Arial Narrow",sans-serif'; g.scale(dpr, dpr);
  const { bw, rh, top, L, x0, n } = M, sx = $('maps').scrollLeft, sy = $('maps').scrollTop, N = steps(), B = blocks(), any = LANES().some(l => S.tracks[l.id].solo), X = i => x0 + i * bw - sx, a = Math.max(0, Math.floor(sx / bw)), z = Math.min(n, Math.ceil((sx + w - x0) / bw) + 1);
  g.fillStyle = '#1b110b'; g.fillRect(0, 0, w, h); L.forEach((l, j) => { g.fillStyle = j % 2 ? '#271910' : '#2e1d12'; g.fillRect(x0, top + j * rh - sy, w, rh); });
  if (M.bar >= 0) { g.fillStyle = '#b99aff40'; g.fillRect(X(M.bar), 0, Math.max(2, bw), h); }
  const bt = beats(); for (let i = a; i < z; i++) { if (bw > 9 || i % 4 === 0) { g.fillStyle = '#6b4a2c'; g.fillRect(X(i), top, 1, h); } if (bw > 130) for (const s of bt) if (s) { g.fillStyle = '#46301d99'; g.fillRect(X(i) + s / N * bw, top, 1, h); } }
  for (let i = a; i < z; i++) { const p = patAt(i); if (p < 0) continue; const pb = pageAt(i), H = S.pats[p].hits; L.forEach((l, j) => { const q = H[l.id]; if (!q) return; const t = S.tracks[l.id]; g.globalAlpha = t.mute || (any && !t.solo) ? .25 : 1; g.fillStyle = col(S.pats[p].k); for (let s = 0; s < N; s++) { const e = q[pb * BAR + s]; if (!e) continue; const k = [0, .34, .62, .9, .62][e[0]], hh = Math.max(3, (rh - 3) * k), cw = clamp(bw / N * 2, 1.2, 7); g.fillRect(X(i) + (s + (e[2] | 0) / 3) / N * bw + .5, top + j * rh - sy + (rh - hh) / 2, cw, hh); } }); } g.globalAlpha = 1;
  g.fillStyle = '#1b110b'; g.fillRect(0, 0, w, top); g.textBaseline = 'middle';
  for (const b of B) { const x = Math.max(x0, X(b.a)), e = Math.min(w, X(b.a + b.len)); if (e <= x0 || x >= w) continue; g.fillStyle = col(S.pats[b.p].k); g.fillRect(x, 18, Math.max(1, e - x - 1), 24); const full = lab(b.p) + (S.pats[b.p].name ? ' ' + S.pats[b.p].name : ''), sh = lab(b.p); g.fillStyle = '#22130a'; g.font = F(16, 700); const tx = g.measureText(full).width + 8 < e - x ? full : g.measureText(sh).width + 3 < e - x ? sh : ''; g.fillText(tx, x + 4, 31); }
  g.font = F(13, 500); g.fillStyle = '#d3b98f'; const gap = [1, 2, 4, 8, 16, 32, 64, 128].find(k => k * bw > 30) || 256; for (let i = Math.floor(a / gap) * gap; i < z; i += gap) if (X(i) >= x0 - 2) g.fillText(i + 1, X(i) + 2, 9);
  if (hasSong()) { g.fillStyle = '#b99aff'; const pk = audio.pk; for (let x = x0; x < w; x += 2) { const at = (x - x0 + sx) / bw, at2 = (x + 2 - x0 + sx) / bw; if (at >= n) break; const f = i => { const k = Math.floor(i), o = barF(k); return o + (barF(k + 1) - o) * (i - k); }, i0 = Math.max(0, Math.floor(f(at) * 100)), i1 = Math.max(i0 + 1, Math.floor(f(at2) * 100)), st = Math.max(1, (i1 - i0) >> 4); let m = 0; for (let i = i0; i < i1 && i < pk.length; i += st) if (pk[i] > m) m = pk[i]; g.fillRect(x, 64 - m * 18, 1.4, Math.max(1, m * 36)); } }
  g.fillStyle = '#1b110b'; g.fillRect(0, top, x0, h); L.forEach((l, j) => { const t = S.tracks[l.id]; g.fillStyle = t.mute || (any && !t.solo) ? '#a98a64' : '#f0e2c4'; g.font = F(Math.min(16, rh - 2), 600); g.fillText(l.name, 8, top + j * rh - sy + rh / 2 + 1, x0 - 14); }); g.fillStyle = '#1b110b'; g.fillRect(0, 0, x0, top); g.fillStyle = '#d3b98f'; g.font = F(14, 500); g.fillText('Bar', 8, 9); g.fillText('Section', 8, 31); if (hasSong()) g.fillText('Recording', 8, 64);
  if (!L.length) { g.fillStyle = '#d3b98f'; g.font = F(17, 500); g.fillText('No drums in the song yet.', x0 + 8, top + 24); }
  cv.setAttribute('aria-label', 'Song map: ' + B.map(b => 'section ' + lab(b.p) + ' ' + plural(b.len)).join(', ')); mapHead(); mapInfo();
}
function mapInfo() { const i = M.bar, n = M.n || nbars(), t = nbars() * barDur() / speed(); if (i < 0 || i >= n) { $('mapi').textContent = plural(nbars()) + ', ' + clock(hasSong() ? audio.buf.duration / speed() : t).replace(/\.\d$/, '') + '. Tap a bar.'; } else { const p = patAt(i); $('mapi').textContent = `Bar ${i + 1}` + (p < 0 ? ', no drums yet' : `, ${lab(p)} bar ${pageAt(i) + 1} of ${S.pats[p].bars}`); } $('mape').disabled = i < 0 || patAt(i) < 0; $('mapp').textContent = E.on ? 'Pause' : i < 0 ? 'Play' : 'Play here'; press($('mapz'), M.z); }
function mapHead() { const el = $('maph'); if (!E.on || E.tap) { el.hidden = true; return; } const b = barAt(ui.pos), o = barF(b), at = Math.max(0, b + (ui.pos - o) / (barF(b + 1) - o)), x = M.x0 + at * M.bw - $('maps').scrollLeft, w = $('mapv').clientWidth; if ((x > w - 20 || x < M.x0) && performance.now() - M.t > 2500) { M.own = 1; $('maps').scrollLeft = at * M.bw - 30; } el.hidden = x < M.x0 || x > w; el.style.transform = `translateX(${x}px)`; }
function openMap() { M.bar = -1; $('d-map').showModal(); drawMap(); if (M.z !== 'fit') mapHead(); }
let mraf = 0; $('maps').addEventListener('scroll', () => { if (M.own) M.own = 0; else M.t = performance.now(); cancelAnimationFrame(mraf); mraf = requestAnimationFrame(drawMap); });
$('maps').addEventListener('click', e => { const r = $('mapv').getBoundingClientRect(), x = e.clientX - r.left; if (x < M.x0) return; const i = Math.floor((x - M.x0 + $('maps').scrollLeft) / M.bw); M.bar = i >= M.n || i === M.bar ? -1 : i; drawMap(); });
$('mapz').onclick = e => { const z = e.target.dataset.v; if (!z) return; const at = M.bar >= 0 ? M.bar : $('maps').scrollLeft / M.bw; M.z = z; mapSize(); $('maps').scrollLeft = Math.max(0, at * M.bw - (M.bar >= 0 ? 60 : 0)); drawMap(); };
$('mapp').onclick = () => { if (E.on) { stop(); mapInfo(); return; } if (M.bar >= 0) { S.loop = null; drawHead(); } play({ at: M.bar >= 0 ? Math.max(0, barF(M.bar)) : 0 }).then(mapInfo); };
$('mape').onclick = () => { const b = M.bar; if (patAt(b) < 0) return; $('d-map').close(); ui.hold = true; tab('beat'); goBar(b); drawFollow(); };
$('mapx').onclick = () => $('d-map').close();

// ---------- file sheet ----------
async function drawFile() {
  const r = `<div class="r"><h2 class="x">Beats</h2><button data-a="close">Done</button></div><label class="sl"><span>Name</span><output></output><input type="text" id="bname" maxlength="80" value="${esc(S.name)}" style="grid-column:1/-1"></label><div class="r"><button class="x go" data-a="save">Save</button><button class="x" data-a="copy">Save a copy</button><button class="x" data-a="new">New</button></div>
  ${homeCard()}
  <div class="card"><h3>Save as one file</h3><p>${hasSong() ? 'The beat, the mix and ' + esc(audio.name) + ' together in one .zip.' : 'The beat and the mix in one .zip.'} Keep it as a backup, or send it to a friend to open in theirs.${hasSong() ? ' They’ll get the recording too.' : ''}</p><div class="r"><button class="x go" data-a="one">Save as one file</button><button class="x" data-a="open">Open a file</button></div></div>
  <div class="card"><h3>Finished track</h3><p>${hasSong() ? 'Mix ' + esc(audio.name) + ' and its drums into one new MP3 you can send or post.' : 'Turn the beat into an MP3 you can send or post.'}</p><button class="go" data-a="fin">Make the finished track</button></div><div class="card"><h3>Share the drum machine</h3><p>Send the link to anyone. They get their own copy to play with, and they can’t see your beats.</p><button data-a="app">Send the link</button></div><h3>Saved on this device</h3><ul class="lib" id="lib"><li><div>Loading…</div></li></ul>`;
  $('file').innerHTML = r; const loc = await store.all('beats'), m = new Map(loc.map(x => [x.id, x]));
  let sh = []; if (cloud && C.can) try { const q = await late(cloud.collection('songs').get(), 8000); sh = q.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at); } catch (e) {}
  if (cloud && C.lib) try { const q = await late(cloud.collection(C.lib).get(), 8000); for (const d of q.docs) { const x = d.data(), y = m.get(d.id); if (x && (x.j || x.z) && (!y || x.at > y.at)) try { m.set(d.id, { id: d.id, name: String(x.name), at: +x.at || 0, j: await unpack(x) }); } catch (e) {} } } catch (e) {}
  if ($('shl') && sh.length) $('shl').innerHTML = `<h3>Shared songs</h3><ul class="lib" style="margin-top:8px">${sh.map(x => `<li><div><strong>${esc(String(x.name || 'Untitled'))}</strong><small>${esc(String(x.sig || ''))} · ${esc(bpmText(+x.bpm || 0))} BPM${x.id === S.share ? ' · open now' : ''}</small></div>${x.id === S.share ? '' : `<button data-so="${esc(x.id)}">Open</button>`}<button data-sd="${esc(x.id)}">Delete</button></li>`).join('')}</ul>`;
  ui.lib = m; const list = [...m.values()].sort((a, b) => b.at - a.at), el = $('lib'); if (!el) return;
  el.innerHTML = list.length ? list.map(x => { let o = {}; try { o = JSON.parse(x.j); } catch (e) {} return `<li><div><strong>${esc(x.name)}</strong><small>${esc(o.sig || '')} · ${esc(bpmText(+o.bpm || 0))} BPM${o.song ? ' · ' + esc(o.song.name) : ''} · ${new Date(x.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></div><button data-o="${esc(x.id)}">Open</button><button data-d="${esc(x.id)}">Delete</button></li>`; }).join('') : '<li><div>Nothing saved yet.</div></li>';
}
$('file').addEventListener('change', e => { if (e.target.id === 'bname') { S.name = e.target.value.trim().slice(0, 80) || 'Untitled beat'; commit(); drawHead(); } });
$('file').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a;
  if (a === 'close') $('d-file').close(); if (a === 'save') { await save(); drawFile(); } if (a === 'copy') { await save(true); drawFile(); }
  if (a === 'open') $('fi').click(); if (a === 'one') give(oneFile(), fname(S.name) + '.zip').then(ok => ok && toast('Saved as one file'));
  if (a === 'new') { if (dirty && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } const s = fresh(); s.sig = S.sig; s.bpm = S.bpm; audio = null; await adopt(s); dirty = false; drawHead(); $('d-file').close(); tab('beat'); }
  if (a === 'fin') { $('d-file').close(); openFin(); } if (a === 'app') sendApp(); if (a === 'get') getApp();
  if (b.dataset.o) { if (dirty && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } await openRec(ui.lib.get(b.dataset.o).j); $('d-file').close(); toast('Opened “' + S.name + '”'); }
  if (b.dataset.d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Sure?'; return; } await store.del('beats', b.dataset.d); if (cloud && C.lib) try { await late(cloud.doc(C.lib + '/' + b.dataset.d).delete(), 8000); } catch (err) {} const m = /"song":\{[^}]*"key":"([\w-]+)"/.exec((ui.lib.get(b.dataset.d) || {}).j || ''); ui.lib.delete(b.dataset.d); if (m) dropRec(m[1]); drawFile(); }
  if (a === 'share') { b.disabled = true; b.textContent = 'Sharing…'; await startShare(); drawFile(); } if (a === 'mine') { await save(true); drawFile(); toast('This copy is yours alone'); }
  if (b.dataset.so) { if (dirty && !C.id && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } $('d-file').close(); joinSong(b.dataset.so); }
  if (b.dataset.sd) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'For everyone?'; return; } const id = b.dataset.sd; b.disabled = true; try { const q = await late(cloud.collection('songs/' + id + '/secs').get(), 8000), cl = await late(cloud.collection('songs/' + id + '/clips').get(), 15000); await late(cloud.doc('songs/' + id).delete(), 8000); for (const d of q.docs) await cloud.doc('songs/' + id + '/secs/' + d.id).delete(); for (const d of cl.docs) await cloud.doc('songs/' + id + '/clips/' + d.id).delete(); } catch (err) { toast('That didn’t go through. Try again.'); } drawFile(); }
});
$('fi').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if ($('d-file').open && f && !/\.zip$/i.test(f.name)) $('d-file').close(); takeFile(f); });

// ---------- tapping along ----------
const TP = { t: [] };
function openTap() { stop(); TP.t = []; $('tapbig').textContent = 'Start'; $('tapn').textContent = 'The song starts when you tap Start. The grid will follow your taps, even where the recording speeds up or drags.'; $('tapok').disabled = true; $('d-tap').showModal(); }
$('tapbig').addEventListener('pointerdown', async e => {
  e.preventDefault(); if (!E.on) { TP.t = []; $('tapbig').textContent = 'Tap on 1'; await play({ tap: true }); return; } if (!E.tap) return;
  const f = fileAt(heard() - Math.max(0, (performance.now() - e.timeStamp) / 1000)); if (f < 0) return; TP.t.push(f); const n = TP.t.length, d = TP.t.slice(1).map((v, i) => v - TP.t[i]); $('tapbig').textContent = n; $('tapok').disabled = n < 4; if (n > 2) $('tapn').textContent = `${n} bars, about ${bpmText(Math.round(steps() / beat() * 600 / median(d)) / 10)} BPM. Missed one? Keep going, gaps get filled in. Stop any time, and the rest carries on at your average.`;
});
$('tapx').onclick = () => { stop(); $('d-tap').close(); };
$('tapok').onclick = () => { stop(); $('d-tap').close(); S.song.map = fitTaps(TP.t); S.song.off = 0; S.bpm = Math.round(steps() / beat() * 6000 / mapDur()) / 100; ui.pos = 0; commit(); drawAll(); toast('The grid now follows your taps'); };
$('d-tap').addEventListener('close', () => { if (E.tap) stop(); });
function fitTaps(t) {                                         // drop doubles, fill gaps, then iron out finger jitter over 5 bars
  const md = median(t.slice(1).map((v, i) => v - t[i])), a = [t[0]]; for (let i = 1; i < t.length; i++) { const g = t[i] - a[a.length - 1]; if (g < md * .5) continue; const k = Math.max(1, Math.round(g / md)), b = a[a.length - 1]; for (let j = 1; j <= k; j++) a.push(b + g * j / k); }
  return a.map((_, i) => { let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let j = Math.max(0, i - 2); j <= Math.min(a.length - 1, i + 2); j++) { const w = 3 - Math.abs(i - j), x = j - i; sw += w; sx += w * x; sy += w * a[j]; sxx += w * x * x; sxy += w * x * a[j]; } const dn = sw * sxx - sx * sx; return Math.round((dn ? (sy * sxx - sx * sxy) / dn : a[i]) * 10000) / 10000; });
}

// ---------- controls ----------
function setBpm(v) {
  v = clamp(Math.round(v * 100) / 100, 20, 400); if (!Number.isFinite(v) || v === S.bpm) { drawHead(); return; } if (hasSong() && S.song.map) { toast('The grid is following your taps. Switch to a steady tempo in Song first.'); drawHead(); return; }
  const free = !hasSong(), at = free ? (E.on ? fileAt(Math.max(E.T, heard())) : ui.pos) / barDur() : 0; S.bpm = v; if (free) jump(at * barDur(), true); drawHead(); if (!free) { clearTimeout(setBpm.t); setBpm.t = setTimeout(() => { drawGrid(); drawSong(); }, 150); }
}
let hold; function rep(b, d) { const go = () => setBpm(S.bpm + d * (rep.n++ > 12 ? 1 : .1)); b.addEventListener('pointerdown', e => { e.preventDefault(); rep.n = 0; setBpm(d > 0 ? Math.floor(S.bpm * 2 + 1.001) / 2 : Math.ceil(S.bpm * 2 - 1.001) / 2); hold = setTimeout(() => { hold = setInterval(go, 70); }, 420); }); for (const x of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(x, () => { clearTimeout(hold); clearInterval(hold); commit(); }); b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setBpm(S.bpm + d * .5); commit(); } }); }
rep($('bd'), -1); rep($('bu'), 1);
$('bpm').addEventListener('focus', e => e.target.select()); $('bpm').addEventListener('change', e => { setBpm(parseFloat(e.target.value.replace(',', '.'))); commit(); e.target.blur(); drawHead(); }); $('bpm').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
let taps = []; $('tap').addEventListener('pointerdown', e => { const t = e.timeStamp; if (taps.length && t - taps[taps.length - 1] > 2200) taps = []; taps.push(t); if (taps.length > 16) taps.shift(); if (taps.length > 3) { const n = taps.length; let sx = 0, sy = 0, xx = 0, xy = 0; taps.forEach((v, i) => { sx += i; sy += v; xx += i * i; xy += i * v; }); setBpm(Math.round(600000 / ((n * xy - sx * sy) / (n * xx - sx * sx))) / 10); clearTimeout(hold); } else toast('Keep tapping the beat', 900); });
$('tap').addEventListener('pointerup', () => { clearTimeout($('tap')._c); $('tap')._c = setTimeout(commit, 900); });
$('play').onclick = () => { if (E.on) stop(); else play(); };
$('top').onclick = () => { const L = loopBars(); if (ui.tab === 'beat') goBar(L ? L[0] : 0); jump(L ? barF(L[0]) : 0); };
$('click').onclick = () => { ui.click = !ui.click; drawHead(); };
$('loop').onclick = () => { const p = S.pats[cur()]; S.loop = S.loop ? null : p.id; commit(); drawHead(); if (S.loop) { E.pass = 1; const L = loopBars(), f = E.on ? fileAt(Math.max(E.T, heard())) : ui.pos; if (f < barF(L[0]) || f >= barF(L[1])) jump(barF(L[0])); } };
$('follow').onclick = () => { if (ui.hold) ui.hold = false; else ui.follow = !ui.follow; drawFollow(); };
$('sig').innerHTML = Object.keys(SIGS).map(s => `<option>${s}</option>`).join(''); $('sig').onchange = e => { const on = E.on; stop(); setSig(e.target.value); commit(); drawAll(); if (on) play({ at: ui.pos }); };
$('undo').onclick = () => step(undo, redo); $('redo').onclick = () => step(redo, undo); $('save').onclick = () => save(); $('name').onclick = () => { drawFile(); $('d-file').showModal(); };
function tab(v) { ui.tab = v; for (const t of ['beat', 'pads', 'mix', 'song']) $('p-' + t).hidden = t !== v; press($('tabs'), v); if (v === 'beat') { const x = ui.bar; drawPats(); drawGrid(); if (Math.floor(($('gs').scrollLeft + 20) / bw()) !== x && !(E.on && following())) goBar(x); } if (v === 'song') drawSong(); if (v === 'mix') drawMix(); seen = null; }
$('tabs').onclick = e => { if (e.target.dataset.v) tab(e.target.dataset.v); };

$('pats').onclick = e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i; if (i === cur()) { openSec(i); return; } ui.hold = E.on && !S.loop ? true : ui.hold; goBar(lay().st[i], true); drawFollow(); if (S.loop) { S.loop = S.pats[i].id; E.pass = 1; commit(); drawHead(); jump(barF(lay().st[i])); } };
$('newsec').onclick = $('endadd').onclick = openNew; $('mapb').onclick = () => openMap();
$('grid').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (b.id === 'addv') { openOwn(); return; } if (b.id === 'say') { ui.say = !ui.say; try { localStorage.setItem('drums-say', +ui.say); } catch (x) {} drawGrid(); return; } if (b.classList.contains('lab')) { audition(d.id); openVoice(d.id); return; } if (d.s) { openSec(+d.s); return; } if (d.r) { S.loop && patAt(+d.r) !== S.pats.findIndex(p => p.id === S.loop) && (S.loop = null, commit(), drawHead()); jump(+d.r ? barF(+d.r) : 0, true); return; } if (!d.c) return;
  const i = +b.closest('.bar').dataset.b, id = b.closest('.rw').dataset.id, c = +d.c, [si, pb] = lay().at[i], [sl, off] = spotOf(c), k = pb * BAR + sl, P = S.pats[si], H = P.hits[id] || (P.hits[id] = {}), p = ui.pitch[id] || 0, h = H[k]; if (h && h[0] === ui.brush && h[1] === p && (h[2] | 0) === off) { delete H[k]; if (!Object.keys(H).length) delete P.hits[id]; } else { H[k] = mk(ui.brush, p, off); if (!E.on) audition(id, ui.brush, p); } for (const x of [c - 1, c, c + 1]) patch(i, id, x); ui.at = i + (sl + off / 3) / steps(); commit();
};
let sraf = 0; $('gs').addEventListener('scroll', () => { if (!sraf) sraf = requestAnimationFrame(() => { sraf = 0; fillBars(); spot(); }); }, { passive: true });
for (const x of ['pointerdown', 'wheel']) $('bb').addEventListener(x, () => { if (E.on && following()) { ui.hold = true; drawFollow(); } }, { passive: true });   // touching the grid stops it moving under your finger

const seg1 = (id, f) => $(id).addEventListener('click', e => { if (e.target.dataset.v !== undefined) f(e.target.dataset.v); });
seg1('brush', v => { ui.brush = +v; press($('brush'), v); }); // Changing the grid size opens the columns up in place. The spot held still is the square last touched if it's on screen, else the play line, else the middle (or the left edge at the very start).
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function stillAt() { const g = $('gs'), x = g.scrollLeft, v = view(), t = ui.at === undefined ? -1 : ui.at * bw() - x; if (E.on && following()) return xOf(ui.pos) - x; return t >= 0 && t < v - 20 ? t : x < 4 ? 0 : v / 2; }
function reGrid(f, c = stillAt(), move = true) {
  const g = $('gs'), was = bw(), pos = (g.scrollLeft + c) / was; f(); drawGrid(); const now = bw(); g.scrollLeft = pos * now - c; fillBars(); mark(); if (!move || calm.matches || was === now) return;
  const b = $('bb'), k = clamp(was / now, .42, 2.4); b.style.transition = 'none'; b.style.transformOrigin = pos * now + 'px 0'; b.style.transform = `scaleX(${k})`; $('grid').classList.add('pz'); b.getBoundingClientRect(); b.style.transition = 'transform .26s cubic-bezier(.2,.8,.3,1)'; b.style.transform = 'scaleX(1)'; clearTimeout(ui.zt); ui.zt = setTimeout(calmDown, 280);
}
function calmDown() { const b = $('bb'); b.style.transition = b.style.transform = ''; $('grid').classList.remove('pz'); }
const wide = z => steps() * 3 / (z * (ui.tri ? 2 : 3)) * CW[z], sizes = () => [8, 4, 2, 1].filter(z => !ui.tri || z > 1 && (z < 8 || fits(8)));
// Pinch: the columns follow your fingers, and swap to the next size when they get close to it.
let pz = null; const two = e => { const [a, b] = e.touches, r = $('gs').getBoundingClientRect(); return [Math.max(24, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), Math.max(0, (a.clientX + b.clientX) / 2 - r.left - GW)]; };
function spread(w, c) {                                       // w: how wide a bar should look now, c: where the fingers are
  const L = sizes(), z = L.reduce((a, b) => Math.abs(Math.log(wide(b) / w)) < Math.abs(Math.log(wide(a) / w)) ? b : a), g = $('gs'), b = $('bb'); if (z !== ui.zoom) { ui.zoom = z; drawGrid(); }
  const now = bw(); g.scrollLeft = pz.pos * now - c; fillBars(); b.style.transformOrigin = pz.pos * now + 'px 0'; b.style.transform = `scaleX(${clamp(w / now, .5, 2)})`;
}
function pinchMove(e) { if (!pz || e.touches.length < 2) return; e.preventDefault(); const [d, c] = two(e), L = sizes(); spread(clamp(pz.w * d / pz.d, wide(L[0]) * .8, wide(L[L.length - 1]) * 1.2), c); }
function pinchEnd(e) { if (!pz || e.touches.length > 1) return; for (const t of pz.on) { t.removeEventListener('touchmove', pinchMove); t.removeEventListener('touchend', pinchEnd); t.removeEventListener('touchcancel', pinchEnd); } pz = null; const b = $('bb'); b.style.transition = calm.matches ? 'none' : 'transform .2s ease-out'; b.style.transform = 'scaleX(1)'; clearTimeout(ui.zt); ui.zt = setTimeout(calmDown, 220); spot(); }
$('gs').addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || pz) return; e.preventDefault(); clearTimeout(ui.zt); calmDown(); const [d, c] = two(e); pz = { d, w: bw(), pos: ($('gs').scrollLeft + c) / bw(), on: new Set([...e.touches].map(t => t.target)) }; $('grid').classList.add('pz'); if (E.on) { ui.hold = true; drawFollow(); }
  for (const t of pz.on) { t.addEventListener('touchmove', pinchMove, { passive: false }); t.addEventListener('touchend', pinchEnd); t.addEventListener('touchcancel', pinchEnd); }   // listen on the squares themselves: they leave the grid when it redraws, but the fingers still report to them
}, { passive: false });
let wz = 0; $('gs').addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); wz -= e.deltaY; const L = sizes(), i = L.indexOf(ui.zoom), j = clamp(i + (wz > 40 ? 1 : wz < -40 ? -1 : 0), 0, L.length - 1); if (Math.abs(wz) > 40) wz = 0; if (j !== i) reGrid(() => { ui.zoom = L[j]; }, e.clientX - $('gs').getBoundingClientRect().left - GW); }, { passive: false });   // a trackpad pinch
seg1('zoom', v => reGrid(() => { ui.zoom = +v; })); $('tri').onclick = () => reGrid(() => { ui.tri = !ui.tri; if (ui.tri) { ui.z0 = ui.zoom; ui.zoom = fits(8) ? 8 : 4; } else ui.zoom = ui.z0 || 4; }); /* start at three to a beat; go back to the view you came from */ seg1('pset', v => { ui.set = +v; drawPads(); }); seg1('mixp', v => { ui.mix = v; drawMix(); }); $('used').onclick = () => { ui.used = !ui.used; drawGrid(); };

// every slider on the page goes through here
document.addEventListener('input', e => {
  const i = e.target, p = i.dataset.p; if (i.type !== 'range') return; i.style.setProperty('--f', ((i.value - i.min) / (i.max - i.min) * 100).toFixed(1) + '%'); if (i.id === 'seek') { ui.seeking = true; ui.pos = +i.value; const b = barAt(ui.pos); $('stm').textContent = clock(ui.pos) + (b >= 0 ? ' · bar ' + (b + 1) : ' · before bar 1'); return; } if (!p) return;
  const ks = p.split('.'), k = ks.pop(); ks.reduce((o, q) => o[q], S)[k] = +i.value; const o = i.parentNode.querySelector('output'); if (o) o.textContent = fmt(p, +i.value); if (k !== 'tune' && k !== 'dec' && k !== 'speed' && k !== 'size') ready().apply();
});
document.addEventListener('change', e => { const i = e.target; if (i.type !== 'range') return; if (i.id === 'seek') { ui.seeking = false; jump(+i.value); return; } const k = (i.dataset.p || '').split('.').pop(); if (!k) return; if (k === 'speed') retime(); if (k === 'size') ready().apply(); if ((k === 'tune' || k === 'dec' || k === 'tone' || k === 'vol' || k === 'verb') && $('d-voice').open && !(E.on)) audition(ui.lane); if (k === 'tune' || k === 'dec') { if (E.on) setTimeout(() => voice(ui.lane), 0); drawGrid(); } commit(); });
$('mixl').onclick = e => { const b = e.target.closest('button'); if (!b) return; const id = b.parentNode.dataset.id, t = S.tracks[id]; if (b.dataset.open) { audition(id); openVoice(id); return; } const k = b.className === 'm' ? 'mute' : 'solo'; t[k] = t[k] ? 0 : 1; b.setAttribute('aria-pressed', !!t[k]); ready().apply(); commit(); drawGrid(); };
$('fx').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.parentNode.dataset.box === 'rv') S.fx.type = b.dataset.v; else S.swon = +b.dataset.v; ready().apply(); commit(); drawMix(); };

$('rec').onclick = () => { ui.rec = !ui.rec; $('rec').setAttribute('aria-pressed', ui.rec); };
$('pad').addEventListener('click', e => { if (e.target.closest('[data-new]')) openOwn(); });
$('pad').addEventListener('pointerdown', async e => {
  const b = e.target.closest('button'); if (!b || b.dataset.new) return; e.preventDefault(); const id = b.dataset.id, p = ui.pitch[id] || 0; ready(); if (ctx.state !== 'running') await unlock(); hit(G, id, ctx.currentTime, ui.brush, p); lit(id);
  if (!ui.rec || !E.on || E.tap) return; const t = heard(); let x = null; for (let i = E.log.length - 1; i >= 0; i--) if (E.log[i].t <= t) { x = E.log[i]; break; } if (!x) return;
  const N = steps(), L = loopBars() || [0, nbars()], sd = 60 / (S.bpm * E.r) / beat(), z = Z3(), q = Math.round((x.bar * N + x.s + (t - x.t) / sd) * 3 / z) * z; let bar = Math.floor(q / N / 3); if (bar >= L[1]) bar = x.bar >= L[1] ? -1 : L[0]; if (patAt(bar) < 0) return;
  const pi = patAt(bar), P = S.pats[pi], w = q % (N * 3), k = pageAt(bar) * BAR + Math.floor(w / 3); (P.hits[id] || (P.hits[id] = {}))[k] = mk(ui.brush, p, w % 3); E.skip = { id, k, p: pi, at: performance.now() }; commit();
});

$('song').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, s = S.song;
  if (b.id === 'load1' || b.id === 'load1x') { $('fi').click(); return; } if (b.id === 'sdrop') { S.song = null; commit(); drawAll(); return; }
  if (b.id === 'sp') { if (E.on) stop(); else play(); return; }
  if (b.id === 'smute') { s.mute = s.mute ? 0 : 1; b.setAttribute('aria-pressed', !!s.mute); ready().apply(); commit(); return; }
  if (d.h) { S.bpm = ui.hint.bpm * +d.h; s.off = ui.hint.off; commit(); drawAll(); toast('BPM set. If beat 1 lands wrong, move bar 1 by a beat.'); return; }
  if (b.id === 'one') { s.off = Math.round((E.on ? fileAt(heard()) : ui.pos) * 1000) / 1000; commit(); drawAll(); return; }
  if (b.id === 'retap') { openTap(); return; } if (b.id === 'untap') { s.off = s.map[0]; s.map = null; S.bpm = Math.round(S.bpm * 10) / 10; commit(); drawAll(); return; }
  if (d.n) { const n = +d.n, v = Math.abs(n) === 1 ? n * 60 / S.bpm : n; if (s.map) s.map = s.map.map(x => Math.round((x + v) * 10000) / 10000); s.off = Math.round((s.off + v) * 10000) / 10000; commit(); $('offo').textContent = offText(); drawGrid(); return; }
  if (d.sec) { openSec(S.pats.findIndex(p => p.id === d.sec)); return; } if (b.id === 'addnew') { openNew(); return; } if (b.id === 'repo') { openRep(); return; } if (b.id === 'finish') { openFin(); return; } if (b.id === 'mapo') { openMap(); return; } if (b.id === 'fillout') { fillOut(); return; }
  if (d.pa) { const i = S.park.findIndex(p => p.id === d.pa); if (i >= 0 && !full()) { const [p] = S.park.splice(i, 1); addEnd(p); } return; } if (d.pd) { if (!d.sure) { d.sure = 1; b.textContent = 'Sure?'; return; } S.park = S.park.filter(p => p.id !== d.pd); commit(); drawSong(); }
});
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
document.addEventListener('keydown', e => { if (e.key === ' ' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); if (E.on) stop(); else play(); } if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo); } });
const rw = new ResizeObserver(() => { if (ui.tab === 'beat' && ui.gw !== $('gs').clientWidth) { ui.gw = $('gs').clientWidth; drawGrid(); } if ($('d-map').open) drawMap(); }); rw.observe($('gs')); rw.observe($('song')); rw.observe($('mapv'));

// ---------- being an app: Home Screen, new versions, passing it on ----------
const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1), inApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const HOME = location.origin + location.pathname.replace(/index\.html$/, ''); let offer = null, fresher = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; note(); if ($('d-file').open) drawFile(); }); addEventListener('appinstalled', () => { offer = null; note(); if ($('d-file').open) drawFile(); });
const skip = { get on() { try { return localStorage.getItem('drums-tip') === '1'; } catch (e) { return false; } }, set() { try { localStorage.setItem('drums-tip', '1'); } catch (e) {} } };
function note() {                                             // one line above the tabs: a new version first, then how to keep the app
  const el = $('note'), k = fresher ? 'new' : skip.on || inApp() ? '' : iOS ? 'ios' : offer ? 'get' : ''; el.hidden = !k; if (!k || el.dataset.k === k) return; el.dataset.k = k;
  el.innerHTML = k === 'new' ? '<span class="x">A new version is ready.</span><button class="go" data-a="fresh">Update</button>' : `<span class="x">${k === 'ios' ? 'Keep this as an app: in Safari, tap Share (it may be under •••), then <b>Add to Home Screen</b>. Do it before you save beats.' : 'Keep this as an app. It works with no signal.'}</span>${k === 'get' ? '<button class="go" data-a="get">Install</button>' : ''}<button class="ic" data-a="no" aria-label="Hide this">✕</button>`;
}
$('note').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a; if (a === 'no') { skip.set(); note(); } if (a === 'get') getApp();
  if (a === 'fresh' && fresher) { b.disabled = true; b.textContent = 'Updating…'; if (E.on) stop(); await store.put('kv', { id: 'draft', j: JSON.stringify(S), dirty }); navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); fresher.postMessage('go'); }
});
async function getApp() { if (!offer) return; const o = offer; offer = null; o.prompt(); await o.userChoice.catch(() => {}); note(); if ($('d-file').open) drawFile(); }
async function sendApp() { const d = { title: 'Folk N Base Machine', text: 'A drum machine for your phone', url: HOME }; if (navigator.share) try { await navigator.share(d); return; } catch (e) { if (e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(HOME); toast('Link copied'); } catch (e) { toast(HOME, 8000); } }
const homeCard = () => inApp() ? '' : iOS ? '<div class="card"><h3>Put it on your Home Screen</h3><p>In Safari, tap Share (it may be under •••), then Add to Home Screen. The app keeps its own beats, separate from the browser, so do this before you build anything you want to keep. Already have beats here? Save each as one file and open it in the app.</p></div>' : offer ? '<div class="card"><h3>Keep it as an app</h3><p>It gets its own icon and works with no signal.</p><button class="go" data-a="get">Install</button></div>' : '';
const keepSafe = () => { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {} };   // ask the browser not to clear saved beats when space runs low
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
  const look = w => { if (!w) return; const see = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { fresher = w; note(); } }; see(); w.addEventListener('statechange', see); };
  look(reg.waiting); look(reg.installing); reg.addEventListener('updatefound', () => look(reg.installing)); let at = Date.now(); document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - at > 3600000) { at = Date.now(); reg.update().catch(() => {}); } });
}).catch(() => {});
note();
// The manual opens over the machine and stays where you left it, so you can flip back and forth.
$('man').onclick = () => { if (E.on) stop(); const f = $('manf'); if (!f.getAttribute('src')) f.src = 'manual.html'; $('d-man').showModal(); };
$('d-man').addEventListener('close', () => { try { $('manf').contentWindow.postMessage('quiet', location.origin); } catch (e) {} });
addEventListener('message', e => { if (e.origin === location.origin && e.data === 'machine') $('d-man').close(); });

// ---------- start ----------
async function boot(d) {
  last = JSON.stringify(S); drawPads(); drawAll(); tab('beat');
  const dr = d && d.j ? d : await store.get('kv', 'draft'); if (dr && dr.j && !undo.length) { try { await adopt(sane(JSON.parse(dr.j)), null, dr.pend); dirty = !!dr.dirty; drawHead(); } catch (e) {} }
  const warm = LANES().map(l => l.id).sort((a, b) => S.pats.some(p => p.hits[b]) - S.pats.some(p => p.hits[a]));   // the drums in this song first (function next() { const id = warm.shift(); if (id) { voice(id); setTimeout(next, 8); } })();
}

boot({});
self.SEQ = { get S() { return S; }, get audio() { return audio; }, E, ui, ctx, bounce, mixdown, F, oneFile, takeFile, fitTaps, barF, barAt, nbars, blocks, pageAt, patAt, lay, sane, goBar, xOf, plan, runOf, barKey, play, stop, C, own };
}
