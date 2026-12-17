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
  live() { this.frozen = null; this.hist = []; }
  // Shows a finished take, whole, against its target. `trace` is midi per 50 ms.
  freeze(trace, label) { this.frozen = { trace, label }; }
  draw() {
    const { g, c, d } = this, W = c.width, H = c.height; if (!W) return;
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
}
