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
