// Lesson 1: calibrates the microphone, the voice and the teacher models.
const profile = { session, takes: {} };
const pitched = samples => extent(midiTrack(samples, ctx.sampleRate, gate));
const level = samples => +rmsOf(samples).toFixed(4);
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
