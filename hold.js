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
  const wait = s => new Promise(r => setTimeout(r, s * 1000));
  tone(root, 1.4); await wait(1.6); tone(mine, 1.4); await wait(1.6); tone(root, 2); tone(mine, 2); await wait(2.4);
}
async function hold(root, mine, withHelp, name) {
  for (;;) {
    $('say').textContent = withHelp
      ? 'Both notes keep sounding. Sing the higher one and hold it on the green band.'
      : 'Only the low note sounds now. Hold your own note above it. No line until you finish.';
    status(''); draw([], mine);
    const pick = await choose(withHelp ? 'Sing with both' : 'Hold my own', 'Hear them', 'Skip');
    if (pick === 'Skip') return null;
    if (pick === 'Hear them') { await preview(root, mine); continue; }
    speaking?.stop();
    const stops = [tone(root), ...(withHelp ? [tone(mine)] : [])];
    let samples;
    try { samples = await record(8, mine, { blind: !withHelp }); }
    finally { stops.forEach(stop => stop()); }
    const track = midiTrack(samples, ctx.sampleRate, gate), score = holdScore(track, mine, root, level.cents);
    if (!score) { status("I didn't get enough sound. Try again."); continue; }
    draw(track.map(m => m === null ? null : m - 12 * Math.round((m - mine) / 12)), mine);
    await save(name, samples);
    const held = score.on_your_note >= 60;
    status(`${held ? '✓ ' : ''}On your note ${score.on_your_note}% of the time` +
      (score.on_the_other_note >= 20 ? `, pulled onto the low note ${score.on_the_other_note}%.` : '.'));
    if (await choose(...(held ? ['Next', 'Again'] : ['Try again', 'Move on'])) === (held ? 'Next' : 'Move on'))
      return { held, ...score };
  }
}
async function lesson() {
  lines = await (await fetch('lesson.json')).json();
  const progress = await (await fetch('progress')).json();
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

  const rounds = [[home - 4, 7, 'fifth'], [home - 4, 4, 'third'], [home - 2, 7, 'fifth'], [home - 2, 4, 'third']];
  for (const [i, [root, up, interval]] of rounds.entries()) {
    const mine = root + up;
    $('step').textContent = `Part 2: harmony ${i + 1} of ${rounds.length}`;
    $('title').textContent = `Sing a ${interval} above`; $('big').textContent = `${noteName(mine)} over ${noteName(root)}`;
    await preview(root, mine);
    const together = await hold(root, mine, true, `with-${i + 1}`);
    const alone = await hold(root, mine, false, `alone-${i + 1}`);
    profile.harmony.push({ interval, low: noteName(root), yours: noteName(mine), together, alone });
  }

  const held = profile.harmony.filter(h => h.alone?.held).length;
  const got = profile.cold.filter(c => c.hit).length;
  $('title').textContent = 'Lesson over'; $('step').textContent = ''; $('big').textContent = ''; draw([]);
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
