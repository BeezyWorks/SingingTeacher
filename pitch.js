// YIN pitch detection. Returns Hz, or null for silence/unpitched.
function yin(buf, rate) {
  let rms = 0; for (const v of buf) rms += v * v;
  if (Math.sqrt(rms / buf.length) < 0.01) return null;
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
if (typeof module !== 'undefined') module.exports = { yin, measure };
