// The game's scoring, on made-up singing: time spent inside each gap decides each gate.
const fs = require('fs'), src = fs.readFileSync(__dirname + '/studio/exercises.js', 'utf8');
const a = src.indexOf('function gameScorer'), b = src.indexOf('const GAME_LEVELS');
const { median, noteName } = require('./pitch.js');
const gameScorer = new Function('median', 'noteName', src.slice(a, b) + '; return gameScorer;')(median, noteName);
const notes = [{ midi: 50, start: 0, dur: 2 }, { midi: 54, start: 2, dur: 2 }, { midi: 52, start: 4, dur: 2 }];
const run = (sing, tol = 60) => { const s = gameScorer(notes, 1, tol); for (let t = 0; t < 6; t += 0.05) s.feed(t, sing(t), 0.05); return s.results(); };
let ok = true; const check = (c, m) => { if (!c) { ok = false; console.log('FAIL', m); } };
let r = run(t => notes.find(n => t >= n.start && t < n.start + n.dur).midi); check(r.every(x => x.hit), 'perfect singing clears every gate');
r = run(t => notes.find(n => t >= n.start && t < n.start + n.dur).midi - 12); check(r.every(x => x.hit), 'an octave down still clears');
r = run(t => t < 2 ? 50 : t < 4 ? 52 : 52); check(r[0].hit && !r[1].hit && r[2].hit && r[1].cents === -200, 'the middle gate is missed, 200 cents flat');
r = run(t => t < 0.4 ? 47 : 50); check(r[0].hit, 'a late scoop at the start of a gate is forgiven');
r = run(() => null); check(r.every(x => !x.hit && !x.heard), 'silence clears nothing');
r = run(t => notes.find(n => t >= n.start && t < n.start + n.dur).midi + 0.8, 100); check(r.every(x => x.hit), 'wide gaps forgive 80 cents');
r = run(t => notes.find(n => t >= n.start && t < n.start + n.dur).midi + 0.8, 40); check(r.every(x => !x.hit), 'narrow gaps do not');
console.log(ok ? 'game ok' : 'game FAILED'); process.exit(ok ? 0 : 1);
