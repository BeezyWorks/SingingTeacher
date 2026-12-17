// Lesson 3: recall the shaky notes cold, then hold a harmony against a sounding note.
const level = LEVELS[1];
const profile = { lesson: 3, session, takes: {}, cold: [], harmony: [] };

async function coldRound(notes) {
  for (const [i, note] of notes.entries()) {
    $('step').textContent = `Part 1: note ${i + 1} of ${notes.length}`;
    $('title').textContent = 'From memory'; $('big').textContent = noteName(note);
    const entry = { note: noteName(note), tries: [] };
    let line = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      $('say').textContent = line ? 'Press Start. Your voice and the line will show as you sing.'
        : 'Press Start. Hear the note once, wait, and sing it when it turns green. No line this time.';
      const r = await recall(note, `cold-${i + 1}-${attempt + 1}`, { line });
      if (r === null) { entry.skipped = true; break; }
      entry.tries.push({ ...r, name: undefined });
      status(describeRecall(r));
      if (r.hit) { await pause(1.2); break; }
      askCoach(note, r, entry.tries.length);
      const struggling = !line && entry.tries.length >= 2;
      const pick = await choose(...(struggling ? ['Show me the line', 'Try again'] : ['Try again', 'Show me the line']),
        'Practise with the guide', 'Skip this note');
      if (pick === 'Skip this note') { entry.skipped = true; break; }
      if (pick === 'Show me the line') line = true;
      if (pick === 'Practise with the guide') {
        $('title').textContent = 'Practise it';
        await guided(note, `practice-${i + 1}-${attempt + 1}`);
        $('title').textContent = 'From memory'; coachBox();
      }
    }
    entry.hit = entry.tries.some(t => t.hit);
    profile.cold.push(entry);
  }
}
// Plays the other note, then yours, then both, so you know what you are aiming for.
async function preview(root, mine) {
  speaking?.stop(); status('Listen: the low note, then yours, then both.', 'busy');
  tone(root, 1.4); await pause(1.6); tone(mine, 1.4); await pause(1.6); tone(root, 2); tone(mine, 2); await pause(2.4);
}
// The ladder, easiest first. Each rung takes away a little help.
const STAGES = {
  both:  { title: 'With the low note', sing: 6, line: true,
           say: 'Both notes sound. Press Start, then sing the higher one. The clock starts when you do. A breath is fine.' },
  entry: { title: 'Sing into it', sing: 9, line: true, lowIn: 2, fade: 5,
           say: 'Your note starts on its own. Join it. Two seconds in, the low note arrives. Three seconds later your note fades and you carry on.' },
  low:   { title: 'On your own', sing: 6, line: false,
           say: 'Only the low note sounds. Sing your own note above it. No line until you finish. A breath is fine.' },
};
async function hold(root, mine, stage, name) {
  const { sing, line, say, lowIn: lowAt, fade } = STAGES[stage];
  ambientTarget = mine;
  setHoldNotes([{ label: 'Hold to hear my note', midi: mine, key: ' ' }, { label: 'Hold to hear the low note', midi: root, key: 'l' }]);
  try { return await attempt(); } finally { setHoldNotes([]); }
  async function attempt() { for (;;) {
    $('say').textContent = say; status(''); coachBox(); draw([], line ? mine : undefined);
    const pick = await choose('Start', 'Hear them', 'Skip');
    if (pick === 'Skip') return null;
    if (pick === 'Hear them') { await preview(root, mine); continue; }
    speaking?.stop();
    const stops = [];
    if (stage === 'both') stops.push(tone(root), tone(mine));
    else if (stage === 'entry') stops.push(tone(mine));
    else stops.push(tone(root));
    let lowIn = false, mineOut = false;
    const clock = onsetClock(sing, (m, dt, sung) => {
      if (sung === null) return status(stage === 'entry' ? 'Your note is sounding. Join in…' : 'Sing your note…', 'go');
      if (stage === 'entry') {
        if (sung >= lowAt && !lowIn) { lowIn = true; stops.push(tone(root)); }
        if (sung >= fade && !mineOut) { mineOut = true; stops[0](); }
      }
      const left = Math.max(0, Math.ceil(sing - sung));
      status(line ? `${hint(m === null ? null : centsFrom(m, mine))} (${left} s)` : `Keep going… ${left}`, 'go');
    }, { maxWait: 40 });
    let samples;
    try { samples = await record(sing + 45, mine, { blind: !line, onFrame: clock }); }
    finally { stops.forEach(stop => stop()); }
    // for the ladder rung where your note fades, only the part after the fade counts
    const from = Math.max(0, (clock.onset() ?? 0) - 0.15 + (stage === 'entry' ? fade + 0.7 : 0));
    const track = midiTrack(samples.subarray(Math.floor(from * ctx.sampleRate)), ctx.sampleRate, gate);
    const score = holdScore(track, mine, root, level.cents);
    if (!score) { status(stage === 'entry' ? 'I need a second or so of you after your note fades. Try again, and keep going past it.' : "I didn't get enough sound. Try again."); await pause(2.5); continue; }
    draw(track.map(m => m === null ? null : m - 12 * Math.round((m - mine) / 12)), mine);
    await save(name, samples);
    const held = score.on_your_note >= 60;
    status(`${held ? '✓ ' : ''}On your note ${score.on_your_note}% of the time` +
      (score.on_the_other_note >= 20 ? `, pulled onto the low note ${score.on_the_other_note}%.` : '.'));
    if (await choose(...(held ? ['Next', 'Again'] : ['Try again', 'Move on'])) === (held ? 'Next' : 'Move on'))
      return { held, ...score };
  } }
}
async function lesson() {
  lines = await (await fetch('lesson.json')).json();
  const progress = await (await fetch('progress')).json();
  const learner = await (await fetch('learner')).json().catch(() => ({}));
  const home = Math.round(progress.comfortable_note ?? 51);
  band = level.cents;
  await choose('Start');
  ctx = new AudioContext(); await ctx.resume();
  show('hold', 'Lesson 3', 'Hold your own');
  await microphone();
  await choose("I'm ready");
  profile.mic = stream.getAudioTracks()[0].label;
  await checkHeadphones(home);

  await coldRound(coldNotes(progress.notes, home, 6, progress.range));

  // start with the interval that has been easiest, on a low note that has worked before
  const root = home - 4, first = learner.start_with?.easiest_interval === 'fifth' ? 'fifth' : 'third';
  const rounds = [first, first === 'third' ? 'fifth' : 'third'].map(interval => [root, interval === 'fifth' ? 7 : 4, interval]);
  for (const [i, [low, up, interval]] of rounds.entries()) {
    const mine = low + up;
    $('step').textContent = `Part 2: harmony ${i + 1} of ${rounds.length}`;
    $('title').textContent = `Sing a ${interval} above`; $('big').textContent = `${noteName(mine)} over ${noteName(low)}`;
    await preview(low, mine);
    const entry = { interval, low: noteName(low), yours: noteName(mine) };
    $('title').textContent = 'Your part on its own';
    $('say').textContent = `First your note with nothing else. Press Start, hear it, wait, then sing it. The line is on.`;
    const part = await recall(mine, `part-${i + 1}`, { line: true });
    entry.stages = { part: part && { held: part.hit, cents_off: part.cents_off } };
    for (const stage of ['both', 'entry', 'low']) {
      $('title').textContent = STAGES[stage].title;
      entry.stages[stage] = await hold(low, mine, stage, `${stage}-${i + 1}`);
    }
    entry.together = entry.stages.both; entry.alone = entry.stages.low; // the names the profile builder knows
    profile.harmony.push(entry);
  }

  const held = profile.harmony.filter(x => x.alone?.held).length;
  const got = profile.cold.filter(c => c.hit).length;
  setHoldNotes([]); ambientTarget = null;
  $('title').textContent = 'Lesson over'; $('step').textContent = ''; $('big').textContent = ''; draw([]); coachBox();
  $('say').textContent = `You ended with ${got} of ${profile.cold.length} cold notes, and held your own in ${held} of ${rounds.length} harmonies.`;
  status('Your teacher is thinking…', 'busy');
  await post('/take', { name: 'profile', profile }).catch(() => {});
  await post('/progress', { entry: { lesson: 3, cold_hit: got, held } }).catch(() => {});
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
