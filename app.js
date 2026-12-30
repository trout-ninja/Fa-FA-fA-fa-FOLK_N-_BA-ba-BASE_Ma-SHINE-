// app.js: state, audio engine, screens, saving.
'use strict';
{
const { LANES: BASE, render, impulse, stretch, findTempo, findKey, findNote, hearSong, beatLine, findOnes, lineUp, findParts, likeParts } = SYN;
const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), num = (v, d, a, b) => Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, a, b) : d;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const isO = o => !!o && typeof o === 'object' && !Array.isArray(o);
// ---------- voices: the built-in ones, plus any made from recordings, which belong to the beat (S.own[id] = { n: name, k: sound, d: seconds, at }) ----------
const OWNID = /^own-[a-z0-9]{4,24}$/, OWNK = /^[\w-]{3,60}$/, OWNV = ['Natural', 'Punchy', 'Dusty', 'Backwards'], MAXO = 16;
for (const l of BASE) l.nm = l.name; const BY = Object.fromEntries(BASE.map(l => [l.id, l]));
// The first key remains compatible with single-strike beats. Extra keys follow in playing order.
const strikeKeys = voice => [voice.k, ...(voice.strikes || [])];
const sameStrikes = (a, b) => strikeKeys(a).join(',') === strikeKeys(b).join(',');
const allStrikeKeys = voices => new Set(Object.values(voices).flatMap(strikeKeys));
// A duplicate of a built-in voice is S.dups[id] = { s: the voice it copies, n: name, at }. A renamed built-in voice is in S.names.
const DUPID = /^dup-[a-z0-9]{4,24}$/, MAXD = 40, SLOTS = 5, MAXR = 64, kindOf = l => l.own ? l.name.replace(/ \d+$/, '') : BY[l.src || l.id].name.replace(/ \d$/, '');
let RS = {};
function roster(o) {
  if (RS.o === o.own && RS.d === o.dups && RS.n === o.names) return RS; const nm = o.names || {}, at = (a, b) => a[1].at - b[1].at || (a[0] < b[0] ? -1 : 1), called = l => nm[l.id] ? { ...l, name: nm[l.id], nm: esc(nm[l.id]), named: 1 } : l;
  const mine = Object.entries(o.own || {}).sort(at).map(([id, x]) => ({ id, name: x.n, nm: esc(x.n), own: x.k, mono: !!x.m, vars: OWNV, vol: .8, pan: 0, verb: .25 }));
  const twins = Object.entries(o.dups || {}).sort(at).map(([id, x]) => ({ ...BY[x.s], id, src: x.s, name: x.n, nm: esc(x.n) })), base = Object.keys(nm).length ? BASE.map(called) : BASE, all = [...mine, ...twins, ...base];
  return RS = { o: o.own, d: o.dups, n: o.names, mine, all, by: Object.fromEntries(all.map(l => [l.id, l])) };
}
const LANES = () => roster(S).all, lane = id => roster(S).by[id], rack = () => S.rack.filter(Boolean).map(lane);
const soloed = () => rack().filter(l => S.tracks[l.id].solo), anySolo = () => soloed().length > 0, hushed = id => S.tracks[id].mute ? 'Muted' : !S.tracks[id].solo && anySolo() ? 'Quiet' : '';
function cleanOwn(o) {
  const out = {};
  for (const id of Object.keys(isO(o) ? o : {}).sort().slice(0, 200)) {
    const x = o[id];
    if (!OWNID.test(id) || !isO(x) || typeof x.k !== 'string' || !OWNK.test(x.k) || Object.keys(out).length >= MAXO) continue;
    const extra = Array.isArray(x.strikes) ? x.strikes.slice(0, 23).filter(k => typeof k === 'string' && OWNK.test(k)) : [];
    out[id] = { n: String(x.n || 'My voice').slice(0, 20), k: x.k, d: num(x.d, 0, 0, 10), at: num(x.at, 0, 0, 1e14), ...(extra.length ? { strikes: extra } : {}), ...(x.m ? { m: 1 } : {}) };
  }
  return out;
}

function cleanDups(o) { const out = {}; for (const id of Object.keys(isO(o) ? o : {}).sort().slice(0, 200)) { const x = o[id]; if (DUPID.test(id) && isO(x) && typeof x.s === 'string' && Object.hasOwn(BY, x.s) && Object.keys(out).length < MAXD) out[id] = { s: x.s, n: String(x.n || BY[x.s].name).slice(0, 20), at: num(x.at, 0, 0, 1e14) }; } return out; }
const cleanNames = o => Object.fromEntries(Object.entries(isO(o) ? o : {}).filter(([id, n]) => Object.hasOwn(BY, id) && typeof n === 'string' && n.trim()).map(([id, n]) => [id, n.slice(0, 20)]));
const cleanBus = b => ({ vol: num(b && b.vol, 1, 0, 1.5), verb: num(b && b.verb, 0, 0, 1), mute: b && b.mute ? 1 : 0, ins: FXR.clean(b && b.ins) });

// ---------- the slots ----------
// S.rack is the list of voices on the Beat tab, top to bottom, and S.pads is the list on the Pads tab. '' is an empty place. A beat starts with five of each.
const blank = () => Array(SLOTS).fill('');
function seat(list, id, j) { if (list.includes(id)) return; if (j === undefined || list[j]) { j = list.indexOf(''); if (j < 0) j = list.length; } while (list.length < j) list.push(''); list[j] = id; }
function tidy(a, live) { const seen = new Set; return (Array.isArray(a) ? a : []).slice(0, MAXR).map(id => typeof id === 'string' && live[id] && !seen.has(id) && seen.add(id) ? id : ''); }
// Every voice with a hit has a slot, whatever put the hit there: a starter beat, a saved section, a tap on Notes.
function seatAll(s) { const need = new Set(Object.keys(s.own)); for (const l of [s.pats, s.park]) for (const p of l) for (const id in p.hits) need.add(id); const order = roster(s).all; for (const id of need) if (!s.rack.includes(id)) { const l = order.find(x => x.id === id); if (!l) continue; if (!l.own && !l.src && !l.named) s.names = { ...s.names, [id]: numbered(kindOf(l), s) }; seat(s.rack, id); seat(s.pads, id); } }
// The first of a kind goes by its plain name: Kick, then Kick 2, then Kick 3.
function numbered(kind, s = S) { const by = roster(s).by, has = new Set(s.rack.filter(Boolean).map(id => by[id].name)); let n = 1; while (has.has(n === 1 ? kind : kind + ' ' + n) || n === 1 && has.has(kind + ' 1')) n++; return (n === 1 ? kind : kind + ' ' + n).slice(0, 20); }
function unseat(list, id) { const j = list.indexOf(id); if (j < 0) return; if (list.length > SLOTS) list.splice(j, 1); else list[j] = ''; }

// ---------- music data ----------
// A hit's slot is a 1/64 note. Triplets fall between slots, so a hit may carry a third value: how many thirds of a slot it sits past it (1 or 2).
// That puts 48 exact places in a 1/4 note: every 1/64 and every triplet down to 1/32.
// steps are 1/64 notes; beat = steps per beat (24 when the beat is a dotted quarter)
const SIGS = { '2/4': [32, 16], '3/4': [48, 16], '4/4': [64, 16], '5/4': [80, 16], '6/4': [96, 16], '6/8': [48, 24], '7/8': [56, 16], '9/8': [72, 24], '12/8': [96, 24] };
const BAR = 128, MAXP = 300, MAXL = 12, PC = ['#f0e2c4', '#e0ab48', '#86b4c4', '#dc9c98', '#93bf9c', '#de8a52', '#c3a6dc', '#c4ad86', '#b9d56f', '#7cc9c0', '#f2c9b0', '#9db0ea', '#e6d957', '#d9768c'], col = k => PC[k % PC.length];
const lab = i => i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26);   // A to Z, then AA, AB: a section's letter is its place in the song
// grooves: each string covers the groove's bars evenly. x hit, X accent, o soft, f flam
const PORCH = ['Train beat', 'Folk waltz', 'Porch stomp', 'Spoon jig', 'Bones reel', 'Stomp, stomp, clap', 'Folk N’ Bass'], GROOVES = [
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
  ['4/4', 'Porch stomp', 1, { stomp: 'X.......X.......', spoons: '....X.x.....X.xx', wash: 'x.o.x.o.x.o.x.o.' }, { wash: 0 }, 0, 104],
  ['4/4', 'Bones reel', 1, { cajon: 'X...x...X...x...', bones: 'x.oxx.oxx.oxx.ox', clap: '....x.......x...' }, { cajon: 0 }, 0, 112],
  ['4/4', 'Folk N’ Bass', 2, { kick: 'X...................x...........X...x...............x...........', snare: '........X.....o...o.....X...............X.....o.........X.....o.', chat: 'x...o...x...o...x...o...x...o...x...o...x...o...x...o...x...o...', spoons: '......o...............o.......x.......o...............o.....o...' }, { kick: 9 }, 0, 174],
  ['4/4', 'Bossa', 2, { kick: 'x..xx..xx..xx..xx..xx..xx..xx..x', rim: 'x..x..x...x..x..x..x..x...x..x..', maracas: 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.' }],
  ['4/4', 'Trap rolls', 1, { kick: 'X.............x.....x...........', snare: '................X...............', chat: 'x...x...x...xxxxx...x...xoxoxxxx' }, { kick: 4, snare: 2, chat: 2 }],
  ['4/4', 'Stomp, stomp, clap', 1, { stomp: 'X.x.....X.x.....', clap: '....X.......X...' }, { clap: 2, stomp: 1 }],
  ['4/4', 'Funeral march', 2, { funeral: 'X.......x..xX...X.......x.......', snare: 'x...o.oox...o...x...o.oox.ooxoxo' }, { snare: 15 }],
  ['4/4', 'One drop', 1, { kick: '........X.......', rim: '........X.......', chat: 'x.o.x.o.x.o.x.ox' }, {}, 60],
  ['4/4', 'Shuffle', 1, { kick: 'X.....X....x', snare: '...X.....X..', chat: 'x.xx.xx.xx.x' }],
  ['4/4', 'Half-time shuffle', 1, { kick: 'X....x.....x', snare: '.o..o.Xo..o.', chat: 'x.xx.xx.xx.x' }],
  ['4/4', 'Triplet toms', 1, { kick: 'X.....X.....', htom: '.xx......xx.', ltom: '...xxx.....x', tamb: 'o..o..o..o..' }],
  ['6/8', 'Six-eight ballad', 1, { kick: 'X.....', snare: '...X..', chat: 'xoxxox' }],
  ['6/8', 'Spoon jig', 1, { stomp: 'X..x..', spoons: 'XoxXox', tamb: '...x..' }, { tamb: 10 }, 0, 100],
  ['6/8', 'Rolling six', 2, { kick: 'X....xx....x', snare: '...X.....X..', tamb: 'x.ox.ox.ox.o' }],
  ['6/8', 'Dirge', 2, { funeral: 'X....xx.....', snare: '...o.....oxx' }, { snare: 15 }],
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
// How a voice is hit, and how its sound is shaped: att, the swell in (0 to 1). drop, semitones above its pitch that it starts. pdec, how long that takes to fall (-1 to 1, 0 is its own time).
// fine, hundredths of a semitone on top of Pitch. hard, how hard it's struck (-1 felt to 1 a hard stick). grit, how dirty (0 to 1). part, the dial that's different on every drum. hit, its own strength for new hits, or 0 to use the grid's. soft and acc, those two next to a normal hit. gap and lead, a flam's first stroke: seconds ahead, and how loud.
const SHAPE = { fine: 0, hard: 0, grit: 0, att: 0, drop: 0, pdec: 0, part: 1, hit: 0, soft: .47, acc: 1.53, gap: .03, lead: .4, trail: 0, fade: .6, dbl: 12 }, LIMS = { fine: [-50, 50], hard: [-1, 1], grit: [0, 1], att: [0, 1], drop: [-24, 36], pdec: [-1, 1], part: [0, 2], soft: [.1, 1], acc: [1, 2.5], gap: [.01, .09], lead: [.1, 1], trail: [0, 3], fade: [0, 1], dbl: [4, 24] };
// What a finger on its pad does. tap, one hit (0) or a roll straight away, at this spacing in 48ths of a 1/4 note. tapn, how many hits a quick tap gives, or 0 for the usual. hold, the spacing while it's held, 0 for none, or -1 to do what Set up says.
const TOUCHED = { tap: 0, tapn: 0, hold: -1 };
const SPEEDS = [[24, '1/8'], [16, '1/8T'], [12, '1/16'], [8, '1/16T'], [6, '1/32'], [4, '1/32T']];
const SPACES = SPEEDS.map(([ticks]) => ticks);
const BURST = { 24: 2, 16: 3, 12: 4, 8: 3, 6: 4, 4: 3 };
const speedName = ticks => (SPEEDS.find(([value]) => value === ticks) || [0, 'Off'])[1];
const padRollRate = track => track.tap || (track.hold < 0 ? S.roll : track.hold);
const rollOptions = (prefix = '') => [[0, 'Off'], ...SPEEDS].map(([value, label]) =>
  `<option value="${value}"${value === S.roll ? ' selected' : ''}>${prefix}${label}</option>`).join('');
const swell = v => .3 * v * v, slower = v => Math.pow(8, v);   // seconds, and how many times longer
const newTracks = (list = BASE) => Object.fromEntries(list.map(l => [l.id, { v: l.def || 0, vol: l.vol, pan: l.pan, verb: l.verb, tune: 0, dec: 1, tone: 0, mute: 0, solo: 0, bus: '', ins: [], ...SHAPE, ...TOUCHED }]));
function fresh() {
  const s = { v: 3, id: uid(), name: 'Untitled beat', bpm: 137, sig: '3/4', swing: 50, swon: 4, human: .2, rollFeel: .6, padSnap: 0, vary: 0, deal: 1, speed: 1, share: null, loop: null, rep: { beat: 0, song: 1 }, pats: [newPat()], park: [], own: {}, dups: {}, names: {}, rack: blank(), pads: blank(), padCols: 2, roll: 12, zones: 1, tracks: newTracks(), buses: { a: cleanBus(), b: cleanBus() }, fx: { type: 'hall', size: .45, amt: .8, drive: .1, glue: .35, drums: 1, master: .85, ins: [] }, song: null, home: null, duck: null };
  return s;
}
const mk = (lv, p, o) => o ? [lv, p, o] : [lv, p];              // a hit: kind, pitch, thirds past its slot. Kinds are soft, normal, accent, flam, double and quad
// A recorded cell keeps every tap, including doubles that share a square. Offsets
// use 1/64-note units relative to the cell so they follow tempo and bar-map edits.
function cleanHit(h) {
  const hit = mk(num(h[0], 2, 1, 6) | 0, num(h[1], 0, -24, 24) | 0, num(h[2], 0, 0, 2) | 0);
  const taps = Array.isArray(h[3]) && h[3].filter(t => Array.isArray(t) && Number.isFinite(t[0]));
  if (taps && taps.length) {
    hit[2] = hit[2] || 0;
    hit[3] = taps.map(t => [num(t[0], 0, -32, 32), num(t[1], hit[0], 1, 6) | 0, num(t[2], hit[1], -24, 24) | 0, num(t[3], hit[2], 0, 3) | 0, ...(t[4] & 3 ? [t[4] & 3] : [])]);   // a last number: 1 for loose, which Pad timing leaves alone, and 2 for part of a roll
  }
  return hit;
}
function editCell(hit, level, pitch, third) {
  if (!hit || !hit[3] || (hit[2] | 0) !== third) return mk(level, pitch, third);
  return [level, pitch, third, hit[3].map(t => [t[0], level, pitch, ...t.slice(3)])];
}
function shiftCell(hit, third) {
  if (!hit[3]) return mk(hit[0], hit[1], third);
  const delta = third - (hit[2] | 0);
  return [hit[0], hit[1], third, hit[3].map(t => [t[0] + delta / 3, t[1], t[2], clamp(t[3] + delta, 0, 3), ...t.slice(4)])];
}
const OKID = /^[a-z0-9][\w-]{0,39}$/i;
function cleanPat(q, i, list = BASE) {
  const bars = num(q.bars, 4, 1, MAXL) | 0, hits = {};
  for (const l of list) { const h = q.hits && q.hits[l.id]; if (!h) continue; const t = {}; for (const k in h) { const n = +k; if (n >= 0 && n < bars * BAR && Array.isArray(h[k])) t[n | 0] = cleanHit(h[k]); } if (Object.keys(t).length) hits[l.id] = t; }
  return { id: OKID.test(q.id) ? q.id : uid(), g: OKID.test(q.g) ? q.g : uid(), k: num(q.k, i % PC.length, 0, 99) | 0, name: String(q.name || '').slice(0, 40), bars, hits, ...(q.fit ? { fit: 1 } : {}) };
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
  s.padSnap = num(o.padSnap, 0, 0, 1); s.rollFeel = num(o.rollFeel, .6, 0, 1); s.vary = num(o.vary, 0, 0, 1); s.deal = num(o.deal, 1, 1, 1e6) | 0;
  s.own = cleanOwn(o.own); s.dups = cleanDups(o.dups); s.names = cleanNames(o.names); const R = roster(s).all, RB = roster(s).by; Object.assign(s.tracks, newTracks(R.filter(l => l.own || l.src))); const ids = new Set, uniq = p => { if (ids.has(p.id)) p.id = uid(); ids.add(p.id); return p; }, list = a => (Array.isArray(a) ? a : []).slice(0, MAXP).filter(isO).map((q, i) => uniq(cleanPat(q, i, R))); s.pats = list(o.pats); if (!s.pats.length) s.pats = [cleanPat({ id: 'first', g: 'first', k: 0, bars: 4 }, 0)]; s.park = list(o.park);
  s.loop = s.pats.some(p => p.id === o.loop) ? o.loop : null;
  for (const l of R) { const t = (o.tracks || {})[l.id] || {}, d = s.tracks[l.id]; Object.assign(d, { v: num(t.v, d.v, 0, l.vars.length - 1) | 0, vol: num(t.vol, d.vol, 0, 1.5), pan: num(t.pan, d.pan, -1, 1), verb: num(t.verb, d.verb, 0, 1), tune: num(t.tune, 0, -24, 24), dec: num(t.dec, 1, .2, 3), tone: num(t.tone, 0, -1, 1), mute: t.mute ? 1 : 0, solo: t.solo ? 1 : 0, bus: t.bus === 'a' || t.bus === 'b' ? t.bus : '', ins: FXR.clean(t.ins), hit: [1, 2, 3, 4, 5, 6].includes(+t.hit) ? +t.hit : 0, tap: SPACES.includes(+t.tap) ? +t.tap : 0, tapn: num(t.tapn, 0, 0, 12) | 0, hold: t.hold === 0 || SPACES.includes(+t.hold) ? +t.hold : -1 }); for (const k in LIMS) d[k] = num(t[k], SHAPE[k], ...LIMS[k]); if (!SPACES.includes(d.dbl)) d.dbl = SHAPE.dbl; }
  const bs = isO(o.buses) ? o.buses : {}; s.buses = { a: cleanBus(bs.a), b: cleanBus(bs.b) }; s.padCols = [2, 3, 4].includes(+o.padCols) ? +o.padCols : 2; s.roll = [0, ...SPACES].includes(+o.roll) ? +o.roll : 12; s.zones = o.zones === 0 ? 0 : 1;
  // a beat saved before there were slots gets one for every voice it uses, in the order the old grid had them
  if (Array.isArray(o.rack)) { s.rack = tidy(o.rack, RB); s.pads = tidy(o.pads, RB); seatAll(s); } else { const on = new Set([...s.pats, ...s.park].flatMap(p => Object.keys(p.hits))); s.rack = R.filter(l => l.own || on.has(l.id)).map(l => l.id).slice(0, MAXR); s.pads = [...s.rack]; if (s.pads.length > 8) s.padCols = s.pads.length > 15 ? 4 : 3; }
  for (const l of [s.rack, s.pads]) while (l.length < SLOTS) l.push('');
  const rp = o.rep || {}; s.rep = { beat: num(rp.beat, 0, 0, 99) | 0, song: num(rp.song, 1, 0, 99) | 0 }; s.share = /^[\w-]{4,40}$/.test(o.share) ? o.share : null;
  const x = o.fx || {}; s.fx = { type: ['room', 'plate', 'spring', 'hall', 'church'].includes(x.type) ? x.type : 'hall', size: num(x.size, .45, 0, 1), amt: num(x.amt, .8, 0, 1.5), drive: num(x.drive, .1, 0, 1), glue: num(x.glue, .35, 0, 1), drums: num(x.drums, 1, 0, 1.5), master: num(x.master, .85, 0, 1.2), ins: FXR.clean(x.ins) };
  if (isO(o.duck)) s.duck = cleanDuck(o.duck, RB);
  for (const l of R) { const t = (o.tracks || {})[l.id]; if (t && isO(t.home)) s.tracks[l.id].home = cleanHome(t.home); }   // a drum can have a home note of its own
  if (isO(o.home)) s.home = cleanHome(o.home);   // the note the song rests on, counted up from C, minor or not, how far off A = 440 it's tuned, and whether it was set by hand
  if (o.song && o.song.key) {
    const m = Array.isArray(o.song.map) ? o.song.map.slice(0, 4000).map(Number) : null;
    const dur = num(o.song.dur, 1, .1, 36000);
    s.song = { name: String(o.song.name || 'Song').slice(0, 200), key: String(o.song.key).slice(0, 80), dur, off: num(o.song.off, 0, -60, 36000), vol: num(o.song.vol, .85, 0, 1.5), mute: o.song.mute ? 1 : 0, map: m && m.length > 2 && m.every((t, i) => Number.isFinite(t) && (!i || t > m[i - 1])) ? m : null };
    if (s.song.map && o.song.heard) s.song.heard = 1;   // the bar lines were found by listening, not tapped
    const pins = cleanPins(o.song.pins, dur);
    if (pins.length) s.song.pins = pins;
  }
  return s;
}

let S = fresh();
const ui = { tab: 'beat', zoom: 4, tri: false, say: true, set: 1, brush: 2, bar: 0, setup: false, open: new Set, want: null, follow: true, hold: false, mix: 'vol', lane: 'kick', scope: 'bar', click: false, rec: false, cin: 1, cinp: false, pos: 0, hint: null, pitch: {}, sec: null, nid: null, scale: 'major', low: -12 };
try { const v = localStorage.getItem('drums-say'); if (v !== null) ui.say = v === '1'; const c = /^([012])([01])$/.exec(localStorage.getItem('drums-count') || ''); if (c) { ui.cin = +c[1]; ui.cinp = c[2] === '1'; } } catch (e) {}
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
const reelIn = fetch('porch.wav').then(r => r.ok ? r.arrayBuffer() : null).then(ab => { if (ab && ab.byteLength > 44) SYN.thread(new Int16Array(ab, 44, (ab.byteLength - 44) >> 1)); }).catch(() => {});   // the real drums, spoons and bottles. Until it's in, and if it never comes, those voices play a made-up version
const own = new Map;                                          // sound key -> { rate, pcm }
function even(takes, ref) {                                    // takes should differ in grain and not in loudness, or a steady beat gets a limp. Each is matched to the ones the voice was mixed with
  if (takes.length < 2) return; const pw = takes.map(a => { let e = 0; for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c), n = Math.min(d.length, a.sampleRate * .15 | 0); for (let i = 0; i < n; i++) e += d[i] * d[i]; } return e; }), want = pw.slice(0, ref).reduce((a, b) => a + b, 0) / Math.min(ref, takes.length);
  takes.forEach((a, k) => { const g = clamp(Math.sqrt(want / (pw[k] || 1)), .6, 1.6); if (Math.abs(g - 1) > .01) for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= g; } });
}
function voice(id) {
  const l = lane(id), t = S.tracks[id]; if (!l || !t) return null; const key = [l.own ? strikeKeys(S.own[id]).join(':') : '', t.v, t.tune, t.fine, t.hard, t.grit, !l.own && SYN.taped(l.src || id, t.v) ? SYN.rolling() : '', t.dec, t.att, t.drop, t.pdec, t.part].join(), b = bufs[id], form = { attack: swell(t.att), drop: t.drop, glide: slower(t.pdec), part: t.part, hard: t.hard, grit: t.grit }, tune = t.tune + t.fine / 100; if (b && b.key === key) return b;
  if (l.own) {
    const clips = strikeKeys(S.own[id]).map(k => own.get(k));
    if (clips.some(clip => !clip)) return null;
    const takes = clips.map(clip => {
      const y = SYN.shaped(CLIP.shape(clip.pcm, clip.rate, ctx.sampleRate, { ...t, tune }, stretch), ctx.sampleRate, form);
      const buffer = ctx.createBuffer(1, y.length, ctx.sampleRate);
      buffer.copyToChannel(y, 0);
      return buffer;
    });
    return bufs[id] = { key, takes, n: 0 };
  }
  const takes = [], lay = SYN.rolling() && SYN.layers(l.src || id, t.v), many = SYN.rolling() && SYN.takesOf(l.src || id, t.v, true) || l.takes || 1; for (let i = 0; i < many; i++) { const ch = render(l.src || id, t.v, { sr: ctx.sampleRate, tune, decay: t.dec, seed: i + 1 + (l.syn && !lay ? 10 : 0), ...form }), a = ctx.createBuffer(ch.length, Math.max(...ch.map(c => c.length)), ctx.sampleRate); ch.forEach((c, j) => a.copyToChannel(c, j)); takes.push(a); } if (!lay) even(takes, l.ref || 1);
  return bufs[id] = { key, takes, n: 0, lay };
}
const irs = {};
function ir() { const k = S.fx.type + S.fx.size.toFixed(2); if (irs.k !== k) { const c = impulse(S.fx.type, S.fx.size, ctx.sampleRate), b = ctx.createBuffer(2, c[0].length, ctx.sampleRate); b.copyToChannel(c[0], 0); b.copyToChannel(c[1], 1); irs.k = k; irs.b = b; } return irs.b; }
function curve(k) { if (k < .01) return null; const n = 1025, c = new Float32Array(n), g = 1 + k * 7; for (let i = 0; i < n; i++) { const x = i / 512 - 1; c[i] = Math.tanh(x * g) / Math.tanh(g) * (1 - k * .35) ; } return c; }

const SOFT = Float32Array.from({ length: 4097 }, (_, i) => { const x = (i / 2048 - 1) * 2, a = Math.abs(x); return a < .78 ? x : Math.sign(x) * (.78 + .2 * Math.tanh((a - .78) / .2)); });   // rounds off peaks instead of clipping
function applyVoiceTone(filter, tone, set, id) {              // each instrument has its own dark and bright, from synth.js
  const l = lane(id), [low, kind, at, up] = l && !l.own && SYN.toneOf(l.src || id) || [400, 'highshelf', 2600, 14]; filter.Q.value = .8;
  if (tone < -.01) { filter.type = 'lowpass'; set(filter.frequency, 18000 * Math.pow(low / 18000, -tone)); }
  else { filter.type = kind; set(filter.frequency, at); set(filter.gain, Math.max(0, tone) * up); }
}
// Moves a setting over 30 ms so it doesn't click. It's a ramp with an end time, so a voice that has been silent since the change is already there when it's next hit.
function glide(p, v, c) { if (p.to === v) return; p.to = v; const t = c.currentTime; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(v, t + .03); }
// ---------- ducking: one sound steps back when another hits ----------
// A hidden signal jumps from 0 toward 1 when a chosen drum hits, then sinks back. Whatever should dip is turned down by it, so everything dips together, live and in the finished track.
function cleanDuck(o, ok) { return { on: o.on ? 1 : 0, what: ['song', 'drums', 'both'].includes(o.what) ? o.what : 'song', low: o.low ? 1 : 0, dip: num(o.dip, 8, 1, 24), fall: num(o.fall, 4, 1, 80), rise: num(o.rise, 260, 40, 1500), by: [...new Set((Array.isArray(o.by) ? o.by : []).filter(id => typeof id === 'string' && Object.hasOwn(ok, id)))].slice(0, MAXR) }; }
const duckOn = () => !!(S.duck && S.duck.on), ducksDrums = () => duckOn() && S.duck.what !== 'song', ducksSong = () => duckOn() && S.duck.what !== 'drums', dipTo = db => Math.pow(10, -db / 20);
const pushesDuck = id => { const T = S.tracks[id]; return duckOn() && S.duck.by.includes(id) && !T.mute && (!!T.solo || !anySolo()) && !(T.bus && S.buses[T.bus].mute); }, duckBy = lv => lv === 1 ? .5 : 1;   // a drum you can't hear pushes nothing. A soft hit pushes half as hard
const dipAt = (e, s) => { const p = Math.min(s, e.t + e.hold), v = e.k + (e.v - e.k) * Math.exp(-(p - e.t) / e.a); return s <= p ? v : v * Math.exp(-(s - p) / e.r); };   // how far down it is at time s, if e was the last hit
function dipStep(p, t, w) { const D = S.duck, e = { t, w, a: D.fall / 4500, hold: D.fall / 1000 + .012, r: D.rise / 3000 }; return dipJoin(p, e); }
function dipJoin(p, e) { e.v = p ? dipAt(p, e.t) : 0; e.k = Math.max(e.w, e.v, p && e.t < p.t + p.hold ? p.k : 0); return e; }   // a soft hit close behind a hard one never lets go early
function dipper(c) {
  const out = c.createConstantSource(), L = []; out.offset.value = 0; out.start();
  return { out, push(t, w) {
    let i = L.length; while (i && L[i - 1].t > t) i--; L.splice(i, 0, dipStep(L[i - 1], t, w)); const o = out.offset; o.cancelScheduledValues(t);
    for (let j = i; j < L.length; j++) { const e = j > i ? dipJoin(L[j - 1], L[j]) : L[j], n = L[j + 1]; o.setTargetAtTime(e.k, e.t, e.a); if (!n || n.t > e.t + e.hold) o.setTargetAtTime(0, e.t + e.hold, e.r); }
    if (L.length > 400) L.splice(0, 200);
  } };
}
function graph(c) {                                           // same mixer for live sound and for export
  const G = { c, t: {}, v: {}, open: {} }, gain = v => { const g = c.createGain(); g.gain.value = v === undefined ? 1 : v; return g; };
  G.master = gain(); G.lim = c.createDynamicsCompressor(); G.lim.threshold.value = -2; G.lim.knee.value = 0; G.lim.ratio.value = 20; G.lim.attack.value = .002; G.lim.release.value = .12; G.master.connect(G.lim); G.half = gain(.5); G.clip = c.createWaveShaper(); G.clip.curve = SOFT; G.lim.connect(G.half); G.half.connect(G.clip); G.clip.connect(c.destination);
  G.out = gain(); G.out.connect(G.master); G.glue = c.createDynamicsCompressor(); G.glue.knee.value = 8; G.glue.attack.value = .012; G.glue.release.value = .16; G.glue.connect(G.out);
  G.drive = c.createWaveShaper(); G.drive.connect(G.glue); G.bus = gain();
  G.vin = gain(); G.conv = c.createConvolver(); G.vout = gain(); G.vd = c.createDelay(.1); G.vd.delayTime.value = .006; G.vin.connect(G.conv); G.conv.connect(G.vout); G.vout.connect(G.vd); G.vd.connect(G.out);
  G.song = gain(); G.sd = c.createDelay(.1); G.sd.delayTime.value = .006; G.song.connect(G.sd); G.sd.connect(G.master);   // song waits 6 ms so it stays level with the drum bus
  G.clk = gain(.5); G.clk.connect(G.sd);
  G.all = FXR.chain(c); G.bus.connect(G.all.in); G.all.out.connect(G.drive);
  // Ducking is only wired in once a beat uses it. The recording goes by way of a volume, or a low shelf if just its low end dips.
  G.ducks = () => { if (G.dip) return; G.dip = dipper(c); G.dS = gain(0); G.dL = gain(0); G.dT = gain(0); G.sg = gain(); G.sl = c.createBiquadFilter(); G.sl.type = 'lowshelf'; G.sl.frequency.value = 220; G.sl.gain.value = 0; for (const g of [G.dS, G.dL, G.dT]) G.dip.out.connect(g); G.dS.connect(G.sg.gain); G.dL.connect(G.sl.gain); G.sg.connect(G.sd); G.sl.connect(G.sd); };
  G.b = {}; for (const k of ['a', 'b']) { const b = G.b[k] = { fx: FXR.chain(c), vol: gain(0), send: gain(0) }; b.fx.out.connect(b.vol); b.vol.connect(G.bus); b.vol.connect(b.send); b.send.connect(G.vin); }
  // one voice: tone, its own effects, volume, pan, then straight to the drums or by way of a bus
  const strip = (l, now) => { const s = S.tracks[l.id], t = G.t[l.id], set = (p, v) => now ? (p.value = v) : glide(p, v, c), any = anySolo(); set(t.vol.gain, s.mute || (any && !s.solo) ? 0 : s.vol * s.vol * 1.25); set(t.send.gain, s.bus && S.buses[s.bus].mute ? 0 : s.verb * s.verb * 1.6); if (t.pan) set(t.pan.pan, s.pan);
    const dk = ducksDrums() && !S.duck.by.includes(l.id) ? 1 : 0; if (dk && !t.dg) { G.ducks(); t.dg = gain(0); G.dT.connect(t.dg); t.dg.connect(t.dk.gain); } if (t.dg) set(t.dg.gain, dk);
    applyVoiceTone(t.f, s.tone, set, l.id); t.fx.set(s.ins, quarter(), now); const to = s.bus ? G.b[s.bus].fx.in : G.bus; if (t.to !== to) { if (t.to) t.o.disconnect(t.to); t.o.connect(to); t.to = to; } };
  G.track = id => { if (G.t[id]) return G.t[id]; const t = G.t[id] = { in: gain(1), f: c.createBiquadFilter(), fx: FXR.chain(c), vol: gain(0), dk: gain(), send: gain(0) }; t.in.connect(t.f); t.f.connect(t.fx.in); t.fx.out.connect(t.vol); t.vol.connect(t.dk); t.o = t.dk; if (c.createStereoPanner) { t.pan = c.createStereoPanner(); t.dk.connect(t.pan); t.o = t.pan; } t.o.connect(t.send); t.send.connect(G.vin); strip(lane(id), true); return t; };
  G.apply = now => {
    const set = (p, v) => now ? (p.value = v) : glide(p, v, c), D = S.duck, via = ducksSong() ? D.low ? 'low' : 'all' : ''; if (duckOn()) G.ducks();
    if (G.dip) { const d = duckOn() ? D.dip : 0; set(G.dS.gain, dipTo(d) - 1); set(G.dL.gain, -d); set(G.dT.gain, ducksDrums() ? dipTo(d) - 1 : 0); if ((G.via || '') !== via) { G.song.disconnect(); G.song.connect(via === 'low' ? G.sl : via ? G.sg : G.sd); G.via = via; } }
    for (const id in G.t) if (!lane(id)) { const t = G.t[id]; t.vol.gain.value = 0; t.fx.kill(); try { t.o.disconnect(); if (t.dg) G.dT.disconnect(t.dg); } catch (e) {} delete G.t[id]; }   // its voice was deleted
    for (const l of LANES()) if (G.t[l.id]) strip(l, now);
    for (const k of ['a', 'b']) { const b = S.buses[k]; G.b[k].fx.set(b.ins, quarter(), now); set(G.b[k].vol.gain, b.mute ? 0 : b.vol * b.vol); set(G.b[k].send.gain, b.verb * b.verb * 1.6); } G.all.set(S.fx.ins, quarter(), now);
    const x = S.fx; set(G.vout.gain, x.amt * 1.5); set(G.out.gain, x.drums); set(G.master.gain, x.master); const dk = x.drive.toFixed(2); if (G.dk !== dk) { G.dk = dk; G.drive.curve = curve(x.drive); }
    set(G.glue.threshold, -x.glue * 30); set(G.glue.ratio, 1 + x.glue * 5); const b = ir(); if (G.conv.buffer !== b) G.conv.buffer = b;
    set(G.song.gain, S.song && !S.song.mute ? S.song.vol * S.song.vol * 1.2 : 0);
  };
  return G;
}
const quarter = () => 60 / (S.bpm * speed()) * 16 / beat();     // a 1/4 note in seconds, for effects that keep time
const ownLag = id => FXR.lag(S.tracks[id].ins), fxLag = id => ownLag(id) + (S.tracks[id].bus ? FXR.lag(S.buses[S.tracks[id].bus].ins) : 0) + FXR.lag(S.fx.ins);   // a compressor makes a voice late, so its hits leave early by the same amount
const ringOut = () => { const q = quarter(); return Math.max(0, ...rack().map(l => FXR.tail(S.tracks[l.id].ins, q)), FXR.tail(S.buses.a.ins, q), FXR.tail(S.buses.b.ins, q), FXR.tail(S.fx.ins, q)); };   // how long the echoes carry on after the last hit
const hatOf = id => { const l = lane(id); return /^(chat|phat|ohat)(2?)$/.exec(l && l.src || id); };
const NORMAL = .72, loudness = (t, lv) => lv === 4 ? .85 : NORMAL * (lv === 1 ? t.soft : lv === 3 ? t.acc : 1);
// A double is two strokes from one hit and a quad is four, evenly spaced in time with the beat.
const BURSTS = { 5: 2, 6: 4 }, loud1 = lv => lv === 3 || lv === 4, burstGap = id => S.tracks[id].dbl / 48 * quarter(), strokesAt = (id, lv) => Array.from({ length: BURSTS[lv] || 1 }, (_, k) => k * burstGap(id));
function burst(id, lv) {                                       // [how long after the first, how hard]. The second foot is a little weaker. Drums whose rolls trail off do it here too
  const n = BURSTS[lv], F = S.rollFeel, f = Math.min(1, F / .6), gap = burstGap(id), shaped = F && rollShape(id) !== 3 && S.tracks[id].fade > 0;
  return strokesAt(id, lv).map((dt, k) => F ? [k ? dt + clamp(bell1() * gap * .02 * f, -.006, .006) : 0, (shaped ? swellOf(id, { k, len: n, gap }, F) : 1 - f * (k % 2 ? .13 : k ? .05 : 0)) * (1 + .03 * f * bell1())] : [dt, 1]);
}
const brushOf = id => S.tracks[id] && S.tracks[id].hit || ui.brush;   // the strength a new hit gets: the voice's own, or else the one picked under the grid
// Resolve take, pitch and velocity once per strike. Offline stems keep these choices until every lane is written.
function strikes(id, t, lv, pitch, loose, now, counters, emit, push = 1) {
  if (BURSTS[lv]) { const kick = kin(lane(id)) === 'kick'; let ok = true; for (const [dt, p] of burst(id, lv)) ok = strikes(id, t + dt, 2, pitch, loose, now, counters, x => emit(dt ? { ...x, more: 1, tight: kick } : x), push * p) && ok; return ok; }
  const b = voice(id), L = lane(id);
  if (!b || !b.takes.length) return false;
  const start = Math.max(now, t - (L.pre || 0) - (counters ? F.wet ? ownLag(id) : 0 : fxLag(id)));
  const T = S.tracks[id], feel = L.own ? null : SYN.touchOf(L.src || id, T.v), q1 = b.lay ? .4 : 1, tint = k => feel ? { f: feel[0], db: q1 * (k < 0 ? feel[1] * Math.min(1.4, -k) : feel[2] * Math.min(1.6, k)) } : null;   // harder is brighter, softer is duller. A drum recorded soft and hard has most of that in it already
  function add(time, level, variation, colour) {
    const take = counters ? (counters[id] || 0) : b.n;
    const w = !b.lay ? 0 : level < NORMAL * .66 ? 1 : level > NORMAL * 1.22 && b.lay[2] ? 2 : 0, from = w ? w > 1 ? b.lay[0] + b.lay[1] : b.lay[0] : 0, many = b.lay ? b.lay[w] : b.takes.length;   // recorded drums have soft strokes and hard ones of their own
    const on = 1 + (push !== 1 && many > 2 ? Math.floor(Math.random() * (many - 1)) : 0);   // in a roll the takes come in no set order, but never the same one twice running
    if (counters) counters[id] = take + on;
    else b.n += on;
    emit({ time, buffer: b.takes[from + take % many],
      rate: Math.pow(2, pitch / 12) * (1 + (Math.random() - .5) * .016 * variation + (push === 1 ? 0 : (push - 1) * .02 + (Math.random() - .5) * (many < 2 ? .014 : .007))),
      gain: level * (1 + (Math.random() - .5) * .5 * variation), tint: colour });
  }
  if (lv === 4) add(Math.max(now, start - T.gap), .85 * T.lead, 0, tint(-(1 - T.lead) / .6));
  const own1 = lv === 1 ? tint(-(1 - T.soft) / .53) : lv === 3 ? tint((T.acc - 1) / .53) : null, more1 = push === 1 ? null : tint((push - 1) / .53) || { f: 2500, db: clamp((push - 1) * 9, -4, 3) };
  add(start, Math.min(1.6, loudness(T, lv) * push), loose, own1 && more1 ? { f: own1.f, db: own1.db + more1.db } : own1 || more1);
  return true;
}
function hit(G, id, t, lv, pitch = 0, loose = 0, push = 1) {
  const c = G.c, now = c === ctx ? c.currentTime : 0;
  if (strikes(id, t, lv, pitch, loose, now, null, note => soundStrike(G, id, note), push) && pushesDuck(id)) { G.ducks(); for (const dt of strokesAt(id, lv)) G.dip.push(Math.max(now, t + dt), duckBy(lv)); }
}
function shade(c, q) { if (!q || Math.abs(q.db) < .2) return null; const b = c.createBiquadFilter(); b.type = 'highshelf'; b.frequency.value = q.f; b.gain.value = q.db; return b; }
function soundStrike(G, id, note) {
  const c = G.c, L = lane(id), t = note.time;
  const s = c.createBufferSource(), g = c.createGain();
  s.buffer = note.buffer; s.playbackRate.value = note.rate; g.gain.value = note.gain;
  s.connect(g); const to = G.track(id).in, tone = shade(c, note.tint); if (tone) { g.connect(tone); tone.connect(to); } else g.connect(to); s.start(t); const V = G.v[id] || (G.v[id] = []); for (const [os, og, ot, on] of V) if (L.mono || note.tight && ot <= t + .012 || on.tight && Math.abs(ot - t) < .012) { og.gain.setTargetAtTime(0, t, .012); try { os.stop(t + .12); } catch (e) {} } V.push([s, g, t, note]);   // one note at a time: the new one ends the last, the way a bass string does. So does each kick of a double, or the low end piles up
  if (V.length > 14) { const [os, og] = V.shift(); og.gain.setTargetAtTime(0, t, .03); try { os.stop(t + .2); } catch (e) {} }
  const hat = hatOf(id); if (hat) { const o = G.open[hat[2]]; if (o) o.gain.setTargetAtTime(0, t, .012); G.open[hat[2]] = hat[1] === 'ohat' ? g : null; }   // a closed or pedal hat cuts off the open hat of its own pair
  s.onended = () => { g.disconnect(); if (tone) tone.disconnect(); const i = V.findIndex(x => x[0] === s); if (i >= 0) V.splice(i, 1); if (hat && G.open[hat[2]] === g) G.open[hat[2]] = null; };
}
let ckb; function tick1(G, t, hi) { if (!ckb) { ckb = ctx.createBuffer(1, 1800, ctx.sampleRate); const d = ckb.getChannelData(0); for (let i = 0; i < 1800; i++) d[i] = Math.sin(i * .16) * Math.exp(-i / 260); } const s = G.c.createBufferSource(), g = G.c.createGain(); s.buffer = ckb; s.playbackRate.value = hi ? 1.5 : 1; g.gain.value = hi ? 1 : .6; s.connect(g); g.connect(G.clk); s.start(t); return s; }

// ---------- where things fall in time ----------
const when = (s, o) => o ? s + o / 3 : warp(s);                // fractional triplet positions bypass the swing warp
function warp(s) { const pr = S.swon * 2, h = S.swon, sp = pr * S.swing / 100, p = s % pr, b = s - p; return b + (p < h ? p * sp / h : sp + (p - h) * (pr - sp) / h); }
function median(a) { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 1; }
// Pins store absolute recording times. Keep the original tap map so removing a pin
// restores its feel, and preserve the relative tap intervals between fixed points.
function cleanPins(pins, duration) {
  if (!Array.isArray(pins)) return [];
  const valid = pins.slice(0, 4000).filter(p => p && Number.isInteger(p.bar) && p.bar >= 0 && p.bar < 4000 &&
    Number.isFinite(p.time) && p.time >= 0 && p.time <= duration).sort((a, b) => a.bar - b.bar);
  const result = [];
  for (const {bar, time} of valid) {
    const last = result[result.length - 1];
    if (!last || (bar > last.bar && time > last.time)) result.push({bar, time});
  }
  return result;
}
let cachedTapMap, cachedTapDuration;
function mapDur() {
  const map = S.song.map;
  if (map !== cachedTapMap) {
    cachedTapMap = map;
    cachedTapDuration = median(map.slice(1).map((t, i) => t - map[i]));
  }
  return cachedTapDuration;
}
let pinGridCache;
function songGrid() {
  const {map, off, pins} = S.song;
  const tail = map ? mapDur() : barDur();
  if (!pins || !pins.length) return {times: map, start: map ? map[0] : off, tail};
  const cache = pinGridCache;
  if (cache && cache.pins === pins && cache.map === map && cache.off === off && cache.tail === tail) return cache;
  const base = i => !map ? off + i * tail : i < map.length ? map[i] : map[map.length - 1] + (i - map.length + 1) * tail;
  const first = pins[0], last = pins[pins.length - 1];
  // Bar 1 retains its original start unless the first fixed point would cross it.
  const points = first.bar === 0 ? pins : [{bar: 0, time: Math.min(base(0), first.time - first.bar * .001)}, ...pins];
  const count = Math.max(last.bar + 1, map ? map.length : 1);
  const times = new Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    while (points[j + 1] && i >= points[j + 1].bar) j++;
    const left = points[j], right = points[j + 1];
    const elapsed = base(i) - base(left.bar);
    times[i] = right ? left.time + elapsed / (base(right.bar) - base(left.bar)) * (right.time - left.time) : left.time + elapsed;
  }
  return pinGridCache = {pins, map, off, tail, times, start: times[0]};
}
function barF(i) {
  if (!hasSong()) return i * barDur();
  const {times, start, tail} = songGrid();
  if (!times || i < 0) return start + i * tail;
  const last = times.length - 1;
  return i <= last ? times[i] : times[last] + (i - last) * tail;
}
function barAt(f) {
  if (!hasSong()) return Math.floor(f / barDur() + 1e-9);
  const {times, start, tail} = songGrid();
  if (!times || f < start) return Math.floor((f - start) / tail + 1e-9);
  const last = times.length - 1;
  if (f >= times[last]) return last + Math.floor((f - times[last]) / tail + 1e-9);
  let a = 0, b = last;
  while (b - a > 1) { const c = (a + b) >> 1; if (times[c] <= f) a = c; else b = c; }
  return a;
}
let LY = { k: null }; function lay() { const k = S.pats.map(p => p.bars).join(); if (LY.k !== k) { const st = [], at = []; S.pats.forEach((p, i) => { st.push(at.length); for (let b = 0; b < p.bars; b++) at.push([i, b]); }); LY = { k, st, at, n: at.length }; } return LY; }   // which section and which of its bars each bar of the song is
const nbars = () => lay().n, recBars = () => hasSong() ? clamp(barAt(audio.buf.duration - .15) + 1, 1, 4000) : 0, endF = () => hasSong() ? Math.max(audio.buf.duration, barF(nbars())) : barF(nbars());
const patAt = i => i >= 0 && i < nbars() ? lay().at[i][0] : -1, pageAt = i => i >= 0 && i < nbars() ? lay().at[i][1] : 0;
const blocks = () => S.pats.map((p, i) => ({ p: i, a: lay().st[i], len: p.bars })), cur = () => Math.max(0, patAt(clamp(ui.bar, 0, nbars() - 1)));
function loopBars() { const i = S.loop ? S.pats.findIndex(p => p.id === S.loop) : -1; return i < 0 ? null : [lay().st[i], lay().st[i] + S.pats[i].bars]; }

// ---------- sequencer ----------
let justPlayed = new WeakMap(), padTakeLast = null;
const E = { on: false, log: [], segments: [] }, LOOK = .13; let G = null;
// Rolls, the way a person plays them. Two hands take turns, and one is a little weaker and later. Strokes lean on the beat, start light and build, and wander.
// Past about 15 a second one hand after the other can't keep up, so each hand bounces its stick and the second bounce is softer and comes early.
// A roll also has a shape. Drums and tambourines land the first stroke hard and the rest trail away, as a stick left to bounce does. Kicks, hats, cymbals and shakers stay level. Any of them can be changed in its options.
const TRAILS = ['snare', 'htom', 'ltom', 'tamb', 'funeral', 'hand', 'udu', 'cajon', 'conga', 'frame', 'stomp', 'rim'];
const rollShape = id => { const t = S.tracks[id], l = lane(id); return t && t.trail || (TRAILS.includes(kin(l)) ? 1 : 3); };   // 1 trails off, 2 builds up, 3 stays level
const opening = (id, lv) => S.rollFeel && rollShape(id) !== 3 ? swellOf(id, { k: 0, gap: .1, loud: loud1(lv) }, S.rollFeel) : 1;   // the touch that starts a roll is its first stroke
function swellOf(id, r, F) {                                   // how hard stroke r.k of r.len lands, with 1 an ordinary hit. A pad held down has no r.len, so it goes by how long it's been
  const D = S.tracks[id].fade * Math.min(1, F / .6), lo = Math.max(.14, 1 - .95 * D), top = 1 + (r.loud ? .1 : .5) * D, k = r.k, build = rollShape(id) === 2, x = r.len ? r.len > 1 ? k / (r.len - 1) : 0 : 1 - Math.exp(-k * r.gap / .7);
  if (build) return lo + (top - lo) * Math.pow(x, 1.3); if (!k) return top;
  const a = 1 - .35 * D, y = !r.len ? 1 - Math.exp(-(k - 1) * r.gap / Math.max(.28, r.gap * 1.6)) : r.len > 2 ? Math.pow((k - 1) / (r.len - 2), .85) : .4; return a * Math.pow(lo / a, y);
}
const bell1 = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(6.2832 * Math.random()), PLAYED = {}, HELD = {};   // what each pair of hands was last doing: the beat's own, and yours on the pads
function stroke(hands, id, t, r) {                            // r: gap, seconds between strokes. beat, 2 on a beat and 1 halfway. exact, whether the timing is the machine's to loosen. k and len, which stroke of how many. loud, if it's an accent already
  const F = S.rollFeel; if (!F) return [0, 1]; let m = hands[id]; if (!m || t < m.t || t - m.t > Math.max(.3, r.gap * 2.6)) m = hands[id] = { n: 0, drift: bell1() * .5, arm: bell1() * .5 };
  const shaped = r.k >= 0 && rollShape(id) !== 3 && S.tracks[id].fade > 0; m.drift = m.drift * .8 + bell1() * .6; m.arm = m.arm * .82 + bell1() * .57; const bounces = r.gap < .068, left = (bounces ? m.n >> 1 : m.n) & 1, second = bounces && m.n & 1, quick = clamp((.2 - r.gap) / .1, .35, 1);   // slow triplets are played with more care than fast ones
  const push = shaped ? swellOf(id, r, F) * (1 + F * (r.k ? (r.beat === 2 ? .16 : r.beat ? .05 : 0) - (left ? .14 : 0) - (second ? .2 : 0) + .08 * m.arm + .07 * bell1() : .04 * bell1())) : 1 + F * (.06 + (r.beat === 2 ? .3 : r.beat ? .1 : 0) - (left ? .25 : 0) - (second ? .3 : 0) - .34 * Math.exp(-m.n / 2) + .12 * m.arm + .08 * bell1()) * (.7 + .3 * quick);
  const late = F * r.gap * (.035 * m.drift + .03 * bell1() + (left ? .045 : 0) - (second ? .07 : 0)); m.n++; m.t = t; return [r.exact ? clamp(late, -.014, .014) : 0, shaped ? clamp(push, .1, 1.45) : clamp(push, .4, 1.4)];
}
const rolled = n => !!(n.tap && n.tap[4] & 2);
function markRolls(list, sec, N, B, next) {                         // one voice's notes in a bar, in order. Three or more a 1/16 triplet apart or closer are a roll. So is anything you rolled on a pad, however slow
  const near = (a, b) => { const g = b.ph - a.ph; return g > .2 && (g <= 2.84 || rolled(a) && rolled(b) && g * sec < .6 || !!(a.tap && a.tap[4] & 1) && g * sec < .11); };
  for (let i = 0, j; i < list.length; i = j + 1) {
    j = i; while (j + 1 < list.length && near(list[j], list[j + 1])) j++; const n = j - i + 1; if (n < 2 || n === 2 && !rolled(list[i]) && list[i].ph > 2.84 && list[j].ph < N - 2.84) continue;   // a roll that spills over the bar line counts on both sides
    for (let k = i; k <= j; k++) { const x = list[k], at = ((x.ph + .3) % B) - .3; x.roll = { gap: (k < j ? list[k + 1].ph - x.ph : x.ph - list[k - 1].ph) * sec, beat: at < .3 ? 2 : Math.abs(at - B / 2) < .3 ? 1 : 0, exact: x.exact }; }
    if (!next || rollShape(list[i].id) === 3) continue;
    // Its shape runs over the whole roll, past a bar line if need be. An accent partway through starts it again.
    const run = list.slice(i, j + 1); let at = 0;
    for (let d = -1, more = i === 0; more && d > -MAXL; d--) { const L = next(d); let q = L.length; while (q && near(L[q - 1], run[0])) { run.unshift(L[--q]); at++; } more = L.length > 0 && !q; }
    for (let d = 1, more = j === list.length - 1; more && d < MAXL; d++) { const L = next(d); let q = 0; while (q < L.length && near(run[run.length - 1], L[q])) run.push(L[q++]); more = L.length > 0 && q === L.length; }
    for (let a = 0, b; a < run.length; a = b) { b = a + 1; while (b < run.length && !(loud1(run[b].h[0]) && !loud1(run[b - 1].h[0]))) b++; const n = b - a, pick = n < 3 && b < run.length; for (let k = a; k < b; k++) { const o = run[k].roll; if (k >= at && k <= at + j - i && o) { if (!pick) { o.k = k - a; o.len = n; } o.loud = loud1(run[k].h[0]); } } }   // one or two light strokes just ahead of an accent lead into it, and aren't a roll of their own
  }
}
const played = (note, t, hands) => { const a = note.roll ? stroke(hands, note.id, t, note.roll) : [0, 1]; if (note.vary) a[1] *= note.vary; return a; };
// This event list is shared by the live transport, finished track and stem export.
const AHEAD = 8, fromTop = n => n.early && n.time < 0 && n.time + n.early >= 0 ? 0 : n.time;   // in 1/64 notes. Nothing sounds before the recording starts, so there an early beat 1 waits for it
function barNotes(bar) {
  const p = patAt(bar);
  if (p < 0) return [];
  const notes = [], N = steps(), base = pageAt(bar) * BAR, start = barF(bar), duration = barF(bar + 1) - start;
  const lanes = S.pats[p].hits;
  for (const id in lanes) {
    const own1 = laneNotes(id, lanes[id], base, N, S.pats[p].id); if (S.rollFeel && own1.length > 1) markRolls([...own1].sort((a, b) => a.ph - b.ph), duration / N / speed(), N, beat(), d => { const q = base + d * BAR; return q < 0 || q >= S.pats[p].bars * BAR ? [] : laneNotes(id, lanes[id], q, N, S.pats[p].id).map(x => ({ ...x, ph: x.ph + d * N })).sort((a, b) => a.ph - b.ph); });
    for (const x of own1) { x.time = start + duration * x.ph / N; if (x.tap) x.early = x.ph < 0 ? -duration * x.ph / N : 0; notes.push(x); }
  }
  return notes.sort((a, b) => a.time - b.time);
}
// Vary strength: each hit you recorded gets an amount of its own, harder or softer, and keeps it every time round until you shuffle. The beats lean a little harder. Nothing you recorded is changed.
function varied(key, s, tap) {
  let h = 2166136261; for (const c of S.deal + key) h = Math.imul(h ^ c.charCodeAt(0), 16777619); const u = () => { h = Math.imul(h ^ h >>> 15, 2246822519); h = Math.imul(h ^ h >>> 13, 3266489917); return ((h ^= h >>> 16) >>> 0) / 4294967296; }, at = s % beat();
  return clamp(1 + S.vary * ((u() + u() - 1) * .75 + (at ? at * 2 === beat() ? .04 : -.06 : .14)) * (tap[4] & 2 ? .5 : 1), .3, 1.5);
}
function laneNotes(id, cells, base, N, sec) {
  const notes = [];
    for (let s = 0; s < N; s++) {
      const h = cells[base + s];
      if (!h) continue;
      if (!h[3]) {
        notes.push({ id, h, ph: when(s, h[2]), exact: true });
        continue;
      }
      for (const tap of h[3]) {
        const vary = S.vary && varied(`|${sec}|${id}|${base + s}|${h[3].indexOf(tap)}`, s, tap);
        const raw = s + tap[0], third = tap[3], target = third === 3 ? when(s + 1, 0) : when(s, third);
        // A tap just ahead of the bar line belongs to beat 1 of the bar it was reaching for, so beat 1 may
        // sound a little before its bar starts. `early` is how much, and whoever plays the notes looks ahead for it.
        const phase = clamp(raw + (target - raw) * (tap[4] & 1 ? 0 : S.padSnap), s ? 0 : -AHEAD, N - .000001);
        notes.push({ id, h: [tap[1], tap[2]], tap, vary, ph: phase, exact: !!(tap[4] & 2) || !tap[4] && Math.abs(phase - target) < .05 });
      }
    }
  return notes;
}
function seg(T, f) { // start the song file at file time f, at clock time T
  if (E.src) { try { E.srcg.gain.setTargetAtTime(0, T, .004); E.src.stop(T + .03); } catch (e) {} E.src = null; }
  E.T = T; E.f0 = E.nf = f; E.r = speed();
  E.segments.push({ clock: T, file: f, rate: E.r, pass: E.pass });
  if (E.segments.length > 8) E.segments.shift();
  if (hasSong() && f < audio.buf.duration - .01) { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = E.r === 1 ? audio.buf : audio.st.buf; s.connect(g); g.connect(G.song); s.start(T, f / E.r); E.src = s; E.srcg = g; }
}
const fileAt = t => E.f0 + (t - E.T) * E.r;
function range(a, b, L, back, lim) {                          // back is the bar that comes round again at lim, or -1
  const n = L ? L[1] : Math.max(nbars(), recBars()), N = steps(), clockAt = f => E.T + (f - E.f0) / E.r, first = E.fresh; E.fresh = false;
  const sound = (note, t) => {
    if (note.tap && justPlayed.get(note.tap) === E.pass) return;
    const [late, push] = played(note, t, PLAYED); hit(G, note.id, t + late + Math.random() * S.human * .014, note.h[0], note.h[1], S.human, push);
    if (!S.tracks[note.id].mute) E.log.push({ t, h: [note.id], n: note.h[1] });
  };
  for (let i = Math.max(0, barAt(a)); i < n; i++) {
    const start = barF(i), duration = barF(i + 1) - start;
    if (start - duration * AHEAD / N >= b) break;
    for (const note of barNotes(i)) {
      const time = first && note.early && note.time < a && start >= a - .003 ? a : note.time;   // starting right on this bar: its early beat 1 comes in with Play
      if (time >= a && time < b) sound(note, clockAt(time));
    }
    if (ui.click) for (const s of beats()) {
      const f = start + duration * when(s, 0) / N;
      if (f >= a && f < b) tick1(G, clockAt(f), s === 0);
    }
  }
  if (back >= 0) for (const note of barNotes(back)) if (note.early && lim - note.early >= a && lim - note.early < b) sound(note, clockAt(lim - note.early));
  if (E.log.length > 800) E.log.splice(0, E.log.length - 400);
}
function pump() {
  if (!E.on) return; const now = ctx.currentTime, end = now + LOOK;
  for (let guard = 0; guard < 8; guard++) {
    const Q = !E.tap && !E.take && !E.all && segOn() ? segSpan() : null, L = E.tap || E.take || Q ? null : loopBars(), lim = Q ? Q.to : L ? barF(L[1]) : endF(), from = Q ? Q.from : L ? Math.max(0, barF(L[0])) : 0, to = E.f0 + (end - E.T) * E.r, x = Math.min(to, lim), reps = E.take || Q ? 0 : L ? S.rep.beat : S.rep.song;
    const top = L ? L[0] : 0, back = (!reps || E.pass < reps) && Math.abs(lim - barF(L ? L[1] : nbars())) < 1e-6 && Math.abs(from - barF(top)) < 1e-6 ? top : -1;
    if (x > E.nf) { if (!E.tap) range(E.nf, x, L, back, lim); E.nf = x; }
    if (to < lim || lim - from < .1) return; const at = E.T + (lim - E.f0) / E.r;
    if (!E.tap && (!reps || E.pass < reps)) { E.pass++; seg(Math.max(now, at), from); continue; }
    if (now > at + .25) { stop(); ui.pos = from; if (ui.follow && !ui.hold) goBar(L ? L[0] : 0); mark(); paintPos(); } return;
  }
}
let timer = 0, quiet = null;
async function unlock() {
  try { if (navigator.audioSession) navigator.audioSession.type = K.on || K.wait ? 'play-and-record' : 'playback'; else if (!quiet) { const n = 8000, b = new Uint8Array(44 + n), d = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, i) => b[o + i] = c.charCodeAt(0)); w(0, 'RIFF'); d.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); w(36, 'data'); d.setUint32(40, n, true); b.fill(128, 44); quiet = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); quiet.loop = true; quiet.setAttribute('playsinline', ''); } if (quiet) quiet.play().catch(() => {}); } catch (e) {}
  if (ctx.state !== 'running') { const ok = await Promise.race([ctx.resume().then(() => true, () => false), new Promise(r => setTimeout(r, 1500, false))]); if (!ok && ctx.state !== 'running') { toast('Sound is blocked. Tap Play again.'); return false; } }
  return true;
}
function ready() { if (!G) { G = graph(ctx); G.apply(true); } return G; }
function startAt() {                                         // from the paused spot if it's on screen, otherwise from the first bar in view
  if (segOn()) return segSpan().from; const L = loopBars(); let f = ui.pos; if (ui.tab === 'beat' && !$('d-map').open) { const x = xOf(f), sl = $('gs').scrollLeft; if (x < sl - 2 || x > sl + view()) { const b = Math.min(nbars() - 1, Math.round(sl / bw())); f = b ? Math.max(0, barF(b)) : 0; } }
  if (L && (f < barF(L[0]) - .01 || f >= barF(L[1]) - .05)) f = Math.max(0, barF(L[0])); return f >= endF() - .05 ? 0 : f;
}
// A count-in: n bars of clicks that end on the first beat of the bar you're starting from. Where a recording has some sound before bar 1, it plays under the last of the clicks.
function countIn(f, n, t0) {
  const b = Math.max(0, barAt(f + .02)), at = barF(b), r = speed(), d = (barF(b + 1) - at) / r, from = b || at <= 0 ? Math.max(0, at) : Math.min(f, at), lead = (at - from) / r, T = t0 + Math.max(0, n * d - lead), dn = T + lead, c = { n, dn, list: [], src: [] };
  for (let k = 0; k < n; k++) beats().forEach((s, i) => { const t = dn - (n - k - s / steps()) * d; if (t < t0 - .001) return; c.list.push([t, i + 1]); c.src.push(tick1(G, t, !i)); }); E.cin = c; E.dn = dn; E.db = b; return [T, from];
}
const counting = () => !!E.cin && heard() < E.cin.dn;
function drawCount(t) {                                       // the big number, while the clicks go by
  const c = E.cin, el = $(E.take ? 'tkc' : 'cnt'); if (!c || !el) return; if (t >= c.dn) { E.cin = null; el.hidden = true; return; } let n = 0, k = -1; c.list.forEach(([at, v], i) => { if (at <= t + .01) { n = v; k = i; } });
  if (el.k === c && el.i === k) return; el.k = c; el.i = k; el.hidden = !n; el.innerHTML = n ? `<b>${n}</b>` : '';
}
async function play(o = {}) {
  if (FT.on) freeOff(true); if (HEAR.on) hearStop(); if (o.at !== undefined && !o.tap && !o.take && !o.all) segFree(o.at);
  if (R.on || R.wait) recStop(); ready(); if (!await unlock()) return; let f = o.tap ? 0 : o.at !== undefined ? o.at : E.on ? (halt(), ui.pos) : startAt(); halt(); E.on = true; E.log = []; E.segments = []; seen = null; justPlayed = new WeakMap(); E.tap = !!o.tap; E.take = !!o.take; E.all = !!o.all; E.pass = 1; E.fresh = true; if (!o.keep) ui.hold = false; let T = ctx.currentTime + (o.take ? .3 : .09); E.dn = 0; if (o.count) [T, f] = countIn(f, o.count, T); seg(T, f);
  clearInterval(timer); timer = setInterval(pump, 25); pump(); drawPlay(); cancelAnimationFrame(E.raf); E.raf = requestAnimationFrame(frame);
}
function halt() { padTakeLast = null; if (E.on && !E.tap) ui.pos = clamp(fileAt(Math.max(E.T, heard())), 0, endF()); E.on = false; clearInterval(timer); if (G) for (const id in G.v) for (const [s, , at, n] of G.v[id]) if (n.more && at > ctx.currentTime) try { s.stop(); } catch (e) {} if (E.cin) { for (const s of E.cin.src) try { s.stop(); } catch (e) {} E.cin = null; } $('cnt').hidden = true; if (E.src) { try { E.srcg.gain.setTargetAtTime(0, ctx.currentTime, .006); E.src.stop(ctx.currentTime + .05); } catch (e) {} E.src = null; } }
function stop() { halt(); E.tap = E.take = false; if (ui.rec) tapsOff(); if (quiet) quiet.pause(); drawPlay(); mark(); paintPos(); }
function jump(f, keep) { f = clamp(f, 0, endF()); if (E.on) { const count = counting() ? E.cin.n : 0; halt(); ui.pos = f; play({ at: f, keep, count }); } else { segFree(f); ui.pos = f; mark(); paintPos(); } }
const restart = () => { if (E.on && !E.tap) { const count = counting() ? E.cin.n : 0; halt(); play({ at: ui.pos, keep: true, count }); } };
const go = () => { if (FT.on) freeOff(); else if (E.on) stop(); else { if (ui.cinp && ui.cin) foldUp(); play({ count: ui.cinp ? ui.cin : 0 }); } };
function foldUp() { if (ui.tab !== 'pads' || !(mine.more || ui.setup)) return; mine.more = false; ui.setup = false; drawPads(); drawHead(); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && E.on && ctx.state !== 'running') ctx.resume().catch(() => {}); });

// ---------- worker for the heavy song maths ----------
let wk, jobs = {}, jid = 0;
function job(m, tr) {
  if (wk === undefined) try { wk = new Worker(URL.createObjectURL(new Blob(['const stretch=' + stretch + ';const findTempo=' + findTempo + ';const findKey=' + findKey + ';const hearSong=' + hearSong + ';onmessage=e=>{const m=e.data;if(m.k==="st"){const o=stretch(m.ch,m.sr,m.r);postMessage({id:m.id,o},o.map(x=>x.buffer))}else postMessage({id:m.id,o:m.k==="key"?findKey(m.x,m.sr):m.k==="parts"?{bpm:m.bpm||findTempo(m.x,m.sr).bpm,H:hearSong(m.x,m.sr)}:findTempo(m.x,m.sr)})}'], { type: 'text/javascript' }))); wk.onmessage = e => { jobs[e.data.id](e.data.o); delete jobs[e.data.id]; }; wk.onerror = () => { wk = null; for (const i in jobs) jobs[i](null); jobs = {}; }; } catch (e) { wk = null; }
  if (!wk) return new Promise(r => setTimeout(() => r(m.k === 'st' ? stretch(m.ch, m.sr, m.r) : m.k === 'key' ? findKey(m.x, m.sr) : m.k === 'parts' ? { bpm: m.bpm || findTempo(m.x, m.sr).bpm, H: hearSong(m.x, m.sr) } : findTempo(m.x, m.sr)), 30));
  return new Promise(r => { const id = ++jid; jobs[id] = r; wk.postMessage({ ...m, id }, tr || []); });
}
async function retime() {
  if (!hasSong()) return; const r = S.speed, a = audio; if (r === 1) { a.st = null; restart(); drawSpeed(); return; } if (a.st && a.st.r === r) return;
  a.want = r; drawSpeed('Re-timing the song…'); const ch = []; for (let i = 0; i < Math.min(2, a.buf.numberOfChannels); i++) ch.push(a.buf.getChannelData(i).slice());
  const o = await job({ k: 'st', ch, sr: a.buf.sampleRate, r }, ch.map(c => c.buffer)); if (!o || audio !== a || a.want !== r || S.speed !== r) return;
  const b = ctx.createBuffer(o.length, o[0].length, a.buf.sampleRate); o.forEach((c, i) => b.copyToChannel(c, i)); if (E.on) ui.pos = fileAt(heard()); a.st = { r, buf: b }; restart(); drawSpeed();
}

// ---------- history and drafts ----------
let last = '', undo = [], redo = [], saveT = 0, dirty = false, saved = null;   // saved: the beat as it was last saved, which is what Reset goes back to
function commit(extendPadTake = false) { seatAll(S); const j = JSON.stringify(S); if (j === last) return; if (C.id) undo.push(diff(toTree(S), toTree(JSON.parse(last))) || {}); else if (!extendPadTake || !undo.length) undo.push(last); while (undo.length > (j.length > 3e5 ? Math.max(8, Math.floor(2.4e7 / j.length)) : 80)) undo.shift(); redo = []; last = j; dirty = true; drawHead(); draft(); if (C.id) { push(); sendClips(); } }
function draft() { clearTimeout(saveT); saveT = setTimeout(() => store.put('kv', { id: 'draft', j: last, dirty, pend: unsent() }), 500); }
function step(a, b) { if (!a.length) return; if (C.id) { const t = toTree(S), n = norm(fold(t, a.pop())); b.push(diff(n, t) || {}); S = stateOf(n); last = JSON.stringify(S); after(); draft(); push(); return; } const sp = S.speed, was = S.own; b.push(last); last = a.pop(); S = sane(JSON.parse(last)); tellBook(was, S.own); dirty = true; after(); draft(); if (S.speed !== sp) retime(); }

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
  dirty = false; saved = last; drawBack(); drawHead(); store.put('kv', { id: 'draft', j: last, dirty });
  toast(!ok && !up ? 'This browser can’t keep saves. Use “Save as one file” instead.' : hasSong() && !song ? 'Beat saved, but the song didn’t fit here. Use “Save as one file”.' : hasSong() ? 'Saved, with the song' : 'Saved');
}
async function openRec(j) { const o = sane(JSON.parse(j)); await adopt(o, null); dirty = false; saved = last; drawBack(); drawHead(); }
async function adopt(o, given, pend) { F.name = undefined;                              // switch to another beat, with its song if we have it
  stop(); await part(); S = o; undo = []; redo = []; saved = null; ui.armed = false; last = JSON.stringify(S); ui.pos = 0; ui.bar = 0; ui.hint = null; ui.hold = false; $('gs').scrollLeft = 0;
  if (S.song && !(audio && audio.key === S.song.key)) { audio = null; drawAll(); const a = given || await store.get('audio', S.song.key); if (a) try { audio = await decode(a); if (given) store.put('audio', { id: a.id, name: a.name, type: a.type, bytes: a.bytes, fp: a.fp }); } catch (e) { audio = null; } if (!audio) pullSong(); }
  ready().apply(); drawAll(); askBook(); if (S.speed !== 1) retime(); draft(); if (S.share) connect(S.share, pend);
}

// ---------- working together: one shared copy that every Editor changes live ----------
// The song's settings are one document and each section is another. Only what changed is sent, down to the single hit,
// so two people can work in different places, or even the same section, without undoing each other. A removed hit is sent as 0.
const C = { id: null, can: false, lib: null, room: null, user: null, who: [], un: [], raw: null, base: null, pend: null, sent: [], clips: {}, down: false, wait: false, fail: 0, busy: null, made: {} };
function diff(a, b) { const d = {}; let n = 0; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[k], y = b[k]; if (isO(x) && (isO(y) || y === undefined)) { const q = diff(x, y || {}); if (q) { d[k] = q; n++; } } else if (JSON.stringify(x) !== JSON.stringify(y)) { d[k] = y === undefined ? 0 : y; n++; } } return n ? d : null; }
function fold(a, p) { const o = { ...a }; for (const k in p) o[k] = isO(p[k]) ? fold(isO(o[k]) ? o[k] : {}, p[k]) : p[k]; return o; }
const META = ['name', 'bpm', 'sig', 'swing', 'swon', 'human', 'rollFeel', 'padSnap', 'vary', 'deal', 'fx', 'tracks', 'own', 'dups', 'names', 'rack', 'pads', 'padCols', 'roll', 'zones', 'buses', 'duck'], MINE = ['id', 'share', 'loop', 'rep', 'speed'];   // MINE stays personal: what you loop and how you listen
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
// Build one display envelope across channels while retaining the original stereo audio.
function waveformPeaks(channels, first, end) {
  let peak = 0;
  for (const channel of channels) {
    for (let i = first; i < end; i++) peak = Math.max(peak, Math.abs(channel[i]));
  }
  return peak;
}
const waveformChannels = buffer => Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
async function decode(a) {
  let buf = await ctx.decodeAudioData(a.bytes.slice(0));
  if (a.fp) buf = settleIn(buf, a.fp);
  const hop = Math.round(buf.sampleRate / 100), pk = new Float32Array(Math.ceil(buf.length / hop));
  const channels = waveformChannels(buf);
  let maximum = 1e-4;
  for (let i = 0; i < pk.length; i++) {
    pk[i] = waveformPeaks(channels, i * hop, Math.min(buf.length, (i + 1) * hop));
    maximum = Math.max(maximum, pk[i]);
  }
  for (let i = 0; i < pk.length; i++) pk[i] /= maximum;
  return { key: a.id, name: a.name, type: a.type, bytes: a.bytes, fp: a.fp, buf, pk };
}
// A compressed copy starts a few hundredths late, by an amount that differs between phones. fp is a short piece of the original and where it belongs, so the copy can be slid back exactly.
function settleIn(buf, fp) {
  const R = buf.sampleRate, u = Uint8Array.from(atob(fp.d), c => c.charCodeAt(0)), e = new Int16Array(u.buffer, 0, u.length >> 1), k = fp.rate / R, n = Math.floor((e.length - 2) / k), y = new Float32Array(n), x = buf.getChannelData(0), x2 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : x, s0 = Math.round(fp.at * R), far = Math.round(R * .09);
  for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), t = p - j; y[i] = (e[j] * (1 - t) + e[j + 1] * t) / 32768; } let best = 0, top = 0, ee = 0; for (const v of y) ee += v * v;
  for (let lag = -far; lag <= far; lag++) { let c = 0, q = 0; for (let i = 0, j = s0 + lag; i < n; i++, j++) { const v = ((x[j] || 0) + (x2[j] || 0)) / 2; c += v * y[i]; q += v * v; } c /= Math.sqrt(q * ee) || 1; if (c > top) { top = c; best = lag; } }
  if (top < .6) best = 0; const N = Math.round(fp.dur * R), o = ctx.createBuffer(buf.numberOfChannels, N, R); for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c), w = o.getChannelData(c); if (best >= 0) w.set(d.subarray(best, best + N)); else w.set(d.subarray(0, N + best), -best); } return o;
}
function hash(b) { const u = new Uint8Array(b), st = Math.max(1, Math.floor(u.length / 60000)); let h = 2166136261; for (let i = 0; i < u.length; i += st) h = Math.imul(h ^ u[i], 16777619); return (h >>> 0).toString(36) + '-' + u.length.toString(36); }
let importSequence = 0;
async function takeFile(f, allowProject = true) {
  if (!f) return;
  const sequence = ++importSequence, beat = S, previous = S.song;
  const current = () => sequence === importSequence && S === beat && S.song === previous;
  toast('Reading ' + f.name + '…', 8000);
  let a, d;
  try {
    const bytes = await f.arrayBuffer();
    if (!current()) return;
    const header = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
    if (header[0] === 80 && header[1] === 75) {
      if (allowProject) return openZip(bytes);
      toast('Choose an audio file. To open a project ZIP, tap the beat name.');
      return;
    }
    a = { id: hash(bytes), name: f.name.slice(0, 200), type: f.type || (/\.wav$/i.test(f.name) ? 'audio/wav' : ''), bytes };
    d = await decode(a);
  } catch (e) {
    if (current()) toast('Couldn’t read that recording. Try a PCM WAV, MP3 or M4A.', 4500);
    return;
  }
  if (!current()) return;
  stop(); const old = S.song, again = old && !hasSong() && (old.key === a.id || old.name === a.name || Math.abs(old.dur - d.buf.duration) < .15);
  if (again) a.id = d.key = old.key; audio = d; S.song = again ? { ...old } : { name: a.name, key: a.id, dur: d.buf.duration, off: 0, vol: .85, mute: 0, map: null }; if (!again) { S.speed = 1; S.loop = null; if (old || S.home && !S.home.by) S.home = null; } ui.pos = 0; ui.hint = null;
  ready().apply();
  store.put('audio', a).then(saved => {
    if (!saved && audio === d) toast('Recording loaded for this session. This device could not save a local copy.', 6000);
  });
  commit(); drawAll(); tab('song'); toast(again ? 'Song is back, lined up as before' : 'Song loaded'); if (again) { retime(); return; } guess();
}
const oneEar = buf => { const x = buf.getChannelData(0).slice(); if (buf.numberOfChannels > 1) { const R = buf.getChannelData(1); for (let i = 0; i < x.length; i++) x[i] = (x[i] + R[i]) / 2; } return x; };
async function guess() { const a = audio; ui.hint = 'busy'; drawSong(); const x = oneEar(a.buf), o = await job({ k: 'bpm', x, sr: a.buf.sampleRate }, [x.buffer]); if (audio !== a) return; ui.hint = o; drawSong(); }

// ---------- one-file saving: a .zip holding beat.json and the song, untouched ----------
const CT = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c; } return t; })();
const crc = u => { let c = -1; for (let i = 0; i < u.length; i++) c = CT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function zip(files) {
  const parts = [], dir = [], te = new TextEncoder(); let off = 0; const d = new Date(), tm = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, dt = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  for (const [name, data, info] of files) { const n = te.encode(name), c = info ? info.crc : crc(data), size = info ? data.size : data.length, rawSize = info ? info.rawSize : size, method = info ? info.method : 0;
    if (size > 0xffffffff || rawSize > 0xffffffff || off + 30 + n.length + size > 0xffffffff) throw Error('This ZIP is larger than 4 GB.');
    const h = new DataView(new ArrayBuffer(30)), e = new DataView(new ArrayBuffer(46)), f = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, method, true); v.setUint16(o + 6, tm, true); v.setUint16(o + 8, dt, true); v.setUint32(o + 10, c, true); v.setUint32(o + 14, size, true); v.setUint32(o + 18, rawSize, true); v.setUint16(o + 22, n.length, true); };
    h.setUint32(0, 0x04034b50, true); f(h, 4); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); f(e, 6); e.setUint32(42, off, true); parts.push(new Uint8Array(h.buffer), n, data); dir.push(new Uint8Array(e.buffer), n); off += 30 + n.length + size; }
  const ds = dir.reduce((a, x) => a + x.length, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, ds, true); z.setUint32(16, off, true);
  return new Blob([...parts, ...dir, new Uint8Array(z.buffer)], { type: 'application/zip' });
}
async function unzip(bytes) {
  const v = new DataView(bytes), u = new Uint8Array(bytes), out = {}; let e = bytes.byteLength - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw 0;
  let p = v.getUint32(e + 16, true); for (let i = v.getUint16(e + 10, true); i > 0; i--) { const m = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true), name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl)), st = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true); let d = bytes.slice(st, st + cs); if (m === 8) d = await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer(); if (!/(^|\/)(__MACOSX|\.)/.test(name) && d.byteLength) out[name.split('/').pop()] = d; p += 46 + nl + xl + cl; }
  return out;
}
// A backup holds every saved beat and section, every sound you've made and every recording they use.
async function backup() {
  await bookQ;
  const beats = (await store.all('beats')).map(x => ({ id: x.id, name: x.name, at: x.at, j: x.j })), sec = (await store.get('kv', 'sections') || {}).list || [], voices = (await store.get('kv', 'voices') || {}).list || [], te = new TextEncoder(), files = [], songs = {}, keys = new Set(voices.flatMap(strikeKeys)), from = j => { try { return JSON.parse(j) || {}; } catch (e) { return {}; } };
  if ((dirty || !beats.some(x => x.id === S.id)) && rack().length) { const have = beats.some(x => x.id === S.id), id = have ? uid() : S.id, name = have ? (S.name + ' (unsaved changes)').slice(0, 80) : S.name; beats.push({ id, name, at: Date.now(), j: JSON.stringify({ ...S, id, name, share: null }) }); }
  if (!beats.length && !sec.length && !voices.length) throw Error('There’s nothing to back up yet.');
  for (const x of [...beats, ...sec]) { const o = from(x.j); for (const k of allStrikeKeys(isO(o.own) ? o.own : {})) keys.add(k); if (o.song && o.song.key) songs[o.song.key] = null; }
  for (const k of keys) { const c = own.get(k) || await store.get('audio', 'v:' + k).then(v => v && v.pcm ? { rate: v.rate, pcm: new Int16Array(v.pcm) } : null); if (c) files.push(['voice-' + k + '.wav', CLIP.wav(c.pcm, c.rate)]); }
  let lost = 0; for (const k in songs) { const a = await store.get('audio', k); if (!a || !a.bytes) { delete songs[k]; lost++; continue; } const u = new Uint8Array(a.bytes); songs[k] = { name: a.name, type: a.type, ...(a.fp ? { fp: a.fp } : {}) }; files.push(['song-' + k + '.bin', new Blob([u]), { crc: crc(u), rawSize: u.length, method: 0 }]); }
  files.unshift(['backup.json', te.encode(JSON.stringify({ app: 'drum-sequencer', backup: 1, at: Date.now(), beats, sections: sec, voices, songs }))]); return { blob: zip(files), n: beats.length, lost };
}
async function restore(z) {                                   // adds what isn't here already. Nothing on this device is replaced
  const o = JSON.parse(new TextDecoder().decode(z['backup.json'])), L = a => (Array.isArray(a) ? a : []).filter(isO); let n = 0, same = 0, beside = 0;
  for (const f in z) { const k = (/^voice-([\w-]+)\.wav$/.exec(f) || [])[1]; if (k && OWNK.test(k) && !(await store.get('audio', 'v:' + k))) { const c = CLIP.unwav(z[f]); if (c) await keep(k, c); } }
  for (const k in isO(o.songs) ? o.songs : {}) { const a = o.songs[k], b = z['song-' + k + '.bin']; if (b && !(await store.get('audio', k))) await store.put('audio', { id: k, name: String(a.name || 'Song').slice(0, 200), type: String(a.type || ''), bytes: b, fp: isO(a.fp) ? a.fp : undefined }); }
  for (const x of L(o.beats)) { let t; try { t = sane(JSON.parse(x.j)); } catch (e) { continue; } t.share = null; const mine = await store.get('beats', t.id); if (mine) { if (JSON.stringify(sane(JSON.parse(mine.j))) === JSON.stringify(t)) { same++; continue; } t.id = uid(); t.name = (t.name + ' (from backup)').slice(0, 80); beside++; } if (!await store.put('beats', { id: t.id, name: t.name, at: num(x.at, Date.now(), 0, 1e14), j: JSON.stringify(t) })) throw Error('full'); n++; }
  const sec = (await store.get('kv', 'sections') || {}).list || [], ids = new Set(sec.map(x => x.id)), add = L(o.sections).filter(x => typeof x.j === 'string' && OKID.test(x.id) && !ids.has(x.id)).map(x => ({ id: x.id, name: String(x.name).slice(0, 40), at: num(x.at, 0, 0, 1e14), j: x.j })); if (add.length) await store.put('kv', { id: 'sections', list: [...sec, ...add].slice(0, 200) });
  await book(vs => {
    const nv = L(o.voices).slice(0, 60).map(v => { const c = Object.values(cleanOwn({ 'own-back': v }))[0]; if (!c) return null; const { at, m, ...x } = c, was = Array.isArray(v.was) ? v.was.filter(w => typeof w === 'string' && w).map(w => w.slice(0, 20)).slice(-8) : []; return { ...x, ...(was.length ? { was } : {}) }; }).filter(v => v && !vs.some(q => sameStrikes(q, v)));
    vs.push(...nv); vs.splice(60); return nv.length;
  });
  toast(n ? `Put back ${n} beat${n === 1 ? '' : 's'}.${beside ? ` ${beside} had changed here, so the backup’s version sits beside yours.` : ''}` : same ? 'Everything in that backup is already here.' : 'That backup had no beats in it.', 5200); if ($('d-file').open) drawFile(); fetchOwn();
}
async function openZip(bytes) {
  try { const z = await unzip(bytes); if (z['backup.json']) { try { await restore(z); } catch (e) { toast(e.message === 'full' ? 'This device ran out of room partway through. What fit has been saved.' : 'That backup couldn’t be read.', 5000); } return; } if (!z['beat.json']) { toast('That zip has no beat in it.'); return; } const o = JSON.parse(new TextDecoder().decode(z['beat.json'])), s = sane(o.beat); s.share = null; const mine = await store.get('beats', s.id), twin = !!mine && JSON.stringify(sane(JSON.parse(mine.j))) !== JSON.stringify(s); if (twin) s.id = uid(); for (const k of allStrikeKeys(s.own)) { const f = z['voice-' + k + '.wav'], c = f && CLIP.unwav(f); if (c) await keep(k, c); } let a = null; if (s.song && z[o.file]) a = { id: s.song.key, name: s.song.name, type: String(o.type || ''), bytes: z[o.file], fp: isO(o.fp) ? o.fp : undefined }; await adopt(s, a); saved = last; drawBack(); $('d-file').close(); toast((a ? 'Opened “' + S.name + '” with its song.' : 'Opened “' + S.name + '”.') + (twin ? ' You have a different version saved, so this one will save beside it.' : ''), twin ? 5200 : 2600); } catch (e) { toast('That file couldn’t be opened.'); }
}
const fname = s => s.replace(/['’]/g, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'beat';
async function give(blob, name) {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare) try { const f = new File([blob], name, { type: blob.type }); if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return true; } } catch (e) { if (e.name === 'AbortError') return false; }   // the phone's own share sheet: Messages, AirDrop, Save to Files
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
function oneFile() { const te = new TextEncoder(), fs = [], o = { app: 'drum-sequencer', beat: { ...S, share: null } }; if (hasSong()) { o.file = fname(audio.fp ? audio.name.replace(/\.[^.]*$/, '') + '.mp3' : audio.name); o.type = audio.type; o.fp = audio.fp; } fs.push(['beat.json', te.encode(JSON.stringify(o))]); for (const k of allStrikeKeys(S.own)) { const c = own.get(k); if (!c) throw Error('A voice recording hasn’t loaded yet. Open the original beat ZIP to restore missing sounds.'); fs.push(['voice-' + k + '.wav', CLIP.wav(c.pcm, c.rate)]); } if (o.file) fs.push([o.file, new Uint8Array(audio.bytes)]); return zip(fs); }

// ---------- mixing down: time 0 of the result is time 0 of the recording ----------
const RUNUP = .5;                                             // a compressor starts out clamped shut and takes a moment to open, so every render begins with this much silence, which is then cut off
async function mixdown(withSong, q) {                         // q: just the stretch from q.from to q.to, the way it sounds once it's gone round
  await reelIn;
  stop(); if (hasSong() && S.speed !== 1 && speed() === 1) await retime(); const sr = ctx.sampleRate, song = hasSong(), r = song ? speed() : 1, D = q ? (q.to - q.from) / r : 0, pre = Math.min(D, 6), total = q ? pre + D + .1 : endF() / r + 2.5 + ringOut(), oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, Math.ceil((total + LAG + RUNUP) * sr), sr), g = graph(oc); g.apply(true);
  if (q) {                                                     // the end of one pass first, so what's still ringing carries over the join, then the pass that's kept, then any hit played just ahead of the next time round
    const a0 = q.from + q.lead, z0 = q.to + q.lead, hands = {}, runs = [[RUNUP, z0 - pre * r, Math.max(q.from, z0 - pre * r - q.lead), q.to], [RUNUP + pre, a0, q.from, q.to], [RUNUP + pre + D, a0, q.from, a0 - 1e-6]]; let seen = 0;
    if (withSong && song) for (const [at, f, len] of [[RUNUP, z0 - pre * r, pre], [RUNUP + pre, a0, D]]) { const s = oc.createBufferSource(), k = oc.createGain(); s.buffer = r === 1 ? audio.buf : audio.st.buf; k.gain.setValueAtTime(0, at); k.gain.linearRampToValueAtTime(1, at + .004); k.gain.setValueAtTime(1, at + len); k.gain.linearRampToValueAtTime(0, at + len + .004); s.connect(k); k.connect(g.song); s.start(at, Math.max(0, f / r), len + .02); }
    for (const [at, f, lo, hi] of runs) for (let i = Math.max(0, barAt(lo + .001)); i < nbars() && barF(i) < hi + .02; i++) {
      const put = () => { for (const note of barNotes(i)) if (note.time >= lo - 1e-6 && note.time < hi) { const t = at + (note.time - f) / r, [late, push] = played(note, t, hands); hit(g, note.id, Math.max(0, t + late) + Math.random() * S.human * .014, note.h[0], note.h[1], S.human, push); } }, t = at + (Math.max(lo, barF(i)) - f) / r - .5; if (t > seen + .05 && oc.suspend) try { oc.suspend(t).then(() => { try { put(); } finally { oc.resume(); } }); seen = t; continue; } catch (e) {} put();
    }
    const b = await oc.startRendering(), skip = Math.round((LAG + RUNUP + pre) * sr), n = Math.round(D * sr); return { l: b.getChannelData(0).slice(skip, skip + n), r: b.getChannelData(1).slice(skip, skip + n), sr };
  }
  if (withSong && song) { const s = oc.createBufferSource(); s.buffer = r === 1 ? audio.buf : audio.st.buf; s.connect(g.song); s.start(RUNUP); }
  const n = nbars(), hands = {}, lay1 = i => {
    for (const note of barNotes(i)) {
      const { id, h } = note, time = fromTop(note); if (time >= 0) { const [late, push] = played(note, time / r, hands); hit(g, id, RUNUP + Math.max(0, time / r + late) + Math.random() * S.human * .014, h[0], h[1], S.human, push); }
    }
  };
  // Hand over each bar half a second before it's due. Thousands of hits queued from the start made a long, busy song slow to render.
  let seen = 0; for (let i = 0; i < n; i++) { const t = RUNUP + barF(i) / r - .5 - (barF(i + 1) - barF(i)) / r * AHEAD / steps(); if (t > seen + .05 && oc.suspend) try { oc.suspend(t).then(() => { try { lay1(i); } finally { oc.resume(); } }); seen = t; continue; } catch (e) {} lay1(i); }
  const b = await oc.startRendering(), skip = Math.round((LAG + RUNUP) * sr); return { l: b.getChannelData(0).slice(skip), r: b.getChannelData(1).slice(skip), sr };
}
function level(m) { let p = 1e-6; for (const c of [m.l, m.r]) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > p) p = v; } const g = Math.min(8, .891 / p); for (const c of [m.l, m.r]) for (let i = 0; i < c.length; i++) c[i] *= g; return m; }   // loudest moment sits at -1 dB
function toWav({ l, r, sr }, bits = 16) {
  const sampleBytes = bits / 8, frameBytes = 2 * sampleBytes, dataBytes = l.length * frameBytes;
  if (dataBytes + 36 > 0xffffffff) throw Error('One WAV exceeds the 4 GB file limit. Shorten the arrangement.');
  const bytes = new Uint8Array(44 + dataBytes), header = new DataView(bytes.buffer);
  const tag = (offset, text) => { for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i); };
  tag(0, 'RIFF'); header.setUint32(4, 36 + dataBytes, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 2, true);
  header.setUint32(24, sr, true); header.setUint32(28, sr * frameBytes, true);
  header.setUint16(32, frameBytes, true); header.setUint16(34, bits, true);
  tag(36, 'data'); header.setUint32(40, dataBytes, true);
  const scale = 2 ** (bits - 1);
  const pcm = sample => Math.max(-scale, Math.min(scale - 1, Math.round(sample * scale)));
  function write(offset, value) {
    bytes[offset] = value;
    bytes[offset + 1] = value >> 8;
    if (bits === 24) bytes[offset + 2] = value >> 16;
  }
  for (let i = 0, offset = 44; i < l.length; i++, offset += frameBytes) {
    write(offset, pcm(l[i]));
    write(offset + sampleBytes, pcm(r[i]));
  }
  return bytes;
}
const bounce = async withSong => toWav(await mixdown(withSong));
// Dry DAW tracks: choose one performance for every voice, including the interaction between open and closed hats.
function checkRendering(signal) {
  if (signal.aborted) {
    const error = new Error('Export cancelled'); error.name = 'AbortError'; throw error;
  }
}
const stemRun = track => F.wet && FXR.lag(track.ins) ? RUNUP : 0;
function prepareStemPerformance() {
  const lanes = new Map(), counters = Object.create(null), all = [], hands = {}, dips = [];
  const rate = ctx.sampleRate, speedRatio = speed();
  let seconds = endF() / speedRatio + 2.5 + (F.wet ? ringOut() : 0);
  const count = nbars();
  for (let bar = 0; bar < count; bar++) {
    for (const note of barNotes(bar)) {
      const { id, h } = note, time = fromTop(note); if (time < 0) continue;
      if (!lanes.has(id)) {
        const l = lane(id);
        lanes.set(id, { id, name: l.name, track: { ...S.tracks[id] }, mono: !!l.mono, notes: [] });
      }
      const track = lanes.get(id);
      const [late, push] = played(note, time / speedRatio, hands), at = Math.max(0, time / speedRatio + late) + Math.random() * S.human * .014, done = strikes(id, at,
        h[0], h[1], S.human, -stemRun(track.track), counters, note => all.push({ track, note }), push);
      if (F.wet && pushesDuck(id)) for (const dt of strokesAt(id, h[0])) dips.push([at + dt, duckBy(h[0])]); if (!done) throw Error('Load the saved sound for “' + track.name + '” before exporting.');
    }
  }
  if (!all.length) throw Error('Add a drum hit to the song before exporting stems.');
  const open = new Map();
  all.sort((a, b) => a.note.time - b.note.time);
  for (const { track, note } of all) {
    const notes = track.notes, hat = hatOf(track.id);
    const prev = notes[notes.length - 1]; if (prev && (track.mono || note.tight || prev.tight && note.time - prev.time < .012)) prev.choke = note.time;
    if (hat) {
      const ringing = open.get(hat[2]);
      if (ringing) ringing.choke = note.time;
      if (hat[1] === 'ohat') open.set(hat[2], note);
      else open.delete(hat[2]);
    }
    notes.push(note);
    if (notes.length > 14 && notes[notes.length - 15].choke === undefined) notes[notes.length - 15].choke = note.time;   // the same cap on overlapping hits as the mix
    seconds = Math.max(seconds, note.time + note.buffer.duration / note.rate + .05);
  }
  return { rate, seconds, dips: F.wet && ducksDrums() ? dips.sort((a, b) => a[0] - b[0]) : [], lanes: rack().map(l => lanes.get(l.id)).filter(Boolean) };
}
async function renderStem(lanePlan, frames, rate, signal, dips = []) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const track = lanePlan.track, run = stemRun(track), cut = Math.round(run * rate);
  const oc = new Offline(2, frames + cut, rate), input = oc.createGain(), filter = oc.createBiquadFilter();
  const own = FXR.chain(oc), level = oc.createGain(); level.gain.value = track.vol * track.vol * 1.25; own.set(F.wet ? track.ins : [], quarter(), true); own.out.connect(level); let end = level;
  if (dips.length && !S.duck.by.includes(lanePlan.id)) { const d = dipper(oc), k = oc.createGain(); end = oc.createGain(); k.gain.value = dipTo(S.duck.dip) - 1; d.out.connect(k); k.connect(end.gain); level.connect(end); for (const [t, w] of dips) d.push(run + t, w); }
  input.connect(filter); filter.connect(own.in);
  applyVoiceTone(filter, track.tone, (p, v) => { p.value = v; }, lanePlan.id);
  if (oc.createStereoPanner) {
    const pan = oc.createStereoPanner(); pan.pan.value = track.pan;
    end.connect(pan); pan.connect(oc.destination);
  } else end.connect(oc.destination);
  function schedule(note) {
    const src = oc.createBufferSource(), gain = oc.createGain();
    src.buffer = note.buffer; src.playbackRate.value = note.rate; gain.gain.value = note.gain;
    const tone = shade(oc, note.tint); src.connect(gain); if (tone) { gain.connect(tone); tone.connect(input); } else gain.connect(input); src.start(run + note.time);
    if (note.choke !== undefined) {
      gain.gain.setTargetAtTime(0, run + note.choke, .012);
      src.stop(run + note.choke + .2);
    }
    src.onended = () => { src.disconnect(); gain.disconnect(); if (tone) tone.disconnect(); };
  }
  // Keep the number of scheduled sources bounded on a long song. Resume even after a cancellation.
  const notes = lanePlan.notes;
  for (let i = 0; i < notes.length;) {
    const begin = i, start = run + notes[i].time;
    while (i < notes.length && run + notes[i].time < start + 4) i++;
    const end = i, batch = () => {
      if (!signal.aborted) for (let j = begin; j < end; j++) schedule(notes[j]);
    };
    if (start > .6 && oc.suspend) oc.suspend(start - .5).then(() => { try { batch(); } finally { oc.resume(); } });
    else batch();
  }
  const output = await oc.startRendering();
  checkRendering(signal); if (!cut) return output;
  const kept = oc.createBuffer(2, frames, rate); for (let c = 0; c < 2; c++) kept.copyToChannel(output.getChannelData(c).subarray(cut), c);
  return kept;
}
// Stream an IEEE float WAV so peaks above 0 dBFS survive and long, mostly silent files compress well.
async function stemWave(buffer, signal) {
  const frames = buffer.length, rate = buffer.sampleRate, rawSize = 56 + 8 * frames;
  if (rawSize > 0xffffffff) throw Error('One WAV exceeds the 4 GB file limit. Shorten the arrangement.');
  const header = new DataView(new ArrayBuffer(56)), tag = (at, word) => {
    for (let i = 0; i < word.length; i++) header.setUint8(at + i, word.charCodeAt(i));
  };
  tag(0, 'RIFF'); header.setUint32(4, rawSize - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  header.setUint32(16, 16, true); header.setUint16(20, 3, true); header.setUint16(22, 2, true);
  header.setUint32(24, rate, true); header.setUint32(28, rate * 8, true);
  header.setUint16(32, 8, true); header.setUint16(34, 32, true);
  tag(36, 'fact'); header.setUint32(40, 4, true); header.setUint32(44, frames, true);
  tag(48, 'data'); header.setUint32(52, 8 * frames, true);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  let pos = -1, sum = -1, compression;
  if (self.CompressionStream) try { compression = new CompressionStream('deflate-raw'); } catch (e) {}
  const stream = new ReadableStream({ pull(controller) {
    checkRendering(signal);
    let bytes;
    if (pos < 0) { bytes = new Uint8Array(header.buffer); pos = 0; }
    else {
      const count = Math.min(frames - pos, 16384), chunk = new DataView(new ArrayBuffer(8 * count));
      for (let i = 0; i < count; i++) {
        chunk.setFloat32(8 * i, left[pos + i], true); chunk.setFloat32(8 * i + 4, right[pos + i], true);
      }
      bytes = new Uint8Array(chunk.buffer); pos += count;
    }
    for (const byte of bytes) sum = CT[(sum ^ byte) & 255] ^ (sum >>> 8);
    controller.enqueue(bytes);
    if (pos === frames) controller.close();
  } });
  const blob = await new Response(compression ? stream.pipeThrough(compression) : stream).blob();
  return [blob, { rawSize, crc: (sum ^ -1) >>> 0, method: compression ? 8 : 0 }];
}
async function makeStems(name, say, signal) {
  stop();
  if (hasSong() && S.speed !== 1 && speed() === 1) await retime();
  checkRendering(signal);
  const plan = prepareStemPerformance(), files = [], frames = Math.ceil(plan.seconds * plan.rate);
  if (56 + frames * 8 > 0xffffffff) throw Error('One WAV exceeds the 4 GB file limit. Shorten the arrangement.');
  for (const [i, lanePlan] of plan.lanes.entries()) {
    const label = (i + 1) + ' of ' + plan.lanes.length + ' · ' + lanePlan.name;
    say('Rendering ' + label, i / plan.lanes.length);
    await new Promise(r => setTimeout(r, 16));
    checkRendering(signal);
    const buffer = await renderStem(lanePlan, frames, plan.rate, signal, plan.dips);
    say('Writing ' + label, (i + .5) / plan.lanes.length);
    const [blob, info] = await stemWave(buffer, signal);
    files.push([String(i + 1).padStart(2, '0') + ' ' + fname(lanePlan.name) + '.wav', blob, info]);
  }
  return { blob: zip(files), name: fname(name) + ' - drum stems.zip', secs: frames / plan.rate };
}
async function toMp3(m, title, progress) {
  if (m.sr !== 44100 && m.sr !== 48000) { const n = Math.ceil(m.l.length * 48000 / m.sr), oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, n, 48000), b = oc.createBuffer(2, m.l.length, m.sr), s = oc.createBufferSource(); b.copyToChannel(m.l, 0); b.copyToChannel(m.r, 1); s.buffer = b; s.connect(oc.destination); s.start(); const o = await oc.startRendering(); m = { l: o.getChannelData(0).slice(), r: o.getChannelData(1).slice(), sr: 48000 }; }
  return new Promise((ok, no) => { const w = new Worker('mp3.js'), end = f => { w.terminate(); f(); }; w.onmessage = e => { const d = e.data; if (d.p !== undefined) progress(d.p); else if (d.f) end(() => ok(d.f)); else end(() => no(Error(d.bad))); }; w.onerror = () => end(() => no(Error('worker'))); w.postMessage({ l: m.l, r: m.r, rate: m.sr, kbps: 320, title }, [m.l.buffer, m.r.buffer]); });
}

// ---------- the finished track: the recording and its drums as one new file ----------
const F = { what: 'mix', kind: 'mp3', bits: 16, part: 'all', wet: 0, busy: '', out: null, run: null };
function forget() { if (F.out && F.out.url) URL.revokeObjectURL(F.out.url); F.out = null; }
function openFin(part, kind) {
  forget(); F.busy = ''; F.what = hasSong() ? 'mix' : 'drums';
  F.part = part === 'loop' && segOn() ? 'loop' : 'all';
  F.kind = kind || (F.part === 'loop' ? 'wav' : 'mp3');
  F.bits = kind === 'wav' ? 24 : 16;
  drawFin(); $('d-fin').showModal(); $('d-fin').scrollTop = 0;
}
function drawFin() {
  const song = hasSong(), o = F.out, stems = F.kind === 'stems', loop = !stems && F.part === 'loop' && segOn(), mix = !stems && song && F.what === 'mix', len = t => t < 10 ? t.toFixed(1) + ' seconds' : Math.floor(t / 60) + ':' + String(Math.round(t % 60)).padStart(2, '0'), K = { mp3: 'MP3', wav: 'WAV', stems: 'stems' }[F.kind];
  const wavOptions = F.kind === 'wav' ? `<h3>WAV bit depth</h3>${chips('bits', [[16, '16-bit'], [24, '24-bit']], F.bits)}
    <p>Stereo PCM · ${ctx.sampleRate} Hz. 24-bit is a good choice for mixing in Ardour.</p>` : '';
  $('finb').innerHTML = `<div class="r"><h2 class="x">Make the finished track</h2><button data-a="close">${F.busy ? 'Cancel' : 'Done'}</button></div>
  <p>${stems ? 'One stereo WAV for each drum you used, in a ZIP. Import them all at zero in Ardour.' : song ? (mix ? `One new file with ${esc(audio.name)} and its drums mixed together. Your recording and your beat stay as they are.` : 'One new file with just the drums, timed so they line up with your recording.') : S.song ? `This device doesn’t have ${esc(S.song.name)}, so this will be just the drums. Load it on the Song tab to mix the two.` : 'There’s no recording in this beat, so this will be just the drums. Load one on the Song tab to mix the two.'}</p>
  <label class="sl"><span>Track name</span><output></output><input type="text" id="fname" maxlength="80" value="${esc(F.name === undefined ? S.name : F.name)}" style="grid-column:1/-1" ${F.busy ? 'disabled' : ''}></label>
  <div class="card"><h3>Kind of file</h3>${chips('fk', [['mp3', 'MP3'], ['wav', 'WAV'], ['stems', 'Separate drum WAVs']], F.kind)}<p>${F.kind === 'mp3' ? 'Small, and plays anywhere.' : stems ? 'For mixing in a recording program.' : 'Uncompressed stereo audio.'}</p>${wavOptions}${!stems && segOn() ? `<h3>How much of it</h3>${chips('fp', [['all', 'The whole song'], ['loop', 'Just ' + segName(1)]], F.part)}${loop ? `<p>Cut exactly from Start to Stop.${F.kind === 'wav' ? ' It repeats without a gap.' : ' Pick WAV if you want it to repeat without a gap.'}</p>` : ''}` : ''}${song && !stems ? `<h3>What goes in it</h3>${chips('fw', [['mix', 'Recording and drums'], ['drums', 'Just the drums']], F.what)}` : ''}${F.kind === 'wav' && !loop && song ? '<p>It starts exactly where your recording starts, so it lines up on a track.</p>' : ''}${stems ? (ducksDrums() || rack().some(l => S.tracks[l.id].ins.some(x => x.on)) ? chips('wet', [[0, `Leave effects${ducksDrums() ? ' and ducking' : ''} off`], [1, `Print each voice’s own effects${ducksDrums() ? ' and ducking' : ''}`]], F.wet) : '') + '<p>Every played voice is included, even when muted. Stems keep each voice’s level, tone and pan. The room, the buses and the drum bus are left for your mix. Each WAV starts at the same zero and keeps its original level in 32-bit float.</p>' + (ducksSong() ? '<p>Your recording isn’t in here, so it won’t be dipping. Ducking shows up in the MP3 and the WAV.</p>' : '') : ''}</div>
  ${mix ? `<div class="card"><div class="r"><h3 class="x">Balance</h3><button data-a="listen">${E.on ? 'Pause' : 'Listen'}</button></div>${slide('Recording', 'song.vol', 0, 1.5, .01)}${slide('Drums', 'fx.drums', 0, 1.5, .01)}</div>` : ''}
  ${song && S.speed !== 1 ? `<p>It will play at ${pct(S.speed)} speed, the way you have it set now.</p>` : ''}
  ${F.busy ? `<div class="card" role="status"><p id="finp">${esc(F.busy)}</p><div class="bar1"><i id="finbar"></i></div></div>` : o ? `<div class="card"><h3>It’s ready</h3><p style="overflow-wrap:anywhere">${esc(o.name)}, ${len(o.secs)}, ${(o.blob.size / 1048576).toFixed(1)} MB</p>${o.play ? `<audio controls src="${o.play}" id="finau"${loop ? ' loop' : ''}></audio>` : ''}<button class="go" data-a="save">${F.kind === 'wav' ? 'Save WAV' : 'Save or send it'}</button></div>` : ''}
  <button class="${o ? '' : 'go'}" data-a="make" ${F.busy ? 'disabled' : ''}>${o ? 'Make it again' : F.kind === 'wav' ? 'Make WAV' : 'Make the ' + K}</button>`;
}
async function makeFin() {
  if (F.busy) return;
  forget();
  const run = new AbortController(), kind = F.kind;
  F.run = run;
  const say = (t, p) => {
    if (F.run !== run || run.signal.aborted) return;
    F.busy = t;
    const e = $('finp'); if (!e) drawFin(); else e.textContent = t;
    $('finbar').style.width = Math.round(p * 100) + '%';
  };
  const name = (F.name === undefined ? S.name : F.name).trim() || 'Untitled beat';
  const mix = hasSong() && F.what === 'mix', loop = kind !== 'stems' && F.part === 'loop' && segOn() ? segSpan() : null, base = fname(name + (mix || !S.song ? '' : ' drums') + (loop ? ' ' + segName().toLowerCase().replace(/ ?– ?/, '-') : ''));
  F.busy = kind === 'stems' ? 'Preparing drum stems…' : 'Mixing…';
  drawFin(); await new Promise(r => setTimeout(r, 60));
  try {
    checkRendering(run.signal);
    if (kind === 'stems') {
      const out = await makeStems(name, say, run.signal);
      checkRendering(run.signal); F.out = out;
    } else {
      const m = await mixdown(mix, loop), secs = m.l.length / m.sr;
      checkRendering(run.signal);
      if (mix || kind === 'mp3') level(m);
      say(kind === 'mp3' ? 'Making the MP3…' : 'Writing the WAV…', .3);
      await new Promise(r => setTimeout(r, 30));
      checkRendering(run.signal);
      if (kind === 'mp3') {
        const f = await toMp3(m, name, p => say('Making the MP3… ' + Math.round(p * 100) + '%', .3 + p * .7));
        checkRendering(run.signal);
        const blob = new Blob([f], { type: 'audio/mpeg' }), url = URL.createObjectURL(blob);
        F.out = { blob, url, play: url, name: base + '.mp3', secs };
      } else {
        const blob = new Blob([toWav(m, F.bits)], { type: 'audio/wav' }), url = URL.createObjectURL(blob);
        F.out = { blob, url, play: url, name: base + '.wav', secs };
      }
    }
  } catch (e) {
    if (!run.signal.aborted) {
      const known = /^(Add a drum hit|Load the saved sound|This ZIP|One WAV)/.test(e.message);
      toast(known ? e.message : 'The export couldn’t finish. Try closing other apps to free memory.', 5000);
    }
  }
  if (F.run !== run) return;
  F.run = null; F.busy = ''; drawFin();
  const b = $('finb').querySelector('[data-a=save]');
  if (b) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
$('finb').addEventListener('input', e => { if (e.target.id === 'fname') F.name = e.target.value; });
$('finb').addEventListener('change', e => { if (F.busy) return; if (e.target.type === 'range' || e.target.id === 'fname') { if (F.out) { forget(); setTimeout(drawFin, 0); } } });
$('finb').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || F.busy && b.dataset.a !== 'close') return; const a = b.dataset.a, x = b.parentNode.dataset.box; if (a === 'close') { $('d-fin').close(); return; }
  if (a === 'listen') { if (E.on) stop(); else if (F.part === 'loop' && segOn()) play({ at: segSpan().from }).then(drawFin); else { S.loop = null; drawHead(); play({ at: 0, all: 1 }).then(drawFin); } drawFin(); } if (x === 'wet' || x === 'bits') { F[x] = +b.dataset.v; forget(); drawFin(); } if (x === 'fw' || x === 'fk' || x === 'fp') { F[{ fw: 'what', fk: 'kind', fp: 'part' }[x]] = b.dataset.v; forget(); drawFin(); }
  if (a === 'make') makeFin(); if (a === 'save' && F.out) { const au = $('finau'), out = F.out; if (au) au.pause(); give(out.blob, out.name).then(ok => ok && toast('“' + out.name + '” is on its way')); }
});
$('d-fin').addEventListener('close', () => { if (F.run) F.run.abort(); F.run = null; F.busy = ''; forget(); if (E.on) stop(); });

// ---------- drawing ----------
let toastT; function toast(m, ms = 2600) { const t = $('toast'); t.textContent = m; try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch (e) {} t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => { t.classList.remove('on'); try { t.hidePopover(); } catch (e) {} }, ms); }
const press = (box, v) => box.querySelectorAll('[data-v]').forEach(b => b.setAttribute(box.id === 'tabs' ? 'aria-selected' : 'aria-pressed', b.dataset.v === String(v)));
const count = p => Object.values(p.hits).reduce((a, h) => a + Object.keys(h).length, 0);
const PLAY = 'M7 3.500v17l14-8.500z', PAUSE = 'M5 3.500h5v17H5zM14 3.500h5v17h-5z';
function drawPlay() { if (E.on) ui.armed = false; drawBack(); drawRec(); $('ppi').setAttribute('d', E.on ? PAUSE : PLAY); $('pplay').setAttribute('aria-label', E.on ? 'Pause' : 'Play'); if ($('d-map').open) { mapInfo(); if (!E.on) $('maph').hidden = true; } $('pi').setAttribute('d', E.on ? PAUSE : PLAY); $('gpi').setAttribute('d', E.on ? PAUSE : PLAY); $('gplay').setAttribute('aria-label', E.on ? 'Pause' : 'Play'); $('play').setAttribute('aria-label', E.on ? 'Pause' : 'Play'); const p = $('sp'); if (p) p.textContent = E.on ? 'Pause' : 'Play'; const q = $('finb').querySelector('[data-a=listen]'); if (q) q.textContent = E.on ? 'Pause' : 'Listen'; }
const times = n => n === 0 ? 'plays until you stop it' : n === 1 ? 'plays once' : 'plays ' + n + ' times';
const bpmText = v => (Math.round(v * 100) / 100).toString();
function drawHead() {
  $('nm').textContent = S.name + (dirty && !C.id ? ' •' : ''); drawWho(); $('undo').disabled = !undo.length; $('redo').disabled = !redo.length; if (document.activeElement !== $('bpm')) { const e = $('bpm'), v = bpmText(S.bpm); e.value = v; e.style.fontSize = ''; const w = e.clientWidth / (v.replace('.', '').length * .64 + (v.includes('.') ? .34 : 0)); if (w < parseFloat(getComputedStyle(e).fontSize)) e.style.fontSize = Math.max(16, Math.floor(w)) + 'px'; }
  const r = hasSong() ? S.speed : 1; $('bl').textContent = hasSong() && S.song.map ? S.song.heard ? 'BPM from song' : 'BPM from your taps' : r !== 1 ? 'BPM, sounding at ' + bpmText(Math.round(S.bpm * r * 10) / 10) : beat() === 24 ? 'BPM, dotted quarter' : 'BPM'; const lp = S.loop ? S.pats.findIndex(p => p.id === S.loop) : -1; $('loop').textContent = segOn() ? segName() : lp < 0 ? 'Loop ' + lab(cur()) : 'Looping ' + lab(lp); $('loop').setAttribute('aria-pressed', lp >= 0 || segOn()); const rp = segOn() ? 0 : lp < 0 ? S.rep.song : S.rep.beat; $('repn').textContent = rp ? rp + '×' : '∞'; $('rep').setAttribute('aria-label', 'Repeat: ' + times(rp)); $('sig').value = S.sig; $('click').setAttribute('aria-pressed', ui.click);
}
function drawPats() {
  const el = $('pats'), x = el.scrollLeft, c = cur(); el.innerHTML = S.pats.map((p, i) => `<button data-i="${i}" style="--c:${col(p.k)}" class="${i === c ? 'on' : ''}" aria-pressed="${i === c}" aria-label="Section ${lab(i)} ${esc(p.name)}${i === c ? ', tap for its settings' : ''}"><i${count(p) ? '' : ' class="e"'}></i>${lab(i)}${i === c && p.name ? ' ' + esc(p.name) : ''}${C.who.filter(w => w.sec === p.id).map(w => `<em style="background:${w.color}">${esc(w.ini)}</em>`).join('')}</button>`).join('');
  el.scrollLeft = x; here(); const on = el.querySelector('.on'); if (on) { if (on.offsetLeft < el.scrollLeft + 10) el.scrollLeft = on.offsetLeft - 10; else if (on.offsetLeft + on.offsetWidth > el.clientWidth + el.scrollLeft) el.scrollLeft = on.offsetLeft + on.offsetWidth - el.clientWidth + 10; }
}

// The grid is the whole song. Only the bars near the screen exist as elements; the rest is empty width.
// A column is Z3 thirds of a slot wide: in triplet view three columns take the room of two.
let GW = 128, RH = 48;                                        // the names' width and a row's height. Both shrink when the grid goes sideways
const CW = { 8: 44, 4: 36, 2: 34, 1: 34 }, cw = () => cwOf(ui.zoom), Z3 = () => ui.zoom * (ui.tri ? 2 : 3), bw = () => steps() * 3 / Z3() * cw(), view = () => Math.max(60, $('gs').clientWidth - GW), hd = () => mine.side ? hasSong() ? 64 : 46 : hasSong() ? 82 : 54, shown = new Map;
const gridLanes = () => mine.side ? rack() : S.rack.map(id => id ? lane(id) : null);   // null is an empty slot
function cellHTML(H, o, c, bt) {                              // class and inner markup for one cell
  const z = Z3(), q = c * z, s0 = Math.floor(q / 3), off = q % 3; let bi = 0; while (bi + 1 < bt.length && bt[bi + 1] * 3 <= q) bi++;
  let h = H && H[o + s0]; if (h && (h[2] | 0) !== off) h = null; let cls = 'c' + (bi % 2 ? '' : ' b') + (!off && bt.includes(s0) ? ' q' : ui.zoom < 4 && q % 24 === 0 ? ' m' : ''), inn = ''; if (h) { cls += ' l' + h[0]; if (h[1]) inn = `<b>${h[1] > 0 ? '+' : ''}${h[1]}</b>`; }
  for (const [, at] of between(H, o, c)) inn += `<i style="left:${at * 100}%"></i>`; return [cls, inn, h];
}
function between(H, o, c) {                                   // hits that fall between this view's columns, shown as thin lines: where each is kept, and how far across the box
  const z = Z3(), q = c * z, out = []; if (H) for (let s = Math.floor(q / 3); s * 3 < q + z; s++) { const e = H[o + s], at = e && s * 3 + (e[2] | 0) - q; if (e && at > 0 && at < z) out.push([o + s, at / z]); } return out;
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
  const l = GL[j]; if (!l) return `<button class="rw mt" data-slot="${j}" data-j="${j}" tabindex="-1" aria-hidden="true" style="top:${hd() + j * RH}px"></button>`;
  const [si, pb] = lay().at[i], H = S.pats[si].hits[l.id], t = S.tracks[l.id], z = Z3() / 3, bt = beats(); let h = `<div class="rw${t.mute || (any && !t.solo) ? ' off' : ''}" data-id="${l.id}" data-j="${j}" style="top:${hd() + j * RH}px">`;
  for (let c = Math.round(from / z), e = Math.round(to / z); c < e; c++) { const [k, inn, on] = cellHTML(H, pb * BAR, c, bt); h += `<button class="${k}" data-c="${c}" aria-label="${l.nm}, bar ${i + 1}, step ${c + 1}" aria-pressed="${!!on}">${inn}</button>`; } return h + '</div>';
}
function fillRows(el, [i, from, to], a, b) { const have = new Set; for (const r of el.querySelectorAll('.rw')) { const j = +r.dataset.j; if (j < a || j >= b) r.remove(); else have.add(j); } let h = ''; const any = anySolo(); for (let j = a; j < b; j++) if (!have.has(j)) h += rowHTML(j, i, from, to, any); if (h) el.insertAdjacentHTML('beforeend', h); }
function fillBars() {
  const w = bw(), x = $('gs').scrollLeft, v = view(), n = nbars(), lo = x - v * .7, hi = x + v * 1.7, ps = parts(), px = w / steps(), want = new Map, gy = $('gs').scrollTop, ra = Math.max(0, Math.floor(gy / RH / 4 - .6) * 4), rb = Math.min(GL.length, Math.ceil((gy + $('gs').clientHeight - hd()) / RH / 4 + .6) * 4), moved = ra !== ui.ra || rb !== ui.rb; ui.ra = ra; ui.rb = rb;
  for (let i = Math.max(0, Math.floor(lo / w)); i < Math.min(n, Math.ceil(hi / w)); i++) ps.forEach(([a, b], j) => { if (i * w + b * px > lo && i * w + a * px < hi) want.set(i * 8 + j, [i, a, b]); });
  for (const [k, el] of shown) if (!want.has(k)) { el.remove(); shown.delete(k); }
  if (moved) for (const [k, el] of shown) fillRows(el, want.get(k), ra, rb);
  for (const [k, [i, a, b]] of want) if (!shown.has(k)) { const el = document.createElement('div'), [si, pb] = lay().at[i]; el.className = 'bar' + (pb || a ? '' : ' s0') + (!a && i === segBar() ? ' ls' : ''); el.dataset.b = i; el.style.cssText = `left:${i * w + a * px}px;width:${(b - a) * px}px;--c:${col(S.pats[si].k)}`; el.innerHTML = partHTML(i, a, b); fillRows(el, [i, a, b], ra, rb); $('bb').append(el); shown.set(k, el); if (hasSong()) wave(el.querySelector('.wv'), i, a / steps(), b / steps(), (b - a) * px); }
}
function wave(cv, i, from, to, w) { const H = mine.side ? 18 : 28, mid = H / 2, dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'), a0 = barF(i), all = barF(i + 1) - a0, a = a0 + all * from, d = all * (to - from), pk = audio.pk; cv.width = w * dpr; cv.height = H * dpr; g.scale(dpr, dpr); g.fillStyle = '#b99aff'; for (let x = 0; x < w; x += 3) { const k = Math.floor((a + d * x / w) * 100), e = Math.max(k + 1, Math.floor((a + d * (x + 3) / w) * 100)); let m = 0; for (let j = Math.max(0, k); j < e && j < pk.length; j++) if (pk[j] > m) m = pk[j]; const v = Math.max(.6, m * (mid - 2)); g.fillRect(x, mid - v, 2, v * 2); } }
const BOX = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.500h9M17 6.500h3M4 12h2M10 12h10M4 17.500h8M16 17.500h4"/><circle cx="15" cy="6.500" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="14" cy="17.500" r="2"/></svg>';
const HITS = ['', 'Soft', 'Normal', 'Accent', 'Flam', 'Double', 'Quad'], withHit = l => { const t = S.tracks[l.id], h = t.hit; return [verOf(l), h && h !== ui.brush && HITS[h], t.tap && speedName(t.tap)].filter(Boolean).join(' · '); };
// A voice named for its instrument and then its version, like Udu slap, is shown with the part that tells it apart on top and the instrument underneath.
const split2 = l => { const m = /^(\S+) (.*\S?)$/.exec(l.name.replace(/ \d+$/, '')), v = l.vars[S.tracks[l.id].v].toLowerCase(); return !l.own && m && m[2] && kindOf(l).toLowerCase().startsWith(m[1].toLowerCase()) && m[2].toLowerCase().endsWith(v.split(/[ ,]+/).pop()) ? [m[2][0].toUpperCase() + m[2].slice(1), kindOf(l)] : null; };
const echoed = (l, v) => { const q = split2(l); return q ? q[1] : l.name.toLowerCase() !== v.toLowerCase() ? v : kindOf(l) === l.name ? '' : kindOf(l); };
const verOf = l => l.own && !strikeKeys(S.own[l.id]).every(k => own.has(k)) ? 'Sound not here yet' : echoed(l, l.vars[S.tracks[l.id].v]), numHTML = (l, full) => { const q = !full && split2(l), m = /^(.*\S) (\d+)$/.exec(l.name); if (q) return `<em>${esc(q[0])}</em>${m ? m[2] : ''}`; return m && m[2] === '1' && !rack().some(x => x.name === m[1] + ' 2') ? `<em>${esc(m[1])}</em>` : m ? `<em>${esc(m[1])}</em>${m[2]}` : `<em>${l.nm}</em>`; };
const plainName = (l, full) => numHTML(l, full).split('<em>').join('').split('</em>').join(' ').trim();
function drawGrid() {
  settle(); sideFit(); const L = GL = gridLanes(), any = anySolo(), short = mine.side && codesFor(L), g = $('grid'), w = bw(), n = nbars(), x = $('gs').scrollLeft, h = hd(); g.style.setProperty('--cw', cw() + 'px'); g.style.setProperty('--rh', RH + 'px'); g.style.width = GW + n * w + Math.max(176, view() - w) + 'px'; g.style.height = h + L.length * RH + 'px';
  const none = !L.some(Boolean); $('p-beat').classList.toggle('bare', none); $('start').hidden = !none; g.style.height = h + (L.length + 1) * RH + 10 + 'px'; g.style.setProperty('--gh', h + L.length * RH + 'px');
  $('labs').innerHTML = `<div class="cn" style="height:${h}px"><button id="starts">Starter beats</button><button id="say" aria-label="Column names: ${ui.say ? 'counting, 1 e and a. Switch to step numbers' : 'step numbers. Switch to counting, 1 e and a'}">${ui.say ? '1 e &amp; a' : '1 2 3 4'}<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l-2.5-2.5L4 5M2 7.5h9M12 6l2.5 2.5L12 11M14 8.5H5" transform="translate(0 .5)"/></svg></button>${hasSong() ? '<span>Recording</span>' : ''}</div>`
    + L.map((l, j) => { if (!l) return `<button class="slot" data-slot="${j}" aria-label="Empty slot ${j + 1}. Pick a voice"><b>+</b><span>Empty</span></button>`; const t = S.tracks[l.id]; if (short) return `<button class="lab${t.mute || (any && !t.solo) ? ' off' : ''}" data-id="${l.id}" aria-label="${l.nm}, ${verOf(l)}. Tap to hear it and see its name. Hold to duplicate or delete it">${esc(short[j])}</button>`; return `<div class="vl"><button class="lab${t.mute || (any && !t.solo) ? ' off' : ''}" data-id="${l.id}" aria-label="${l.nm}, ${verOf(l)}. Tap to hear it. Hold to duplicate or delete it"><span>${numHTML(l)}</span><small>${withHit(l)}${t.tune ? ' ' + (t.tune > 0 ? '+' : '') + t.tune : ''}</small></button><button class="bx" data-box="${l.id}" aria-label="Options for ${l.nm}">${BOX}</button></div>`; }).join('')
    + `<button class="slot" id="addslot" data-slot="${mine.side && S.rack.includes('') ? S.rack.indexOf('') : S.rack.length}" aria-label="Add a voice"><b>+</b></button>`;
  for (const el of shown.values()) el.remove(); shown.clear(); mark(); $('gs').scrollLeft = x; fillBars(); drawSeg(); $('endadd').style.left = GW + n * w + 14 + 'px'; $('endadd').style.top = h + 14 + 'px'; press($('zoom'), ui.zoom); for (const b of $('zoom').children) { const v = +b.dataset.v; b.textContent = '1/' + 64 / v + (ui.tri ? 'T' : ''); b.setAttribute('aria-label', '1/' + 64 / v + (ui.tri ? ' triplets' : ' notes')); b.hidden = ui.tri && v === 1; b.disabled = ui.tri && v === 8 && !fits(8); } $('tri').setAttribute('aria-pressed', ui.tri); press($('brush'), ui.brush); drawFollow();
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
function fmt(p, v) { if (p === 'duck.dip') return '−' + v + ' dB'; if (p.startsWith('duck.')) return v + ' ms'; if (p === 'rollFeel') return v ? pct(v) : 'Off'; if (p === 'vary') return v ? pct(v) : 'Off'; if (p === 'padSnap') return v === 0 ? 'As played' : v === 1 ? 'On grid' : pct(v) + ' on grid'; const k = p.split('.').pop(), id = p.split('.')[1], un = /^(.*\.ins\.\d+)\.(\w+)$/.exec(p); if (un) return FXR.fmt(path(un[1]).t, un[2], v); if (k === 'tune') { const hz = noteHz(id); return semi(v) + (hz ? ' · ' + noteOf(hz * Math.pow(2, (v + S.tracks[id].fine / 100) / 12)) : ''); } if (k === 'fine') return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '¢'; if (k === 'pan') return Math.abs(v) < .02 ? 'Centre' : (v < 0 ? 'L ' : 'R ') + Math.round(Math.abs(v) * 100); if (k === 'tone') return Math.abs(v) < .02 ? 'Flat' : (v < 0 ? 'Darker ' : 'Brighter ') + Math.round(Math.abs(v) * 100); if (k === 'hard') return Math.abs(v) < .02 ? 'As it comes' : (v < 0 ? 'Softer ' : 'Harder ') + Math.round(Math.abs(v) * 100); if (k === 'grit') return v ? pct(v) : 'Clean'; if (k === 'dec') return v.toFixed(2) + '×'; if (k === 'att') return v ? Math.round(swell(v) * 1000) + ' ms' : 'Instant'; if (k === 'drop') return v ? semi(v) : 'Its own';
  if (k === 'pdec') { const l = lane(id), ms = SYN.fallTime(l && !l.own ? l.src || id : '', S.tracks[id].v) * slower(v) * 1000; return Math.round(ms) + ' ms'; } if (k === 'gap') return Math.round(v * 1000) + ' ms ahead'; if (k === 'soft' || k === 'acc') return pct(v) + ' of normal'; if (k === 'swing') return v < 51 ? 'Straight' : Math.round(v) + '%' + (Math.round(v) === 67 ? ' triplet' : ''); if (k === 'speed') return pct(v) + (v === 1 ? '' : ' · ' + bpmText(Math.round(S.bpm * v * 10) / 10) + ' BPM'); return pct(v); }
const path = p => p.split('.').reduce((o, k) => o[k], S);
const fill = (v, a, b) => `--f:${((v - a) / (b - a) * 100).toFixed(1)}%`;
const range1 = (p, a, b, st, label) => { const v = path(p); return `<input type="range" id="s-${p.replace(/\./g, '-')}" data-p="${p}" min="${a}" max="${b}" step="${st}" value="${v}" style="${fill(v, a, b)}" aria-label="${label}">`; };
const slide = (label, p, a, b, st) => `<div class="sl"><span>${label}</span><output>${fmt(p, path(p))}</output>${range1(p, a, b, st, label)}</div>`;
const chips = (box, list, on) => `<div class="chips" data-box="${box}">${list.map(([v, n]) => `<button data-v="${v}" aria-pressed="${String(v) === String(on)}">${n}</button>`).join('')}</div>`;

// ---------- made-up drums to real ones, all at once ----------
const unreal = () => rack().filter(l => !l.own && SYN.realOf(l.src || l.id, S.tracks[l.id].v) !== undefined);
const realHTML = () => { const L = unreal(); return L.length ? `<button data-real="1" class="tall" style="width:100%;margin-top:14px">Use real drums<small>Swaps ${L.length === 1 ? L[0].nm : L.length + ' voices'} for recordings of real ones. Your hits and dials stay.</small></button>` : ''; };
function goReal() {
  const L = unreal(); if (!L.length) return;
  for (const l of L) { const t = S.tracks[l.id], was = noteHz(l.id), st = t.tune + t.fine / 100; t.v = SYN.realOf(l.src || l.id, t.v); const now = noteHz(l.id); if (st && was && now) { let d = 12 * Math.log2(was / now) + st; d -= 12 * Math.round(d / 12); t.tune = Math.round(d); t.fine = Math.round((d - t.tune) * 100); } }   // one you'd tuned stays on its note
  ready().apply(); commit(); drawAll(); toast(`${named(L)} ${L.length > 1 ? 'are' : 'is'} real now. Undo puts ${L.length > 1 ? 'them' : 'it'} back.`, 4200);
}
function drawMix() {
  press($('mixp'), ui.mix); const fx = ui.mix === 'fx' || ui.mix === 'bus' || ui.mix === 'duck', R = { vol: [0, 1.5, .01], verb: [0, 1, .01], pan: [-1, 1, .02] }[ui.mix]; $('mixl').hidden = fx; $('fx').hidden = !fx; const L = rack();
  if (!fx) $('mixl').innerHTML = L.map(l => { const t = S.tracks[l.id]; return `<div class="mr" data-id="${l.id}"><button data-open="1">${plainName(l, 1)}</button>${range1('tracks.' + l.id + '.' + ui.mix, ...R, l.nm + ' ' + ui.mix)}<button class="m" aria-pressed="${!!t.mute}" aria-label="Mute ${l.nm}">M</button><button class="s" aria-pressed="${!!t.solo}" aria-label="Solo ${l.nm}">S</button></div>`; }).join('') || '<p>No voices yet. Pick some on the Beat tab and they show up here.</p>', ui.mix === 'vol' && $('mixl').insertAdjacentHTML('beforeend', realHTML());
  else if (ui.mix === 'duck') $('fx').innerHTML = duckHTML();
  else if (ui.mix === 'bus') $('fx').innerHTML = `<p>A bus is a pipe several voices share. Put an effect on it and they all go through the same one.</p>` + ['a', 'b'].map(k => { const b = S.buses[k], K = k.toUpperCase(); return `<div class="card" data-bus="${k}"><div class="r"><h3 class="x">Bus ${K}</h3><button data-bm="${k}" aria-pressed="${!!b.mute}">Mute</button></div>${L.length ? `<div class="chips">${L.map(l => `<button data-to="${l.id}" aria-pressed="${S.tracks[l.id].bus === k}">${l.nm}</button>`).join('')}</div>` : '<p>Pick some voices on the Beat tab first.</p>'}${slide('Volume', `buses.${k}.vol`, 0, 1.5, .01)}${slide('Reverb', `buses.${k}.verb`, 0, 1, .01)}${insHTML(`buses.${k}.ins`)}</div>`; }).join('') + `<div class="card"><h3>All the drums</h3>${insHTML('fx.ins')}</div>`;
  else $('fx').innerHTML = `<div class="card"><h3>Reverb</h3>${chips('rv', [['room', 'Room'], ['plate', 'Plate'], ['spring', 'Spring'], ['hall', 'Hall'], ['church', 'Church']], S.fx.type)}${slide('Amount', 'fx.amt', 0, 1.5, .01)}${slide('Size', 'fx.size', 0, 1, .05)}<p>Each voice’s own send is under Reverb.</p></div><div class="card" style="margin-top:12px"><h3>Drum bus</h3>${slide('Drive', 'fx.drive', 0, 1, .01)}${slide('Compression', 'fx.glue', 0, 1, .01)}${slide('Drums', 'fx.drums', 0, 1.5, .01)}${slide('Everything', 'fx.master', 0, 1.2, .01)}</div><div class="card" style="margin-top:12px"><h3>Feel</h3>${slide('Swing', 'swing', 50, 75, 1)}${chips('sw', [[4, 'Swing the 16ths'], [8, 'Swing the 8ths']], S.swon)}${slide('Looseness', 'human', 0, 1, .01)}</div>`;
}
// Three starting points: [how far, how fast it drops, how fast it comes back]. Pump comes back just as the next beat lands.
const DUCKS = { soft: ['Gentle', () => [4, 10, 180]], firm: ['Firm', () => [8, 4, 260]], pump: ['Pump', () => [16, 2, clamp(Math.round(6000 / (S.bpm * speed())) * 10, 40, 1500)]] }, duckLike = () => Object.keys(DUCKS).find(k => DUCKS[k][1]().every((v, i) => v === [S.duck.dip, S.duck.fall, S.duck.rise][i])) || '';
function firstPush() { const L = rack(), low = L.filter(l => noteHz(l.id)).sort((a, b) => noteHz(a.id) - noteHz(b.id))[0], l = L.find(x => (x.src || x.id) === 'kick') || low || L[0]; return l ? [l.id] : []; }
function duckPic() {                                           // two hits a beat apart, and how loud the rest stays between them
  const B = 60 / (S.bpm * speed()), W = B * 2.3, t1 = B * .15, e1 = dipStep(null, t1, 1), e2 = dipStep(e1, t1 + B, 1), to = dipTo(S.duck.dip), X = t => (t / W * 320).toFixed(1), y = t => (14 + (t < t1 ? 0 : dipAt(t < e2.t ? e1 : e2, t)) * (1 - to) * 78).toFixed(1); let d = ''; for (let i = 0; i <= 320; i++) d += `L${i} ${y(i / 320 * W)}`;
  return `<svg id="duckp" viewBox="0 0 320 96" role="img" aria-label="The rest drops by ${Math.round((1 - to) * 100)}% at each hit and is ${dipAt(e1, t1 + B) < .06 ? 'back up before the next beat' : 'still coming back when the next beat lands'}"><path d="M0 96${d}L320 96Z" fill="#e0ab4838"/><path d="M${d.slice(1)}" fill="none" stroke="#e0ab48" stroke-width="2.5"/>${[t1, t1 + B].map(t => `<path d="M${X(t)} 2V94" stroke="#f0e2c4" stroke-width="2" stroke-dasharray="3 4"/>`).join('')}</svg>`;
}
function duckHTML() {
  const D = S.duck, L = rack(), on = duckOn(), head = `<div class="card"><div class="r"><h3 class="x">Ducking</h3>${on ? '<button data-dk="on" aria-pressed="true">On</button>' : ''}</div><p>When a drum you pick hits, your recording or the other drums step back for a moment, so the hit comes through.</p>${on ? '' : `<button data-dk="on" class="go" ${L.length ? '' : 'disabled'}>Turn it on</button>${L.length ? '' : '<p>Pick some voices on the Beat tab first.</p>'}`}</div>`;
  if (!on) return head; const by = D.by.filter(id => S.rack.includes(id)), rest = L.filter(l => !by.includes(l.id)), say = !by.length ? 'Pick at least one drum, or nothing will dip.' : D.what !== 'drums' && !S.song ? `There’s no recording in this beat yet${D.what === 'both' ? ', so only the drums dip' : ', so nothing dips'}.` : D.what === 'drums' && !rest.length ? 'Every drum is picked, so there are none left to dip.' : by.every(id => !pushesDuck(id)) ? 'The drum you picked is muted or kept quiet by a solo, so nothing dips.' : '';
  return head + `<div class="card"><h3>When this hits</h3><div class="chips">${L.map(l => `<button data-by="${l.id}" aria-pressed="${by.includes(l.id)}">${l.nm}</button>`).join('')}</div><h3>This steps back</h3><div class="seg" data-box="dw">${[['song', 'Recording'], ['drums', 'Other drums'], ['both', 'Both']].map(([v, n]) => `<button data-v="${v}" aria-pressed="${D.what === v}">${n}</button>`).join('')}</div>${D.what !== 'drums' ? `<h3>How much of the recording</h3><div class="seg" data-box="dl"><button data-v="0" aria-pressed="${!D.low}">All of it</button><button data-v="1" aria-pressed="${!!D.low}">Just the low end</button></div>` : ''}${say ? `<p role="status">${say}</p>` : ''}</div>
  <div class="card"><h3>The dip</h3>${duckPic()}<p>Each dotted line is a hit, one beat apart.</p>${chips('dp', Object.entries(DUCKS).map(([k, [n]]) => [k, n]), duckLike())}${slide('How far', 'duck.dip', 1, 24, 1)}${slide('How fast it drops', 'duck.fall', 1, 80, 1)}${slide('How fast it comes back', 'duck.rise', 40, 1500, 10)}</div>`;
}
function duckLive() { const p = $('duckp'); if (!p || !S.duck) return; p.outerHTML = duckPic(); const k = duckLike(); for (const b of document.querySelectorAll('[data-box=dp] button')) b.setAttribute('aria-pressed', b.dataset.v === k); }
// ---------- effects, wherever they sit: p is the path to the list, like tracks.kick.ins or buses.a.ins ----------
function insHTML(p) {
  const L = path(p); return `<div class="ins" data-ins="${p}">${L.map((x, i) => { const K = FXR.KINDS[x.t]; return `<div class="unit${x.on ? '' : ' off'}"><div class="r"><h4 class="x">${K.name}</h4>${L.length > 1 ? `<button data-fx="up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Move ${K.name} earlier">↑</button>` : ''}<button data-fx="on" data-i="${i}" aria-pressed="${!!x.on}">${x.on ? 'On' : 'Off'}</button><button data-fx="x" data-i="${i}" aria-label="Take ${K.name} off">✕</button></div>${x.on ? K.p.map(([k, n, a, b, st]) => slide(n, `${p}.${i}.${k}`, a, b, st)).join('') : ''}</div>`; }).join('')}${L.length < FXR.MAX ? `<button data-fx="add">+ ${L.length ? 'Another effect' : 'Add an effect'}</button>` : ''}</div>`;
}
function fxChanged() { ready().apply(); commit(); drawMix(); if ($('d-voice').open) drawVoice(); if (!E.on && $('d-voice').open) audition(ui.lane); }
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-fx]'); if (!b) return; const p = b.closest('[data-ins]').dataset.ins, L = path(p), i = +b.dataset.i, a = b.dataset.fx;
  if (a === 'add') { ui.fxat = p; $('pickb').innerHTML = `<div class="r"><h2 class="x">Add an effect</h2><button data-a="close">Cancel</button></div><div class="opts">${Object.entries(FXR.KINDS).map(([k, x]) => `<button class="tall" data-kindfx="${k}">${x.name}<small>${x.say}</small></button>`).join('')}</div>`; $('d-pick').showModal(); $('d-pick').scrollTop = 0; return; }
  if (a === 'on') L[i].on = L[i].on ? 0 : 1; if (a === 'x') L.splice(i, 1); if (a === 'up') L.splice(i - 1, 0, ...L.splice(i, 1)); fxChanged();
});
function drawHush() {
  const L = soloed(), n = L.length; $('hush').hidden = !n;
  if (n) $('hush').innerHTML = `<p class="x"><b>Solo is on.</b> Only ${esc(named(L))} ${n > 1 ? 'play' : 'plays'}.</p><button class="go">Turn it off</button>`;
}
// Pads fill the screen: a row that's short shares out its width, so there's never a hole. n pads in rows of up to c, as even as they'll go.
const WIDE = matchMedia('(min-width:760px)'); WIDE.addEventListener('change', () => drawPads());
function padRows(n, c) { const R = Math.max(1, Math.ceil(n / c)), k = Math.floor(n / R), more = n % R; return Array.from({ length: R }, (_, i) => k + (i < more ? 1 : 0)); }
function padFit(n) {                                          // how many thin columns to lay out, and how many each pad covers
  const rows = padRows(n, S.padCols + (WIDE.matches ? 2 : 0)), a = rows[0], b = rows[rows.length - 1], gcd = (x, y) => y ? gcd(y, x % y) : x, all = a * b / gcd(a, b); return [all, rows.flatMap(k => Array(k).fill(all / k))];
}
function drawPads() {
  if (ui.drag) { ui.drag.again = true; return; } if (![2, 3, 4].includes(S.padCols)) S.padCols = 2;
  drawHush(); drawFreeBar(); drawTook(); lean(); drawBack();
  if (ui.set !== 4) ui.set = 1; const notes = ui.set === 4, taking = !notes && R.quick && (R.on || R.wait), set = ui.setup && !notes, up1 = padsUp(); if (ui.move && (notes || taking || set || FT.on || ui.rec || up1 < 2 || ui.tab !== 'pads')) ui.move = false; const mv = ui.move; drawRec(); drawTop(notes, up1); press($('pset'), ui.set); $('padset').hidden = notes; $('padset').setAttribute('aria-pressed', set); $('padset').textContent = set ? 'Done' : 'Set up'; $('padset').disabled = FT.on; $('notes').hidden = !notes; $('padcfg').hidden = !set; $('nopads').hidden = notes || taking || S.pads.some(Boolean); $('setb').disabled = FT.on || R.on || R.wait; $('pad').classList.toggle('nt', notes); $('pad').classList.toggle('set', set); $('pad').classList.toggle('mv', !!mv); $('pad').style.gridTemplateColumns = '';
  if (notes) { drawNotes(); return; }
  if (set) $('padcfg').innerHTML = `<p>Tap a pad’s small box for its options. Choose Pad rolls to set the rate for that drum. T means triplet.</p><div class="r"><div class="seg x" data-box="pc" aria-label="Pad size">${[[2, 'Big'], [3, 'Medium'], [4, 'Small']].map(([v, n]) => `<button data-v="${v}" aria-pressed="${v === S.padCols}">${n}</button>`).join('')}</div><button data-z="1" aria-pressed="${!!S.zones}">Soft edges</button></div><label class="r"><span class="x">Hold a pad to roll</span><select id="rollsel">${rollOptions()}</select></label>${S.roll ? `<div class="sl"><span>Hold this long before it rolls</span><output>${waitText()}</output><input type="range" id="rollwait" min="100" max="1000" step="10" value="${mine.wait}" style="${fill(mine.wait, 100, 1000)}" aria-label="Hold this long before it rolls"></div>` : ''}${slide('Natural rolls', 'rollFeel', 0, 1, .02)}${slide('Pad timing', 'padSnap', 0, 1, .01)}${slide('Vary strength', 'vary', 0, 1, .02)}<div class="r"><p class="x">Makes the hits you recorded land harder and softer, each one differently.</p><button data-a="deal">Shuffle</button></div>`;
  const off = taking ? ' disabled' : '', L = S.pads.map((id, j) => [id && lane(id), j]).filter(([l, j]) => l || taking && j === ui.takeAt); if (taking && ui.takeAt >= S.pads.length) L.push([null, ui.takeAt]); const [all, span] = padFit(Math.max(1, L.length)), w = i => `grid-column:span ${span[i]}`;
  $('pad').dataset.pc = S.padCols; $('pad').classList.toggle('many', S.padCols === 2 && L.length > 8); $('pad').style.gridTemplateColumns = `repeat(${all},minmax(0,1fr))`;
  $('pad').innerHTML = L.length ? L.map(([l, j], i) => taking && j === ui.takeAt ? `<div class="tk" style="${w(i)}">${takeHTML()}</div>` : `<div class="pd${hushed(l.id) ? ' hush' : ''}" data-p="${j}" style="${w(i)}"><button data-id="${l.id}"${off}><b>${plainName(l)}</b><small>${hushed(l.id) || withHit(l)}${SH.on && l.id === shakeId() ? ' · Shake' : ''}</small></button><button class="bx" data-box="${l.id}" aria-label="Options for ${l.nm}"${off}>${BOX}</button></div>`).join('') : `<button class="slot" data-slot="0" aria-label="Add your first pad"><b>+</b><span>Add your first pad</span></button>`;
}
// The same voice at sixteen pitches, low at the bottom. A pad's number is the one its square shows on the grid.
const SCALES = { major: ['Major', [0, 2, 4, 5, 7, 9, 11]], minor: ['Minor', [0, 2, 3, 5, 7, 8, 10]], five: ['Five notes', [0, 2, 4, 7, 9]], all: ['Every note', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]] };
const noteLane = () => lane(ui.nid) || roster(S).mine.slice(-1)[0] || rack()[0] || BY.bell;
const noteKeys = () => { const out = []; for (let n = ui.low; n <= 24 && out.length < 16; n++) if (SCALES[ui.scale][1].includes((n + 24) % 12)) out.push(n); return out; };
function drawNotes() {
  const L = noteLane(), keys = noteKeys(), rows = []; for (let i = 0; i < keys.length; i += 4) rows.unshift(keys.slice(i, i + 4));
  const opts = list => list.map(l => `<option value="${l.id}"${l.id === L.id ? ' selected' : ''}>${l.nm}</option>`).join(''), mine = rack(), seenK = new Set, rest = BASE.filter(l => !S.rack.includes(l.id) && !SYN.RETIRED.includes(l.syn || l.id) && !seenK.has(kindOf(l)) && seenK.add(kindOf(l))).map(l => ({ ...l, nm: kindOf(l) }));
  $('notes').innerHTML = `<div class="r"><select id="nv" aria-label="Voice to play">${mine.length ? `<optgroup label="In your beat">${opts(mine)}</optgroup>` : ''}<optgroup label="Everything else">${opts(rest)}</optgroup></select><select id="ns" aria-label="Scale">${Object.entries(SCALES).map(([k, [n]]) => `<option value="${k}"${k === ui.scale ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
  <div class="r"><button data-o="-12"${ui.low <= -24 ? ' disabled' : ''}>Lower</button><button data-o="12"${keys[keys.length - 1] >= 24 ? ' disabled' : ''}>Higher</button>${L.own ? `<button data-mono="1" aria-pressed="${L.mono}">One at a time</button>` : ''}</div>`;
  $('pad').innerHTML = rows.map(r => r.map(n => `<button data-n="${n}"${n % 12 ? '' : ' class="root"'} aria-label="${L.nm}, ${n ? Math.abs(n) + ' semitones ' + (n > 0 ? 'up' : 'down') : 'its own pitch'}">${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}${n % 12 ? '' : `<small>${n ? 'octave' : 'own pitch'}</small>`}</button>`).join('') + '<i></i>'.repeat(4 - r.length)).join('');
}

const clock = f => { f = Math.max(0, f); return Math.floor(f / 60) + ':' + String(Math.floor(f % 60)).padStart(2, '0') + '.' + Math.floor(f % 1 * 10); };
function drawSong() {
  const el = $('song'), song = S.song, have = hasSong();
  let h = `<div id="song-audio-tools" class="card">
    <div class="r"><button id="import-song-audio" class="x">${song && have ? 'Replace recording' : 'Import WAV'}</button>
    <button id="export-song-wav" class="x go" aria-haspopup="dialog">Export WAV</button></div>
    <p>${have ? 'To replace this recording, choose or drop an audio file here.' : 'Choose or drop a backing track here. WAV, MP3 and M4A work.'}</p></div>`;
  if (!song) h += `${canMic ? '<button id="take1" class="tall">Record guitar or voice<small>Play or sing along to the beat, right here.</small></button>' : ''}<button id="sampleGuitar">Try the example guitar <small>An 11-second recording to practise lining up downbeats.</small></button>` + restCard();
  else if (!have && pull.on) h += `<div class="card" role="status"><h3>Getting ${esc(song.name)}… <span id="pulln" class="num">${pull.pct}%</span></h3><p>It was saved with this beat. After this it’s kept on this device.</p></div>`;
  else if (!have) h += `<p>Import <strong>${esc(song.name)}</strong> to line this saved beat up with its recording again.</p><button id="sdrop">Remove the song from this beat</button>`;
  else {
    h += `<div class="card"><div class="r"><h3 class="x" style="overflow-wrap:anywhere">${esc(song.name)}</h3></div><div class="sl"><span id="stm">0:00.0</span><output>${clock(audio.buf.duration)}</output><input type="range" id="seek" min="0" max="${audio.buf.duration}" step="0.05" value="${ui.pos}" aria-label="Song position"></div><div class="r"><button id="sp" class="x go">${E.on ? 'Pause' : 'Play'}</button><button id="smute" aria-pressed="${!!song.mute}">Mute song</button></div>${slide('Song volume', 'song.vol', 0, 1.5, .01)}${ducksSong() && S.duck.by.some(pushesDuck) ? `<p>It steps back when ${esc(named(rack().filter(l => pushesDuck(l.id)))) || 'a drum'} ${S.duck.by.filter(pushesDuck).length > 1 ? 'hit' : 'hits'}. That’s under Mix, then Duck.</p>` : ''}</div>`;
    h += `<div class="card"><h3>Line up the beat</h3>`;
    if (ui.hint === 'busy') h += '<p>Listening for the tempo…</p>'; else if (ui.hint && !song.map) h += `<p>Sounds like about ${ui.hint.bpm} BPM. A guess, so check it with the metronome up top.</p><div class="r"><button data-h="1" class="x">Use ${ui.hint.bpm}</button><button data-h=".5">${bpmText(Math.round(ui.hint.bpm * 5) / 10)}</button><button data-h="2">${bpmText(Math.round(ui.hint.bpm * 20) / 10)}</button></div>`;
    if (song.map) h += `<p>${song.heard ? 'The grid follows the recording, bar by bar,' : 'The grid follows your taps'} over ${song.map.length} bars, averaging ${bpmText(Math.round(S.bpm * 10) / 10)} BPM.</p><div class="r"><button id="retap" class="x">${song.heard ? 'Tap along instead' : 'Tap again'}</button><button id="untap" class="x">Use a steady tempo</button></div>`;
    else h += `<p>Set the BPM up top, then put bar 1 where the first bar starts. If the recording has no click track, tap along so the grid follows you.</p><div class="r"><button id="one" class="x">Bar 1 starts here</button><button id="retap" class="x">Tap along</button></div>`;
    h += `<div class="sl"><span>Bar 1</span><output id="offo">${offText()}</output></div><div class="r">${[[-1, '− beat'], [-.02, '−20 ms'], [-.005, '−5'], [.005, '+5'], [.02, '+20 ms'], [1, '+ beat']].map(([v, n]) => `<button class="x" style="padding:0 4px" data-n="${v}">${n}</button>`).join('')}</div></div>`;
    h += `<div class="card"><h3>Downbeat pins</h3><p>${song.pins && song.pins.length ? song.pins.length + (song.pins.length === 1 ? ' bar is' : ' bars are') + ' pinned to the recording.' : 'Place a bar line directly on a strum or drum hit.'}</p><button id="editpins">Edit downbeat pins</button></div>`;
    h += restCard();
    h += `<div class="card">${slide('Speed, same pitch', 'speed', .5, 1.5, .01)}<p id="spn">Slows or speeds up the song and the beat together.</p></div>`;
  }
  h += secsHTML(have) + `<div class="card"><h3>All done?</h3><p>${have ? 'Mix your recording and its drums into one new song file.' : 'Turn the beat into one audio file.'}</p><button id="finish" class="go">Make the finished track</button></div>`;
  el.innerHTML = h; paintPos();
  if ($('d-pins').open) {
    if (!have || song.key !== pinEdit.key) $('d-pins').close();
    else if (pinEdit.pins !== song.pins || pinEdit.map !== song.map || pinEdit.first !== barF(0) || pinEdit.duration !== barDur()) selectPinBar(pinEdit.bar);
  }
}
const plural = n => n + (n === 1 ? ' bar' : ' bars');
function secsHTML(have) {
  const n = nbars(), m = have ? recBars() : 0;
  return `<div class="card"><div class="r"><h3 class="x">Sections</h3><span class="num">${plural(n)}</span></div><p>They play left to right with no gap. Tap one to move, copy, resize or delete it.</p>
  <div class="chain">${S.pats.map((p, i) => `<button data-sec="${p.id}" style="--c:${col(p.k)}" aria-label="Section ${lab(i)} ${esc(p.name)}, ${plural(p.bars)}"><b>${lab(i)}</b>${p.name ? esc(p.name) + ' · ' : ''}${p.bars}</button>`).join('')}</div>
  <div class="r"><button id="addnew" class="x go">New section</button><button id="repo" class="x">Repeat some bars</button></div><button id="mapo">See the whole song</button>
  ${have ? '<button id="partsb" class="tall">Break the song into parts<small>Listens for where the song changes, then lays a section over each part.</small></button>' : ''}
  ${have && n < m && !S.pats[S.pats.length - 1].fit ? `<p>Your drums cover ${n} of the recording’s ${plural(m)}.</p><button id="fillout">Repeat ${lab(S.pats.length - 1)} to the end of the recording</button>${S.pats.length > 1 ? `<button id="fillall">Repeat the whole song, A to ${lab(S.pats.length - 1)}, to the end</button>` : ''}` : ''}
  ${S.park.length ? `<h3>Not in the song</h3><p>You made these before the grid became one long song.</p><ul class="lib">${S.park.map(p => `<li><div><strong>${esc(p.name || 'No name')}</strong><small>${plural(p.bars)}</small></div><button data-pa="${p.id}">Add to the end</button><button data-pd="${p.id}">Delete</button></li>`).join('')}</ul>` : ''}</div>`;
}
const offText = () => S.song.pins && S.song.pins.length ? 'at ' + barF(0).toFixed(3) + ' s' : S.song.map ? (S.song.heard ? 'bars' : 'taps') + ' moved ' + (S.song.off >= 0 ? '+' : '') + Math.round(S.song.off * 1000) + ' ms' : 'at ' + S.song.off.toFixed(3) + ' s';
function drawSpeed(busy) { const n = $('spn'); if (n) n.textContent = busy || 'Slows or speeds up the song and the beat together.'; drawHead(); }
function paintPos() { const s = $('seek'); if (s && !ui.seeking) { s.value = ui.pos; s.style.setProperty('--f', (ui.pos / s.max * 100).toFixed(2) + '%'); } const t = $('stm'); if (t) { const b = barAt(ui.pos); t.textContent = clock(ui.pos) + (b >= 0 ? ' · bar ' + (b + 1) : ' · before bar 1'); } }
function drawAll() { drawHead(); drawPats(); drawGrid(); drawMix(); drawPads(); drawSong(); if ($('d-voice').open) { if (lane(ui.lane)) drawVoice(); else $('d-voice').close(); } if ($('d-home').open) drawHome(); fetchOwn(); }

let seen = null;
function frame() {
  if (!E.on) return; E.raf = requestAnimationFrame(frame); if (E.tap) return; const t = heard(); if (E.cin) drawCount(t); if (E.take) { takeRun(t); return; } ui.pos = clamp(fileAt(Math.max(t, E.T)), 0, endF());
  if (ui.tab === 'beat') { mark(); if (following()) { const g = $('gs'), still = segStill(), x = still === null ? Math.max(0, xOf(ui.pos) - view() * .3) : still; if (Math.abs(g.scrollLeft - x) > .5) g.scrollLeft = x; spot(); } } else if (ui.tab === 'song') paintPos(); if ($('d-map').open) mapHead();
  if (ui.tab !== 'pads') return;
  // Flash every voice that landed since the previous frame, including chords.
  const since = seen === null ? t - .06 : seen;
  for (let i = E.log.length - 1; i >= 0 && E.log[i].t > since; i--) {
    if (E.log[i].t <= t) E.log[i].h.forEach(id => lit(id, E.log[i].n));
  }
  seen = t;
}
function lit(id, n = 0) { const b = ui.set === 4 ? noteLane().id === id && $('pad').querySelector(`[data-n="${n}"]`) : $('pad').querySelector(`[data-id="${id}"]`); if (!b) return; b.classList.add('lit'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('lit'), 110); }

// ---------- voice sheet ----------
const ROLLS = ['', 'Trail off', 'Build up', 'Stay level'], ROLLSAY = ['', 'The first one lands hard and the rest fall away. Put an accent partway through to hit it again.', 'They start light and the last one lands hardest.', 'No one hit stands out, apart from a small lean on the beat.'];
function drawVoice() {
  const l = lane(ui.lane), t = S.tracks[l.id], k = 'tracks.' + l.id + '.', hp = ui.pitch[l.id] || 0, b = clamp(ui.vb, 0, nbars() - 1), j = S.rack.indexOf(l.id), fam = family(l);
  const more = (key, title, note, body) => `<details class="card" data-k="${key}"${ui.open.has(key) ? ' open' : ''}><summary><h3>${title}</h3>${note ? `<span>${note}</span>` : ''}</summary>${body}</details>`;
  $('voice').innerHTML = `<div class="r"><h2 class="x">${l.nm}</h2><button data-a="close">Done</button></div>${chips('var', versions(l, t.v), t.v)}
  <div class="r"><button class="x" data-a="mute" aria-pressed="${!!t.mute}">Mute</button><button class="x" data-a="solo" aria-pressed="${!!t.solo}">Solo</button><button class="x" data-a="keep" aria-haspopup="dialog" style="padding:0 4px;white-space:nowrap">Save as new</button></div>
  <div class="hits"><span>New hits</span><div class="seg" data-box="hit" aria-label="Strength of the hits you add">${[1, 2, 3, 4, 5, 6].map(v => `<button data-v="${v}" aria-pressed="${v === brushOf(l.id)}">${HITS[v]}</button>`).join('')}</div></div>
  ${more('touch', 'Pad rolls', t.tap ? speedName(t.tap) + ' on touch' : padRollRate(t) ? speedName(padRollRate(t)) + ' on hold' : 'Off', `<div class="sl"><span>When you touch it</span></div>${chips('tap', [[0, 'One hit'], ...SPEEDS], t.tap)}${t.tap ? `<div class="sl"><span>A quick tap plays</span></div>${chips('tapn', [2, 3, 4, 6, 8, 12].map(n => [n, n]), t.tapn || BURST[t.tap])}<p>The roll starts on touch. Hold the pad to keep it going. T means triplet.</p>` : `<div class="sl"><span>When you hold it</span></div>${chips('hold', [[-1, S.roll ? 'Like the rest (' + speedName(S.roll) + ')' : 'Like the rest (off)'], [0, 'No roll'], ...SPEEDS], t.hold)}<p>Like the rest follows the Roll setting on Pads. T means triplet.</p>`}`)}
  <div class="sls">${slide('Volume', k + 'vol', 0, 1.5, .01)}${slide('Pitch', k + 'tune', -24, 24, l.id === 'funeral' ? .5 : 1)}${slide('Fine tune', k + 'fine', -50, 50, 1)}<div id="fitb">${fitHTML(l.id)}</div>${slide('Length', k + 'dec', .2, 3, .05)}${slide('Tone', k + 'tone', -1, 1, .02)}${slide('Attack hardness', k + 'hard', -1, 1, .02)}${slide('Attack time', k + 'att', 0, 1, .02)}${slide('Pitch drop amount', k + 'drop', -24, 36, 1)}${slide('Pitch drop time', k + 'pdec', -1, 1, .02)}${slide('Drive / grit', k + 'grit', 0, 1, .01)}${slide(l.own ? 'Snap' : SYN.partName(l.src || l.id), k + 'part', 0, 2, .02)}${slide('Reverb', k + 'verb', 0, 1, .01)}${slide('Pan', k + 'pan', -1, 1, .02)}</div>
  ${more('str', 'Soft, accent and flam', '', `<div class="sls">${slide('Soft hits', k + 'soft', ...LIMS.soft, .01)}${slide('Accents', k + 'acc', ...LIMS.acc, .01)}${slide('Flam, first stroke', k + 'gap', ...LIMS.gap, .001)}${slide('First stroke’s level', k + 'lead', ...LIMS.lead, .01)}</div><div class="sl"><span>Change the hits already there</span></div>${chips('scope', [['bar', 'Just bar ' + (b + 1)], ['sec', 'All of section ' + lab(patAt(b))]], ui.scope)}<div class="seg">${[1, 2, 3, 4, 5, 6].map(v => `<button data-mk="${v}">${HITS[v]}</button>`).join('')}</div>`)}
  ${more('dbl', 'Double and quad', speedName(t.dbl), `<div class="sl"><span>How close together</span></div>${chips('dbl', SPEEDS, t.dbl)}<div class="r"><button class="x" data-a="dbl2">Hear a double</button><button class="x" data-a="dbl4">Hear a quad</button></div><p>One hit, two or four strokes. A quad at 1/16 fills a beat. At 1/32 it’s over in half of one.</p>`)}
  ${more('roll', 'Roll shape', S.rollFeel ? ROLLS[rollShape(l.id)] : 'Played like a machine', `<div class="sl"><span>Over a roll, the hits</span></div>${chips('trail', [1, 2, 3].map(n => [n, ROLLS[n]]), rollShape(l.id))}${rollShape(l.id) === 3 ? '' : `<div class="sls">${slide('How much', k + 'fade', 0, 1, .02)}</div>`}<p>${!S.rollFeel ? 'Natural rolls is off, so every hit in a roll is the same. Turn it up under Pads, Set up.' : ROLLSAY[rollShape(l.id)]}</p><button data-a="rollhear">Hear a roll</button>`)}
  ${more('fx', 'Effects', [...t.ins.filter(x => x.on).map(x => FXR.KINDS[x.t].name), t.bus ? 'Bus ' + t.bus.toUpperCase() : ''].filter(Boolean).join(', '), `${insHTML(k + 'ins')}<div class="sl"><span>Send it through</span></div>${chips('bus', [['', 'Nothing else'], ['a', 'Bus A'], ['b', 'Bus B']], t.bus)}<p>A bus is for effects several voices share. Set those under Mix, then Buses.</p>`)}
  ${more('tune', 'Play a tune on it', hp ? semi(hp) : '', `<div class="r"><h3 class="x">Pitch of the next hits you place</h3><button data-a="p-" aria-label="Lower">−</button><span class="num" style="min-width:52px;text-align:center">${semi(hp)}</span><button data-a="p+" aria-label="Higher">+</button></div><p>The number shows on the square.</p>`)}
  ${more('fill', 'Fill its row', '', `${chips('scope', [['bar', 'Just bar ' + (b + 1)], ['sec', 'All of section ' + lab(patAt(b))]], ui.scope)}<div class="chips"><button data-f="16">Every 1/4</button><button data-f="8">Every 1/8</button><button data-f="4">Every 1/16</button><button data-f="2">Every 1/32</button><button data-f="1">Every 1/64</button><button data-f="off">Off-beats</button></div><div class="chips">${[[16, '1/4'], [8, '1/8'], [4, '1/16'], [2, '1/32']].filter(([z]) => z === 16 ? steps() * 3 % 32 === 0 && beat() === 16 : fits(z)).map(([z, n]) => `<button data-f="t${z}">${n} triplets</button>`).join('')}</div><div class="chips"><button data-a="left">Shift left</button><button data-a="right">Shift right</button><button data-a="clear">Clear</button></div>`)}
  ${fam.length > 2 ? more('fam', 'The whole ' + BODY[kin(l)], fam.length + ' pads', `<p>Moves every one of them together, and keeps the differences between them.</p>${[['tune', 'Pitch', 1], ['dec', 'Length', .1], ['vol', 'Volume', .05], ['verb', 'Reverb', .05]].map(([k1, n, d]) => `<div class="r"><span class="x">${n}</span><button data-fam="${k1}" data-d="${-d}" aria-label="${n} down, all of them">−</button><button data-fam="${k1}" data-d="${d}" aria-label="${n} up, all of them">+</button></div>`).join('')}`) : ''}
  ${more('more', 'Name and place', '', `<label class="sl"><span>Name</span><output></output><input type="text" id="oname" maxlength="20" value="${l.nm}" style="grid-column:1/-1"></label><div class="chips"><button data-m="up" ${j > 0 ? '' : 'disabled'}>Move up</button><button data-m="down" ${j >= 0 && j < S.rack.length - 1 ? '' : 'disabled'}>Move down</button><button data-m="swap">Swap for another voice</button></div><p>Swapping keeps the hits.</p>`)}${l.own ? `<div class="card"><h3>You made this voice</h3>${S.own[l.id].strikes ? `<p>${strikeKeys(S.own[l.id]).length} strikes take turns on this pad.</p>` : ''}${chips('mono', [[0, 'Hits can overlap'], [1, 'One note at a time']], l.mono ? 1 : 0)}<p>One at a time is best for a bass line or a melody.</p><button data-a="trim">Trim it again</button></div>` : ''}
  <div class="r"><button class="x" data-a="reset">Reset sound</button>${ui.was && ui.was.id === l.id && JSON.stringify(t) !== ui.was.j ? '<button class="x" data-a="putback">Put it back</button>' : ''}</div>
  <div class="r"><button class="x" data-m="dup">Duplicate</button><button class="x" data-m="del">Delete</button></div>`;
}
function hearRoll(id) {
  const ticks = padRollRate(S.tracks[id]) || 6;
  taste(id, ticks, 1 + Math.ceil(72 / ticks));
}
function taste(id, z, n) {                                     // hear it as it will sound under a finger
  ready(); unlock().then(ok => { if (!ok) return; if (!z) { hit(G, id, ctx.currentTime, 2, 0); return; } const gap = z / 48 * quarter(), t0 = ctx.currentTime + .04; delete HELD[id]; for (let i = 0; i < n; i++) { const [late, push] = stroke(HELD, id, t0 + i * gap, { gap, beat: i ? 0 : 2, exact: true, k: i, len: n }); hit(G, id, t0 + i * gap + late, 2, 0, 0, push); } });
}
const named = L => L.length > 2 ? L.length + ' voices' : L.map(l => l.name).join(' and '), saySolo = () => { const L = soloed(); toast(L.length ? `Only ${named(L)} ${L.length > 1 ? 'play' : 'plays'} now. Tap Solo again to hear the rest.` : 'Everything plays again.', 3400); };
$('d-voice').addEventListener('close', () => drawPads());
function openVoice(id) { ui.lane = id; ui.vb = ui.bar; ui.was = { id, j: JSON.stringify(S.tracks[id]) }; drawVoice(); $('d-voice').showModal(); $('d-voice').scrollTop = 0; }
async function audition(id, lv = 2, p = 0) { ready(); if (await unlock()) hit(G, id, ctx.currentTime, lv, p); }
$('voice').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.dataset.fx || voiceMore(b)) return; const id = ui.lane, t = S.tracks[id], at = clamp(ui.vb, 0, nbars() - 1), P = S.pats[patAt(at)], N = steps(), H = P.hits[id] || (P.hits[id] = {}), a = b.dataset.a, box = b.parentNode.dataset.box;
  if (box === 'var') { t.v = +b.dataset.v; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); drawGrid(); audition(id); return; } if (box === 'scope') { ui.scope = b.dataset.v; drawVoice(); return; } if (box === 'tap' || box === 'tapn' || box === 'hold') { t[box] = +b.dataset.v; if (box === 'tap') t.tapn = 0; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); if (box !== 'hold' || t.hold > 0) taste(id, box === 'hold' ? t.hold : t.tap, t.tap ? t.tapn || BURST[t.tap] : 4); return; } if (box === 'hit') { const v = +b.dataset.v; t.hit = v === ui.brush ? 0 : v; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); drawGrid(); audition(id, v, ui.pitch[id] || 0); return; } if (box === 'mono') { const x = { ...S.own[id] }; if (+b.dataset.v) x.m = 1; else delete x.m; S.own = { ...S.own, [id]: x }; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); return; }
  if (box === 'dbl') { t.dbl = +b.dataset.v; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); audition(id, brushOf(id) === 5 ? 5 : 6, ui.pitch[id] || 0); return; } if (a === 'dbl2' || a === 'dbl4') { if (!Object.keys(H).length) delete P.hits[id]; audition(id, a === 'dbl2' ? 5 : 6, ui.pitch[id] || 0); return; }
  if (box === 'trail') { t.trail = +b.dataset.v; if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); hearRoll(id); return; } if (a === 'rollhear') { if (!Object.keys(H).length) delete P.hits[id]; hearRoll(id); return; }
  if (a === 'close') { if (!Object.keys(H).length) delete P.hits[id]; $('d-voice').close(); return; }
  if (a === 'keep') { if (!Object.keys(H).length) delete P.hits[id]; openKeep(id); return; }
  if (a === 'trim') { if (!Object.keys(H).length) delete P.hits[id]; $('d-voice').close(); openOwn(id); return; }
  if (a === 'fit' || b.dataset.fit || a === 'home') { if (!Object.keys(H).length) delete P.hits[id]; if (a === 'home') openHome(id); else if (a === 'fit') fitOne(id); else tuneTo(id, +b.dataset.fit); return; }
  if (a === 'mute' || a === 'solo') { t[a] = t[a] ? 0 : 1; ready().apply(); if (a === 'solo') saySolo(); }
  if (a === 'p+' || a === 'p-') { ui.pitch[id] = clamp((ui.pitch[id] || 0) + (a === 'p+' ? 1 : -1), -24, 24); audition(id, 2, ui.pitch[id]); }
  if (a === 'reset') { const d = newTracks([lane(id)])[id]; Object.assign(t, d, { v: t.v, tap: t.tap, tapn: t.tapn, hold: t.hold }); ready().apply(); audition(id); }
  if (a === 'putback') { const was = JSON.parse(ui.was.j); for (const k in t) if (!(k in was)) delete t[k]; Object.assign(t, was); ready().apply(); audition(id); }
  const mark4 = +b.dataset.mk; let changedHits = 0;
  for (const pb of ui.scope === 'sec' ? Array.from({ length: P.bars }, (_, i) => i) : [pageAt(at)]) {
    const o = pb * BAR, f = b.dataset.f; if (a === 'left' || a === 'right') { const n = {}, all = N * 3; for (let s = 0; s < N; s++) { const h = H[o + s]; if (!h) continue; const q = (s * 3 + (h[2] | 0) + (a === 'left' ? all - Z3() : Z3())) % all; n[o + Math.floor(q / 3)] = shiftCell(h, q % 3); } for (let s = 0; s < BAR; s++) delete H[o + s]; Object.assign(H, n); }
    if (mark4) for (let s = 0; s < BAR; s++) { const h = H[o + s]; if (h) { H[o + s] = h[3] ? [mark4, h[1], h[2] | 0, h[3].map(q => [q[0], mark4, ...q.slice(2)])] : mk(mark4, h[1], h[2] | 0); changedHits++; } }
    if (a === 'clear' || f) for (let s = 0; s < BAR; s++) delete H[o + s];
    if (f && f[0] === 't') for (let q = 0; q < N * 3; q += +f.slice(1) * 2) { const s = Math.floor(q / 3); H[o + s] = mk(t.hit || (q % 3 === 0 && beats().includes(s) ? 3 : 2), ui.pitch[id] || 0, q % 3); }
    else if (f) { const st = f === 'off' ? beat() : +f, s0 = f === 'off' ? (beat() === 24 ? 16 : 8) : 0; for (let s = s0; s < N; s += st) H[o + s] = [t.hit || (beats().includes(s) && +f < 16 ? 3 : 2), ui.pitch[id] || 0]; }
  }
  if (mark4) { toast(changedHits ? `${changedHits} hit${changedHits === 1 ? '' : 's'} changed to ${HITS[mark4].toLowerCase()}.` : `${lane(id).name} has no hits ${ui.scope === 'sec' ? 'in this section' : 'in this bar'} yet.`); if (changedHits) audition(id, mark4); }
  if (!Object.keys(H).length) delete P.hits[id]; commit(); drawVoice(); drawGrid(); drawMix();
});

$('voice').addEventListener('change', e => { if (e.target.id !== 'oname') return; const n = e.target.value.trim().slice(0, 20), id = ui.lane; if (n) { if (S.own[id]) { const was = S.own; S.own = { ...S.own, [id]: { ...S.own[id], n } }; tellBook(was, S.own); } else if (S.dups[id]) S.dups = { ...S.dups, [id]: { ...S.dups[id], n } }; else S.names = { ...S.names, [id]: n }; commit(); } drawAll(); });
$('voice').addEventListener('toggle', e => { const k = e.target.dataset.k; if (k) ui.open[e.target.open ? 'add' : 'delete'](k); }, true);
function voiceMore(b) {                                       // the buttons that act on the voice as a whole
  const id = ui.lane, m = b.dataset.m, f = b.dataset.fam; if (f) { const R = { tune: [-24, 24], dec: [.2, 3], vol: [0, 1.5], verb: [0, 1] }[f]; for (const l of family(lane(id))) { const q = S.tracks[l.id]; q[f] = Math.round(clamp(q[f] + +b.dataset.d, ...R) * 100) / 100; } ready().apply(); commit(); drawVoice(); audition(id, brushOf(id) > 3 ? 2 : brushOf(id), ui.pitch[id] || 0); return true; } if (b.parentNode.dataset.box === 'bus') { S.tracks[id].bus = b.dataset.v; fxChanged(); return true; } if (!m) return false;
  if (m === 'dup') { $('d-voice').close(); openMenu(id, 'rack'); } if (m === 'del') { $('d-voice').close(); dropVoice(id); } if (m === 'swap') { $('d-voice').close(); openPick('rack', S.rack.indexOf(id), id); }
  if (m === 'up' || m === 'down') { const j = S.rack.indexOf(id), q = j + (m === 'up' ? -1 : 1); [S.rack[j], S.rack[q]] = [S.rack[q], S.rack[j]]; commit(); drawGrid(); drawVoice(); } return true;
}

// ---------- tuning drums to the song ----------
// The note a voice rings at with its dials at nothing, in Hz. Built-in ones were measured and sit in synth.js. One of your own is measured here, the first time it's needed. 0 means it doesn't hold a note.
function noteHz(id) {
  const l = lane(id), v = S.tracks[id].v; if (!l.own) return l.hz && l.hz[v] || 0; const clip = own.get(strikeKeys(S.own[id])[0]); if (!clip) return 0; const M = clip.note || (clip.note = {});
  if (M[v] === undefined) try { M[v] = findNote(CLIP.shape(clip.pcm, clip.rate, clip.rate, { v, tune: 0, dec: 1 }), clip.rate); } catch (e) { M[v] = 0; } return M[v];
}
const cleanHome = h => ({ n: num(h.n, 0, 0, 11) | 0, m: h.m ? 1 : 0, c: Math.round(num(h.c, 0, -50, 50)), by: h.by ? 1 : 0 });
const ownHome = id => S.tracks[id] && S.tracks[id].home || null, homeOf = id => ownHome(id) || S.home;   // what a drum is tuned against: its own note if you gave it one, or else the song's
const keyName = h => NOTE[h.n] + (h.m ? ' minor' : ' major'), FITS = [[0, 'the home note'], [7, 'the fifth']], midi = f => 69 + 12 * Math.log2(f / 440);
// Where a voice stands against the song: the semitones each choice would set, which one it's on already, and the one to suggest. Every octave counts, so it goes to the nearest. The home note wins unless the fifth is more than a semitone closer.
function fitOf(id) {
  const hz = noteHz(id), h = homeOf(id); if (!hz || !h) return null; const t = S.tracks[id], now = t.tune + t.fine / 100, m = midi(hz), gap = (k, st) => { const d = (h.n + k + h.c / 100 - m - st) % 12; return d > 6 ? d - 12 : d < -6 ? d + 12 : d; }, on = FITS.findIndex(([k]) => Math.abs(gap(k, now)) < .03), from = on < 0 ? now : 0;
  const to = FITS.map(([k]) => { const st = from + gap(k, from); return st > 24 ? st - 12 : st < -24 ? st + 12 : st; }), far = i => Math.abs(to[i] - from); return { h, hz, now, on, to, best: far(0) <= far(1) + 1 ? 0 : 1 };
}
const noteAt = (hz, st) => noteOf(hz * Math.pow(2, st / 12)), goal = (f, i) => { const n = Math.round(midi(f.hz) + f.to[i] - f.h.c / 100); return NOTE[(n % 12 + 12) % 12] + (Math.floor(n / 12) - 1); }, goalNow = f => goal({ ...f, to: [f.now] }, 0);   // goal: the note's name in the song's own tuning, so a guitar that's a little flat doesn't change what it's called
function fitHTML(id) {
  const l = lane(id), hz = noteHz(id), h = homeOf(id), mineH = ownHome(id); if (!hz) return l.own && !own.has(strikeKeys(S.own[id])[0]) ? '' : '<p>This sound doesn’t hold a steady note, so there’s nothing to line up. Set Pitch by ear.</p>';
  if (ui.homing) return '<p role="status">Listening to your song for its home note…</p>';
  if (!h) return `<button class="tall" data-a="fit">Tune it to my song<small>${hasSong() ? 'Listens for the song’s home note, then moves this drum to fit.' : 'Pick the song’s home note, then this drum moves to fit.'}</small></button>`;
  const f = fitOf(id); return `${f.on < 0 ? `<button class="tall" data-a="fit">${mineH ? 'Tune it to its home note' : 'Tune it to my song'}<small>${noteAt(hz, f.now)} now. ${goal(f, f.best)} is the closest fit, ${FITS[f.best][1]}.</small></button>` : `<p>${mineH ? `On ${f.on ? 'the fifth of ' : ''}its own home note. The other drums keep theirs.` : `In tune with your song, on ${FITS[f.on][1]}.`} Both dials still move it.</p>`}<div class="r">${FITS.map(([k], i) => `<button class="x two" data-fit="${i}" aria-pressed="${f.on === i}">${NOTE[(h.n + k) % 12]}<small>${i ? 'Fifth' : 'Home note'}</small></button>`).join('')}<button class="x two" data-a="home" aria-label="Change the home note for ${l.nm} only. It’s ${mineH ? NOTE[h.n] : keyName(h)} now">${mineH ? 'Its own' : keyName(h)}<small>Change it</small></button></div>`;
}
function tuneTo(id, i, quiet) {
  const f = fitOf(id); if (!f) return; const t = S.tracks[id], st = f.to[i], l = lane(id); t.tune = Math.round(st); t.fine = Math.round((st - t.tune) * 100); ready().apply(); commit(); drawGrid(); redraw(); if (!E.on || !quiet) audition(id);
  toast(`${l.name} is on ${goal(f, i)} now, ${ownHome(id) ? i ? 'the fifth of its own home note' : 'its own home note' : FITS[i][1] + ' of ' + keyName(f.h)}. It was ${noteAt(f.hz, f.now)}.`, 3600);
}
function redraw() { if ($('d-voice').open) { const y = $('d-voice').scrollTop; drawVoice(); $('d-voice').scrollTop = y; } if ($('d-home').open) drawHome(); drawSong(); }
async function fitOne(id) {                                    // one tap: find the home note if nobody has yet, then move the drum
  if (!homeOf(id) && !hasSong()) { openHome(); return; } if (!homeOf(id) && !await findHome()) return; if (!lane(id) || !homeOf(id)) return; const f = fitOf(id); if (!f) return; if (f.on >= 0) { redraw(); audition(id); toast(`${lane(id).name} already fits ${ownHome(id) ? NOTE[f.h.n] : keyName(f.h)}.`); return; } tuneTo(id, f.best);
}
async function findHome() {
  if (ui.homing || !hasSong()) return false; const a = audio; ui.homing = true; ui.heard = null; redraw(); let o = null; try { const x = oneEar(a.buf); o = await job({ k: 'key', x, sr: a.buf.sampleRate }, [x.buffer]); } catch (e) {} ui.homing = false;
  if (audio !== a || !hasSong()) { redraw(); return false; } if (!o) { redraw(); toast('No notes stood out in that recording. Pick the home note yourself.', 3800); if (!$('d-home').open) openHome(); return false; }
  S.home = { n: o.n, m: o.m, c: o.c, by: 0 }; ui.heard = { key: a.key, sure: o.sure, list: [{ n: o.n, m: o.m }, ...o.alt], c: o.c }; commit(); redraw(); return true;
}
const heardHere = () => ui.heard && hasSong() && ui.heard.key === audio.key ? ui.heard : null;
function setHome(n, m) { const q = heardHere(); S.home = { n, m, c: q ? q.c : S.home ? S.home.c : 0, by: 1 }; commit(); redraw(); hearHome(); }
// One drum's own home note. It moves that drum there and leaves the song's note, and every other drum, alone. Nothing as n puts it back on the song's.
function setOwnHome(id, n) { const t = S.tracks[id], h = S.home; if (n === null) { delete t.home; if (!h) { commit(); redraw(); return; } } else t.home = { n, m: h ? h.m : 0, c: h ? h.c : 0, by: 1 }; const f = fitOf(id); if (f) tuneTo(id, n === null ? f.best : 0); else { commit(); redraw(); } }
async function hearHome() {                                    // a soft chord on the home note, to hold up against the song
  const h = S.home; if (!h) return; ready(); if (!await unlock()) return; const t = ctx.currentTime + .02, out = ctx.createGain(), low = ctx.createBiquadFilter(); if (ui.chord) try { ui.chord.gain.cancelScheduledValues(t); ui.chord.gain.setTargetAtTime(0, t, .02); } catch (e) {} ui.chord = out; low.type = 'lowpass'; low.frequency.value = 1400; out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(.2, t + .03); out.gain.setTargetAtTime(0, t + .5, .7); low.connect(out); out.connect(ctx.destination);
  for (const [st, g] of [[0, .9], [12, .5], [19, .35], [h.m ? 15 : 16, .35]]) { const s = ctx.createOscillator(), k = ctx.createGain(); s.type = 'triangle'; s.frequency.value = 440 * Math.pow(2, (48 + h.n + st + h.c / 100 - 69) / 12); k.gain.value = g; s.connect(k); k.connect(low); s.start(t); s.stop(t + 4); if (!st) s.onended = () => out.disconnect(); }
}
const offBy = c => Math.abs(c) < 6 ? '' : `<p>Your recording sits ${Math.abs(c)}¢ ${c < 0 ? 'below' : 'above'} standard tuning, so the drums go there too. 100¢ is one semitone.</p>`;
function restCard() { const h = S.home; return `<div class="card"><div class="r"><h3 class="x">Home note</h3>${h ? `<span class="num">${keyName(h)}</span>` : ''}</div><p>The note your song comes to rest on. Once it’s known, a drum can be tuned to it in one tap.</p><button id="homeb">${h ? 'Change it, or tune a drum' : hasSong() ? 'Find the home note' : 'Pick the home note'}</button></div>`; }
function openHome(id) { ui.homeFor = id && lane(id) ? id : null; drawHome(); if (!$('d-home').open) $('d-home').showModal(); $('d-home').scrollTop = 0; }
function drawOwnHome(id) {                                     // the same box, opened from a drum's options: everything here is about that drum
  const l = lane(id), h = ownHome(id), s = S.home, at = homeOf(id), f = fitOf(id); $('home').innerHTML = `<div class="r"><h2 class="x">Home note for ${l.nm}</h2><button data-a="close">Done</button></div><p>Only ${l.nm} moves. Your other drums${s ? ` stay with the song’s, ${keyName(s)}` : ' stay where they are'}.</p>
  <div class="card"><div class="r"><h3 class="x" id="homen">${at ? NOTE[at.n] : 'Not set yet'}</h3><button data-play="${id}">Hear it</button></div><p>${h ? 'Its own note.' : at ? 'The same as the song.' : 'Pick a note and the drum goes to the closest one.'}${f ? ` It’s on ${f.on < 0 ? noteAt(f.hz, f.now) : goalNow(f)} now${f.on === 1 ? ', the fifth' : ''}.` : ''}</p></div>
  <h3>Pick a note</h3><div class="chips twelve" data-box="on">${NOTE.map((n, i) => `<button data-v="${i}" aria-pressed="${!!at && at.n === i}">${n}</button>`).join('')}</div>${h ? `<button data-a="same">${s ? `Go back to the song’s, ${keyName(s)}` : 'Take its home note off'}</button>` : ''}<button data-a="song">Change it for the whole song</button>`;
}
function drawHome() {
  if (ui.homeFor && !lane(ui.homeFor)) ui.homeFor = null; if (ui.homeFor && !ui.homing) { drawOwnHome(ui.homeFor); return; }
  const h = S.home, q = heardHere(), L = rack(), ring = L.filter(l => noteHz(l.id)), y = $('d-home').scrollTop, same = (a, b) => !!a && a.n === b.n && a.m === b.m;
  $('home').innerHTML = `<div class="r"><h2 class="x">Home note</h2><button data-a="close">Done</button></div><p>The note or chord your song sounds finished on.</p>
  ${ui.homing ? '<div class="card" role="status"><h3>Listening to your song…</h3><p>A few seconds for a full-length one.</p></div>' : `<div class="card"><div class="r"><h3 class="x" id="homen">${h ? keyName(h) : 'Not set yet'}</h3>${h ? '<button data-a="hear">Hear it</button>' : ''}</div>${h ? `<p>${h.by ? 'You picked this one.' : q && !q.sure ? 'That’s a best guess, and it was close. Play your song and tap Hear it. If it clashes, try the others.' : 'That’s what your song sounds like. Play it and tap Hear it to check.'}</p>${offBy(h.c)}` : ''}${q ? `<div class="sl"><span>It heard these, likeliest first</span></div><div class="chips">${q.list.map(z => `<button data-k="${z.n},${z.m}" aria-pressed="${same(h, z)}">${keyName(z)}</button>`).join('')}</div>` : ''}${hasSong() ? `<button data-a="find"${h ? '' : ' class="go"'}>${q || h ? 'Listen again' : 'Find it in my song'}</button>` : '<p>Load a song on the Song tab and it can listen for this. Or pick it here.</p>'}</div>`}
  <h3>Pick it yourself</h3><div class="chips twelve" data-box="hn">${NOTE.map((n, i) => `<button data-v="${i}" aria-pressed="${!!h && h.n === i}">${n}</button>`).join('')}</div><div class="seg" data-box="hm" aria-label="Major or minor"><button data-v="0" aria-pressed="${!!h && !h.m}" ${h ? '' : 'disabled'}>Major</button><button data-v="1" aria-pressed="${!!h && !!h.m}" ${h ? '' : 'disabled'}>Minor</button></div>
  ${h ? `<h3>Tune a drum to it</h3>${ring.length ? `<ul class="lib">${ring.map(l => { const f = fitOf(l.id); return `<li><div><strong>${esc(l.name)}</strong><small>${f.on < 0 ? `${noteAt(f.hz, f.now)} now. ${goal(f, f.best)} fits, ${FITS[f.best][1]}.` : `On ${goalNow(f)}, ${ownHome(l.id) ? f.on ? 'the fifth of its own note' : 'its own home note' : FITS[f.on][1]}.`}</small></div>${f.on < 0 ? `<button class="go" data-tune="${l.id}">Tune it</button>` : `<button data-play="${l.id}">In tune</button>`}</li>`; }).join('')}</ul>` : ''}<p>${ring.length === L.length && L.length ? '' : ring.length ? 'The rest of your drums don’t hold a steady note, so they go with anything.' : 'Nothing in this beat holds a steady note yet. Most kicks, toms, congas and the udu do.'} To shift one by hand, open its options and move Pitch or Fine tune.</p>` : ''}`;
  $('d-home').scrollTop = y;
}
$('home').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, box = b.parentNode.dataset.box, h = S.home; if (d.a === 'close') { $('d-home').close(); return; } if (d.a === 'find') { findHome().then(ok => { if (ok) hearHome(); }); return; } if (d.a === 'hear') { hearHome(); return; }
  if (d.a === 'song') { ui.homeFor = null; drawHome(); $('d-home').scrollTop = 0; return; } if (d.a === 'same') { setOwnHome(ui.homeFor, null); return; } if (box === 'on') { setOwnHome(ui.homeFor, +d.v); return; }
  if (d.k) { const [n, m] = d.k.split(',').map(Number); setHome(n, m); return; } if (box === 'hn') { setHome(+d.v, h ? h.m : 0); return; } if (box === 'hm') { setHome(h.n, +d.v); return; } if (d.tune) { const f = fitOf(d.tune); if (f) tuneTo(d.tune, f.best); return; } if (d.play) audition(d.play);
});

// ---------- breaking the song into parts ----------
// The worker listens once. Everything after that is quick sums over what it heard, so every choice in the box redraws at once. Nothing touches the beat until "Put it on the grid".
const PT = { on: 0 }, PVW = { src: null, id: -1 }, PNAMES = ['Intro', 'Verse', 'Build', 'Chorus', 'Drop', 'Break', 'Bridge', 'End'], beatsIn = s => SIGS[s][0] / SIGS[s][1];
async function openParts() {
  if (!hasSong()) return; if (audio.buf.duration > 1200) { toast('That recording is over 20 minutes long, which is more than it can listen to at once.', 4200); return; } const a = audio; stop(); Object.assign(PT, { on: 1, mult: 1, shift: 0, more: 0, sel: -1, sig: S.sig, keep: !!(S.song.map || S.song.pins && S.song.pins.length) || beatsIn(S.sig) % 1 !== 0, parts: null, bad: 0, open: 0 });
  if (PT.key !== a.key || !PT.H) { PT.key = a.key; PT.H = null; } drawParts(); if (!$('d-parts').open) $('d-parts').showModal(); $('d-parts').scrollTop = 0;
  if (!PT.H) { let o = null; try { const x = oneEar(a.buf); o = await job({ k: 'parts', x, sr: a.buf.sampleRate, bpm: ui.hint && ui.hint.bpm || 0 }, [x.buffer]); } catch (e) {} if (audio !== a || !$('d-parts').open) { PT.on = 0; return; } if (!o || !o.H) { PT.bad = 1; drawParts(); return; } PT.H = o.H; PT.bpm = o.bpm; }
  const r = S.bpm / PT.bpm; for (const m of [.5, 2]) if (Math.abs(r / m - 1) < .04) PT.mult = m;   // if you've already set the beat at half or double that speed, count it your way
  if (!PT.keep) { const T = beatLine(PT.H, PT.bpm * PT.mult), L = [2, 3, 4].map(n => findOnes(PT.H, T, n).lead), n = beatsIn(S.sig), three = L[1] > .25 && L[1] > L[0], blank = !S.pats.some(count); if (blank && three && n % 3) PT.sig = '3/4'; else if (blank && n % 3 === 0 && !three && L[0] > .35) PT.sig = '4/4'; }
  PT.on = 2; sumParts(); if (!PT.keep && PT.L && S.song.off > 0 && Math.abs(S.bpm / (PT.bpm * PT.mult) - 1) < .02) { const b = PT.L.beat, t = PT.L.t.reduce((p, v) => Math.abs(v - S.song.off) < Math.abs(p - S.song.off) ? v : p), s = Math.round((S.song.off - t) / b); if (s && Math.abs(t + s * b - S.song.off) < b * .35) { PT.shift = s; sumParts(); } }   // and if you've put bar 1 somewhere, start bars where you do
  drawParts();
}
function sumParts() {                                          // bar lines, then cuts, then which ones sound alike
  const H = PT.H, nb = beatsIn(PT.sig); PT.L = null; PT.parts = null; PT.sel = -1; hushPart();
  if (PT.keep) { const t = []; for (let i = 0; i < 4000; i++) { const v = barF(i); if (v >= H.end - barDur() * .3) break; t.push(v); } if (t.length > 2) PT.L = { t, end: H.end, beat: (hasSong() && S.song.map ? mapDur() : barDur()) / beatsIn(S.sig), bar: S.song.map ? mapDur() : barDur() }; }
  else if (nb % 1 === 0) { const T = beatLine(H, PT.bpm * PT.mult); if (T.length > nb * 4) PT.L = lineUp(H, T, findOnes(H, T, nb).ones.map(i => i + PT.shift), nb); }
  if (!PT.L) return; const F = findParts(H, PT.L, PT.more); PT.F = F; PT.parts = likeParts(F.parts, F); PT.names = []; nameParts();
}
function nameParts() {                                         // until you name them: how loud each kind is beside the rest of the song
  const by = {}; for (const p of PT.parts) { const q = by[p.f] || (by[p.f] = { n: 0, s: 0, stop: p.stop }); q.n += p.b - p.a; q.s += p.db * (p.b - p.a); } const ids = Object.keys(by).sort((a, b) => a - b), v = ids.filter(f => !by[f].stop).map(f => by[f].s / by[f].n), lo = Math.min(...v), hi = Math.max(...v), tier = f => { if (by[f].stop) return 'Stop'; if (hi - lo < 3) return 'Part'; const x = (by[f].s / by[f].n - lo) / (hi - lo); return x < .35 ? 'Quiet' : x > .7 ? 'Loud' : 'Middle'; }, all = {}, no = {};
  for (const f of ids) { const t = tier(f); all[t] = (all[t] || 0) + 1; } for (const f of ids) { const t = tier(f); no[t] = (no[t] || 0) + 1; PT.names[f] = all[t] > 1 ? t + ' ' + no[t] : t; }
}
const partTime = i => { const v = PT.L.t[i]; return Math.floor(v / 60) + ':' + String(Math.floor(v % 60)).padStart(2, '0'); }, partBars = p => p.b - p.a;
function inSections(n) { const o = []; while (n > MAXL) { o.push(8); n -= 8; } o.push(n); return o; }   // a section holds 12 bars at most, so a long part becomes a few in a row
function carried() {                                           // which old bar each new bar takes its squares from, and how many squares have nowhere to go
  const L = PT.L, n = L.t.length, old = nbars(), timed = PT.keep || !!S.song.map || !!(S.song.pins && S.song.pins.length) || Math.abs(barDur() / L.bar - 1) < .03, seen = new Set, from = L.t.map((t, i) => { const b = PT.keep ? i : timed ? barAt(t + L.bar / 2) : i; if (b < 0 || b >= old || seen.has(b)) return -1; seen.add(b); return b; });
  let lost = 0; S.pats.forEach((p, i) => { const st = lay().st[i]; for (const id in p.hits) for (const k in p.hits[id]) if (!seen.has(st + Math.floor(k / BAR))) lost++; }); return { from, lost, any: S.pats.some(count) };
}
function drawParts() {
  const y = $('d-parts').scrollTop, box = $('parts'), head = `<div class="r"><h2 class="x">Parts of the song</h2><button data-a="close">Cancel</button></div>`; if (PT.bad) { box.innerHTML = head + '<p>There was no sound in that recording to go on.</p>'; return; }
  if (PT.on !== 2) { box.innerHTML = head + '<div class="card" role="status"><h3>Listening to your song…</h3><p>A few seconds for a full-length one.</p></div>'; return; }
  const P = PT.parts, L = PT.L, sig = PT.sig, more = `<details class="card" ${PT.open ? 'open' : ''} id="partfix"><summary><h3>Fix the bar lines</h3></summary><div class="in"><p>Tap Hear it on any part. The high click should land on the “one” of every bar.</p>
  <div class="seg" data-box="pk" aria-label="Whose bar lines"><button data-v="0" aria-pressed="${!PT.keep}" ${beatsIn(sig) % 1 ? 'disabled' : ''}>Let it find them</button><button data-v="1" aria-pressed="${!!PT.keep}">Use mine</button></div>${PT.keep ? `<p>It’s going by ${S.song.map ? 'the bar lines already on this song' : S.song.pins && S.song.pins.length ? 'your pinned bars' : `your ${bpmText(Math.round(S.bpm * 10) / 10)} BPM and your bar 1`}.</p>` : `<p>Move the “one”</p><div class="r"><button data-a="er" class="x">A beat earlier</button><button data-a="la" class="x">A beat later</button></div><p>How many bars</p><div class="r"><button data-a="half" class="x">Half as many</button><button data-a="twice" class="x">Twice as many</button></div><p>Beats to a bar</p>${chips('ps', [...new Set(['3/4', '4/4', '6/8', ...(beatsIn(S.sig) % 1 ? [] : [S.sig])])].map(s => [s, s]), sig)}`}</div></details>`;
  if (!P) { PT.open = 1; box.innerHTML = head + `<p>It couldn’t find a steady enough beat to draw bars on. Tap along on the Song tab first, then choose Use mine here.</p>` + more.replace('<details class="card" ', '<details class="card" open '); return; }
  const q = carried(), secs = P.reduce((s, p) => s + inSections(partBars(p)).length, 0), kinds = new Set(P.map(p => p.f)).size, odd = sig !== S.sig, rate = beatsIn(PT.keep ? S.sig : sig) * 60 / median(L.t.slice(1).map((v, i) => v - L.t[i])), row = (p, i) => {
    const on = PT.sel === i, alike = P.filter(o => o.f === p.f).length, nm = PT.names[p.f]; return `<li class="${on ? 'on' : ''}" data-i="${i}"><i style="--c:${col(p.f)}"></i><div><strong>${esc(nm)}</strong><small>${partTime(p.a)} · ${plural(partBars(p))}</small></div><button data-hear="${i}" aria-label="Hear where ${esc(nm)} starts, at ${partTime(p.a)}">${PVW.id === i ? 'Stop' : 'Hear it'}</button><button data-sel="${i}" aria-expanded="${on}" aria-label="Change ${esc(nm)} at ${partTime(p.a)}">${on ? 'Done' : 'Change'}</button>
    ${on ? `<div class="ed"><label class="sl"><span>${alike > 1 ? `Name for all ${alike} that sound like it` : 'Name'}</span><output></output><input type="text" id="partn" maxlength="30" value="${esc(nm)}" style="grid-column:1/-1"></label><div class="chips" data-box="pn">${PNAMES.map(v => `<button data-v="${v}" aria-pressed="${nm === v}">${v}</button>`).join('')}</div>${alike > 1 ? '<button data-a="own">This one’s different</button>' : ''}
    <div class="r"><button data-a="left" class="x" ${i && partBars(P[i - 1]) > 1 ? '' : 'disabled'}>Start a bar earlier</button><button data-a="right" class="x" ${i && partBars(p) > 1 ? '' : 'disabled'}>A bar later</button></div><div class="r"><button data-a="join" class="x" ${i ? '' : 'disabled'}>Join to the one before</button><button data-a="split" class="x" ${partBars(p) > 1 ? '' : 'disabled'}>Split in two</button></div></div>` : ''}</li>`; };
  box.innerHTML = head + `<p><b>${P.length} ${P.length === 1 ? 'part' : 'parts'}</b> over ${plural(L.t.length)}, about ${bpmText(Math.round(rate * 10) / 10)} BPM in ${sig}. ${kinds < P.length ? 'Parts with the same name sound alike. ' : ''}It’s a best guess, so listen before you use it.</p><canvas id="partsv" aria-hidden="true"></canvas>
  <div class="r"><button data-a="less" class="x" ${PT.more <= -3 ? 'disabled' : ''}>Fewer parts</button><button data-a="more" class="x" ${PT.more >= 3 ? 'disabled' : ''}>More parts</button></div>${more}<ul class="lib prt">${P.map(row).join('')}</ul>
  <div class="foot">${odd ? `<p>This changes your beat from ${S.sig} to ${sig}.</p>` : ''}${q.any ? `<p>${q.lost ? `${q.lost} of your squares ${q.lost === 1 ? 'falls' : 'fall'} outside these bars and would go.` : 'The squares you’ve filled stay on their bars.'}</p>` : ''}<button data-a="go" class="go">Put ${secs === P.length ? `${P.length === 1 ? 'it' : `all ${P.length}`}` : 'them'} on the grid</button></div>`;
  $('d-parts').scrollTop = y; drawStrip();
}
function drawStrip() {                                         // every bar of the song as a column: as tall as it's loud, in its part's color
  const cv = $('partsv'); if (!cv || !PT.F) return; const w = cv.clientWidth, h = cv.clientHeight, r = Math.min(3, devicePixelRatio || 1), g = cv.getContext('2d'), n = PT.L.t.length; cv.width = w * r; cv.height = h * r; g.scale(r, r); const bw = w / n;
  PT.parts.forEach((p, i) => { g.globalAlpha = PT.sel < 0 || PT.sel === i ? 1 : .4; g.fillStyle = col(p.f); for (let b = p.a; b < p.b; b++) { const k = p.stop ? .04 : clamp((PT.F.rows[b][0] - PT.F.top + 16) / 16, .06, 1); g.fillRect(b * bw, h - 8 - k * (h - 14), Math.max(.6, bw - (bw > 3 ? .6 : 0)), k * (h - 14)); } g.fillRect(p.a * bw + .5, h - 5, Math.max(1, (p.b - p.a) * bw - 1), 5); });
}
function hushPart() { if (PVW.src) { try { PVW.gain.gain.setTargetAtTime(0, ctx.currentTime, .01); PVW.src.stop(ctx.currentTime + .06); } catch (e) {} for (const s of PVW.clk) try { s.stop(); } catch (e) {} } PVW.src = null; PVW.id = -1; }
async function hearPart(i) {                                   // a couple of bars of run-up, then four of the part itself, with a click on every beat
  if (PVW.id === i) { hushPart(); drawParts(); return; } hushPart(); if (!await unlock() || !hasSong() || !$('d-parts').open || !PT.parts || !PT.parts[i]) return; const L = PT.L, p = PT.parts[i], end = k => k < L.t.length ? L.t[k] : L.t[L.t.length - 1] + (k - L.t.length + 1) * L.bar, a = Math.max(0, p.a - (L.bar < 1.7 ? 2 : 1)), z = p.a + 4, t0 = Math.max(0, end(a) - .06), t1 = Math.min(audio.buf.duration, end(z)), now = ctx.currentTime + .05, src = ctx.createBufferSource(), gain = ctx.createGain(), nb = Math.max(1, Math.round(beatsIn(PT.keep ? S.sig : PT.sig))), clk = [];
  src.buffer = audio.buf; gain.gain.value = .75; src.connect(gain); gain.connect(ready().sd); src.start(now, t0, t1 - t0); for (let k = a; k < z; k++) for (let b = 0; b < nb; b++) { const t = end(k) + (end(k + 1) - end(k)) * b / nb; if (t < t1 - .02) clk.push(tick1({ c: ctx, clk: gain }, now + t - t0, !b)); }
  Object.assign(PVW, { src, gain, clk, id: i }); src.onended = () => { if (PVW.src === src) { PVW.src = null; PVW.id = -1; if ($('d-parts').open && PT.parts) { const b = box1(i); if (b) b.textContent = 'Hear it'; } } gain.disconnect(); }; const y = document.activeElement; drawParts(); if (y && y.dataset && y.dataset.hear) { const b = box1(i); if (b) b.focus({ preventScroll: true }); }
}
const box1 = i => $('parts').querySelector(`[data-hear="${i}"]`);
function callPart(i, name) {                                   // one name is one kind of part, so giving two kinds the same name makes them one
  const f = PT.parts[i].f, was = PT.names.findIndex((n, k) => k !== f && n && n.toLowerCase() === name.toLowerCase() && PT.parts.some(p => p.f === k)); if (was >= 0) for (const p of PT.parts) { if (p.f === f) p.f = was; } else PT.names[f] = name;
}
function putParts() {
  if (!hasSong() || audio.key !== PT.key || !PT.parts) { $('d-parts').close(); return; } stop(); const L = PT.L, q = carried(), src = q.from.map(b => b < 0 ? null : sliceSec(S.pats[lay().at[b][0]], lay().at[b][1], lay().at[b][1] + 1).hits), g = {}, out = [];
  for (const p of PT.parts) { let a = p.a; for (const n of inSections(partBars(p))) { const hits = {}; for (let b = 0; b < n; b++) for (const id in src[a + b] || {}) for (const k in src[a + b][id]) (hits[id] || (hits[id] = {}))[b * BAR + +k] = src[a + b][id][k]; out.push({ id: uid(), g: g[p.f] || (g[p.f] = uid()), k: p.f, name: PT.names[p.f], bars: n, hits, fit: 1 }); a += n; } }
  if (out.length > MAXP) { toast('That’s more parts than one song can hold. Try fewer.', 3600); return; } if (PT.sig !== S.sig) setSig(PT.sig);
  if (!PT.keep) {                                              // a recording made to a click gets a plain tempo. One that breathes gets a bar line for every bar.
    const t = L.t, n = t.length, mx = (n - 1) / 2; let my = 0, sxy = 0, sxx = 0; for (const v of t) my += v / n; t.forEach((v, i) => { sxy += (i - mx) * (v - my); sxx += (i - mx) ** 2; }); const d = sxy / sxx, bpm = Math.round(steps() / beat() * 6000 / d) / 100, w = steps() / beat() * 60 / bpm, o = my - mx * w, far = t.map((v, i) => Math.abs(v - o - i * w)).sort((a, b) => a - b), even = far[Math.floor(n * .95)] < .014 && far[n - 1] < .035;
    delete S.song.pins; S.song.map = even ? null : t.slice(0, 4000); if (even) delete S.song.heard; else S.song.heard = 1; S.song.off = even ? Math.round(o * 10000) / 10000 : 0; S.bpm = even ? bpm : Math.round(steps() / beat() * 6000 / mapDur()) / 100;
  }
  S.pats = out; S.loop = null; ui.pos = 0; ui.bar = 0; ui.hold = false; $('d-parts').close(); tab('beat'); $('gs').scrollLeft = 0; changed(); toast(`${out.length} sections are on the grid. Undo brings back the old one.`, 4200);
}
$('d-parts').addEventListener('close', () => { hushPart(); PT.on = 0; });
$('parts').addEventListener('toggle', e => { if (e.target.id === 'partfix') PT.open = e.target.open ? 1 : 0; }, true);
$('parts').addEventListener('change', e => { if (e.target.id === 'partn') { const v = e.target.value.trim().slice(0, 30); if (v && PT.sel >= 0) callPart(PT.sel, v); drawParts(); } });
$('parts').addEventListener('click', e => {
  if (e.target.id === 'partsv' && PT.parts) { const r = e.target.getBoundingClientRect(), b = Math.floor((e.clientX - r.left) / r.width * PT.L.t.length), i = PT.parts.findIndex(p => b >= p.a && b < p.b); if (i >= 0) { PT.sel = i; drawParts(); const l = $('parts').querySelector(`li[data-i="${i}"]`); if (l) l.scrollIntoView({ block: 'center', behavior: 'smooth' }); } return; }
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, a = d.a, box = b.parentNode.dataset.box, P = PT.parts, i = PT.sel, p = P && P[i]; if (a === 'close') { $('d-parts').close(); return; } if (a === 'go') { putParts(); return; }
  if (d.hear !== undefined) { hearPart(+d.hear); return; } if (d.sel !== undefined) { PT.sel = PT.sel === +d.sel ? -1 : +d.sel; drawParts(); return; }
  if (box === 'pn') { callPart(i, d.v); drawParts(); return; } if (box === 'pk') { PT.keep = d.v === '1'; if (PT.keep) PT.sig = S.sig; } if (box === 'ps') { PT.sig = d.v; PT.shift = 0; } if (a === 'er') PT.shift--; if (a === 'la') PT.shift++; if (a === 'less') PT.more -= .75; if (a === 'more') PT.more += .75;
  if (a === 'half' || a === 'twice') { const m = PT.mult * (a === 'half' ? .5 : 2); if (PT.bpm * m < 30 || PT.bpm * m > 320) { toast('That’s as far as it goes.'); return; } PT.mult = m; PT.shift = 0; }
  if (['er', 'la', 'half', 'twice', 'less', 'more'].includes(a) || box === 'pk' || box === 'ps') { sumParts(); drawParts(); return; } if (!p) return; hushPart();
  if (a === 'own') { let n = 2; const was = PT.names[p.f].replace(/ \d+$/, ''), has = v => PT.names.some((q, k) => q === v && P.some(o => o.f === k)); while (has(was + ' ' + n)) n++; p.f = PT.names.length; PT.names.push(was + ' ' + n); }
  if (a === 'left') { P[i - 1].b--; p.a--; } if (a === 'right') { P[i - 1].b++; p.a++; } if (a === 'join') { P[i - 1].b = p.b; if (partBars(p) > P[i - 1].b - P[i - 1].a - partBars(p)) { P[i - 1].f = p.f; P[i - 1].stop = p.stop; } P.splice(i, 1); PT.sel = i - 1; }
  if (a === 'split') { const n = partBars(p), m = n > 8 ? Math.round(n / 8) * 4 : Math.max(1, n >> 1); P.splice(i + 1, 0, { ...p, a: p.a + m }); p.b = p.a + m; PT.sel = i + 1; } drawParts();
});

// ---------- picking, duplicating and deleting voices ----------
const CATS = [['Drums', ['kick', 'snare', 'rim', 'htom', 'ltom', 'funeral']], ['Played by hand', ['udu', 'cajon', 'conga', 'frame']], ['Hats and cymbals', ['chat', 'ohat', 'phat', 'crash', 'ride']], ['From the porch', ['spoons', 'wash', 'bones', 'bottle', 'stomp', 'clap', 'snap']], ['Shake and strike', ['maracas', 'tamb', 'cowbell', 'block', 'bell']]];
const kin = l => { const b = l && !l.own && BY[l.src || l.id]; return b ? b.syn || b.id : ''; }, BODY = { udu: 'udu', cajon: 'cajon', conga: 'set of congas', frame: 'frame drum', tamb: 'tambourine' }, family = l => BODY[kin(l)] ? rack().filter(x => kin(x) === kin(l)) : [];   // the instrument a voice belongs to, and every other pad that's a part of it
const omit = (o, k) => { const q = { ...o }; delete q[k]; return q; };
function roomFor(own) { if (S.rack.filter(Boolean).length >= MAXR || (!own && Object.keys(S.dups).length >= MAXD)) { toast('That’s the most voices one beat can hold. Delete one first.', 3600); return false; } if (own && Object.keys(S.own).length >= MAXO) { toast('A beat can hold ' + MAXO + ' of your own voices. Delete one first.', 3600); return false; } return true; }
function newVoice(kind, v) {                                  // one more of this instrument: a built-in voice that isn't in use, or a copy of one when they all are
  const l = BASE.find(x => (x.syn || x.id) === kind && !S.rack.includes(x.id)), n = numbered(kindOf(BY[kind])); let id = l && l.id; if (!roomFor()) return null;
  if (id) { S.tracks[id] = newTracks([l])[id]; S.names = { ...S.names, [id]: n }; } else { id = 'dup-' + uid(); S.dups = { ...S.dups, [id]: { s: kind, n, at: Date.now() } }; Object.assign(S.tracks, newTracks([lane(id)])); } S.tracks[id].v = v; delete ui.pitch[id]; return id;
}
function under(list, id, nid) { const j = list.indexOf(id); if (j < 0) { seat(list, nid); return; } list.splice(j + 1, 0, nid); const e = list.indexOf('', j + 2); if (e >= 0) list.splice(e, 1); }   // right below the one it came from, using up an empty slot if there is one
// Voices you've made are also kept in a list for other beats: { n: name, k: sound, d, strikes, was: names it used to have }. A new name goes into that list,
// and a beat still using one of the old names picks the new one up when it's opened. A name you gave it in just one copy is left alone.
let bookQ = Promise.resolve();
const book = f => bookQ = bookQ.then(async () => { const r = await store.get('kv', 'voices'), list = (r && r.list || []).map(v => ({ ...v })); if (f(list)) await store.put('kv', { id: 'voices', list }); }).catch(() => {});
const calls = (v, n) => { v.was = [...new Set([...(v.was || []), v.n])].filter(x => x !== n).slice(-8); if (!v.was.length) delete v.was; v.n = n; };
function tellBook(before, after) {                            // by hand, or by Undo
  const L = Object.keys(after).filter(id => before[id] && before[id].n !== after[id].n && sameStrikes(before[id], after[id])).map(id => [before[id].n, after[id]]);
  if (L.length) book(list => { let n = 0; for (const [old, x] of L) { const v = list.find(v => sameStrikes(v, x)); if (v && v.n === old) { calls(v, x.n); n++; } } return n; });
}
function askBook() {                                          // on opening a beat, or bringing a saved section in
  if (Object.keys(S.own).length && !C.id) book(list => {
    const fix = {}, all = Object.values(S.own); let n = 0;
    for (const id in S.own) {
      const x = S.own[id], v = list.find(v => sameStrikes(v, x)); if (!v || v.n === x.n) continue;
      if ((v.was || []).includes(x.n)) fix[id] = { ...x, n: v.n };
      else if (!v.was && all.filter(y => sameStrikes(x, y)).length === 1 && !/^My voice \d+$/.test(x.n) && !(x.n.startsWith(v.n + ' ') && / \d+$/.test(x.n))) { calls(v, x.n); n++; }   // renamed back when new names didn't reach the list
    }
    if (Object.keys(fix).length) { const same = last === JSON.stringify(S); S.own = { ...S.own, ...fix }; if (same) last = JSON.stringify(S); drawAll(); } return n;
  });
}
function twin(id, withHits) {
  const l = lane(id); if (!roomFor(l.own)) return; const n = numbered(kindOf(l)), nid = (l.own ? 'own-' : 'dup-') + uid();
  if (l.own) S.own = { ...S.own, [nid]: { ...S.own[id], n, at: Date.now() } }; else S.dups = { ...S.dups, [nid]: { s: l.src || id, n, at: Date.now() } }; S.tracks[nid] = { ...clone(S.tracks[id]), solo: 0 };
  if (withHits) for (const p of [...S.pats, ...S.park]) if (p.hits[id]) p.hits[nid] = clone(p.hits[id]); under(S.rack, id, nid); under(S.pads, id, nid); ready().apply(); commit(); drawAll(); audition(nid); toast(`${n} is right ${ui.tab === 'pads' ? 'after' : 'under'} ${l.name}.${withHits ? ' It has the same hits.' : ''}`);
}
// Save as new: what you've dialled in becomes a voice of its own under its own name, and the one you started from goes back to how it was when you opened it.
const opened = id => ui.was && ui.was.id === id && ui.was.j !== JSON.stringify(S.tracks[id]) ? ui.was.j : '';
function openKeep(id) {
  const l = lane(id), back = opened(id), has = used(id); if (!roomFor(l.own)) return; ui.keep = { id, hits: false };
  $('keepb').innerHTML = `<div class="r"><h2 class="x">Save as a new voice</h2><button data-k="no">Cancel</button></div><label class="sl"><span>Name</span><output></output><input type="text" id="kname" maxlength="20" autocomplete="off" value="${esc(numbered(kindOf(l)))}" style="grid-column:1/-1"></label>${has ? '<button data-k="hits" aria-pressed="false">Give it the same hits</button>' : ''}<p>${back ? `The new voice keeps the sound you have now. ${l.nm} goes back to how it was when you opened it${has ? ', with its hits' : ''}.` : `The new voice starts with the sound you have now, and ${l.nm} stays as it is. Change either one without touching the other.`}</p><button class="go" data-k="yes">Save it</button>`; $('d-keep').showModal(); const n = $('kname'); n.select();
}
$('keepb').addEventListener('click', e => { const b = e.target.closest('button'), k = b && b.dataset.k; if (!k) return; if (k === 'hits') { ui.keep.hits = !ui.keep.hits; b.setAttribute('aria-pressed', ui.keep.hits); return; } const n = $('kname').value.trim().slice(0, 20); $('d-keep').close(); if (k === 'yes') saveNew(ui.keep.id, n, ui.keep.hits); });
$('keepb').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'kname') { e.preventDefault(); $('keepb').querySelector('[data-k=yes]').click(); } });
function saveNew(id, name, withHits) {
  const l = lane(id), back = opened(id), was = back && JSON.parse(back), n = numbered(name || kindOf(l)), nid = (l.own ? 'own-' : 'dup-') + uid(); if (!roomFor(l.own)) return;
  if (l.own) S.own = { ...S.own, [nid]: { ...S.own[id], n, at: Date.now() } }; else S.dups = { ...S.dups, [nid]: { s: l.src || id, n, at: Date.now() } }; S.tracks[nid] = { ...clone(S.tracks[id]), solo: 0, mute: 0 }; if (was) S.tracks[id] = { ...was, mute: S.tracks[id].mute, solo: S.tracks[id].solo };
  if (withHits) for (const p of [...S.pats, ...S.park]) if (p.hits[id]) p.hits[nid] = clone(p.hits[id]); under(S.rack, id, nid); under(S.pads, id, nid); ready().apply(); commit(); if ($('d-voice').open) $('d-voice').close(); drawAll(); audition(nid); toast(`${n} is saved, right ${ui.tab === 'pads' ? 'after' : 'under'} ${l.name}. ${was ? `${l.name} is back to how it was.` : `${l.name} hasn’t changed.`}`, 4200);
}
function forgetVoice(id) { const l = lane(id); if (S.duck) S.duck.by = S.duck.by.filter(k => k !== id); for (const p of [...S.pats, ...S.park]) delete p.hits[id]; if (l.own) S.own = omit(S.own, id); else if (l.src) S.dups = omit(S.dups, id); else { S.names = omit(S.names, id); S.tracks[id] = newTracks([BY[id]])[id]; } if (l.own || l.src) delete S.tracks[id]; }
function dropVoice(id) { const n = lane(id).name, had = used(id); unseat(S.rack, id); unseat(S.pads, id); forgetVoice(id); ready().apply(); commit(); drawAll(); toast(`${n} is gone${had ? ', and so are its hits' : ''}. Undo brings ${had ? 'them' : 'it'} back.`, 3600); }
const used = id => [...S.pats, ...S.park].some(p => p.hits[id]);
function openMenu(id, where) {
  const l = lane(id), pad = where === 'pads', big = (m, t, s) => `<button class="tall" data-m="${m}">${t}<small>${s}</small></button>`; ui.menu = id;
  $('menub').innerHTML = `<div class="r"><h2 class="x">${l.nm}</h2><button data-m="no">Cancel</button></div>${big('dup', 'Duplicate', pad ? 'Another pad with the same sound, to change on its own. It gets a row on Beat too.' : 'The same sound and settings, with an empty row of its own.')}${used(id) ? big('hits', 'Duplicate with its hits', 'The same sound, playing the same thing.') : ''}${pad ? big('unpad', 'Take the pad away', `${l.nm} stays in your beat.`) : ''}${big('del', 'Delete', used(id) ? 'Takes the voice and all its hits out of every section.' : 'Takes the voice out of the beat.')}`; $('d-menu').showModal();
}
$('menub').addEventListener('click', e => { const b = e.target.closest('button'), id = ui.menu; if (!b) return; $('d-menu').close(); const m = b.dataset.m; if (!lane(id)) return; if (m === 'dup' || m === 'hits') twin(id, m === 'hits'); if (m === 'del') dropVoice(id); if (m === 'unpad') { unseat(S.pads, id); commit(); drawPads(); toast('That pad is free again. Undo brings it back.'); } });
// Hold a finger still for a moment. The tap that ends the hold is swallowed so it doesn't also press whatever is under it.
let holding = null, swallow = false; const letGo = () => { if (holding) clearTimeout(holding.t); holding = null; };
// Two quick taps are two taps. iPhones zoom in on them unless each place they can land says no, and the gaps between buttons are where they get through.
let tapped = 0; document.addEventListener('touchend', e => { const now = e.timeStamp, quick = now - tapped < 400; tapped = now; if (quick && e.cancelable && !e.touches.length && !(e.target.closest && e.target.closest('button,a,input,select,textarea,label,summary,#maps'))) e.preventDefault(); }, { passive: false });
for (const x of ['gesturestart', 'gesturechange']) document.addEventListener(x, e => { if (ui.tab === 'pads' || ui.tab === 'beat') e.preventDefault(); }, { passive: false });
function holds(box, sel, f) {
  box.addEventListener('pointerdown', e => { const b = e.target.closest(sel); letGo(); if (!b || e.button || b.disabled) return; holding = { x: e.clientX, y: e.clientY, t: setTimeout(() => { holding = null; swallow = true; try { navigator.vibrate && navigator.vibrate(12); } catch (x) {} f(b); }, 460) }; });
  box.addEventListener('contextmenu', e => { const b = e.target.closest(sel); if (!b) return; e.preventDefault(); letGo(); if (!swallow && !$('d-menu').open) f(b); });
}
document.addEventListener('pointerdown', () => { swallow = false; }, true); document.addEventListener('pointermove', e => { if (holding && Math.hypot(e.clientX - holding.x, e.clientY - holding.y) > 9) letGo(); }, { passive: true }); for (const x of ['pointerup', 'pointercancel']) document.addEventListener(x, letGo); document.addEventListener('scroll', letGo, { capture: true, passive: true });
document.addEventListener('click', e => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
holds($('grid'), '.lab[data-id],.bx', b => openMenu(b.dataset.id || b.dataset.box, 'rack'));

const versions = (l, now) => l.vars.map((n, i) => [i, n]).filter(([i]) => l.own || i === now || !SYN.gone(l.src || l.id, i)).sort((a, b) => /^Real /.test(b[1]) - /^Real /.test(a[1]) || a[0] - b[0]);   // real recordings come first
function openPick(where, j, swap) { ui.pick = { where, j, swap, kind: null }; drawPick(); $('d-pick').showModal(); $('d-pick').scrollTop = 0; }
function drawPick() {
  const w = ui.pick, name = k => kindOf(BY[k]), tile = k => `<button data-kind="${k}">${name(k)}<small>${versions(BY[k]).length} sounds</small></button>`;
  if (w.kind) { $('pickb').innerHTML = `<div class="r"><button data-a="back">Back</button><h2 class="x">${name(w.kind)}</h2><button data-a="close">Cancel</button></div><div class="opts">${versions(BY[w.kind]).map(([v, n]) => `<div><button class="hear" data-hear="${v}" aria-label="Hear ${n}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PLAY}"/></svg></button><button class="x" data-v="${v}">${n}</button></div>`).join('')}</div>`; return; }
  const spare = w.where === 'pads' ? rack().filter(l => !S.pads.includes(l.id)) : [];
  $('pickb').innerHTML = `<div class="r"><h2 class="x">${w.swap ? 'Swap ' + lane(w.swap).nm : w.where === 'pads' ? 'Pick a sound for this pad' : 'Pick a voice'}</h2><button data-a="close">Cancel</button></div>${w.where === 'pads' && !w.swap ? '<button data-a="sets" class="tall go">Pad sets<small>A whole drum or a whole kit at once. Udu, tambourine, cajon and more.</small></button>' : ''}${spare.length ? `<h3>Already in your beat</h3><div class="chips">${spare.map(l => `<button data-have="${l.id}">${l.nm}</button>`).join('')}</div>` : ''}${CATS.map(([t, ks]) => `<h3>${t}</h3><div class="cats">${ks.map(tile).join('')}</div>`).join('')}<h3>Something else</h3><div class="cats">${tile('laser')}${w.swap ? '' : `${w.where === 'pads' && canMic ? '<button data-a="take">Record a pad<small>Tap, make a sound, tap</small></button>' : ''}<button data-a="own">Your own sound<small>Record or choose one</small></button>`}</div>`;
}
async function tryOut(kind, v) { const g = ready(); if (!await unlock()) return; const l = BY[kind], x = render(kind, v, { sr: ctx.sampleRate, seed: 1 }), b = ctx.createBuffer(x.length, x[0].length, ctx.sampleRate), n = ctx.createBufferSource(), k = ctx.createGain(); x.forEach((c, i) => b.copyToChannel(c, i)); n.buffer = b; k.gain.value = l.vol * l.vol * 1.25 * NORMAL; n.connect(k); k.connect(g.bus); if (ui.trial) try { ui.trial.stop(ctx.currentTime + .02); } catch (e) {} ui.trial = n; n.start(); n.onended = () => k.disconnect(); }
function place(id) {                                          // into the slot that was tapped, and onto a free pad or row on the other page
  const w = ui.pick; $('d-pick').close(); if (w.swap) { const old = w.swap; for (const p of [...S.pats, ...S.park]) if (p.hits[old]) p.hits[id] = p.hits[old]; for (const k of ['rack', 'pads']) { const j = S[k].indexOf(old); if (j >= 0) S[k][j] = id; } forgetVoice(old); } else { seat(S[w.where], id, w.j); seat(S[w.where === 'pads' ? 'rack' : 'pads'], id); }
  ready().apply(); commit(); drawAll(); audition(id); if (w.where === 'rack' && !w.swap) tip('slot', 'Tap its squares to place hits. Hold its name to duplicate or delete it.');
}
function tip(k, t) { try { if (localStorage.getItem('drums-tip-' + k)) return; localStorage.setItem('drums-tip-' + k, '1'); } catch (e) {} toast(t, 4800); }
$('pickb').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, w = ui.pick; if (d.a === 'close') { $('d-pick').close(); return; } if (d.a === 'sets') { $('d-pick').close(); openSets(); return; }
  if (d.kindfx) { $('d-pick').close(); path(ui.fxat).push(FXR.fresh(d.kindfx)); ui.open.add('fx'); fxChanged(); return; }
  if (d.kind) { w.kind = d.kind; drawPick(); $('d-pick').scrollTop = 0; return; } if (d.a === 'back') { w.kind = null; drawPick(); return; } if (d.hear !== undefined) { tryOut(w.kind, +d.hear); return; } if (d.have) { place(d.have); return; }
  if (d.v !== undefined) { const old = w.swap, id = newVoice(w.kind, +d.v); if (id) place(id); return; }
  if (d.a === 'own' || d.a === 'take') { if (!roomFor(true)) return; $('d-pick').close(); ui.want = w; if (d.a === 'own') openOwn(); else { ui.takeAt = w.j; recStart(true); } }
});

// ---------- pad sets ----------
// A set fills the pads in one go: [name, what it is, [[instrument, version, name]...]]. The first two sit at the bottom, under your thumbs, and the rest go up from there.
const PADSETS = [
  ['One drum, every way to hit it', [
    ['Udu', 'A clay pot with two holes. Deep notes that slide, and a ringing shell.', [['udu', 0, 'Udu low'], ['udu', 1, 'Udu open'], ['udu', 2, 'Udu palm'], ['udu', 4, 'Udu bloop'], ['udu', 5, 'Udu slap'], ['udu', 3, 'Udu bend up'], ['udu', 6, 'Udu rim'], ['udu', 7, 'Udu shoulder'], ['udu', 9, 'Udu rub'], ['udu', 8, 'Udu fingertip']]],
    ['Tambourine', 'Hit it, shake it both ways, or drag a thumb round the edge.', [['tamb', 10, 'Tamb slap'], ['tamb', 12, 'Tamb shake'], ['tamb', 11, 'Tamb jingle'], ['tamb', 13, 'Tamb twirl'], ['tamb', 14, 'Tamb thumb roll'], ['tamb', 6, 'Tamb muted'], ['tamb', 9, 'Tamb tap']]],
    ['Cajon', 'A box you sit on. Kick and snare in one, for an acoustic set.', [['cajon', 0, 'Cajon bass'], ['cajon', 3, 'Cajon slap'], ['cajon', 1, 'Cajon full'], ['cajon', 4, 'Cajon wires'], ['cajon', 7, 'Cajon heel slide'], ['cajon', 2, 'Cajon edge'], ['cajon', 5, 'Cajon finger tap'], ['cajon', 6, 'Cajon finger roll']]],
    ['Congas and bongos', 'Three congas, low to high, with the slaps and mutes between.', [['conga', 2, 'Tumba'], ['conga', 1, 'Conga'], ['conga', 0, 'Quinto'], ['conga', 5, 'Conga slap'], ['conga', 3, 'Conga bass'], ['conga', 4, 'Conga muted'], ['conga', 7, 'Low bongo'], ['conga', 6, 'High bongo']]],
    ['Frame drum', 'A skin on a hoop, like a bodhran. Good under a jig.', [['frame', 0, 'Frame low'], ['frame', 2, 'Frame high'], ['frame', 1, 'Frame low muted'], ['frame', 3, 'Frame high muted'], ['frame', 5, 'Frame hand brush'], ['frame', 4, 'Frame rim'], ['frame', 6, 'Frame triplet'], ['frame', 7, 'Frame finger roll']]],
    ['Kick', 'One foot, two feet, or four quick ones. Single, double and quad side by side.', [['kick', 9, 'Kick'], ['kick', 9, 'Double kick', 5], ['kick', 9, 'Quad kick', 6], ['kick', 10, 'Marching kick'], ['kick', 10, 'Marching double', 5], ['kick', 10, 'Marching quad', 6], ['kick', 3, 'Felt kick'], ['kick', 6, 'Club kick']]],
    ['Snare', 'One snare with sticks, brushes, the rim, and the wires off.', [['snare', 13, 'Snare'], ['rim', 4, 'Rimshot'], ['snare', 3, 'Snare brush'], ['snare', 10, 'Snare brush swish'], ['rim', 3, 'Cross-stick'], ['snare', 12, 'Snare wires off'], ['rim', 2, 'Sticks'], ['snare', 11, 'Snare buzz roll']]]
  ]],
  ['A kit, ready to play', [
    ['Campfire', 'Small and quiet, to sit behind one guitar and a voice.', [['cajon', 0, 'Cajon bass'], ['cajon', 3, 'Cajon slap'], ['maracas', 1, 'Egg shaker'], ['tamb', 12, 'Tamb shake'], ['snap', 0, 'Snaps'], ['snare', 3, 'Snare brush'], ['spoons', 4, 'Spoons'], ['bell', 0, 'Triangle']]],
    ['Porch band', 'Whatever was lying around the house.', [['stomp', 1, 'Stomp'], ['clap', 0, 'Claps'], ['spoons', 4, 'Spoons'], ['spoons', 6, 'Spoons double'], ['wash', 0, 'Washboard down'], ['wash', 4, 'Washboard chuck'], ['bones', 0, 'Bones'], ['tamb', 10, 'Tambourine'], ['block', 0, 'Wood block'], ['cowbell', 0, 'Cowbell'], ['bottle', 0, 'Bottle pop'], ['bottle', 1, 'Clay pop']]],
    ['Drum kit', 'The whole thing, kick to crash.', [['kick', 9, 'Kick'], ['snare', 13, 'Snare'], ['chat', 6, 'Closed hat'], ['ohat', 6, 'Open hat'], ['rim', 3, 'Side stick'], ['phat', 3, 'Pedal hat'], ['ltom', 5, 'Low tom'], ['htom', 4, 'High tom'], ['crash', 4, 'Crash'], ['ride', 3, 'Ride']]],
    ['Brushes', 'Soft hands, for slow songs and waltzes.', [['kick', 3, 'Kick'], ['snare', 3, 'Snare brush'], ['snare', 10, 'Snare brush swish'], ['rim', 3, 'Side stick'], ['phat', 1, 'Pedal hat'], ['ride', 3, 'Ride'], ['maracas', 2, 'Cabasa'], ['bell', 1, 'Finger cymbal']]],
    ['Procession', 'Big drums, slow feet.', [['funeral', 5, 'Funeral muffled'], ['funeral', 4, 'Funeral boom'], ['snare', 15, 'Snare old wood'], ['snare', 11, 'Snare buzz roll'], ['funeral', 10, 'Timpani'], ['rim', 2, 'Sticks'], ['crash', 4, 'Crash'], ['bell', 4, 'Tolling bell']]],
    ['Spooky boys', 'Big dark drums, a gong and things that moan.', [['funeral', 4, 'Funeral boom'], ['funeral', 6, 'Funeral thunder'], ['funeral', 5, 'Funeral muffled'], ['funeral', 7, 'Funeral swell'], ['funeral', 8, 'Funeral moan'], ['funeral', 9, 'Funeral groan'], ['bell', 4, 'Bell toll'], ['bell', 5, 'Gong'], ['tamb', 13, 'Tamb twirl'], ['bell', 6, 'Gong scrape']]],
    ['Folk N’ Bass', 'Tight drums, spoons, and a low end.', [['kick', 9, 'Kick'], ['snare', 13, 'Snare'], ['kick', 10, 'Kick boom'], ['chat', 6, 'Closed hat'], ['spoons', 4, 'Spoons'], ['ohat', 6, 'Open hat'], ['wash', 2, 'Washboard tap'], ['ride', 1, 'Ride bell']]]
  ]]
], SETLIST = PADSETS.flatMap(x => x[1]);
const bottomUp = (L, w) => { const rows = []; for (let i = 0; i < L.length; i += w) rows.unshift(L.slice(i, i + w)); return rows.flat(); };
const trials = new Map; async function warmSet(z) { for (const [k, v] of z[2]) { await new Promise(r => setTimeout(r, 0)); if (ui.set1 !== z) return; trial(k, v); } }
function trial(kind, v) { const key = kind + v + (SYN.taped(kind, v) && SYN.rolling()); let b = trials.get(key); if (!b) { const x = render(kind, v, { sr: ctx.sampleRate, seed: 1 }); b = ctx.createBuffer(x.length, Math.max(...x.map(c => c.length)), ctx.sampleRate); x.forEach((c, i) => b.copyToChannel(c, i)); if (trials.size > 60) trials.clear(); trials.set(key, b); } return b; }
async function tryPad(kind, v, lv) { const g = ready(); if (!await unlock()) return; const l = BY[kind], many = BURSTS[lv] || 1, gap = SHAPE.dbl / 48 * quarter(); for (let i = 0; i < many; i++) { const n = ctx.createBufferSource(), k = ctx.createGain(), t = ctx.currentTime + i * gap; n.buffer = trial(kind, v); k.gain.value = l.vol * l.vol * 1.25 * NORMAL; if (i < many - 1) k.gain.setTargetAtTime(0, t + gap, .012); n.connect(k); k.connect(g.bus); n.start(t); n.onended = () => k.disconnect(); } }
function openSets() { ui.set1 = null; drawSets(); if (!$('d-sets').open) $('d-sets').showModal(); $('d-sets').scrollTop = 0; }
function drawSets() {
  const z = ui.set1, mine1 = S.pads.filter(Boolean).length;
  $('setsb').innerHTML = z ? `<div class="r"><button data-a="back">Back</button><h2 class="x">${z[0]}</h2><button data-a="close">Cancel</button></div><p>${z[1]} Try it here first.</p><div class="try">${bottomUp(z[2].map(([k, v, n, h]) => `<button data-try="${k}" data-v="${v}" data-h="${h || 2}">${n}</button>`), 2).join('')}</div>
  <button data-a="use" class="go tall">Put it on my pads<small>${mine1 ? 'It takes the place of the pads you have. Anything you’ve already played stays on Beat.' : `${z[2].length} pads, each with its own dials.`}</small></button>${mine1 ? `<button data-a="add" class="tall">Add it to the pads I have<small>You’d have ${mine1 + fresh1(z).length}.</small></button>` : ''}`
  : `<div class="r"><h2 class="x">Pad sets</h2><button data-a="close">Cancel</button></div><p>Fills your pads in one go. Tap one to look and listen. Nothing changes until you say so.</p>${PADSETS.map(([t, L]) => `<h3>${t}</h3><div class="sets">${L.map(x => `<button data-set="${SETLIST.indexOf(x)}" class="tall">${x[0]}<small>${x[1]} ${x[2].length} pads.</small></button>`).join('')}</div>`).join('')}`;
}
// a pad you already have that plays the same thing is used again, dials and all
function already(z) { const got = new Set; return z[2].map(([k, v, , h]) => { const l = rack().find(x => !got.has(x.id) && kin(x) === k && S.tracks[x.id].v === v && (S.tracks[x.id].hit > 4 ? S.tracks[x.id].hit : 0) === (h || 0)); if (l) got.add(l.id); return l ? l.id : ''; }); }
const fresh1 = z => already(z).filter(id => !id || !S.pads.includes(id));
const untouched = id => { const l = lane(id), d = newTracks([l])[id]; return !l.own && !used(id) && JSON.stringify({ ...S.tracks[id], v: 0, hit: 0 }) === JSON.stringify({ ...d, v: 0, hit: 0 }); };
function useSet(z, add) {
  const have = already(z), was = S.pads.filter(Boolean); if (!add) for (const id of was) if (!have.includes(id) && untouched(id)) { unseat(S.rack, id); unseat(S.pads, id); forgetVoice(id); }   // pads nobody has played or changed make room
  const need = have.filter(id => !id).length; if (S.rack.filter(Boolean).length + need > MAXR || Object.keys(S.dups).length + need > MAXD) { const o = sane(JSON.parse(last)); S = o; ready().apply(); drawAll(); toast('That’s more voices than one beat can hold. Delete a few first.', 3600); return false; }
  const ids = z[2].map(([k, v, name, h], i) => { if (have[i]) return have[i]; const n = numbered(name), id = newVoice(k, v); if (h) S.tracks[id].hit = h; if (S.dups[id]) S.dups = { ...S.dups, [id]: { ...S.dups[id], n } }; else S.names = { ...S.names, [id]: n }; seat(S.rack, id); return id; });
  const keep = add ? was : [], put = bottomUp(ids, 2).filter(id => !keep.includes(id)); S.pads = [...keep, ...put]; while (S.pads.length < SLOTS) S.pads.push('');
  const n = keep.length + put.length; if (!add) S.padCols = 2; else if (n > 10) S.padCols = Math.max(S.padCols, n > 18 ? 4 : 3); ui.set = 1; ui.setup = false; mine.more = false;
  ready().apply(); commit(); drawAll(); (async () => { for (const id of ids) { await new Promise(r => setTimeout(r, 15)); if (lane(id)) voice(id); } })();
  const left = add ? 0 : was.filter(id => lane(id) && !ids.includes(id)).length; toast(`${z[0]} is on your pads.${left ? ` ${left === 1 ? 'One voice' : left + ' voices'} you’d played or changed ${left === 1 ? 'is' : 'are'} still on Beat.` : mine.box ? ' Tap a pad’s small box to change its sound.' : ''}`, 4200); return true;
}
$('setsb').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a; if (a === 'close') { $('d-sets').close(); return; } if (a === 'back') { openSets(); return; }
  if (b.dataset.set) { ui.set1 = SETLIST[+b.dataset.set]; drawSets(); $('d-sets').scrollTop = 0; ready(); unlock(); warmSet(ui.set1); return; }
  if (b.dataset.try && !e.detail) { tryPad(b.dataset.try, +b.dataset.v, +b.dataset.h); return; } if (a === 'use' || a === 'add') { $('d-sets').close(); useSet(ui.set1, a === 'add'); if (ui.tab !== 'pads') tab('pads'); }
});
$('setsb').addEventListener('pointerdown', e => { const b = e.target.closest('[data-try]'); if (!b || e.button) return; tryPad(b.dataset.try, +b.dataset.v, +b.dataset.h); b.classList.add('lit'); setTimeout(() => b.classList.remove('lit'), 120); });

// ---------- starter beats ----------
function openStarts() {
  const chip = g => `<button data-g="${GROOVES.indexOf(g)}">${g[1]}</button>`, sigs = [...new Set(GROOVES.map(g => g[0]))].sort((a, b) => (b === S.sig) - (a === S.sig)), here = S.pats[cur()];
  $('startb').innerHTML = `<div class="r"><h2 class="x">Starter beats</h2><button data-a="close">Cancel</button></div><p>${count(here) ? `Replaces what’s in section ${lab(cur())}. Undo brings it back.` : 'Pick one and change whatever you like. It fills the slots for you.'}</p><h3>From the porch</h3><div class="chips">${PORCH.map(n => chip(GROOVES.find(g => g[1] === n))).join('')}</div>${sigs.map(q => `<h3>${q}${q === S.sig || !S.pats.some(count) ? '' : ' <span style="color:var(--mut)">switches the whole song</span>'}</h3><div class="chips">${GROOVES.filter(g => g[0] === q && !PORCH.includes(g[1])).map(chip).join('')}</div>`).join('')}`; $('d-start').showModal(); $('d-start').scrollTop = 0;
}
function useGroove(p, g) {                                    // put a ready-made beat in a section. An empty beat with no song also takes its tempo
  const x = groove(g), first = !S.pats.some(count); if (g[0] !== S.sig) setSig(g[0]); for (const id in x.hits) if (!S.rack.includes(id)) S.tracks[id] = newTracks([BY[id]])[id]; p.hits = tile(x.hits, x.bars, p.bars); if (!p.name) p.name = x.name; for (const id in g[4] || {}) S.tracks[id].v = g[4][id]; if (g[5]) S.swing = g[5]; if (g[6] && first && !S.song) S.bpm = g[6];
}
$('startb').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $('d-start').close(); if (!b.dataset.g) return; const g = GROOVES[+b.dataset.g], p = S.pats[cur()], on = E.on; useGroove(p, g); ready().apply(); changed(lay().st[S.pats.indexOf(p)]); if (on) restart(); toast(`${g[1]}. Press Play.`); });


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
async function sendClips() { if (!C.id || !cloud || !C.can || C.sending) return; C.sending = true; const id = C.id; try { for (const k of allStrikeKeys(S.own)) if (C.id === id && own.has(k) && !C.clips[k]) { await bankPut(`songs/${id}/clips`, k); if (C.id === id) C.clips[k] = 1; } } catch (e) { setTimeout(sendClips, 8000); } C.sending = false; if (C.id && C.id !== id) sendClips(); }
async function bankAll() { const p = bank(); if (!p || !cloud) return; for (const k of allStrikeKeys(S.own)) try { await bankPut(p, k); } catch (e) {} }
async function fetchOwn() {                                   // find the sound for each voice: this device first, then the shared song, then your own saves
  for (const k of allStrikeKeys(S.own)) {
    if (own.has(k) || looking[k]) continue; looking[k] = true; const r = await store.get('audio', 'v:' + k); let c = r && r.pcm ? { rate: r.rate, pcm: new Int16Array(r.pcm) } : null;
    if (c) own.set(k, c); else if (cloud) for (const p of [C.id && C.can ? `songs/${C.id}/clips` : null, bank()]) if (p && !c) try { c = await bankGet(p, k); if (c) keep(k, c); } catch (e) {}
    looking[k] = false; if (c) { drawGrid(); sendClips(); } else if (cloud && (tries[k] = (tries[k] || 0) + 1) < 7) setTimeout(fetchOwn, 2000 * 2 ** tries[k]);
  }
}


const V = { x: null };                                        // the recording being cut: x samples, sr, hits, sel (which hit), a and b (the cut), w0 and w1 (what the picture shows)
function openOwn(id) {
  if (!id && Object.keys(S.own).length >= MAXO) { toast('A beat can hold ' + MAXO + ' of your own voices. Delete one first.', 3600); return; } if (E.on) stop();
  const sources = id ? strikeKeys(S.own[id]).map(k => ({ k, ...own.get(k) })) : null;
  if (sources && sources.some(c => !c.pcm)) { toast('This voice is still waiting for its recording.'); return; }
  Object.assign(V, { id, sources, x: null, busy: '', list: [], file: '', trims: new Map(), kept: null, bankTake: 0 });
  if (sources) {
    V.hits = sources.map(c => [0, c.pcm.length / c.rate]);
    V.name = S.own[id].n;
    if (sources.length > 1) V.kept = new Set(sources.map((c, i) => i));
    pick(0);
  }
  drawOwn(); if (!$('d-own').open) $('d-own').showModal(); $('d-own').scrollTop = 0;
  bookQ.then(() => store.get('kv', 'voices')).then(r => {
    V.list = (r && r.list || []).filter(v => !Object.values(S.own).some(x => sameStrikes(x, v)));
    if (!V.x) drawOwn();
  });
}
const span = () => V.x.length / V.sr;
function pick(i) {
  V.sel = i;
  if (V.sources) {
    const source = V.sources[i];
    V.x = Float32Array.from(source.pcm, v => v / 32768);
    V.sr = source.rate;
    V.pk = 0;
  }
  [V.a, V.b] = V.trims.get(i) || V.hits[i];
  V.b = Math.min(V.b, V.a + CLIP.LONG);
  near();
}
function near() { const d = V.b - V.a, m = Math.max(.06, d * .25); V.w0 = Math.max(0, V.a - m); V.w1 = Math.min(span(), V.b + m); V.all = V.w0 === 0 && V.w1 === span(); }
const secs = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
function drawOwn() {
  if (V.id && !S.own[V.id]) V.id = null;
  const has = !!V.x, n = has ? V.hits.length : 0, film = matchMedia('(pointer: coarse)').matches, edge = (id, label) => `<div class="sl"><span>${label}</span><output id="o${id}">${V[id].toFixed(3)} s</output><input type="range" id="v${id}" min="${V.w0}" max="${V.w1}" step="0.001" value="${V[id]}" style="${fill(V[id], V.w0, V.w1)}" aria-label="${label} of the sound"></div>`;
  $('ownb').innerHTML = `<div class="r"><h2 class="x">${V.id ? 'Trim “' + esc(S.own[V.id].n) + '”' : 'Make a new voice'}</h2><button data-a="close">Done</button></div>` + (R.on ? `
  <p>Make the sound a few times with a gap between strikes. You can keep one, or let several take turns on the same pad.</p>
  <div class="card"><div class="r"><h3 class="x">Recording</h3><span class="num" id="rt">0.0 s</span></div><canvas id="rw" role="img" aria-label="How loud the sound is"></canvas><button class="go" data-a="recstop">Stop</button></div>` : R.wait ? '<div class="card" role="status"><p>Starting the microphone. If your phone asks, tap Allow.</p></div>' : V.busy ? `<div class="card" role="status"><p>${V.busy}</p></div>` : !has ? `
  <p>Turn any sound into a drum: a door, a coffee can, your own mouth.${canMic ? '' : ' Record it in Voice Memos, save the memo to Files, then choose it here.'} Leave a gap between strikes. Keep one sound, or use several on one pad.</p>
  ${canMic ? '<button class="go" data-a="mic">Record a sound</button><button data-a="file">Choose a recording</button>' : '<button class="go" data-a="file">Choose a recording</button>' + (film ? '<button data-a="film">Record with the camera<small>It uses only the sound, and the video isn’t uploaded.</small></button>' : '')}
  ${V.list.length ? `<h3>Voices you’ve made before</h3><ul class="lib">${V.list.map((v, i) => `<li><div><strong>${esc(v.n)}</strong><small>${v.strikes && v.strikes.length ? (v.strikes.length + 1) + ' strikes · ' : ''}${secs(+v.d || 0)}</small></div><button data-hear="${i}">Play</button><button data-use="${i}">Add</button></li>`).join('')}</ul>` : ''}` : `
  ${n > 1 ? `<p>${V.id ? n + ' strikes in this voice.' : n + ' sounds found in ' + esc(V.file) + '.'} Tap a sound to hear and trim it.</p>
    ${V.id ? '' : `<button data-a="several" aria-pressed="${!!V.kept}">Keep several</button>`}
    ${chips('pick', V.hits.map((h, i) => [i, 'Sound ' + (i + 1) + (V.kept && V.kept.has(i) ? ' ✓' : '')]), V.sel)}
    ${V.kept ? `<button data-a="include" aria-pressed="${V.kept.has(V.sel)}">Include this strike</button><p>${V.kept.size} selected. Kept strikes take turns in order on one pad.</p>` : ''}` : V.id ? '' : `<p>${V.file === 'your recording' ? 'Your recording' : esc(V.file)}</p>`}
  <canvas id="vw" role="img" aria-label="Picture of the sound, with the part you’re keeping lit up"></canvas>
  ${edge('a', 'Start')}${edge('b', 'End')}
  <div class="r"><button data-a="hear" class="x go">Play it</button><button data-a="zoom" class="x">${V.all ? 'Zoom in on it' : 'See all of it'}</button></div><p class="num" id="vlen">${secs(V.b - V.a)} long</p>
  ${V.id ? '' : `<label class="sl"><span>Name</span><output></output><input type="text" id="vname" maxlength="20" value="${esc(V.name)}" style="grid-column:1/-1"></label>`}
  <button class="go" data-a="add" ${V.kept && !V.kept.size ? 'disabled' : ''}>${V.id ? 'Use this trim' : 'Add this voice'}</button>${n > 1 && !V.kept && !V.id ? '<button data-a="more">Add it and pick another</button>' : ''}${V.id ? '' : (canMic ? '<button data-a="mic">Record again</button>' : '') + '<button data-a="file">Choose a different recording</button>'}`);
  if (has && !V.busy) drawWave();
}
function drawWave() {
  const cv = $('vw'); if (!cv) return; const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'), d = V.w1 - V.w0, X = t => (t - V.w0) / d * w; cv.width = w * dpr; cv.height = h * dpr; g.scale(dpr, dpr);
  g.fillStyle = '#130b06'; g.fillRect(0, 0, w, h); g.fillStyle = '#4a3220'; g.fillRect(X(V.a), 0, Math.max(2, X(V.b) - X(V.a)), h);
  if (!V.pk) { V.pk = 1e-4; for (const v of V.x) if (Math.abs(v) > V.pk) V.pk = Math.abs(v); }
  for (let x = 0; x < w; x += 2) { const t = V.w0 + x / w * d, i0 = Math.max(0, Math.floor(t * V.sr)), i1 = Math.min(V.x.length, Math.max(i0 + 1, Math.floor((t + 2 / w * d) * V.sr))), st = Math.max(1, (i1 - i0) >> 7); let m = 0; for (let i = i0; i < i1; i += st) { const v = Math.abs(V.x[i]); if (v > m) m = v; } m = Math.max(.6, m / V.pk * (h / 2 - 8)); g.fillStyle = t >= V.a && t <= V.b ? '#e0ab48' : '#86674a'; g.fillRect(x, h / 2 - m, 1.5, m * 2); }
  g.fillStyle = '#f0e2c4'; for (const [t, s] of [[V.a, 1], [V.b, -1]]) { const x = clamp(X(t), 1, w - 1); g.fillRect(x - 1, 0, 2.5, h); g.beginPath(); g.moveTo(x, h); g.lineTo(x + 13 * s, h); g.lineTo(x, h - 16); g.fill(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 13 * s, 0); g.lineTo(x, 16); g.fill(); }
}
function edgeTo(id, t) { if (id === 'a') { V.a = clamp(t, V.w0, V.b - .01); V.b = Math.min(V.b, V.a + CLIP.LONG); } else { V.b = clamp(t, V.a + .01, V.w1); V.a = Math.max(V.a, V.b - CLIP.LONG); } V.trims.set(V.sel, [V.a, V.b]); for (const k of ['a', 'b']) { const i = $('v' + k); i.value = V[k]; i.style.setProperty('--f', ((V[k] - V.w0) / (V.w1 - V.w0) * 100).toFixed(1) + '%'); $('o' + k).textContent = V[k].toFixed(3) + ' s'; } $('vlen').textContent = secs(V.b - V.a) + ' long'; drawWave(); }
let heardClip = null; async function hear(pcm, rate) { ready(); if (!await unlock()) return; if (heardClip) try { heardClip.stop(); } catch (e) {} const b = ctx.createBuffer(1, pcm.length, rate), d = b.getChannelData(0); for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768; const s = heardClip = ctx.createBufferSource(); s.buffer = b; s.connect(G.clk); s.start(); }
const cutNow = () => CLIP.cut(V.x, V.sr, V.a, V.b), hearCut = () => hear(cutNow(), V.sr);
async function takeClip(f) {
  if (!f) return; V.busy = 'Listening to ' + esc(f.name) + '…'; V.x = null; drawOwn(); await new Promise(r => setTimeout(r, 40)); let buf = null;
  try { const b = await f.arrayBuffer(); try { buf = await ctx.decodeAudioData(b.slice(0)); } catch (e) { const a = CLIP.aac(b); if (a) buf = await ctx.decodeAudioData(a); } } catch (e) {} V.busy = '';
  if (!buf || !buf.length) { drawOwn(); toast('No sound could be read from that file. A Voice Memo, MP3, M4A or WAV works.', 4200); return; }
  if (buf.duration > 120) toast('That’s a long one. This shows the first two minutes.', 3600); landed(CLIP.mono(buf, 120), buf.sampleRate, f.name.slice(0, 60), f.name);
}
function landed(x, sr, label, file) {
  V.x = x; V.sr = sr; V.pk = 0; V.trims = new Map(); V.kept = null; V.sources = null; V.hits = CLIP.hits(V.x, V.sr); if (!V.hits.length) { V.x = null; drawOwn(); toast('That recording is silent.'); return; }
  V.file = label; V.name = nameFor(file); pick(0); drawOwn(); $('d-own').scrollTop = 0; hearCut();
}
// ---------- recording with the phone's microphone ----------
// Raw samples straight from the microphone, with the phone's voice-call clean-up turned off, since that eats drum hits.
const R = { on: false, wait: false, quick: false, max: 30 }, canMic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && ctx.audioWorklet);
const route = t => { try { if (navigator.audioSession) navigator.audioSession.type = t; } catch (e) {} };   // an iPhone has to be told before the microphone opens, and told again after, or everything plays back quiet
const TAPE = "registerProcessor('tape', class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(2048); this.n = 0; } process(i) { const x = i[0] && i[0][0]; if (x) for (let k = 0; k < x.length; k++) { this.b[this.n++] = x[k]; if (this.n === 2048) { this.port.postMessage([currentFrame + k - 2047, this.b.slice()]); this.n = 0; } } else if (this.n) { this.port.postMessage([currentFrame - this.n, this.b.slice(0, this.n)]); this.n = 0; } return true; } })";
async function openMic(still, failed) {                       // gives the microphone, or nothing: either it was called off, or the reason is on screen
  route('play-and-record'); ctx.resume().catch(() => {}); let st = null;
  try {
    st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); if (!still()) throw 0;
    if (!R.mod) { const u = URL.createObjectURL(new Blob([TAPE], { type: 'text/javascript' })); await ctx.audioWorklet.addModule(u); URL.revokeObjectURL(u); R.mod = true; }
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 1500))]); if (!still()) throw 0; return st;
  } catch (e) {
    if (st) st.getTracks().forEach(t => t.stop()); if (!still()) return null; failed(); route('playback'); const n = e && e.name;
    toast(n === 'NotAllowedError' || n === 'SecurityError' ? 'The microphone is turned off for this app. Close the app, open it again and tap Allow.' : n === 'NotFoundError' ? 'No microphone was found.' : 'The microphone didn’t start. Close other apps that use it and try again.', 5200); return null;
  }
}
async function recStart(quick) {
  if (R.on || R.wait) return; if (FT.on) freeOff(true); R.quick = !!quick; if (quick) document.addEventListener('click', away, true); if (E.on) stop(); if (heardClip) try { heardClip.stop(); } catch (e) {} const me = R.me = {}; R.wait = true; V.x = null; recShow(); const st = await openMic(() => R.me === me, () => { R.wait = false; R.me = null; document.removeEventListener('click', away, true); recShow(); }); if (!st) return;
  Object.assign(R, { on: true, wait: false, st, got: [], n: 0, pk: [], src: ctx.createMediaStreamSource(st), node: new AudioWorkletNode(ctx, 'tape', { numberOfInputs: 1, numberOfOutputs: 1 }), end: ctx.createGain() }); R.end.gain.value = 0; R.src.connect(R.node); R.node.connect(R.end); R.end.connect(ctx.destination);
  R.node.port.onmessage = e => { if (!R.on || R.me !== me) return; const x = e.data[1]; R.got.push(x); R.n += x.length; let p = 0; for (let i = 0; i < x.length; i += 4) { const v = Math.abs(x[i]); if (v > p) p = v; } R.pk.push(p); recDraw(); if (R.n / ctx.sampleRate >= (R.quick ? CLIP.LONG + 1 : R.max)) recStop(); };
  st.getTracks()[0].onended = () => { if (R.me === me) recStop(); }; R.late = setTimeout(() => { if (R.on && R.me === me && !R.n) { recStop(true); toast('The microphone is on but nothing came through. Close the app, open it again and try once more.', 5200); } }, 3500); recShow();
}
function recStop(drop) {
  const was = R.on; R.me = null; R.on = R.wait = false; clearTimeout(R.late); document.removeEventListener('click', away, true); if (!was) { route('playback'); if (R.quick) drawPads(); return; } R.node.port.onmessage = null; for (const n of [R.src, R.node, R.end]) try { n.disconnect(); } catch (e) {} R.st.getTracks().forEach(t => { t.onended = null; t.stop(); }); route('playback');
  const sr = ctx.sampleRate, cut = R.n > sr ? Math.round(sr * .15) : R.quick ? R.n >> 3 : 0, x = new Float32Array(Math.max(0, R.n - cut)); let at = 0; for (const c of R.got) { if (at >= x.length) break; x.set(at + c.length > x.length ? c.subarray(0, x.length - at) : c, at); at += c.length; } R.got = [];   // leave off the last moment, which is your finger landing on Stop
  if (drop) { if (R.quick) drawPads(); else if ($('d-own').open) drawOwn(); return; } if (!x.length) { recShow(); toast('That was too short. Try again and leave it running a little longer.', 3600); return; } if (R.quick) takeDone(x, sr); else landed(x, sr, 'your recording', '');
}
function recDraw() {
  const cv = $(R.quick ? 'qw' : 'rw'), t = $(R.quick ? 'qt' : 'rt'); if (!cv) return; t.textContent = (R.n / ctx.sampleRate).toFixed(1) + ' s'; const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = '#e0ab48';
  const n = Math.floor(w / 4), p = R.pk.slice(-n); p.forEach((v, i) => { const m = Math.max(1, Math.min(1, Math.sqrt(v)) * (h / 2 - 4)); g.fillRect(i * 4, h / 2 - m, 3, m * 2); });
}
// ---------- a quick take: tap the pad, make a sound, tap again, and it's a pad of its own ----------
const recShow = () => R.quick ? drawPads() : drawOwn();
const takeHTML = () => R.on ? '<button data-take="1" class="on"><canvas id="qw" aria-hidden="true"></canvas><b>Tap to stop</b><small id="qt" class="num">0.0 s</small></button>' : '<button data-take="1">Starting the microphone…<small>If your phone asks, tap Allow.</small></button>';
function away(e) { if (!(e.target.closest && e.target.closest('[data-take]'))) recStop(); }   // touching anything else finishes the take
async function takeDone(x, sr) {
  drawPads(); const y = x.subarray(Math.round(sr * .05)), r = CLIP.ends(y, sr);   // a microphone can thump as it opens, so skip its first moment
  if (!r) { toast('Didn’t hear anything. Get closer to the phone and try again.', 3600); return; }
  const n = nameFor(''); let id = null; try { id = await addOwn(n, [{ pcm: CLIP.cut(y, sr, r[0], r[1]), rate: sr }]); } catch (e) {} if (!id) { toast('This voice couldn’t be saved. Try again.'); return; }
  ui.nid = id; if (ui.set === 4) drawPads(); audition(id); lit(id); const b = $('pad').querySelector(`[data-id="${id}"]`); if (b) b.scrollIntoView({ block: 'nearest' });
  toast('“' + n + '” has its own pad, and a row on Beat.' + (r[1] - r[0] > CLIP.LONG ? ' It kept the first ' + CLIP.LONG + ' seconds.' : '') + ' Tap Notes to play it high and low.', 4200);
}
$('d-own').addEventListener('close', () => { if (!R.quick && (R.on || R.wait)) recStop(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden && R.on) recStop(); });

function nameFor(file) { const b = String(file || '').replace(/\.[^.]*$/, '').replace(/[_]+/g, ' ').trim(); if (b && b.length <= 20 && !/^(new recording|img|mov|trim|recording|video|audio|untitled|[\d\s-]+$)/i.test(b)) return b; let n = 1; const used = new Set(Object.values(S.own).map(x => x.n)); while (used.has('My voice ' + n)) n++; return 'My voice ' + n; }
function selectedClips() {
  const indices = V.kept ? [...V.kept].sort((a, b) => a - b) : [V.sel];
  return indices.map(i => {
    const range = V.trims.get(i) || V.hits[i], source = V.sources && V.sources[i];
    if (source && range[0] === 0 && range[1] === source.pcm.length / source.rate) return source;
    const x = source ? Float32Array.from(source.pcm, v => v / 32768) : V.x;
    const rate = source ? source.rate : V.sr;
    return { pcm: CLIP.cut(x, rate, range[0], range[1]), rate };
  });
}
async function addOwn(n, clips, id) {
  const song = S, keys = [];
  for (const clip of clips) {
    const { rate, pcm } = clip;
    const k = clip.k || hash(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength)) + '-' + rate.toString(36);
    if (!own.has(k)) await keep(k, { rate, pcm });
    keys.push(k);
  }
  const d = Math.max(...clips.map(c => c.pcm.length / c.rate));
  const info = { n, k: keys[0], d, ...(keys.length > 1 ? { strikes: keys.slice(1) } : {}) };
  await book(list => {
    const i = list.findIndex(v => sameStrikes(v, info)), had = i < 0 ? { ...info } : list.splice(i, 1)[0];
    calls(had, n); list.unshift({ ...info, ...(had.was ? { was: had.was } : {}) }); list.splice(60); return 1;
  });
  if (S !== song || (id && !S.own[id])) return null;
  if (id) {
    const previous = S.own[id];
    S.own = { ...S.own, [id]: { ...info, at: previous.at, ...(previous.m ? { m: 1 } : {}) } };
  } else {
    if (Object.keys(S.own).length >= MAXO) return null;
    id = 'own-' + uid();
    S.own = { ...S.own, [id]: { ...info, at: Date.now() } };
    Object.assign(S.tracks, newTracks([lane(id)])); const w = ui.want; ui.want = null; if (w) { seat(S[w.where], id, w.j); ui.landed = w.where; } else ui.landed = 'rack'; seat(S.rack, id); seat(S.pads, id);
  }
  ready().apply(); commit(); drawAll(); return id;
}
function shown1(id, n) { $('d-own').close(); if (ui.landed === 'pads') { tab('pads'); audition(id); toast('“' + n + '” has its pad.'); return; } tab('beat'); $('gs').scrollTop = Math.max(0, GL.findIndex(l => l && l.id === id)) * RH; fillBars(); audition(id); toast('“' + n + '” has a slot. Tap its squares to play it, or the small box to shape it.', 4600); }
$('ownb').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a, box = b.parentNode.dataset.box; if (a === 'close') { $('d-own').close(); return; } if (a === 'file') { $('fv').click(); return; } if (a === 'film') { $('fc').click(); return; } if (a === 'mic') { recStart(); return; } if (a === 'recstop') { recStop(); return; }
  if (box === 'pick') { pick(+b.dataset.v); drawOwn(); hearCut(); return; } if (a === 'hear') { hearCut(); return; } if (a === 'zoom') { if (V.all) near(); else { V.w0 = 0; V.w1 = span(); V.all = true; } drawOwn(); return; }
  if (a === 'several') { V.kept = V.kept ? null : new Set(V.hits.map((h, i) => i)); drawOwn(); return; }
  if (a === 'include' && V.kept) { if (V.kept.has(V.sel)) V.kept.delete(V.sel); else V.kept.add(V.sel); drawOwn(); return; }
  const preview = b.dataset.hear !== undefined, v = V.list[preview ? b.dataset.hear : b.dataset.use];
  if (!v && a !== 'add' && a !== 'more') return;
  if (V.saving || (V.kept && !V.kept.size)) return;
  V.saving = true;
  try {
    if (v) {
      const keys = strikeKeys(v), clips = [];
      const next = V.bankId === v ? V.bankTake % keys.length : 0;
      for (const k of preview ? [keys[next]] : keys) {
        const r = await store.get('audio', 'v:' + k);
        if (!r || !r.pcm) { toast('That sound isn’t on this device any more.'); return; }
        clips.push({ k, rate: r.rate, pcm: new Int16Array(r.pcm) });
      }
      if (preview) { V.bankId = v; V.bankTake = next + 1; await hear(clips[0].pcm, clips[0].rate); }
      else { const id = await addOwn(v.n, clips); if (id) shown1(id, v.n); }
      return;
    }
    const n = (V.id ? S.own[V.id].n : $('vname').value.trim() || nameFor('')).slice(0, 20);
    const id = await addOwn(n, selectedClips(), V.id);
    if (!id) return;
    if (a === 'add' || Object.keys(S.own).length >= MAXO) { shown1(id, n); return; }
    V.name = nameFor(''); pick(Math.min(V.sel + 1, V.hits.length - 1)); drawOwn(); toast('“' + n + '” added. Here’s the next one.'); hearCut();
  } catch (err) { toast('This voice couldn’t be saved. Try again.'); }
  finally { V.saving = false; }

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
  const i = Math.max(0, S.pats.findIndex(p => p.id === ui.sec)), p = S.pats[i], n = S.pats.length, twins = S.pats.map((q, j) => j).filter(j => j !== i && S.pats[j].g === p.g), sigs = [...new Set(GROOVES.map(g => g[0]))].sort((a, b) => (b === S.sig) - (a === S.sig)), T = twins.map(lab), names = T.length > 8 ? `the other ${T.length}` : T.length > 1 ? T.slice(0, -1).join(', ') + ' and ' + T[T.length - 1] : T[0];
  $('pat').innerHTML = `<div class="r"><h2 class="x">Section ${lab(i)}</h2><button data-a="close">Done</button></div><label class="sl"><span>Name this section</span><output></output><input type="text" id="pname" maxlength="40" value="${esc(p.name)}" placeholder="Verse, chorus, fill" style="grid-column:1/-1"></label>
  ${n > 1 ? `<div class="r" id="wipes"><button data-a="clear" class="x" ${count(p) ? '' : 'disabled'}>Clear section ${lab(i)}</button><button data-a="wipe" class="x" ${S.pats.some(count) ? '' : 'disabled'}>Clear whole grid</button></div>` : `<button data-a="wipe" ${count(p) ? '' : 'disabled'}>Clear all the squares</button>`}<p>Only the squares go. Your sounds, dials and tempo stay.</p>
  <button data-a="keep" class="go">Save to my sections</button><p>Keeps it, by name, to add to any song. You’ll find it under the + beside the section letters.</p>
  ${lenRow(p.bars, 'len')}<p>Making it longer repeats what’s there. Everything after it moves along.</p>
  <div class="chips"><button data-a="rep">Repeat it</button><button data-a="copy">Copy next to it</button><button data-a="end">Copy to the end</button><button data-a="l" ${i ? '' : 'disabled'}>Move earlier</button><button data-a="r" ${i < n - 1 ? '' : 'disabled'}>Move later</button>${n > 1 ? `<button data-a="del">Delete section ${lab(i)}</button>` : ''}</div>
  ${T.length ? `<div class="card"><h3>Copies</h3><p>${p.fit ? `${names[0].toUpperCase() + names.slice(1)} ${T.length > 1 ? 'sound' : 'sounds'} like the same part of the song. Matching repeats this beat through ${T.length > 1 ? 'them' : 'it'} and leaves the lengths alone.` : `${names[0].toUpperCase() + names.slice(1)} started as ${T.length > 1 ? 'copies' : 'a copy'} of the same section. Each can be changed on its own.`}</p><button data-a="match">Make ${names} match this one</button></div>` : ''}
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
  if (a === 'wipe' && S.pats.length > 1 && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = `Clear all ${S.pats.length} sections?`; return; }
  if (a === 'clear' || a === 'wipe') { for (const q of a === 'wipe' ? S.pats : [p]) q.hits = {}; $('d-pat').close(); if (a === 'wipe') changed(); else changed(st()); toast((a === 'clear' ? `Section ${lab(i)} is clear.` : 'The grid is clear.') + ' Undo brings it back.', 3600); return; }
  if (a === 'match') { for (const q of S.pats) if (q !== p && q.g === p.g) { if (p.fit && q.fit) q.hits = tile(p.hits, Math.min(p.bars, q.bars), q.bars); else { q.hits = clone(p.hits); q.bars = p.bars; } } toast('Done. They all match now.'); }
  if (a === 'del') { if (S.pats.length > 1) { S.pats.splice(i, 1); $('d-pat').close(); toast(`Section ${lab(i)} deleted. Undo brings it back.`); changed(lay().st[Math.min(i, S.pats.length - 1)]); return; } p.hits = {}; }
  if (d.t) p.hits = tile(p.hits, +d.t, p.bars);
  if (d.g) { const g = GROOVES[+d.g]; useGroove(p, g); ready().apply(); toast(g[1]); }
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
  const used = Object.keys(p.hits), mine = Object.fromEntries(Object.entries(S.own).filter(([id]) => used.includes(id))), list = (await store.get('kv', 'sections') || { list: [] }).list, rec = { id: over || uid(), name: p.name, at: Date.now(), j: JSON.stringify({ v: 3, sig: S.sig, name: p.name, bars: p.bars, k: p.k, hits: p.hits, own: mine, dups: Object.fromEntries(used.filter(id => S.dups[id]).map(id => [id, S.dups[id]])), names: Object.fromEntries(used.filter(id => S.names[id]).map(id => [id, S.names[id]])), tracks: Object.fromEntries(used.map(id => [id, S.tracks[id]])) }) };
  await store.put('kv', { id: 'sections', list: [rec, ...list.filter(x => x.id !== rec.id)].slice(0, 200) }); const b = secBank(); if (cloud && b) try { await late(cloud.doc(b + '/' + rec.id).set(rec), 8000); for (const key of allStrikeKeys(mine)) await bankPut(bank(), key); } catch (e) {}
}
async function dropSec(id) { const r = await store.get('kv', 'sections'), b = secBank(); await store.put('kv', { id: 'sections', list: (r && r.list || []).filter(x => x.id !== id) }); if (cloud && b) try { await late(cloud.doc(b + '/' + id).delete(), 8000); } catch (e) {} }
function useSec(rec) {
  if (full()) return; let o; try { o = JSON.parse(rec.j); } catch (e) { return; } const t = sane({ v: 3, sig: o.sig, pats: [{ ...o, id: 'in', g: 'in' }], own: o.own, dups: o.dups, names: o.names, tracks: o.tracks }), p = t.pats[0], blank = !S.pats.some(count), busy = new Set(S.pats.flatMap(q => Object.keys(q.hits))), to = {}; let lost = 0;
  for (const id in t.own) { const x = t.own[id], have = Object.keys(S.own).find(k => sameStrikes(S.own[k], x)); if (have) to[id] = have; else if (Object.keys(S.own).length < MAXO) { const nid = S.own[id] ? 'own-' + uid() : id; S.own = { ...S.own, [nid]: { ...x, at: Date.now() } }; S.tracks[nid] = t.tracks[id]; to[id] = nid; } else { to[id] = null; lost++; } }
  for (const id in t.dups) if (p.hits[id]) { const x = t.dups[id], have = S.dups[id] && S.dups[id].s === x.s; if (have) to[id] = id; else if (Object.keys(S.dups).length < MAXD) { const nid = S.dups[id] ? 'dup-' + uid() : id; S.dups = { ...S.dups, [nid]: { ...x, n: numbered(kindOf(BY[x.s])), at: Date.now() } }; S.tracks[nid] = { ...t.tracks[id], mute: 0, solo: 0 }; to[id] = nid; seat(S.rack, nid); seat(S.pads, nid); } else { to[id] = null; lost++; } }
  const hits = {}; for (const id in p.hits) { const k = id in to ? to[id] : id; if (k) hits[k] = p.hits[id]; if (k && !(id in to) && !busy.has(id)) S.tracks[id] = { ...t.tracks[id], mute: 0, solo: 0 }; }   // a voice this song isn't using yet comes with its saved sound; one it is using keeps the song's
  const odd = t.sig !== S.sig; if (odd && blank) setSig(t.sig); const q = { id: uid(), g: uid(), k: p.k, name: p.name || rec.name, bars: p.bars, hits }; tab('beat'); ready().apply(); if (blank && S.pats.length === 1) { S.pats = [q]; changed(0); toast(`“${q.name}” is in`); } else addEnd(q, `“${q.name}” is on the end, as ${lab(S.pats.length)}`);
  if (odd && !blank) toast(`“${q.name}” was made in ${t.sig} and this song is in ${S.sig}, so it won’t sit the same.`, 5000); if (lost) toast('This beat is full of voices, so some hits were left out.', 4200); askBook();
}
function drawNew() {
  const seenG = new Set, kinds = S.pats.map((p, i) => [p, i]).filter(([p]) => count(p) && !seenG.has(p.g) && seenG.add(p.g));
  $('newb').innerHTML = `<div class="r"><h2 class="x">New section</h2><button data-a="close">Cancel</button></div>${lenRow(ui.nl, 'nl')}<button class="go" data-a="add">Add it to the end</button>${kinds.length ? `<h3>Or copy one to the end</h3><div class="chips">${kinds.map(([p, i]) => `<button data-c="${p.id}">${lab(i)}${p.name ? ' ' + esc(p.name) : ''} · ${p.bars}</button>`).join('')}</div>` : ''}${ui.secs && ui.secs.length ? `<h3>Your saved sections</h3><ul class="lib">${ui.secs.map(x => { let o = {}; try { o = JSON.parse(x.j); } catch (e) {} return `<li><div><strong>${esc(x.name)}</strong><small>${esc(String(o.sig || ''))} · ${plural(num(o.bars, 1, 1, 12) | 0)} · ${when1(x.at)}</small></div><button data-su="${esc(x.id)}">Add</button><button data-sx="${esc(x.id)}">Delete</button></li>`; }).join('')}</ul>` : `<h3>Your saved sections</h3><p>None yet. Tap a section’s letter, name it, then tap “Save to my sections”. It’ll be here for any song.</p>`}`;
}
function openNew() { ui.nl = S.pats[S.pats.length - 1].bars; drawNew(); $('d-new').showModal(); $('d-new').scrollTop = 0; listSecs().then(() => { if ($('d-new').open) drawNew(); }); }
$('newb').onclick = async e => { const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (d.sx) { if (!d.sure) { d.sure = 1; b.textContent = 'Sure?'; return; } await dropSec(d.sx); await listSecs(); drawNew(); return; } if (d.su) { $('d-new').close(); useSec(ui.secs.find(x => x.id === d.su)); return; } if (d.l) { ui.nl = clamp(ui.nl + (d.l === '+' ? 1 : -1), 1, MAXL); drawNew(); return; } if (d.v) { ui.nl = +d.v; drawNew(); return; } $('d-new').close(); if (d.a === 'add') { tab('beat'); addEnd(newPat(ui.nl, newColour()), `Section ${lab(S.pats.length)}, ${plural(ui.nl)}, ready to fill`); } if (d.c) { tab('beat'); addEnd(copyOf(S.pats.find(p => p.id === d.c))); } };
function fillOut(all) { const from = all ? [...S.pats] : S.pats.slice(-1); let need = recBars() - nbars(), i = 0; while (need > 0 && S.pats.length < MAXP) { const q = copyOf(from[i++ % from.length]); setLen(q, Math.min(q.bars, need)); S.pats.push(q); need -= q.bars; } changed(); toast('Drums now run to the end of the recording'); }
function setSig(v) { const at = hasSong() ? 0 : ui.pos / barDur(); S.sig = v; if (S.song && S.song.map) { S.song.map = null; delete S.song.heard; S.song.off = Math.max(0, S.song.off); } if (!hasSong()) ui.pos = at * barDur(); }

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

// ---------- hold a hit, then slide it somewhere else along its row ----------
// Places are counted in thirds of a slot from the top of the song, so a triplet and a straight hit are measured the same way.
const bar3 = () => steps() * 3, keyAt = q => { const i = Math.floor(q / bar3()), r = q - i * bar3(), [si, pb] = lay().at[i]; return [S.pats[si], pb * BAR + Math.floor(r / 3), r % 3]; };
function placeName(q) { const u = unit(), b = Math.floor(q / bar3()), r = q - b * bar3(), f = r % u / u, t = [[0, ''], [.25, ' e'], [.5, ' &'], [.75, ' a'], [1 / 3, ' trip'], [2 / 3, ' let']].find(x => Math.abs(x[0] - f) < 1e-6); return `Bar ${b + 1}, ${Math.floor(r / u) + 1}${t ? t[1] : ' +'}`; }
function hitsNear(id, q, far) {                               // every hit in this row within reach: where it is and what it is
  const out = [], w = bar3(); for (let i = Math.max(0, Math.floor((q - far) / w)), e = Math.min(nbars() - 1, Math.floor((q + far) / w)); i <= e; i++) { const [si, pb] = lay().at[i], R = S.pats[si].hits[id]; if (R) for (let s = 0; s < steps(); s++) { const h = R[pb * BAR + s]; if (h) out.push([i * w + s * 3 + (h[2] | 0), h]); } } return out;
}
function moveHit(id, q0, q1) {                                // its strength, pitch and any quick taps inside it go along
  const [A, k0] = keyAt(q0), [B, k1, t1] = keyAt(q1), h = A.hits[id] && A.hits[id][k0]; if (!h || q0 === q1) return false;
  delete A.hits[id][k0]; if (!Object.keys(A.hits[id]).length) delete A.hits[id]; (B.hits[id] || (B.hits[id] = {}))[k1] = shiftCell(h, t1); ui.at = q1 / bar3(); commit(); if (!E.on) audition(id, h[0], h[1]); return true;
}
// find(x, y, target) says what's under the finger: { id, q, h, z the steps it moves in, px the width of one third }. draw(it) shows it on its way, and draw(null) puts the screen back.
let sliding = null;
function slides(sc, find, left, draw) {
  const begin = (x0, y0, target, on, off) => {
    const it = find(x0, y0, target); if (!it) return; const s0 = sc.scrollLeft, t0 = performance.now(), q0 = it.q; let x = x0, up = false, far = false, raf = 0;
    const put = () => { const d = (x - x0 + sc.scrollLeft - s0) / it.px, top = nbars() * bar3() - it.z, q = Math.abs(d) < it.z * .5 ? q0 : clamp(Math.round((q0 + d) / it.z) * it.z, 0, Math.floor(top / it.z) * it.z); if (q !== it.q) { it.q = q; far = true; } draw(it); };
    const creep = () => { raf = requestAnimationFrame(creep); const r = sc.getBoundingClientRect(), L = r.left + left() + 22, R = r.right - (mine.side && sc === $('gs') ? mine.in[1] : 0) - 22, d = x < L ? x - L : x > R ? x - R : 0; if (d && far) { const was = sc.scrollLeft; sc.scrollLeft += clamp(d / 4, -12, 12); if (sc.scrollLeft !== was) put(); } };   // held near the edge, the song slides along under it
    const timer = setTimeout(() => { if (pz) { done(); return; } up = true; sliding = it; it.from = q0; letGo(); try { navigator.vibrate && navigator.vibrate(12); } catch (e) {} if (E.on) { ui.hold = true; drawFollow(); } draw(it); raf = requestAnimationFrame(creep); }, 300);
    const done = () => { clearTimeout(timer); cancelAnimationFrame(raf); off(move, end); if (up) { sliding = null; draw(null); } };
    const move = (nx, ny, e) => { if (up) { if (e.cancelable) e.preventDefault(); x = nx; put(); } else if (Math.hypot(nx - x0, ny - y0) > 8 || e.touches && e.touches.length > 1) done(); };
    const end = (e, drop) => { const q = it.q, was = up; done(); if (!was) return; if (drop && q !== q0) { if (e.cancelable) e.preventDefault(); moveHit(it.id, q0, q); draw(0); } else if (performance.now() - t0 > 650) { if (e.cancelable) e.preventDefault(); if (!e.touches) swallow = true; } };   // a slow tap that went nowhere is still a tap
    on(move, end);
  };
  sc.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || sliding) return; const el = e.target, t = e.touches[0]; let m, u, c;   // listened for on the square itself: it may leave the grid while the song slides by, but the finger still reports to it
    begin(t.clientX, t.clientY, el, (move, end) => { m = v => move(v.touches[0].clientX, v.touches[0].clientY, v); u = v => end(v, true); c = v => end(v, false); el.addEventListener('touchmove', m, { passive: false }); el.addEventListener('touchend', u); el.addEventListener('touchcancel', c); }, () => { el.removeEventListener('touchmove', m); el.removeEventListener('touchend', u); el.removeEventListener('touchcancel', c); });
  }, { passive: true });
  sc.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button || sliding) return; let m, u; begin(e.clientX, e.clientY, e.target, (move, end) => { m = v => move(v.clientX, v.clientY, v); u = v => { if (it2()) swallow = true; end(v, true); }; document.addEventListener('pointermove', m); document.addEventListener('pointerup', u); }, () => { document.removeEventListener('pointermove', m); document.removeEventListener('pointerup', u); });
  });
  sc.addEventListener('contextmenu', e => { if (sliding || e.target.closest('.c')) e.preventDefault(); });
}
const it2 = () => sliding && sliding.q !== sliding.from;
// On the grid
function gridSpot(x, y, el) {
  const c = el.closest && el.closest('#bb .c'); if (!c) return null; const i = +c.closest('.bar').dataset.b, id = c.closest('.rw').dataset.id, z = Z3(), px = bw() / bar3(), q = (x - $('gs').getBoundingClientRect().left - GW + $('gs').scrollLeft) / px, c0 = i * bar3() + +c.dataset.c * z, reach = px * z >= 30 ? 0 : 18 / px;
  let best = null, far = 1e9; for (const [at, h] of hitsNear(id, q, z + reach)) { const on = (at - Math.floor(at / bar3()) * bar3()) % z === 0, mid = on ? at + z / 2 : at, d = Math.abs(mid - q) - (on ? 0 : z * .2);   // a line lies on top of the square it's in, so it's the one you're pointing at
     if (reach ? d <= z / 2 + reach : at >= c0 && at < c0 + z) if (d < far) { far = d; best = { id, q: at, h, z, px }; } } return best;
}
function gridSlide(it) {
  let g = $('lift'); for (const e of $('bb').querySelectorAll('.lft')) e.classList.remove('lft'); if (!it) { if (g) g.remove(); if (it === 0) { const y = $('gs').scrollTop; drawGrid(); $('gs').scrollTop = y; drawPats(); } return; }
  if (!g) { g = document.createElement('div'); g.id = 'lift'; g.innerHTML = '<u></u><i></i><b></b>'; $('grid').append(g); } const j = GL.findIndex(l => l && l.id === it.id), on = it.q % bar3() % it.z === 0, w = on ? it.z * it.px : 8, x = GW + it.q * it.px - (on ? 0 : 4), top = hd() + j * RH, sy = $('gs').scrollTop, lo = top - sy < 38;
  g.style.cssText = `left:${x}px;width:${w}px;--t:${top}px;--y:${lo ? top + RH + 18 : Math.max(sy + 2, top - 50)}px;--h:${RH}px;--c:${col(keyAt(it.q)[0].k)};height:${$('bb').clientHeight}px`; g.className = 'k' + it.h[0] + (on ? '' : ' ln'); g.lastChild.textContent = placeName(it.q); const r = x - $('gs').scrollLeft - GW, v = view(); g.lastChild.style.transform = `translateX(${clamp(0, 54 - r - w / 2, v - 54 - r - w / 2)}px) translateX(-50%)`;
  const q = it.from % bar3(), c = $('bb').querySelector(`.bar[data-b="${Math.floor(it.from / bar3())}"] [data-id="${it.id}"] [data-c="${Math.floor(q / it.z)}"]`); if (c) { const L = [...c.querySelectorAll('i')], n = q % it.z && L.find(e => Math.abs(parseFloat(e.style.left) - q % it.z / it.z * 100) < .5); (n || c).classList.add('lft'); }
}
slides($('gs'), gridSpot, () => GW, gridSlide);

// ---------- whole song view: every voice across every bar ----------
const M = { z: 'fit', bar: -1, x0: 92, t: 0, pick: 0, it: null };
function mapSize() { const v = $('mapv'), W = v.clientWidth - M.x0, n = Math.max(nbars(), recBars()); M.n = n; M.bw = M.z === 'fit' ? W / n : M.z === 'bar' ? Math.max(54, W / n) : Math.max(steps() * 8, W / n); M.L = LANES().filter(l => S.pats.some(p => p.hits[l.id])); M.top = hasSong() ? 86 : 46; M.rh = clamp((v.clientHeight - M.top - 4) / Math.max(1, M.L.length), 17, 38); $('mapsp').style.width = M.x0 + M.bw * n + 'px'; $('mapsp').style.height = M.top + M.L.length * M.rh + 'px'; }
function drawMap() {
  if (!$('d-map').open) return; mapSize(); const cv = $('mapc'), w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1); cv.width = w * dpr; cv.height = h * dpr; const g = cv.getContext('2d'), F = (s, b) => b + ' ' + s + 'px "Barlow Condensed","Avenir Next Condensed","Arial Narrow",sans-serif'; g.scale(dpr, dpr);
  const { bw, rh, top, L, x0, n } = M, sx = $('maps').scrollLeft, sy = $('maps').scrollTop, N = steps(), B = blocks(), any = anySolo(), X = i => x0 + i * bw - sx, a = Math.max(0, Math.floor(sx / bw)), z = Math.min(n, Math.ceil((sx + w - x0) / bw) + 1);
  g.fillStyle = '#1b110b'; g.fillRect(0, 0, w, h); L.forEach((l, j) => { g.fillStyle = j % 2 ? '#271910' : '#2e1d12'; g.fillRect(x0, top + j * rh - sy, w, rh); });
  if (M.bar >= 0) { g.fillStyle = '#b99aff40'; g.fillRect(X(M.bar), 0, Math.max(2, bw), h); }
  const bt = beats(); for (let i = a; i < z; i++) { if (bw > 9 || i % 4 === 0) { g.fillStyle = '#6b4a2c'; g.fillRect(X(i), top, 1, h); } if (bw > 130) for (const s of bt) if (s) { g.fillStyle = '#46301d99'; g.fillRect(X(i) + s / N * bw, top, 1, h); } }
  for (let i = a; i < z; i++) { const p = patAt(i); if (p < 0) continue; const pb = pageAt(i), H = S.pats[p].hits; L.forEach((l, j) => { const q = H[l.id]; if (!q) return; const t = S.tracks[l.id]; g.globalAlpha = t.mute || (any && !t.solo) ? .25 : 1; g.fillStyle = col(S.pats[p].k); for (let s = 0; s < N; s++) { const e = q[pb * BAR + s]; if (!e) continue; const held = M.it && M.it.id === l.id && M.it.from === (i * N + s) * 3 + (e[2] | 0); if (held) g.globalAlpha *= .3; const k = [0, .34, .62, .9, .62, .62, .62][e[0]], hh = Math.max(3, (rh - 3) * k), cw = clamp(bw / N * 2, 1.2, 7); g.fillRect(X(i) + (s + (e[2] | 0) / 3) / N * bw + .5, top + j * rh - sy + (rh - hh) / 2, cw, hh); if (held) g.globalAlpha /= .3; } }); } g.globalAlpha = 1;
  if (segOn()) { const p = X(ui.seg.a / N), e = X(Math.min(ui.seg.b, segEnd()) / N); g.fillStyle = '#0d0704a6'; g.fillRect(x0, top, Math.max(0, p - x0), h); g.fillRect(e, top, Math.max(0, w - e), h); g.fillStyle = '#8fd6a4'; g.fillRect(p, 0, 2, h); g.fillRect(e - 2, 0, 2, h); }
  if (M.it) { const j = L.findIndex(l => l.id === M.it.id), x = X(M.it.q / 3 / N), cw = Math.max(4, clamp(bw / N * 2, 1.2, 7)); g.fillStyle = '#b99aff'; g.fillRect(x + cw / 2 - .5, top, 1.5, h); g.fillStyle = '#ffdc8c'; g.fillRect(x, top + j * rh - sy + 1, cw, rh - 2); }
  g.fillStyle = '#1b110b'; g.fillRect(0, 0, w, top); g.textBaseline = 'middle';
  for (const b of B) { const x = Math.max(x0, X(b.a)), e = Math.min(w, X(b.a + b.len)); if (e <= x0 || x >= w) continue; g.fillStyle = col(S.pats[b.p].k); g.fillRect(x, 18, Math.max(1, e - x - 1), 24); const full = lab(b.p) + (S.pats[b.p].name ? ' ' + S.pats[b.p].name : ''), sh = lab(b.p); g.fillStyle = '#22130a'; g.font = F(16, 700); const tx = g.measureText(full).width + 8 < e - x ? full : g.measureText(sh).width + 3 < e - x ? sh : ''; g.fillText(tx, x + 4, 31); }
  g.font = F(13, 500); g.fillStyle = '#d3b98f'; const gap = [1, 2, 4, 8, 16, 32, 64, 128].find(k => k * bw > 30) || 256; for (let i = Math.floor(a / gap) * gap; i < z; i += gap) if (X(i) >= x0 - 2) g.fillText(i + 1, X(i) + 2, 9);
  if (hasSong()) { g.fillStyle = '#b99aff'; const pk = audio.pk; for (let x = x0; x < w; x += 2) { const at = (x - x0 + sx) / bw, at2 = (x + 2 - x0 + sx) / bw; if (at >= n) break; const f = i => { const k = Math.floor(i), o = barF(k); return o + (barF(k + 1) - o) * (i - k); }, i0 = Math.max(0, Math.floor(f(at) * 100)), i1 = Math.max(i0 + 1, Math.floor(f(at2) * 100)), st = Math.max(1, (i1 - i0) >> 4); let m = 0; for (let i = i0; i < i1 && i < pk.length; i += st) if (pk[i] > m) m = pk[i]; g.fillRect(x, 64 - m * 18, 1.4, Math.max(1, m * 36)); } }
  g.fillStyle = '#1b110b'; g.fillRect(0, top, x0, h); L.forEach((l, j) => { const t = S.tracks[l.id]; g.fillStyle = t.mute || (any && !t.solo) ? '#a98a64' : '#f0e2c4'; g.font = F(Math.min(16, rh - 2), 600); g.fillText(l.name, 8, top + j * rh - sy + rh / 2 + 1, x0 - 14); }); g.fillStyle = '#1b110b'; g.fillRect(0, 0, x0, top); g.fillStyle = '#d3b98f'; g.font = F(14, 500); g.fillText('Bar', 8, 9); g.fillText('Section', 8, 31); if (hasSong()) g.fillText('Recording', 8, 64); if (segOn()) { const p = Math.max(x0, X(ui.seg.a / N)), e = Math.min(w, X(Math.min(ui.seg.b, segEnd()) / N)); if (e > p) { g.fillStyle = '#8fd6a4'; g.fillRect(p, 14, e - p, 4); } }
  if (M.it) { const s = placeName(M.it.q); g.font = F(17, 700); const tw = g.measureText(s).width + 18, j = L.findIndex(l => l.id === M.it.id), x = clamp(X(M.it.q / 3 / N) - tw / 2, x0 + 2, w - tw - 2), y = Math.max(2, top + j * rh - sy - 56); g.fillStyle = '#ffdc8c'; g.beginPath(); g.roundRect ? g.roundRect(x, y, tw, 30, 7) : g.rect(x, y, tw, 30); g.fill(); g.fillStyle = '#22130a'; g.fillText(s, x + 9, y + 16); }
  if (!L.length) { g.fillStyle = '#d3b98f'; g.font = F(17, 500); g.fillText('No drums in the song yet.', x0 + 8, top + 24); }
  cv.setAttribute('aria-label', 'Song map: ' + B.map(b => 'section ' + lab(b.p) + ' ' + plural(b.len)).join(', ')); mapHead(); mapInfo();
}
function mapInfo() {
  const i = M.bar, n = M.n || nbars(), t = nbars() * barDur() / speed(), L = segOn(); if (M.it) return;
  $('mapi').textContent = M.pick === 1 ? 'Tap the first bar of the loop.' : M.pick === 2 ? `From bar ${M.first + 1}. Now tap the last bar.` : i < 0 || i >= n ? plural(nbars()) + ', ' + clock(hasSong() ? audio.buf.duration / speed() : t).replace(/\.\d$/, '') + '. Tap a bar, or hold a hit and slide it.' : `Bar ${i + 1}` + (patAt(i) < 0 ? ', no drums yet' : `, ${lab(patAt(i))} bar ${pageAt(i) + 1} of ${S.pats[patAt(i)].bars}`);
  $('mape').disabled = i < 0 || patAt(i) < 0; $('mapp').textContent = E.on ? 'Pause' : i < 0 ? 'Play' : 'Play here'; press($('mapz'), M.z); $('mapl').textContent = M.pick ? 'Cancel' : L ? segName() : 'Loop bars'; $('mapl').setAttribute('aria-pressed', L || !!M.pick); $('mapl').setAttribute('aria-label', L ? `Looping ${segName(1)}. Tap to stop looping` : 'Loop bars');
}
// Loop bars: tap the first and the last, and Play goes round between them.
$('mapl').onclick = () => { if (M.pick) M.pick = 0; else if (segOn()) segOff(); else if (nbars() < 2) { loopBarsOn(0, 0); return; } else { M.pick = 1; M.bar = -1; } drawMap(); };
function loopBarsOn(a, b) { const N = steps(); ui.seg = { on: true, id: S.id, sig: S.sig, a: a * N, b: (b + 1) * N }; if (S.loop) { S.loop = null; commit(); } E.pass = 1; M.pick = 0; M.bar = -1; drawSeg(); drawHead(); drawMap(); if (E.on) { const p = segSpan(); if (ui.pos < p.from || ui.pos >= p.to) jump(p.from); } toast(a === b ? `Bar ${a + 1} goes round and round now.` : `Bars ${a + 1} to ${b + 1} go round and round now.`, 2600); }
function mapHead() { const el = $('maph'); if (!E.on || E.tap) { el.hidden = true; return; } const b = barAt(ui.pos), o = barF(b), at = Math.max(0, b + (ui.pos - o) / (barF(b + 1) - o)), x = M.x0 + at * M.bw - $('maps').scrollLeft, w = $('mapv').clientWidth; if ((x > w - 20 || x < M.x0) && performance.now() - M.t > 2500) { M.own = 1; $('maps').scrollLeft = at * M.bw - 30; } el.hidden = x < M.x0 || x > w; el.style.transform = `translateX(${x}px)`; }
function openMap() { M.bar = -1; M.pick = 0; $('d-map').showModal(); drawMap(); if (M.z !== 'fit') mapHead(); }
let mraf = 0; $('maps').addEventListener('scroll', () => { if (M.own) M.own = 0; else M.t = performance.now(); cancelAnimationFrame(mraf); mraf = requestAnimationFrame(drawMap); });
$('maps').addEventListener('click', e => { const r = $('mapv').getBoundingClientRect(), x = e.clientX - r.left; if (x < M.x0) return; const i = Math.floor((x - M.x0 + $('maps').scrollLeft) / M.bw); if (M.pick) { if (i >= nbars() || i < 0) return; if (M.pick === 1) { M.first = M.bar = i; M.pick = 2; drawMap(); } else loopBarsOn(Math.min(i, M.first), Math.max(i, M.first)); return; } M.bar = i >= M.n || i === M.bar ? -1 : i; drawMap(); });
$('mapz').onclick = e => { const z = e.target.dataset.v; if (!z) return; const at = M.bar >= 0 ? M.bar : $('maps').scrollLeft / M.bw; M.z = z; mapSize(); $('maps').scrollLeft = Math.max(0, at * M.bw - (M.bar >= 0 ? 60 : 0)); drawMap(); };
$('mapp').onclick = () => { if (E.on) { stop(); mapInfo(); return; } if (M.bar >= 0) { S.loop = null; drawHead(); } play({ at: M.bar >= 0 ? Math.max(0, barF(M.bar)) : segOn() ? segSpan().from : 0 }).then(mapInfo); };
function mapSpot(x, y) {                                      // the steps are as fine as the grid's, or coarser if they'd be too small to aim at
  const r = $('mapv').getBoundingClientRect(); if (M.pick || x - r.left < M.x0) return null; const l = M.L[Math.floor((y - r.top - M.top + $('maps').scrollTop) / M.rh)], px = M.bw / bar3(), z = [Z3(), ui.tri ? 8 : 12, 24, 48].filter(v => v >= Z3() && bar3() % v === 0).find(v => v * px >= 3); if (!l || y - r.top < M.top || !z) return null;
  const q = (x - r.left - M.x0 + $('maps').scrollLeft) / px, wide1 = clamp(M.bw / steps() * 2, 1.2, 7) / px / 2; let best = null, far = 20 / px; for (const [at, h] of hitsNear(l.id, q, far + 6)) { const d = Math.abs(at + wide1 - q); if (d < far) { far = d; best = { id: l.id, q: at, h, z, px }; } } return best;
}
slides($('maps'), mapSpot, () => M.x0, it => { M.it = it || null; if (it === 0) { drawPats(); drawGrid(); } drawMap(); });
$('mape').onclick = () => { const b = M.bar; if (patAt(b) < 0) return; $('d-map').close(); ui.hold = true; tab('beat'); goBar(b); drawFollow(); };
$('mapx').onclick = () => $('d-map').close();

// ---------- file sheet ----------
async function drawFile() {
  const r = `<div class="r"><h2 class="x">Beats</h2><button data-a="close">Done</button></div><label class="sl"><span>Name</span><output></output><input type="text" id="bname" maxlength="80" value="${esc(S.name)}" style="grid-column:1/-1"></label><div class="r"><button class="x go" data-a="save">Save</button><button class="x" data-a="copy">Save a copy</button><button class="x" data-a="new">New</button></div>
  ${homeCard()}
  <div class="card"><h3>Save as one file</h3><p>${hasSong() ? 'The beat, the mix and ' + esc(audio.name) + ' together in one .zip.' : 'The beat and the mix in one .zip.'} Keep it as a backup, or send it to a friend to open in theirs.${hasSong() ? ' They’ll get the recording too.' : ''}</p><div class="r"><button class="x go" data-a="one">Save as one file</button><button class="x" data-a="open">Open a file</button></div></div>
  <div class="card"><h3>Back up everything</h3><p>Every saved beat, section and sound you’ve made, with their recordings, in one .zip. Deleting the app deletes its beats, so keep a copy somewhere else. To put it back, use Open a file.</p><button data-a="all">Back up everything</button></div>
  <div class="card"><h3>Finished track</h3><p>${hasSong() ? 'Mix ' + esc(audio.name) + ' and its drums into a WAV or MP3.' : 'Turn the beat into a WAV or MP3.'}</p><button class="go" data-a="fin">Make the finished track</button></div><div class="card"><h3>Share the drum machine</h3><p>Send the link to anyone. They get their own copy to play with, and they can’t see your beats.</p><button data-a="app">Send the link</button></div><h3>Saved on this device</h3><ul class="lib" id="lib"><li><div>Loading…</div></li></ul>`;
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
  if (a === 'open') $('fi').click();
  if (a === 'all') {
    b.disabled = true; b.textContent = 'Packing…';
    try { const x = await backup(), d = new Date(), z2 = v => String(v).padStart(2, '0'); if (await give(x.blob, `Folk N Bass backup ${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}.zip`)) toast(`Backed up ${x.n} beat${x.n === 1 ? '' : 's'}.` + (x.lost ? ' ' + x.lost + ' recording' + (x.lost === 1 ? ' isn’t' : 's aren’t') + ' on this device, so it was left out.' : ''), 4200); }
    catch (e) { toast(e.message || 'The backup couldn’t be made. The phone may be short on memory.', 4500); } b.disabled = false; b.textContent = 'Back up everything';
  }
  if (a === 'one') {
    try { if (await give(oneFile(), fname(S.name) + '.zip')) toast('Saved as one file'); }
    catch (e) { toast(e.message || 'This file couldn’t be saved.', 4500); }
  }
  if (a === 'new') { if (dirty && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } const s = fresh(); s.sig = S.sig; s.bpm = S.bpm; audio = null; await adopt(s); dirty = false; drawHead(); $('d-file').close(); tab('beat'); }
  if (a === 'fin') { $('d-file').close(); openFin(); } if (a === 'app') sendApp(); if (a === 'get') getApp();
  if (b.dataset.o) { if (dirty && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } await openRec(ui.lib.get(b.dataset.o).j); $('d-file').close(); toast('Opened “' + S.name + '”'); }
  if (b.dataset.d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Sure?'; return; } await store.del('beats', b.dataset.d); if (cloud && C.lib) try { await late(cloud.doc(C.lib + '/' + b.dataset.d).delete(), 8000); } catch (err) {} const m = /"song":\{[^}]*"key":"([\w-]+)"/.exec((ui.lib.get(b.dataset.d) || {}).j || ''); ui.lib.delete(b.dataset.d); if (m) dropRec(m[1]); drawFile(); }
  if (a === 'share') { b.disabled = true; b.textContent = 'Sharing…'; await startShare(); drawFile(); } if (a === 'mine') { await save(true); drawFile(); toast('This copy is yours alone'); }
  if (b.dataset.so) { if (dirty && !C.id && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Discard changes?'; return; } $('d-file').close(); joinSong(b.dataset.so); }
  if (b.dataset.sd) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'For everyone?'; return; } const id = b.dataset.sd; b.disabled = true; try { const q = await late(cloud.collection('songs/' + id + '/secs').get(), 8000), cl = await late(cloud.collection('songs/' + id + '/clips').get(), 15000); await late(cloud.doc('songs/' + id).delete(), 8000); for (const d of q.docs) await cloud.doc('songs/' + id + '/secs/' + d.id).delete(); for (const d of cl.docs) await cloud.doc('songs/' + id + '/clips/' + d.id).delete(); } catch (err) { toast('That didn’t go through. Try again.'); } drawFile(); }
});
$('song-audio-file').addEventListener('change', e => {
  const file = e.target.files[0];
  e.target.value = '';
  takeFile(file, false);
});
const songPane = $('p-song');
songPane.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = e.target.closest('#song-audio-tools') ? 'copy' : 'none';
});
songPane.addEventListener('drop', e => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  if (!e.target.closest('#song-audio-tools')) return;
  if (e.dataTransfer.files.length !== 1) { toast('Choose one backing track at a time.'); return; }
  takeFile(e.dataTransfer.files[0], false);
});
$('fi').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if ($('d-file').open && f && !/\.zip$/i.test(f.name)) $('d-file').close(); takeFile(f); });

const pinEdit = {key: '', bar: 0, time: 0, center: 0, span: 2, pointer: null};
function pinBarCount() {
  const pins = S.song.pins || [];
  return Math.min(4000, Math.max(nbars(), recBars(), pins.length ? pins[pins.length - 1].bar + 1 : 1));
}
function pinWindow() {
  const duration = audio.buf.duration;
  const span = Math.min(duration, pinEdit.span || duration);
  const start = clamp(pinEdit.center - span / 2, 0, duration - span);
  return {start, span};
}
function selectPinBar(bar) {
  if (!hasSong()) return;
  const count = pinBarCount();
  Object.assign(pinEdit, {pins: S.song.pins, map: S.song.map, first: barF(0), duration: barDur()});
  pinEdit.bar = clamp(Math.round(bar), 0, count - 1);
  pinEdit.center = pinEdit.time = clamp(barF(pinEdit.bar), 0, audio.buf.duration);
  $('pinbar').value = pinEdit.bar + 1;
  $('pinbar').max = count;
  $('pinprev').disabled = pinEdit.bar === 0;
  $('pinnext').disabled = pinEdit.bar + 1 >= count;
  refreshPin();
}
function openPins(bar) {
  stop();
  pinEdit.key = S.song.key;
  pinEdit.pointer = null;
  pinEdit.span = 2;
  $('d-pins').showModal();
  selectPinBar(bar === undefined ? Math.max(0, barAt(ui.pos)) : bar);
}
function pinError() {
  const {bar, time} = pinEdit;
  for (const p of S.song.pins || []) {
    if ((p.bar < bar && p.time >= time) || (p.bar > bar && p.time <= time)) {
      return 'Keep this bar in time order with pinned bar ' + (p.bar + 1) + '.';
    }
  }
  return '';
}
function refreshPin() {
  const {bar, time} = pinEdit, pins = S.song.pins || [];
  const saved = pins.find(p => p.bar === bar), error = pinError();
  $('pinapply').disabled = !!error || !!(saved && Math.abs(saved.time - time) < .00001);
  $('pinremove').disabled = !saved;
  $('pinearly').disabled = time <= 0;
  $('pinlate').disabled = time >= audio.buf.duration;
  $('pintime').textContent = time.toFixed(3) + ' s';
  $('pinstatus').textContent = error || (saved ? 'Bar ' + (bar + 1) + ' is pinned at ' + saved.time.toFixed(3) + ' s.' : 'Bar ' + (bar + 1) + ' follows the grid.');
  for (const b of $('pinzoom').children) b.setAttribute('aria-pressed', +b.dataset.span === pinEdit.span);
  drawPinWave();
}
function drawPinWave() {
  if (!$('d-pins').open || !hasSong()) return;
  const cv = $('pinwave'), w = Math.round(cv.clientWidth), h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d');
  cv.width = w * dpr; cv.height = h * dpr; g.scale(dpr, dpr);
  const {start, span} = pinWindow(), mid = h * .48;
  const heights = pinPeaks(start, span, w);
  g.fillStyle = '#b99aff';
  for (let x = 0; x < w; x++) { const v = Math.max(.5, heights[x] * mid * .71); g.fillRect(x, mid - v, 1, v * 2); }
  const from = Math.max(0, barAt(start)), to = Math.min(pinBarCount() - 1, barAt(start + span));
  const stride = Math.max(1, Math.ceil((to - from + 1) / Math.max(1, Math.floor(w / 48))));
  g.font = '12px sans-serif';
  for (let i = from; i <= to; i += stride) {
    const x = (barF(i) - start) / span * (w - 1);
    if (x < 0) continue;
    g.fillStyle = '#8a745d'; g.fillRect(x, 16, 1, h - 16);
    g.fillStyle = '#e6d8bf'; g.fillText('' + (i + 1), x + 3, 13);
  }
  const x = clamp((pinEdit.time - start) / span * (w - 1), 0, w - 2);
  g.fillStyle = '#ffbf53'; g.fillRect(x, 0, 2, h - 18);
  g.beginPath(); g.moveTo(x - 5, 0); g.lineTo(x + 6, 0); g.lineTo(x + 1, 8); g.fill();
  g.fillStyle = '#e6d8bf'; g.fillText(start.toFixed(2) + ' s', 4, h - 4);
  g.textAlign = 'right'; g.fillText((start + span).toFixed(2) + ' s', w - 4, h - 4);
}
function pinPeaks(start, span, width) {
  const cached = pinEdit.wave;
  if (cached && cached.audio === audio && cached.start === start && cached.span === span && cached.width === width) return cached.heights;
  const close = span <= 2, channels = close ? waveformChannels(audio.buf) : [audio.pk], rate = close ? audio.buf.sampleRate : 100;
  const heights = new Float32Array(width);
  let maximum = .001;
  for (let x = 0; x < width; x++) {
    const pos = start + span * x / width, first = Math.floor(pos * rate);
    const end = Math.min(channels[0].length, Math.max(first + 1, Math.ceil((pos + span / width) * rate)));
    heights[x] = waveformPeaks(channels, Math.max(0, first), end);
    maximum = Math.max(maximum, heights[x]);
  }
  for (let x = 0; x < width; x++) heights[x] /= maximum;
  pinEdit.wave = {audio, start, span, width, heights};
  return heights;
}
function setPinTime(time) {
  pinEdit.time = clamp(Math.round(time * 10000) / 10000, 0, audio.buf.duration);
  const {start, span} = pinWindow();
  if (pinEdit.time < start || pinEdit.time > start + span) pinEdit.center = pinEdit.time;
  refreshPin();
}
function pointPin(e) {
  const r = $('pinwave').getBoundingClientRect(), {start, span} = pinWindow();
  setPinTime(start + span * clamp((e.clientX - r.left) / r.width, 0, 1));
}
$('pinwave').addEventListener('pointerdown', e => {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault(); pinEdit.pointer = e.pointerId; $('pinwave').setPointerCapture(e.pointerId); pointPin(e);
});
$('pinwave').addEventListener('pointermove', e => { if (e.pointerId === pinEdit.pointer) pointPin(e); });
$('pinwave').addEventListener('lostpointercapture', () => { pinEdit.pointer = null; });
$('pinbar').onchange = () => selectPinBar(Number($('pinbar').value) - 1 || 0);
$('pinprev').onclick = () => selectPinBar(pinEdit.bar - 1);
$('pinnext').onclick = () => selectPinBar(pinEdit.bar + 1);
$('pinzoom').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  pinEdit.span = +b.dataset.span; pinEdit.center = pinEdit.time; refreshPin();
};
$('pinearly').onclick = () => setPinTime(pinEdit.time - .005);
$('pinlate').onclick = () => setPinTime(pinEdit.time + .005);
function savePin(remove) {
  if (!hasSong() || (!remove && pinError())) return;
  const pins = (S.song.pins || []).filter(p => p.bar !== pinEdit.bar);
  if (!remove) pins.push({bar: pinEdit.bar, time: pinEdit.time});
  if (pins.length) S.song.pins = pins.sort((a, b) => a.bar - b.bar);
  else delete S.song.pins;
  commit(); drawAll();
}
$('pinapply').onclick = () => savePin(false);
$('pinremove').onclick = () => savePin(true);
let pinPreview = null, pinPreviewToken = 0;
function stopPinPreview() {
  pinPreviewToken++;
  if (pinPreview) {
    try { pinPreview.source.stop(); } catch {}
    pinPreview.gain.disconnect(); pinPreview = null;
  }
}
$('pinhear').onclick = async () => {
  stopPinPreview(); const token = pinPreviewToken, target = pinEdit.time;
  if (!await unlock() || token !== pinPreviewToken || !hasSong()) return;
  const start = Math.max(0, target - .45), now = ctx.currentTime + .04;
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = audio.buf; gain.gain.value = .7;
  source.connect(gain); gain.connect(ready().sd);
  source.start(now, start, Math.min(audio.buf.duration - start, target - start + .85));
  tick1({c: ctx, clk: gain}, now + target - start, true);
  pinPreview = {source, gain};
};
$('d-pins').addEventListener('close', () => { stopPinPreview(); pinEdit.wave = null; pinEdit.pins = pinEdit.map = null; });
$('pinclose').onclick = () => $('d-pins').close();
new ResizeObserver(drawPinWave).observe($('pinwave'));

// ---------- tapping along ----------
const TP = { t: [] };
function openTap() { stop(); TP.t = []; $('tapbig').textContent = 'Start'; $('tapn').textContent = 'The song starts when you tap Start. The grid will follow your taps, even where the recording speeds up or drags.'; $('tapok').disabled = true; $('d-tap').showModal(); }
$('tapbig').addEventListener('pointerdown', async e => {
  e.preventDefault(); if (!E.on) { TP.t = []; $('tapbig').textContent = 'Tap on 1'; await play({ tap: true }); return; } if (!E.tap) return;
  const f = fileAt(heard() - Math.max(0, (performance.now() - e.timeStamp) / 1000)); if (f < 0) return; TP.t.push(f); const n = TP.t.length, d = TP.t.slice(1).map((v, i) => v - TP.t[i]); $('tapbig').textContent = n; $('tapok').disabled = n < 4; if (n > 2) $('tapn').textContent = `${n} bars, about ${bpmText(Math.round(steps() / beat() * 600 / median(d)) / 10)} BPM. Missed one? Keep going, gaps get filled in. Stop any time, and the rest carries on at your average.`;
});
$('tapx').onclick = () => { stop(); $('d-tap').close(); };
$('tapok').onclick = () => { stop(); $('d-tap').close(); S.song.map = fitTaps(TP.t); delete S.song.heard; S.song.off = 0; S.bpm = Math.round(steps() / beat() * 6000 / mapDur()) / 100; ui.pos = 0; commit(); drawAll(); toast('The grid now follows your taps'); };
$('d-tap').addEventListener('close', () => { if (E.tap) stop(); });
function fitTaps(t) {                                         // drop doubles, fill gaps, then iron out finger jitter over 5 bars
  const md = median(t.slice(1).map((v, i) => v - t[i])), a = [t[0]]; for (let i = 1; i < t.length; i++) { const g = t[i] - a[a.length - 1]; if (g < md * .5) continue; const k = Math.max(1, Math.round(g / md)), b = a[a.length - 1]; for (let j = 1; j <= k; j++) a.push(b + g * j / k); }
  return a.map((_, i) => { let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let j = Math.max(0, i - 2); j <= Math.min(a.length - 1, i + 2); j++) { const w = 3 - Math.abs(i - j), x = j - i; sw += w; sx += w * x; sy += w * a[j]; sxx += w * x * x; sxy += w * x * a[j]; } const dn = sw * sxx - sx * sx; return Math.round((dn ? (sy * sxx - sx * sxy) / dn : a[i]) * 10000) / 10000; });
}

// ---------- a take: guitar or voice over the beat, straight onto the Song track ----------
// The drums play from bar 1, over and over, until you stop. Every piece of sound carries the moment it was heard, so the take can be put exactly where it was played.
const K = { on: false, wait: false, max: 600 };
async function takeStart() {
  if (K.on || K.wait || R.on || R.wait) return; if (FT.on) freeOff(true); stop(); if (heardClip) try { heardClip.stop(); } catch (e) {} const me = K.me = {}; K.wait = true; drawTake(); if (!$('d-take').open) $('d-take').showModal();
  const st = await openMic(() => K.me === me, () => { K.wait = false; K.me = null; $('d-take').close(); }); if (!st) return; const set = st.getTracks()[0].getSettings ? st.getTracks()[0].getSettings() : {};
  Object.assign(K, { on: true, wait: false, st, got: [], n: 0, pk: [], T: 0, inl: num(set.latency, .01, 0, .5), was: { song: S.song, audio, speed: S.speed }, src: ctx.createMediaStreamSource(st), node: new AudioWorkletNode(ctx, 'tape', { numberOfInputs: 1, numberOfOutputs: 1 }), end: ctx.createGain() });
  K.end.gain.value = 0; K.src.connect(K.node); K.node.connect(K.end); K.end.connect(ctx.destination); S.song = null; audio = null;   // the old recording steps aside, so the drums run at a steady tempo
  K.node.port.onmessage = e => { if (!K.on || K.me !== me) return; const [f, x] = e.data, q = new Int16Array(x.length); let p = 0; for (let i = 0; i < x.length; i++) { const v = x[i]; q[i] = clamp(v, -1, 1) * 32767; if (v > p) p = v; else if (-v > p) p = -v; } K.got.push([f, q]); K.n += x.length; K.pk.push(p); if (K.pk.length > 600) K.pk.splice(0, 300); if (K.n / ctx.sampleRate >= K.max) takeStop(); };
  st.getTracks()[0].onended = () => { if (K.me === me) takeStop(); }; K.late = setTimeout(() => { if (K.on && K.me === me && !K.n) { takeStop(true); toast('The microphone is on but nothing came through. Close the app, open it again and try once more.', 5200); } }, 4500);
  try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => { if (K.me === me) K.lock = w; else w.release(); }, () => {}); } catch (e) {}   // a phone lying on the table would go to sleep and stop listening
  drawTake(); await play({ at: 0, count: ui.cin, take: true }); if (K.me !== me) return; if (!E.on) { takeStop(true); return; } K.T = E.T; K.clicks = E.cin ? E.cin.list.slice() : [];
}
function drawTake() {
  $('takeb').innerHTML = `<div class="r"><h2 class="x">Guitar or voice</h2><button data-a="no">Cancel</button></div><div class="take"><div><span class="num" id="tkt">${K.wait ? '' : 'Get ready'}</span><p id="tkp">${K.wait ? 'Waiting for the microphone. If your phone asks, tap Allow.' : 'It starts on the next 1.'}</p><canvas id="tw" role="img" aria-label="How loud it sounds to the microphone"></canvas></div><div id="tkc" class="count" aria-hidden="true" hidden></div></div><button class="go tall" data-a="stop" style="text-align:center" ${K.wait ? 'disabled' : ''}>Stop and keep it</button>`;
}
function takeRun(t) {
  if (!K.on || !K.T) return; const n = t - K.T, el = $('tkt'); if (!el) return; if (n >= 0) { const s = clock(n), b = 'Bar ' + (Math.floor(n / barDur() + 1e-6) + 1); if (el.textContent !== s) el.textContent = s; if ($('tkp').textContent !== b) $('tkp').textContent = b; }
  const cv = $('tw'), w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1); if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); } const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = n >= 0 ? '#e0634a' : '#8a6a44'; K.pk.slice(-Math.floor(w / 4)).forEach((v, i) => { const m = Math.max(1, Math.min(1, Math.sqrt(v)) * (h / 2 - 4)); g.fillRect(i * 4, h / 2 - m, 3, m * 2); });
}
function tape(a, b) { const o = new Int16Array(Math.max(0, b - a)); for (const [f, q] of K.got) { const s = Math.max(a, f), e = Math.min(b, f + q.length); if (e > s) o.set(q.subarray(s - f, e - f), s - a); } return o; }   // the sound between two moments, silent where there is none
// On a speaker the microphone hears the count-in clicks. How late they come back is how late everything else is too.
function echo(list, sr) {
  const far = Math.min(.4, 54 / S.bpm), L = []; for (const [t, k] of list) {
    const r = k === 1 ? 1.5 : 1, w = .16 * r, m = Math.round(900 / r), a = Math.round(t * sr), x = tape(a, a + Math.ceil(far * sr) + m), c = new Float32Array(m), s = new Float32Array(m); let ee = 0; for (let i = 0; i < m; i++) { const v = Math.exp(-i * r / 260); c[i] = Math.cos(i * w) * v; s[i] = Math.sin(i * w) * v; ee += v * v / 2; }
    const at = j => { let p = 0, q = 0, e = 1; for (let i = 0; i < m; i++) { const v = x[j + i]; p += v * c[i]; q += v * s[i]; e += v * v; } return Math.hypot(p, q) / Math.sqrt(e * ee); }; let top = 0, best = 0; for (let j = 0; j < x.length - m; j += 8) { const v = at(j); if (v > top) { top = v; best = j; } } L.push([best / sr, top]);
  }
  if (L.length < 2) return null; const md = median(L.map(x => x[0])), near = L.filter(x => Math.abs(x[0] - md) < .004 && x[1] > .4); return near.length >= Math.max(2, L.length * .6) ? near.reduce((t, x) => t + x[0], 0) / near.length : null;
}
async function takeStop(drop) {
  const was = K.on, ran = K.T; K.me = null; K.on = K.wait = false; clearTimeout(K.late); if (K.lock) { K.lock.release().catch(() => {}); K.lock = null; } if (!was) { route('playback'); if ($('d-take').open) $('d-take').close(); return; }
  K.node.port.onmessage = null; for (const n of [K.src, K.node, K.end]) try { n.disconnect(); } catch (e) {} K.st.getTracks().forEach(t => { t.onended = null; t.stop(); }); const out = ctx.outputLatency || ctx.baseLatency || 0; stop(); route('playback'); S.song = K.was.song; audio = K.was.audio; ui.pos = 0; ready().apply();
  const sr = ctx.sampleRate, end = K.got.length ? K.got[K.got.length - 1][0] + K.got[K.got.length - 1][1].length - Math.round(sr * .15) : 0, done = m => { K.got = []; $('d-take').close(); drawAll(); if (m) toast(m, 3600); }; if (drop || !ran) { done(); return; }
  let late = echo(K.clicks, sr); const heardIt = late !== null; try { if (heardIt) localStorage.setItem('drums-late', late.toFixed(4)); else late = Math.max(LAG + out + K.inl, num(localStorage.getItem('drums-late'), 0, 0, .4)); } catch (e) { if (late === null) late = LAG + out + K.inl; }
  const pre = Math.min(.5, 30 / S.bpm), a = Math.round((ran + late - pre) * sr), n = end - a; if (n < sr * (pre + .5)) { done('That was too short to keep. Wait for the count, then play.'); return; }
  const x = tape(a, end); let p = 1; for (const v of x) { const y = Math.abs(v); if (y > p) p = y; } if (p < 60) { done('The microphone only heard silence.'); return; } const up = Math.min(8, 29200 / p), fi = Math.round(sr * .005), fo = Math.round(sr * .03); for (let i = 0; i < n; i++) x[i] = x[i] * up * Math.min(1, i / fi, (n - i) / fo);
  const bytes = CLIP.wav(x, sr).buffer, now = new Date(), rec = { id: hash(bytes), name: 'Recording ' + now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':', '.') + '.wav', type: 'audio/wav', bytes }; let d; try { d = await decode(rec); } catch (e) { done('The phone ran short on memory, so that take was lost. Close other apps and try again.'); return; }
  audio = d; S.song = { name: rec.name, key: rec.id, dur: d.buf.duration, off: Math.round(pre * 10000) / 10000, vol: .85, mute: 0, map: null }; S.speed = 1; S.loop = null; if (K.was.song || S.home && !S.home.by) S.home = null; ui.hint = null; ready().apply(); const kept = await store.put('audio', rec); commit(); clearTimeout(saveT); store.put('kv', { id: 'draft', j: last, dirty });   // don't wait to save a take
  K.got = []; $('d-take').close(); drawAll(); tab('song');
  toast(!kept ? 'Recorded, but there’s no room to keep it here. Use “Save as one file” before you close the app.' : heardIt ? 'Recorded and lined up with the beat. Press Play to hear it.' : 'Recorded. Press Play. If it sits early or late, nudge Bar 1 below.', 5200);
}
$('takeb').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.a === 'stop') { b.disabled = true; b.textContent = 'Lining it up…'; setTimeout(takeStop, 30); } if (b.dataset.a === 'no') { if (K.on && K.T && ctx.currentTime - K.T > 8 && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Throw it away?'; return; } takeStop(true); } });
$('d-take').addEventListener('cancel', e => e.preventDefault()); $('d-take').addEventListener('click', e => { if (e.target === e.currentTarget) e.stopImmediatePropagation(); });   // a stray tap beside the sheet must not end a take
document.addEventListener('visibilitychange', () => { if (document.hidden && K.on) takeStop(); });

// ---------- controls ----------
function setBpm(v) {
  v = clamp(Math.round(v * 100) / 100, 20, 400); if (!Number.isFinite(v) || v === S.bpm) { drawHead(); return; } if (hasSong() && S.song.map) { toast(`The grid is following ${S.song.heard ? 'the recording, bar by bar' : 'your taps'}. Switch to a steady tempo in Song first.`); drawHead(); return; }
  const free = !hasSong(), at = free ? (E.on ? fileAt(Math.max(E.T, heard())) : ui.pos) / barDur() : 0; S.bpm = v; if (G) G.apply(); if (free) jump(at * barDur(), true); drawHead(); if (!free) { clearTimeout(setBpm.t); setBpm.t = setTimeout(() => { drawGrid(); drawSong(); }, 150); }
}
let hold; function rep(b, d) { const go = () => setBpm(S.bpm + d * (rep.n++ > 12 ? 1 : .1)); b.addEventListener('pointerdown', e => { e.preventDefault(); rep.n = 0; setBpm(d > 0 ? Math.floor(S.bpm * 2 + 1.001) / 2 : Math.ceil(S.bpm * 2 - 1.001) / 2); hold = setTimeout(() => { hold = setInterval(go, 70); }, 420); }); for (const x of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(x, () => { clearTimeout(hold); clearInterval(hold); commit(); }); b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setBpm(S.bpm + d * .5); commit(); } }); }
rep($('bd'), -1); rep($('bu'), 1);
$('bpm').addEventListener('focus', e => e.target.select()); $('bpm').addEventListener('change', e => { setBpm(parseFloat(e.target.value.replace(',', '.'))); commit(); e.target.blur(); drawHead(); }); $('bpm').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
let taps = []; $('tap').addEventListener('pointerdown', e => { const t = e.timeStamp; if (taps.length && t - taps[taps.length - 1] > 2200) taps = []; taps.push(t); if (taps.length > 16) taps.shift(); if (taps.length > 3) { const n = taps.length; let sx = 0, sy = 0, xx = 0, xy = 0; taps.forEach((v, i) => { sx += i; sy += v; xx += i * i; xy += i * v; }); setBpm(Math.round(600000 / ((n * xy - sx * sy) / (n * xx - sx * sx))) / 10); clearTimeout(hold); } else toast('Keep tapping the beat', 900); });
$('tap').addEventListener('pointerup', () => { clearTimeout($('tap')._c); $('tap')._c = setTimeout(commit, 900); });
$('play').onclick = go;
$('top').onclick = () => { if (segOn()) { if (ui.tab === 'beat') goBar(Math.floor(ui.seg.a / steps())); jump(segSpan().from); return; } const L = loopBars(); if (ui.tab === 'beat') goBar(L ? L[0] : 0); jump(L ? barF(L[0]) : 0); };
$('click').onclick = () => { ui.click = !ui.click; drawHead(); };
$('loop').onclick = () => { if (segOn()) { segOff(); return; } const p = S.pats[cur()]; S.loop = S.loop ? null : p.id; commit(); drawHead(); if (S.loop) { E.pass = 1; const L = loopBars(), f = E.on ? fileAt(Math.max(E.T, heard())) : ui.pos; if (f < barF(L[0]) || f >= barF(L[1])) jump(barF(L[0])); } };
$('follow').onclick = () => { if (ui.hold) ui.hold = false; else ui.follow = !ui.follow; drawFollow(); };
$('sig').innerHTML = Object.keys(SIGS).map(s => `<option>${s}</option>`).join(''); $('sig').onchange = e => { const on = E.on; stop(); setSig(e.target.value); commit(); drawAll(); if (on) play({ at: ui.pos }); };
$('undo').onclick = () => step(undo, redo); $('redo').onclick = () => step(redo, undo); $('save').onclick = () => save(); $('name').onclick = () => { drawFile(); $('d-file').showModal(); };
function tab(v) { if (v === 'pads' && ui.tab !== 'pads') { ui.from = ui.tab; mine.more = false; } if (v !== 'pads') { ui.setup = false; ui.move = false; if (!ui.rec) ui.arm = false; } ui.tab = v; for (const t of ['beat', 'pads', 'mix', 'song']) $('p-' + t).hidden = t !== v; press($('tabs'), v); if (v === 'beat') { const x = ui.bar; drawPats(); drawGrid(); if (Math.floor(($('gs').scrollLeft + 20) / bw()) !== x && !(E.on && following())) goBar(x); } if (v === 'song') drawSong(); if (v === 'mix') drawMix(); seen = null; lean(); drawBack(); }
$('tabs').onclick = e => { if (e.target.dataset.v) tab(e.target.dataset.v); };

$('pats').onclick = e => { const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i; if (i === cur()) { openSec(i); return; } ui.hold = E.on && !S.loop ? true : ui.hold; goBar(lay().st[i], true); drawFollow(); if (S.loop) { S.loop = S.pats[i].id; E.pass = 1; commit(); drawHead(); jump(barF(lay().st[i])); } };
$('newsec').onclick = $('endadd').onclick = openNew; $('mapb').onclick = () => openMap();
$('grid').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (b.id === 'starts' || b.id === 'startgo') { openStarts(); return; } if (d.slot !== undefined) { openPick('rack', +d.slot); return; } if (d.box) { openVoice(d.box); return; } if (b.id === 'say') { ui.say = !ui.say; try { localStorage.setItem('drums-say', +ui.say); } catch (x) {} drawGrid(); return; } if (b.classList.contains('lab')) { audition(d.id); if (mine.side) nameTag(b, d.id); return; } if (d.s) { openSec(+d.s); return; } if (d.r && segOn()) { const q = segSpan(), f = +d.r ? barF(+d.r) : 0; jump(f < q.from && barF(+d.r + 1) > q.from ? q.from : f, true); return; } if (d.r) { S.loop && patAt(+d.r) !== S.pats.findIndex(p => p.id === S.loop) && (S.loop = null, commit(), drawHead()); jump(+d.r ? barF(+d.r) : 0, true); return; } if (!d.c) return;
  const i = +b.closest('.bar').dataset.b, id = b.closest('.rw').dataset.id, c = +d.c, [si, pb] = lay().at[i], [sl, off] = spotOf(c), k = pb * BAR + sl, P = S.pats[si], H = P.hits[id] || (P.hits[id] = {}), p = ui.pitch[id] || 0, h = H[k], lines = h && (h[2] | 0) === off ? [] : between(H, pb * BAR, c);
  if (lines.length) { for (const [x] of lines) delete H[x]; if (!Object.keys(H).length) delete P.hits[id]; if (!ui.cleared) { ui.cleared = true; toast('Cleared. Tap again to put a hit here.', 2400); } }
  else if (h && h[0] === brushOf(id) && h[1] === p && (h[2] | 0) === off) { delete H[k]; if (!Object.keys(H).length) delete P.hits[id]; } else { H[k] = editCell(h, brushOf(id), p, off); if (!E.on) audition(id, brushOf(id), p); tip('slide', 'To move a hit, hold it for a moment, then slide it along.'); } for (const x of [c - 1, c, c + 1]) patch(i, id, x); ui.at = i + (sl + off / 3) / steps(); commit();
};
let sraf = 0; $('gs').addEventListener('scroll', () => { if (!sraf) sraf = requestAnimationFrame(() => { sraf = 0; fillBars(); spot(); }); }, { passive: true });
for (const x of ['pointerdown', 'wheel']) $('bb').addEventListener(x, () => { if (E.on && following()) { ui.hold = true; drawFollow(); } }, { passive: true });   // touching the grid stops it moving under your finger

const seg1 = (id, f) => $(id).addEventListener('click', e => { if (e.target.dataset.v !== undefined) f(e.target.dataset.v); });
seg1('brush', v => { ui.brush = +v; press($('brush'), v); const all = rack().filter(l => S.tracks[l.id].hit), L = all.filter(l => S.tracks[l.id].hit < 5), keep = all.filter(l => S.tracks[l.id].hit > 4); if (!L.length) return; for (const l of L) S.tracks[l.id].hit = 0; commit(); drawGrid(); drawPads(); toast(`Every voice adds ${HITS[v].toLowerCase()} hits now${keep.length ? `, apart from ${named(keep)}` : ''}.`); });   // a pad you've made a double kick stays one // Changing the grid size opens the columns up in place. The spot held still is the square last touched if it's on screen, else the play line, else the middle (or the left edge at the very start).
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function stillAt() { const g = $('gs'), x = g.scrollLeft, v = view(), t = ui.at === undefined ? -1 : ui.at * bw() - x; if (E.on && following()) return xOf(ui.pos) - x; return t >= 0 && t < v - 20 ? t : x < 4 ? 0 : v / 2; }
function reGrid(f, c = stillAt(), move = true) {
  const g = $('gs'), was = bw(), pos = (g.scrollLeft + c) / was; f(); drawGrid(); const now = bw(); g.scrollLeft = pos * now - c; fillBars(); mark(); if (!move || calm.matches || was === now) return;
  const b = $('bb'), k = clamp(was / now, .42, 2.4); b.style.transition = 'none'; b.style.transformOrigin = pos * now + 'px 0'; b.style.transform = `scaleX(${k})`; $('grid').classList.add('pz'); b.getBoundingClientRect(); b.style.transition = 'transform .26s cubic-bezier(.2,.8,.3,1)'; b.style.transform = 'scaleX(1)'; clearTimeout(ui.zt); ui.zt = setTimeout(calmDown, 280);
}
function calmDown() { const b = $('bb'); b.style.transition = b.style.transform = ''; $('grid').classList.remove('pz'); }
const wide = z => steps() * 3 / (z * (ui.tri ? 2 : 3)) * cwOf(z), sizes = () => [8, 4, 2, 1].filter(z => !ui.tri || z > 1 && (z < 8 || fits(8)));
// Pinch: the columns follow your fingers, and swap to the next size when they get close to it.
let pz = null; const two = e => { const [a, b] = e.touches, r = $('gs').getBoundingClientRect(); return [Math.max(24, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), Math.max(0, (a.clientX + b.clientX) / 2 - r.left - GW)]; };
function spread(w, c) {                                       // w: how wide a bar should look now, c: where the fingers are
  const L = sizes(), z = L.reduce((a, b) => Math.abs(Math.log(wide(b) / w)) < Math.abs(Math.log(wide(a) / w)) ? b : a), g = $('gs'), b = $('bb'); if (z !== ui.zoom) { ui.zoom = z; drawGrid(); }
  const now = bw(); g.scrollLeft = pz.pos * now - c; fillBars(); b.style.transformOrigin = pz.pos * now + 'px 0'; b.style.transform = `scaleX(${clamp(w / now, .5, 2)})`;
}
function pinchMove(e) { if (!pz || e.touches.length < 2) return; e.preventDefault(); const [d, c] = two(e), L = sizes(); spread(clamp(pz.w * d / pz.d, wide(L[0]) * .8, wide(L[L.length - 1]) * 1.2), c); }
function pinchEnd(e) { if (!pz || e.touches.length > 1) return; for (const t of pz.on) { t.removeEventListener('touchmove', pinchMove); t.removeEventListener('touchend', pinchEnd); t.removeEventListener('touchcancel', pinchEnd); } pz = null; const b = $('bb'); b.style.transition = calm.matches ? 'none' : 'transform .2s ease-out'; b.style.transform = 'scaleX(1)'; clearTimeout(ui.zt); ui.zt = setTimeout(calmDown, 220); spot(); }
$('gs').addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || pz || sliding) return; e.preventDefault(); clearTimeout(ui.zt); calmDown(); const [d, c] = two(e); pz = { d, w: bw(), pos: ($('gs').scrollLeft + c) / bw(), on: new Set([...e.touches].map(t => t.target)) }; $('grid').classList.add('pz'); if (E.on) { ui.hold = true; drawFollow(); }
  for (const t of pz.on) { t.addEventListener('touchmove', pinchMove, { passive: false }); t.addEventListener('touchend', pinchEnd); t.addEventListener('touchcancel', pinchEnd); }   // listen on the squares themselves: they leave the grid when it redraws, but the fingers still report to them
}, { passive: false });
let wz = 0; $('gs').addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); wz -= e.deltaY; const L = sizes(), i = L.indexOf(ui.zoom), j = clamp(i + (wz > 40 ? 1 : wz < -40 ? -1 : 0), 0, L.length - 1); if (Math.abs(wz) > 40) wz = 0; if (j !== i) reGrid(() => { ui.zoom = L[j]; }, e.clientX - $('gs').getBoundingClientRect().left - GW); }, { passive: false });   // a trackpad pinch
seg1('zoom', v => reGrid(() => { ui.zoom = +v; })); $('tri').onclick = () => reGrid(() => { ui.tri = !ui.tri; if (ui.tri) { ui.z0 = ui.zoom; ui.zoom = fits(8) ? 8 : 4; } else ui.zoom = ui.z0 || 4; }); /* start at three to a beat; go back to the view you came from */ seg1('pset', v => { ui.set = +v; drawPads(); }); seg1('mixp', v => { ui.mix = v; drawMix(); });

// every slider on the page goes through here
const REMAKE = ['tune', 'fine', 'hard', 'grit', 'dec', 'att', 'drop', 'pdec', 'part'], TRY = { soft: 1, acc: 3, gap: 4, lead: 4 };
document.addEventListener('input', e => {
  const i = e.target, p = i.dataset.p; if (i.type !== 'range') return; i.style.setProperty('--f', ((i.value - i.min) / (i.max - i.min) * 100).toFixed(1) + '%'); if (i.id === 'seek') { ui.seeking = true; ui.pos = +i.value; const b = barAt(ui.pos); $('stm').textContent = clock(ui.pos) + (b >= 0 ? ' · bar ' + (b + 1) : ' · before bar 1'); return; } if (!p) return;
  const ks = p.split('.'), k = ks.pop(); ks.reduce((o, q) => o[q], S)[k] = +i.value; const o = i.parentNode.querySelector('output'); if (o) o.textContent = fmt(p, +i.value); if (k === 'fine') { const q = p.replace(/fine$/, 'tune'), y = $('s-' + q.replace(/\./g, '-')); if (y) y.parentNode.querySelector('output').textContent = fmt(q, path(q)); } if (k !== 'padSnap' && k !== 'vary' && k !== 'rollFeel' && k !== 'fade' && !REMAKE.includes(k) && k !== 'speed' && k !== 'size') ready().apply(); if (p.startsWith('duck.')) duckLive();
});
document.addEventListener('change', e => { const i = e.target; if (i.type !== 'range') return; if (i.id === 'seek') { ui.seeking = false; jump(+i.value); return; } const k = (i.dataset.p || '').split('.').pop(); if (!k) return; if (k === 'speed') retime(); if (k === 'size') ready().apply(); if (k === 'fade' && $('d-voice').open && !E.on) hearRoll(ui.lane); if ((REMAKE.includes(k) || TRY[k] || k === 'tone' || k === 'vol' || k === 'verb') && $('d-voice').open && !(E.on)) audition(ui.lane, TRY[k] || 2); if (REMAKE.includes(k)) { if (E.on) setTimeout(() => voice(ui.lane), 0); drawGrid(); } commit(); if ((k === 'tune' || k === 'fine') && $('fitb') && $('d-voice').open) $('fitb').innerHTML = fitHTML(ui.lane); if ($('d-voice').open && /^tracks\./.test(i.dataset.p) && !$('voice').querySelector('[data-a=putback]')) { const y = $('d-voice').scrollTop; drawVoice(); $('d-voice').scrollTop = y; } });
$('mixl').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.real) { goReal(); return; } const id = b.parentNode.dataset.id, t = S.tracks[id]; if (b.dataset.open) { audition(id); openVoice(id); return; } const k = b.className === 'm' ? 'mute' : 'solo'; t[k] = t[k] ? 0 : 1; b.setAttribute('aria-pressed', !!t[k]); ready().apply(); commit(); drawGrid(); drawPads(); };
$('fx').onclick = e => {
  const b = e.target.closest('button'); if (!b || b.dataset.fx) return; const d = b.dataset; if (d.bm) S.buses[d.bm].mute = S.buses[d.bm].mute ? 0 : 1; else if (d.to) { const t = S.tracks[d.to], k = b.closest('[data-bus]').dataset.bus; t.bus = t.bus === k ? '' : k; } else if (d.dk) { if (!S.duck) S.duck = cleanDuck({ what: S.song ? 'song' : 'drums' }, {}); S.duck.on = S.duck.on ? 0 : 1; if (S.duck.on && !S.duck.by.some(id => S.rack.includes(id))) S.duck.by = firstPush(); } else if (d.by) { const q = S.duck.by; S.duck.by = q.includes(d.by) ? q.filter(id => id !== d.by) : [...q, d.by]; } else if (b.parentNode.dataset.box === 'dw') S.duck.what = d.v; else if (b.parentNode.dataset.box === 'dl') S.duck.low = +d.v; else if (b.parentNode.dataset.box === 'dp') [S.duck.dip, S.duck.fall, S.duck.rise] = DUCKS[d.v][1]();
  else if (b.parentNode.dataset.box === 'rv') S.fx.type = d.v; else if (b.parentNode.dataset.box === 'sw') S.swon = +d.v; else return;
  ready().apply(); commit(); drawMix();
};

// ---------- recording ----------
// Taps: the beat plays and what you tap is written into it. One Undo takes back the whole take.
function drawRec() {
  const on = catching(); $('rec').setAttribute('aria-pressed', on); $('rec').textContent = on ? 'Stop recording' : 'Record…'; $('arm').className = 'ic' + (on ? ' rec' : ui.arm ? ' on' : ''); $('arm').setAttribute('aria-pressed', on || !!ui.arm); $('arm').setAttribute('aria-label', on ? 'Stop recording' : ui.arm ? 'Armed. Tap to disarm' : 'Arm recording'); $('pplay').classList.toggle('arm', !!ui.arm && !on && !E.on); $('recb').setAttribute('aria-pressed', on); $('recb').setAttribute('aria-label', on ? 'Stop recording' : 'Record'); drawWipe();
}
function tapsOn() { segOff(); const f = startAt(); ui.rec = true; padTakeLast = null; ui.took = new Map; ui.base = last; tab('pads'); foldUp(); drawRec(); if (!E.on) play({ at: f, count: ui.cin }); }
function tapsOff() {
  ui.rec = false; padTakeLast = null; drawRec(); let n = 0; for (const [k, c] of ui.took || []) { const [p, id, q] = k.split('|'), P = S.pats.find(x => x.id === p), h = P && P.hits[id] && P.hits[id][q]; if (h) n += Math.min(c, h[3] ? h[3].length : 1); } if (!n || last === ui.base) return;
  if (!C.id) { const i = undo.lastIndexOf(ui.base); if (i < 0) undo = [ui.base]; else undo.length = i + 1; drawHead(); } toast(n === 1 ? '1 hit recorded.' : n + ' hits recorded.' + (C.id ? '' : ' Undo takes back all of them.'), 3400); ui.fresh = n; drawPads();
}
const tapsEnd = () => { if (counting()) stop(); else tapsOff(); };
$('rec').onclick = () => $('recb').onclick();
function keepCount() { try { localStorage.setItem('drums-count', ui.cin + (ui.cinp ? '1' : '0')); } catch (e) {} drawRec(); }
function drawRecs() {
  $('recs').innerHTML = `<div class="r"><h2 class="x">Record</h2><button data-a="close">Done</button></div>
  <div class="card"><h3>Count-in</h3><p>Clicks before it starts, so you can get your hands ready.</p>${chips('cin', [[0, 'None'], [1, '1 bar'], [2, '2 bars']], ui.cin)}<button data-a="cinp" aria-pressed="${ui.cinp}" ${ui.cin ? '' : 'disabled'}>Count in when I press Play too</button></div>
  <button class="go tall" data-a="taps">Tap the pads<small>${E.on ? 'The beat keeps playing, and' : 'The beat plays, and'} your taps become hits.</small></button>
  <button class="go tall" data-a="free">Free record<small>No bars, no click, no loop. It starts on your first tap and runs until you stop.</small></button>${FT.take ? `<button data-a="last">${FT.take.kept ? 'Your last free take' : 'Open the free take you haven’t kept'}</button>` : ''}
  ${canMic ? `<button class="go tall" data-a="mic">Guitar or voice<small>The beat plays from bar 1 while the microphone listens. Wear headphones, or it hears the drums too.</small></button>${S.song ? `<p>It takes the place of ${esc(S.song.name)} in this beat. Undo brings that back.</p>` : ''}` : '<p>This browser can’t use the microphone, so guitar and voice have to be recorded elsewhere and loaded on the Song tab.</p>'}`;
}
$('recb').onclick = () => { if (FT.on) { freeOff(); return; } if (ui.rec) { tapsEnd(); return; } drawRecs(); $('d-rec').showModal(); $('d-rec').scrollTop = 0; };
$('recs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a; if (a === 'close') $('d-rec').close(); if (b.parentNode.dataset.box === 'cin') { ui.cin = +b.dataset.v; keepCount(); drawRecs(); } if (a === 'cinp') { ui.cinp = !ui.cinp; keepCount(); drawRecs(); }
  if (a === 'free') { if (FT.take && !FT.take.kept && !b.dataset.sure) { b.dataset.sure = 1; b.innerHTML = 'Start a new one?<small>The take you haven’t kept will be gone.</small>'; return; } $('d-rec').close(); freeOn(); } if (a === 'last') { $('d-rec').close(); openFree(); }
  if (a === 'taps') { $('d-rec').close(); tapsOn(); } if (a === 'mic') { $('d-rec').close(); takeStart(); }
});

// ---------- free record: no bars, no click, no loop ----------
// The clock starts on the first tap. Each hit is [seconds, voice, strength, pitch]. The take lives outside the beat, and on this device, until it's kept.
const FT = { on: false, hits: [], base: {}, t0: 0, take: null, lock: null, tick: 0, put: 0, opt: {} }, HEAR = { on: '', t: 0 };
const catching = () => ui.rec || FT.on, freeAt = () => FT.hits.length ? (performance.now() - FT.t0) / 1000 : 0, freeLen = k => k.hits.length ? k.hits[k.hits.length - 1][0] : 0, bare = () => S.pats.every(p => !count(p));
const freeRoom = () => Math.min(3600, (MAXP - (bare() ? 0 : S.pats.length)) * MAXL * barDur()), mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'), nhits = n => n === 1 ? '1 hit' : n + ' hits';
const freeVoice = (k, id) => lane(id) ? id : lane(k.base[id]) ? k.base[id] : '';        // a voice that's gone since falls back to the one it was copied from
async function freeOn() {
  if (freeRoom() < 5) { full(); return; } if (E.on) stop(); if (R.on || R.wait) recStop(true); ui.setup = false; tab('pads'); foldUp();
  if (ui.set !== 4 && !S.pads.some(Boolean)) { drawPads(); toast('Put a voice on a pad first, then start Free record.', 3600); return; }
  FT.cap = freeRoom(); FT.on = true; FT.hits = []; FT.base = {}; FT.t0 = 0; FT.take = null; drawPads(); ready(); unlock();
  try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => { if (FT.on) FT.lock = w; else w.release(); }, () => {}); } catch (e) {}
  clearInterval(FT.tick); FT.tick = setInterval(freeRun, 100); freeRun(); freeTape();
}
function freeHit(id, lv, p, ms, roll) {
  if (!FT.on) return; if (!FT.hits.length) FT.t0 = ms; const l = lane(id); if (!(id in FT.base)) FT.base[id] = l.src || (l.own ? '' : id);
  FT.hits.push([Math.round(ms - FT.t0) / 1000, id, lv, p, ...(roll ? [1] : [])]); if (!FT.put) FT.put = setTimeout(freeSave, Math.max(2000, FT.hits.length * 2));
}
const freeSorted = () => { const h = FT.hits.map(x => [...x]).sort((a, b) => a[0] - b[0]), z = h.length ? h[0][0] : 0; for (const x of h) x[0] = Math.round((x[0] - z) * 1000) / 1000; return h; };
function freeSave() { clearTimeout(FT.put); FT.put = 0; const k = FT.on ? { hits: freeSorted(), base: FT.base, kept: 0 } : FT.take; if (k && k.hits.length) return store.put('kv', { id: 'free', at: Date.now(), ...k }); }
function freeRun() {
  if (!FT.on) return; const el = $('freet'), n = FT.hits.length, s = freeAt(); if (el) { el.textContent = n ? mmss(s) : 'Ready'; $('freen').textContent = n ? nhits(n) : 'It starts when you do.'; }
  if (s > FT.cap) { freeOff(); toast('That’s as long as one free take can be. All of it is here.', 4200); }
}
function freeTape() {                                         // the last few seconds going by, a row for each voice
  if (!FT.on) return; requestAnimationFrame(freeTape); const cv = $('freew'); if (!cv || !cv.clientWidth || calm.matches && performance.now() - (cv.at || 0) < 400) return; cv.at = performance.now();
  const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'), now = freeAt(), ids = Object.keys(FT.base), rh = (h - 6) / Math.max(3, ids.length); if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); } g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
  for (let i = FT.hits.length - 1; i >= 0; i--) { const [t, id, lv] = FT.hits[i], x = w - 6 - (now - t) * w / 6; if (x < -6) break; const j = ids.indexOf(id), q = { 1: .45, 2: .7, 3: 1, 4: .8 }[lv] * Math.min(rh - 2, 14); g.fillStyle = PC[j % PC.length]; g.fillRect(x, 3 + (j + .5) * rh - q / 2, 4, q); }
}
function freeOff(quiet) {
  if (!FT.on) return; FT.on = false; clearInterval(FT.tick); hushRolls(); if (FT.lock) { FT.lock.release().catch(() => {}); FT.lock = null; }
  FT.take = FT.hits.length ? { hits: freeSorted(), base: FT.base, kept: 0 } : null; FT.hits = []; FT.opt = {}; if (FT.take) freeSave(); drawPads(); if (!FT.take) { toast('Nothing was recorded.'); return; } if (!quiet) openFree();
}
// Straight after a take, the dial for varying it is right there above the pads.
function drawTook() {
  if (ui.fresh && (last === ui.base || ui.rec || FT.on)) ui.fresh = 0; const el = $('took'), on = ui.fresh && ui.set !== 4 && !ui.setup; el.hidden = !on; if (!on) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="r"><p class="x">${nhits(ui.fresh)} recorded</p><button data-a="deal">Shuffle</button><button class="ic" data-a="shut" aria-label="Close this"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/></svg></button></div>${slide('Vary strength', 'vary', 0, 1, .02)}`;
}
function dealAgain() { if (!S.vary) S.vary = .4; S.deal = 1 + Math.floor(Math.random() * 1e6); commit(); drawPads(); toast(E.on ? 'Shuffled. Listen for it the next time round.' : 'Shuffled. Press play to hear it.', 2200); }
$('took').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.a === 'deal') dealAgain(); if (b.dataset.a === 'shut') { ui.fresh = 0; drawPads(); } });
$('padcfg').addEventListener('click', e => { if (e.target.closest('[data-a=deal]')) dealAgain(); });
function drawFreeBar() {
  const el = $('free'), k = FT.take, wait = !FT.on && k && !k.kept; el.hidden = !FT.on && !wait; el.className = FT.on ? 'on' : ''; if (el.hidden) { el.innerHTML = ''; return; }
  el.innerHTML = FT.on ? `<div class="r"><p class="x"><b id="freet" class="num"></b> <span id="freen"></span></p><button data-a="end">Stop</button></div><canvas id="freew" role="img" aria-label="Your taps going by"></canvas>` : `<div class="r"><p class="x">A free take is waiting. ${mmss(freeLen(k))}, ${nhits(k.hits.length)}.</p><button class="go" data-a="open">Open it</button></div>`; if (FT.on) freeRun();
}
$('free').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.a === 'end') freeOff(); else openFree(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && FT.on) freeOff(); if (document.hidden && HEAR.on) hearStop(); });

// Finding the beat in taps. Gaps between taps vote for a tempo, then the beats are walked through the take one at a time, so a tempo that drifts is followed.
const BIG = /^(kick|stomp|funeral|hand|snare|clap|ltom)/, SMALL = /^(chat|ohat|phat|ride|maracas|tamb|wash)/;
function onsets(k) {                                          // hits that land together count once, and the big drums count for more
  const out = []; for (const [t, id, lv] of k.hits) { const v = k.base[id] || id, w = (BIG.test(v) ? 1.5 : SMALL.test(v) ? .6 : 1) * { 1: .5, 2: 1, 3: 1.4, 4: 1.2 }[lv], l = out[out.length - 1]; if (l && t - l[0] < .03) l[1] += w; else out.push([t, w]); } if (out.length) out[0][1] *= 1.6; return out;
}
function tempos(on) {                                         // seconds per beat, best first
  const bin = .005, H = new Float64Array(1200), far = 4.8; for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length && on[j][0] - on[i][0] < far; j++) { const d = on[j][0] - on[i][0], s = .012 + .012 * d, v = on[i][1] * on[j][1], a = Math.max(0, Math.floor((d - 2.5 * s) / bin)), b = Math.min(1199, Math.ceil((d + 2.5 * s) / bin)); for (let q = a; q <= b; q++) H[q] += v * Math.exp(-.5 * ((q * bin - d) / s) ** 2) * .03 / (s + .018); }
  const at = x => { const q = x / bin, i = Math.floor(q); return i < 1199 ? H[i] * (1 - q + i) + H[i + 1] * (q - i) : 0; }, L = []; for (let p = .25; p <= 1.5; p *= 1.004) { let v = Math.max(at(p / 2), at(p / 3)) * .35, n = .35; for (let m = 1; m * p < far && m <= 4; m++) { const w = [0, 1, 1, .6, .8][m]; v += at(m * p) * w; n += w; } L.push([p, v / n * Math.exp(-.5 * (Math.log2(p / .56) / .85) ** 2)]); }
  return L.filter(([, v], i) => v > 0 && (!i || v >= L[i - 1][1]) && (i === L.length - 1 || v > L[i + 1][1])).sort((a, b) => b[1] - a[1]);
}
function walk(on, P) {                                        // the time of every beat. Each step may be a little longer or shorter than the last, so the tempo can wander a long way
  const hop = .01, pad = Math.ceil(P / hop), last = on[on.length - 1][0], n = Math.ceil(last / hop) + 2 * pad, env = new Float32Array(n), mean = on.reduce((a, x) => a + x[1], 0) / on.length; for (const [t, w] of on) { const c = t / hop + pad; for (let i = Math.max(0, Math.round(c) - 8); i <= Math.min(n - 1, Math.round(c) + 8); i++) env[i] += Math.min(2.5, w / mean) * Math.exp(-.5 * ((i - c) / 2.5) ** 2); }
  const M = 31, mid = 15, len = Array.from({ length: M }, (_, s) => P / hop * Math.pow(1.02, s - mid)), D = len.map(Math.round), sc = new Float32Array(n * M), from = new Int32Array(n * M).fill(-1), rest = new Uint8Array(n); for (let i = 1; i < on.length; i++) if (on[i][0] - on[i - 1][0] > P * 1.8) rest[Math.round(on[i][0] / hop) + pad] = 1;
  for (let i = 0; i < n; i++) for (let s = 0; s < M; s++) {
    let v = -.015 * Math.abs(s - mid), w = -1; const j = i - D[s]; if (j >= 0) for (let r = Math.max(0, s - 2); r <= Math.min(M - 1, s + 2); r++) { const x = sc[j * M + r] - .12 * Math.abs(r - s); if (x > v) { v = x; w = j * M + r; } }
    if (rest[i]) for (let d = Math.round(D[s] * .6); d <= D[s] * 1.6 && d <= i; d++) { const x = sc[(i - d) * M + s] - .8; if (x > v) { v = x; w = (i - d) * M + s; } }   // after a pause the beat may come back anywhere
    sc[i * M + s] = env[i] + v; from[i * M + s] = w;
  }
  let e = (n - 1) * M; for (let i = Math.max(0, Math.floor(n - 2.1 * pad)) * M; i < n * M; i++) if (sc[i] > sc[e]) e = i; const b = []; for (let i = e; i >= 0; i = from[i]) b.unshift((Math.floor(i / M) - pad) * hop);
  let j = 0; const near = b.map(t => { while (j < on.length - 1 && on[j + 1][0] <= t) j++; let m = null; for (const x of [on[j], on[j + 1]]) if (x && Math.abs(x[0] - t) < P * .12 && (!m || Math.abs(x[0] - t) < Math.abs(m - t))) m = x[0]; return m; });
  const gap = i => b[i + 1] - b[i], cut = b.map((_, i) => i > 0 && i < b.length - 1 && Math.abs(Math.log(gap(i) / gap(i - 1))) > .16);
  const span = i => { let a = i, z = i; while (a > 0 && a > i - 3 && !cut[a]) a--; while (z < b.length - 1 && z < i + 3 && !cut[z + 1]) z++; return [a, z]; };   // smooth out finger jitter, but never across a pause
  const out = b.map((t, i) => { const [ka, kz] = span(i); let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; for (let k = ka; k <= kz; k++) { if (near[k] === null) continue; const x = k - i, w = 4 - Math.abs(x); sw += w; sx += w * x; sy += w * near[k]; sxx += w * x * x; sxy += w * x * near[k]; } const dn = sw * sxx - sx * sx; return dn > 1 ? (sy * sxx - sx * sxy) / dn : near[i] === null ? t : near[i]; });
  for (let i = 1; i < out.length; i++) if (out[i] < out[i - 1] + P * .4) out[i] = out[i - 1] + P * .4; while (out[0] > P * .2) out.unshift(out[0] - P); while (out[out.length - 1] <= last + .01) out.push(out[out.length - 1] + P); if (out.length < 2) out.push(out[0] + P);
  const z = Math.max(0, out.findLastIndex(t => t <= P * .2)); let i = 0; return { bpm: 60 / median(out.slice(1).map((t, i) => t - out[i])), pos: t => { while (i && out[i] > t) i--; while (i < out.length - 2 && out[i + 1] <= t) i++; return i - z + (t - out[i]) / (out[i + 1] - out[i]); } };
}
// What the sheet offers: each tempo it could be, and how far through the beats every hit falls at that tempo.
function readTake(k) {
  if (k.read) return k.read; const on = onsets(k), L = on.length > 3 ? tempos(on) : []; if (!L.length) return k.read = { list: [] }; const W = walk(on, L[0][0]), at = k.hits.map(h => W.pos(h[0])), list = [{ bpm: W.bpm, at }];
  for (const r of [.5, 2, 2 / 3, 1 / 3, 1.5]) list.push({ bpm: W.bpm * r, at: at.map(x => x * r), odd: r !== .5 && r !== 2 }); const o = L.find(([p, v]) => v > L[0][1] * .5 && list.every(c => Math.abs(Math.log(60 / p / c.bpm)) > .06)); if (o) { const w = walk(on, o[0]); if (list.every(c => c.odd || Math.abs(Math.log(w.bpm / c.bpm)) > .05)) list.push({ bpm: w.bpm, at: k.hits.map(h => w.pos(h[0])) }); }
  for (const c of list) { const z = c.at[0], a = Math.round(z * 4) / 4, b = Math.round(z * 3) / 3, d = Math.abs(a - z) < Math.abs(b - z) ? a : b; c.at = c.at.map(x => x - d); }   // the first tap is on a beat, and the sheet says which
  let e = 0; for (const [t] of on) { const q = W.pos(t), a = Math.abs(q * 4 - Math.round(q * 4)) * 2, b = Math.abs(q * 3 - Math.round(q * 3)) * 2; e += Math.min(a, b); } return k.read = { list: list.filter(c => c.bpm >= 35 && c.bpm <= 260), sure: e / on.length < .15 };
}
function freeFit() {                                          // the choices on the sheet, or sensible ones until they're made
  const k = FT.take, o = FT.opt, own = bare() && !S.song, sig = own && o.sig || S.sig, [N, B] = SIGS[sig], main = sig === '7/8' ? [0, 16, 32] : Array.from({ length: Math.ceil(N / B) }, (_, i) => i * B), firsts = [...main, N - 8], L = readTake(k).list.filter(c => !c.odd || B === 24); if (!L.length) return null;
  const cost = c => own ? c === L[0] ? 0 : 1 : Math.abs(Math.log(c.bpm / S.bpm)), c = L.includes(o.c) ? o.c : [...L].sort((a, b) => cost(a) - cost(b))[0]; return { own, sig, N, B, main, firsts, L, c, first: Math.min(o.first || 0, firsts.length - 1), bpm: own ? Math.round(c.bpm) : S.bpm };
}
function drawFree() {
  const k = FT.take, f = freeFit(), T = [...(f ? f.L : [])].sort((a, b) => a.bpm - b.bpm), own = f && f.own, hb = (what, words, cls = '') => `<button data-a="${what}" class="${cls}">${HEAR.on === what ? 'Stop' : words}</button>`;
  $('freeb').innerHTML = `<div class="r"><h2 class="x">Free take</h2><button data-a="close">${k.kept ? 'Done' : 'Later'}</button></div><div class="r"><p class="x num">${mmss(freeLen(k))} long, ${nhits(k.hits.length)}</p>${hb('hear', 'Listen')}</div>${k.kept ? '<p>You’ve kept this one already. Keeping it again adds another copy.</p>' : ''}
  <button class="go tall" data-a="loose">Keep it loose<small>It plays back just the way you tapped it. The bar lines won’t line up with it, so ignore them.</small></button>
  <div class="card"><h3>Or fit it to bars</h3>${f ? `<p>${readTake(k).sure ? 'It sounds like about' : 'There’s no steady beat to follow here, so this is a guess:'} ${Math.round(f.L[0].bpm)} BPM. ${own ? 'Fitting evens out the tempo. Hear it with clicks first.' : `Fitting moves it to this song’s ${bpmText(S.bpm)} BPM. Hear it with clicks first.`}</p>
  <h3>You were playing at</h3>${chips('fbpm', T.map(c => [f.L.indexOf(c), Math.round(c.bpm)]), f.L.indexOf(f.c))}<h3>Your first tap is on beat</h3>${chips('ffirst', f.firsts.map((_, i) => [i, i < f.main.length ? i + 1 : '“and” before 1']), f.first)}
  ${own ? `<label class="r"><span class="x">Time signature</span><select id="freesig">${Object.keys(SIGS).map(s => `<option${s === f.sig ? ' selected' : ''}>${s}</option>`).join('')}</select></label>` : ''}<div class="r">${hb('hearfit', 'Hear it fitted', 'x')}<button class="go x" data-a="fit">Fit it to bars</button></div>` : '<p>There are too few hits here to find a beat.</p>'}</div>
  <button data-a="drop">Throw it away</button>`;
}
function openFree() { if (!FT.take) return; if (E.on) stop(); drawFree(); if (!$('d-free').open) $('d-free').showModal(); $('d-free').scrollTop = 0; }
function hearStop() { clearInterval(HEAR.t); HEAR.on = ''; if ($('d-free').open && FT.take) drawFree(); }
async function hearTake(what) {
  const was = HEAR.on; hearStop(); if (was === what) return; ready(); if (!await unlock()) return; const k = FT.take, ev = [], f = what === 'hearfit' && freeFit(), beat1 = f && 60 / f.bpm, off = f && f.firsts[f.first] / f.B, hands = {}, prev = {}, nth = k.hits.map(() => null), runs = {};
  k.hits.forEach(([t, id, , , roll], i) => { const v = freeVoice(k, id); if (!v) return; let q = runs[v]; const gap = q ? t - k.hits[q[q.length - 1]][0] : 9; if (!roll || gap >= .6) q = runs[v] = []; else if (q.length === 1 && !k.hits[q[0]][4]) { const n = k.hits.find((h, j) => j > i && h[1] === id); if (!n || !n[4] || gap > (n[0] - t) * 1.5) q = runs[v] = []; } q.push(i); nth[i] = [q, q.length - 1]; });   // which stroke of which roll each one is
  k.hits.forEach(([t, id, lv, p], i) => { const v = freeVoice(k, id); if (!v) return; const at = f ? Math.max(0, (f.c.at[i] + off) * beat1) : t, gap = at - prev[v]; prev[v] = at; const [late, push] = k.hits[i][4] && gap > .01 && gap < .6 ? stroke(hands, v, at, { gap, beat: 0, exact: true, k: nth[i][1], len: nth[i][0].length, loud: loud1(lv) }) : [0, nth[i][0].length > 1 ? opening(v, lv) : 1]; ev.push([Math.max(0, at + late), x => hit(G, v, x, lv, p, 0, push)]); }); const end = Math.max(0, ...ev.map(e => e[0]));
  if (f) for (let b = 0; b * f.N / f.B * beat1 <= end + .01; b++) f.main.forEach((s, i) => { const t = (b * f.N + s) / f.B * beat1; if (t <= end + .01) ev.push([t, x => tick1(G, x, !i)]); });
  ev.sort((a, b) => a[0] - b[0]); const T = ctx.currentTime + .12; let i = 0; HEAR.on = what; const go = () => { while (i < ev.length && T + ev[i][0] < ctx.currentTime + .25) { ev[i][1](T + ev[i][0]); i++; } if (i >= ev.length && ctx.currentTime > T + end + .6) hearStop(); }; HEAR.t = setInterval(go, 50); go(); drawFree();
}
function freeKeep(fit) {                                      // into the beat, as ordinary hits in new sections. One Undo takes it all back
  const k = FT.take, f = fit && freeFit(), clean = bare(), b0 = clean ? 0 : nbars(), L = []; if (fit && !f) return; if (clean) S.pats = [newPat(1)]; let tri = false;
  if (f) {
    if (f.own) { if (f.sig !== S.sig) setSig(f.sig); S.bpm = clamp(f.bpm, 20, 400); } const off = f.firsts[f.first], gap = {}; let a4 = 0, a3 = 0, m = 0;
    k.hits.forEach((h, i) => { const q = f.c.at[i] * f.B + off; L.push([0, q, h]); if (f.B === 16) { const x = q / 4, y = q * 3 / 16; a4 += Math.abs(x - Math.round(x)); a3 += Math.abs(y - Math.round(y)); m++; } }); tri = m > 0 && a3 < a4 * .55 && a3 / m < .16; for (const x of L) x[0] = Math.floor((x[1] + (tri ? 8 / 3 : 2)) / f.N);
    for (const x of L) { x[0] = Math.max(0, x[0]); x[1] -= x[0] * f.N; const id = x[2][1], was = gap[id]; if (was && x[0] * f.N + x[1] - was[0] * f.N - was[1] < (tri ? 4 : 3)) x[3] = was[3] = 1; gap[id] = x; }   // two close together are a roll, and get smaller squares
  } else { const z = barF(b0); for (const h of k.hits) { const at = z + h[0], b = Math.max(b0, barAt(at)), s = barF(b); L.push([b - b0, clamp((at - s) * steps() / (barF(b + 1) - s), 0, steps() - .001), h]); } }
  const N = steps(), len = L.reduce((a, x) => Math.max(a, x[0]), 0) + 1, room = MAXP - (clean ? 0 : S.pats.length), size = Math.ceil(len / 8) <= room ? 8 : MAXL, kk = clean ? 0 : newColour(), out = []; let lost = 0;
  for (let a = 0; a < len && out.length < room; a += size) out.push({ ...newPat(Math.min(size, len - a), kk), name: f ? 'Free take' : 'Loose take' });
  for (const [b, raw, h, roll] of L) {
    const P = out[Math.floor(b / size)], id = freeVoice(k, h[1]); if (!P || !id) { lost++; continue; } const q = f ? nearest(raw, tri ? (roll ? 8 : 16) : roll ? 6 : 12) : Math.floor(raw / 4) * 12, [tap] = cellAdd(P, id, b % size, q, raw, h[2], h[3], !f); if (h[4]) tap[4] = (tap[4] | 0) | 2;
  }
  S.pats = clean ? out : [...S.pats, ...out]; S.loop = null; ui.zoom = 4; ui.tri = false; if (tri) { ui.z0 = 4; ui.tri = true; ui.zoom = fits(8) ? 8 : 4; } k.kept = 1; freeSave(); hearStop(); $('d-free').close(); tab('beat'); ui.pos = Math.max(0, barF(b0)); ready().apply(); changed(b0); mark(); paintPos();
  toast((f ? `Fitted to ${plural(len)} at ${bpmText(S.bpm)} BPM.` : 'Kept just as you played it.') + (lost ? ` ${nhits(lost)} couldn’t come along.` : ' Press Play to hear it.') + ' Undo takes it back out.', 4600);
}
$('freeb').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !FT.take) return; const a = b.dataset.a, box = b.parentNode.dataset.box; if (a === 'close') { $('d-free').close(); return; } if (a === 'hear' || a === 'hearfit') { hearTake(a); return; } if (a === 'loose' || a === 'fit') { freeKeep(a === 'fit'); return; }
  if (a === 'drop') { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Throw it away for good?'; return; } FT.take = null; store.del('kv', 'free'); $('d-free').close(); toast('Gone.'); return; }
  if (box === 'fbpm') FT.opt.c = freeFit().L[+b.dataset.v]; if (box === 'ffirst') FT.opt.first = +b.dataset.v; if (box) { if (HEAR.on === 'hearfit') hearStop(); drawFree(); }
});
$('freeb').addEventListener('change', e => { if (e.target.id === 'freesig') { FT.opt.sig = e.target.value; if (HEAR.on === 'hearfit') hearStop(); drawFree(); } });
$('d-free').addEventListener('close', () => { hearStop(); drawPads(); });
async function freeBack() {                                   // a take that was never kept, from last time the app was open
  const k = await store.get('kv', 'free'); if (!k || FT.on || FT.take || !Array.isArray(k.hits)) return; const base = Object.fromEntries(Object.entries(isO(k.base) ? k.base : {}).filter(([, v]) => typeof v === 'string'));
  const hits = k.hits.filter(h => Array.isArray(h) && Number.isFinite(h[0]) && h[0] >= 0 && h[0] <= 4000 && typeof h[1] === 'string').map(h => [h[0], h[1], num(h[2], 2, 1, 6) | 0, num(h[3], 0, -24, 24) | 0, ...(h[4] ? [1] : [])]).sort((a, b) => a[0] - b[0]); if (!hits.length) return; FT.take = { hits, base, kept: k.kept ? 1 : 0 }; drawPads(); if (!k.kept) toast('You have a free take you haven’t kept. It’s waiting on Pads.', 4600);
}

$('pad').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (d.take) { recStop(); return; } if (ui.move) return; if (ui.setup && ui.set === 1) { if (d.box) openVoice(d.box); else if (d.id) audition(d.id); return; } if (b.eat) { b.eat = false; return; }
  if (d.slot !== undefined) openPick('pads', +d.slot); if (d.box) openVoice(d.box);
});
$('notes').addEventListener('change', e => { if (e.target.id === 'nv') ui.nid = e.target.value; else if (e.target.id === 'ns') ui.scale = e.target.value; else return; drawPads(); if (e.target.id === 'nv') audition(noteLane().id); });
$('notes').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; if (b.dataset.o) { ui.low = clamp(ui.low + +b.dataset.o, -24, 12); drawPads(); return; }
  const id = noteLane().id; if (!S.own[id]) return; const x = { ...S.own[id] }; if (x.m) delete x.m; else x.m = 1; S.own = { ...S.own, [id]: x }; commit(); drawPads();
});
function nearest(raw, grid) {                                 // the square closest to a moment in the bar, in thirds of a slot
  let q = 0, distance = Infinity;
  for (let candidate = 0; candidate <= steps() * 3; candidate += grid) {
    const gap = Math.abs(when(Math.floor(candidate / 3), candidate % 3) - raw);
    if (gap < distance) { q = candidate; distance = gap; }
  }
  return q;
}
function cellAdd(p, id, page, q, raw, level, pitch, loose) {  // a square keeps every tap that landed on it, with its exact moment
  const slot = Math.min(steps() - 1, Math.floor(q / 3)), key = page * BAR + slot, third = q - slot * 3;
  const row = p.hits[id] || (p.hits[id] = {}), prior = row[key];
  const tap = [loose ? Math.round((raw - slot) * 10000) / 10000 : raw - slot, level, pitch, third, ...(loose ? [1] : [])], group = prior && prior[3] || [];
  row[key] = [level, pitch, q % 3, [...group, tap]]; return [tap, key];
}
function barAfter(bar, pass) {                                // the bar that plays next, round the loop if there is one
  const L = loopBars(), reps = L ? S.rep.beat : S.rep.song; if (bar + 1 < (L ? L[1] : nbars())) return bar + 1;
  return (reps && pass >= reps) || (!L && hasSong()) ? -1 : L ? L[0] : 0;
}
function recordPad(id, level, pitch, time, rollTicks = 0) {
  if (!ui.rec || !E.on || E.tap) return;
  // The next loop can already be scheduled while the listener is hearing the
  // previous one. Use the segment that was audible at the pointer timestamp.
  let seg;
  for (let i = E.segments.length - 1; i >= 0; i--) {
    if (E.segments[i].clock <= time) { seg = E.segments[i]; break; }
  }
  const N = steps(), grid = rollTicks || Z3(); let bar, raw;
  if (E.dn && time < E.dn) {                                  // a first hit a touch ahead of the count still belongs on beat 1
    if (E.dn - time > Math.max(.15, grid * 60 / (S.bpm * E.r) / beat() / 6)) return;
    bar = E.db; raw = 0; seg = seg || E.segments[0];
  } else if (seg) {
    const f = seg.file + (time - seg.clock) * seg.rate; bar = barAt(f);
    const start = barF(bar); raw = (f - start) * N / (barF(bar + 1) - start);
  } else return;
  if (bar < -1 || raw < 0 || raw >= N) return;
  let q = nearest(raw, grid);
  if (q >= N * 3) {                                           // reaching for the next beat 1
    const next = barAfter(bar, seg.pass);
    if (next < 0) q -= grid;                                  // nothing comes after, so it goes on the last square
    else { raw = (raw - N) * (barF(bar + 1) - barF(bar)) / (barF(next + 1) - barF(next)); bar = next; q = 0; }
  }
  const pi = patAt(bar); if (pi < 0) return;
  const [tap, key] = cellAdd(S.pats[pi], id, pageAt(bar), q, raw, level, pitch); if (rollTicks) tap[4] = 2;
  justPlayed.set(tap, seg.pass); const took = S.pats[pi].id + '|' + id + '|' + key; ui.took.set(took, (ui.took.get(took) || 0) + 1);
  if (rollTicks) return; commit(padTakeLast === last);
  padTakeLast = last;
}
const zone = (e, b) => { const q = b.getBoundingClientRect(), d = Math.hypot((e.clientX - q.left) / q.width - .5, (e.clientY - q.top) / q.height - .5) * 2; return d < .42 ? 3 : d > .98 ? 1 : 2; };
// When the beat is playing, a roll falls on the grid: the next moment after clock time t that is a multiple of z.
function gridAfter(t, z) {
  let g; for (let i = E.segments.length - 1; i >= 0; i--) if (E.segments[i].clock <= t) { g = E.segments[i]; break; } if (!g) return null;
  const f = g.file + (t - g.clock) * g.rate, bar = barAt(f), at = barF(bar), d = barF(bar + 1) - at, N = steps(); if (bar < 0) return null;
  for (let q = 0; q < N * 3; q += z) { const x = at + d * when(Math.floor(q / 3), q % 3) / N; if (x > f + .004) return [t + (x - f) / g.rate, q]; } return [t + (at + d - f) / g.rate, 0];
}
const rolls = new Map;
const fingers = new Set, tails = new Set;                     // pads being touched, and quick taps still playing out their last few hits
function rollOn(pid, id, lv, p, z, from) {                    // held for long enough, a pad rolls until you let go. What's recorded is the plain roll, so Natural rolls can still be changed afterwards
  const gap = () => z / 48 * quarter(), o = { t: 0, n: 0, id, min: 0 }; rolls.set(pid, o); const next = t => { const g = E.on && !counting() && gridAfter(t, z); [o.at, o.q] = g || [o.n ? o.at + gap() : t, o.n * z]; };
  const step1 = () => { for (let k = 0; k < 8 && o.at + lean1() < ctx.currentTime + .08; k++) { if (o.last && o.n >= o.min) { o.end(); return; } const B3 = beat() * 3, at = o.q % B3, [late, push] = stroke(HELD, id, o.at, { gap: gap(), beat: at === 0 ? 2 : at * 2 === B3 ? 1 : 0, exact: true, k: o.n, loud: loud1(lv) }), t = o.at + lean1() + late; hit(G, id, t, lv, p, 0, push); lit(id, p); o.n++; if (FT.on) { if (!o.ms) { o.ms = performance.now(); o.ct = ctx.currentTime; } freeHit(id, lv, p, o.ms + (o.at - o.ct) * 1000, 1); } else if (E.on) recordPad(id, lv, p, o.at + .0005, z); next(o.at + .002); } };
  const lean1 = () => from ? Math.sign(o.off) * Math.max(0, Math.abs(o.off) - gap() * .1 * o.n) : 0;   // a touch is never quite on the beat, so a roll that starts with one slides onto it over the first few strokes
  o.end = () => { clearTimeout(o.t); clearInterval(o.t); tails.delete(o); if (o.n && ui.rec) { commit(padTakeLast === last); padTakeLast = last; } };
  if (!from) { o.t = setTimeout(() => { next(ctx.currentTime + .035); o.t = setInterval(step1, 20); step1(); }, mine.wait); return; }
  // rolling from the first touch: that hit has already sounded, and the rest follow on from the square it was meant for
  for (const x of [...tails]) if (x.id === id) x.end(); o.min = from.n; o.n = 1; o.off = from.on ? from.now - from.on[0] : 0; stroke(HELD, id, from.now, { gap: gap(), beat: 2, exact: true, k: 0 });
  if (from.on) { o.at = from.on[0]; next(from.on[0] + .002); } else { o.at = from.now + gap(); o.q = z; } if (FT.on) { o.ms = from.ms; o.ct = from.now; }
  o.t = setInterval(step1, 20); step1(); if (!fingers.has(pid)) rollOff(pid);
}
function rollOff(pid) { const o = rolls.get(pid); if (!o) return; rolls.delete(pid); if (o.n && o.n < o.min) { o.last = true; tails.add(o); } else o.end(); }
const hushRolls = () => { for (const k of [...rolls.keys()]) rollOff(k); for (const o of [...tails]) o.end(); };
for (const x of ['pointerup', 'pointercancel']) document.addEventListener(x, e => { fingers.delete(e.pointerId); rollOff(e.pointerId); }); addEventListener('blur', () => { fingers.clear(); hushRolls(); });
let struck = -1e9;
$('pad').addEventListener('pointerdown', async e => {
  let b = e.target.closest('button'); if (!b || e.button) return; const since = performance.now() - struck; b.eat = false; if (ui.move) { const c = e.target.closest('[data-p]'); if (c) dragPad(e, c); return; } if (ui.setup && ui.set === 1) return;
  if (b.dataset.box && (catching() || since < 700)) { b.eat = true; b = b.previousElementSibling; }   // mid-beat, a finger on the small box means the pad. Pause a moment and it opens the options
  if (b.dataset.slot !== undefined && (catching() || since < 300)) b.eat = true;                      // and one on an empty pad means nothing
  if (b.dataset.id === undefined && b.dataset.n === undefined) return;
  struck = performance.now(); e.preventDefault();
  const note = b.dataset.n !== undefined, id = note ? noteLane().id : b.dataset.id, p = note ? +b.dataset.n : ui.pitch[id] || 0, lv = !note && S.zones && brushOf(id) === 2 ? zone(e, b) : brushOf(id), ago = clamp(performance.now() - e.timeStamp, 0, 250), t = heard() - ago / 1000, ms = performance.now() - ago;
  const T = S.tracks[id], z = padRollRate(T); fingers.add(e.pointerId); if (z && !T.tap && lv < 4) rollOn(e.pointerId, id, lv, p, z);
  ready(); if (ctx.state !== 'running') await unlock();
  const now = ctx.currentTime, on = T.tap && E.on && !counting() && gridAfter(t - z / 96 * quarter(), z); ui.nid = id; hit(G, id, now, lv, p, 0, T.tap && lv < 4 ? opening(id, lv) : 1); lit(id, p);
  if (FT.on) freeHit(id, lv, p, ms); else if (on) recordPad(id, lv, p, on[0] + .0005, z); else recordPad(id, lv, p, t);
  if (T.tap) rollOn(e.pointerId, id, lv > 3 ? 2 : lv, p, z, { now, on, ms, n: T.tapn || BURST[z] }); if (S.tracks[id].mute && !catching()) toast(`${lane(id).name} is muted. Unmute it in its options.`, 2200);
});
$('pad').addEventListener('contextmenu', e => { if (e.target.closest('[data-id],[data-n]')) e.preventDefault(); });
holds($('pad'), '.bx', b => { if (!b.eat) openMenu(b.dataset.box, 'pads'); });
function dragPad(e, c) {                                      // in Move pads, a pad follows your finger. The one you're over slides into its old place, and letting go makes it stick
  e.preventDefault(); if (ui.drag) return; const box = $('pad'), page = $('p-pads'), els = [...box.querySelectorAll('[data-p]')], r0 = box.getBoundingClientRect(), at = els.map(el => { const r = el.getBoundingClientRect(); return [r.left - r0.left, r.top - r0.top, r.width, r.height]; }), me = els.indexOf(c), mid = i => [at[i][0] + at[i][2] / 2, at[i][1] + at[i][3] / 2];
  const x0 = e.clientX, y0 = e.clientY, gx = x0 - r0.left - mid(me)[0], gy = y0 - r0.top - mid(me)[1], D = ui.drag = { again: false }; let x = x0, y = y0, to = me, moved = false, raf = 0; try { c.setPointerCapture(e.pointerId); } catch (q) {} c.classList.add('up');
  const send = (i, j) => { const a = mid(i), b = mid(j); els[i].style.transform = i === j ? '' : `translate(${b[0] - a[0]}px,${b[1] - a[1]}px)`; };
  const put = () => {
    const r = box.getBoundingClientRect(), fx = x - r.left, fy = y - r.top, m = mid(me); c.style.transform = `translate(${fx - gx - m[0]}px,${fy - gy - m[1]}px) scale(1.05)`; if (!moved) return;
    let best = 1e9, j = me; at.forEach(([l, t, w, h], i) => { const d = Math.hypot(Math.max(l - fx, 0, fx - l - w), Math.max(t - fy, 0, fy - t - h)); if (d < best) { best = d; j = i; } }); if (j !== to) { if (to !== me) send(to, to); to = j; if (to !== me) send(to, me); }   // the nearest pad counts, so a gap between two is never a miss
  };
  const creep = () => { raf = requestAnimationFrame(creep); const r = page.getBoundingClientRect(), d = y < r.top + 54 ? y - r.top - 54 : y > r.bottom - 54 ? y - r.bottom + 54 : 0; if (d && moved) { const was = page.scrollTop; page.scrollTop += clamp(d / 5, -12, 12); if (page.scrollTop !== was) put(); } };   // more pads than fit: held near the top or bottom, the page slides
  const move = m => { if (m.pointerId !== e.pointerId) return; x = m.clientX; y = m.clientY; moved = moved || Math.hypot(x - x0, y - y0) > 6; put(); };
  const end = m => {
    if (m.pointerId !== e.pointerId) return; for (const k of ['pointermove', 'pointerup', 'pointercancel']) c.removeEventListener(k, k === 'pointermove' ? move : end); cancelAnimationFrame(raf); if (m.type !== 'pointerup') { if (to !== me) send(to, to); to = me; }
    c.classList.add('down'); send(me, to); if (to !== me) { const a = +c.dataset.p, b = +els[to].dataset.p; [S.pads[a], S.pads[b]] = [S.pads[b], S.pads[a]]; commit(); } else if (!moved) audition(S.pads[+c.dataset.p]); setTimeout(() => { if (ui.drag === D) ui.drag = null; drawPads(); }, calm.matches || to === me && !moved ? 0 : 170);
  };
  raf = requestAnimationFrame(creep); c.addEventListener('pointermove', move); c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
}
$('pad').addEventListener('touchmove', e => { if (ui.drag && e.cancelable) e.preventDefault(); }, { passive: false });
$('hush').addEventListener('click', e => { if (!e.target.closest('button')) return; for (const l of LANES()) S.tracks[l.id].solo = 0; ready().apply(); commit(); drawAll(); toast('Everything plays again.'); });
$('padset').onclick = () => { ui.setup = !ui.setup; drawPads(); };
// ---------- Stop, then Reset ----------
// Stop ends everything that's making a sound and goes back to the start. Only then will Reset work, so a finger that slips while you're drumming can't set it off.
// Reset puts the boxes on the grid back to the last save. Dials, sounds, the tempo and the voices themselves are left as they are.
const cells = o => { const m = new Map; for (const p of [...o.pats, ...o.park]) for (const id in p.hits) for (const k in p.hits[id]) m.set(p.id + '|' + id + '|' + k, JSON.stringify(p.hits[id][k])); return m; };
const frame0 = o => JSON.stringify([o.sig, o.pats.map(p => [p.id, p.bars]), o.park.map(p => [p.id, p.bars])]);
function unsavedBoxes() { if (!saved) return null; const o = sane(JSON.parse(saved)), a = cells(o), b = cells(S); let n = 0; for (const [k, v] of b) if (a.get(k) !== v) n++; for (const k of a.keys()) if (!b.has(k)) n++; return { o, n, moved: frame0(o) !== frame0(S) }; }
function drawBack() {
  const b = $('back'), busy = E.on || FT.on || R.on || ui.rec; $('halt').classList.toggle('run', !!busy); if (busy || ui.tab !== 'pads') { if (busy) { b.disabled = true; b.innerHTML = 'Reset'; } return; }
  const u = ui.armed ? unsavedBoxes() : null; b.disabled = !u || !(u.n || u.moved);
  b.innerHTML = 'Reset' + (!ui.armed ? '' : `<small>${!saved ? 'Not saved yet' : u.n ? u.n + ' unsaved' : u.moved ? 'Sections moved' : 'All saved'}</small>`);
}
function silence() {                                          // cut off whatever is still ringing: the hits, the room and the echoes
  if (!G) return; const g = G, t = ctx.currentTime, h = g.half.gain; h.cancelScheduledValues(t); h.setValueAtTime(h.value, t); h.linearRampToValueAtTime(0, t + .02);
  setTimeout(() => {
    for (const id in g.v) { for (const [s] of g.v[id]) try { s.stop(); } catch (e) {} g.v[id] = []; } g.open = {};
    g.vin.disconnect(); g.conv.disconnect(); g.conv = ctx.createConvolver(); g.conv.buffer = ir(); g.vin.connect(g.conv); g.conv.connect(g.vout);
    for (const id in g.t) g.t[id].fx.flush(); g.b.a.fx.flush(); g.b.b.fx.flush(); g.all.flush(); g.apply(true);
    const n = ctx.currentTime; h.cancelScheduledValues(n); h.setValueAtTime(0, n + .03); h.linearRampToValueAtTime(.5, n + .05);
  }, 45);
}
function stopAll() {
  hushRolls(); if (HEAR.on) hearStop(); if (R.on || R.wait) recStop(); if (ui.trial) try { ui.trial.stop(); } catch (e) {}
  const free = FT.on; if (free) freeOff(); if (E.on || ui.rec) stop(); silence(); const L = loopBars(); ui.pos = segOn() ? segSpan().from : L ? barF(L[0]) : 0; ui.bar = segOn() ? Math.floor(ui.seg.a / steps()) : L ? L[0] : 0; seen = null; mark(); paintPos(); ui.armed = true; drawHead(); drawRec(); drawBack();
}
function resetBoxes() {
  const u = unsavedBoxes(); if (!u || !(u.n || u.moved)) return; const o = u.o, need = new Set; for (const p of [...o.pats, ...o.park]) for (const id in p.hits) need.add(id);
  for (const id of need) if (!S.rack.includes(id)) {           // a voice deleted since the save comes back with its boxes
    if (o.own[id] && !S.own[id]) S.own = { ...S.own, [id]: o.own[id] }; if (o.dups[id] && !S.dups[id]) S.dups = { ...S.dups, [id]: o.dups[id] }; if (BY[id] && o.names[id]) S.names = { ...S.names, [id]: o.names[id] }; S.tracks[id] = o.tracks[id]; seat(S.rack, id); if (o.pads.includes(id)) seat(S.pads, id);
  }
  if (o.sig !== S.sig) setSig(o.sig); S.pats = o.pats; S.park = o.park; if (!S.pats.some(p => p.id === S.loop)) S.loop = null; ui.bar = clamp(ui.bar, 0, nbars() - 1);
  ready().apply(); commit(); drawAll(); fetchOwn(); drawBack(); toast(`${u.n ? u.n + (u.n === 1 ? ' box is' : ' boxes are') : 'Your sections are'} back to your last save. Your dials stayed put. Undo is under the arrow.`, 4200);
}
$('halt').onclick = stopAll; $('back').onclick = resetBoxes;
// The small box on each pad, and the rows of buttons above them. Both choices belong to this phone, not to the beat.
const mine = { box: true, more: false, full: false, side: false, in: [0, 0, 0], wait: 250 }; try { mine.box = localStorage.getItem('drums-box') !== '0'; mine.wait = num(+(localStorage.getItem('drums-wait') || 250), 250, 100, 1000); } catch (e) {}
// Pads takes over the whole screen. The machine's own undo, tempo and loop buttons move into the drop-down while it's up, and go back to the top when it closes.
function fullPads(on) {
  mine.full = on; document.body.classList.toggle('full', on); const bpm = document.querySelector('.bpm'), one = $('save').parentNode, two = $('play').parentNode;
  if (on) { $('dtop').append($('undo'), $('redo'), bpm, $('tap')); $('pdrop').insertBefore($('hrow'), $('ptabs')); } else { one.insertBefore($('undo'), $('save')); one.insertBefore($('redo'), $('save')); two.append(bpm, $('tap')); one.parentNode.append($('hrow')); }
  drawHead(); awake();
}
// Add pad and Move pads sit in a slim row under the bar, or in the bar itself when the phone is sideways.
const LOW = matchMedia('(max-height:480px) and (min-width:560px)'); LOW.addEventListener('change', () => drawPads());
function drawTop(notes, n) {
  const low = LOW.matches, mv = ui.move, busy = FT.on || R.on || R.wait; if (low !== ($('addp').parentNode === $('pbar'))) { if (low) $('pmore').before($('addp'), $('movep'), $('quickroll')); else $('ptop').append($('addp'), $('movep'), $('quickroll')); }
  $('quickroll').hidden = notes || mv || ui.setup;
  $('quickroll').value = String(S.roll);
  $('ptop').hidden = low || notes; $('addp').hidden = mv || notes; $('addp').disabled = busy; $('movet').hidden = !mv; $('movep').hidden = notes || n < 2 && !mv; $('movep').disabled = busy || !!ui.rec; $('movep').textContent = mv ? 'Done' : 'Move pads'; $('movep').classList.toggle('go', mv);
}
$('addp').onclick = () => { const j = S.pads.indexOf(''); openPick('pads', j < 0 ? S.pads.length : j); };
$('movep').onclick = () => { ui.move = !ui.move; if (ui.move) { mine.more = false; ui.setup = false; hushRolls(); } drawPads(); drawHead(); };
function lean() {
  const on = ui.tab === 'pads', flat = wantSide(); if (mine.side && !flat) sideGrid(false); if (on !== mine.full) fullPads(on); if (flat && !mine.side) sideGrid(true); $('pdrop').hidden = !mine.more; $('pad').classList.toggle('nobx', !mine.box);
  $('pmore').setAttribute('aria-expanded', mine.more); $('pmore').setAttribute('aria-label', mine.more ? 'Hide the other buttons' : 'Show the other buttons'); $('boxes').setAttribute('aria-pressed', mine.box); $('boxes').textContent = 'Pad options: ' + (mine.box ? 'on' : 'off'); $('shakeb').setAttribute('aria-pressed', SH.on); $('shakeb').textContent = 'Shake: ' + (SH.on ? 'on' : 'off');
}
$('pmore').onclick = () => { mine.more = !mine.more; ui.move = false; if (!mine.more) ui.setup = false; drawPads(); drawHead(); };
$('pexit').onclick = () => tab(ui.from || 'beat');
$('boxes').onclick = () => { mine.box = !mine.box; try { localStorage.setItem('drums-box', mine.box ? '1' : '0'); } catch (e) {} drawPads(); toast(mine.box ? 'Every pad has its options box.' : 'Every options box is off. They’re still there in Set up.', 2800); };
$('dsave').onclick = () => save(); $('setb').onclick = openSets; $('setb2').onclick = openSets;
// Clear all pads: every pad comes off the screen, and the voices keep their rows and hits on Beat. The first tap only asks, and it stops asking after a few seconds.
const padsUp = () => S.pads.filter(Boolean).length;
function drawWipe() { const b = $('wipep'); clearTimeout(drawWipe.t); delete b.dataset.sure; b.classList.remove('go'); b.textContent = 'Clear all pads'; b.hidden = ui.set === 4; b.disabled = !padsUp() || FT.on || R.on || R.wait || !!ui.rec; }
$('wipep').onclick = () => {
  const b = $('wipep'), n = padsUp(); if (!b.dataset.sure) { b.dataset.sure = 1; b.classList.add('go'); b.textContent = n === 1 ? 'Clear this pad?' : `Clear all ${n} pads?`; drawWipe.t = setTimeout(drawWipe, 5000); return; }
  hushRolls(); S.pads = blank(); commit(); drawPads(); toast(n === 1 ? 'The pad is clear. Its voice is still on Beat. Undo brings the pad back.' : `All ${n} pads are clear. Their voices are still on Beat. Undo brings the pads back.`, 4200);
};
// Arm it, press play, and your taps are kept. It stays armed, so Stop, Reset and play again gives you another try. Tapped mid-beat, it starts or ends recording right there.
$('arm').onclick = () => { if (FT.on) { freeOff(); return; } if (ui.rec) { ui.arm = false; tapsEnd(); drawRec(); return; } ui.arm = !ui.arm; if (ui.arm && E.on) tapsOn(); else { drawRec(); if (ui.arm) tip('arm', 'Armed. Press play and your taps are recorded.'); } };
$('pplay').onclick = () => { if (FT.on) freeOff(); else if (E.on) stop(); else if (ui.arm) tapsOn(); else go(); };

// ---------- the sideways grid: turn the phone on its side and the grid takes the whole screen ----------
// One slim bar, then nothing but grid. The X gives back the ordinary screen until the phone is turned upright again.
const SIDE = matchMedia('(max-height: 480px) and (min-width: 560px)'), wantSide = () => ui.tab === 'beat' && SIDE.matches && !ui.sideX;
function sideGrid(on) {
  const g = $('gs'), at = g.scrollLeft / bw(), b = $('gbar'), seat = x => b.insertBefore(x, $('gexit')), [t1, t2] = document.querySelectorAll('.tools>.r'); mine.side = on; document.body.classList.toggle('side', on); $('tag').hidden = true;
  if (on) { for (const id of ['brush', 'zoom', 'tri', 'undo', 'redo']) seat($(id)); }
  else { t1.append($('brush')); t2.prepend($('zoom'), $('tri')); const s = $('save'); s.parentNode.insertBefore($('undo'), s); s.parentNode.insertBefore($('redo'), s); }
  drawGrid(); g.scrollLeft = at * bw(); fillBars(); spot(); drawHead(); drawPlay(); if (on) tip('side', 'Tap a name to hear it. Loop plays one stretch round and round.');
}
// Rows share out the height, and columns are sized so a whole number of beats fits the screen.
function sideFit() { if (mine.side) { const c = getComputedStyle($('insets')); mine.in = [c.paddingLeft, c.paddingRight, c.paddingBottom].map(parseFloat); } GW = mine.side ? Math.round(mine.in[0]) + 44 : 128; document.documentElement.style.setProperty('--gw', GW + 'px'); if (!mine.side) { RH = 48; return; } const n = Math.max(1, gridLanes().length), room = $('gs').clientHeight - hd() - mine.in[2]; RH = clamp(Math.floor(room / n), 30, 46); }
function cwOf(z) { if (!mine.side) return CW[z]; const per = beat() * 3 / (z * (ui.tri ? 2 : 3)), room = Math.max(200, $('gs').clientWidth - GW - mine.in[1]), want = { 8: 40, 4: 31, 2: 27, 1: 24 }[z]; return Math.floor(room / Math.max(1, Math.round(room / (want * per))) / per * 100) / 100; }
// Two or three letters for each voice, no two alike. The built-in drums have set ones. Anything you named is boiled down from your name for it.
const CODES = { Kick: 'KIK', Funeral: 'FUN', Snare: 'SN', 'Side stick': 'STK', 'Closed hat': 'CH', 'Open hat': 'OH', 'Pedal hat': 'PH', Crash: 'CR', Ride: 'RD', Maracas: 'MAR', Tambourine: 'TMB', Cowbell: 'COW', 'Wood block': 'BLK', Claps: 'CLP', Snaps: 'SNP', Stomp: 'STM', Spoons: 'SPN', Washboard: 'WSH', Bones: 'BON', Bottle: 'BTL', 'High tom': 'HT', 'Low tom': 'LT', 'Hand drum': 'HND', Udu: 'UDU', Cajon: 'CAJ', Conga: 'CON', 'Frame drum': 'FRM', Bell: 'BEL', Laser: 'LZR' };
function boil(s) { const L = [...s.toUpperCase()].filter(c => /[\p{L}\p{N}]/u.test(c)), k = L.filter((c, i) => c !== L[i - 1] && (!i || !/[AEIOU]/.test(c))); return (L.length < 4 ? L : k.length > 2 ? k : L).slice(0, 3).join(''); }
function codesFor(list) {
  const used = new Set; return list.map(l => {
    const m = /^(.*?)(?: (\d+))?$/.exec(l.name), base = m[1], kind = kindOf(l), first = kind.split(' ')[0].toLowerCase(), w = base.split(/[\s-]+/).filter(Boolean), own = w.length > 1 && w[0].toLowerCase() === first && !l.own ? w.slice(1) : w, no = m[2] && m[2] !== '1' ? m[2].slice(-1) : '';
    let c = !l.own && CODES[base] || (own.length > 1 ? own.map(x => [...x][0]).join('').toUpperCase().slice(0, 3) : boil(own[0] || base)) || 'V'; const whole = c; if (no) c = c.slice(0, 2) + no;
    if (used.has(c)) { const A = [...base.toUpperCase()].filter(x => /[\p{L}\p{N}]/u.test(x)), tries = [no && whole[2] && whole[0] + whole[2] + no, boil(base), A.slice(0, 3).join(''), ...A.slice(2).map(x => (A[0] || '') + (A[1] || '') + x), ...Array.from({ length: 98 }, (_, i) => c.slice(0, i < 8 ? 2 : 1) + (i + 2))]; c = tries.find(x => x && !used.has(x)) || c; } used.add(c); return c;
  });
}
function nameTag(b, id) { const t = $('tag'), r = b.getBoundingClientRect(), o = $('p-beat').getBoundingClientRect(), l = lane(id); t.innerHTML = `<b>${esc(l.name)}</b><button class="bx" data-box="${id}" aria-label="Options for ${l.nm}">${BOX}</button>`; t.style.left = GW + 5 + 'px'; t.style.top = clamp(r.top - o.top + (r.height - 42) / 2, 0, o.height - 46) + 'px'; t.hidden = false; clearTimeout(ui.tagT); ui.tagT = setTimeout(() => { t.hidden = true; }, 3400); }
$('tag').onclick = e => { const b = e.target.closest('[data-box]'); if (b) { $('tag').hidden = true; openVoice(b.dataset.box); } };
$('gexit').onclick = () => { ui.sideX = true; lean(); }; $('sideb').onclick = () => { ui.sideX = false; lean(); };
// Wipe the squares between Start and Stop, in this section, or everywhere. Or take the pads off their screen.
const inStretch = f => { const a = ui.seg.a, b = Math.min(ui.seg.b, segEnd()), N = steps(); let n = 0; S.pats.forEach((p, i) => { const st = lay().st[i]; for (const id in p.hits) for (const k in p.hits[id]) { const at = (st + Math.floor(k / BAR)) * N + k % BAR + (p.hits[id][k][2] | 0) / 3; if (at >= a - 1e-6 && at < b - 1e-6) { n++; if (f) f(p, id, k); } } }); return n; };
function openClear() {
  const i = cur(), big = (k, t, s, n) => `<button class="tall" data-c="${k}" ${n ? '' : 'disabled'}>${t}<small>${s}</small></button>`, all = S.pats.reduce((a, p) => a + count(p), 0), sq = n => n ? `${n} ${n === 1 ? 'square' : 'squares'}.` : 'Nothing in it yet.', seg = segOn() ? inStretch() : 0;
  $('clearb').innerHTML = `<div class="r"><h2 class="x">Clear</h2><button data-c="no">Cancel</button></div><div class="opts">${segOn() ? big('seg', 'Clear between Start and Stop', `${segName()}. ${sq(seg)}`, seg) : ''}${S.pats.length > 1 ? big('sec', `Clear section ${lab(i)}`, sq(count(S.pats[i])), count(S.pats[i])) : ''}${big('all', 'Clear the whole grid', sq(all), all)}${big('pads', 'Clear all pads', padsUp() ? 'Empties the Pads screen. The voices stay here.' : 'The Pads screen is empty already.', padsUp())}</div><p>Your sounds, dials and tempo stay. Undo brings back whatever you clear.</p>`; $('d-clear').showModal(); $('d-clear').scrollTop = 0;
}
$('clearb').onclick = e => {
  const b = e.target.closest('button'), k = b && b.dataset.c; if (!k) return; const i = cur(); $('d-clear').close(); if (k === 'no') return; if (k === 'pads') { $('wipep').dataset.sure = 1; $('wipep').click(); return; }
  if (k === 'seg' && segOn()) { inStretch((p, id, key) => { delete p.hits[id][key]; }); for (const p of S.pats) for (const id in p.hits) if (!Object.keys(p.hits[id]).length) delete p.hits[id]; } if (k === 'sec') S.pats[i].hits = {}; if (k === 'all') for (const p of S.pats) p.hits = {};
  commit(); drawPats(); drawGrid(); drawPads(); toast(`${k === 'seg' ? 'That stretch is' : k === 'sec' ? `Section ${lab(i)} is` : 'The grid is'} clear. Undo brings it back.`, 3200);
};
$('gclear').onclick = openClear;
$('gplay').onclick = () => go(); $('gmap').onclick = () => openMap(); $('gwav').onclick = () => openFin('loop');
SIDE.addEventListener('change', () => { if (!SIDE.matches) ui.sideX = false; lean(); });

// ---------- Start and Stop: one stretch of the song, round and round ----------
// Both ends are kept in steps from the top of the song. They're how you're listening, not part of the beat, so they aren't saved or undone.
const segEnd = () => nbars() * steps();
function segOn() { const q = ui.seg; return !!q && q.on && q.id === S.id && q.sig === S.sig && q.a < segEnd() - 1 && !ui.rec; }
function posF(p) { const N = steps(), b = Math.floor(p / N + 1e-9), s = p - b * N; if (s < 1e-6) return barF(b); const t = barF(b), k = Math.round(s); return t + (barF(b + 1) - t) * (Math.abs(s - k) < 1e-6 ? warp(k) : s) / N; }
function segSpan() { const q = ui.seg, a = posF(q.a), lead = clamp(a, 0, .012); return { from: Math.max(0, a - lead), to: posF(Math.min(q.b, segEnd())) - lead, lead }; }   // both ends sit a hair early, so a hit you played just ahead of the first beat is in and one ahead of the next is out
function segName(long) { const q = ui.seg, N = steps(), B = beat(), z = Math.min(q.b, segEnd()), a1 = q.a / N, b1 = z / N, whole = Math.abs(a1 - Math.round(a1)) + Math.abs(b1 - Math.round(b1)) < 1e-6, pt = p => { const b = Math.floor(p / N + 1e-9), s = p - b * N, k = Math.floor(s / B + 1e-9); return (long ? `bar ${b + 1}, beat ${k + 1}` : `${b + 1}.${k + 1}`) + (Math.abs(s - k * B) > 1e-6 ? long ? ' and a bit' : '+' : ''); }; return whole ? b1 - a1 < 1.5 ? `${long ? 'bar' : 'Bar'} ${Math.round(a1) + 1}` : `${long ? 'bars' : 'Bars'} ${Math.round(a1) + 1}${long ? ' to ' : '–'}${Math.round(b1)}` : pt(q.a) + (long ? ' to ' : ' – ') + pt(z); }
function segOff(say) { if (!ui.seg || !ui.seg.on) return; ui.seg.on = false; drawSeg(); drawHead(); if (say) toast('The loop is off.'); }
function segFree(f) { if (!segOn()) return; const q = segSpan(); if (f < q.from - .05 || f >= q.to) segOff(true); }       // playing from somewhere outside it means you're done with it
function segStart() {                                          // turn it on: the last one if it's on screen, or else the whole bars you can see
  const w = bw(), x = $('gs').scrollLeft, v = view() - (mine.side ? mine.in[1] : 0), N = steps(), q = ui.seg, near = q && q.id === S.id && q.sig === S.sig && q.a < segEnd() - 1 && q.b / N * w > x + 20 && q.a / N * w < x + v - 20;
  if (near) q.on = true; else { let a = Math.max(0, Math.ceil((x - 4) / w)), b = Math.floor((x + v + 4) / w); if (b <= a) { a = Math.floor((x + 20) / w); b = a + 1; } b = Math.min(b, nbars()); a = Math.min(a, b - 1); ui.seg = { on: true, id: S.id, sig: S.sig, a: a * N, b: b * N }; }
  if (S.loop) { S.loop = null; commit(); } E.pass = 1; drawSeg(); drawHead(); if (E.on) { const p = segSpan(); if (ui.pos < p.from || ui.pos >= p.to) jump(p.from); } tip('seg', 'Drag Start and Stop to where you want them. Play goes round between them.');
}
const segBar = () => segOn() && ui.seg.a / steps() % 1 < .12 ? Math.floor(ui.seg.a / steps()) : -1;   // the bar whose name the Start tab would cover
function drawSeg() { const e = $('seg'), on = segOn(), n = segBar(); $('segb').setAttribute('aria-pressed', on); $('segb').setAttribute('aria-label', on ? `Looping ${segName(1)}. Tap to stop looping` : 'Loop the bars you pick'); for (const [k, el] of shown) el.classList.toggle('ls', k === n * 8); e.hidden = !on; $('gloop').setAttribute('aria-pressed', on); $('gloop').lastChild.textContent = on ? segName() : 'Loop'; $('gloop').setAttribute('aria-label', on ? `Looping ${segName(1)}. Tap to stop looping` : 'Loop a stretch'); $('gwav').hidden = !on; $('gmap').hidden = on; if (!on) return; const q = ui.seg, k = bw() / steps(), b = Math.min(q.b, segEnd()); e.style.left = GW + q.a * k + 'px'; e.style.width = (b - q.a) * k + 'px'; for (const h of e.querySelectorAll('button')) h.setAttribute('aria-label', (h.dataset.end === 'a' ? 'Start' : 'Stop') + ', ' + segName(1) + '. Arrow keys move it'); }
function segMove(end, p) {                                     // land on the nearest column line, and keep at least two columns and a fifth of a second between them
  const q = ui.seg, c = Z3() / 3, gap = Math.ceil(Math.max(2 * c, .2 * steps() / (barDur() / speed())) / c) * c, N = steps(), v = Math.round(p / c) * c; if (end === 'a') q.a = clamp(v, 0, Math.max(0, Math.min(q.b, segEnd()) - gap)); else q.b = clamp(v, q.a + gap, segEnd()); drawSeg();
}
// Following the play line: if the whole loop fits on the screen, keep it there and don't slide.
function segStill() { if (!segOn()) return null; const q = ui.seg, k = bw() / steps(), a = q.a * k, b = Math.min(q.b, segEnd()) * k, v = view() - (mine.side ? mine.in[1] : 0), x = $('gs').scrollLeft; return b - a > v + 2 ? null : a >= x - 1 && b <= x + v + 1 ? x : Math.max(0, a - (v - b + a) / 2); }
$('gloop').onclick = $('segb').onclick = () => segOn() ? segOff() : segStart();
for (const h of $('seg').querySelectorAll('button')) {
  let x = 0, off = 0, raf = 0, on = false; const end = h.dataset.end, put = () => segMove(end, (x - off - $('gs').getBoundingClientRect().left - GW + $('gs').scrollLeft) / bw() * steps());
  const creep = () => { if (!on) return; raf = requestAnimationFrame(creep); const r = $('gs').getBoundingClientRect(), L = r.left + GW + 26, R = r.right - (mine.side ? mine.in[1] : 0) - 26, d = x < L ? x - L : x > R ? x - R : 0; if (d) { $('gs').scrollLeft += clamp(d / 4, -14, 14); put(); } };   // held near the edge, the grid slides along under it
  const done = () => { if (!on) return; on = false; cancelAnimationFrame(raf); h.classList.remove('up'); if (E.on) { const q = segSpan(); if (end === 'a' || ui.pos >= q.to) jump(q.from, true); else E.pass = 1; } };
  h.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); try { h.setPointerCapture(e.pointerId); } catch (_) {} on = true; x = e.clientX; const q = ui.seg, r = $('gs').getBoundingClientRect(); off = x - (r.left + GW - $('gs').scrollLeft + (end === 'a' ? q.a : Math.min(q.b, segEnd())) / steps() * bw()); h.classList.add('up'); if (E.on) { ui.hold = true; drawFollow(); } raf = requestAnimationFrame(creep); });
  h.addEventListener('pointermove', e => { if (on) { x = e.clientX; put(); } }); for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) h.addEventListener(k, done);
  h.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (!d) return; e.preventDefault(); const c = Z3() / 3; segMove(end, (end === 'a' ? ui.seg.a : Math.min(ui.seg.b, segEnd())) + d * c); });
}

// ---------- Shake to play ----------
// The motion sensor reports about 60 times a second how hard the phone is being pushed, and which way. Adding those pushes up gives its speed.
// A hit lands where a shaker's would: not when the phone sets off, but when it's slowed down hard, at the end of a stroke or as it turns round.
const SH = { on: false, id: '', sens: .5, way: 2, n: 0, rate: 0, m: 0, log: [], lock: null, g: null, t: 0 }; try { const o = JSON.parse(localStorage.getItem('drums-shake') || '{}'); SH.id = String(o.id || ''); SH.sens = num(o.sens, .5, 0, 1); SH.way = o.way === 1 ? 1 : 2; } catch (e) {}
const keepShake = () => { try { localStorage.setItem('drums-shake', JSON.stringify({ id: SH.id, sens: SH.sens, way: SH.way })); } catch (e) {} }, bite = () => 26 * Math.pow(.17, SH.sens);   // how hard a push counts, in metres a second each second. Gravity is 9.8
const SHAKERS = ['maracas', 'tamb', 'spoons', 'bones', 'wash', 'cowbell'], shakeId = () => { const L = rack(); if (L.some(l => l.id === SH.id)) return SH.id; for (const k of SHAKERS) { const l = L.find(l => !l.own && (l.syn || l.src || l.id) === k); if (l) return l.id; } return L.length ? L[0].id : ''; };
function jerks() {                                            // feed it every reading: the time in ms, the push along each side of the phone, what counts, and 1 or 2 hits a shake
  let pt = null, p = [0, 0, 0], pm = 0, v = [0, 0, 0], top = 0, ready = true, dir = null, ref = null, last = -1e9, was = -1e9, gap = 0; const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
  return (t, a, limit, way) => {
    const dt = pt === null ? 16 : clamp(t - pt, 4, 60), m = len(a), need = Math.max(limit, top * .3), sp = len(v), slowing = sp > .12 && -dot(a, v) > .3 * m * sp, turned = dir && dot(v, dir) < 0; let out = null;
    if (m > need && slowing && t - last > 45 && (ready || turned)) {
      const steady = t - last < 450; if (!steady) gap = 0; const w = Math.PI / clamp(gap || (steady ? t - last : 130), 50, 300), jump = Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]) / dt, force = Math.min(m * 4, Math.hypot(m, jump / w));   // how hard this stroke will get, worked out from how fast it's building
      const turn = t + (steady ? clamp((Math.PI / 2 - Math.asin(Math.min(1, m / force))) / w - dt * .35, 0, 110) : 0), u = v.map(x => x / sp);   // and when it will turn round, so the sound can be placed there
      if (t - last > 600) ref = null; if (!ref) ref = u; if (steady) gap = gap ? gap * .5 + (turn - was) * .5 : turn - was; last = t; was = turn; dir = u; ready = false; if (way === 2 || dot(u, ref) > 0) out = { t: turn, force };
    } else if (m < need * .45) ready = true;
    top = Math.max(m, top * Math.exp(-dt / 350)); const k = Math.exp(-dt / 300); v = v.map((x, i) => x * k + (a[i] + p[i]) / 2 * dt / 1000); pt = t; p = a; pm = m; return out;
  };
}
let feel = jerks();
function onMove(e) {
  let a = e.acceleration, x = a && a.x !== null && a.x !== undefined ? [a.x, a.y, a.z] : null; const t = e.timeStamp || performance.now();
  if (!x) { const q = e.accelerationIncludingGravity; if (!q || q.x === null || q.x === undefined) return; const r = [q.x, q.y, q.z]; SH.g = SH.g ? SH.g.map((g, i) => g + (r[i] - g) * .04) : r; x = r.map((v, i) => v - SH.g[i]); }   // some phones only give the push with gravity in it
  SH.n++; if (SH.t) SH.rate += (Math.max(1, t - SH.t) - SH.rate) * (SH.n < 5 ? 1 : .05); SH.t = t; SH.m = Math.max(Math.hypot(...x), SH.m * .9);
  const h = feel(t, x, bite(), SH.way); if (!h || !(ui.tab === 'pads' && !document.querySelector('dialog[open]') || $('d-shake').open)) return; const id = shakeId(); if (!id) return;
  const b = bite(), lv = brushOf(id) !== 2 ? brushOf(id) : h.force < b * 1.7 ? 1 : h.force > b * 4 ? 3 : 2, p = ui.pitch[id] || 0, now = performance.now(), ahead = clamp(h.t - now, -120, 110) / 1000, late = (ctx.outputLatency || ctx.baseLatency || 0) + LAG; SH.log.push([now, lv]); if (SH.log.length > 40) SH.log.shift();
  ready(); if (ctx.state !== 'running') { unlock(); return; } hit(G, id, ctx.currentTime + Math.max(0, ahead - late), lv, p); lit(id, p); if (FT.on) freeHit(id, lv, p, now + ahead * 1000); else recordPad(id, lv, p, heard() + ahead);
}
function awake() {                                            // a phone that's being shaken isn't being touched, and would go to sleep
  const want = SH.on && ui.tab === 'pads' && !document.hidden; if (want && !SH.lock && navigator.wakeLock) { SH.lock = 'soon'; navigator.wakeLock.request('screen').then(w => { if (SH.on) { SH.lock = w; w.addEventListener('release', () => { SH.lock = null; }); } else { w.release(); SH.lock = null; } }, () => { SH.lock = null; }); }
  if (!want && SH.lock && SH.lock.release) { SH.lock.release().catch(() => {}); SH.lock = null; }
}
document.addEventListener('visibilitychange', awake);
function shakeOff() { removeEventListener('devicemotion', onMove); SH.on = false; awake(); lean(); if (ui.set !== 4) drawPads(); if ($('d-shake').open) drawShake(); }
async function shakeOn() {
  const M = window.DeviceMotionEvent; if (!M) { toast('This device doesn’t share its motion sensor with apps.', 3600); return; } ready(); unlock();
  if (typeof M.requestPermission === 'function') { let ok = ''; try { ok = await M.requestPermission(); } catch (e) {} if (ok !== 'granted') { toast('It needs your OK to feel the phone move. Close the app all the way, open it again, turn Shake on and tap Allow.', 6500); return; } }
  feel = jerks(); Object.assign(SH, { on: true, n: 0, rate: 16, m: 0, log: [], g: null, t: 0 }); if (!SH.id) SH.id = shakeId(); addEventListener('devicemotion', onMove); awake(); lean(); drawPads(); if ($('d-shake').open) drawShake(); setTimeout(() => { if (SH.on && !SH.n) { shakeOff(); toast('No movement came through. This device may not have the sensor, or it’s switched off for this site.', 5000); } }, 1600);
}
function drawShake() {
  const L = rack(), id = shakeId(); $('shake').innerHTML = `<div class="r"><h2 class="x">Shake to play</h2><button data-a="close">Done</button></div><p>Jerk the phone and it plays a voice. The hit lands when you stop or turn round, the way a shaker does. Harder is louder. Keep a good grip.</p>
  <button class="tall ${SH.on ? '' : 'go'}" data-a="sw" aria-pressed="${SH.on}">${SH.on ? 'Turn it off' : 'Turn it on'}<small>${SH.on ? 'It’s listening now. Give it a shake.' : 'Your phone may ask if the app can use motion. Tap Allow.'}</small></button>
  ${SH.on ? '<div class="card"><div class="meter" id="shm"><i></i><b></b></div><p class="num" id="shn">Waiting for a shake…</p></div>' : ''}
  <h3>It plays</h3>${L.length ? chips('sv', L.map(l => [l.id, plainName(l, 1)]), id) : '<p>Put a voice on a pad first.</p>'}
  <h3>Hits</h3>${chips('sw', [[2, 'Both ways'], [1, 'One way']], SH.way)}<p>${SH.way === 2 ? 'Going out and coming back each make a hit, so two shakes give you four. Best for fast pulses.' : 'Only the stroke you start with makes a hit, like a drumstick. Best for single hits.'}</p>
  <div class="sl"><span>How easily it plays</span><output>${pct(SH.sens)}</output><input type="range" id="shs" min="0" max="1" step=".02" value="${SH.sens}" style="${fill(SH.sens, 0, 1)}" aria-label="How easily it plays"></div>
  ${iOS ? '<p>Does “Undo Typing” pop up when you shake? On your iPhone, open Settings, Accessibility, Touch and turn off Shake to Undo.</p>' : ''}`; cancelAnimationFrame(SH.raf); if (SH.on) shakeMeter();
}
function shakeMeter() {                                       // how hard it's moving, where the line is, and how fast the hits are coming
  const el = $('shm'); if (!el || !$('d-shake').open) return; const now = performance.now(); if (now - SH.t > 200) SH.m *= .9; el.firstChild.style.width = Math.min(100, SH.m / .5) + '%'; el.lastChild.style.left = Math.min(98, bite() / .5) + '%';
  const L = SH.log.filter(h => now - h[0] < 1500), k = L.length > 2 ? (L.length - 1) / (L[L.length - 1][0] - L[0][0]) * 1000 : 0, z = SH.log[SH.log.length - 1]; $('shn').textContent = SH.n < 3 ? 'Waiting for a shake…' : `${Math.round(1000 / SH.rate)} readings a second` + (k && now - z[0] < 600 ? ` · ${k.toFixed(1)} hits a second` : z ? ` · last hit ${HITS[z[1]].toLowerCase()}` : ''); SH.raf = requestAnimationFrame(shakeMeter);
}
$('shakeb').onclick = () => { drawShake(); $('d-shake').showModal(); $('d-shake').scrollTop = 0; };
$('shake').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a, x = b.parentNode.dataset.box; if (a === 'close') { $('d-shake').close(); return; } if (a === 'sw') { if (SH.on) shakeOff(); else shakeOn(); return; }
  if (x === 'sv') { SH.id = b.dataset.v; audition(SH.id); } if (x === 'sw') { SH.way = +b.dataset.v; feel = jerks(); } if (x) { keepShake(); drawShake(); drawPads(); }
});
$('shake').addEventListener('input', e => { if (e.target.id !== 'shs') return; SH.sens = +e.target.value; e.target.parentNode.querySelector('output').textContent = pct(SH.sens); keepShake(); });
$('padcfg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.z) { S.zones = S.zones ? 0 : 1; toast(S.zones ? 'Tap the middle for loud, the edge for soft.' : 'Every tap is the same strength.'); } else if (+b.dataset.v) S.padCols = +b.dataset.v; else return; commit(); drawPads(); });
const waitText = () => (mine.wait / 1000).toFixed(2) + ' s';
function tryRoll() {                                          // a short roll on the last pad you played, to hear what the dial does
  if (E.on || FT.on || ctx.state !== 'running') return; const id = lane(ui.nid) ? ui.nid : (rack()[0] || {}).id; if (!id) return; ready(); const z = padRollRate(S.tracks[id]) || 8, gap = z / 48 * quarter(), t0 = ctx.currentTime + .05; delete HELD[id]; const many = 48 / z * 2 + 1; for (let i = 0; i < many; i++) { const at = i * z % 48, [late, push] = stroke(HELD, id, t0 + i * gap, { gap, beat: at === 0 ? 2 : at === 24 ? 1 : 0, exact: true, k: i, len: many }); hit(G, id, t0 + i * gap + late, 2, 0, 0, push); }
}
$('padcfg').addEventListener('input', e => { if (e.target.id !== 'rollwait') return; mine.wait = +e.target.value; e.target.parentNode.querySelector('output').textContent = waitText(); try { localStorage.setItem('drums-wait', mine.wait); } catch (x) {} });
function setRollRate(select) {
  S.roll = Number(select.value);
  commit();
  drawPads();
}
$('quickroll').innerHTML = rollOptions('Roll ');
$('quickroll').onchange = e => setRollRate(e.target);
$('padcfg').addEventListener('change', e => {
  if (e.target.dataset.p === 'rollFeel') tryRoll();
  if (e.target.id === 'rollsel') setRollRate(e.target);
});

$('song').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, s = S.song;
  if (b.id === 'import-song-audio') { $('song-audio-file').click(); return; }
  if (b.id === 'export-song-wav') { openFin('all', 'wav'); return; }
  if (b.id === 'take1') { $('recb').click(); return; } if (b.id === 'sdrop') { S.song = null; commit(); drawAll(); return; }
  if (b.id === 'sampleGuitar') {
    b.disabled = true;
    const beat = S;
    fetch('guitar.mp3').then(async response => {
      if (!response.ok) throw Error('Example unavailable');
      const data = await response.blob();
      if (S === beat && !S.song) await takeFile(new File([data], 'Example guitar.mp3', { type: 'audio/mpeg' }));
    }).catch(() => toast('Couldn’t load the example guitar.')).finally(() => { b.disabled = false; });
    return;
  }
  if (b.id === 'editpins') { openPins(); return; } if (b.id === 'partsb') { openParts(); return; } if (b.id === 'homeb') { openHome(); if (!S.home && hasSong()) findHome(); return; }
  if (b.id === 'sp') { go(); return; }
  if (b.id === 'smute') { s.mute = s.mute ? 0 : 1; b.setAttribute('aria-pressed', !!s.mute); ready().apply(); commit(); return; }
  if (d.h) { S.bpm = ui.hint.bpm * +d.h; s.off = ui.hint.off; commit(); drawAll(); toast('BPM set. If beat 1 lands wrong, move bar 1 by a beat.'); return; }
  if ((b.id === 'one' || d.n) && s.pins && s.pins.length) {
    const n = Number(d.n), delta = Math.abs(n) === 1 ? n * 60 / S.bpm : n;
    const target = b.id === 'one' ? (E.on ? fileAt(heard()) : ui.pos) : barF(0) + delta;
    const time = clamp(Math.round(target * 10000) / 10000, 0, audio.buf.duration);
    const later = s.pins.filter(p => p.bar > 0);
    if (later.length && time >= later[0].time) { toast('Bar 1 must fall before pinned bar ' + (later[0].bar + 1) + '.'); return; }
    s.pins = [{bar: 0, time}, ...later]; commit(); restart(); drawAll(); return;
  }
  if (b.id === 'one') { s.off = Math.round((E.on ? fileAt(heard()) : ui.pos) * 1000) / 1000; commit(); drawAll(); return; }
  if (b.id === 'retap') { openTap(); return; } if (b.id === 'untap') { s.off = s.map[0]; s.map = null; delete s.heard; S.bpm = Math.round(S.bpm * 10) / 10; commit(); drawAll(); return; }
  if (d.n) { const n = +d.n, v = Math.abs(n) === 1 ? n * 60 / S.bpm : n; if (s.map) s.map = s.map.map(x => Math.round((x + v) * 10000) / 10000); s.off = Math.round((s.off + v) * 10000) / 10000; commit(); $('offo').textContent = offText(); drawGrid(); return; }
  if (d.sec) { openSec(S.pats.findIndex(p => p.id === d.sec)); return; } if (b.id === 'addnew') { openNew(); return; } if (b.id === 'repo') { openRep(); return; } if (b.id === 'finish') { openFin(); return; } if (b.id === 'mapo') { openMap(); return; } if (b.id === 'fillout') { fillOut(); return; } if (b.id === 'fillall') { fillOut(true); return; }
  if (d.pa) { const i = S.park.findIndex(p => p.id === d.pa); if (i >= 0 && !full()) { const [p] = S.park.splice(i, 1); addEnd(p); } return; } if (d.pd) { if (!d.sure) { d.sure = 1; b.textContent = 'Sure?'; return; } S.park = S.park.filter(p => p.id !== d.pd); commit(); drawSong(); }
});
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
document.addEventListener('keydown', e => { if (e.key === ' ' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); go(); } if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo); } });
const rw = new ResizeObserver(() => { if (ui.tab === 'beat' && (ui.gw !== $('gs').clientWidth || mine.side && ui.gh !== $('gs').clientHeight)) { const at = $('gs').scrollLeft / bw(), was = mine.side; ui.gw = $('gs').clientWidth; ui.gh = $('gs').clientHeight; drawGrid(); if (was && at > 0) { $('gs').scrollLeft = ui.bar * bw(); fillBars(); } } if ($('d-map').open) drawMap(); }); rw.observe($('gs')); rw.observe($('song')); rw.observe($('mapv'));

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
async function sendApp() { const d = { title: 'Folk N’ Bass Machine', text: 'A drum machine for your phone', url: HOME }; if (navigator.share) try { await navigator.share(d); return; } catch (e) { if (e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(HOME); toast('Link copied'); } catch (e) { toast(HOME, 8000); } }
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
  const dr = d && d.j ? d : await store.get('kv', 'draft'); if (dr && dr.j && !undo.length) { try { await adopt(sane(JSON.parse(dr.j)), null, dr.pend); dirty = !!dr.dirty; const kept = await store.get('beats', S.id); if (kept && kept.j && !saved) saved = kept.j; drawBack(); drawHead(); } catch (e) {} }
  const warm = rack().map(l => l.id);                          // make this beat's sounds before they're needed
  (function next() { const id = warm.shift(); if (id) { voice(id); setTimeout(next, 8); } })();
}

boot({}).then(freeBack);
self.SEQ = { SETLIST, useSet, rolls, tails, get S() { return S; }, get saved() { return saved; }, get G() { return G; }, voice, strikes, stopAll, resetBoxes, unsavedBoxes, mine, SH, jerks, bite, get audio() { return audio; }, E, ui, ctx, bounce, mixdown, F, oneFile, takeFile, fitTaps, barF, barAt, nbars, blocks, pageAt, patAt, lay, sane, goBar, xOf, plan, runOf, barKey, play, stop, C, own, FT, readTake, freeFit, freeKeep, barNotes, PT };}
