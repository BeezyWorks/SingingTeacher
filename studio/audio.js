// Sound in and out. One always-open microphone feeds everything: the live pitch display and every recording.
const V = (() => {
  const S = { ctx: null, stream: null, gate: 0.006, subs: new Set(), speaking: null, screen: 0, listener: null, muted: false,
              fast: new URLSearchParams(location.search).has('fast'), nowStop: null };
  const K = () => (S.fast ? 0.15 : 1); // the test suite runs the waits at a fraction of their length

  async function start() {
    S.ctx = new AudioContext(); await S.ctx.resume();
    return mic('');
  }
  async function mic(deviceId) {
    S.stream?.getTracks().forEach(t => t.stop());
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    S.listener?.node.disconnect(); S.listener?.src.disconnect();
    const src = S.ctx.createMediaStreamSource(S.stream), node = S.ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = e => {
      const chunk = e.inputBuffer.getChannelData(0).slice(), r = yinFull(chunk, S.ctx.sampleRate, S.gate);
      const info = { chunk, rate: S.ctx.sampleRate, dt: chunk.length / S.ctx.sampleRate, m: r && r.f ? toMidi(r.f) : null,
                     ap: r?.ap ?? null, rms: rmsOf(chunk) };
      for (const fn of [...S.subs]) fn(info);
    };
    src.connect(node); node.connect(S.ctx.destination); S.listener = { src, node };
    return S.stream.getAudioTracks()[0].label;
  }
  const devices = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.label);

  // A soft organ note. With `seconds` it ends itself; the returned function ends it early.
  function tone(midi, seconds) {
    const { ctx } = S, g = ctx.createGain(), t = ctx.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.05);
    if (seconds) { g.gain.setValueAtTime(0.16, t + seconds - 0.2); g.gain.linearRampToValueAtTime(0, t + seconds); }
    g.connect(ctx.destination);
    const parts = (midi < 50 ? [[1, 1], [2, 0.5], [3, 0.3], [4, 0.2]] : [[1, 1], [2, 0.3], [3, 0.15]]).map(([n, level]) => {
      const o = ctx.createOscillator(), h = ctx.createGain();
      o.frequency.value = n * toHz(midi); h.gain.value = level; o.connect(h).connect(g); o.start(t);
      if (seconds) o.stop(t + seconds);
      return o;
    });
    return () => { g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); parts.forEach(o => { try { o.stop(ctx.currentTime + 0.3); } catch { /* ended */ } }); };
  }
  const chord = (midis, seconds) => { const stops = midis.map(m => tone(m, seconds)); return () => stops.forEach(s => s()); };

  // Records until `onFrame` returns true, `maxSeconds` pass, or stopNow() is called. Resolves with all the samples.
  function record({ maxSeconds = 30, onFrame } = {}) {
    return new Promise(resolve => {
      const chunks = []; let t = 0, done = false, timer;
      const finish = () => {
        if (done) return; done = true; S.subs.delete(sub); clearTimeout(timer); S.nowStop = null;
        const samples = new Float32Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0;
        for (const c of chunks) { samples.set(c, o); o += c.length; }
        resolve({ samples, rate: S.ctx.sampleRate });
      };
      const sub = info => { chunks.push(info.chunk); t += info.dt; if (onFrame?.(info, t) === true) finish(); };
      S.subs.add(sub); S.nowStop = finish; timer = setTimeout(finish, maxSeconds * 1000);
    });
  }

  // Speech belongs to the screen it started on: leaving stops it, and a late voice for an old screen is dropped.
  const stopSpeech = () => { S.screen++; try { S.speaking?.stop(); } catch { /* ended */ } S.speaking = null; };
  async function say(url, forScreen = S.screen) {
    if (S.muted) return;
    const buffer = await S.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    if (forScreen !== S.screen) return;
    try { S.speaking?.stop(); } catch { /* ended */ }
    const src = S.ctx.createBufferSource(); src.buffer = buffer; src.connect(S.ctx.destination); src.start(); S.speaking = src;
  }
  function wav(samples, rate) {
    const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const str = (o, text) => [...text].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
    return new Blob([v], { type: 'audio/wav' });
  }
  const base64 = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
  return { S, K, start, mic, devices, tone, chord, record, say, stopSpeech, wav, base64,
           get ctx() { return S.ctx; }, get gate() { return S.gate; }, set gate(v) { S.gate = v; },
           get muted() { return S.muted; }, set muted(v) { S.muted = v; if (v) stopSpeech(); },
           subscribe: fn => { S.subs.add(fn); return () => S.subs.delete(fn); }, stopNow: () => S.nowStop?.() };
})();
