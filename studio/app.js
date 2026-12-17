// The shell: home, setup, running a lesson, and the wrap-up.
const app = {
  session: '', said: {}, xp: 0, gains: {}, range: null, state: null,
  addXp(xp, skill) { this.xp += xp; this.gains[skill] = (this.gains[skill] || 0) + xp; $('xp').textContent = `${(this.state?.studio.xp || 0) + this.xp} XP`; },
};
const get = async path => (await fetch(path)).json();
const pct = (a, b) => Math.min(100, Math.round(100 * a / b)) + '%';
const spoken = text => { if (V.muted || !text || !V.ctx) return; const screen = V.S.screen; api('/voice', { text }).then(v => V.say(v.audio, screen)).catch(() => {}); };

async function home() {
  app.state = await get('/api/state');
  const { studio: st, learner: lp, plan } = app.state;
  ui.header(st);
  const skills = h('div', { class: 'skills' }, Object.entries(st.skills).map(([k, s]) =>
    h('div', { class: 'skill' }, h('div', { class: 'top' }, h('span', { text: s.label }), h('span', { text: `Level ${s.level}` })),
      h('div', { class: 'bar2' }, h('i', { style: `width:${pct(s.into, s.needed)}` })), h('div', { class: 'mute small', text: `${s.into} / ${s.needed} XP to the next level` }))));
  const planCard = h('section', { class: 'card hero' });
  if (!app.state.has_key) planCard.append(h('p', { class: 'bad', text: 'Add your OpenRouter key to the .env file so the coach can listen.' }));
  if (plan) {
    planCard.append(h('h3', { text: "Today's lesson" }), h('h1', { text: 'Ready when you are' }), h('p', { class: 'mute', text: plan.intro }),
      h('ol', { class: 'plan' }, plan.items.map((it, i) => h('li', {}, h('span', { class: 'n', text: String(i + 1) }),
        h('div', {}, h('b', { text: it.title }), h('span', { class: 'why', text: it.coach_note || it.reason }))))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', text: 'Start the lesson', onclick: () => runLesson(plan) }),
        h('button', { class: 'btn ghost', text: 'Plan a different one', onclick: makePlan })));
  } else {
    planCard.append(h('h3', { text: 'Voice coach' }), h('h1', { text: st.sessions.length ? 'Ready for today?' : 'Welcome' }),
      h('p', { class: 'mute', text: 'Your coach looks at what has been easy and what has been hard, and builds today\'s lesson from that. Plan on 30 to 40 minutes, but you stay on each exercise as long as you need. Headphones on.' }),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', text: "Plan today's lesson", onclick: makePlan })));
  }
  const voice = h('section', { class: 'card' }, h('h3', { text: 'What the coach knows about you' }));
  if (lp.strengths?.length || lp.weaknesses?.length) {
    voice.append(h('div', { class: 'tags' }, ...(lp.strengths || []).map(t => h('span', { class: 'tag good', text: t })), ...(lp.weaknesses || []).map(t => h('span', { class: 'tag work', text: t }))));
    const sw = lp.start_with || {};
    voice.append(h('p', { class: 'mute small', text: [sw.easiest_notes?.length ? `Easiest notes: ${sw.easiest_notes.join(', ')}.` : '', sw.hardest_notes?.length ? `Hardest: ${sw.hardest_notes.join(', ')}.` : '',
      app.state.range ? `Range: ${noteName(app.state.range.low)} to ${noteName(app.state.range.high)}.` : ''].join(' ') }));
  } else voice.append(h('p', { class: 'mute', text: 'Nothing yet: it learns as you practise.' }));
  const foot = h('p', { class: 'mute small', text: `${app.state.month_spend ? `About $${app.state.month_spend.toFixed(2)} spent on the coach this month.  ` : ''}` },
    h('a', { href: '/lessons.html', text: 'Older lessons', style: 'color:inherit' }));
  const practice = practiceCard(app.state.menu || []);
  ui.mount(planCard, practice, h('h3', { text: 'Your skills', style: 'margin-top:22px' }), skills, voice, foot);
}
// Anything on the menu, any time, with no plan: one exercise per session.
const GROUPS = [['Songs', i => i.id.startsWith('song-') && i.type === 'tune'], ['Pitch games', i => i.type === 'game'],
                ['Single notes', i => i.type === 'match'], ['Holds and starts', i => i.type === 'steady' || i.type === 'onset'],
                ['Warm-ups and scales', i => i.type === 'siren' || i.type === 'scale'], ['Harmony', i => i.type === 'harmony']];
function practiceCard(menu) {
  const card = h('section', { class: 'card' }, h('h3', { text: 'Practise on your own' }), h('p', { class: 'mute small', text: 'Pick anything, any time. No plan needed.' }));
  for (const [name, test] of GROUPS) {
    const items = menu.filter(test); if (!items.length) continue;
    card.append(h('details', { class: 'group' }, h('summary', { text: `${name} (${items.length})` }),
      h('div', { class: 'list' }, items.map(it => h('button', { class: 'btn ghost pick', title: it.reason, text: it.title, onclick: () => runLesson({ intro: '', items: [{ ...it, coach_note: it.reason }] }) })))));
  }
  return card;
}
async function makePlan() {
  ui.mount(h('section', { class: 'card hero' }, h('h3', { text: 'Voice coach' }), h('h1', { text: 'Planning today\'s lesson' }), h('p', { class: 'thinking', text: 'Looking at what has been easy and what has been hard' })));
  app.session = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  try { await api('/api/plan', {}); } catch (e) { alert('Could not plan: ' + e.message); }
  home();
}

// ---------- quick setup: microphone, room, headphones
async function setup(homeNote) {
  const list = h('ul', { class: 'plan' }), pick = h('select', {}), actions = h('div', { class: 'row' });
  ui.mount(h('section', { class: 'card hero' }, h('h3', { text: 'Setting up' }), h('h1', { text: 'A quick check' }),
    h('p', { class: 'mute', text: 'Headphones on. I will listen to the room for a moment, then play a note to make sure the microphone is not hearing your headphones.' }),
    list, h('p', {}, 'Microphone ', pick), actions));
  const row = (text, ok) => list.append(h('li', { class: ok ? 'done' : '' }, h('span', { class: 'n', text: ok ? '✓' : '!' }), h('div', {}, h('b', { text }))));
  let decide;
  pick.onchange = () => V.mic(pick.value).then(() => decide?.(1));
  for (;;) {
    list.replaceChildren(); actions.replaceChildren();
    const label = V.ctx ? V.S.stream.getAudioTracks()[0].label : await V.start();
    pick.replaceChildren(...(await V.devices()).map(d => h('option', { value: d.deviceId, text: d.label })));
    const current = [...pick.options].find(o => o.text === label); if (current) pick.value = current.value;
    row(`Microphone: ${label}`, true);
    const room = await V.record({ maxSeconds: 3 * V.K() + 0.2, onFrame: (i, t) => t >= 3 * V.K() });
    const noise = rmsOf(room.samples); V.gate = Math.min(0.006, Math.max(0.003, noise * 3));
    row(noise < 0.01 ? 'The room is quiet' : 'The room is a bit noisy, so soft notes may be missed', noise < 0.01);
    const stop = V.chord([homeNote]), heard = [];
    await V.record({ maxSeconds: 2.6 * V.K() + 0.3, onFrame: (i, t) => { heard.push(i.m); return t >= 2.4 * V.K(); } }); stop();
    const bleed = heard.filter(m => m !== null && Math.abs(centsFrom(m, homeNote)) < 50).length > heard.length * 0.2;
    row(bleed ? 'The microphone can hear the note: turn it down, or use headphones' : 'Headphones are not leaking into the microphone', !bleed);
    const choice = new Promise(r => { decide = r; });
    actions.append(h('button', { class: 'btn primary', text: bleed ? 'Carry on anyway' : 'Continue', onclick: () => decide(0) }), h('button', { class: 'btn ghost', text: 'Check again', onclick: () => decide(1) }));
    if (await choice === 0) return;
  }
}

async function runLesson(plan) {
  app.session = new Date().toISOString().replace(/\D/g, '').slice(0, 14); app.xp = 0; app.said = {}; app.gains = {}; app.range = null; app.rescued = false;
  const homeNote = Math.round(app.state.home ?? 51);
  try { await setup(homeNote); } catch (e) { alert('The microphone could not start: ' + e.message); return home(); }
  const roll = ui.sessionScreen();
  V.subscribe(info => { ui.setMeter(info.rms); roll.push(info.m); });
  const results = [], items = plan.items;
  for (const [i, item] of items.entries()) {
    ui.progress(i, items.length);
    ui.stage({ title: item.title, hint: `Usually about ${item.minutes} min. Take as long as you need.`, chips: [] }); ui.hearables(null); roll.setTargets([]); roll.live();
    ui.status('Up next', 'info'); ui.coach({ say: item.coach_note || item.reason }); spoken(item.coach_note || item.reason);
    if (await ui.choose([{ label: 'Begin', kind: 'primary' }, { label: 'Skip this one', kind: 'ghost' }, { label: 'End the lesson', kind: 'ghost' }]) === 'End the lesson') break;
    V.stopSpeech();
    let r;
    try { r = await EXERCISES[item.type](item); } catch (e) { console.error(e); r = { id: item.id, type: item.type, title: item.title, result: 'error', hits: 0, tries: 0 }; ui.status('Something went wrong with that one: ' + e.message, 'bad'); await wait(2); }
    results.push(r);
    // two cold exercises in a row: stop piling on difficulty and finish something the voice can do
    const cold = results.slice(-2).length === 2 && results.slice(-2).every(x => x.tries > 0 && x.hits === 0);
    if (cold && plan.easy_win && !app.rescued && i < items.length - 1) {
      app.rescued = true; ui.hearables(null); roll.setTargets([]); roll.live();
      ui.stage({ title: 'A quick win', hint: 'That was a tough stretch. Here is one you can do.', chips: [] });
      ui.status('Up next', 'info'); const say = "Those were hard. Let's do one that is yours, then carry on."; ui.coach({ say }); spoken(say);
      if (await ui.choose([{ label: 'Begin', kind: 'primary' }, { label: 'Skip', kind: 'ghost' }]) === 'Begin') { V.stopSpeech(); results.push(await EXERCISES.match(plan.easy_win)); }
    }
  }
  ui.progress(items.length, items.length); ui.hearables(null); ui.clearActions(); ui.stage({ title: 'Lesson over', hint: '', chips: [] });
  ui.status('Your coach is looking back over the session', 'busy'); ui.coach({ loading: true });
  let wrap = { say: '', next: '', studio: null };
  try { wrap = await api('/api/finish', { results, xp: app.xp, range: app.range }); } catch (e) { wrap.say = 'Saved, but the coach could not write a summary: ' + e.message; }
  summary(wrap, results);
}
function summary(wrap, results) {
  const gained = Object.entries(wrap.gained || app.gains).filter(([, v]) => v > 0);
  ui.mount(h('section', { class: 'card hero' }, h('h3', { text: 'Lesson over' }), h('h1', { text: `+${app.xp} XP` }),
    h('div', { class: 'tags' }, ...gained.map(([k, v]) => h('span', { class: 'tag good', text: `${wrap.studio?.skills[k]?.label || k} +${v}` }))),
    h('ul', { class: 'plan' }, results.map(r => h('li', { class: r.result === 'hit' ? 'done' : '' }, h('span', { class: 'n', text: r.result === 'hit' ? '✓' : r.result === 'skipped' ? '–' : '·' }),
      h('div', {}, h('b', { text: r.title }), h('span', { class: 'why', text: r.tries ? `${r.hits} of ${r.tries} tries on target` : r.result }))))),
    h('div', { class: 'coach' }, h('div', { class: 'avatar', text: '♪' }, ), h('div', { class: 'grow' }, h('div', { class: 'say', text: wrap.say }), wrap.next ? h('div', { class: 'cue', text: `Next time: ${wrap.next}` }) : null)),
    h('p', { class: 'mute small', text: wrap.cost ? `This lesson cost about $${wrap.cost.toFixed(2)}.` : '' }),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', text: 'Back to home', onclick: () => { V.stopSpeech(); home(); } }))));
  spoken(wrap.say);
}

$('mute').onclick = () => { V.muted = !V.muted; $('mute').textContent = V.muted ? '🔇' : '🔊'; };
ui.keys();
home();
