// The screen: builds the pages and gives the exercises a small set of calls to talk to the person.
const $ = id => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), attrs.text !== undefined ? { textContent: attrs.text } : {});
  for (const [k, v] of Object.entries(attrs)) { if (k === 'text') continue; k === 'class' ? el.className = v : k.startsWith('on') ? el[k] = v : el.setAttribute(k, v); }
  kids.flat().filter(x => x != null).forEach(x => el.append(x));
  return el;
};
const ui = (() => {
  let roll, hearKeys = {};
  const screen = () => $('screen');
  const mount = (...nodes) => { screen().replaceChildren(...nodes); window.scrollTo(0, 0); };

  function sessionScreen() {
    mount(
      h('div', { class: 'stepper', id: 'stepper' }),
      h('section', { class: 'card stage' },
        h('div', { class: 'stage-head' }, h('div', {}, h('h2', { id: 'title' }), h('p', { id: 'hint', class: 'mute' })), h('div', { class: 'chips', id: 'chips' })),
        h('canvas', { id: 'roll' }), h('div', { class: 'meter' }, h('i', { id: 'meter' })),
        h('div', { class: 'status info', id: 'status', role: 'status', 'aria-live': 'polite' }),
        h('div', { class: 'hear', id: 'hear' }), h('div', { class: 'actions', id: 'actions' })),
      h('section', { class: 'card coach', id: 'coach' }, h('div', { class: 'avatar' }, '♪'), h('div', { class: 'grow' }, h('div', { class: 'say', id: 'coach-say' }), h('div', { id: 'coach-cue' }), h('div', { class: 'who', id: 'coach-who' }))));
    roll = new Roll($('roll'));
    return roll;
  }
  const chip = (label, text, kind) => h('div', { class: `chip ${kind}` }, h('small', { text: label }), text);
  return {
    mount, sessionScreen, chip,
    get roll() { return roll; },
    stage({ title, hint, chips = [] }) { $('title').textContent = title; $('hint').textContent = hint || ''; $('chips').replaceChildren(...chips.map(c => chip(...c))); },
    status(text, kind = 'info') { const el = $('status'); el.className = `status ${kind}`; el.textContent = text; },
    progress(i, n) { $('stepper').replaceChildren(...Array.from({ length: n }, (_, k) => h('i', { class: k < i ? 'done' : k === i ? 'now' : '' }))); },
    // Buttons; resolves with the label pressed. Pressing anything stops the coach talking.
    choose(buttons) {
      return new Promise(resolve => {
        $('actions').replaceChildren(...buttons.map(b => { const { label, kind = 'btn' } = typeof b === 'string' ? { label: b } : b;
          return h('button', { class: `btn ${kind === 'primary' ? 'primary' : kind === 'ghost' ? 'ghost' : ''}`, text: label,
            onclick: () => { V.stopSpeech(); $('actions').replaceChildren(); resolve(label); } }); }));
      });
    },
    clearActions() { $('actions').replaceChildren(); },
    // Play-and-hold buttons for hearing notes on their own. Tap for a moment, or hold for as long as you like.
    hearables(list) {
      Object.values(hearKeys).forEach(k => k.up()); hearKeys = {};
      $('hear').replaceChildren(...(list || []).map((it, i) => {
        if (it.play) {                    // a phrase: plays through once per press
          const b = h('button', { class: it.kind || 'mine', 'aria-label': `Hear ${it.label}` }, '▶ ', it.label, h('kbd', { text: String(i + 1) }));
          let cancel = null;
          const go = () => { cancel?.(); cancel = it.play(); b.classList.add('on'); setTimeout(() => b.classList.remove('on'), it.ms || 1000); };
          b.onpointerdown = e => { e.preventDefault(); go(); };
          hearKeys[String(i + 1)] = { down: go, up() {} };
          return b;
        }
        const b = h('button', { class: it.kind || 'mine', 'aria-label': `Hear ${it.label}` }, '▶ ', it.label, h('kbd', { text: String(i + 1) }));
        let stop = null, since = 0;
        const down = () => { if (stop) return; since = performance.now(); stop = V.chord(it.midis); b.classList.add('on'); };
        const up = () => { if (!stop) return; const s = stop, wait = Math.max(0, 1200 - (performance.now() - since)); stop = null; setTimeout(() => { s(); }, wait); b.classList.remove('on'); };
        b.onpointerdown = e => { e.preventDefault(); down(); };
        b.onpointerup = b.onpointerleave = b.onpointercancel = up;
        hearKeys[String(i + 1)] = { down, up };
        return b;
      }));
    },
    coach({ say = '', cue = '', loading = false, model = '' } = {}) {
      $('coach-say').className = loading ? 'say thinking' : 'say';
      $('coach-say').textContent = loading ? 'Listening to that' : say;
      $('coach-cue').replaceChildren(...(cue && !loading ? [h('div', { class: 'cue', text: cue })] : []));
      $('coach-who').textContent = loading || !say ? '' : model === 'astra' ? 'Listened to your recording' : '';
    },
    setMeter(rms) { const m = $('meter'); if (m) m.style.width = Math.min(100, rms * 600) + '%'; },
    header(state) {
      $('streak').textContent = state.streak?.days ? `🔥 ${state.streak.days}` : '';
      $('xp').textContent = state.xp ? `${state.xp} XP` : '';
    },
    keys() { addEventListener('keydown', e => { if (!e.repeat && hearKeys[e.key] && !/INPUT|SELECT/.test(e.target.tagName)) { e.preventDefault(); hearKeys[e.key].down(); } });
             addEventListener('keyup', e => hearKeys[e.key]?.up()); },
  };
})();
