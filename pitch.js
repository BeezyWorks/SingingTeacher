// YIN pitch detection. Returns Hz, or null for silence/unpitched.
function yin(buf, rate, gate = 0.01) {
  let rms = 0; for (const v of buf) rms += v * v;
  if (Math.sqrt(rms / buf.length) < gate) return null;
  const min = Math.floor(rate / 1000), max = Math.floor(rate / 70), n = buf.length - max;
  const d = new Float32Array(max + 1); let sum = 0; d[0] = 1;
  for (let t = 1; t <= max; t++) {
    let s = 0; for (let i = 0; i < n; i++) { const x = buf[i] - buf[i + t]; s += x * x; }
    sum += s; d[t] = sum ? s * t / sum : 1;
  }
  for (let t = min; t < max; t++) if (d[t] < 0.15) {
    while (t + 1 < max && d[t + 1] < d[t]) t++;
    const a = d[t - 1], b = d[t], c = d[t + 1], k = a - 2 * b + c;
    return rate / (t + (k ? (a - c) / (2 * k) : 0));
  }
  return null;
}
// Summary of a take against a target frequency, in cents (100 = one semitone).
function measure(samples, rate, target) {
  const size = 2048, hop = Math.floor(rate / 20), track = [];
  for (let i = 0; i + size <= samples.length; i += hop) {
    const f = yin(samples.subarray(i, i + size), rate);
    track.push(f ? Math.round(1200 * Math.log2(f / target)) : null);
  }
  const v = track.filter(x => x !== null);
  if (!v.length) return { voiced_seconds: 0 };
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const median = [...v].sort((a, b) => a - b)[v.length >> 1];
  const third = Math.max(1, Math.floor(v.length / 3));
  return {
    voiced_seconds: +(v.length / 20).toFixed(1),
    median_cents_off: median,
    drift_cents: Math.round(mean(v.slice(-third)) - mean(v.slice(0, third))),
    percent_within_25_cents: Math.round(100 * v.filter(x => Math.abs(x) <= 25).length / v.length),
    cents_per_50ms: track,
  };
}
const FPS = 20;
const toMidi = hz => 69 + 12 * Math.log2(hz / 440);
const toHz = midi => 440 * 2 ** ((midi - 69) / 12);
const noteName = m => ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const rmsOf = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));

// One fractional MIDI note (or null) every 50 ms.
function midiTrack(samples, rate, gate) {
  const size = 2048, hop = Math.floor(rate / FPS), out = [];
  for (let i = 0; i + size <= samples.length; i += hop) {
    const f = yin(samples.subarray(i, i + size), rate, gate);
    out.push(f ? toMidi(f) : null);
  }
  return out;
}
// Frames that agree with both neighbours: drops clicks, octave glitches and breaths.
const continuous = t => t.filter((m, i) => m !== null && t[i - 1] != null && t[i + 1] != null &&
  Math.abs(t[i - 1] - m) < 1 && Math.abs(t[i + 1] - m) < 1);
// Lowest and highest notes actually held in a take (needs about half a second of singing).
function extent(track) {
  const v = continuous(track).sort((a, b) => a - b);
  if (v.length < 10) return null;
  return { low: v[Math.floor(v.length * 0.05)], high: v[Math.floor(v.length * 0.95)], middle: v[v.length >> 1] };
}
// How well a take matched a target note, counting any octave as the same note.
function matchScore(track, target) {
  const v = track.filter(m => m !== null);
  if (v.length < 10) return null;
  const octave = Math.round((median(v) - target) / 12);
  const cents = track.map(m => m === null ? null : Math.round((m - target - 12 * octave) * 100));
  const sung = cents.filter(c => c !== null);
  let run = 0, settled = null;
  for (let i = 0; i < sung.length && settled === null; i++) {
    run = Math.abs(sung[i]) <= 35 ? run + 1 : 0;
    if (run === 5) settled = (i - 4) / FPS;
  }
  const body = sung.slice(Math.min(6, sung.length - 5)); // ignore the first 0.3 s
  const off = median(body);
  return { octave, median_cents_off: off, wobble_cents: median(body.map(c => Math.abs(c - off))),
    percent_within_25_cents: Math.round(100 * body.filter(c => Math.abs(c) <= 25).length / body.length),
    seconds_to_find_note: settled, cents };
}
// Notes to practise on: spread through the range, clear of its edges, in mixed order.
function practiceNotes(low, high, count = 8) {
  let a = Math.ceil(low + 2), b = Math.floor(high - 2);
  if (b - a < 2) { a = Math.round((low + high) / 2) - 1; b = a + 2; }
  const n = Array.from({ length: count }, (_, i) => Math.round(a + (b - a) * i / (count - 1)));
  return n.map((_, i) => n[(i * 3 + Math.floor(count / 2)) % count]);
}
// Lesson 2: how close, and for how long, counts as having landed on a note.
const LEVELS = [{ cents: 50, hold: 1 }, { cents: 35, hold: 1.5 }, { cents: 25, hold: 2 }];
// Signed cents from the target, counting any octave as the same note.
const centsFrom = (midi, target) => Math.round((midi - target - 12 * Math.round((midi - target) / 12)) * 100);
function holdTracker({ cents, hold }) {
  const recent = [];
  let held = 0, elapsed = 0;
  return (off, seconds) => { // off: cents from target, or null for silence
    elapsed += seconds;
    recent.push(off); if (recent.length > 3) recent.shift();
    const v = recent.filter(x => x !== null);
    const smooth = off === null || !v.length ? null : median(v);
    if (smooth !== null && Math.abs(smooth) <= cents) held += seconds;
    else held = Math.max(0, held - 2 * seconds); // a brief slip costs some progress, not all of it
    return { off: smooth, progress: Math.min(1, held / hold), landed: held >= hold, elapsed };
  };
}
// Eight notes, starting on the comfortable one and working outwards.
const findNotes = home => [0, 2, -2, 4, -4, 5, -5, 7].map(d => Math.round(home) + d);
const guidePoints = seconds => Math.round(Math.max(50, 100 - 5 * Math.max(0, seconds - 2)));
const memoryPoints = score => Math.max(0, 100 - Math.abs(score.median_cents_off));
// Notes to try cold: ones last missed, then ones never tried, within reach of the comfortable note.
function coldNotes(history, home, max = 6, range = null) {
  const h = Math.round(home), reach = [-8, -3, 8, 1, -6, 6, 3, -1].map(d => h + d);
  const missed = Object.keys(history).map(Number).filter(n => Math.abs(history[n]) > 35 && Math.abs(n - h) <= 11)
    .sort((a, b) => Math.abs(history[b]) - Math.abs(history[a]));
  // notes at the very edge of the voice are a stretch: they are always included, but last
  const edge = n => range && (n < range.low + 3 || n > range.high - 3);
  const fresh = reach.filter(n => !(n in history)).slice(0, Math.max(0, max - missed.length));
  return [...missed.filter(n => !edge(n)), ...fresh, ...missed.filter(edge)];
}
// Holding one note while another sounds: time on your own note, and time pulled onto the other one.
function holdScore(track, target, other, cents = 35) {
  const v = track.filter(m => m !== null).slice(FPS / 2); // the first half second is finding it
  if (v.length < FPS) return null;
  const share = note => Math.round(100 * v.filter(m => Math.abs(centsFrom(m, note)) <= cents).length / v.length);
  return { on_your_note: share(target), on_the_other_note: share(other), median_cents_off: median(v.map(m => centsFrom(m, target))) };
}
if (typeof module !== 'undefined') module.exports = { yin, measure, midiTrack, extent, matchScore, practiceNotes, noteName, toMidi, toHz, median, rmsOf, LEVELS, centsFrom, holdTracker, findNotes, guidePoints, memoryPoints, coldNotes, holdScore };
