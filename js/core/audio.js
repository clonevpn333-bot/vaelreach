// WebAudio: synthesized SFX (no samples needed), positional one-shots, ambience beds and voice-line playback.
// The context may only start from a user gesture: call unlock() from a click/keypress.
export class Audio {
  constructor() { this.ctx = null; this.master = null; this.voices = new Map(); this.enabled = true; this.listener = { x: 0, y: 0, z: 0, yaw: 0 }; }
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const C = window.AudioContext || window.webkitAudioContext; this.ctx = new C();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain(); this.sfx.connect(this.master);
      this.music = this.ctx.createGain(); this.music.gain.value = 0.35; this.music.connect(this.master);
      this.voice = this.ctx.createGain(); this.voice.gain.value = 1.0; this.voice.connect(this.master);
      const n = this.ctx.sampleRate * 2, b = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this.noise = b;
      this._wind();
    } catch (e) { this.ctx = null; }
  }
  setListener(p, yaw) { this.listener.x = p.x; this.listener.y = p.y; this.listener.z = p.z; this.listener.yaw = yaw; }
  _out(pos, vol = 1) {
    // cheap spatialisation: distance attenuation + stereo pan from listener yaw
    const g = this.ctx.createGain(); let v = vol;
    if (pos) {
      const dx = pos.x - this.listener.x, dz = pos.z - this.listener.z, d = Math.hypot(dx, dz, (pos.y || 0) - this.listener.y);
      v *= 1 / (1 + d * d * 0.004);
      const p = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      if (p) { const a = Math.atan2(dx, dz) - this.listener.yaw; p.pan.value = Math.max(-1, Math.min(1, -Math.sin(a) * Math.min(1, d / 6))); g.connect(p); p.connect(this.sfx); }
      else g.connect(this.sfx);
    } else g.connect(this.sfx);
    g.gain.value = v; return g;
  }
  _noise(dst, t0, dur, f0, f1, q = 1, type = 'bandpass') {
    const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t0); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    s.connect(f); f.connect(dst); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05); return f;
  }
  _env(g, t0, a, d, peak = 1) { g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + a); g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d); }
  play(name, pos = null, vol = 1) {
    if (!this.ctx || !this.enabled) return; const c = this.ctx, t = c.currentTime, out = this._out(pos, vol);
    const env = c.createGain(); env.connect(out);
    switch (name) {
      case 'gun': { this._env(env, t, 0.002, 0.35, 1.2); this._noise(env, t, 0.35, 3000, 200, 0.7, 'lowpass');
        const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15); this._env(g, t, 0.002, 0.18, 0.9); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.25); break; }
      case 'ricochet': { this._env(env, t, 0.005, 0.25, 0.25); const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(2400, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.25); o.connect(env); o.start(t); o.stop(t + 0.3); break; }
      case 'roar': case 'growl': { const big = name === 'roar', D = big ? 1.4 : 0.6; this._env(env, t, 0.08, D, big ? 1.1 : 0.6);
        const o = c.createOscillator(), f = c.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.setValueAtTime(big ? 70 : 110, t); o.frequency.linearRampToValueAtTime(big ? 95 : 140, t + D * 0.4); o.frequency.exponentialRampToValueAtTime(big ? 45 : 80, t + D);
        f.type = 'lowpass'; f.frequency.value = big ? 520 : 800; o.connect(f); f.connect(env); o.start(t); o.stop(t + D + 0.1); this._noise(env, t, D, big ? 700 : 1100, 160, 0.7, 'lowpass'); break; }
      case 'horn': { for (const fr of [392, 494]) { const o = c.createOscillator(), f = c.createBiquadFilter(); o.type = 'square'; o.frequency.value = fr; f.type = 'lowpass'; f.frequency.value = 1800; o.connect(f); f.connect(env); o.start(t); o.stop(t + 0.5); } this._env(env, t, 0.01, 0.45, 0.25); break; }
      case 'punch': { this._env(env, t, 0.003, 0.12, 0.9); this._noise(env, t, 0.12, 900, 120, 0.8, 'lowpass'); break; }
      case 'whoosh': { this._env(env, t, 0.05, 0.18, 0.25); this._noise(env, t, 0.22, 600, 2400, 1.5); break; }
      case 'coins': { for (let k = 0; k < 7; k++) { const tt = t + k * 0.045 + Math.random() * 0.02, o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 2200 + Math.random() * 1800; this._env(g, tt, 0.002, 0.09, 0.08); o.connect(g); g.connect(out); o.start(tt); o.stop(tt + 0.12); } break; }
      case 'door': { this._env(env, t, 0.08, 0.6, 0.3); const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(180, t); o.frequency.linearRampToValueAtTime(260, t + 0.3); o.frequency.linearRampToValueAtTime(150, t + 0.6);
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 4; o.connect(f); f.connect(env); o.start(t); o.stop(t + 0.7); break; }
      case 'chest': { this._env(env, t, 0.01, 0.3, 0.5); this._noise(env, t, 0.3, 400, 120, 1.2); break; }
      case 'step': { this._env(env, t, 0.002, 0.06, 0.12); this._noise(env, t, 0.06, 1400, 300, 0.9, 'lowpass'); break; }
      case 'splash': { this._env(env, t, 0.01, 0.5, 0.4); this._noise(env, t, 0.5, 1800, 300, 0.6, 'lowpass'); break; }
      case 'hurt': { this._env(env, t, 0.005, 0.2, 0.5); this._noise(env, t, 0.2, 500, 150, 0.8, 'lowpass'); break; }
      case 'alert': { for (const [k, fr] of [[0, 660], [1, 880]]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = fr; this._env(g, t + k * 0.12, 0.005, 0.1, 0.12); o.connect(g); g.connect(out); o.start(t + k * 0.12); o.stop(t + k * 0.12 + 0.14); } break; }
      case 'thunder': { // a crack, then a long rolling rumble
        this._env(env, t, 0.01, 4.5, 1.0);
        this._noise(env, t, 0.4, 2600, 300, 0.6, 'lowpass');
        const g2 = c.createGain(); g2.connect(out); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(1.3, t + 0.35);
        g2.gain.exponentialRampToValueAtTime(0.5, t + 1.6); g2.gain.exponentialRampToValueAtTime(0.0001, t + 5.5);
        this._noise(g2, t, 5.5, 220, 45, 0.8, 'lowpass'); this._noise(g2, t + 0.6, 4.5, 140, 40, 1.2, 'lowpass'); break; }
      default: break;
    }
  }
  _wind() {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; const g = c.createGain(); g.gain.value = 0.05;
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.08; lg.gain.value = 160; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
    s.connect(f); f.connect(g); g.connect(this.master); s.start(); this.windGain = g;
  }
  // rain bed: two filtered noise layers (hiss + low patter); storm adds wind
  setRain(level, storm = 0) {
    if (!this.ctx) return;
    if (!this.rainG) {
      const c = this.ctx, mk = (type, f, q) => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.7 + Math.random() * 0.2;
        const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; s.connect(fl); s.start(0, Math.random() * 1.5); return fl; };
      this.rainG = c.createGain(); this.rainG.gain.value = 0; this.rainG.connect(this.master);
      const hiss = mk('highpass', 2400, 0.5), patter = mk('bandpass', 900, 0.7), hg = c.createGain(), pg = c.createGain();
      hg.gain.value = 0.55; pg.gain.value = 0.8; hiss.connect(hg); patter.connect(pg); hg.connect(this.rainG); pg.connect(this.rainG);
    }
    const t = this.ctx.currentTime;
    this.rainG.gain.setTargetAtTime(Math.min(0.35, level * 0.32), t, 0.5);
    if (this.windGain) this.windGain.gain.setTargetAtTime(0.05 + storm * 0.12, t, 1.0);
  }
  // voice lines: voice/<id>.mp3 (or .wav). A missing file fails silently. Returns {duration, level()} or null.
  async line(id, onLevel) {
    if (!this.ctx) return null;
    try {
      // voice/index.json lists the recorded line ids; without it no requests are made at all
      this._index ||= fetch('voice/index.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
      const idx = await this._index, ext0 = idx[id]; if (!ext0) return null;
      let buf = this.voices.get(id);
      if (!buf) {
        for (const ext of [ext0]) { try { const r = await fetch(`voice/${id}.${ext}`); if (!r.ok) continue; buf = await this.ctx.decodeAudioData(await r.arrayBuffer()); break; } catch (e) { /* try next */ } }
        if (!buf) return null; this.voices.set(id, buf);
      }
      const s = this.ctx.createBufferSource(); s.buffer = buf;
      const an = this.ctx.createAnalyser(); an.fftSize = 512; s.connect(an); an.connect(this.voice); s.start();
      const data = new Uint8Array(an.frequencyBinCount);
      this._duck(buf.duration);
      return { duration: buf.duration, source: s, level() { an.getByteFrequencyData(data); let lo = 0, hi = 0; for (let i = 2; i < 24; i++) lo += data[i]; for (let i = 24; i < 90; i++) hi += data[i]; const l = (lo + hi) / (88 * 255); return { level: Math.min(1, l * 3.2), bright: hi / Math.max(1, lo + hi) * 1.6 }; } };
    } catch (e) { return null; }
  }
  _duck(d) { if (!this.music) return; const t = this.ctx.currentTime; this.music.gain.cancelScheduledValues(t); this.music.gain.setTargetAtTime(0.14, t, 0.15); this.music.gain.setTargetAtTime(0.35, t + d, 0.6); }
}
