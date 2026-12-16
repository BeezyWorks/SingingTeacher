// The first lesson: calibrates the microphone, the voice and the teacher models.
const $ = id => document.getElementById(id);
const session = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const profile = { session, takes: {} };
let lines = {}, ctx, stream, streamId, speaking, gate = 0.01;

// The one line that says what is happening: '', 'recording' or 'busy' (with seconds elapsed once it drags).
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
async function play(url) {
  speaking?.stop();
  try {
    const buffer = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const src = ctx.createBufferSource(); src.buffer = buffer; src.connect(ctx.destination); src.start();
    speaking = src;
  } catch { /* the line is on screen as well */ }
}
function show(id, step, title) {
  $('step').textContent = step; $('title').textContent = title;
  $('say').textContent = lines[id]; $('big').textContent = ''; status('');
  draw([]); play(`audio/${id}.m4a`);
}
// Waits for one of the buttons; resolves with its label.
const choose = (...labels) => new Promise(resolve => {
  $('buttons').replaceChildren(...labels.map((label, i) => {
    const b = document.createElement('button'); b.textContent = label; if (!i) b.className = 'main';
    b.onclick = () => { $('buttons').replaceChildren(); resolve(label); };
    return b;
  }));
});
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
}
function draw(midis, target) {
  const g = $('c').getContext('2d'), v = midis.filter(m => m !== null);
  const centre = target ?? (v.length ? median(v) : 60);
  g.clearRect(0, 0, 640, 200);
  if (target !== undefined) { g.fillStyle = '#2a23'; g.fillRect(0, 100 - 0.25 * 20, 640, 10); }
  g.fillStyle = '#e8720c';
  midis.forEach((m, i) => m !== null && g.fillRect(i * 640 / Math.max(120, midis.length), 100 - (m - centre) * 20, 5, 5));
}
// Records until Stop or the time limit. With a target, the trace is drawn against it in the nearest octave.
async function record(seconds, target) {
  speaking?.stop();
  await microphone();
  const src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(2048, 1, 1);
  const chunks = [], live = [];
  node.onaudioprocess = e => {
    const d = e.inputBuffer.getChannelData(0).slice(); chunks.push(d);
    const f = yin(d, ctx.sampleRate, gate);
    let m = f ? toMidi(f) : null;
    if (m !== null && target !== undefined) m -= 12 * Math.round((m - target) / 12);
    live.push(m); draw(live, target);
    const left = Math.max(0, Math.ceil(seconds - (Date.now() - began) / 1000));
    status(`Recording, ${left} s left${m === null ? '' : ` (${noteName(m)})`}`, 'recording');
  };
  const began = Date.now();
  status(`Recording, ${seconds} s left`, 'recording');
  src.connect(node); node.connect(ctx.destination);
  let timer;
  await Promise.race([choose("I'm done"), new Promise(r => timer = setTimeout(r, seconds * 1000))]);
  clearTimeout(timer); node.disconnect(); src.disconnect(); $('buttons').replaceChildren(); status('Working it out…', 'busy');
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
async function save(name, samples, data) {
  profile.takes[name] = data;
  try { await post('/take', { name, audio: await base64(wav(samples, ctx.sampleRate)), profile }); }
  catch (e) { status('Could not save this take: ' + e.message); }
}
// One recorded step, repeated until it yields a result the singer is happy to keep.
async function take({ name, seconds, target, analyse, describe, reference }) {
  for (;;) {
    const hear = reference !== undefined;
    if (await choose(hear ? 'Hear the note, then sing' : 'Record', 'Skip') === 'Skip') return null;
    if (hear) { // recording starts after the note ends, so it can't leak into the take
      speaking?.stop(); tone(reference, 1.8); status('Listen to the note…', 'busy');
      await new Promise(r => setTimeout(r, 2000));
    }
    const samples = await record(seconds, target);
    const result = analyse(samples);
    if (!result) { status("I didn't get enough sound. Try again, a little closer to the mic."); continue; }
    status('✓ ' + describe(result));
    if (await choose('Next', 'Do it again') === 'Next') { status('Saving…', 'busy'); await save(name, samples, result); return result; }
  }
}
function tone(midi, seconds) {
  const g = ctx.createGain(), t = ctx.currentTime;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.05);
  g.gain.setValueAtTime(0.18, t + seconds - 0.2); g.gain.linearRampToValueAtTime(0, t + seconds);
  g.connect(ctx.destination);
  for (const [n, level] of [[1, 1], [2, 0.3], [3, 0.15]]) {
    const o = ctx.createOscillator(), h = ctx.createGain();
    o.frequency.value = n * toHz(midi); h.gain.value = level; o.connect(h).connect(g); o.start(t); o.stop(t + seconds);
  }
}
const pitched = samples => extent(midiTrack(samples, ctx.sampleRate, gate));
const level = samples => +rmsOf(samples).toFixed(4);

async function lesson() {
  lines = await (await fetch('lesson.json')).json();
  await choose('Start');
  ctx = new AudioContext(); await ctx.resume();
  show('welcome', 'Start', 'Welcome');
  await microphone();
  await choose("I'm ready");

  show('quiet', 'Step 1 of 5', 'The room');
  await choose('Measure');
  const noise = await record(3);
  profile.noise_rms = level(noise);
  gate = Math.min(0.02, Math.max(0.003, profile.noise_rms * 3));
  await save('room', noise, { rms: profile.noise_rms, gate, mic: stream.getAudioTracks()[0].label, sample_rate: ctx.sampleRate });

  show('speak', 'Step 2 of 5', 'Speaking voice');
  const speech = await take({ name: 'speaking', seconds: 8,
    // speech slides between notes, so take any voiced frames rather than held ones
    analyse: s => { const v = midiTrack(s, ctx.sampleRate, gate).filter(m => m !== null); return v.length < 6 ? null : { note: median(v), rms: level(s) }; },
    describe: r => `You speak around ${noteName(r.note)}.` });
  if (speech) profile.speaking_note = speech.note;

  show('comfy', 'Step 3 of 5', 'Your comfortable note');
  const comfy = await take({ name: 'comfortable', seconds: 8,
    analyse: s => { const e = pitched(s); return e && { note: e.middle, rms: level(s) }; },
    describe: r => `That was ${noteName(r.note)}.` });
  const home = Math.round(comfy?.note ?? speech?.note ?? 52);
  profile.comfortable_note = home;

  const ends = {};
  for (const end of ['low', 'high']) {
    show(end, 'Step 3 of 5', end === 'low' ? 'Your lowest notes' : 'Your highest notes');
    ends[end] = await take({ name: end, seconds: 25, analyse: pitched, describe: e => `You reached ${noteName(e[end])}.` });
  }
  const low = Math.min(home, ends.low?.low ?? home - 5), high = Math.max(home, ends.high?.high ?? home + 7);
  profile.range = { low: +low.toFixed(1), high: +high.toFixed(1), low_name: noteName(low), high_name: noteName(high) };

  show('match', 'Step 4 of 5', 'Match the note');
  await choose("Let's go");
  profile.matches = [];
  const notes = practiceNotes(low, high);
  for (const [i, note] of notes.entries()) {
    $('step').textContent = `Step 4 of 5: note ${i + 1} of ${notes.length}`;
    $('big').textContent = noteName(note); status(''); draw([], note);
    const r = await take({ name: `match-${i + 1}`, seconds: 5, target: note, reference: note,
      analyse: s => matchScore(midiTrack(s, ctx.sampleRate, gate), note),
      describe: r => `${Math.abs(r.median_cents_off) <= 15 ? 'Right on it' : `${Math.abs(r.median_cents_off)} cents ${r.median_cents_off < 0 ? 'flat' : 'sharp'}`}` +
        `${r.octave ? `, ${Math.abs(r.octave)} octave ${r.octave < 0 ? 'down' : 'up'}` : ''}. In tune ${r.percent_within_25_cents}% of the time.` });
    if (r) { const { cents, ...summary } = r; profile.matches.push({ note: noteName(note), ...summary }); }
  }

  const tones = {};
  for (const kind of ['normal', 'breathy', 'tight']) {
    show(kind, 'Step 5 of 5', `Tone: ${kind}`);
    $('big').textContent = noteName(home);
    await take({ name: kind, seconds: 6, target: home, reference: home,
      analyse: s => { if (!pitched(s)) return null; tones[kind] = s; return { rms: level(s) }; },
      describe: () => 'Got it.' });
  }

  show('done', 'All done', 'What we found');
  report();
  if (Object.keys(tones).length === 3) {
    status('The models are listening to your three takes…', 'busy');
    try { profile.tone_test = (await post('/tone', {})).results; } catch (e) { profile.tone_test = [{ model: 'all', error: e.message }]; }
  }
  status('Your teacher is thinking…', 'busy');
  try {
    const t = await post('/teacher', { profile });
    profile.teacher = t.text;
    report();
    if (t.audio) play(t.audio);
  } catch (e) { report(); $('report').prepend(Object.assign(document.createElement('p'), { textContent: 'The teacher is unavailable: ' + e.message })); }
  await post('/take', { name: 'profile', profile }).catch(() => {});
  status('Saved.');
}
function report() {
  const box = $('report'); box.replaceChildren();
  const add = (tag, text, parent = box) => parent.appendChild(Object.assign(document.createElement(tag), { textContent: text ?? '' }));
  const table = rows => { const t = add('table'); for (const row of rows) { const tr = add('tr', '', t); row.forEach(c => add('td', c, tr)); } };
  if (profile.teacher) { add('h2', 'Your teacher'); add('pre', profile.teacher); }
  add('h2', 'Your voice');
  table([['Range', `${profile.range.low_name} to ${profile.range.high_name}`], ['Comfortable note', noteName(profile.comfortable_note)]]);
  if (profile.matches.length) {
    add('h2', 'Pitch matching');
    table([['Note', 'Cents off', 'In tune', 'Seconds to find it'], ...profile.matches.map(m =>
      [m.note, (m.median_cents_off > 0 ? '+' : '') + m.median_cents_off, m.percent_within_25_cents + '%', m.seconds_to_find_note ?? '—'])]);
  }
  if (profile.tone_test) {
    add('h2', 'Can the models hear tone?');
    table(profile.tone_test.map(r => [r.model, r.error ?? `${r.correct} of 3 right`]));
    add('p', 'Guessing gets 1 of 3 on average, so one run does not prove much.');
  }
}
lesson().catch(e => { status('Something went wrong: ' + e.message); });
