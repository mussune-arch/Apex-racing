// ============================================================
//  APEX — menü müziği: bölümlü synthwave/electro parçalar (Web Audio)
//  Her parça: giriş → kıta → nakarat → ara → nakarat. Supersaw pad ve lead,
//  pluck arpej, yuvarlanan bas, sidechain pompası, stereo yankı ve reverb.
// ============================================================
import { audioCtx } from './audio.js';

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// --- parçalar -------------------------------------------------
// akor: üç ses (MIDI); bas: kök (MIDI); melodi: [adım, nota, uzunluk(16'lık)] — her ölçü 16 adım
const SONGS = [
  {
    name: 'NEON GECE', bpm: 118,
    verse: { chords: [[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]], bass: [45, 41, 48, 43] },
    chorus: { chords: [[57, 60, 65], [55, 59, 62], [55, 59, 64], [57, 60, 64]], bass: [41, 43, 40, 45] },
    bassPat: [0, null, 0, 12, 0, null, 0, 12, 0, null, 0, 12, 0, null, 7, 12],
    arpPat: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3],
    lead: [
      [[0, 72, 3], [3, 74, 3], [6, 76, 4], [10, 77, 2], [12, 76, 4]],
      [[0, 74, 3], [3, 71, 3], [6, 74, 6], [12, 79, 4]],
      [[0, 76, 3], [3, 74, 3], [6, 71, 4], [10, 67, 2], [12, 71, 4]],
      [[0, 72, 6], [6, 71, 2], [8, 69, 8]],
      [[0, 72, 3], [3, 74, 3], [6, 76, 4], [10, 77, 2], [12, 79, 4]],
      [[0, 81, 3], [3, 79, 3], [6, 74, 6], [12, 79, 4]],
      [[0, 76, 3], [3, 79, 3], [6, 83, 4], [10, 81, 2], [12, 79, 4]],
      [[0, 81, 8], [8, 76, 4], [12, 81, 4]],
    ],
    // kıtada arpej üstünde sade bir karşı melodi
    hook: [[[0, 69, 2], [4, 72, 2], [8, 76, 4]], [[0, 69, 2], [4, 72, 2], [8, 77, 4]], [[0, 67, 2], [4, 72, 2], [8, 76, 4]], [[0, 67, 2], [4, 71, 2], [8, 74, 2], [12, 71, 4]]],
  },
  {
    name: 'SON TUR', bpm: 128,
    verse: { chords: [[54, 57, 61], [54, 57, 62], [52, 57, 61], [52, 56, 59]], bass: [42, 38, 45, 40] },
    chorus: { chords: [[54, 57, 62], [52, 56, 59], [54, 57, 61], [52, 57, 61]], bass: [38, 40, 42, 45] },
    bassPat: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 12, 0, 12],
    arpPat: [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 4, 3, 2, 1],
    lead: [
      [[0, 69, 2], [2, 73, 2], [4, 74, 4], [8, 73, 2], [10, 71, 2], [12, 69, 4]],
      [[0, 68, 2], [2, 71, 2], [4, 76, 6], [10, 74, 2], [12, 73, 4]],
      [[0, 73, 4], [4, 76, 4], [8, 78, 6], [14, 76, 2]],
      [[0, 73, 8], [8, 69, 4], [12, 66, 4]],
      [[0, 69, 2], [2, 73, 2], [4, 74, 4], [8, 78, 2], [10, 76, 2], [12, 74, 4]],
      [[0, 76, 2], [2, 74, 2], [4, 76, 6], [10, 80, 2], [12, 78, 4]],
      [[0, 81, 4], [4, 78, 4], [8, 76, 4], [12, 73, 4]],
      [[0, 78, 10], [10, 76, 2], [12, 73, 4]],
    ],
    hook: [[[0, 66, 2], [3, 69, 2], [6, 73, 2], [10, 71, 2]], [[0, 66, 2], [3, 69, 2], [6, 74, 2], [10, 73, 2]], [[0, 64, 2], [3, 69, 2], [6, 73, 2], [10, 76, 2]], [[0, 64, 2], [3, 68, 2], [6, 71, 4], [12, 68, 2]]],
  },
  {
    name: 'GÜNEŞ BATARKEN', bpm: 104,
    verse: { chords: [[59, 62, 66], [55, 59, 62], [57, 62, 66], [57, 61, 64]], bass: [47, 43, 50, 45] },
    chorus: { chords: [[55, 59, 62], [57, 61, 64], [59, 62, 66], [54, 57, 61]], bass: [43, 45, 47, 42] },
    bassPat: [0, null, null, 0, null, null, 12, null, 0, null, null, 0, null, 7, null, 12],
    arpPat: [0, 1, 2, 1, 3, 1, 2, 1, 0, 1, 2, 1, 4, 2, 3, 1],
    lead: [
      [[0, 74, 4], [4, 71, 2], [6, 74, 2], [8, 79, 6], [14, 78, 2]],
      [[0, 76, 6], [6, 73, 2], [8, 76, 4], [12, 81, 4]],
      [[0, 78, 4], [4, 76, 2], [6, 74, 2], [8, 71, 8]],
      [[0, 73, 4], [4, 74, 4], [8, 76, 8]],
      [[0, 74, 4], [4, 71, 2], [6, 74, 2], [8, 79, 6], [14, 81, 2]],
      [[0, 83, 6], [6, 81, 2], [8, 79, 4], [12, 76, 4]],
      [[0, 78, 4], [4, 79, 2], [6, 81, 2], [8, 83, 8]],
      [[0, 78, 12], [12, 76, 4]],
    ],
    hook: [[[0, 71, 4], [8, 74, 4]], [[0, 71, 4], [8, 79, 4]], [[0, 74, 4], [8, 78, 4]], [[0, 73, 4], [8, 76, 4]]],
  },
];

// bölüm planı (ölçü sayısı): giriş, kıta, nakarat, ara, nakarat, çıkış
const PLAN = [['intro', 4], ['verse', 8], ['chorus', 8], ['break', 4], ['chorus', 8], ['outro', 4]];

function impulse(ctx, sec = 1.6) {
  const len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len, n = Math.random() * 2 - 1;
      lp += (n - lp) * (0.5 - t * 0.4); // zamanla kararan kuyruk
      d[i] = lp * Math.pow(1 - t, 2.4) * (i < 90 ? i / 90 : 1);
    }
  }
  return buf;
}

export class Music {
  constructor() {
    this.on = false; this.vol = 0.5; this.timer = null; this.songIdx = Math.floor(Math.random() * SONGS.length);
    // mobil/zayıf cihaz: daha az osilatörlü hafif sesler
    this.lite = typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform)));
  }
  get songName() { return SONGS[this.songIdx].name; }

  // ctxOverride: testte OfflineAudioContext ile çevrimdışı işlemek için
  ensure(ctxOverride) {
    const ctx = ctxOverride || audioCtx();
    if (!ctx) return false;
    if (this.ctx === ctx) return true;
    this.ctx = ctx;
    // ana çıkış: yüksek geçiren + kompresör + limiter
    this.out = ctx.createGain(); this.out.gain.value = ctxOverride ? 0.55 : 0;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 28;
    const glue = ctx.createDynamicsCompressor(); glue.threshold.value = -14; glue.knee.value = 8; glue.ratio.value = 2.5; glue.attack.value = 0.01; glue.release.value = 0.18;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.08;
    this.bus = ctx.createGain(); this.bus.gain.value = 1;
    const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 5000; shelf.gain.value = 4;
    const lowcut = ctx.createBiquadFilter(); lowcut.type = 'lowshelf'; lowcut.frequency.value = 120; lowcut.gain.value = -3;
    this.bus.connect(hp); hp.connect(lowcut); lowcut.connect(shelf); shelf.connect(glue); glue.connect(lim); lim.connect(this.out); this.out.connect(ctx.destination);
    // sidechain: davul hariç her şey bu kanaldan geçer, kick'te pompalanır
    this.duck = ctx.createGain(); this.duck.connect(this.bus);
    this.drums = ctx.createGain(); this.drums.gain.value = 0.9; this.drums.connect(this.bus);
    // reverb
    this.verb = ctx.createConvolver(); this.verb.buffer = impulse(ctx);
    this.verbIn = ctx.createGain(); this.verbIn.gain.value = 1;
    const vr = ctx.createGain(); vr.gain.value = 0.32;
    this.verbIn.connect(this.verb); this.verb.connect(vr); vr.connect(this.duck);
    // stereo ping-pong yankı
    this.dIn = ctx.createGain();
    this.dL = ctx.createDelay(2); this.dR = ctx.createDelay(2);
    const fbL = ctx.createGain(), fbR = ctx.createGain(); fbL.gain.value = 0.38; fbR.gain.value = 0.38;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3200;
    const pL = ctx.createStereoPanner(), pR = ctx.createStereoPanner(); pL.pan.value = -0.7; pR.pan.value = 0.7;
    const dOut = ctx.createGain(); dOut.gain.value = 0.42;
    this.dIn.connect(dlp); dlp.connect(this.dL); this.dL.connect(pL); this.dL.connect(fbL); fbL.connect(this.dR);
    this.dR.connect(pR); this.dR.connect(fbR); fbR.connect(this.dL);
    pL.connect(dOut); pR.connect(dOut); dOut.connect(this.duck);
    // pad kanalı: yavaş süpüren filtre
    this.padF = ctx.createBiquadFilter(); this.padF.type = 'lowpass'; this.padF.frequency.value = 1400; this.padF.Q.value = 0.7;
    this.padG = ctx.createGain(); this.padG.gain.value = 0.09;
    this.padF.connect(this.padG); this.padG.connect(this.duck); this.padG.connect(this.verbIn);
    // arpej kanalı (bölüme göre açılan filtre)
    this.arpF = ctx.createBiquadFilter(); this.arpF.type = 'lowpass'; this.arpF.frequency.value = 3000; this.arpF.Q.value = 1.2;
    this.arpG = ctx.createGain(); this.arpG.gain.value = 1;
    this.arpF.connect(this.arpG); this.arpG.connect(this.duck); this.arpG.connect(this.dIn);
    // paylaşılan stereo konumlar (her nota için ayrı panner yerine)
    const mkPan = (v, dest) => { const p = ctx.createStereoPanner(); p.pan.value = v; p.connect(dest); return p; };
    this.padL = mkPan(-0.6, this.padF); this.padC = mkPan(0, this.padF); this.padR = mkPan(0.6, this.padF);
    this.leadBus = ctx.createBiquadFilter(); this.leadBus.type = 'peaking'; this.leadBus.frequency.value = 3000; this.leadBus.gain.value = 3;
    this.leadL = mkPan(-0.35, this.leadBus); this.leadR = mkPan(0.35, this.leadBus);
    this.leadOut = ctx.createGain(); this.leadOut.gain.value = 1;
    this.leadBus.connect(this.leadOut); this.leadOut.connect(this.duck); this.leadOut.connect(this.dIn); this.leadOut.connect(this.verbIn);
    this.hatC = mkPan(-0.15, this.drums); this.hatO = mkPan(0.25, this.drums);
    // parlaklık: ana kanala yüksek raf
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return true;
  }

  setVolume(v) { this.vol = v; if (this.out && this.on) this.out.gain.setTargetAtTime(v * 0.6, this.ctx.currentTime, 0.3); }
  start() {
    if (!this.ensure() || this.on) return;
    this.on = true;
    this.bar = 0; this.step = 0;
    this.next = this.ctx.currentTime + 0.12;
    this.out.gain.cancelScheduledValues(this.ctx.currentTime);
    this.out.gain.setTargetAtTime(this.vol * 0.6, this.ctx.currentTime, 0.6);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.schedule(this.ctx.currentTime + 0.2), 40);
  }
  // sıradaki şarkıya geç
  skip() {
    this.songIdx = (this.songIdx + 1) % SONGS.length; this.bar = 0; this.step = 0;
    if (this.on && this.ctx) this.next = Math.max(this.next, this.ctx.currentTime + 0.05);
    this.onSong && this.onSong(this.songName);
  }
  stop() {
    if (!this.on) return;
    this.on = false;
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.35);
    const t = this.timer; setTimeout(() => { if (!this.on) clearInterval(t); }, 1600);
  }
  // until: bu zamana kadar olan notaları planla
  schedule(until) {
    while (this.next < until) {
      const song = SONGS[this.songIdx];
      this.play(song, this.bar, this.step, this.next);
      this.next += 60 / song.bpm / 4;
      if (++this.step >= 16) {
        this.step = 0; this.bar++;
        const total = PLAN.reduce((a, p) => a + p[1], 0);
        if (this.bar >= total) { this.bar = 0; this.songIdx = (this.songIdx + 1) % SONGS.length; this.onSong && this.onSong(this.songName); }
      }
    }
  }
  section(bar) {
    let b = bar;
    for (const [name, n] of PLAN) { if (b < n) return { name, i: b, n }; b -= n; }
    return { name: 'outro', i: 0, n: 4 };
  }

  play(song, bar, st, t) {
    const S = 60 / song.bpm / 4, sec = this.section(bar), sn = sec.name;
    const part = sn === 'chorus' ? song.chorus : song.verse;
    const ci = sec.i % 4, ch = part.chords[ci], root = part.bass[ci];
    const lastBar = sec.i === sec.n - 1;
    const drums = sn === 'verse' || sn === 'chorus';
    // bölüm başında filtre/seviye ayarları
    if (st === 0) {
      const f = sn === 'chorus' ? 6500 : sn === 'verse' ? 3200 : sn === 'intro' ? 900 + sec.i * 500 : sn === 'break' ? 1100 : 1800 - sec.i * 300;
      this.arpF.frequency.setTargetAtTime(f, t, 0.4);
      this.padF.frequency.setTargetAtTime(sn === 'chorus' ? 3200 : sn === 'break' ? 900 + sec.i * 700 : 1600, t, 0.8);
      if (sec.i === 0 && (sn === 'chorus' || sn === 'verse')) this.crash(t, sn === 'chorus' ? 0.22 : 0.14);
    }
    // ---- davul
    if (drums) {
      if (st % 4 === 0) this.kick(t, 1);
      if (st === 4 || st === 12) this.snare(t, sn === 'chorus' ? 1 : 0.8);
      if (sn === 'chorus' || st % 2 === 0) this.hat(t, (st % 4 === 2 ? 0.07 : 0.035) * (sn === 'chorus' ? 1.1 : 0.9), st % 4 === 2 && sn === 'chorus');
      // bölüm sonu dolgusu
      if (lastBar && st >= 8) this.snare(t, 0.35 + (st - 8) * 0.08, true);
    } else if (sn === 'intro' && sec.i >= 2) {
      if (st % 4 === 0) this.kick(t, 0.55);
    } else if (sn === 'outro') {
      if (st % 4 === 0 && sec.i < 2) this.kick(t, 0.6);
    }
    if (lastBar && st === 0 && (sn === 'intro' || sn === 'break')) this.riser(t, S * 16);
    // ---- bas
    if (sn !== 'intro' && sn !== 'break') {
      const off = song.bassPat[st];
      if (off !== null && off !== undefined) this.bassNote(root + off, t, S * (song.bassPat[(st + 1) % 16] === null ? 1.8 : 0.9), sn === 'chorus' ? 1 : 0.85);
    } else if (sn === 'break' && st === 0) this.sub(root, t, S * 15.5);
    // ---- pad (ölçü başında)
    if (st === 0) this.pad(ch, t, S * 16, sn === 'break' || sn === 'intro' ? 1.15 : 0.9);
    // ---- arpej
    const ap = song.arpPat[st], ext = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12];
    if (!(sn === 'outro' && sec.i >= 2)) this.pluck(ext[ap] + 12, t, S * 0.95, sn === 'chorus' ? 0.85 : 1);
    // ---- melodi
    if (sn === 'chorus') {
      const ph = song.lead[sec.i % 8];
      for (const [s0, n, len] of ph) if (s0 === st) this.lead(n, t, S * len);
    } else if (sn === 'verse' && sec.i >= 4) {
      const ph = song.hook[sec.i % 4];
      for (const [s0, n, len] of ph) if (s0 === st) this.bell(n + 12, t, S * len);
    }
  }

  // ---------- sesler
  env(g, t, a, peak, d, sus, rel, end) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setTargetAtTime(peak * sus, t + a, d);
    g.gain.setTargetAtTime(0.0001, end, rel);
  }
  kick(t, v) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.09); o.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.72 * v, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    const sh = c.createWaveShaper(); sh.curve = this.softClip || (this.softClip = (() => { const n = 1024, cv = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; cv[i] = Math.tanh(x * 1.6); } return cv; })());
    o.connect(sh); sh.connect(g); g.connect(this.drums); o.start(t); o.stop(t + 0.45);
    // tık
    const n = c.createBufferSource(); n.buffer = this.noise;
    const nf = c.createBiquadFilter(); nf.type = 'highpass'; nf.frequency.value = 3500;
    const ng = c.createGain(); ng.gain.setValueAtTime(0.26 * v, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
    n.connect(nf); nf.connect(ng); ng.connect(this.drums); n.start(t, Math.random()); n.stop(t + 0.02);
    // sidechain pompası
    const dg = this.duck.gain;
    dg.cancelScheduledValues(t); dg.setValueAtTime(1, t); dg.linearRampToValueAtTime(0.32, t + 0.008); dg.setTargetAtTime(1, t + 0.03, 0.075);
  }
  snare(t, v, roll = false) {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = roll ? 2600 : 1900; f.Q.value = 0.7;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.32 * v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + (roll ? 0.09 : 0.22));
    n.connect(f); f.connect(g); g.connect(this.drums); if (!roll) g.connect(this.verbIn);
    n.start(t, Math.random()); n.stop(t + 0.25);
    if (!roll) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(240, t); o.frequency.exponentialRampToValueAtTime(170, t + 0.08);
      const og = c.createGain(); og.gain.setValueAtTime(0.22 * v, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(og); og.connect(this.drums); o.start(t); o.stop(t + 0.14);
      // el çırpma katmanı
      for (let k = this.lite ? 2 : 0; k < 3; k++) {
        const tk = t + k * 0.011;
        const cn = c.createBufferSource(); cn.buffer = this.noise;
        const cf = c.createBiquadFilter(); cf.type = 'bandpass'; cf.frequency.value = 1200; cf.Q.value = 1.4;
        const cg = c.createGain(); cg.gain.setValueAtTime(0.0001, tk); cg.gain.linearRampToValueAtTime(0.16 * v, tk + 0.001); cg.gain.exponentialRampToValueAtTime(0.0001, tk + (k === 2 ? 0.14 : 0.02));
        cn.connect(cf); cf.connect(cg); cg.connect(this.drums); cg.connect(this.verbIn); cn.start(tk, Math.random()); cn.stop(tk + 0.16);
      }
    }
  }
  hat(t, v, open) {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = open ? 7000 : 8500;
    const g = c.createGain(); g.gain.setValueAtTime(v * 1.6 * (0.85 + Math.random() * 0.3), t); g.gain.exponentialRampToValueAtTime(0.0001, t + (open ? 0.2 : 0.045));
    n.connect(f); f.connect(g); g.connect(open ? this.hatO : this.hatC); n.start(t, Math.random()); n.stop(t + (open ? 0.22 : 0.06));
  }
  crash(t, v) {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 4500;
    const g = c.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
    n.connect(f); f.connect(g); g.connect(this.drums); g.connect(this.verbIn); n.start(t); n.stop(t + 2.3);
  }
  riser(t, dur) {
    const c = this.ctx;
    const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 3; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(7000, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + dur * 0.95); g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.02);
    n.connect(f); f.connect(g); g.connect(this.bus); g.connect(this.verbIn); n.start(t); n.stop(t + dur + 0.05);
  }
  bassNote(m, t, len, v) {
    const c = this.ctx, fr = mtof(m);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 5;
    f.frequency.setValueAtTime(260, t); f.frequency.linearRampToValueAtTime(1500 * v, t + 0.012); f.frequency.setTargetAtTime(300, t + 0.012, 0.07);
    const g = c.createGain(); this.env(g, t, 0.004, 0.24 * v, 0.12, 0.7, 0.03, t + len);
    for (const det of (this.lite ? [0] : [-9, 9])) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det; o.connect(f); o.start(t); o.stop(t + len + 0.15); }
    const sub = c.createOscillator(); sub.type = 'sine'; sub.frequency.value = fr / 2;
    const sg = c.createGain(); this.env(sg, t, 0.004, 0.12 * v, 0.2, 0.85, 0.03, t + len);
    sub.connect(sg); sg.connect(this.duck); sub.start(t); sub.stop(t + len + 0.2);
    f.connect(g); g.connect(this.duck);
  }
  sub(m, t, len) {
    const c = this.ctx, o = c.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(m) / 2;
    const g = c.createGain(); this.env(g, t, 0.4, 0.16, 1, 1, 0.3, t + len);
    o.connect(g); g.connect(this.duck); o.start(t); o.stop(t + len + 1.5);
  }
  // supersaw pad: her nota için 5 detune testere, stereoya yayılmış
  pad(chord, t, len, v) {
    const c = this.ctx, outs = [this.padL, this.padC, this.padR];
    for (const m of chord) {
      const fr = mtof(m);
      for (let k = 0; k < 3; k += this.lite ? 2 : 1) {
        const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = (k - 1) * 13 + (Math.random() - 0.5) * 3;
        const g = c.createGain(); this.env(g, t, 0.35, 0.15 * v, 1.2, 0.85, 0.3, t + len - 0.05);
        o.connect(g); g.connect(outs[k]); o.start(t); o.stop(t + len + 1.2);
      }
    }
  }
  pluck(m, t, len, v) {
    const c = this.ctx, fr = mtof(m);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(5200, t); f.frequency.setTargetAtTime(700, t, 0.06);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.075 * v, t + 0.003); g.gain.setTargetAtTime(0.0001, t + 0.01, len * 0.45);
    const o1 = c.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = fr; o1.detune.value = -6;
    o1.connect(f); f.connect(g); g.connect(this.arpF);
    o1.start(t); o1.stop(t + len * 2);
    if (!this.lite) {
      const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = fr; o2.detune.value = 6;
      const g2 = c.createGain(); g2.gain.value = 0.5;
      o2.connect(g2); g2.connect(f); o2.start(t); o2.stop(t + len * 2);
    }
  }
  // lead: parlak supersaw + vibrato, yankı ve reverb'e gönderilir
  lead(m, t, len) {
    const c = this.ctx, fr = mtof(m);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(1500, t); f.frequency.linearRampToValueAtTime(6500, t + 0.03); f.frequency.setTargetAtTime(3400, t + 0.03, 0.25);
    const lfo = c.createOscillator(); lfo.frequency.value = 5.2; const lg = c.createGain();
    lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(14, t + Math.min(0.5, len * 0.7));
    lfo.connect(lg);
    const gL = c.createGain(), gR = c.createGain();
    for (const g of [gL, gR]) this.env(g, t, 0.012, 0.075, 0.3, 0.8, 0.12, t + len * 0.95);
    for (let k = 0; k < 3; k++) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = (k - 1) * 9;
      lg.connect(o.detune); o.connect(f); o.start(t); o.stop(t + len + 0.7);
    }
    const sq = c.createOscillator(); sq.type = 'square'; sq.frequency.value = fr / 2; const sqg = c.createGain(); sqg.gain.value = 0.25;
    lg.connect(sq.detune); sq.connect(sqg); sqg.connect(f); sq.start(t); sq.stop(t + len + 0.7);
    lfo.start(t); lfo.stop(t + len + 0.7);
    // stereo genişlik: sağ kanal çok kısa gecikmeyle (Haas)
    const hd = c.createDelay(0.05); hd.delayTime.value = 0.012;
    f.connect(gL); f.connect(hd); hd.connect(gR); gL.connect(this.leadL); gR.connect(this.leadR);
  }
  // kıtadaki çan sesi (FM)
  bell(m, t, len) {
    const c = this.ctx, fr = mtof(m);
    const car = c.createOscillator(); car.type = 'sine'; car.frequency.value = fr;
    const mod = c.createOscillator(); mod.type = 'sine'; mod.frequency.value = fr * 3.5;
    const mg = c.createGain(); mg.gain.setValueAtTime(fr * 2.2, t); mg.gain.setTargetAtTime(fr * 0.2, t, 0.15);
    mod.connect(mg); mg.connect(car.frequency);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07, t + 0.004); g.gain.setTargetAtTime(0.0001, t + 0.01, Math.max(0.2, len * 0.6));
    car.connect(g); g.connect(this.duck); g.connect(this.dIn); g.connect(this.verbIn);
    car.start(t); mod.start(t); car.stop(t + len * 2 + 1); mod.stop(t + len * 2 + 1);
  }
}

export const MUSIC_SONGS = SONGS.map(s => s.name);
