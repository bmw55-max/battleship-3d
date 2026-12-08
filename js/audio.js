// All music and sound effects are synthesized with the Web Audio API (no audio files needed).
const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

// D minor epic progression: Dm - Bb - Gm - A  (MIDI roots)
const PROGRESSION = [
  { root: 38, chord: [62, 65, 69] }, // Dm
  { root: 34, chord: [62, 65, 70] }, // Bb
  { root: 31, chord: [62, 67, 70] }, // Gm
  { root: 33, chord: [61, 64, 69] }, // A
];
// Heroic horn melody over 8 bars (beat offsets, midi, length in beats)
const MELODY = [
  [0, 74, 1.5], [1.5, 76, 0.5], [2, 77, 2],
  [4, 77, 1.5], [5.5, 76, 0.5], [6, 74, 2],
  [8, 74, 1], [9, 79, 1], [10, 77, 1], [11, 76, 1],
  [12, 73, 3], [15, 76, 1],
  [16, 74, 1.5], [17.5, 76, 0.5], [18, 77, 2],
  [20, 82, 1.5], [21.5, 81, 0.5], [22, 79, 2],
  [24, 77, 1], [25, 79, 1], [26, 76, 1], [27, 73, 1],
  [28, 74, 4],
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.intensity = 0; // 0 = menu, 1 = battle
    this.bpm = 96;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(3.2, 2.5);
    this.reverbGain = ctx.createGain(); this.reverbGain.gain.value = 0.45;
    this.reverb.connect(this.reverbGain).connect(this.master);

    this.music = ctx.createGain(); this.music.gain.value = 0.55;
    this.music.connect(this.master);
    this.music.connect(this.reverb);
    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    const sfxVerb = ctx.createGain(); sfxVerb.gain.value = 0.35;
    this.sfx.connect(sfxVerb).connect(this.reverb);

    // per-layer gains to fade with intensity
    this.layers = {};
    for (const name of ['pad', 'bass', 'drums', 'horn', 'perc']) {
      const g = ctx.createGain(); g.gain.value = 0; g.connect(this.music); this.layers[name] = g;
    }
    this.noiseBuf = this._noise(2);
    this.setIntensity(this.intensity, true);
    this._startScheduler();
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }
  _noise(seconds) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  setIntensity(level, instant = false) {
    this.intensity = level;
    if (!this.ctx) return;
    const t = this.ctx.currentTime, tc = instant ? 0.01 : 1.5;
    const L = this.layers;
    L.pad.gain.setTargetAtTime(0.5, t, tc);
    L.bass.gain.setTargetAtTime(level >= 1 ? 0.55 : 0.18, t, tc);
    L.drums.gain.setTargetAtTime(level >= 1 ? 0.9 : 0.35, t, tc);
    L.perc.gain.setTargetAtTime(level >= 1 ? 0.35 : 0, t, tc);
    L.horn.gain.setTargetAtTime(level >= 1 ? 0.32 : 0.14, t, tc);
  }

  // ---------- Music scheduler ----------
  _startScheduler() {
    this.beatDur = 60 / this.bpm;
    this.nextStep = this.ctx.currentTime + 0.1;
    this.step = 0; // 16th notes
    const tick = () => {
      if (!this.ctx) return;
      while (this.nextStep < this.ctx.currentTime + 0.25) {
        this._scheduleStep(this.step, this.nextStep);
        this.nextStep += this.beatDur / 4;
        this.step++;
      }
    };
    this._timer = setInterval(tick, 50);
  }

  _scheduleStep(step, t) {
    const stepsPerBar = 16;
    const bar = Math.floor(step / stepsPerBar);
    const s = step % stepsPerBar;
    const chord = PROGRESSION[bar % 4];
    const beat = this.beatDur;

    // Pad: sustained detuned strings every bar
    if (s === 0) for (const n of chord.chord) this._string(NOTE(n), t, beat * 4.05);
    if (s === 0) this._string(NOTE(chord.root + 12), t, beat * 4.05, 0.6);

    // Galloping bass ostinato: x-xx x-xx ...
    if ([0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15].includes(s)) {
      const accent = s % 4 === 0 ? 1 : 0.65;
      this._bass(NOTE(chord.root), t, beat * 0.22, accent);
    }

    // Drums: taiko on 1 and 3, roll at end of every 4 bars
    if (s === 0 || s === 8) this._taiko(t, s === 0 ? 1 : 0.75, 58);
    if (s === 6 || s === 14) this._taiko(t, 0.45, 72);
    if (bar % 4 === 3 && s >= 12) this._taiko(t, 0.5 + (s - 12) * 0.12, 64 + (s - 12) * 4);

    // Percussive snare-ish ticks in battle
    if (s === 4 || s === 12) this._snare(t);

    // Horn melody (8 bars loop)
    const beatPos = (bar % 8) * 4 + s / 4;
    for (const [b, n, len] of MELODY) if (Math.abs(b - beatPos) < 1e-6) this._horn(NOTE(n), t, len * beat);
  }

  _string(freq, t, dur, vol = 1) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400; f.Q.value = 0.5;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05 * vol, t + dur * 0.25);
    g.gain.setValueAtTime(0.05 * vol, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0, t + dur);
    f.connect(g).connect(this.layers.pad);
    for (const det of [-8, 0, 7]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
  }

  _bass(freq, t, dur, accent) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
    const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = freq / 2;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 4;
    f.frequency.setValueAtTime(900 * accent, t); f.frequency.exponentialRampToValueAtTime(140, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35 * accent, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); o2.connect(f); f.connect(g).connect(this.layers.bass);
    o.start(t); o2.start(t); o.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
  }

  _taiko(t, vol, pitch) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(pitch * 2.2, t); o.frequency.exponentialRampToValueAtTime(pitch, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    o.connect(g).connect(this.layers.drums); o.start(t); o.stop(t + 0.75);
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const nf = ctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 600;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(vol * 0.5, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    n.connect(nf).connect(ng).connect(this.layers.drums); n.start(t); n.stop(t + 0.2);
  }

  _snare(t) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(f).connect(g).connect(this.layers.perc); n.start(t, Math.random()); n.stop(t + 0.2);
  }

  _horn(freq, t, dur) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 1;
    f.frequency.setValueAtTime(400, t); f.frequency.linearRampToValueAtTime(1800, t + 0.12);
    f.frequency.linearRampToValueAtTime(1200, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.08);
    g.gain.setValueAtTime(0.16, t + Math.max(0.1, dur - 0.1)); g.gain.linearRampToValueAtTime(0, t + dur);
    f.connect(g).connect(this.layers.horn);
    const vib = ctx.createOscillator(); vib.frequency.value = 5; const vg = ctx.createGain(); vg.gain.value = 4;
    vib.connect(vg);
    for (const [type, mult, det] of [['sawtooth', 1, -5], ['sawtooth', 1, 5], ['square', 0.5, 0]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq * mult; o.detune.value = det;
      vg.connect(o.detune);
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
    vib.start(t); vib.stop(t + dur + 0.05);
  }

  // ---------- Sound effects ----------
  flyby(duration) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(62, t); o.frequency.linearRampToValueAtTime(92, t + duration * 0.35); o.frequency.linearRampToValueAtTime(50, t + duration);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 26;
    const depth = ctx.createGain(); depth.gain.value = 0.4;
    const am = ctx.createGain(); am.gain.value = 0.6;
    lfo.connect(depth).connect(am.gain);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + duration * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(f).connect(am).connect(g).connect(this.sfx);
    o.start(t); lfo.start(t); o.stop(t + duration + 0.05); lfo.stop(t + duration + 0.05);
  }

  whistle(duration) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(2200, t); o.frequency.exponentialRampToValueAtTime(380, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + duration * 0.3);
    g.gain.setValueAtTime(0.12, t + duration * 0.9); g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + duration + 0.05);
  }

  splash() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(5000, t); f.frequency.exponentialRampToValueAtTime(300, t + 1.4);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.8, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    n.connect(f).connect(g).connect(this.sfx); n.start(t); n.stop(t + 1.7);
    // low "ploomp"
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
    const og = ctx.createGain(); og.gain.setValueAtTime(0.7, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 0.45);
    // droplets
    for (let i = 0; i < 10; i++) {
      const dt = t + 0.3 + Math.random() * 1.0;
      const d = ctx.createOscillator(); d.type = 'sine';
      const fr = 800 + Math.random() * 1600;
      d.frequency.setValueAtTime(fr, dt); d.frequency.exponentialRampToValueAtTime(fr * 1.8, dt + 0.04);
      const dg = ctx.createGain(); dg.gain.setValueAtTime(0.05, dt); dg.gain.exponentialRampToValueAtTime(0.0001, dt + 0.06);
      d.connect(dg).connect(this.sfx); d.start(dt); d.stop(dt + 0.08);
    }
  }

  explosion(big = false) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, len = big ? 3 : 2;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(80, t + len);
    const g = ctx.createGain(); g.gain.setValueAtTime(1.2, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    n.connect(f).connect(g).connect(this.sfx); n.start(t); n.stop(t + len);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.8);
    const og = ctx.createGain(); og.gain.setValueAtTime(1.3, t); og.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 1.3);
  }

  nuke() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(5000, t); f.frequency.exponentialRampToValueAtTime(60, t + 7);
    const g = ctx.createGain(); g.gain.setValueAtTime(1.6, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 8);
    n.connect(f).connect(g).connect(this.sfx); n.start(t); n.stop(t + 8);
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(60, t); o.frequency.exponentialRampToValueAtTime(18, t + 5);
    const og = ctx.createGain(); og.gain.setValueAtTime(1.6, t); og.gain.exponentialRampToValueAtTime(0.001, t + 6);
    o.connect(og).connect(this.sfx); o.start(t); o.stop(t + 6);
  }

  thunder() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.3 + Math.random() * 0.8;
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
    n.connect(f).connect(g).connect(this.sfx); n.start(t); n.stop(t + 3.6);
  }

  // Dramatic brass stab chord (sunk ship / victory / defeat)
  stinger(kind) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.05;
    const chords = {
      sunk: [[50, 57, 62, 65], 1.6],
      victory: [[50, 57, 62, 66, 69], 3.5],
      defeat: [[45, 52, 57, 60, 63], 3.5],
    };
    const [notes, dur] = chords[kind];
    for (const n of notes) this._horn(NOTE(n), t, dur);
    this._taiko(t, 1, 50);
    if (kind === 'victory') { for (const n of [62, 66, 69, 74]) this._horn(NOTE(n), t + 0.4, dur - 0.4); }
  }

  click() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(600, t); o.frequency.exponentialRampToValueAtTime(300, t + 0.08);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.12);
  }

  sonar() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 1150;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 1.25);
  }
}
