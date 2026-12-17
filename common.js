// Shared by the lessons: talking to the server, sound in and out, and the screen.
const $ = id => document.getElementById(id);
const session = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
let lines = {}, ctx, stream, streamId, speaking, gate = 0.01;
let band = 25; // half-height of the green target band, in cents

// The one line that says what is happening: '', 'recording' or 'busy' (with seconds elapsed once it drags).
// Stage cues and a level meter, so it is always clear what to do and whether the mic hears you.
document.head.insertAdjacentHTML('beforeend', `<style>
#status.listen{color:#2563eb}
#status.go{color:#fff;background:#16a34a;display:inline-block;padding:2px 14px;border-radius:8px}
#meter{height:8px;background:#8883;border-radius:4px;margin:6px 0}#meter i{display:block;height:100%;width:0;background:#16a34a;border-radius:4px}
</style>`);
$('c').insertAdjacentHTML('afterend', '<div id="meter"><i></i></div>');
$('buttons').insertAdjacentHTML('beforebegin', '<div id="coach"></div>');
const coachBox = (...lines) => { $('coach').replaceChildren(...lines.filter(Boolean).map(t => Object.assign(document.createElement('p'), { textContent: t }))); };
let ticker;
function status(text, mode = '') {
  clearInterval(ticker);
  const el = $('status'), start = Date.now();
  el.textContent = text; el.className = mode;
  if (mode === 'busy') ticker = setInterval(() => {
    const s = Math.round((Date.now() - start) / 1000);
    if (s >= 3) el.textContent = `${text} ${s} s`;
  }, 1000);
}
const post = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
};
// Speech belongs to the screen it was started on: leaving the screen stops it, and a voice that
// arrives late for a screen you have already left is dropped.
let screenId = 0;
function leave() { screenId++; try { speaking?.stop(); } catch { /* already finished */ } speaking = null; }
async function play(url, forScreen = screenId) {
  try { speaking?.stop(); } catch { /* already finished */ }
  try {
    const buffer = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    if (forScreen !== screenId) return;
    const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(ctx.destination); src.start();
    speaking = src;
  } catch { /* the line is on screen as well */ }
}
function show(id, step, title) {
  leave();
  $('step').textContent = step; $('title').textContent = title;
  $('say').textContent = lines[id]; $('big').textContent = ''; status('');
  draw([]); play(`audio/${id}.m4a`);
}
// Waits for one of the buttons; resolves with its label.
const choose = (...labels) => new Promise(resolve => {
  $('buttons').replaceChildren(...labels.map((label, i) => {
    const b = document.createElement('button'); b.textContent = label; if (!i) b.className = 'main';
    b.onclick = () => { leave(); $('buttons').replaceChildren(); resolve(label); };
    return b;
  }));
});
// The mic stays open for the whole lesson. Between takes it drives the ambient pitch strip;
// during a take, `tap` receives each chunk instead.
let listener, tap = null, lastHeard = 0;
document.head.insertAdjacentHTML('beforeend', '<style>#ambient{height:1.6em;color:#8889;font-variant-numeric:tabular-nums}#notice{color:#b45309;font-size:15px}</style>');
$('big').insertAdjacentHTML('afterend', '<div id="ambient"></div>');
$('say').insertAdjacentHTML('afterend', '<p id="notice"></p>');
// A scrolling picture of your voice between takes, centred on wherever you are singing.
let ambientTarget = null, traceHistory = [], traceCentre = null;
$('c').insertAdjacentHTML('afterend', '<canvas id="trace" width="640" height="110" style="height:110px;margin-top:6px"></canvas>');
function drawTrace() {
  const g = $('trace').getContext('2d'), per = 110 / 12;
  const voiced = traceHistory.filter(m => m !== null);
  const aim = voiced.length ? median(voiced.slice(-60)) : (ambientTarget ?? traceCentre ?? 52);
  traceCentre = traceCentre === null ? aim : traceCentre + (aim - traceCentre) * 0.08;
  const y = m => 55 - (m - traceCentre) * per;
  g.clearRect(0, 0, 640, 110);
  if (ambientTarget !== null) { g.fillStyle = '#2a23'; g.fillRect(0, y(ambientTarget) - band / 100 * per, 640, 2 * band / 100 * per); }
  g.font = '11px system-ui'; g.fillStyle = '#8889'; g.strokeStyle = '#8882';
  for (let k = Math.floor(traceCentre - 6); k <= Math.ceil(traceCentre + 6); k++) {
    if ([1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12)) continue; // naturals only, to keep it quiet
    g.beginPath(); g.moveTo(34, y(k)); g.lineTo(640, y(k)); g.stroke(); g.fillText(noteName(k), 2, y(k) + 4);
  }
  g.strokeStyle = '#e8720c'; g.lineWidth = 2.5; g.beginPath();
  let pen = false;
  traceHistory.forEach((m, i) => {
    if (m === null) { pen = false; return; }
    const x = 640 - (traceHistory.length - i) * 3;
    if (pen) g.lineTo(x, y(m)); else g.moveTo(x, y(m));
    pen = true;
  });
  g.stroke(); g.lineWidth = 1;
}
// Buttons that play a note for as long as they are held (or a key is held).
document.head.insertAdjacentHTML('beforeend', '<style>#holdbar button{touch-action:none;user-select:none}#holdbar button.held{background:#16a34a;color:#fff}</style>');
$('buttons').insertAdjacentHTML('afterend', '<div id="holdbar"></div>');
let holdKeys = {};
window.addEventListener('keydown', e => { if (!e.repeat && holdKeys[e.key]) { e.preventDefault(); holdKeys[e.key].down(); } });
window.addEventListener('keyup', e => holdKeys[e.key]?.up());
function setHoldNotes(items) {
  Object.values(holdKeys).forEach(k => k.up());
  holdKeys = {};
  $('holdbar').replaceChildren(...items.map(({ label, midi, key }) => {
    const b = document.createElement('button');
    b.textContent = `${label}${key ? ` (${key === ' ' ? 'space' : key})` : ''}`;
    let stop = null;
    const down = () => { if (ctx && !stop) { stop = tone(midi); b.classList.add('held'); } };
    const up = () => { stop?.(); stop = null; b.classList.remove('held'); };
    b.onpointerdown = e => { e.preventDefault(); down(); };
    b.onpointerup = b.onpointerleave = b.onpointercancel = up;
    if (key) holdKeys[key] = { down, up };
    return b;
  }));
}
function listen() {
  listener?.node.disconnect(); listener?.src.disconnect();
  const src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(2048, 1, 1);
  node.onaudioprocess = e => {
    const d = e.inputBuffer.getChannelData(0);
    $('meter').firstChild.style.width = Math.min(100, rmsOf(d) * 600) + '%';
    if (tap) return tap(d.slice());
    const f = yin(d, ctx.sampleRate, gate);
    traceHistory.push(f ? toMidi(f) : null); if (traceHistory.length > 210) traceHistory.shift();
    drawTrace();
    if (f) { lastHeard = Date.now(); const m = toMidi(f), cents = Math.round((m - Math.round(m)) * 100);
      $('ambient').textContent = `♪ ${noteName(m)} ${cents >= 0 ? '+' : ''}${cents}¢`; }
    else if (Date.now() - lastHeard > 500) $('ambient').textContent = '';
  };
  src.connect(node); node.connect(ctx.destination); listener = { src, node };
}
async function microphone() {
  const id = $('mic').value;
  if (stream && streamId === id) return;
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: id ? { exact: id } : undefined,
    echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  streamId = id;
  if ($('mic').options.length === 1)
    for (const d of await navigator.mediaDevices.enumerateDevices())
      if (d.kind === 'audioinput' && d.label) $('mic').add(new Option(d.label, d.deviceId));
  const builtIn = !id && [...$('mic').options].find(o => /MacBook.*Microphone/i.test(o.text) && !/default/i.test(o.text));
  if (builtIn) { $('mic').value = builtIn.value; return microphone(); }
  listen();
  $('notice').textContent = /pods|bluetooth|beats/i.test(stream.getAudioTracks()[0].label)
    ? 'Your microphone is your earbuds. Using them as the mic makes the sound thinner, so notes may play and record worse. The built-in mic works better.' : '';
}
function draw(midis, target) {
  const g = $('c').getContext('2d'), v = midis.filter(m => m !== null);
  const centre = target ?? (v.length ? median(v) : 60);
  g.clearRect(0, 0, 640, 200);
  if (target !== undefined) { g.fillStyle = '#2a23'; g.fillRect(0, 100 - band / 5, 640, band * 0.4); }
  g.fillStyle = '#e8720c';
  midis.forEach((m, i) => m !== null && g.fillRect(i * 640 / Math.max(120, midis.length), Math.max(0, Math.min(195, 100 - (m - centre) * 20)), 5, 5));
}
// Records until Stop or the time limit. With a target, the trace is drawn against it in the nearest octave.
// onFrame(midi, frameSeconds, secondsLeft) may return true to finish early. A blind take shows no pitch.
async function record(seconds, target, { onFrame, blind } = {}) {
  speaking?.stop();
  await microphone();
  $('ambient').textContent = '';
  const chunks = [], live = [], began = Date.now();
  let finish;
  const early = new Promise(r => finish = r);
  traceHistory = [];
  $('trace').getContext('2d').clearRect(0, 0, 640, 110);
  tap = d => {
    chunks.push(d);
    const f = yin(d, ctx.sampleRate, gate);
    let m = f ? toMidi(f) : null;
    if (m !== null && target !== undefined) m -= 12 * Math.round((m - target) / 12);
    live.push(m); draw(blind ? [] : live, blind ? undefined : target);
    const left = Math.max(0, Math.ceil(seconds - (Date.now() - began) / 1000));
    if (onFrame) { if (onFrame(m, d.length / ctx.sampleRate, left)) finish(); }
    else status(`Recording, ${left} s left${m === null || blind ? '' : ` (${noteName(m)})`}`, 'recording');
  };
  status(`Recording, ${seconds} s left`, 'recording');
  let timer;
  await Promise.race([choose("I'm done"), early,
    new Promise(r => timer = setTimeout(r, seconds * 1000))]);
  tap = null; clearTimeout(timer); $('buttons').replaceChildren(); status('Working it out…', 'busy');
  await new Promise(r => setTimeout(r, 50)); // let that paint before the analysis
  const samples = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0; for (const c of chunks) { samples.set(c, o); o += c.length; }
  return samples;
}
function wav(s, rate) {
  const v = new DataView(new ArrayBuffer(44 + s.length * 2));
  const str = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + s.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, s.length * 2, true);
  s.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([v], { type: 'audio/wav' });
}
const base64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
// A soft organ-like note. Without a length it holds until the returned function is called.
function tone(midi, seconds) {
  const g = ctx.createGain(), t = ctx.currentTime;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.05);
  if (seconds) { g.gain.setValueAtTime(0.18, t + seconds - 0.2); g.gain.linearRampToValueAtTime(0, t + seconds); }
  g.connect(ctx.destination);
  const oscillators = (midi < 50 ? [[1, 1], [2, 0.5], [3, 0.3], [4, 0.2]] : [[1, 1], [2, 0.3], [3, 0.15]]).map(([n, level]) => {
    const o = ctx.createOscillator(), h = ctx.createGain();
    o.frequency.value = n * toHz(midi); h.gain.value = level; o.connect(h).connect(g); o.start(t);
    if (seconds) o.stop(t + seconds);
    return o;
  });
  return () => { g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); oscillators.forEach(o => o.stop(ctx.currentTime + 0.3)); };
}
