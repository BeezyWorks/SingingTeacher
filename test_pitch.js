const assert = require('assert');
const { measure } = require('./pitch.js');
const rate = 48000;
const tone = (hz, secs) => Float32Array.from({ length: rate * secs }, (_, i) =>
  0.3 * Math.sin(2 * Math.PI * hz * i / rate) + 0.15 * Math.sin(4 * Math.PI * hz * i / rate));
for (const target of [82.41, 130.81, 261.63, 523.25])
  for (const off of [-50, 0, 30]) {
    const m = measure(tone(target * 2 ** (off / 1200), 1), rate, target);
    assert(Math.abs(m.median_cents_off - off) <= 3, `${target} ${off}: ${m.median_cents_off}`);
  }
assert.strictEqual(measure(new Float32Array(rate), rate, 220).voiced_seconds, 0);
console.log('pitch ok');

const { midiTrack, extent, matchScore, practiceNotes, noteName, toHz } = require('./pitch.js');
const join = (...a) => { const o = new Float32Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
assert.strictEqual(noteName(60), 'C4');
const e = extent(midiTrack(join(tone(toHz(45), 1), tone(toHz(57), 1), tone(toHz(64), 1)), rate));
assert(Math.abs(e.low - 45) < 0.1 && Math.abs(e.high - 64) < 0.1, JSON.stringify(e));
const s = matchScore(midiTrack(join(tone(toHz(49), 0.5), tone(toHz(51.9), 2)), rate), 64); // an octave down, 10 cents flat
assert.strictEqual(s.octave, -1);
assert(Math.abs(s.median_cents_off + 10) <= 3, s.median_cents_off);
assert(s.seconds_to_find_note > 0.3 && s.seconds_to_find_note < 0.7, s.seconds_to_find_note);
assert.strictEqual(matchScore(midiTrack(new Float32Array(rate), rate), 60), null);
for (const [lo, hi] of [[43, 64], [55, 57]]) {
  const n = practiceNotes(lo, hi);
  assert.strictEqual(n.length, 8);
  assert(n.every(x => x >= lo - 1 && x <= hi + 1), n.join());
}
console.log('calibration maths ok');

const { LEVELS, centsFrom, holdTracker, findNotes, guidePoints, memoryPoints } = require('./pitch.js');
assert.strictEqual(centsFrom(51.2, 63), 20);
assert.strictEqual(centsFrom(62.9, 63), -10);
const run = (offs) => { const t = holdTracker(LEVELS[0]); return offs.map(o => t(o, 0.05)); };
assert(run(Array(21).fill(10)).at(-1).landed);
assert(!run(Array(19).fill(10)).at(-1).landed);
assert(!run(Array(100).fill(80)).some(x => x.landed));
assert(!run(Array(100).fill(null)).some(x => x.landed));
assert(run([...Array(12).fill(0), 200, 200, 200, ...Array(14).fill(0)]).at(-1).landed, 'a short slip is forgiven');
assert.strictEqual(findNotes(50.7)[0], 51);
assert.strictEqual(guidePoints(1), 100); assert.strictEqual(guidePoints(30), 50);
assert.strictEqual(memoryPoints({ median_cents_off: -30 }), 70);
assert.strictEqual(memoryPoints({ median_cents_off: 200 }), 0);
console.log('lesson 2 rules ok');

const { coldNotes, holdScore } = require('./pitch.js');
assert.deepStrictEqual(coldNotes({ 43: 209, 48: 188, 59: -555, 51: -4 }, 51).slice(0, 3), [59, 43, 48]);
assert(!coldNotes({ 51: -4 }, 51).includes(51), 'a note already got is not retried');
assert.strictEqual(coldNotes({}, 51).length, 6);
assert.strictEqual(holdScore(Array(100).fill(55), 55, 48).on_your_note, 100);
assert.strictEqual(holdScore(Array(100).fill(60), 55, 48).on_the_other_note, 100);
assert.strictEqual(holdScore(Array(100).fill(null), 55, 48), null);
console.log('lesson 3 rules ok');

const ordered = coldNotes({ 43: 209, 48: 188, 59: -555 }, 51, 6, { low: 41, high: 64.7 });
assert.deepStrictEqual(ordered.slice(0, 2), [59, 48]);
assert.strictEqual(ordered.at(-1), 43, 'a missed note at the edge of the voice goes last');
console.log('edge ordering ok');

const { takeFeatures } = require('./pitch.js');
const glide = (hz0, hz1, secs, amp = 0.3) => { const o = new Float32Array(rate * secs); let ph = 0;
  for (let i = 0; i < o.length; i++) { const hz = hz0 + (hz1 - hz0) * Math.min(1, i / (o.length * 0.3)); ph += 2 * Math.PI * hz / rate; o[i] = amp * Math.sin(ph) + amp / 2 * Math.sin(2 * ph); } return o; };
const scoop = takeFeatures(glide(toHz(57) * 2 ** (-60 / 1200), toHz(57), 2), rate, 57);   // starts 60 cents flat, rises to the note
assert(scoop.heard && scoop.start_cents < -25 && Math.abs(scoop.end_cents) <= 5 && scoop.drift_cents > 25, JSON.stringify([scoop.start_cents, scoop.end_cents]));
const steady = takeFeatures(tone(toHz(57), 2), rate, 57);
assert(Math.abs(steady.cents_median) <= 3 && steady.wobble_cents <= 3 && Math.abs(steady.drift_cents) <= 4 && steady.seconds_to_settle <= 0.1, JSON.stringify(steady));
assert(steady.aperiodicity < 0.1 && steady.brightness_hz > 150 && steady.brightness_hz < 2000, JSON.stringify([steady.aperiodicity, steady.brightness_hz]));
const octaveDown = takeFeatures(tone(toHz(45), 2), rate, 57);
assert.strictEqual(octaveDown.octave, -1); assert(Math.abs(octaveDown.cents_median) <= 3);
const quiet = takeFeatures(tone(toHz(57), 2).map(v => v * 0.3), rate, 57), loud = takeFeatures(tone(toHz(57), 2), rate, 57);
assert(loud.loudness_db - quiet.loudness_db > 8);
assert.strictEqual(takeFeatures(new Float32Array(rate), rate, 57).heard, false);
console.log('take features ok');
