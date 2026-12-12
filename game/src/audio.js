// Tiny synthesized soundscape: water lap, wooden hull knocks, a conch horn.
// No audio files, no network — everything is oscillators and filtered noise.
export class ArusAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.ctx || this.muted) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      this.startWater();
    } catch {
      this.ctx = null;
    }
  }

  startWater() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.025;
    lfo.connect(lfoGain).connect(gain.gain);
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    lfo.start();
  }

  tone(freq, dur = 0.16, type = "sine", vol = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  paddle() { this.tone(190 + Math.random() * 60, 0.09, "triangle", 0.05, 120); }
  bump() { this.tone(95, 0.12, "square", 0.06, 60); }
  pearl() { this.tone(1180, 0.14, "sine", 0.12); this.tone(1760, 0.2, "sine", 0.09, null, 0.06); }
  conch() {
    this.tone(392, 0.34, "sawtooth", 0.05, 523);
    this.tone(784, 0.3, "sine", 0.1, null, 0.05);
  }
  gate() { this.tone(140, 0.4, "triangle", 0.1, 80); this.tone(70, 0.45, "sine", 0.12, 55, 0.05); }
  crab() { this.tone(660, 0.12, "square", 0.07, 440); this.tone(440, 0.16, "square", 0.07, 300, 0.1); }
  fanfare() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.34, "triangle", 0.14, null, i * 0.13));
    this.tone(1319, 0.6, "sine", 0.1, null, 0.55);
  }
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
