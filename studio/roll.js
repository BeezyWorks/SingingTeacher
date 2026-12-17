// The piano roll: your voice scrolling past a ladder of notes, with the notes you are aiming for as coloured bands.
class Roll {
  constructor(canvas) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.hist = []; this.targets = []; this.blind = false;
    this.frozen = null; this.centre = null; this.seconds = 9; this.hint = '';
    new ResizeObserver(() => this.resize()).observe(canvas); this.resize();
    const loop = () => { this.draw(); requestAnimationFrame(loop); }; loop();
  }
  resize() { const d = devicePixelRatio || 1, r = this.c.getBoundingClientRect(); this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d); this.d = d; }
  push(m) { if (this.blind) return; const now = performance.now(); this.hist.push({ t: now, m }); while (this.hist.length && now - this.hist[0].t > (this.seconds + 1) * 1000) this.hist.shift(); }
  setTargets(list) { this.targets = list; }
  live() { this.frozen = null; this.hist = []; this.game = null; this.score = null; }
  // Shows a finished take, whole, against its target. `trace` is midi per 50 ms.
  freeze(trace, label) { this.frozen = { trace, label }; }
  draw() {
    const { g, c, d } = this, W = c.width, H = c.height; if (!W) return;
    if (this.game) return this.drawGame();
    if (this.score) return this.drawScore();
    const span = 14, per = H / span, now = performance.now();
    const f = this.frozen, voiced = f ? f.trace.filter(m => m !== null) : this.hist.filter(p => now - p.t < 1500 && p.m !== null).map(p => p.m);
    const aim = voiced.length ? median(voiced) : (this.targets[0] ? this.targets.reduce((s, t) => s + t.midi, 0) / this.targets.length : (this.centre ?? 52));
    this.centre = this.centre === null ? aim : this.centre + (aim - this.centre) * 0.07;
    const y = m => H / 2 - (m - this.centre) * per;
    g.clearRect(0, 0, W, H);
    // ladder of semitones
    g.font = `${11 * d}px ui-rounded, system-ui`; g.textBaseline = 'middle';
    for (let k = Math.floor(this.centre - span / 2); k <= Math.ceil(this.centre + span / 2); k++) {
      const natural = ![1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12), c0 = ((k % 12) + 12) % 12 === 0;
      g.strokeStyle = c0 ? 'rgba(255,255,255,.16)' : natural ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.025)';
      g.lineWidth = d; g.beginPath(); g.moveTo(44 * d, y(k)); g.lineTo(W, y(k)); g.stroke();
      if (natural) { g.fillStyle = 'rgba(190,196,235,.55)'; g.fillText(noteName(k), 8 * d, y(k)); }
    }
    // targets
    for (const t of this.targets) {
      const half = (t.cents ?? 35) / 100 * per, col = t.kind === 'low' ? '139,124,246' : '45,212,191';
      g.fillStyle = `rgba(${col},${t.dim ? 0.1 : 0.2})`; g.fillRect(44 * d, y(t.midi) - half, W, half * 2);
      g.strokeStyle = `rgba(${col},.9)`; g.lineWidth = 2 * d; g.beginPath(); g.moveTo(44 * d, y(t.midi)); g.lineTo(W, y(t.midi)); g.stroke();
      g.fillStyle = `rgb(${col})`; g.fillText(`${t.label ?? ''} ${noteName(t.midi)}`, 52 * d, y(t.midi) - half - 8 * d);
    }
    // your voice
    const X0 = 48 * d;
    let pts;
    if (f) { const n = Math.max(1, f.trace.length - 1); pts = f.trace.map((m, i) => ({ x: X0 + (W - X0 - 16 * d) * i / n, m })); }
    else pts = this.hist.map(p => ({ x: W - 16 * d - (now - p.t) / (this.seconds * 1000) * (W - X0 - 16 * d), m: p.m }));
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 4 * d; g.strokeStyle = '#ffb44a'; g.shadowColor = 'rgba(255,180,74,.6)'; g.shadowBlur = 10 * d;
    g.beginPath(); let pen = false;
    for (const p of pts) { if (p.m === null || p.x < X0) { pen = false; continue; } pen ? g.lineTo(p.x, y(p.m)) : g.moveTo(p.x, y(p.m)); pen = true; }
    g.stroke(); g.shadowBlur = 0;
    // the note you are singing right now
    const last = !f && this.hist.length && now - this.hist.at(-1).t < 400 ? this.hist.findLast(p => p.m !== null && now - p.t < 400) : null;
    if (last) {
      const cents = Math.round((last.m - Math.round(last.m)) * 100), label = `${noteName(last.m)} ${cents >= 0 ? '+' : ''}${cents}¢`;
      g.fillStyle = '#ffb44a'; g.beginPath(); g.arc(W - 16 * d, y(last.m), 7 * d, 0, 7); g.fill();
      g.font = `600 ${12 * d}px ui-rounded, system-ui`; const w = g.measureText(label).width + 16 * d;
      g.fillStyle = 'rgba(14,16,32,.85)'; g.beginPath(); g.roundRect(W - 28 * d - w, y(last.m) - 12 * d, w, 24 * d, 12 * d); g.fill();
      g.fillStyle = '#ffd39a'; g.fillText(label, W - 20 * d - w, y(last.m));
    }
    if (this.blind) { g.fillStyle = 'rgba(14,16,32,.55)'; g.fillRect(X0, 0, W, H); g.fillStyle = '#c7ccf2'; g.font = `600 ${18 * d}px ui-rounded, system-ui`; g.textAlign = 'center';
      g.fillText('Line hidden. Just sing it.', (W + X0) / 2, H / 2); g.textAlign = 'left'; }
  }

  // Flappy-bird style: your voice is the dot, each note arrives as a gate whose gap is the note, and you steer through.
  drawGame() {
    const { g, c, d } = this, W = c.width, H = c.height, G = this.game, per = H / G.span, X0 = 48 * d, bx = X0 + 0.25 * (W - X0);
    const ts = G.time(), pps = (W - bx) / 4, y = m => H / 2 - (m - G.centre) * per, now = performance.now(), dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    if (G.final) { const lp = this.hist.findLast(p => p.m !== null && now - p.t < 400); if (lp) { G.bird = lp.m - 12 * Math.round((lp.m - G.centre) / 12); G.silent = 0; } }
    g.clearRect(0, 0, W, H);
    g.font = `${11 * d}px ui-rounded, system-ui`; g.textBaseline = 'middle';
    for (let k = Math.floor(G.centre - G.span / 2); k <= Math.ceil(G.centre + G.span / 2); k++) {
      const natural = ![1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12);
      g.strokeStyle = natural ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.02)'; g.lineWidth = d;
      g.beginPath(); g.moveTo(X0, y(k)); g.lineTo(W, y(k)); g.stroke();
      if (natural) { g.fillStyle = 'rgba(190,196,235,.5)'; g.fillText(noteName(k), 8 * d, y(k)); }
    }
    G.notes.forEach((n, i) => {
      const x1 = bx + (n.start * G.bs - ts) * pps, x2 = x1 + n.dur * G.bs * pps, a = Math.max(x1, X0), w = x2 - 4 * d - a;
      if (w <= 0 || x1 > W) return;
      const done = ts >= (n.start + n.dur) * G.bs, cur = ts >= n.start * G.bs && !done, res = G.results[i];
      const col = done ? (res && res.hit ? '74,222,128' : '251,113,133') : cur ? '255,180,74' : '139,124,246';
      const half = Math.max(G.tol / 100, 0.45) * per, top = y(n.midi) - half, bottom = y(n.midi) + half;
      g.fillStyle = `rgba(${col},${done ? 0.3 : 0.24})`; g.strokeStyle = `rgba(${col},.95)`; g.lineWidth = 2 * d;
      g.beginPath(); g.roundRect(a, -12 * d, w, Math.max(0, top + 12 * d), 8 * d); g.fill(); g.stroke();
      g.beginPath(); g.roundRect(a, bottom, w, Math.max(0, H - bottom + 12 * d), 8 * d); g.fill(); g.stroke();
      g.fillStyle = `rgb(${col})`; g.font = `700 ${12 * d}px ui-rounded, system-ui`; g.fillText(noteName(n.midi), a + 6 * d, top - 12 * d);
    });
    // the dot: sinks slowly while you are silent, like a bird that stops flapping
    if (G.silent > 0.25 && !G.final) G.bird = Math.max(G.centre - G.span / 2 + 1, G.bird - 3 * dt);
    this.by = this.by === undefined ? y(G.bird) : this.by + (y(G.bird) - this.by) * Math.min(1, dt * 18);
    (this.trail = this.trail || []).push({ t: now, y: this.by }); while (this.trail.length && now - this.trail[0].t > 1200) this.trail.shift();
    g.lineWidth = 4 * d; g.lineCap = 'round'; g.strokeStyle = 'rgba(255,180,74,.5)'; g.beginPath();
    this.trail.forEach((p, k) => { const x = bx - (now - p.t) / 1000 * pps; k ? g.lineTo(x, p.y) : g.moveTo(x, p.y); }); g.stroke();
    g.shadowColor = 'rgba(255,180,74,.8)'; g.shadowBlur = 14 * d; g.fillStyle = '#ffb44a';
    g.beginPath(); g.arc(bx, this.by, 11 * d, 0, 7); g.fill(); g.shadowBlur = 0;
    g.fillStyle = '#2a1500'; g.beginPath(); g.arc(bx + 4 * d, this.by - 3 * d, 2.5 * d, 0, 7); g.fill();
    if (ts < 0 && !G.final) { g.fillStyle = 'rgba(14,16,32,.5)'; g.fillRect(X0, 0, W, H); g.fillStyle = '#fff'; g.font = `800 ${46 * d}px ui-rounded, system-ui`; g.textAlign = 'center';
      g.fillText(String(Math.ceil(-ts)), (W + X0) / 2, H / 2); g.textAlign = 'left'; }
  }

  // What you are singing right now: a pale trail of the last few seconds ending in a dot and a "note +cents" label.
  // `fold` keeps an octave-off voice on screen. Paler than a recorded take so the two cannot be confused.
  ambient(y, X0, W, d, centre) {
    const g = this.g, now = performance.now(), pps = (W - X0 - 14 * d) / 4, fold = m => m - 12 * Math.round((m - centre) / 12);
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 3 * d; g.strokeStyle = 'rgba(199,204,242,.7)'; g.beginPath(); let pen = false;
    for (const p of this.hist) {
      const age = now - p.t; if (age > 4000 || p.m === null) { pen = false; continue; }
      const x = W - 14 * d - age / 1000 * pps; pen ? g.lineTo(x, y(fold(p.m))) : g.moveTo(x, y(fold(p.m))); pen = true;
    }
    g.stroke();
    const last = this.hist.findLast(p => p.m !== null && now - p.t < 400);
    if (!last) return;
    const cents = Math.round((last.m - Math.round(last.m)) * 100), label = `${noteName(last.m)} ${cents >= 0 ? '+' : ''}${cents}¢`, ly = y(fold(last.m));
    g.fillStyle = '#c7ccf2'; g.beginPath(); g.arc(W - 14 * d, ly, 6 * d, 0, 7); g.fill();
    g.font = `600 ${12 * d}px ui-rounded, system-ui`; const w = g.measureText(label).width + 16 * d;
    g.fillStyle = 'rgba(14,16,32,.88)'; g.beginPath(); g.roundRect(W - 26 * d - w, ly - 12 * d, w, 24 * d, 12 * d); g.fill();
    g.fillStyle = '#e4e7ff'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(label, W - 18 * d - w, ly);
  }
  // The whole line laid out in time: every note you are meant to sing as a bar, your voice drawn over it, results coloured afterwards.
  drawScore() {
    const { g, c, d } = this, W = c.width, H = c.height, S = this.score, per = H / S.span, X0 = 48 * d, plot = W - X0 - 14 * d;
    const x = t => X0 + plot * t / S.horizon, y = m => H / 2 - (m - S.centre) * per;
    g.clearRect(0, 0, W, H); g.font = `${11 * d}px ui-rounded, system-ui`; g.textBaseline = 'middle'; g.textAlign = 'left';
    for (let k = Math.floor(S.centre - S.span / 2); k <= Math.ceil(S.centre + S.span / 2); k++) {
      const natural = ![1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12);
      g.strokeStyle = natural ? 'rgba(255,255,255,.06)' : 'rgba(255,255,255,.02)'; g.lineWidth = d;
      g.beginPath(); g.moveTo(X0, y(k)); g.lineTo(W, y(k)); g.stroke();
      if (natural) { g.fillStyle = 'rgba(190,196,235,.5)'; g.fillText(noteName(k), 8 * d, y(k)); }
    }
    if (!S.hidden) S.notes.forEach((n, i) => {
      const x1 = x(n.start * S.bs), x2 = x((n.start + n.dur) * S.bs) - 3 * d, half = 0.5 * per, res = S.results[i];
      const col = res ? (res.hit ? '74,222,128' : '251,113,133') : (i === S.focus ? '255,180,74' : '45,212,191');
      g.fillStyle = `rgba(${col},.22)`; g.strokeStyle = `rgba(${col},.95)`; g.lineWidth = 2 * d;
      g.beginPath(); g.roundRect(x1, y(n.midi) - half, Math.max(4 * d, x2 - x1), half * 2, 6 * d); g.fill(); g.stroke();
      g.fillStyle = `rgb(${col})`; g.font = `700 ${11 * d}px ui-rounded, system-ui`;
      g.fillText(i === S.focus && S.word ? `${noteName(n.midi)} “${S.word}”` : noteName(n.midi), x1 + 2 * d, y(n.midi) - half - 9 * d);
      if (res && !res.hit && res.heard) g.fillText(`${res.cents > 0 ? '+' : ''}${res.cents}¢`, x1 + 2 * d, y(n.midi) + half + 10 * d);
      if (res && !res.heard) g.fillText('not heard', x1 + 2 * d, y(n.midi) + half + 10 * d);
    });
    if (S.hidden) { g.fillStyle = 'rgba(14,16,32,.55)'; g.fillRect(X0, 0, W, H); g.fillStyle = '#c7ccf2'; g.font = `600 ${18 * d}px ui-rounded, system-ui`; g.textAlign = 'center';
      g.fillText('Line hidden. Just sing it.', (W + X0) / 2, H / 2); g.textAlign = 'left'; return; }
    g.lineJoin = g.lineCap = 'round'; g.lineWidth = 4 * d; g.strokeStyle = '#ffb44a'; g.shadowColor = 'rgba(255,180,74,.6)'; g.shadowBlur = 10 * d;
    g.beginPath(); let pen = false, prev = -1;
    for (const p of S.trace) { if (p.m === null || p.t - prev > 0.3) pen = false; prev = p.t; if (p.m === null) continue; pen ? g.lineTo(x(p.t), y(p.m)) : g.moveTo(x(p.t), y(p.m)); pen = true; }
    g.stroke(); g.shadowBlur = 0;
    if (S.cursor === null) this.ambient(y, X0, W, d, S.centre);
    if (S.cursor !== null) { g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = d; g.beginPath(); g.moveTo(x(S.cursor), 0); g.lineTo(x(S.cursor), H); g.stroke(); }
  }
}
