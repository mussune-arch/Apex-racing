// ============================================================
//  APEX DRIFT — generatif synthwave menü müziği (Web Audio)
// ============================================================
import { audioCtx } from './audio.js';

const BPM = 98;
const STEP = 60 / BPM / 4; // 16'lık
// Am - F - C - G (her biri 1 ölçü)
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
const BASS = [45, 41, 36, 43];
const ARP = [0, 1, 2, 1, 2, 0, 1, 2, 0, 2, 1, 2, 0, 1, 2, 1];
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Music {
  constructor() { this.on = false; this.vol = 0.5; this.step = 0; this.timer = null; }
  ensure() {
    const ctx = audioCtx();
    if (!ctx || this.ctx) return !!this.ctx;
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
    this.out.connect(comp); comp.connect(ctx.destination);
    // yankı (delay)
    this.delay = ctx.createDelay(1); this.delay.delayTime.value = STEP * 3;
    const fb = ctx.createGain(); fb.gain.value = 0.32;
    const dl = ctx.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2200;
    this.delay.connect(dl); dl.connect(fb); fb.connect(this.delay); dl.connect(this.out);
    this.send = ctx.createGain(); this.send.gain.value = 0.35; this.send.connect(this.delay);
    // pad filtresi
    this.padF = ctx.createBiquadFilter(); this.padF.type = 'lowpass'; this.padF.frequency.value = 900; this.padF.Q.value = 2;
    this.padG = ctx.createGain(); this.padG.gain.value = 0.05;
    this.padF.connect(this.padG); this.padG.connect(this.out); this.padG.connect(this.send);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 600;
    lfo.connect(lg); lg.connect(this.padF.frequency); lfo.start();
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }
  setVolume(v) { this.vol = v; if (this.out && this.on) this.out.gain.setTargetAtTime(v * 0.55, this.ctx.currentTime, 0.3); }
  start() {
    if (!this.ensure() || this.on) return;
    this.on = true;
    this.next = this.ctx.currentTime + 0.1;
    this.out.gain.setTargetAtTime(this.vol * 0.55, this.ctx.currentTime, 0.8);
    this.timer = setInterval(() => this.schedule(), 30);
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
    const t = this.timer; setTimeout(() => clearInterval(t), 1500);
  }
  schedule() {
    const ctx = this.ctx;
    while (this.next < ctx.currentTime + 0.15) {
      this.play(this.step, this.next);
      this.next += STEP; this.step++;
    }
  }
  play(s, t) {
    const ctx = this.ctx;
    const bar = Math.floor(s / 16) % 4, st = s % 16;
    const ch = CHORDS[bar];
    // davul
    if (st % 4 === 0) this.kick(t);
    if (st === 4 || st === 12) this.snare(t);
    if (st % 2 === 1) this.hat(t, st % 4 === 3 ? 0.05 : 0.03);
    // bas (8'lik)
    if (st % 2 === 0) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(BASS[bar] + (st % 8 === 6 ? 12 : 0));
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(220, t + STEP * 1.8); f.Q.value = 6;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + STEP * 1.9);
      o.connect(f); f.connect(g); g.connect(this.out); o.start(t); o.stop(t + STEP * 2);
    }
    // arpej
    const n = ch[ARP[st]] + 12 + (bar === 3 && st > 11 ? 12 : 0);
    const a = ctx.createOscillator(); a.type = 'square'; a.frequency.value = mtof(n);
    const af = ctx.createBiquadFilter(); af.type = 'lowpass'; af.frequency.value = 1800;
    const ag = ctx.createGain(); ag.gain.setValueAtTime(0.0001, t); ag.gain.linearRampToValueAtTime(0.035, t + 0.004); ag.gain.exponentialRampToValueAtTime(0.0001, t + STEP * 0.9);
    a.connect(af); af.connect(ag); ag.connect(this.out); ag.connect(this.send); a.start(t); a.stop(t + STEP);
    // pad (ölçü başında)
    if (st === 0) {
      for (const m of ch) for (const det of [-7, 7]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = det;
        const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1, t + 0.4); g.gain.setValueAtTime(1, t + STEP * 14); g.gain.linearRampToValueAtTime(0.0001, t + STEP * 16.5);
        o.connect(g); g.connect(this.padF); o.start(t); o.stop(t + STEP * 17);
      }
    }
  }
  kick(t) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.32);
  }
  snare(t) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    n.connect(f); f.connect(g); g.connect(this.out); g.connect(this.send); n.start(t, Math.random() * 0.5); n.stop(t + 0.22);
  }
  hat(t, v) {
    const ctx = this.ctx;
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    n.connect(f); f.connect(g); g.connect(this.out); n.start(t, Math.random() * 0.5); n.stop(t + 0.06);
  }
}
