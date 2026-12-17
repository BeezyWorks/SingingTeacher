// Drills shared by lessons 2 and 3. The lesson script provides `level` and `profile`.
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
