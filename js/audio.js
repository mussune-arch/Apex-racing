// ============================================================
//  APEX DRIFT — ses motoru
//  Motor: AudioWorklet ile ateşleme darbesi sentezi (silindir
//  sayısı, çapraz düzlem V8 ateşleme düzeni, egzoz rezonansı,
//  susturucu, emme gürültüsü, gaz kesmede patlamalar, kesici).
// ============================================================
let ctx = null;
let master, sfxBus, engBus, ambBus, gameGate, tyreGate;
let noiseBuf;
let workletReady = false;
let workletFailed = false;
let reverb = null, reverbSend = null;

const ENGINE_WORKLET = `
class EngineSynth extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 900, minValue: 0, maxValue: 14000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'gain', defaultValue: 1, minValue: 0, maxValue: 4, automationRate: 'k-rate' },
      { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'redline', defaultValue: 7500, minValue: 1000, maxValue: 14000, automationRate: 'k-rate' },
    ];
  }
  constructor(opts) {
    super();
    const o = (opts && opts.processorOptions) || {};
    this.cyl = o.cyl || 6; this.tone = o.tone || 0;
    this.seed = (o.seed || 1) >>> 0;
    const banks8 = [0, 1, 0, 0, 1, 0, 1, 1];
    this.fire = [];
    for (let k = 0; k < this.cyl; k++) {
      const bank = this.cyl === 8 ? banks8[k] : (this.cyl >= 6 ? k % 2 : 0);
      this.fire.push({ a: k / this.cyl, bank, amp: 0.9 + this.rand() * 0.2 });
    }
    this.phase = 0; this.next = 0;
    this.env = [0, 0]; this.nenv = [0, 0]; this.pop = 0;
    const sr = sampleRate;
    this.bankDelay = new Float32Array(256); this.bdi = 0; this.bdLen = Math.max(2, Math.round(sr * (this.cyl === 8 ? 0.0011 : 0.0006)));
    const L = (s) => new Float32Array(Math.max(4, Math.round(sr * s)) + 2);
    const big = this.cyl === 8 ? 1.25 : this.cyl >= 10 ? 0.75 : this.cyl === 4 ? 0.9 : 1.0;
    this.c1 = L(0.0042 * big); this.c1i = 0;
    this.c2 = L(0.0071 * big); this.c2i = 0;
    this.c3 = L(0.0023 * big); this.c3i = 0;
    this.lp1 = 0; this.lp2 = 0; this.lp3 = 0;
    this.bl = 0; this.bb = 0; // gövde rezonansı (SVF)
    this.il = 0; this.ib = 0; // emme
    this.dcx = 0; this.dcy = 0;
    this.gSmooth = 0;
  }
  rand() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296; }
  reset() {
    this.c1.fill(0); this.c2.fill(0); this.c3.fill(0); this.bankDelay.fill(0);
    this.env[0] = this.env[1] = this.nenv[0] = this.nenv[1] = this.pop = 0;
    this.lp1 = this.lp2 = this.lp3 = this.bl = this.bb = this.il = this.ib = this.dcx = this.dcy = 0;
  }
  process(inputs, outputs, params) {
    const out = outputs[0][0];
    if (!out) return true;
    const sr = sampleRate;
    const rpm = Math.max(300, params.rpm[0]);
    const thr = params.throttle[0];
    const gain = params.gain[0];
    const lim = params.limiter[0] > 0.5;
    const red = params.redline[0];
    const rn = Math.min(1.2, rpm / red);
    const tone = this.tone;
    const cycInc = rpm / 120 / sr; // 720° çevrim / örnek
    const overrun = thr < 0.08 && rpm > 2600;
    const tau = (0.0016 - 0.0009 * Math.min(1, rn)) * (this.cyl === 8 ? 1.25 : 1);
    const dec = Math.exp(-1 / (tau * sr));
    const ndec = Math.exp(-1 / (0.0006 * sr));
    const pdec = Math.exp(-1 / (0.012 * sr));
    const A = overrun ? 0.32 : 0.45 + 0.55 * thr;
    const An = (overrun ? 0.05 : 0.08 + 0.3 * thr) * (1 + tone * 0.35);
    const fc = 420 + tone * 260 + thr * (720 + tone * 360) + rn * 650;
    const a1 = 1 - Math.exp(-2 * Math.PI * fc / sr);
    const a2 = 1 - Math.exp(-2 * Math.PI * (fc * 1.6) / sr);
    const fb1 = 0.52, fb2 = 0.36, fb3 = 0.25 + tone * 0.05;
    const bf = 2 * Math.sin(Math.PI * Math.min(0.2, (this.cyl === 8 ? 95 : this.cyl === 4 ? 160 : 125) / sr));
    const ifr = 2 * Math.sin(Math.PI * Math.min(0.2, (1400 + rn * 1800) / sr));
    const idle = rn < 0.18;
    const c1 = this.c1, c2 = this.c2, c3 = this.c3, bd = this.bankDelay;
    const drive = 1.4 + tone * 0.45 + thr * 0.4;
    for (let n = 0; n < out.length; n++) {
      this.phase += cycInc;
      if (this.phase >= 1) { this.phase -= 1; this.next = 0; }
      while (this.next < this.fire.length && this.phase >= this.fire[this.next].a) {
        const f = this.fire[this.next];
        this.next++;
        if (lim && this.rand() < 0.6) continue;
        const jit = 1 + (this.rand() - 0.5) * (idle ? 0.35 : 0.14);
        this.env[f.bank] = Math.min(6, this.env[f.bank] + A * f.amp * jit);
        this.nenv[f.bank] = Math.min(3, this.nenv[f.bank] + An * (0.6 + this.rand() * 0.8));
        if (overrun && tone >= 1 && this.rand() < 0.0032 * tone * (rn > 0.5 ? 1.5 : 0.6)) this.pop = Math.min(3, this.pop + 0.8 + this.rand());
      }
      // uyarım: iki egzoz bankası
      const nz0 = this.rand() * 2 - 1, nz1 = this.rand() * 2 - 1;
      const e0 = this.env[0] + this.nenv[0] * nz0;
      const e1 = this.env[1] + this.nenv[1] * nz1;
      this.env[0] *= dec; this.env[1] *= dec; this.nenv[0] *= ndec; this.nenv[1] *= ndec;
      // banka 1 farklı boru uzunluğu: gecikme
      bd[this.bdi] = e1;
      const di = (this.bdi - this.bdLen + 256) & 255;
      this.bdi = (this.bdi + 1) & 255;
      let x = e0 + bd[di];
      // patlama (backfire)
      if (this.pop > 0.001) { x += this.pop * (this.rand() * 2 - 1) * 1.6; this.pop *= pdec; }
      // egzoz borusu rezonatörleri (comb)
      const y1 = x + fb1 * c1[this.c1i]; c1[this.c1i] = y1; this.c1i = (this.c1i + 1) % (c1.length - 2);
      const y2 = x + fb2 * c2[this.c2i]; c2[this.c2i] = y2; this.c2i = (this.c2i + 1) % (c2.length - 2);
      const y3 = x + fb3 * c3[this.c3i]; c3[this.c3i] = y3; this.c3i = (this.c3i + 1) % (c3.length - 2);
      let y = y1 * 0.45 + y2 * 0.35 + y3 * 0.2;
      // susturucu: iki kademeli alçak geçiren
      this.lp1 += (y - this.lp1) * a1;
      this.lp2 += (this.lp1 - this.lp2) * a1;
      this.lp3 += (y - this.lp3) * a2;
      y = this.lp2 * 0.8 + (this.lp3 - this.lp2) * (0.12 + tone * 0.06);
      // gövde / şasi rezonansı
      const hi = y - this.bl - 0.6 * this.bb;
      this.bb += bf * hi; this.bl += bf * this.bb;
      y += this.bb * 0.35;
      // emme hırıltısı
      const ih = nz0 - this.il - 0.35 * this.ib;
      this.ib += ifr * ih; this.il += ifr * this.ib;
      y += this.ib * thr * rn * 0.06 * (0.6 + 0.4 * Math.sin(this.phase * 6.2832 * this.cyl));
      // DC kesici
      let dcy = y - this.dcx + 0.995 * this.dcy; this.dcx = y; this.dcy = dcy;
      if (!(dcy > -1e4 && dcy < 1e4)) { this.reset(); dcy = 0; }
      this.gSmooth += (gain - this.gSmooth) * 0.002;
      const v = dcy * drive;
      out[n] = (v / (1 + Math.abs(v))) * 0.55 * this.gSmooth;
    }
    return true;
  }
}
registerProcessor('engine-synth', EngineSynth);
`;

export function audioReady() { return !!ctx; }
let revOn = false, revOffT = 0;
export function setReverb(v) {
  if (!reverbSend) return;
  if (v > 0 && !revOn) { clearTimeout(revOffT); try { reverbSend.connect(reverb); } catch (e) { /* */ } revOn = true; }
  reverbSend.gain.setTargetAtTime(v, ctx.currentTime, 0.15);
  if (v <= 0 && revOn) { clearTimeout(revOffT); revOffT = setTimeout(() => { try { reverbSend.disconnect(reverb); } catch (e) { /* */ } revOn = false; }, 2500); }
}
export function audioCtx() { return ctx; }

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  // 'balanced': biraz daha büyük ses tamponu → ana iş parçacığı takıldığında cızırtı/kopma olmaz
  try { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'balanced' }); } catch (e) { ctx = null; return; }
  master = ctx.createGain(); master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.2;
  // son kademe: sert limiter + yumuşak kırpıcı (çarpışma/patlama tepeleri hoparlörü bozmasın)
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.06;
  const clip = ctx.createWaveShaper();
  const cv = new Float32Array(2048); for (let i = 0; i < cv.length; i++) { const x = (i / (cv.length - 1)) * 2 - 1; cv[i] = Math.tanh(x * 1.15) / Math.tanh(1.15); }
  clip.curve = cv; clip.oversample = 'none';
  master.connect(comp); comp.connect(lim); lim.connect(clip); clip.connect(ctx.destination);
  // sekme arka plandayken sesi durdur (geri gelince kopuk kopuk çalmasın)
  document.addEventListener('visibilitychange', () => { if (!ctx) return; if (document.hidden) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {}); });
  sfxBus = ctx.createGain(); sfxBus.connect(master);
  // oyun içi sürekli sesler (motor, lastik, ortam, yankı) bu kapılardan geçer: duraklatınca susturulur,
  // menü düğmelerinin sesleri (sfxBus) çalmaya devam eder
  gameGate = ctx.createGain(); gameGate.connect(master);
  tyreGate = ctx.createGain(); tyreGate.connect(sfxBus);
  engBus = ctx.createGain(); engBus.connect(gameGate);
  // tünel yankısı (sentetik impuls)
  const len = Math.floor(ctx.sampleRate * 1.1), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < 200 ? i / 200 : 1); }
  reverb = ctx.createConvolver(); reverb.buffer = ir;
  reverbSend = ctx.createGain(); reverbSend.gain.value = 0;
  // konvolüsyon pahalı: yalnızca tünelde bağlanır (setReverb)
  engBus.connect(reverbSend); reverb.connect(gameGate);
  ambBus = ctx.createGain(); ambBus.gain.value = 0.6; ambBus.connect(gameGate);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  if (ctx.audioWorklet) {
    try {
      const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
      ctx.audioWorklet.addModule(url).then(() => { workletReady = true; }).catch(() => { workletFailed = true; });
    } catch (e) { workletFailed = true; }
  } else workletFailed = true;
}

// duraklatma: oyun seslerini hızla kıs / geri aç
export function setGamePaused(on) {
  if (!ctx || !gameGate) return;
  const t = ctx.currentTime;
  for (const g of [gameGate, tyreGate]) { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.setTargetAtTime(on ? 0 : 1, t, on ? 0.03 : 0.12); }
}

export function setVolumes(s) {
  if (!ctx) return;
  master.gain.value = s.master;
  engBus.gain.value = s.engineVol;
  sfxBus.gain.value = s.sfxVol;
  ambBus.gain.value = 0.6 * s.sfxVol;
}

function noise(loop = true) { const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = loop; n.loopStart = Math.random(); return n; }

// ------------------------------------------------------------
//  Motor sesi (worklet; yoksa osilatör yedeği)
// ------------------------------------------------------------
class EngineVoice {
  constructor(spec, dest) {
    this.spec = spec;
    this.out = ctx.createGain(); this.out.gain.value = 1;
    this.out.connect(dest || engBus);
    this.worklet = false;
    if (spec.ev) { this.buildEV(); this.ev = true; }
    else if (workletReady) {
      try {
        this.node = new AudioWorkletNode(ctx, 'engine-synth', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { cyl: spec.cyl || 6, tone: spec.exhaustTone || 0, seed: Math.floor(Math.random() * 1e9) } });
        // egzoz tonuna göre EQ
        this.eq = ctx.createBiquadFilter(); this.eq.type = 'lowshelf'; this.eq.frequency.value = 160; this.eq.gain.value = 4 + (spec.cyl >= 8 ? 3 : 0);
        this.node.connect(this.eq); this.eq.connect(this.out);
        this.p = (k) => this.node.parameters.get(k);
        this.p('redline').value = spec.redline;
        this.worklet = true;
      } catch (e) { this.worklet = false; }
    }
    if (!this.worklet && !this.ev) this.buildFallback();
    // turbo ıslığı ve dolum
    if (spec.boost > 0) {
      this.t = ctx.createOscillator(); this.t.type = 'sine';
      this.tg = ctx.createGain(); this.tg.gain.value = 0;
      this.t.connect(this.tg); this.tg.connect(this.out);
      this.tn = noise(); this.tnf = ctx.createBiquadFilter(); this.tnf.type = 'bandpass'; this.tnf.Q.value = 2;
      this.tng = ctx.createGain(); this.tng.gain.value = 0;
      this.tn.connect(this.tnf); this.tnf.connect(this.tng); this.tng.connect(this.out);
      this.t.start(); this.tn.start();
    }
    this.limT = 0;
  }
  buildEV() {
    this.e1 = ctx.createOscillator(); this.e1.type = 'sine';
    this.e2 = ctx.createOscillator(); this.e2.type = 'triangle';
    this.e3 = ctx.createOscillator(); this.e3.type = 'sawtooth';
    this.eg1 = ctx.createGain(); this.eg2 = ctx.createGain(); this.eg3 = ctx.createGain();
    this.eg1.gain.value = 0; this.eg2.gain.value = 0; this.eg3.gain.value = 0;
    const f3 = ctx.createBiquadFilter(); f3.type = 'lowpass'; f3.frequency.value = 240;
    this.e1.connect(this.eg1); this.e2.connect(this.eg2); this.e3.connect(f3); f3.connect(this.eg3);
    for (const g of [this.eg1, this.eg2, this.eg3]) g.connect(this.out);
    for (const o of [this.e1, this.e2, this.e3]) o.start();
  }
  buildFallback() {
    const s = this.spec;
    this.o1 = ctx.createOscillator(); this.o1.type = 'sawtooth';
    this.o2 = ctx.createOscillator(); this.o2.type = 'square';
    const g1 = ctx.createGain(); g1.gain.value = 0.5; const g2 = ctx.createGain(); g2.gain.value = 0.3;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 3;
    this.o1.connect(g1); this.o2.connect(g2); g1.connect(this.lp); g2.connect(this.lp);
    this.fg = ctx.createGain(); this.fg.gain.value = 0.2; this.lp.connect(this.fg); this.fg.connect(this.out);
    this.o1.start(); this.o2.start();
  }
  update(rpm, throttle, boost, limiter, vol = 1, pitch = 1) {
    const s = this.spec, t = ctx.currentTime;
    if (this.ev) {
      const rn = rpm / s.redline;
      this.e1.frequency.setTargetAtTime(80 + rpm * pitch / 60 * 6, t, 0.02);
      this.e2.frequency.setTargetAtTime(160 + rpm * pitch / 60 * 13.2, t, 0.02);
      this.e3.frequency.setTargetAtTime(40 + rpm * pitch / 60 * 0.8, t, 0.02);
      this.eg1.gain.setTargetAtTime((0.03 + throttle * 0.07) * vol * Math.min(1, rn * 6), t, 0.05);
      this.eg2.gain.setTargetAtTime((0.004 + throttle * 0.02) * vol * Math.min(1, rn * 4), t, 0.05);
      this.eg3.gain.setTargetAtTime((0.05 + throttle * 0.1) * vol, t, 0.05);
    } else if (this.worklet) {
      this.p('rpm').setTargetAtTime(rpm * pitch, t, 0.012);
      this.p('throttle').setTargetAtTime(throttle, t, 0.03);
      this.p('limiter').value = limiter ? 1 : 0;
      this.p('gain').setTargetAtTime(vol * (0.75 + throttle * 0.35), t, 0.04);
    } else {
      const f = rpm * pitch / 60 * (s.cyl || 6) / 2;
      this.o1.frequency.setTargetAtTime(f, t, 0.02); this.o2.frequency.setTargetAtTime(f / 2, t, 0.02);
      this.lp.frequency.setTargetAtTime(400 + throttle * 2400 + rpm / s.redline * 900, t, 0.04);
      this.fg.gain.setTargetAtTime((0.1 + throttle * 0.15) * vol, t, 0.04);
    }
    if (this.t) {
      const tb = boost / Math.max(0.01, s.boost);
      this.t.frequency.setTargetAtTime(2600 + tb * 4200 * pitch, t, 0.08);
      this.tg.gain.setTargetAtTime(tb * tb * 0.018 * vol, t, 0.08);
      this.tnf.frequency.setTargetAtTime(1200 + tb * 2800, t, 0.08);
      this.tng.gain.setTargetAtTime(tb * throttle * 0.05 * vol, t, 0.08);
    }
  }
  stop() {
    const t = ctx.currentTime;
    this.out.gain.setTargetAtTime(0, t, 0.05);
    setTimeout(() => {
      try { if (this.node) { this.node.disconnect(); } } catch (e) { /* */ }
      for (const o of [this.o1, this.o2, this.t, this.tn, this.e1, this.e2, this.e3]) if (o) try { o.stop(); } catch (e) { /* */ }
      try { this.out.disconnect(); } catch (e) { /* */ }
    }, 300);
  }
}

// ------------------------------------------------------------
//  Oyuncu aracı: motor + lastik + rüzgar + zemin + nitro
// ------------------------------------------------------------
export class CarAudio {
  constructor(spec) {
    if (!ctx) return;
    this.ok = true;
    this.spec = spec;
    this.engine = null;
    this.mix = ctx.createGain(); this.mix.connect(tyreGate);
    // lastik çığlığı: dar bant gürültü + tonal bileşen
    this.sq = noise();
    this.sqf = ctx.createBiquadFilter(); this.sqf.type = 'bandpass'; this.sqf.frequency.value = 1500; this.sqf.Q.value = 5;
    this.sqg = ctx.createGain(); this.sqg.gain.value = 0;
    this.sq.connect(this.sqf); this.sqf.connect(this.sqg); this.sqg.connect(this.mix);
    this.so1 = ctx.createOscillator(); this.so1.type = 'triangle'; this.so1.frequency.value = 780;
    this.so2 = ctx.createOscillator(); this.so2.type = 'triangle'; this.so2.frequency.value = 1170;
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 9; const lfoG = ctx.createGain(); lfoG.gain.value = 35;
    this.lfo.connect(lfoG); lfoG.connect(this.so1.frequency); lfoG.connect(this.so2.frequency);
    this.sog = ctx.createGain(); this.sog.gain.value = 0;
    const sof = ctx.createBiquadFilter(); sof.type = 'bandpass'; sof.frequency.value = 1000; sof.Q.value = 1;
    this.so1.connect(sof); this.so2.connect(sof); sof.connect(this.sog); this.sog.connect(this.mix);
    // rüzgar
    this.w = noise(); this.wf = ctx.createBiquadFilter(); this.wf.type = 'bandpass'; this.wf.Q.value = 0.5;
    this.wg = ctx.createGain(); this.wg.gain.value = 0;
    this.w.connect(this.wf); this.wf.connect(this.wg); this.wg.connect(this.mix);
    // yol gürültüsü (lastik yuvarlanma)
    this.r = noise(); this.rf = ctx.createBiquadFilter(); this.rf.type = 'lowpass'; this.rf.frequency.value = 260;
    this.rg = ctx.createGain(); this.rg.gain.value = 0;
    this.r.connect(this.rf); this.rf.connect(this.rg); this.rg.connect(this.mix);
    // çakıl / çim
    this.gv = noise(); this.gvf = ctx.createBiquadFilter(); this.gvf.type = 'bandpass'; this.gvf.frequency.value = 520; this.gvf.Q.value = 0.8;
    this.gvg = ctx.createGain(); this.gvg.gain.value = 0;
    this.gv.connect(this.gvf); this.gvf.connect(this.gvg); this.gvg.connect(this.mix);
    // nitro
    this.ni = noise(); this.nif = ctx.createBiquadFilter(); this.nif.type = 'bandpass'; this.nif.frequency.value = 900; this.nif.Q.value = 0.6;
    this.nig = ctx.createGain(); this.nig.gain.value = 0;
    this.ni.connect(this.nif); this.nif.connect(this.nig); this.nig.connect(this.mix);
    // bordür tıkırtısı: şerit frekansında darbe (kare LFO ile genlik)
    this.cb = noise(); this.cbf = ctx.createBiquadFilter(); this.cbf.type = 'lowpass'; this.cbf.frequency.value = 180; this.cbf.Q.value = 4;
    this.cbo = ctx.createOscillator(); this.cbo.type = 'sine'; this.cbo.frequency.value = 52;
    this.cbg = ctx.createGain(); this.cbg.gain.value = 0;
    this.cbAm = ctx.createGain(); this.cbAm.gain.value = 0.5;
    this.cbLfo = ctx.createOscillator(); this.cbLfo.type = 'square'; this.cbLfo.frequency.value = 10;
    const cbLg = ctx.createGain(); cbLg.gain.value = 0.5; this.cbLfo.connect(cbLg); cbLg.connect(this.cbAm.gain);
    this.cb.connect(this.cbf); this.cbf.connect(this.cbAm); this.cbo.connect(this.cbAm); this.cbAm.connect(this.cbg); this.cbg.connect(this.mix);
    // şanzıman uğultusu (düz dişli)
    this.gw = ctx.createOscillator(); this.gw.type = 'triangle'; this.gw.frequency.value = 200;
    this.gw2 = ctx.createOscillator(); this.gw2.type = 'sine'; this.gw2.frequency.value = 400;
    this.gwf = ctx.createBiquadFilter(); this.gwf.type = 'bandpass'; this.gwf.frequency.value = 900; this.gwf.Q.value = 0.8;
    this.gwg = ctx.createGain(); this.gwg.gain.value = 0;
    this.gw.connect(this.gwf); this.gw2.connect(this.gwf); this.gwf.connect(this.gwg); this.gwg.connect(this.mix);
    // ıslak yol: lastik su hışırtısı
    this.wt = noise(); this.wtf = ctx.createBiquadFilter(); this.wtf.type = 'highpass'; this.wtf.frequency.value = 1800;
    this.wtf2 = ctx.createBiquadFilter(); this.wtf2.type = 'lowpass'; this.wtf2.frequency.value = 7000;
    this.wtg = ctx.createGain(); this.wtg.gain.value = 0;
    this.wt.connect(this.wtf); this.wtf.connect(this.wtf2); this.wtf2.connect(this.wtg); this.wtg.connect(this.mix);
    // nitro: alçak gürleme
    this.nr = ctx.createOscillator(); this.nr.type = 'sawtooth'; this.nr.frequency.value = 38;
    this.nrf = ctx.createBiquadFilter(); this.nrf.type = 'lowpass'; this.nrf.frequency.value = 160;
    this.nrg = ctx.createGain(); this.nrg.gain.value = 0;
    this.nr.connect(this.nrf); this.nrf.connect(this.nrg); this.nrg.connect(this.mix);
    // rüzgar türbülansı (yavaş LFO)
    this.wl = ctx.createOscillator(); this.wl.frequency.value = 0.7; this.wlg = ctx.createGain(); this.wlg.gain.value = 0;
    this.wl.connect(this.wlg); this.wlg.connect(this.wg.gain);
    for (const o of [this.sq, this.so1, this.so2, this.lfo, this.w, this.r, this.gv, this.ni, this.cb, this.cbo, this.cbLfo, this.gw, this.gw2, this.wt, this.nr, this.wl]) o.start();
    this.t = 0;
    this.ign = 1; this.flare = 0; this.prevLen = [0, 0, 0, 0]; this.thudT = 0;
  }
  // marş: motor sessiz başlar, marş sesinden sonra devir sıçramasıyla çalışır
  crank() {
    if (!this.ok || this.spec.ev) return;
    this.ign = 0;
    sfx('starter', this.spec.cyl || 6);
    setTimeout(() => { this.ign = 1; this.flare = 1; sfx('catch'); }, 820);
  }
  update(veh, dt, camMode = 0) {
    if (!this.ok) return;
    if (!this.engine && (workletReady || workletFailed)) this.engine = new EngineVoice(this.spec);
    const t = ctx.currentTime;
    this.t += dt;
    this.flare = Math.max(0, this.flare - dt * 1.3);
    const rpmOut = veh.rpm + this.flare * this.flare * (this.spec.redline * 0.42);
    if (this.engine) this.engine.update(rpmOut, Math.max(veh.throttleEff || 0, this.flare * 0.8), veh.turbo, veh.revLimiter, (camMode >= 2 ? 1.15 : 1) * this.ign);
    let slip = 0, rough = 0, roll = 0;
    for (const w of veh.wheels) {
      if (!w.contact) continue;
      if (w.surface === 'asphalt' || w.surface === 'curb' || w.surface === 'concrete') slip = Math.max(slip, w.slipVel);
      else rough = Math.max(rough, Math.min(1, veh.speed / 20));
      if (w.surface === 'curb') rough = Math.max(rough, 0.35 * Math.min(1, veh.speed / 15));
      roll += w.Fz;
    }
    const sp = Math.min(1, veh.speed / 75);
    const sq = Math.min(1, Math.max(0, (slip - 2.5) / 9));
    const sqv = sq * sq * (0.6 + 0.4 * Math.min(1, veh.speed / 15));
    this.sqg.gain.setTargetAtTime(sqv * 0.14, t, 0.04);
    this.sog.gain.setTargetAtTime(sqv * 0.05, t, 0.04);
    this.sqf.frequency.setTargetAtTime(1150 + sq * 700 + Math.sin(this.t * 17) * 80, t, 0.05);
    this.so1.frequency.setTargetAtTime(700 + sq * 220, t, 0.06);
    this.so2.frequency.setTargetAtTime(1080 + sq * 300, t, 0.06);
    this.wg.gain.setTargetAtTime(sp * sp * 0.22, t, 0.1);
    this.wf.frequency.setTargetAtTime(250 + sp * 900, t, 0.1);
    this.rg.gain.setTargetAtTime(Math.min(1, veh.speed / 30) * 0.18 * (roll > 0 ? 1 : 0), t, 0.08);
    this.gvg.gain.setTargetAtTime(rough * 0.32 * (0.7 + Math.random() * 0.6), t, 0.03);
    this.nig.gain.setTargetAtTime(veh.nitroActive ? 0.2 : 0, t, 0.06);
    this.nrg.gain.setTargetAtTime(veh.nitroActive ? 0.16 : 0, t, 0.08);
    this.nr.frequency.setTargetAtTime(34 + veh.rpm / 400, t, 0.1);
    // bordür
    let curb = 0;
    for (const w of veh.wheels) if (w.contact && w.surface === 'curb') curb++;
    const cbv = curb ? Math.min(1, veh.speed / 12) * (0.5 + curb * 0.18) : 0;
    this.cbg.gain.setTargetAtTime(cbv * 0.5, t, 0.03);
    this.cbLfo.frequency.setTargetAtTime(Math.max(2, veh.speed / 1.0), t, 0.05);
    // şanzıman
    const ws = Math.abs(veh.speedLong || veh.speed);
    const gf = 1 + Math.max(0, (veh.gear || 1)) * 0.0;
    this.gw.frequency.setTargetAtTime(60 + veh.rpm / 60 * 3.1 * gf, t, 0.03);
    this.gw2.frequency.setTargetAtTime(90 + ws * 22, t, 0.03);
    const whine = (this.spec.ev ? 0.05 : 0.018) * Math.min(1, ws / 25) * (0.4 + (veh.throttleEff || 0) * 0.6);
    this.gwg.gain.setTargetAtTime(whine, t, 0.06);
    // ıslak
    this.wtg.gain.setTargetAtTime(veh.wet ? Math.min(1, veh.speed / 30) * 0.12 : 0, t, 0.1);
    this.wlg.gain.setTargetAtTime(sp * sp * 0.08, t, 0.2);
    // süspansiyon darbesi
    this.thudT -= dt;
    for (let i = 0; i < 4; i++) {
      const w = veh.wheels[i], v = (this.prevLen[i] - w.len) / Math.max(0.001, dt);
      this.prevLen[i] = w.len;
      if (v > 1.8 && this.thudT <= 0 && w.contact) { sfx('thud', Math.min(1, (v - 1.8) / 4)); this.thudT = 0.12; }
    }
  }
  stop() {
    if (!this.ok) return;
    if (this.engine) this.engine.stop();
    this.mix.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    setTimeout(() => {
      for (const o of [this.sq, this.so1, this.so2, this.lfo, this.w, this.r, this.gv, this.ni, this.cb, this.cbo, this.cbLfo, this.gw, this.gw2, this.wt, this.nr, this.wl]) try { o.stop(); } catch (e) { /* */ }
      try { this.mix.disconnect(); } catch (e) { /* */ }
    }, 300);
    this.ok = false;
  }
}

// ------------------------------------------------------------
//  Rakip araçlar: 3D konumsal motor + Doppler
// ------------------------------------------------------------
export class SpatialEngine {
  constructor(spec) {
    if (!ctx || !(workletReady || workletFailed)) { this.ok = false; return; }
    this.ok = true;
    this.pan = ctx.createPanner();
    this.pan.panningModel = 'equalpower'; this.pan.distanceModel = 'inverse';
    this.pan.refDistance = 7; this.pan.rolloffFactor = 1.3; this.pan.maxDistance = 600;
    this.pan.connect(engBus);
    this.engine = new EngineVoice(spec, this.pan);
    this.engine.out.gain.setValueAtTime(0, ctx.currentTime);
    this.engine.out.gain.setTargetAtTime(0.7, ctx.currentTime, 0.12);
  }
  update(veh, lisPos, lisVel) {
    if (!this.ok) return;
    const p = veh.pos, t = ctx.currentTime;
    const dx = lisPos.x - p.x, dy = lisPos.y - p.y, dz = lisPos.z - p.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const vr = ((veh.vel.x - lisVel.x) * dx + (veh.vel.y - lisVel.y) * dy + (veh.vel.z - lisVel.z) * dz) / d;
    const pitch = Math.max(0.8, Math.min(1.25, 343 / (343 - vr)));
    this.pan.positionX.setTargetAtTime(p.x, t, 0.03); this.pan.positionY.setTargetAtTime(p.y, t, 0.03); this.pan.positionZ.setTargetAtTime(p.z, t, 0.03);
    this.engine.update(veh.rpm, veh.throttleEff || 0.3, veh.turbo || 0, veh.revLimiter, d > 300 ? 0 : 1, pitch);
  }
  stop() { if (this.ok) { this.engine.stop(); setTimeout(() => { try { this.pan.disconnect(); } catch (e) { /* */ } }, 350); this.ok = false; } }
}

export function setListener(cam) {
  if (!ctx) return;
  const L = ctx.listener, t = ctx.currentTime;
  const p = cam.position;
  const f = { x: 0, y: 0, z: -1 }, u = { x: 0, y: 1, z: 0 };
  const e = cam.matrixWorld.elements;
  f.x = -e[8]; f.y = -e[9]; f.z = -e[10]; u.x = e[4]; u.y = e[5]; u.z = e[6];
  if (L.positionX) {
    L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02);
    L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02);
    L.upX.setTargetAtTime(u.x, t, 0.02); L.upY.setTargetAtTime(u.y, t, 0.02); L.upZ.setTargetAtTime(u.z, t, 0.02);
  } else if (L.setPosition) { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
}

// ------------------------------------------------------------
//  Seyirci / ortam ambiyansı
// ------------------------------------------------------------
export class Ambience {
  constructor(kind) {
    if (!ctx) { this.ok = false; return; }
    this.ok = true;
    this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(ambBus);
    this.n = noise(); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.7;
    const f2 = ctx.createBiquadFilter(); f2.type = 'peaking'; f2.frequency.value = 2200; f2.gain.value = 5;
    this.n.connect(f); f.connect(f2); f2.connect(this.out);
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.23; const lg = ctx.createGain(); lg.gain.value = 0.25;
    this.lfo.connect(lg); lg.connect(this.out.gain);
    this.n.start(); this.lfo.start();
    this.kind = kind;
  }
  update(level) { if (this.ok) this.out.gain.setTargetAtTime(Math.max(0, level) * 0.35, ctx.currentTime, 0.4); }
  cheer() {
    if (!this.ok) return;
    const t = ctx.currentTime;
    // ıslıklar + alkış
    for (let k = 0; k < 5; k++) {
      const o = ctx.createOscillator(); o.type = 'sine'; const at = t + Math.random() * 1.2, f0 = 1800 + Math.random() * 900;
      o.frequency.setValueAtTime(f0, at); o.frequency.linearRampToValueAtTime(f0 * 1.35, at + 0.18); o.frequency.linearRampToValueAtTime(f0 * 1.1, at + 0.45);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.012, at + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
      o.connect(g); g.connect(this.out); o.start(at); o.stop(at + 0.55);
    }
    for (let k = 0; k < 40; k++) {
      const n = noise(false); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500 + Math.random() * 1500; f.Q.value = 1.2;
      const at = t + Math.random() * 2.2, g = ctx.createGain(); g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.05, at + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
      n.connect(f); f.connect(g); g.connect(this.out); n.start(at, Math.random()); n.stop(at + 0.05);
    }
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0.9, t, 0.15);
    this.out.gain.setTargetAtTime(0.2, t + 1.5, 0.8);
  }
  stop() { if (this.ok) { this.out.gain.setTargetAtTime(0, ctx.currentTime, 0.1); setTimeout(() => { try { this.n.stop(); this.lfo.stop(); this.out.disconnect(); } catch (e) { /* */ } }, 400); this.ok = false; } }
}

// ------------------------------------------------------------
//  Pist ortam sesleri: dalga + martı, kuş + yaprak, şehir uğultusu,
//  rüzgâr, yağmur + gök gürültüsü
// ------------------------------------------------------------
export class EnvAmbience {
  constructor(theme, tod, weather) {
    if (!ctx) { this.ok = false; return; }
    this.ok = true; this.theme = theme; this.night = tod === 'night'; this.rain = weather === 'rain';
    this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(ambBus);
    this.nodes = [];
    const t = ctx.currentTime;
    const loop = (type, freq, q, gain, lfoF, lfoA) => {
      const n = noise(); const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = gain;
      n.connect(f); f.connect(g); g.connect(this.out); n.start();
      this.nodes.push(n);
      if (lfoF) { const l = ctx.createOscillator(); l.frequency.value = lfoF; const lg = ctx.createGain(); lg.gain.value = lfoA; l.connect(lg); lg.connect(g.gain); l.start(); this.nodes.push(l); }
      return { f, g };
    };
    if (theme === 'monaco') { loop('lowpass', 520, 0.7, 0.16, 0.09, 0.1); loop('bandpass', 1800, 0.5, 0.025, 0.13, 0.02); }
    else if (theme === 'forest') { loop('bandpass', 700, 0.4, 0.07, 0.11, 0.05); loop('highpass', 4200, 0.3, 0.012, 0.21, 0.01); }
    else if (theme === 'city' || theme === 'tokyo') { loop('lowpass', 240, 0.7, 0.12, 0.05, 0.03); loop('bandpass', 1100, 0.6, 0.018, 0.08, 0.01); }
    else if (theme === 'industrial') {
      loop('lowpass', 200, 0.7, 0.09, 0.04, 0.03);
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 50; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 140; const g = ctx.createGain(); g.gain.value = 0.025; o.connect(f); f.connect(g); g.connect(this.out); o.start(); this.nodes.push(o);
    } else if (theme === 'snow' || theme === 'desert') { const w = loop('bandpass', 420, 3, 0.07, 0.07, 0.05); const l = ctx.createOscillator(); l.frequency.value = 0.05; const lg = ctx.createGain(); lg.gain.value = 260; l.connect(lg); lg.connect(w.f.frequency); l.start(); this.nodes.push(l); }
    if (this.rain) { loop('highpass', 2400, 0.4, 0.09, 0.3, 0.015); loop('lowpass', 900, 0.5, 0.06, 0, 0); }
    this.out.gain.setTargetAtTime(1, t, 1.5);
    this.nextEv = 2 + Math.random() * 3;
    this.time = 0;
  }
  update(dt, speed) {
    if (!this.ok) return;
    this.time += dt;
    // hız arttıkça ortam sesleri maskelenir
    this.out.gain.setTargetAtTime(Math.max(0.25, 1 - speed / 70), ctx.currentTime, 0.5);
    this.nextEv -= dt;
    if (this.nextEv > 0) return;
    const th = this.theme;
    if (th === 'monaco') { sfx('gull'); this.nextEv = 4 + Math.random() * 7; }
    else if (th === 'forest') { if (!this.night && !this.rain) sfx('bird'); else if (this.night) sfx('owl'); this.nextEv = 1.5 + Math.random() * 4; }
    else if (th === 'city' || th === 'tokyo') { sfx('horn'); this.nextEv = 8 + Math.random() * 12; }
    else if (th === 'industrial') { sfx('clank'); this.nextEv = 5 + Math.random() * 8; }
    else this.nextEv = 10;
    if (this.rain && Math.random() < 0.25) { sfx('thunder'); this.onThunder && this.onThunder(); }
  }
  stop() { if (!this.ok) return; this.out.gain.setTargetAtTime(0, ctx.currentTime, 0.2); const ns = this.nodes; setTimeout(() => { for (const n of ns) try { n.stop(); } catch (e) { /* */ } try { this.out.disconnect(); } catch (e) { /* */ } }, 600); this.ok = false; }
}

// ------------------------------------------------------------
//  Tek seferlik sesler
// ------------------------------------------------------------
// aynı ses çok sık tetiklenirse (duvar sürtünmesi, arka arkaya çarpışma) ses iş parçacığı boğulup cızırdıyordu
const SFX_GAP = { passby: 0.22, scrape: 0.11, impact: 0.08, thud: 0.12, carhit: 0.12, crunch: 0.12, glass: 0.3, blowoff: 0.25, backfire: 0.06, crackle: 0.08, shift: 0.07, position: 0.35, hover: 0.05, tick: 0.035, boom: 0.12, beep: 0.05 };
const IMPORTANT = new Set(['go', 'beep', 'finish', 'lap', 'best', 'finalLap', 'click', 'back', 'buy', 'levelup', 'error', 'starter', 'catch', 'swoosh', 'toggle']);
const lastSfx = new Map(); const recentSfx = [];
export function sfx(name, amount = 1) {
  if (!ctx || ctx.state === 'closed' || document.hidden) return;
  const t = ctx.currentTime;
  const gap = SFX_GAP[name] != null ? SFX_GAP[name] : 0.03;
  const last = lastSfx.get(name);
  if (last != null && t - last < gap) return;
  while (recentSfx.length && t - recentSfx[0] > 0.3) recentSfx.shift();
  if (recentSfx.length >= 12 && !IMPORTANT.has(name)) return;
  lastSfx.set(name, t); recentSfx.push(t);
  const env = (node, a, d, peak, bus = sfxBus) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); node.connect(g); g.connect(bus); return g; };
  const nz = (dur) => { const n = noise(false); n.start(t, Math.random()); n.stop(t + dur); return n; };
  const tone = (type, f0, f1, at, a, d, peak, bus = sfxBus) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t + at); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + at + a + d);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + at); g.gain.linearRampToValueAtTime(peak, t + at + a); g.gain.exponentialRampToValueAtTime(0.0001, t + at + a + d);
    o.connect(g); g.connect(bus); o.start(t + at); o.stop(t + at + a + d + 0.05); return o;
  };
  const burst = (at, dur, type, f, q, peak, bus = sfxBus) => {
    const n = noise(false); const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + at); g.gain.linearRampToValueAtTime(peak, t + at + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
    n.connect(fl); fl.connect(g); g.connect(bus); n.start(t + at, Math.random()); n.stop(t + at + dur + 0.02);
  };
  if (name === 'starter') {
    // marş motoru: hızlı mekanik vuruntu + elektrik motoru vızıltısı
    const dur = 0.8;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(140, t); o.frequency.linearRampToValueAtTime(210, t + dur);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 2;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.05); g.gain.setValueAtTime(0.05, t + dur - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); f.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + dur + 0.05);
    const cyl = amount || 6, rate = 4.5 * cyl / 2;
    for (let k = 0; k * (1 / rate) < dur; k++) burst(k / rate, 0.05, 'lowpass', 260, 2, 0.22 + (k % 2) * 0.08);
  } else if (name === 'catch') {
    burst(0, 0.18, 'lowpass', 500, 1, 0.5); tone('sine', 70, 40, 0, 0.005, 0.25, 0.35);
  } else if (name === 'thud') {
    tone('sine', 85, 38, 0, 0.003, 0.14, 0.18 + amount * 0.4); burst(0, 0.08, 'lowpass', 300, 1, 0.08 + amount * 0.2);
  } else if (name === 'glass') {
    for (let k = 0; k < 9; k++) { const at = Math.random() * 0.35; tone('sine', 2500 + Math.random() * 4000, 2400 + Math.random() * 3000, at, 0.001, 0.08 + Math.random() * 0.2, 0.03 * amount); }
    burst(0, 0.2, 'highpass', 4000, 1, 0.12 * amount);
  } else if (name === 'crunch') {
    // plastik/karbon çatırtısı
    for (let k = 0; k < 6; k++) burst(Math.random() * 0.18, 0.03 + Math.random() * 0.04, 'bandpass', 900 + Math.random() * 1800, 3, 0.1 + amount * 0.15);
  } else if (name === 'carhit') {
    const a = Math.min(1, amount / 12);
    tone('sine', 70, 34, 0, 0.003, 0.3, 0.5 + a * 0.4); burst(0, 0.35, 'lowpass', 500 + a * 600, 1, 0.3 + a * 0.5);
    for (const fr of [310, 760, 1480]) tone('sine', fr * (0.9 + Math.random() * 0.2), fr * 0.97, 0, 0.001, 0.2 + Math.random() * 0.25, 0.025 + a * 0.05);
    if (a > 0.5) sfx('crunch', a);
  } else if (name === 'crackle') {
    // egzoz patlama serisi
    const n = 3 + Math.floor(Math.random() * 6 * (amount || 1));
    let at = 0;
    for (let k = 0; k < n; k++) { at += 0.025 + Math.random() * 0.09; burst(at, 0.05 + Math.random() * 0.04, 'lowpass', 700 + Math.random() * 900, 1, 0.25 + Math.random() * 0.35); if (Math.random() < 0.4) tone('sine', 120, 50, at, 0.001, 0.06, 0.2); }
  } else if (name === 'lap') {
    tone('triangle', 880, 880, 0, 0.005, 0.18, 0.1); tone('triangle', 1318, 1318, 0.09, 0.005, 0.3, 0.1);
  } else if (name === 'best') {
    [784, 988, 1175, 1568].forEach((f, i) => tone('triangle', f, f, i * 0.07, 0.005, 0.35, 0.1));
    tone('sine', 1568, 1568, 0.28, 0.01, 0.6, 0.05);
  } else if (name === 'finalLap') {
    for (let k = 0; k < 3; k++) { tone('square', 660, 660, k * 0.16, 0.005, 0.1, 0.05); tone('square', 990, 990, k * 0.16 + 0.07, 0.005, 0.08, 0.04); }
  } else if (name === 'finish') {
    // zafer fanfarı
    const win = amount >= 1;
    const notes = win ? [523, 659, 784, 1046, 784, 1046] : [523, 622, 784, 932];
    notes.forEach((f, i) => { tone('sawtooth', f, f, i * 0.12, 0.01, i === notes.length - 1 ? 1.2 : 0.22, 0.045); tone('triangle', f * 2, f * 2, i * 0.12, 0.01, 0.2, 0.03); });
    if (win) [523, 659, 784].forEach(f => tone('sine', f, f, notes.length * 0.12, 0.05, 1.6, 0.05));
  } else if (name === 'passby') {
    // yakın geçiş: Doppler'li rüzgâr + motor tonu, geçen tarafa doğru kayan stereo
    const side = Math.sign(amount) || 1, k = Math.min(1, Math.abs(amount));
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const out = pan || sfxBus;
    if (pan) { pan.pan.setValueAtTime(side * 0.25, t); pan.pan.linearRampToValueAtTime(side * 0.9, t + 0.55); pan.connect(sfxBus); }
    const n = nz(0.75); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
    f.frequency.setValueAtTime(2200, t); f.frequency.exponentialRampToValueAtTime(420, t + 0.6);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2 * k, t + 0.16); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    n.connect(f); f.connect(g); g.connect(out);
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(240 + 80 * k, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.55);
    const lf = ctx.createBiquadFilter(); lf.type = 'lowpass'; lf.frequency.value = 800;
    const og = ctx.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.06 * k, t + 0.14); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(lf); lf.connect(og); og.connect(out); o.start(t); o.stop(t + 0.65);
  } else if (name === 'swoosh') {
    const n = nz(0.4); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.22);
    n.connect(f); env(f, 0.06, 0.22, 0.06);
  } else if (name === 'back') {
    tone('triangle', 700, 420, 0, 0.002, 0.08, 0.09);
  } else if (name === 'tick') {
    tone('square', 2200, 2200, 0, 0.001, 0.02, 0.025);
  } else if (name === 'toggle') {
    tone('triangle', amount ? 1200 : 800, amount ? 1600 : 600, 0, 0.002, 0.06, 0.08);
  } else if (name === 'error') {
    tone('square', 220, 180, 0, 0.005, 0.15, 0.06); tone('square', 180, 150, 0.12, 0.005, 0.2, 0.06);
  } else if (name === 'levelup') {
    [523, 659, 784, 1046, 1318].forEach((f, i) => tone('triangle', f, f, i * 0.06, 0.005, 0.4, 0.08));
    burst(0.3, 0.6, 'highpass', 6000, 0.5, 0.03);
  } else if (name === 'gull') {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 3;
    const g = ctx.createGain(); g.gain.value = 0;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) { const at = t + k * 0.22; o.frequency.setValueAtTime(1500, at); o.frequency.linearRampToValueAtTime(2300, at + 0.06); o.frequency.linearRampToValueAtTime(1300, at + 0.18); g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(0.03, at + 0.03); g.gain.linearRampToValueAtTime(0.0001, at + 0.19); }
    const pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    o.connect(f); f.connect(g); if (pn) { pn.pan.value = Math.random() * 2 - 1; g.connect(pn); pn.connect(ambBus); } else g.connect(ambBus);
    o.start(t); o.stop(t + n * 0.22 + 0.1);
  } else if (name === 'bird') {
    const n = 3 + Math.floor(Math.random() * 6), base = 2600 + Math.random() * 2000;
    for (let k = 0; k < n; k++) tone('sine', base * (0.9 + Math.random() * 0.3), base * (1.1 + Math.random() * 0.4), k * (0.07 + Math.random() * 0.05), 0.005, 0.05, 0.012, ambBus);
  } else if (name === 'owl') {
    tone('sine', 420, 380, 0, 0.05, 0.35, 0.02, ambBus); tone('sine', 400, 360, 0.6, 0.05, 0.5, 0.02, ambBus);
  } else if (name === 'horn') {
    const f0 = 330 + Math.random() * 120;
    for (const m of [1, 1.26]) { const o = tone('sawtooth', f0 * m, f0 * m, 0, 0.02, 0.3 + Math.random() * 0.4, 0.006, ambBus); }
  } else if (name === 'clank') {
    for (const fr of [180, 470, 1210]) tone('sine', fr, fr * 0.98, 0, 0.001, 0.6, 0.012, ambBus);
    burst(0, 0.1, 'bandpass', 800, 2, 0.03, ambBus);
  } else if (name === 'boom') {
    // havai fişek: patlama + dağılan çıtırtı
    burst(0, 0.5, 'lowpass', 400, 1, 0.4, ambBus); tone('sine', 60, 30, 0, 0.003, 0.5, 0.3, ambBus);
    for (let k = 0; k < 16; k++) burst(0.25 + Math.random() * 0.9, 0.02, 'highpass', 2500 + Math.random() * 3000, 1, 0.03 + Math.random() * 0.04, ambBus);
  } else if (name === 'thunder') {
    const n = nz(3.5); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(90, t + 3);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.15, t + 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    n.connect(f); f.connect(g); g.connect(ambBus);
  } else if (name === 'blowoff') {
    if (Math.random() < 0.45) {
      // türbo çırpınması (sututu)
      const n = nz(0.6); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.5; f.frequency.value = 1400;
      const g = ctx.createGain(); g.gain.value = 0;
      const rate = 22 + Math.random() * 8; let at = 0, k = 0;
      while (at < 0.45) { const pk = 0.22 * Math.min(1, amount) * Math.pow(1 - at / 0.5, 1.5); g.gain.setValueAtTime(0.0001, t + at); g.gain.linearRampToValueAtTime(pk, t + at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.9 / rate); at += 1 / rate; k++; }
      n.connect(f); f.connect(g); g.connect(sfxBus);
      return;
    }
    const n = nz(0.7); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(3800, t); f.frequency.exponentialRampToValueAtTime(700, t + 0.5);
    n.connect(f); env(f, 0.008, 0.5, 0.3 * Math.min(1, amount));
    const n2 = nz(0.3); const f2 = ctx.createBiquadFilter(); f2.type = 'highpass'; f2.frequency.value = 5000; n2.connect(f2); env(f2, 0.003, 0.2, 0.08);
  } else if (name === 'backfire') {
    const n = nz(0.25); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1100;
    n.connect(f); env(f, 0.001, 0.09, 0.8);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    env(o, 0.001, 0.12, 0.5); o.start(t); o.stop(t + 0.2);
  } else if (name === 'impact') {
    const a = Math.min(1, amount / 12);
    const n = nz(0.6); const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220 + a * 500;
    n.connect(f); env(f, 0.002, 0.25 + a * 0.3, 0.25 + a * 0.75);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    env(o, 0.002, 0.25, 0.4 + a * 0.5); o.start(t); o.stop(t + 0.35);
    // metal çınlaması
    for (const fr of [420, 1130, 2310]) { const m = ctx.createOscillator(); m.type = 'sine'; m.frequency.value = fr * (0.9 + Math.random() * 0.2); env(m, 0.001, 0.25 + Math.random() * 0.3, 0.03 + a * 0.06); m.start(t); m.stop(t + 0.7); }
    const n2 = nz(0.3); const f2 = ctx.createBiquadFilter(); f2.type = 'highpass'; f2.frequency.value = 2500;
    n2.connect(f2); env(f2, 0.001, 0.12, 0.05 + a * 0.2);
    if (a > 0.45) sfx('crunch', a);
    if (a > 0.75 && Math.random() < 0.6) sfx('glass', a);
  } else if (name === 'scrape') {
    const n = nz(0.25); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2200 + Math.random() * 1200; f.Q.value = 3;
    n.connect(f); env(f, 0.01, 0.14, Math.min(0.18, amount * 0.015));
  } else if (name === 'shift') {
    const n = nz(0.1); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 3;
    n.connect(f); env(f, 0.001, 0.035, 0.09);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(70, t);
    env(o, 0.001, 0.07, 0.18); o.start(t); o.stop(t + 0.1);
    // mekanik vites kilitlenme "tık"ı
    burst(0.012, 0.025, 'highpass', 3000, 1, 0.05); tone('square', 320, 260, 0.01, 0.001, 0.03, 0.03);
  } else if (name === 'beep' || name === 'go') {
    const go = name === 'go';
    for (const [ty, m, pk] of [['square', 1, 0.11], ['sine', 2, 0.06], ['sine', 1, 0.12]]) {
      const o = ctx.createOscillator(); o.type = ty; o.frequency.value = (go ? 1046 : 523) * m;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600; o.connect(f);
      env(f, 0.003, go ? 0.9 : 0.3, pk); o.start(t); o.stop(t + 1.0);
    }
    if (go) { tone('sawtooth', 523, 523, 0, 0.01, 0.8, 0.03); tone('sawtooth', 784, 784, 0, 0.01, 0.8, 0.025); }
  } else if (name === 'click' || name === 'hover') {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(name === 'click' ? 900 : 1500, t);
    o.frequency.exponentialRampToValueAtTime(name === 'click' ? 500 : 1300, t + 0.06);
    env(o, 0.002, 0.06, name === 'click' ? 0.12 : 0.03); o.start(t); o.stop(t + 0.1);
  } else if (name === 'buy') {
    [660, 880, 1320].forEach((fr, i) => {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = fr;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + i * 0.07); g.gain.linearRampToValueAtTime(0.13, t + i * 0.07 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + 0.25);
      o.connect(g); g.connect(sfxBus); o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.3);
    });
  } else if (name === 'combo') {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(440, t); o.frequency.exponentialRampToValueAtTime(880 + amount * 120, t + 0.15);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400; o.connect(f);
    env(f, 0.005, 0.2, 0.07); o.start(t); o.stop(t + 0.3);
  } else if (name === 'nitroStart') {
    const n = nz(0.6); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.35);
    n.connect(f); env(f, 0.02, 0.45, 0.22);
  } else if (name === 'whoosh') {
    const n = nz(0.7); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(1600, t + 0.2); f.frequency.exponentialRampToValueAtTime(300, t + 0.6);
    n.connect(f); env(f, 0.12, 0.45, Math.min(0.25, 0.08 * amount));
  } else if (name === 'position') {
    [880, 1320].forEach((fr, i) => { const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = amount > 0 ? fr : fr * 0.75; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + i * 0.08); g.gain.linearRampToValueAtTime(0.08, t + i * 0.08 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.08 + 0.2); o.connect(g); g.connect(sfxBus); o.start(t + i * 0.08); o.stop(t + i * 0.08 + 0.25); });
  }
}
