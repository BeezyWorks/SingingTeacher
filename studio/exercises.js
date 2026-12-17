// The exercises. Each one runs a short ladder of tries, scores them in code, and asks the coach about the misses.
const TOL = 35;                         // cents: how close counts as on the note
const HOLD = { cents: TOL, hold: 1.5 }; // the line tracker's idea of "landed"
const wait = s => new Promise(r => setTimeout(r, s * 1000));
const idName = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const K = () => V.K();

const api = async (path, body) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: app.session, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
};
const saveClip = async (name, rec) => api('/api/take', { name, audio: await V.base64(V.wav(rec.samples, rec.rate)) });
const nudge = off => off === null ? 'Sing…' : off < -TOL ? '↑ Higher' : off > TOL ? '↓ Lower' : 'Hold it';
const way = c => c > 0 ? 'sharp' : 'flat';

// While a take is running: a Redo button that abandons it (nothing is scored, saved or sent to the coach).
function redoButton() {
  const state = { redone: false };
  ui.choose([{ label: 'Redo', kind: 'ghost' }]).then(() => { state.redone = true; V.stopNow(); });
  return state;
}

// Starts counting once you start singing, not when the button was pressed.
function sungClock(seconds, inner, { startAfter = 0, maxWait = 20 } = {}) {
  let onset = null;
  const f = (info, t) => {
    if (onset === null && t >= startAfter && info.m !== null) onset = t;
    const sung = onset === null ? null : t - onset;
    return inner(info, info.dt, sung, t) === true || (sung !== null && sung >= seconds) || t > maxWait;
  };
  f.onset = () => onset;
  return f;
}

// The coach's read of one attempt: recorded clip first, then the model, shown as it arrives.
function coachOn(item, attempt, rec, tag, n) {
  ui.coach({ loading: true });
  const name = `${idName(item.id)}-${tag}`;
  return saveClip(name, rec).then(() => api('/api/attempt', { item: { id: item.id, type: item.type, title: item.title, tune: item.params?.tune, shift: item.params?.shift }, attempt, clip: name, n, said: app.said[item.id] || [] }))
    .then(r => {
      app.addXp(r.xp, r.skill);
      if (r.key_up != null) ui.status(`Key up a semitone: the whole tune moves higher next time.`, 'good');
      app.said[item.id] = [...(app.said[item.id] || []), r.cue || r.say].slice(-4);
      ui.coach({ say: r.say, cue: r.cue, model: r.model });
      if (!V.muted && r.say) { const screen = V.S.screen; api('/voice', { text: [r.say].join(' ') }).then(v => V.say(v.audio, screen)).catch(() => {}); }
      return r;
    }).catch(e => { ui.coach({ say: `The coach couldn't be reached (${e.message}). Your scores are still saved.` }); });
}
const compact = f => f.heard ? { cents: f.cents_median, wobble: f.wobble_cents, start: f.start_cents, end: f.end_cents, drift: f.drift_cents, settle_s: f.seconds_to_settle,
  loudness_db: f.loudness_db, loudness_trend_db: f.loudness_trend_db, aperiodicity: f.aperiodicity, brightness_hz: f.brightness_hz, octave: f.octave, contour: f.contour_cents } : { heard: false };

// Hear a note once, wait, then sing it. Blind unless asked: your voice and the target appear afterwards.
async function singFromMemory(note, { blind, window = 5, quick = false }) {
  const roll = ui.roll; roll.live(); roll.blind = blind;
  const listen = quick ? 1.0 : 1.8, go = quick ? 1.3 : listen + 3 * K(), win = window * K(), tracker = holdTracker(HOLD);
  let landed = false;
  V.chord([note], listen);
  const clock = sungClock(win, (info, dt, sung, t) => {
    if (t < listen) return ui.status('Listen…', 'listen');
    if (t < go) return ui.status(`Hold it in your head… ${Math.ceil(go - t)}`, 'listen');
    if (sung === null) return ui.status('Sing now!', 'go');
    const r = tracker(info.m === null ? null : centsFrom(info.m, note), dt);
    ui.status(blind ? `Keep going… ${Math.max(0, Math.ceil(win - sung))}` : `${nudge(r.off)}   ${Math.max(0, Math.ceil(win - sung))}`, 'go');
    return !blind && (landed = r.landed);
  }, { startAfter: go, maxWait: go + 12 * K() });
  const unsub = (() => {}); // the roll listens all the time, from app.js
  const redo = redoButton();
  const rec = await V.record({ maxSeconds: go + 40, onFrame: clock });
  unsub(); roll.blind = false; ui.clearActions();
  if (redo.redone) return { redo: true };
  return afterTake(rec, clock.onset() ?? go, note, landed);
}
function afterTake(rec, onset, target, landed = false) {
  const from = Math.max(0, onset - 0.15), sung = rec.samples.subarray(Math.floor(from * rec.rate));
  const feat = takeFeatures(sung, rec.rate, target, V.gate), trace = midiTrack(sung, rec.rate, V.gate);
  const folded = trace.map(m => m === null ? null : m - 12 * (feat.octave || 0));
  return { rec, sung, feat, trace: folded, landed, hit: landed || (feat.heard && Math.abs(feat.cents_median) <= TOL) };
}
const describe = (feat, hit) => !feat.heard ? "I couldn't hear enough of you." :
  hit ? `✓ On it${Math.abs(feat.cents_median) <= 15 ? ', right on' : ''}.` :
  `${Math.abs(feat.cents_median)} cents ${way(feat.cents_median)}${feat.octave ? `, an octave ${feat.octave < 0 ? 'down' : 'up'}` : ''}.`;

// The guide note keeps sounding. Sing with it until the line meets it, and hold.
async function guided(note) {
  ui.status('The note keeps sounding. Slide until your line meets the band.', 'info');
  const roll = ui.roll; roll.live(); roll.blind = false;
  const tracker = holdTracker(HOLD), stop = V.chord([note]);
  const unsub = (() => {});
  const stopper = ui.choose([{ label: "I'm done", kind: 'ghost' }]).then(() => V.stopNow());
  let landed = false;
  try {
    await V.record({ maxSeconds: 20 * K() + 2, onFrame: info => {
      const r = tracker(info.m === null ? null : centsFrom(info.m, note), info.dt);
      ui.status(`${nudge(r.off)}  ${'▮'.repeat(Math.round(r.progress * 8))}`, 'go');
      return (landed = r.landed);
    } });
  } finally { stop(); unsub(); ui.clearActions(); }
  ui.status(landed ? '✓ You found it. Now try from memory.' : 'Not yet. That is fine: try from memory again anyway.', landed ? 'good' : 'info');
  await wait(1.4 * K());
  return landed;
}

// ---------- find a note from memory
async function exMatch(item) {
  const note = item.params.note, nm = noteName(note), attempts = [];
  ui.stage({ title: `Find ${nm}`, hint: 'Hear it once, wait, then sing it. No line the first couple of times, then I will help.', chips: [['Your note', nm, 'mine']] });
  ui.roll.setTargets([{ midi: note, kind: 'mine', label: 'Your note' }]); ui.roll.live();
  let line = false, quick = false;
  for (let n = 1; n <= 6; n++) {
    ui.hearables([{ label: `Hear ${nm}`, midis: [note], kind: 'mine' }]);
    ui.status(line ? 'Press Start. Your line will show as you sing.' : 'Press Start. You hear the note once, then wait.', 'info');
    if (!quick && await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Skip') return outcome(item, 'skipped', attempts);
    ui.hearables(null); ui.coach({ say: 'Go on, I am listening.' });
    const t = await singFromMemory(note, { blind: !line, quick });
    if (t.redo) { quick = true; n--; continue; }
    quick = false;
    ui.roll.freeze(t.trace);
    const a = { note, hit: t.hit, heard: t.feat.heard, cents: t.feat.cents_median ?? null, wobble: t.feat.wobble_cents ?? null, start: t.feat.start_cents ?? null,
                end: t.feat.end_cents ?? null, first_try: n === 1, line, features: compact(t.feat) };
    attempts.push(a); ui.status(describe(t.feat, t.hit), t.hit ? 'good' : 'bad');
    const coached = coachOn(item, a, t.rec, `try${n}`, n);
    if (t.hit) { await coached; await wait(1.4 * K()); return outcome(item, 'hit', attempts); }
    const struggling = !line && attempts.length >= 2;
    ui.hearables([{ label: `Hear ${nm}`, midis: [note], kind: 'mine' }]);
    const pick = await ui.choose([...(struggling ? ['Show me the line', 'Try again'] : ['Try again', ...(line ? [] : ['Show me the line'])]), 'Practise with the guide', { label: 'Skip', kind: 'ghost' }]);
    ui.hearables(null);
    if (pick === 'Skip') return outcome(item, 'skipped', attempts);
    if (pick === 'Show me the line') line = true;
    if (pick === 'Practise with the guide') await guided(note);
    ui.roll.live();
  }
  return outcome(item, 'missed', attempts);
}
const outcome = (item, result, attempts) => ({ id: item.id, type: item.type, title: item.title, result,
  hits: attempts.filter(a => a.hit).length, tries: attempts.length });

// ---------- hold one note steady
async function exSteady(item) {
  const note = item.params.note, nm = noteName(note), attempts = [];
  ui.stage({ title: `Hold ${nm} steady`, hint: 'Sing it and keep the line flat inside the band. A breath is fine.', chips: [['Your note', nm, 'mine']] });
  ui.roll.setTargets([{ midi: note, kind: 'mine', label: 'Your note' }]); ui.roll.live();
  for (let n = 1; n <= 3; n++) {
    ui.hearables([{ label: `Hear ${nm}`, midis: [note], kind: 'mine' }]);
    ui.status('Press Start. The note plays once; sing it and hold.', 'info');
    if (await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Skip') return outcome(item, 'skipped', attempts);
    ui.hearables(null); ui.roll.live(); ui.roll.blind = false;
    V.chord([note], 1.5); await wait(1.7);
    const win = 8 * K(), unsub = (() => {});
    const clock = sungClock(win, (info, dt, sung) => ui.status(sung === null ? 'Sing now!' : `${nudge(info.m === null ? null : centsFrom(info.m, note))}   ${Math.max(0, Math.ceil(win - sung))}`, 'go'), { maxWait: 15 * K() + 4 });
    const rec = await V.record({ maxSeconds: 40, onFrame: clock }); unsub();
    const t = afterTake(rec, clock.onset() ?? 0, note);
    const inBand = t.feat.heard ? Math.round(100 * t.feat.contour_cents.filter(c => c !== null && Math.abs(c) <= TOL).length / Math.max(1, t.feat.contour_cents.filter(c => c !== null).length)) : 0;
    const hit = t.feat.heard && inBand >= 70 && t.feat.wobble_cents <= 15;
    const a = { note, hit, heard: t.feat.heard, cents: t.feat.cents_median ?? null, wobble: t.feat.wobble_cents ?? null, drift: t.feat.drift_cents ?? null, share: inBand / 100, features: compact(t.feat) };
    attempts.push(a); ui.roll.freeze(t.trace);
    ui.status(t.feat.heard ? `${hit ? '✓ ' : ''}Inside the band ${inBand}% of the time. Wobble ${t.feat.wobble_cents} cents.` : "I couldn't hear enough of you.", hit ? 'good' : 'bad');
    const coached = coachOn(item, a, rec, `try${n}`, n);
    if (hit) { await coached; await wait(1.4 * K()); return outcome(item, 'hit', attempts); }
    if (await ui.choose(['Try again', { label: 'Move on', kind: 'ghost' }]) === 'Move on') return outcome(item, 'missed', attempts);
  }
  return outcome(item, 'missed', attempts);
}

// ---------- start the note clean
async function exOnset(item) {
  const note = item.params.note, nm = noteName(note), attempts = [];
  ui.stage({ title: 'Start the note clean', hint: `Hear ${nm}, wait, then begin a short "ah" right on it: no sliding up. Three tries.`, chips: [['Your note', nm, 'mine']] });
  ui.roll.setTargets([{ midi: note, kind: 'mine', label: 'Your note' }]); ui.roll.live();
  for (let n = 1; n <= 3; n++) {
    ui.hearables([{ label: `Hear ${nm}`, midis: [note], kind: 'mine' }]);
    ui.status(`Try ${n} of 3. Press Start.`, 'info');
    if (await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Skip') return outcome(item, 'skipped', attempts);
    ui.hearables(null); ui.roll.live(); ui.roll.blind = true;
    V.chord([note], 1.5);
    const go = 1.5 + 2 * K(), unsub = (() => {});
    const clock = sungClock(1.3 * K() + 0.4, (info, dt, sung, t) => t < 1.5 ? ui.status('Listen…', 'listen') : t < go ? ui.status(`Hold it in your head… ${Math.ceil(go - t)}`, 'listen') : ui.status(sung === null ? 'Sing now! Short and clean.' : 'Good, and stop.', 'go'), { startAfter: go, maxWait: go + 10 * K() });
    const rec = await V.record({ maxSeconds: 40, onFrame: clock }); unsub(); ui.roll.blind = false;
    const t = afterTake(rec, clock.onset() ?? go, note), f = t.feat;
    const hit = f.heard && Math.abs(f.start_cents) <= TOL && Math.abs(f.cents_median) <= TOL && (f.seconds_to_settle ?? 9) <= 0.35;
    const a = { note, hit, heard: f.heard, cents: f.cents_median ?? null, start: f.start_cents ?? null, end: f.end_cents ?? null, features: compact(f) };
    attempts.push(a); ui.roll.freeze(t.trace);
    ui.status(!f.heard ? "I couldn't hear enough of you." : hit ? '✓ Clean start.' : `Started ${Math.abs(f.start_cents)} cents ${way(f.start_cents)}${(f.seconds_to_settle ?? 9) > 0.35 ? ' and took a moment to settle' : ''}.`, hit ? 'good' : 'bad');
    const coached = coachOn(item, a, rec, `try${n}`, n);
    if (n < 3) await Promise.race([coached, wait(2.5 * K())]).then(() => ui.choose(['Next try']));
    else await coached;
  }
  const hits = attempts.filter(a => a.hit).length;
  ui.status(`${hits} of 3 clean starts.`, hits >= 2 ? 'good' : 'info');
  await wait(1.2 * K());
  return outcome(item, hits >= 2 ? 'hit' : 'missed', attempts);
}

// ---------- five-note scale, sung along with the guide
async function exScale(item) {
  const root = item.params.root, steps = [0, 2, 4, 5, 7, 5, 4, 2, 0].map(d => root + d), STEP = 1.6 * (V.S.fast ? 0.4 : 1), attempts = [];
  ui.stage({ title: 'A five-note scale', hint: 'Up five notes and back down. The notes sound as you go: sing along, one per step.', chips: [['Starts on', noteName(root), 'mine']] });
  ui.roll.setTargets([{ midi: root, kind: 'mine', label: 'Now' }]); ui.roll.live();
  const hear = () => { steps.forEach((m, i) => setTimeout(() => V.chord([m], STEP * 0.95), i * STEP * 1000)); return wait(steps.length * STEP); };
  for (let n = 1; n <= 3; n++) {
    ui.status('Press Start, or hear the scale first.', 'info');
    const pick = await ui.choose([{ label: 'Start', kind: 'primary' }, 'Hear the scale', { label: 'Skip', kind: 'ghost' }]);
    if (pick === 'Skip') return outcome(item, 'skipped', attempts);
    if (pick === 'Hear the scale') { ui.status('Listen…', 'listen'); await hear(); n--; continue; }
    ui.roll.live(); ui.roll.blind = false;
    let at = -1; const unsub = (() => {});
    const rec = await V.record({ maxSeconds: steps.length * STEP + 2, onFrame: (info, t) => {
      const i = Math.min(steps.length - 1, Math.floor(t / STEP));
      if (i !== at) { at = i; V.chord([steps[i]], STEP * 0.95); ui.roll.setTargets([{ midi: steps[i], kind: 'mine', label: 'Now' }]); ui.status(`Step ${i + 1} of ${steps.length}: ${noteName(steps[i])}`, 'go'); }
      return t >= steps.length * STEP;
    } });
    unsub();
    const per = steps.map((m, i) => { const from = Math.floor((i * STEP + 0.5) * rec.rate), to = Math.floor((i + 1) * STEP * rec.rate);
      const f = takeFeatures(rec.samples.subarray(from, to), rec.rate, m, V.gate); return { note: noteName(m), heard: f.heard, cents: f.heard ? f.cents_median : null, hit: f.heard && Math.abs(f.cents_median) <= 50 }; });
    const hits = per.filter(p => p.hit).length, hit = hits >= 6;
    const a = { root, hit, heard: per.some(p => p.heard), share: hits / steps.length, steps: per };
    attempts.push(a); ui.roll.freeze(midiTrack(rec.samples, rec.rate, V.gate));
    ui.status(`${hit ? '✓ ' : ''}${hits} of ${steps.length} notes on target.`, hit ? 'good' : 'bad');
    const coached = coachOn(item, a, rec, `try${n}`, n);
    if (hit) { await coached; await wait(1.4 * K()); return outcome(item, 'hit', attempts); }
    if (await ui.choose(['Try again', { label: 'Move on', kind: 'ghost' }]) === 'Move on') return outcome(item, 'missed', attempts);
  }
  return outcome(item, 'missed', attempts);
}

// ---------- siren: easy slides to wake the voice up and see today's range
async function exSiren(item) {
  ui.stage({ title: 'Warm up with a siren', hint: 'Slide gently from a comfortable note down as low as feels easy, then up as high as feels easy. Like a siren. Never strain.', chips: [] });
  ui.roll.setTargets([]); ui.roll.live(); ui.hearables(null); ui.status('Press Start, then slide. Press "I\'m done" when you finish.', 'info');
  if (await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Skip') return outcome(item, 'skipped', []);
  ui.roll.blind = false; const unsub = (() => {});
  ui.status('Slide…', 'go'); const stopper = ui.choose([{ label: "I'm done", kind: 'primary' }]).then(() => V.stopNow());
  const rec = await V.record({ maxSeconds: 30 * K() + 2 }); unsub(); ui.clearActions();
  const trace = midiTrack(rec.samples, rec.rate, V.gate), e = extent(trace);
  ui.roll.freeze(trace);
  if (!e) { ui.status("I couldn't hear much. Try a little louder next time.", 'bad'); await wait(1.5); return outcome(item, 'missed', []); }
  app.range = { low: +e.low.toFixed(1), high: +e.high.toFixed(1) };
  ui.status(`Today you slid from ${noteName(e.low)} up to ${noteName(e.high)}.`, 'good');
  const a = { hit: true, heard: true, low: e.low, high: e.high };
  await coachOn(item, a, rec, 'siren', 1);
  await wait(1.2 * K());
  return outcome(item, 'hit', [a]);
}

// ---------- harmony: a ladder that takes away one help at a time
const RUNGS = {
  part:  { title: 'Your part on its own', hint: 'Just your note, nothing else. Hear it, wait, and sing it. The line is on.' },
  both:  { title: 'With the low note', hint: 'Both notes sound. Sing the higher one. The clock starts when you do. A breath is fine.', sing: 6 },
  entry: { title: 'Sing into it', hint: 'Your note starts alone: join it. Two seconds later the low note arrives; three seconds after that your note fades and you carry on.', sing: 9, lowIn: 2, fade: 5 },
  low:   { title: 'On your own', hint: 'Only the low note sounds. Sing your own note above it. No line until you finish.', sing: 6 },
};
async function exHarmony(item) {
  const root = item.params.root, interval = item.params.interval, mine = root + (interval === 'fifth' ? 7 : 4);
  const mn = noteName(mine), rn = noteName(root), roll = ui.roll, results = [];
  ui.stage({ title: `A ${interval} above ${rn}`, hint: '', chips: [['Your note', mn, 'mine'], ['Low note', rn, 'low']] });
  roll.setTargets([{ midi: mine, kind: 'mine', label: 'Your note' }, { midi: root, kind: 'low', label: 'Low note', dim: true }]); roll.live();
  const hearing = [{ label: 'Your note', midis: [mine], kind: 'mine' }, { label: 'Low note', midis: [root], kind: 'low' }, { label: 'Both', midis: [root, mine], kind: 'both' }];
  for (const stage of ['part', 'both', 'entry', 'low']) {
    const R = RUNGS[stage]; let passed = false;
    for (let n = 1; n <= 4 && !passed; n++) {
      ui.stage({ title: R.title, hint: R.hint, chips: [['Your note', mn, 'mine'], ['Low note', rn, 'low']] });
      ui.hearables(hearing); ui.status('Hear your note first if you like, then press Start.', 'info'); roll.live();
      const go = await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip this step', kind: 'ghost' }]);
      if (go !== 'Start') break;
      ui.hearables(null);
      let t, extra = {};
      if (stage === 'part') { t = await singFromMemory(mine, { blind: false }); if (t.redo) { n--; continue; } extra = { hit: t.hit, on_your_note: t.hit ? 100 : 0, pulled: 0, cents: t.feat.cents_median ?? null }; }
      else {
        roll.blind = stage === 'low'; const unsub = (() => {});
        const stops = []; let lowIn = false, mineOut = false;
        if (stage === 'both') stops.push(V.chord([root]), V.chord([mine])); else if (stage === 'entry') stops.push(V.chord([mine])); else stops.push(V.chord([root]));
        const win = R.sing * K();
        const clock = sungClock(win, (info, dt, sung) => {
          if (sung === null) return ui.status(stage === 'entry' ? 'Your note is sounding. Join in…' : 'Sing your note…', 'go');
          if (stage === 'entry') { if (sung >= R.lowIn * K() && !lowIn) { lowIn = true; stops.push(V.chord([root])); } if (sung >= R.fade * K() && !mineOut) { mineOut = true; stops[0](); } }
          const left = Math.max(0, Math.ceil(win - sung));
          ui.status(stage === 'low' ? `Keep going… ${left}` : `${nudge(info.m === null ? null : centsFrom(info.m, mine))}   ${left}`, 'go');
        }, { maxWait: 40 * K() + 5 });
        let rec; try { rec = await V.record({ maxSeconds: 90, onFrame: clock }); } finally { stops.forEach(s => s()); unsub(); roll.blind = false; }
        const from = Math.max(0, (clock.onset() ?? 0) - 0.15 + (stage === 'entry' ? R.fade * K() + 0.7 : 0));
        const sung = rec.samples.subarray(Math.floor(from * rec.rate)), trace = midiTrack(sung, rec.rate, V.gate), score = holdScore(trace, mine, root, TOL);
        const feat = takeFeatures(sung, rec.rate, mine, V.gate);
        t = { rec, feat, trace: trace.map(m => m === null ? null : m - 12 * Math.round((m - mine) / 12)), score };
        extra = score ? { hit: score.on_your_note >= 60, on_your_note: score.on_your_note, pulled: score.on_the_other_note, cents: score.median_cents_off } : { hit: false, on_your_note: 0, pulled: 0, cents: null };
        if (!score) { ui.status(stage === 'entry' ? 'I need a second or so of you after your note fades. Keep going past it next time.' : "I couldn't hear enough of you.", 'bad'); }
      }
      roll.freeze(t.trace);
      const a = { stage, interval, note: mine, low: root, heard: t.feat.heard, features: compact(t.feat), ...extra };
      results.push(a); passed = a.hit;
      if (stage !== 'part' || t.feat.heard) ui.status(`${a.hit ? '✓ ' : ''}On your note ${a.on_your_note}% of the time${a.pulled >= 20 ? `, pulled onto the low note ${a.pulled}%` : ''}.`, a.hit ? 'good' : 'bad');
      const coached = coachOn(item, a, t.rec, `${stage}-${n}`, n);
      if (passed) { await coached; await wait(1.2 * K()); }
      else if (await ui.choose(['Try again', { label: 'Move on', kind: 'ghost' }]) === 'Move on') break;
    }
  }
  const held = results.filter(r => r.stage === 'low' && r.hit).length;
  return { ...outcome(item, held ? 'hit' : results.some(r => r.hit) ? 'partial' : 'missed', results), rungs: results.filter(r => r.hit).map(r => r.stage) };
}

// ---------- a phrase of a tune: hear it, wait, sing it. Scored note by note, whatever your tempo.
const BASE_TEMPO = 0.6;
function playTune(notes, bs) {
  const stops = [], timers = notes.map(n => setTimeout(() => stops.push(V.chord([n.midi], Math.max(0.25, n.dur * bs * 0.93))), n.start * bs * 1000));
  return () => { timers.forEach(clearTimeout); stops.forEach(s => { try { s(); } catch (e) {} }); };
}
// Lay the voiced frames over the notes in order, each note at least 3 frames, and report how each one went.
function alignNotes(trace, notes) {
  const idx = [], dev = [];
  trace.forEach((m, k) => { if (m !== null) { idx.push(k); dev.push(m); } });
  const N = notes.length, F = dev.length, MIN = 3, INF = 1e9;
  if (F < N * MIN) return null;
  const cost = (i, f) => { const d = (((dev[f] - notes[i].midi) % 12) + 18) % 12 - 6; return Math.min(Math.abs(d) * 100, 300); };
  const dp = Array.from({ length: F }, () => Array.from({ length: N }, () => new Array(MIN).fill(INF))), from = Array.from({ length: F }, () => Array.from({ length: N }, () => new Array(MIN).fill(null)));
  dp[0][0][0] = cost(0, 0);
  for (let f = 1; f < F; f++) for (let i = 0; i < N; i++) for (let k = 0; k < MIN; k++) {
    let best = INF, src = null;
    const stay = dp[f - 1][i][k], prev = k > 0 ? dp[f - 1][i][k - 1] : INF;       // run length so far (k+1, capped at MIN)
    if (k === MIN - 1 && stay < best) { best = stay; src = [i, k]; }
    if (k === MIN - 1 && dp[f - 1][i][k - 1] < best) { best = dp[f - 1][i][k - 1]; src = [i, k - 1]; }
    if (k > 0 && k < MIN - 1 && prev < best) { best = prev; src = [i, k - 1]; }
    if (k === 0 && i > 0 && dp[f - 1][i - 1][MIN - 1] < best) { best = dp[f - 1][i - 1][MIN - 1]; src = [i - 1, MIN - 1]; }
    if (src) { dp[f][i][k] = best + cost(i, f); from[f][i][k] = src; }
  }
  if (dp[F - 1][N - 1][MIN - 1] >= INF) return null;
  const seg = new Array(F); let i = N - 1, k = MIN - 1;
  for (let f = F - 1; f >= 0; f--) { seg[f] = i; const s = from[f][i][k]; if (!s) break; [i, k] = s; }
  return notes.map((n, j) => {
    const fr = []; seg.forEach((s, f) => { if (s === j) fr.push(f); });
    const cents = fr.map(f => Math.round((((dev[f] - n.midi) % 12 + 18) % 12 - 6) * 100));
    const med = cents.length ? median(cents) : null;
    return { midi: n.midi, note: noteName(n.midi), frames: fr.length, cents: med, heard: fr.length >= MIN, hit: med !== null && Math.abs(med) <= 50,
             from: idx[fr[0]] ?? null, to: idx[fr[fr.length - 1]] ?? null };
  });
}

async function exTune(item) {
  const P = item.params, notes = P.notes, last = notes[notes.length - 1], focusIdx = P.focus, attempts = [], roll = ui.roll, fast = V.K() < 1 ? 0.4 : 1;
  const lo = Math.min(...notes.map(x => x.midi)), hi = Math.max(...notes.map(x => x.midi)), fnote = focusIdx != null ? notes[focusIdx] : null;
  let tempo = P.start_tempo || BASE_TEMPO, blind = false, tries = 0, auto = false, quick = false;
  const bsOf = () => (60 / P.bpm) / tempo * fast, span = n => n.start + n.dur;
  ui.stage({ title: P.label, hint: 'The whole line is laid out below. Hear it, wait, then sing it: your voice is drawn over the notes. Repeat it until it is clean.',
             chips: [['First note', noteName(notes[0].midi), 'mine'], ...(fnote ? [[`'${P.word}'`, noteName(fnote.midi), 'low']] : [])] });
  const hearing = () => [{ label: 'Phrase', play: () => playTune(notes, bsOf()), ms: span(last) * bsOf() * 1000, kind: 'both' },
                         { label: 'First note', midis: [notes[0].midi], kind: 'mine' },
                         ...(fnote ? [{ label: `'${P.word}' note`, midis: [fnote.midi], kind: 'low' }] : [])];
  const view = () => { roll.live(); roll.blind = false;
    return roll.score = { notes, bs: bsOf(), focus: focusIdx, word: P.word, span: Math.max(12, hi - lo + 5), centre: (hi + lo) / 2, horizon: span(last) * bsOf() * 1.15, cursor: null, trace: [], results: [], hidden: false }; };
  while (tries < 12) {
    const S = view();
    ui.hearables(hearing());
    ui.status(`Tempo ${Math.round(tempo * 100)}%. ${blind ? 'The line hides while you sing.' : 'Line shown.'} Press Start, or just sing to see your note.`, 'info');
    const go = auto ? 'Start' : await ui.choose([{ label: 'Start', kind: 'primary' }, { label: blind ? 'Show the line' : 'Hide the line (a challenge)', kind: 'ghost' }, { label: 'Skip', kind: 'ghost' }]);
    auto = false;
    if (go === 'Skip') return outcome(item, attempts.some(a => a.hit) ? 'hit' : 'skipped', attempts);
    if (go !== 'Start') { blind = !blind; continue; }
    tries++; S.hidden = blind; ui.hearables(null); ui.coach({ say: quick ? 'Again. First note, then go.' : 'Listen first.' });
    const bs = bsOf(), total = span(last) * bs, fast1 = quick;
    const play = fast1 ? (V.chord([notes[0].midi], 1.0), () => {}) : playTune(notes, bs);
    const listen = fast1 ? 1.0 : total + 0.4, goAt = fast1 ? 1.3 : listen + 3 * V.K();
    quick = false;
    const clock = sungClock(total * 1.8 + 3, (info, dt, sung, t) => {
      if (t < listen) return ui.status('Listen…', 'listen');
      if (t < goAt) return ui.status(`Hold it in your head… ${Math.ceil(goAt - t)}`, 'listen');
      if (sung === null) return ui.status('Sing now!', 'go');
      S.cursor = sung;
      const ref = [...notes].reverse().find(x => x.start * bs <= sung) || notes[0];
      S.trace.push({ t: sung, m: info.m === null ? null : info.m - 12 * Math.round((info.m - ref.midi) / 12) });
      ui.status(blind ? `Keep going… ${Math.max(0, Math.ceil(total * 1.5 - sung))}` : 'Sing it through', 'go');
    }, { startAfter: goAt, maxWait: goAt + 14 * V.K() });
    const redo = redoButton();
    const rec = await V.record({ maxSeconds: goAt + 60, onFrame: clock });
    play(); ui.clearActions();
    if (redo.redone) { tries--; quick = true; auto = true; continue; }
    S.cursor = null; S.hidden = false;
    const onset = Math.max(0, (clock.onset() ?? goAt) - 0.15), sung = rec.samples.subarray(Math.floor(onset * rec.rate));
    const trace = midiTrack(sung, rec.rate, V.gate), per = alignNotes(trace, notes);
    S.results = per || [];
    const heardAny = !!per, hits = per ? per.filter(x => x.hit).length : 0, share = per ? hits / notes.length : 0;
    const fo = per && focusIdx != null ? per[focusIdx] : null;
    let focus = null;
    if (fo && fo.heard) {
      const part = sung.subarray(Math.floor(fo.from * 0.05 * rec.rate), Math.floor((fo.to + 1) * 0.05 * rec.rate));
      focus = { note: fo.note, hit: fo.hit, cents: fo.cents, held_s: +(fo.frames * 0.05).toFixed(2), expected_s: +(fnote.dur * bs).toFixed(2), ...compact(takeFeatures(part, rec.rate, fnote.midi, V.gate)) };
    }
    const hit = heardAny && share >= 0.75 && (focusIdx == null || !!fo?.hit), perfect = hit && hits >= Math.ceil(0.9 * notes.length);
    const off = per ? per.map((x, i) => ({ x, i })).filter(o => !o.x.hit) : [];
    const a = { tempo, line: !blind, hit, perfect, heard: heardAny, share, first_try: tries === 1, notes: (per || []).map(x => ({ midi: x.midi, note: x.note, heard: x.heard, cents: x.cents, hit: x.hit })), focus };
    attempts.push(a);
    ui.status(!heardAny ? "I couldn't hear enough of you." : `${perfect ? '✓ Clean. ' : ''}${hits} of ${notes.length} notes on target.${off.length && off.length <= 4 ? ' Off: ' + off.map(o => `#${o.i + 1} ${o.x.note} ${o.x.heard ? (o.x.cents > 0 ? '+' : '') + o.x.cents + '¢' : 'not heard'}`).join(', ') : ''}`, hit ? 'good' : 'bad');
    const coached = coachOn(item, a, { samples: sung, rate: rec.rate }, `try${tries}`, tries);
    if (hit) {
      await coached;
      const pick = await ui.choose(perfect
        ? [...(tempo < 1 ? [{ label: 'Faster', kind: 'primary' }] : []), { label: 'Again', kind: tempo < 1 ? '' : 'primary' }, ...(!blind ? ['Try it hidden'] : []), { label: 'Done with this line', kind: 'ghost' }]
        : [{ label: 'Again', kind: 'primary' }, ...(tempo > 0.45 ? ['Slower'] : []), { label: 'Good enough', kind: 'ghost' }]);
      if (pick === 'Faster') tempo = Math.min(1, tempo + 0.15);
      else if (pick === 'Slower') tempo = Math.max(0.4, tempo - 0.15);
      else if (pick === 'Try it hidden') blind = true;
      else if (pick !== 'Again') return outcome(item, 'hit', attempts);
      auto = pick === 'Again' || pick === 'Faster' || pick === 'Slower';
      continue;
    }
    ui.hearables(hearing());
    const pick = await ui.choose([{ label: 'Try again', kind: 'primary' }, ...(tempo > 0.45 ? ['Slower'] : []), ...(blind ? ['Show the line'] : []), ...(fnote ? [`Practise '${P.word}' with the guide`] : []), { label: 'Skip', kind: 'ghost' }]);
    ui.hearables(null);
    if (pick === 'Skip') return outcome(item, attempts.some(a => a.hit) ? 'hit' : 'skipped', attempts);
    if (pick === 'Slower') tempo = Math.max(0.4, tempo - 0.15);
    if (pick === 'Show the line') blind = false;
    if (pick.startsWith('Practise')) await guided(fnote.midi);
    auto = pick === 'Try again' || pick === 'Slower' || pick.startsWith('Practise');
  }
  return outcome(item, attempts.some(a => a.hit) ? 'hit' : 'missed', attempts);
}

// ---------- the pitch game: steer the dot through the gates
function gameScorer(notes, bs, tol, grace = 0.25) {
  const st = notes.map(n => ({ inGap: 0, voiced: 0, cents: [], dur: n.dur * bs }));
  const win = i => Math.max(0.05, st[i].dur - Math.min(grace, st[i].dur * 0.35));
  return {
    feed(ts, m, dt) {                                           // which gate is open now (-1 if none); counts time spent inside the gap
      const i = notes.findIndex(n => ts >= n.start * bs && ts < (n.start + n.dur) * bs);
      if (i < 0 || ts - notes[i].start * bs < Math.min(grace, st[i].dur * 0.35) || m === null) return i;
      const dev = ((((m - notes[i].midi) * 100) % 1200) + 1800) % 1200 - 600;
      st[i].voiced += dt; st[i].cents.push(dev); if (Math.abs(dev) <= tol) st[i].inGap += dt;
      return i;
    },
    results() {
      return notes.map((n, i) => { const s = st[i]; return { midi: n.midi, note: noteName(n.midi), heard: s.voiced > 0.15, cents: s.cents.length ? Math.round(median(s.cents)) : null,
        hit: s.inGap / win(i) >= 0.55, share: +(s.inGap / win(i)).toFixed(2) }; });
    },
  };
}
const GAME_LEVELS = [
  { tol: 100, guide: true, tempo: 0.6, text: 'Wide gaps. Each note plays as its gate arrives, so just match it.' },
  { tol: 60, guide: true, tempo: 0.7, text: 'Narrower gaps, still guided.' },
  { tol: 50, guide: false, tempo: 0.85, text: 'No guide. Hear the gates in your head.' },
  { tol: 40, guide: false, tempo: 1, text: 'Full tempo and narrow gaps.' },
];
async function exGame(item) {
  const P = item.params, notes = P.notes, last = notes[notes.length - 1], attempts = [], fast = V.K() < 1 ? 0.4 : 1;
  const lo = Math.min(...notes.map(n => n.midi)), hi = Math.max(...notes.map(n => n.midi)), roll = ui.roll;
  let lvl = Math.min(GAME_LEVELS.length - 1, P.start_level || 0), wins = 0, auto = false, quick = false;
  ui.stage({ title: P.label, hint: 'You are the orange dot. Sing to move it: a higher note lifts it. Steer through each gap as its gate reaches you.',
             chips: [['Lowest', noteName(lo), 'low'], ['Highest', noteName(hi), 'mine']] });
  if (P.tutorial) ui.coach({ say: 'Sing a note and watch the orange dot: it rises when your pitch rises. Each gate is a note. Slide your voice so the dot goes through the gap. Stay quiet and the dot sinks.' });
  for (let n = 1; n <= 6; n++) {
    const L = GAME_LEVELS[lvl], bs = (60 / P.bpm) / L.tempo * fast;
    roll.live(); roll.blind = false; roll.setTargets([]);
    ui.hearables([{ label: 'Hear the notes', play: () => playTune(notes, bs), ms: (last.start + last.dur) * bs * 1000, kind: 'both' }, { label: 'First note', midis: [notes[0].midi], kind: 'mine' }]);
    ui.status(`Level ${lvl + 1} of ${GAME_LEVELS.length}. ${L.text} Press Start.`, 'info');
    if (!auto && await ui.choose([{ label: 'Start', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Skip') return outcome(item, 'skipped', attempts);
    auto = false; ui.hearables(null);
    const lead = (quick ? 1 : 3) * V.K(); quick = false;
    const endTs = (last.start + last.dur) * bs, scorer = gameScorer(notes, bs, L.tol), t0 = performance.now();
    const G = roll.game = { notes, bs, tol: L.tol, span: Math.max(14, hi - lo + 5), centre: (hi + lo) / 2, results: [], bird: notes[0].midi, silent: 0, final: false, endTs,
                            time: () => G.final ? G.endTs : (performance.now() - t0) / 1000 - lead };
    const stops = [], timers = L.guide ? notes.map(nn => setTimeout(() => stops.push(V.chord([nn.midi], Math.max(0.2, nn.dur * bs * 0.95))), (lead + nn.start * bs) * 1000)) : [];
    ui.coach({ say: L.guide ? 'The notes sound as the gates arrive.' : 'No guide this time.' });
    const redo = redoButton();
    const rec = await V.record({ maxSeconds: lead + endTs + 8, onFrame: info => {
      const ts = G.time(), i = scorer.feed(ts, info.m, info.dt);
      const ref = i >= 0 ? notes[i] : notes.find(nn => nn.start * bs > ts) || last;
      if (info.m === null) G.silent += info.dt; else { G.silent = 0; G.bird = info.m - 12 * Math.round((info.m - ref.midi) / 12); }
      G.results = scorer.results();
      ui.status(ts < 0 ? `Get ready… ${Math.ceil(-ts)}` : `Gate ${Math.min(notes.length, (i < 0 ? notes.findIndex(nn => nn.start * bs > ts) : i) + 1)} of ${notes.length}`, 'go');
      return ts > endTs + 0.4;
    } });
    timers.forEach(clearTimeout); stops.forEach(sp => { try { sp(); } catch (e) {} }); ui.clearActions();
    if (redo.redone) { n--; quick = true; auto = true; continue; }
    G.final = true; G.results = scorer.results();
    const per = G.results, hits = per.filter(x => x.hit).length, share = hits / notes.length, heardAny = per.some(x => x.heard);
    const fo = P.focus != null ? per[P.focus] : null;
    const hit = heardAny && share >= 0.7 && (!fo || fo.hit);
    const a = { game: true, tune: P.tune || null, level: lvl + 1, tol: L.tol, guide: L.guide, tempo: L.tempo, hit, heard: heardAny, share, first_try: false,
                notes: per.map(x => ({ midi: x.midi, note: x.note, heard: x.heard, cents: x.cents, hit: x.hit })), focus: fo ? { note: fo.note, hit: fo.hit, cents: fo.cents } : null };
    attempts.push(a);
    ui.status(!heardAny ? "I couldn't hear enough of you." : `${hit ? '✓ ' : ''}${hits} of ${notes.length} gates cleared${fo ? `. '${P.word}': ${fo.hit ? 'cleared' : 'missed'}` : ''}.`, hit ? 'good' : 'bad');
    const coached = coachOn(item, a, rec, `game${lvl + 1}-${n}`, n);
    if (hit) {
      await coached; wins++;
      const next = lvl < GAME_LEVELS.length - 1;
      const pick = await ui.choose([...(next ? [{ label: `Level ${lvl + 2}`, kind: 'primary' }] : []), { label: 'Again', kind: next ? '' : 'primary' }, { label: "That's enough", kind: 'ghost' }]);
      if (pick === "That's enough") return outcome(item, 'hit', attempts);
      if (pick !== 'Again') lvl++;
      continue;
    }
    const pick = await ui.choose(['Try again', ...(lvl > 0 ? ['Easier'] : []), { label: 'Skip', kind: 'ghost' }]);
    if (pick === 'Skip') return outcome(item, wins ? 'hit' : 'skipped', attempts);
    if (pick === 'Easier') lvl--;
  }
  return outcome(item, wins ? 'hit' : 'missed', attempts);
}

const EXERCISES = { game: exGame, tune: exTune, siren: exSiren, match: exMatch, steady: exSteady, onset: exOnset, scale: exScale, harmony: exHarmony };
