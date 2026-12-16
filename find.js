// Lesson 2: find the note. First with a guide note sounding, then from memory.
let level, home, total = 0, streak = 0;
const profile = { lesson: 2, session, takes: {}, notes: [] };

async function save(name, samples) {
  try { await post('/take', { name, audio: await base64(wav(samples, ctx.sampleRate)), profile }); }
  catch (e) { status('Could not save this take: ' + e.message); }
}
const way = cents => cents > 0 ? 'sharp' : 'flat';

// Guide note sounding: slide until the line meets it and stay there.
async function guided(note, name) {
  for (;;) {
    $('say').textContent = 'The note keeps sounding. Sing with it and slide until your line meets the green band.';
    status(''); draw([], note);
    if (await choose('Sing with the note', 'Skip') === 'Skip') return null;
    const track = holdTracker(level);
    let now = { elapsed: 0, landed: false };
    const stop = tone(note);
    let samples;
    try {
      samples = await record(20, note, { onFrame(m, seconds, left) {
        now = track(m === null ? null : centsFrom(m, note), seconds);
        const hint = now.off === null ? 'Sing…' : now.off < -level.cents ? '↑ Higher' : now.off > level.cents ? '↓ Lower' : 'Hold it';
        status(`${hint} ${'▮'.repeat(Math.round(now.progress * 8))} (${left} s)`, 'recording');
        return now.landed;
      } });
    } finally { stop(); }
    await save(name, samples);
    const points = now.landed ? guidePoints(now.elapsed) : 0;
    status(now.landed ? `✓ Landed in ${now.elapsed.toFixed(1)} s. +${points}` : 'Not yet. That one is worth another go.');
    if (await choose(...(now.landed ? ['Next', 'Again'] : ['Try again', 'Move on'])) === (now.landed ? 'Next' : 'Move on'))
      return { landed: now.landed, seconds: +now.elapsed.toFixed(1), points };
  }
}
// The note plays and stops; no line until you have finished.
async function fromMemory(note, name) {
  $('say').textContent = 'Now from memory. Listen, then sing the same note and hold it. No peeking until you finish.';
  status(''); draw([]);
  for (;;) {
    if (await choose('Hear the note, then sing', 'Skip') === 'Skip') return null;
    speaking?.stop(); tone(note, 1.8); status('Listen…', 'busy');
    await new Promise(r => setTimeout(r, 2200));
    const samples = await record(4, note, { blind: true });
    const track = midiTrack(samples, ctx.sampleRate, gate), score = matchScore(track, note);
    if (!score) { status("I didn't get enough sound. Try again."); continue; }
    draw(track.map(m => m === null ? null : m - 12 * score.octave), note);
    await save(name, samples);
    const off = score.median_cents_off, hit = Math.abs(off) <= level.cents, points = memoryPoints(score);
    status(`${hit ? '✓ ' : ''}${Math.abs(off) <= 15 ? 'Right on it' : `${Math.abs(off)} cents ${way(off)}`}. +${points}`);
    await choose('Next');
    return { hit, cents_off: off, points };
  }
}
// Is the mic hearing the guide note instead of the singer?
async function checkHeadphones(note) {
  $('say').textContent = 'A quick check. Put your headphones on and stay quiet while a note plays.';
  for (;;) {
    await choose('Check');
    profile.noise_rms = +rmsOf(await record(2, undefined, { blind: true })).toFixed(4);
    gate = Math.min(0.02, Math.max(0.003, profile.noise_rms * 3));
    const stop = tone(note);
    const heard = midiTrack(await record(2.5, undefined, { blind: true }), ctx.sampleRate, gate);
    stop();
    if (heard.filter(m => m !== null && Math.abs(centsFrom(m, note)) < 50).length < heard.length * 0.2) return status('');
    status('The mic can hear the note, so scores would be wrong. Use headphones, or turn them down.');
    if (await choose('Check again', 'Carry on anyway') === 'Carry on anyway') return;
  }
}
async function lesson() {
  lines = await (await fetch('lesson.json')).json();
  const progress = await (await fetch('progress')).json();
  home = Math.round(progress.comfortable_note ?? 51);
  let n = progress.level ?? 0;
  level = LEVELS[n];
  band = level.cents;
  await choose('Start');
  ctx = new AudioContext(); await ctx.resume();
  show('find', `Level ${n + 1}: within ${level.cents} cents for ${level.hold} s`, 'Find the note');
  await microphone();
  await choose("I'm ready");
  profile.level = n + 1;
  profile.mic = stream.getAudioTracks()[0].label;
  await checkHeadphones(home);

  const notes = findNotes(home);
  for (const [i, note] of notes.entries()) {
    $('step').textContent = `Level ${n + 1} · note ${i + 1} of ${notes.length} · ${total} points · streak ${streak}`;
    $('title').textContent = 'Find the note'; $('big').textContent = noteName(note);
    const guide = await guided(note, `guide-${i + 1}`);
    total += guide?.points ?? 0;
    const memory = await fromMemory(note, `memory-${i + 1}`);
    total += memory?.points ?? 0;
    streak = memory?.hit ? streak + 1 : 0;
    profile.notes.push({ note: noteName(note), guide, memory });
  }

  const tried = profile.notes.filter(x => x.memory), hits = tried.filter(x => x.memory.hit).length;
  const up = hits >= 6 && n < LEVELS.length - 1;
  profile.points = total;
  $('title').textContent = 'Lesson over'; $('big').textContent = `${total} points`; $('step').textContent = ''; draw([]);
  $('say').textContent = `From memory you hit ${hits} of ${tried.length}.` + (up ? ` Level ${n + 2} unlocked.` : '');
  status('Your teacher is thinking…', 'busy');
  await post('/progress', { entry: { points: total, hits, tried: tried.length, level: n + 1 }, level: up ? n + 1 : n }).catch(() => {});
  try {
    const t = await post('/teacher', { profile });
    profile.teacher = t.text;
    $('report').appendChild(Object.assign(document.createElement('pre'), { textContent: t.text }));
    if (t.audio) play(t.audio);
    status('Saved.');
  } catch (e) { status('Saved, but the teacher is unavailable: ' + e.message); }
  await post('/take', { name: 'profile', profile }).catch(() => {});
}
lesson().catch(e => status('Something went wrong: ' + e.message));
