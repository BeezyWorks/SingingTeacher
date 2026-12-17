// alignNotes lives in the browser file; load just that function and check it on made-up singing.
const fs = require('fs'), src = fs.readFileSync(__dirname + '/studio/exercises.js', 'utf8');
const a = src.indexOf('function alignNotes'), b = src.indexOf('async function exTune');
const { median, noteName } = require('./pitch.js');
const alignNotes = new Function('median', 'noteName', src.slice(a, b) + '; return alignNotes;')(median, noteName);
const notes = [62, 62, 69, 69, 64, 65, 64, 62].map(midi => ({ midi }));
const sing = (frames, offsets = {}) => notes.flatMap((n, i) => Array.from({ length: frames[i % frames.length] }, () => n.midi + (offsets[i] || 0) / 100));
let ok = true; const check = (c, m) => { if (!c) { ok = false; console.log('FAIL', m); } };
let r = alignNotes(sing([6]), notes); check(r.every(x => x.hit), 'perfect singing hits every note');
r = alignNotes(sing([4, 12, 5, 20, 7, 9, 6, 25]), notes); check(r.every(x => x.hit), 'uneven tempo still hits every note');
r = alignNotes(sing([8], { 2: -80 }), notes); check(!r[2].hit && r[2].cents < -60 && r.filter(x => x.hit).length === 7, 'one flat note is the only miss');
r = alignNotes(sing([8]).map(m => m - 12), notes); check(r.every(x => x.hit), 'an octave down counts');
check(alignNotes(sing([1]), notes) === null, 'too little singing gives nothing');
console.log(ok ? 'align ok' : 'align FAILED'); process.exit(ok ? 0 : 1);
