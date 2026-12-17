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
    gate = Math.min(0.006, Math.max(0.003, profile.noise_rms * 3));
    const stop = tone(note);
    const heard = midiTrack(await record(2.5, undefined, { blind: true }), ctx.sampleRate, gate);
    stop();
    if (heard.filter(m => m !== null && Math.abs(centsFrom(m, note)) < 50).length < heard.length * 0.2) return status('');
    status('The mic can hear the note, so scores would be wrong. Use headphones, or turn them down.');
    if (await choose('Check again', 'Carry on anyway') === 'Carry on anyway') return;
  }
}

const hint = off => off === null ? 'Sing…' : off < -level.cents ? '↑ Higher' : off > level.cents ? '↓ Lower' : 'Hold it';
// A clock that starts when you start singing, not when the button was pressed. `inner(m, dt, sung, t)` gets
// `sung` = seconds since you began (null before). The window ends after `seconds` of singing, or `maxWait` in all.
function onsetClock(seconds, inner, { startAfter = 0, maxWait = 20 } = {}) {
  let t = 0, onset = null;
  const handler = (m, dt) => {
    t += dt;
    if (onset === null && t >= startAfter && m !== null) onset = t;
    const sung = onset === null ? null : t - onset;
    return inner(m, dt, sung, t) || (sung !== null && sung >= seconds) || t > maxWait;
  };
  handler.onset = () => onset;
  return handler;
}
const pause = seconds => new Promise(r => setTimeout(r, seconds * 1000));
// The note plays once, a pause so it is not just carrying on, then you sing it from memory.
// Blind by default: your voice and the target only appear afterwards. With `line`, they are live as well.
async function recall(note, name, { line = false } = {}) {
  status(''); coachBox(); draw([], line ? note : undefined); ambientTarget = note;
  const hearIt = [{ label: 'Hold to hear it', midi: note, key: ' ' }];
  setHoldNotes(hearIt);
  const pick = await choose('Start', 'Skip this note');
  setHoldNotes([]);
  if (pick !== 'Start') return null;
  speaking?.stop(); tone(note, 1.8);
  const listen = 1.8, go = listen + 3, sing = 5, track = holdTracker(level);
  let landed = false;
  const clock = onsetClock(sing, (m, dt, sung, t) => {
    if (t < listen) return status('Listen…', 'listen');
    if (t < go) return status(`Hold it in your head… ${Math.ceil(go - t)}`, 'listen');
    if (sung === null) return status('Sing now!', 'go');
    const r = track(m === null ? null : centsFrom(m, note), dt);
    status(line ? `Sing now! ${hint(r.off)}` : `Keep going… ${Math.max(0, Math.ceil(sing - sung))}`, 'go');
    return line && (landed = r.landed);
  }, { startAfter: go, maxWait: go + 12 });
  const samples = await record(go + 30, note, { blind: !line, onFrame: clock });
  const from = Math.max(0, (clock.onset() ?? go) - 0.15);
  const sung = midiTrack(samples.subarray(Math.floor(from * ctx.sampleRate)), ctx.sampleRate, gate);
  const score = matchScore(sung, note);
  draw(sung.map(m => m === null || !score ? null : m - 12 * score.octave), note); // now you can see what you did
  await save(name, samples);
  setHoldNotes(hearIt); // so you can still hear it while deciding what to do next
  const thirds = (score?.cents ?? []).filter(c => c !== null), n = Math.max(1, Math.floor(thirds.length / 3));
  return { name, line, heard: !!score, hit: landed || !!score && Math.abs(score.median_cents_off) <= level.cents,
    cents_off: score?.median_cents_off ?? null, octave: score?.octave ?? 0, wobble: score?.wobble_cents ?? null,
    start_cents: thirds.length ? median(thirds.slice(0, n)) : null, end_cents: thirds.length ? median(thirds.slice(-n)) : null };
}
const describeRecall = r => !r.heard ? "I couldn't hear enough of you." :
  r.hit ? `✓ Got it${Math.abs(r.cents_off) <= 15 ? ', right on' : ''}.` :
  `${Math.abs(r.cents_off)} cents ${way(r.cents_off)}${r.octave ? `, an octave ${r.octave < 0 ? 'down' : 'up'}` : ''}.`;
// An instant, plain reading of the take. The teacher's advice follows when it arrives.
function quickRead(r) {
  if (!r.heard) return "The green bar under the picture should jump when you sing. If it barely moves, sing a little louder or closer to the mic. If this note is too low, an octave up counts.";
  const parts = [];
  const slide = r.end_cents - r.start_cents;
  if (Math.abs(slide) >= 30) parts.push(`You started ${Math.abs(r.start_cents)} cents ${way(r.start_cents)} and ended ${Math.abs(r.end_cents)} ${way(r.end_cents)}: you slid ${slide > 0 ? 'up' : 'down'}.`);
  else parts.push(`You held steady, ${Math.abs(r.cents_off)} cents ${way(r.cents_off)}.`);
  if (r.wobble > 25) parts.push('The pitch wavered quite a bit.');
  return parts.join(' ');
}
// The teacher listens to the take and says what to change. Text first, then the voice.
async function askCoach(note, r, attempts) {
  coachBox(quickRead(r), 'Your teacher is listening…');
  try {
    const { text } = await post('/coach', { name: r.name, note: noteName(note), attempts, result: { ...r, name: undefined } });
    coachBox(quickRead(r), text);
    const screen = screenId;
    post('/voice', { text }).then(v => play(v.audio, screen)).catch(() => {});
  } catch { coachBox(quickRead(r)); }
}
