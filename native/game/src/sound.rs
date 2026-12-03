// ============================================================
//  Apex Racing — ses: motor sentezi, lastik/rüzgâr katmanları, efektler, ortam, menü müziği
//  (js/audio.js + js/music.js'in karşılığı; Web Audio düğümleri yerine örnek örnek DSP)
//  Tüm sesler gerçek zamanlı üretilir; ses dosyası yoktur.
// ============================================================
use apex_engine::audio::AudioSource;
use std::collections::HashMap;
use std::f32::consts::{PI, TAU};

// ------------------------------------------------------------
//  temel DSP
// ------------------------------------------------------------
#[derive(Clone, Copy)]
pub struct Rng(u32);
impl Rng {
    fn f(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
        (self.0 >> 8) as f32 / 16777216.0
    }
    fn n(&mut self) -> f32 {
        self.f() * 2.0 - 1.0
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum FT {
    Lp,
    Hp,
    Bp,
    LowShelf(f32),
    HighShelf(f32),
    Peak(f32),
}

#[derive(Clone, Copy, Default)]
pub struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl Biquad {
    fn new(t: FT, f: f32, q: f32, sr: f32) -> Self {
        let mut b = Self::default();
        b.set(t, f, q, sr);
        b
    }
    /// RBJ tarif defteri (Web Audio BiquadFilterNode ile aynı biçim)
    fn set(&mut self, t: FT, f: f32, q: f32, sr: f32) {
        let f = f.clamp(10.0, sr * 0.45);
        let w = TAU * f / sr;
        let (sn, cs) = w.sin_cos();
        let q = q.max(0.05);
        let al = sn / (2.0 * q);
        let (b0, b1, b2, a0, a1, a2) = match t {
            FT::Lp => ((1.0 - cs) / 2.0, 1.0 - cs, (1.0 - cs) / 2.0, 1.0 + al, -2.0 * cs, 1.0 - al),
            FT::Hp => ((1.0 + cs) / 2.0, -(1.0 + cs), (1.0 + cs) / 2.0, 1.0 + al, -2.0 * cs, 1.0 - al),
            FT::Bp => (al, 0.0, -al, 1.0 + al, -2.0 * cs, 1.0 - al),
            FT::Peak(g) => {
                let a = 10f32.powf(g / 40.0);
                (1.0 + al * a, -2.0 * cs, 1.0 - al * a, 1.0 + al / a, -2.0 * cs, 1.0 - al / a)
            }
            FT::LowShelf(g) | FT::HighShelf(g) => {
                let a = 10f32.powf(g / 40.0);
                let al = sn / 2.0 * 2f32.sqrt();
                let sa = 2.0 * a.sqrt() * al;
                if matches!(t, FT::LowShelf(_)) {
                    (a * ((a + 1.0) - (a - 1.0) * cs + sa), 2.0 * a * ((a - 1.0) - (a + 1.0) * cs), a * ((a + 1.0) - (a - 1.0) * cs - sa), (a + 1.0) + (a - 1.0) * cs + sa, -2.0 * ((a - 1.0) + (a + 1.0) * cs), (a + 1.0) + (a - 1.0) * cs - sa)
                } else {
                    (a * ((a + 1.0) + (a - 1.0) * cs + sa), -2.0 * a * ((a - 1.0) + (a + 1.0) * cs), a * ((a + 1.0) + (a - 1.0) * cs - sa), (a + 1.0) - (a - 1.0) * cs + sa, 2.0 * ((a - 1.0) - (a + 1.0) * cs), (a + 1.0) - (a - 1.0) * cs - sa)
                }
            }
        };
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b2 / a0;
        self.a1 = a1 / a0;
        self.a2 = a2 / a0;
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2 - self.a1 * self.y1 - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = if y.is_finite() && y.abs() < 1e6 { y } else { 0.0 };
        self.y1
    }
}

/// Web Audio AudioParam otomasyonunun karşılığı
#[derive(Clone, Copy)]
enum Ev {
    Set(f32, f32),
    Lin(f32, f32),
    Exp(f32, f32),
    Target(f32, f32, f32),
}
#[derive(Clone)]
struct Param {
    ev: Vec<Ev>,
    cur: f32,
    i: usize,
    st: (f32, f32),
}
impl Param {
    fn c(v: f32) -> Self {
        Self { ev: Vec::new(), cur: v, i: 0, st: (0.0, v) }
    }
    fn set(mut self, v: f32, t: f32) -> Self {
        self.ev.push(Ev::Set(t, v));
        self
    }
    fn lin(mut self, v: f32, t: f32) -> Self {
        self.ev.push(Ev::Lin(t, v));
        self
    }
    fn exp(mut self, v: f32, t: f32) -> Self {
        self.ev.push(Ev::Exp(t, v));
        self
    }
    fn target(mut self, v: f32, t: f32, tc: f32) -> Self {
        self.ev.push(Ev::Target(t, v, tc.max(1e-4)));
        self
    }
    #[inline]
    fn at(&mut self, t: f32) -> f32 {
        while self.i < self.ev.len() {
            match self.ev[self.i] {
                Ev::Set(et, v) => {
                    if t >= et {
                        self.cur = v;
                        self.st = (et, v);
                        self.i += 1;
                        continue;
                    }
                    return self.cur;
                }
                Ev::Lin(et, v) => {
                    if t >= et {
                        self.cur = v;
                        self.st = (et, v);
                        self.i += 1;
                        continue;
                    }
                    let (t0, v0) = self.st;
                    let k = ((t - t0) / (et - t0).max(1e-6)).clamp(0.0, 1.0);
                    self.cur = v0 + (v - v0) * k;
                    return self.cur;
                }
                Ev::Exp(et, v) => {
                    if t >= et {
                        self.cur = v;
                        self.st = (et, v);
                        self.i += 1;
                        continue;
                    }
                    let (t0, v0) = self.st;
                    let k = ((t - t0) / (et - t0).max(1e-6)).clamp(0.0, 1.0);
                    let (a, b) = (v0.max(1e-5), v.max(1e-5));
                    self.cur = a * (b / a).powf(k);
                    return self.cur;
                }
                Ev::Target(et, v, tc) => {
                    if t < et {
                        return self.cur;
                    }
                    if self.st.0 < et {
                        self.st = (et, self.cur);
                    }
                    // sonraki olay başladıysa bu hedefi bitir
                    if let Some(n) = self.ev.get(self.i + 1) {
                        let nt = match *n {
                            Ev::Set(x, _) | Ev::Lin(x, _) | Ev::Exp(x, _) | Ev::Target(x, _, _) => x,
                        };
                        if t >= nt {
                            let v0 = self.st.1;
                            self.cur = v + (v0 - v) * (-(nt - et) / tc).exp();
                            self.st = (nt, self.cur);
                            self.i += 1;
                            continue;
                        }
                    }
                    self.cur = v + (self.st.1 - v) * (-(t - et) / tc).exp();
                    return self.cur;
                }
            }
        }
        self.cur
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Wave {
    Sine,
    Tri,
    Saw,
    Square,
    Noise,
}

#[derive(Clone)]
struct Src {
    wave: Wave,
    phase: f32,
    freq: Param,
    /// sent (cent)
    detune: f32,
    mul: f32,
    /// titreşim: (hız Hz, derinlik cent param)
    vib: Option<(f32, Param)>,
    /// FM: (oran, indeks Hz param, faz)
    fm: Option<(f32, Param, f32)>,
    clip: bool,
}
impl Src {
    fn osc(w: Wave, f: Param) -> Self {
        Self { wave: w, phase: 0.0, freq: f, detune: 0.0, mul: 1.0, vib: None, fm: None, clip: false }
    }
    fn noise() -> Self {
        Self::osc(Wave::Noise, Param::c(0.0))
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Bus {
    Sfx,
    Amb,
    MDuck,
    MDrums,
    MArp,
    MPad,
    MLead,
    MBus,
}

struct Voice {
    t: f32,
    start: f32,
    end: f32,
    srcs: Vec<Src>,
    filt: Option<(Biquad, FT, Param, f32)>,
    gain: Param,
    pan: Param,
    bus: Bus,
    /// gönderimler: (yankı, reverb)
    sends: (f32, f32),
    k: u32,
}

impl Voice {
    fn new(bus: Bus, start: f32, end: f32, gain: Param) -> Self {
        Self { t: 0.0, start, end, srcs: Vec::new(), filt: None, gain, pan: Param::c(0.0), bus, sends: (0.0, 0.0), k: 0 }
    }
    fn src(mut self, s: Src) -> Self {
        self.srcs.push(s);
        self
    }
    fn filter(mut self, t: FT, f: Param, q: f32) -> Self {
        self.filt = Some((Biquad::default(), t, f, q));
        self
    }
    fn pan(mut self, p: Param) -> Self {
        self.pan = p;
        self
    }
    fn sends(mut self, d: f32, r: f32) -> Self {
        self.sends = (d, r);
        self
    }
}

#[inline]
fn wave(w: Wave, ph: f32, rng: &mut Rng) -> f32 {
    match w {
        Wave::Sine => (ph * TAU).sin(),
        Wave::Tri => 1.0 - 4.0 * (ph - 0.5).abs(),
        Wave::Saw => 2.0 * ph - 1.0,
        Wave::Square => {
            if ph < 0.5 {
                1.0
            } else {
                -1.0
            }
        }
        Wave::Noise => rng.n(),
    }
}

fn mtof(m: f32) -> f32 {
    440.0 * 2f32.powf((m - 69.0) / 12.0)
}

// ------------------------------------------------------------
//  motor sentezi (AudioWorklet EngineSynth'in birebir karşılığı)
// ------------------------------------------------------------
pub struct EngineSynth {
    cyl: u32,
    tone: f32,
    rng: Rng,
    fire: Vec<(f32, usize, f32)>,
    phase: f32,
    next: usize,
    env: [f32; 2],
    nenv: [f32; 2],
    pop: f32,
    bd: [f32; 256],
    bdi: usize,
    bd_len: usize,
    c1: Vec<f32>,
    c1i: usize,
    c2: Vec<f32>,
    c2i: usize,
    c3: Vec<f32>,
    c3i: usize,
    lp1: f32,
    lp2: f32,
    lp3: f32,
    bl: f32,
    bb: f32,
    il: f32,
    ib: f32,
    dcx: f32,
    dcy: f32,
    g_smooth: f32,
    eq: Biquad,
    // parametreler (k-rate) ve yumuşatılmışları
    pub rpm: f32,
    pub thr: f32,
    pub gain: f32,
    pub limiter: bool,
    pub redline: f32,
    s_rpm: f32,
    s_thr: f32,
}

impl EngineSynth {
    pub fn new(cyl: u32, tone: f32, redline: f32, seed: u32, sr: f32) -> Self {
        let cyl = cyl.clamp(2, 16);
        let mut rng = Rng(seed | 1);
        let banks8 = [0, 1, 0, 0, 1, 0, 1, 1];
        let fire = (0..cyl as usize).map(|k| (k as f32 / cyl as f32, if cyl == 8 { banks8[k] } else if cyl >= 6 { k % 2 } else { 0 }, 0.9 + rng.f() * 0.2)).collect();
        let big = if cyl == 8 { 1.25 } else if cyl >= 10 { 0.75 } else if cyl == 4 { 0.9 } else { 1.0 };
        let l = |s: f32| vec![0.0; (sr * s).round().max(4.0) as usize + 2];
        Self {
            cyl,
            tone,
            rng,
            fire,
            phase: 0.0,
            next: 0,
            env: [0.0; 2],
            nenv: [0.0; 2],
            pop: 0.0,
            bd: [0.0; 256],
            bdi: 0,
            bd_len: ((sr * if cyl == 8 { 0.0011 } else { 0.0006 }).round() as usize).max(2),
            c1: l(0.0042 * big),
            c1i: 0,
            c2: l(0.0071 * big),
            c2i: 0,
            c3: l(0.0023 * big),
            c3i: 0,
            lp1: 0.0,
            lp2: 0.0,
            lp3: 0.0,
            bl: 0.0,
            bb: 0.0,
            il: 0.0,
            ib: 0.0,
            dcx: 0.0,
            dcy: 0.0,
            g_smooth: 0.0,
            eq: Biquad::new(FT::LowShelf(4.0 + if cyl >= 8 { 3.0 } else { 0.0 }), 160.0, 0.7, sr),
            rpm: 900.0,
            thr: 0.0,
            gain: 1.0,
            limiter: false,
            redline,
            s_rpm: 900.0,
            s_thr: 0.0,
        }
    }
    fn reset(&mut self) {
        for b in [&mut self.c1, &mut self.c2, &mut self.c3] {
            b.iter_mut().for_each(|x| *x = 0.0);
        }
        self.bd = [0.0; 256];
        self.env = [0.0; 2];
        self.nenv = [0.0; 2];
        self.pop = 0.0;
        self.lp1 = 0.0;
        self.lp2 = 0.0;
        self.lp3 = 0.0;
        self.bl = 0.0;
        self.bb = 0.0;
        self.il = 0.0;
        self.ib = 0.0;
        self.dcx = 0.0;
        self.dcy = 0.0;
    }
    /// out'a mono ekle (32 örneklik bloklar halinde)
    pub fn render(&mut self, out: &mut [f32], sr: f32) {
        let mut off = 0;
        while off < out.len() {
            let n = (out.len() - off).min(32);
            let blk = n as f32 / sr;
            self.s_rpm += (self.rpm - self.s_rpm) * (1.0 - (-blk / 0.012).exp());
            self.s_thr += (self.thr - self.s_thr) * (1.0 - (-blk / 0.03).exp());
            self.block(&mut out[off..off + n], sr);
            off += n;
        }
    }
    fn block(&mut self, out: &mut [f32], sr: f32) {
        let rpm = self.s_rpm.max(300.0);
        let thr = self.s_thr.clamp(0.0, 1.0);
        let gain = self.gain;
        let lim = self.limiter;
        let rn = (rpm / self.redline).min(1.2);
        let tone = self.tone;
        let cyc_inc = rpm / 120.0 / sr;
        let overrun = thr < 0.08 && rpm > 2600.0;
        let tau = (0.0016 - 0.0009 * rn.min(1.0)) * if self.cyl == 8 { 1.25 } else { 1.0 };
        let dec = (-1.0 / (tau * sr)).exp();
        let ndec = (-1.0 / (0.0006 * sr)).exp();
        let pdec = (-1.0 / (0.012 * sr)).exp();
        let a = if overrun { 0.32 } else { 0.45 + 0.55 * thr };
        let an = (if overrun { 0.05 } else { 0.08 + 0.3 * thr }) * (1.0 + tone * 0.35);
        let fc = 420.0 + tone * 260.0 + thr * (720.0 + tone * 360.0) + rn * 650.0;
        let a1 = 1.0 - (-TAU * fc / sr).exp();
        let a2 = 1.0 - (-TAU * (fc * 1.6) / sr).exp();
        let (fb1, fb2, fb3) = (0.52, 0.36, 0.25 + tone * 0.05);
        let bf = 2.0 * (PI * (if self.cyl == 8 { 95.0 } else if self.cyl == 4 { 160.0 } else { 125.0 } / sr).min(0.2)).sin();
        let ifr = 2.0 * (PI * ((1400.0 + rn * 1800.0) / sr).min(0.2)).sin();
        let idle = rn < 0.18;
        let drive = 1.4 + tone * 0.45 + thr * 0.4;
        let (l1, l2, l3) = (self.c1.len() - 2, self.c2.len() - 2, self.c3.len() - 2);
        for o in out.iter_mut() {
            self.phase += cyc_inc;
            if self.phase >= 1.0 {
                self.phase -= 1.0;
                self.next = 0;
            }
            while self.next < self.fire.len() && self.phase >= self.fire[self.next].0 {
                let (_, bank, amp) = self.fire[self.next];
                self.next += 1;
                if lim && self.rng.f() < 0.6 {
                    continue;
                }
                let jit = 1.0 + (self.rng.f() - 0.5) * if idle { 0.35 } else { 0.14 };
                self.env[bank] = (self.env[bank] + a * amp * jit).min(6.0);
                self.nenv[bank] = (self.nenv[bank] + an * (0.6 + self.rng.f() * 0.8)).min(3.0);
                if overrun && tone >= 1.0 && self.rng.f() < 0.0032 * tone * if rn > 0.5 { 1.5 } else { 0.6 } {
                    self.pop = (self.pop + 0.8 + self.rng.f()).min(3.0);
                }
            }
            let nz0 = self.rng.n();
            let nz1 = self.rng.n();
            let e0 = self.env[0] + self.nenv[0] * nz0;
            let e1 = self.env[1] + self.nenv[1] * nz1;
            self.env[0] *= dec;
            self.env[1] *= dec;
            self.nenv[0] *= ndec;
            self.nenv[1] *= ndec;
            self.bd[self.bdi] = e1;
            let di = (self.bdi + 256 - self.bd_len) & 255;
            self.bdi = (self.bdi + 1) & 255;
            let mut x = e0 + self.bd[di];
            if self.pop > 0.001 {
                x += self.pop * self.rng.n() * 1.6;
                self.pop *= pdec;
            }
            let y1 = x + fb1 * self.c1[self.c1i];
            self.c1[self.c1i] = y1;
            self.c1i = (self.c1i + 1) % l1;
            let y2 = x + fb2 * self.c2[self.c2i];
            self.c2[self.c2i] = y2;
            self.c2i = (self.c2i + 1) % l2;
            let y3 = x + fb3 * self.c3[self.c3i];
            self.c3[self.c3i] = y3;
            self.c3i = (self.c3i + 1) % l3;
            let mut y = y1 * 0.45 + y2 * 0.35 + y3 * 0.2;
            self.lp1 += (y - self.lp1) * a1;
            self.lp2 += (self.lp1 - self.lp2) * a1;
            self.lp3 += (y - self.lp3) * a2;
            y = self.lp2 * 0.8 + (self.lp3 - self.lp2) * (0.12 + tone * 0.06);
            let hi = y - self.bl - 0.6 * self.bb;
            self.bb += bf * hi;
            self.bl += bf * self.bb;
            y += self.bb * 0.35;
            let ih = nz0 - self.il - 0.35 * self.ib;
            self.ib += ifr * ih;
            self.il += ifr * self.ib;
            y += self.ib * thr * rn * 0.06 * (0.6 + 0.4 * (self.phase * TAU * self.cyl as f32).sin());
            let mut dcy = y - self.dcx + 0.995 * self.dcy;
            self.dcx = y;
            self.dcy = dcy;
            if !(dcy > -1e4 && dcy < 1e4) {
                self.reset();
                dcy = 0.0;
            }
            self.g_smooth += (gain - self.g_smooth) * 0.002;
            let v = dcy * drive;
            *o += self.eq.run((v / (1.0 + v.abs())) * 0.55 * self.g_smooth);
        }
    }
}

/// elektrikli motor (üç osilatör)
struct EvSynth {
    ph: [f32; 3],
    g: [f32; 3],
    lp: Biquad,
}

/// smoothing yardımcıları
#[inline]
fn tgt(cur: &mut f32, v: f32, dt: f32, tc: f32) {
    *cur += (v - *cur) * (1.0 - (-dt / tc).exp());
}

/// oyuncu aracının sürekli sesleri
#[derive(Clone, Copy, Default)]
pub struct CarParams {
    pub rpm: f32,
    pub thr: f32,
    pub boost: f32,
    pub limiter: bool,
    pub vol: f32,
    pub speed: f32,
    pub slip: f32,
    pub rough: f32,
    pub rolling: bool,
    pub nitro: bool,
    pub curb: u32,
    pub speed_long: f32,
    pub wet: bool,
}

pub struct CarSound {
    eng: Option<EngineSynth>,
    ev: Option<EvSynth>,
    boost_max: f32,
    redline: f32,
    pub p: CarParams,
    t: f32,
    rng: Rng,
    // yumuşatılmış kazançlar
    sq_g: f32,
    so_g: f32,
    sq_f: f32,
    w_g: f32,
    w_f: f32,
    r_g: f32,
    gv_g: f32,
    ni_g: f32,
    nr_g: f32,
    cb_g: f32,
    gw_g: f32,
    wt_g: f32,
    tb: f32,
    // filtreler
    f_sq: Biquad,
    f_so: Biquad,
    f_w: Biquad,
    f_r: Biquad,
    f_gv: Biquad,
    f_ni: Biquad,
    f_cb: Biquad,
    f_gw: Biquad,
    f_wt: Biquad,
    f_wt2: Biquad,
    f_nr: Biquad,
    f_tn: Biquad,
    ph: [f32; 10],
    /// marş: motor çalışana kadar sessiz
    pub ign: f32,
    pub flare: f32,
    crank_t: f32,
    pub caught: bool,
}

impl CarSound {
    pub fn new(cyl: u32, tone: f32, redline: f32, boost: f32, ev: bool, sr: f32) -> Self {
        let mut s = Self {
            eng: if ev { None } else { Some(EngineSynth::new(cyl, tone, redline, 12345, sr)) },
            ev: if ev { Some(EvSynth { ph: [0.0; 3], g: [0.0; 3], lp: Biquad::new(FT::Lp, 240.0, 0.7, sr) }) } else { None },
            boost_max: boost,
            redline,
            p: CarParams::default(),
            t: 0.0,
            rng: Rng(777),
            sq_g: 0.0,
            so_g: 0.0,
            sq_f: 1500.0,
            w_g: 0.0,
            w_f: 250.0,
            r_g: 0.0,
            gv_g: 0.0,
            ni_g: 0.0,
            nr_g: 0.0,
            cb_g: 0.0,
            gw_g: 0.0,
            wt_g: 0.0,
            tb: 0.0,
            f_sq: Biquad::default(),
            f_so: Biquad::new(FT::Bp, 1000.0, 1.0, sr),
            f_w: Biquad::default(),
            f_r: Biquad::new(FT::Lp, 260.0, 0.7, sr),
            f_gv: Biquad::new(FT::Bp, 520.0, 0.8, sr),
            f_ni: Biquad::new(FT::Bp, 900.0, 0.6, sr),
            f_cb: Biquad::new(FT::Lp, 180.0, 4.0, sr),
            f_gw: Biquad::new(FT::Bp, 900.0, 0.8, sr),
            f_wt: Biquad::new(FT::Hp, 1800.0, 0.7, sr),
            f_wt2: Biquad::new(FT::Lp, 7000.0, 0.7, sr),
            f_nr: Biquad::new(FT::Lp, 160.0, 0.7, sr),
            f_tn: Biquad::default(),
            ph: [0.0; 10],
            ign: if ev { 1.0 } else { 0.0 },
            flare: 0.0,
            crank_t: if ev { -1.0 } else { 0.0 },
            caught: ev,
        };
        s.f_sq.set(FT::Bp, 1500.0, 5.0, sr);
        s
    }

    fn render(&mut self, out: &mut [f32], eng_bus: &mut [f32], sr: f32, rng: &mut Rng, sfx: &mut Vec<(&'static str, f32)>) {
        let frames = out.len() / 2;
        let p = self.p;
        let dt = frames as f32 / sr;
        self.t += dt;
        // marş → çalışma
        if self.crank_t >= 0.0 && !self.caught {
            self.crank_t += dt;
            if self.crank_t > 0.82 {
                self.caught = true;
                self.ign = 1.0;
                self.flare = 1.0;
                sfx.push(("catch", 1.0));
            }
        }
        self.flare = (self.flare - dt * 1.3).max(0.0);
        let rpm_out = p.rpm + self.flare * self.flare * (self.redline * 0.42);
        let thr = p.thr.max(self.flare * 0.8);
        // motor
        let mut eng = vec![0.0f32; frames];
        if let Some(e) = self.eng.as_mut() {
            e.rpm = rpm_out;
            e.thr = thr;
            e.limiter = p.limiter;
            e.gain = p.vol * (0.75 + thr * 0.35) * self.ign;
            e.render(&mut eng, sr);
        }
        if let Some(e) = self.ev.as_mut() {
            let rn = rpm_out / self.redline;
            let fr = [80.0 + rpm_out / 60.0 * 6.0, 160.0 + rpm_out / 60.0 * 13.2, 40.0 + rpm_out / 60.0 * 0.8];
            let gt = [(0.03 + thr * 0.07) * p.vol * (rn * 6.0).min(1.0), (0.004 + thr * 0.02) * p.vol * (rn * 4.0).min(1.0), (0.05 + thr * 0.1) * p.vol];
            for k in 0..3 {
                tgt(&mut e.g[k], gt[k], dt, 0.05);
            }
            for x in eng.iter_mut() {
                for k in 0..3 {
                    e.ph[k] = (e.ph[k] + fr[k] / sr) % 1.0;
                }
                let s3 = e.lp.run(2.0 * e.ph[2] - 1.0);
                *x += (e.ph[0] * TAU).sin() * e.g[0] + (1.0 - 4.0 * (e.ph[1] - 0.5).abs()) * e.g[1] + s3 * e.g[2];
            }
        }
        // turbo ıslığı + dolum
        if self.boost_max > 0.0 {
            let tb = p.boost / self.boost_max.max(0.01);
            tgt(&mut self.tb, tb, dt, 0.08);
            let tf = 2600.0 + self.tb * 4200.0;
            self.f_tn.set(FT::Bp, 1200.0 + self.tb * 2800.0, 2.0, sr);
            let (g1, g2) = (self.tb * self.tb * 0.018 * p.vol, self.tb * thr * 0.05 * p.vol);
            for x in eng.iter_mut() {
                self.ph[9] = (self.ph[9] + tf / sr) % 1.0;
                *x += (self.ph[9] * TAU).sin() * g1 + self.f_tn.run(rng.n()) * g2;
            }
        }
        for (i, x) in eng.iter().enumerate() {
            eng_bus[i * 2] += x;
            eng_bus[i * 2 + 1] += x;
        }

        // lastik çığlığı, rüzgâr, yol, çakıl, nitro, bordür, şanzıman, ıslak yol
        let sp = (p.speed / 75.0).min(1.0);
        let sq = ((p.slip - 2.5) / 9.0).clamp(0.0, 1.0);
        let sqv = sq * sq * (0.6 + 0.4 * (p.speed / 15.0).min(1.0));
        tgt(&mut self.sq_g, sqv * 0.14, dt, 0.04);
        tgt(&mut self.so_g, sqv * 0.05, dt, 0.04);
        tgt(&mut self.sq_f, 1150.0 + sq * 700.0 + (self.t * 17.0).sin() * 80.0, dt, 0.05);
        self.f_sq.set(FT::Bp, self.sq_f, 5.0, sr);
        tgt(&mut self.w_g, sp * sp * 0.22 * (1.0 + 0.35 * (self.t * TAU * 0.7).sin() * sp), dt, 0.1);
        tgt(&mut self.w_f, 250.0 + sp * 900.0, dt, 0.1);
        self.f_w.set(FT::Bp, self.w_f, 0.5, sr);
        tgt(&mut self.r_g, (p.speed / 30.0).min(1.0) * 0.18 * if p.rolling { 1.0 } else { 0.0 }, dt, 0.08);
        tgt(&mut self.gv_g, p.rough * 0.32 * (0.7 + rng.f() * 0.6), dt, 0.03);
        tgt(&mut self.ni_g, if p.nitro { 0.2 } else { 0.0 }, dt, 0.06);
        tgt(&mut self.nr_g, if p.nitro { 0.16 } else { 0.0 }, dt, 0.08);
        let cbv = if p.curb > 0 { (p.speed / 12.0).min(1.0) * (0.5 + p.curb as f32 * 0.18) } else { 0.0 };
        tgt(&mut self.cb_g, cbv * 0.5, dt, 0.03);
        let ws = p.speed_long.abs().max(0.0);
        let whine = (if self.ev.is_some() { 0.05 } else { 0.018 }) * (ws / 25.0).min(1.0) * (0.4 + p.thr * 0.6);
        tgt(&mut self.gw_g, whine, dt, 0.06);
        tgt(&mut self.wt_g, if p.wet { (p.speed / 30.0).min(1.0) * 0.12 } else { 0.0 }, dt, 0.1);
        let (so1, so2) = (700.0 + sq * 220.0, 1080.0 + sq * 300.0);
        let cb_rate = (p.speed).max(2.0);
        let gw1 = 60.0 + p.rpm / 60.0 * 3.1;
        let gw2 = 90.0 + ws * 22.0;
        let nrf = 34.0 + p.rpm / 400.0;
        for i in 0..frames {
            let lfo = (self.t * TAU * 9.0 + i as f32 / sr * TAU * 9.0).sin() * 35.0;
            self.ph[0] = (self.ph[0] + (so1 + lfo) / sr) % 1.0;
            self.ph[1] = (self.ph[1] + (so2 + lfo) / sr) % 1.0;
            self.ph[2] = (self.ph[2] + 52.0 / sr) % 1.0;
            self.ph[3] = (self.ph[3] + cb_rate / sr) % 1.0;
            self.ph[4] = (self.ph[4] + gw1 / sr) % 1.0;
            self.ph[5] = (self.ph[5] + gw2 / sr) % 1.0;
            self.ph[6] = (self.ph[6] + nrf / sr) % 1.0;
            let tri = |p: f32| 1.0 - 4.0 * (p - 0.5).abs();
            let mut v = self.f_sq.run(rng.n()) * self.sq_g;
            v += self.f_so.run(tri(self.ph[0]) + tri(self.ph[1])) * self.so_g;
            v += self.f_w.run(rng.n()) * self.w_g;
            v += self.f_r.run(rng.n()) * self.r_g;
            v += self.f_gv.run(rng.n()) * self.gv_g;
            v += self.f_ni.run(rng.n()) * self.ni_g;
            let am = 0.5 + if self.ph[3] < 0.5 { 0.5 } else { -0.5 };
            v += (self.f_cb.run(rng.n()) + (self.ph[2] * TAU).sin()) * am * 0.5 * self.cb_g;
            v += self.f_gw.run(tri(self.ph[4]) + (self.ph[5] * TAU).sin()) * self.gw_g;
            v += self.f_wt2.run(self.f_wt.run(rng.n())) * self.wt_g;
            v += self.f_nr.run(2.0 * self.ph[6] - 1.0) * self.nr_g;
            out[i * 2] += v;
            out[i * 2 + 1] += v;
        }
    }
}

/// rakip motorları: mesafe + yön + Doppler
#[derive(Clone, Copy, Default)]
pub struct OtherCar {
    pub rpm: f32,
    pub thr: f32,
    pub gain: f32,
    pub pan: f32,
    pub pitch: f32,
}

// ------------------------------------------------------------
//  ortam sesleri
// ------------------------------------------------------------
struct AmbLoop {
    f: Biquad,
    g: f32,
    lfo_f: f32,
    lfo_a: f32,
    sweep: Option<(f32, f32, FT, f32)>,
}
struct Ambience {
    loops: Vec<AmbLoop>,
    hum: Option<(f32, Biquad)>,
    g: f32,
    gt: f32,
    t: f32,
    next_ev: f32,
    theme: String,
    night: bool,
    rain: bool,
}

// ------------------------------------------------------------
//  menü müziği
// ------------------------------------------------------------
struct Song {
    name: &'static str,
    bpm: f32,
    verse: ([[i32; 3]; 4], [i32; 4]),
    chorus: ([[i32; 3]; 4], [i32; 4]),
    bass_pat: [i32; 16],
    arp_pat: [usize; 16],
    lead: [&'static [[i32; 3]]; 8],
    hook: [&'static [[i32; 3]]; 4],
}
const N: i32 = -99;
const SONGS: [Song; 3] = [
    Song {
        name: "NEON GECE",
        bpm: 118.0,
        verse: ([[57, 60, 64], [57, 60, 65], [55, 60, 64], [55, 59, 62]], [45, 41, 48, 43]),
        chorus: ([[57, 60, 65], [55, 59, 62], [55, 59, 64], [57, 60, 64]], [41, 43, 40, 45]),
        bass_pat: [0, N, 0, 12, 0, N, 0, 12, 0, N, 0, 12, 0, N, 7, 12],
        arp_pat: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3],
        lead: [
            &[[0, 72, 3], [3, 74, 3], [6, 76, 4], [10, 77, 2], [12, 76, 4]],
            &[[0, 74, 3], [3, 71, 3], [6, 74, 6], [12, 79, 4]],
            &[[0, 76, 3], [3, 74, 3], [6, 71, 4], [10, 67, 2], [12, 71, 4]],
            &[[0, 72, 6], [6, 71, 2], [8, 69, 8]],
            &[[0, 72, 3], [3, 74, 3], [6, 76, 4], [10, 77, 2], [12, 79, 4]],
            &[[0, 81, 3], [3, 79, 3], [6, 74, 6], [12, 79, 4]],
            &[[0, 76, 3], [3, 79, 3], [6, 83, 4], [10, 81, 2], [12, 79, 4]],
            &[[0, 81, 8], [8, 76, 4], [12, 81, 4]],
        ],
        hook: [&[[0, 69, 2], [4, 72, 2], [8, 76, 4]], &[[0, 69, 2], [4, 72, 2], [8, 77, 4]], &[[0, 67, 2], [4, 72, 2], [8, 76, 4]], &[[0, 67, 2], [4, 71, 2], [8, 74, 2], [12, 71, 4]]],
    },
    Song {
        name: "SON TUR",
        bpm: 128.0,
        verse: ([[54, 57, 61], [54, 57, 62], [52, 57, 61], [52, 56, 59]], [42, 38, 45, 40]),
        chorus: ([[54, 57, 62], [52, 56, 59], [54, 57, 61], [52, 57, 61]], [38, 40, 42, 45]),
        bass_pat: [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 12, 0, 12],
        arp_pat: [0, 2, 1, 2, 3, 2, 1, 2, 0, 2, 1, 2, 4, 3, 2, 1],
        lead: [
            &[[0, 69, 2], [2, 73, 2], [4, 74, 4], [8, 73, 2], [10, 71, 2], [12, 69, 4]],
            &[[0, 68, 2], [2, 71, 2], [4, 76, 6], [10, 74, 2], [12, 73, 4]],
            &[[0, 73, 4], [4, 76, 4], [8, 78, 6], [14, 76, 2]],
            &[[0, 73, 8], [8, 69, 4], [12, 66, 4]],
            &[[0, 69, 2], [2, 73, 2], [4, 74, 4], [8, 78, 2], [10, 76, 2], [12, 74, 4]],
            &[[0, 76, 2], [2, 74, 2], [4, 76, 6], [10, 80, 2], [12, 78, 4]],
            &[[0, 81, 4], [4, 78, 4], [8, 76, 4], [12, 73, 4]],
            &[[0, 78, 10], [10, 76, 2], [12, 73, 4]],
        ],
        hook: [&[[0, 66, 2], [3, 69, 2], [6, 73, 2], [10, 71, 2]], &[[0, 66, 2], [3, 69, 2], [6, 74, 2], [10, 73, 2]], &[[0, 64, 2], [3, 69, 2], [6, 73, 2], [10, 76, 2]], &[[0, 64, 2], [3, 68, 2], [6, 71, 4], [12, 68, 2]]],
    },
    Song {
        name: "GÜNEŞ BATARKEN",
        bpm: 104.0,
        verse: ([[59, 62, 66], [55, 59, 62], [57, 62, 66], [57, 61, 64]], [47, 43, 50, 45]),
        chorus: ([[55, 59, 62], [57, 61, 64], [59, 62, 66], [54, 57, 61]], [43, 45, 47, 42]),
        bass_pat: [0, N, N, 0, N, N, 12, N, 0, N, N, 0, N, 7, N, 12],
        arp_pat: [0, 1, 2, 1, 3, 1, 2, 1, 0, 1, 2, 1, 4, 2, 3, 1],
        lead: [
            &[[0, 74, 4], [4, 71, 2], [6, 74, 2], [8, 79, 6], [14, 78, 2]],
            &[[0, 76, 6], [6, 73, 2], [8, 76, 4], [12, 81, 4]],
            &[[0, 78, 4], [4, 76, 2], [6, 74, 2], [8, 71, 8]],
            &[[0, 73, 4], [4, 74, 4], [8, 76, 8]],
            &[[0, 74, 4], [4, 71, 2], [6, 74, 2], [8, 79, 6], [14, 81, 2]],
            &[[0, 83, 6], [6, 81, 2], [8, 79, 4], [12, 76, 4]],
            &[[0, 78, 4], [4, 79, 2], [6, 81, 2], [8, 83, 8]],
            &[[0, 78, 12], [12, 76, 4]],
        ],
        hook: [&[[0, 71, 4], [8, 74, 4]], &[[0, 71, 4], [8, 79, 4]], &[[0, 74, 4], [8, 78, 4]], &[[0, 73, 4], [8, 76, 4]]],
    },
];
const PLAN: [(&str, u32); 6] = [("intro", 4), ("verse", 8), ("chorus", 8), ("break", 4), ("chorus", 8), ("outro", 4)];

/// basit stereo reverb (Schroeder: 4 tarak + 2 tüm geçiren)
struct Reverb {
    comb: Vec<(Vec<f32>, usize, f32)>,
    ap: Vec<(Vec<f32>, usize)>,
    damp: f32,
}
impl Reverb {
    fn new(sr: f32, k: f32) -> Self {
        let comb = [0.0297, 0.0371, 0.0411, 0.0437].iter().map(|s| (vec![0.0; (s * k * sr) as usize + 1], 0usize, 0.0f32)).collect();
        let ap = [0.005, 0.0017].iter().map(|s| (vec![0.0; (s * k * sr) as usize + 1], 0usize)).collect();
        Self { comb, ap, damp: 0.35 }
    }
    fn run(&mut self, x: f32) -> f32 {
        let mut y = 0.0;
        for (b, i, lp) in self.comb.iter_mut() {
            let o = b[*i];
            *lp = o * (1.0 - self.damp) + *lp * self.damp;
            b[*i] = x + *lp * 0.8;
            *i = (*i + 1) % b.len();
            y += o;
        }
        y *= 0.25;
        for (b, i) in self.ap.iter_mut() {
            let o = b[*i];
            let v = y + o * 0.5;
            b[*i] = v;
            *i = (*i + 1) % b.len();
            y = o - v * 0.5;
        }
        y
    }
}

struct Music {
    on: bool,
    vol: f32,
    g: f32,
    song: usize,
    bar: u32,
    step: u32,
    next: f64,
    duck: Param,
    duck_t: f32,
    arp_f: Biquad,
    arp_fc: f32,
    arp_ft: f32,
    pad_f: Biquad,
    pad_fc: f32,
    pad_ft: f32,
    lead_eq: Biquad,
    hp: [Biquad; 2],
    ls: [Biquad; 2],
    hs: [Biquad; 2],
    dl: Vec<f32>,
    dr: Vec<f32>,
    di: usize,
    dlp: Biquad,
    verb: [Reverb; 2],
    haas: Vec<f32>,
    hi: usize,
}

// ------------------------------------------------------------
//  karıştırıcı
// ------------------------------------------------------------
pub struct Mixer {
    sr: f32,
    pub master: f32,
    pub engine_vol: f32,
    pub sfx_vol: f32,
    pub paused: bool,
    gate: f32,
    voices: Vec<Voice>,
    pub car: Option<CarSound>,
    others: Vec<(EngineSynth, OtherCar, f32)>,
    amb: Option<Ambience>,
    music: Music,
    rng: Rng,
    time: f64,
    last: HashMap<&'static str, f64>,
    recent: Vec<f64>,
    /// ses iş parçacığından oyuna dönen olaylar (ör. marş yakaladı)
    pub events: Vec<(&'static str, f32)>,
    lim_g: f32,
    buf: Vec<f32>,
}

impl Mixer {
    pub fn new(sr: f32) -> Self {
        let dlen = (sr * 0.75) as usize;
        Self {
            sr,
            master: 0.8,
            engine_vol: 0.9,
            sfx_vol: 0.8,
            paused: false,
            gate: 1.0,
            voices: Vec::new(),
            car: None,
            others: Vec::new(),
            amb: None,
            music: Music {
                on: false,
                vol: 0.5,
                g: 0.0,
                song: (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0) % 3) as usize,
                bar: 0,
                step: 0,
                next: 0.0,
                duck: Param::c(1.0),
                duck_t: 0.0,
                arp_f: Biquad::new(FT::Lp, 3000.0, 1.2, sr),
                arp_fc: 3000.0,
                arp_ft: 3000.0,
                pad_f: Biquad::new(FT::Lp, 1400.0, 0.7, sr),
                pad_fc: 1400.0,
                pad_ft: 1400.0,
                lead_eq: Biquad::new(FT::Peak(3.0), 3000.0, 1.0, sr),
                hp: [Biquad::new(FT::Hp, 28.0, 0.7, sr); 2],
                ls: [Biquad::new(FT::LowShelf(-3.0), 120.0, 0.7, sr); 2],
                hs: [Biquad::new(FT::HighShelf(4.0), 5000.0, 0.7, sr); 2],
                dl: vec![0.0; dlen],
                dr: vec![0.0; dlen],
                di: 0,
                dlp: Biquad::new(FT::Lp, 3200.0, 0.7, sr),
                verb: [Reverb::new(sr, 1.0), Reverb::new(sr, 1.07)],
                haas: vec![0.0; (sr * 0.012) as usize + 1],
                hi: 0,
            },
            rng: Rng(0x2468ace1),
            time: 0.0,
            last: HashMap::new(),
            recent: Vec::new(),
            events: Vec::new(),
            lim_g: 1.0,
            buf: Vec::new(),
        }
    }

    pub fn rate(&self) -> f32 {
        self.sr
    }

    // ---------------- oyuncu aracı
    pub fn car_start(&mut self, cyl: u32, tone: f32, redline: f32, boost: f32, ev: bool, crank: bool) {
        let mut c = CarSound::new(cyl, tone, redline, boost, ev, self.sr);
        if !crank && !ev {
            c.ign = 1.0;
            c.caught = true;
            c.crank_t = -1.0;
        } else if !ev {
            self.sfx("starter", cyl as f32);
        }
        self.car = Some(c);
    }
    pub fn car_stop(&mut self) {
        self.car = None;
        self.others.clear();
    }
    pub fn car_update(&mut self, p: CarParams) {
        if let Some(c) = self.car.as_mut() {
            c.p = p;
        }
    }
    /// rakip motorlarını güncelle (en yakın birkaç araç)
    pub fn others_update(&mut self, list: &[(u32, f32, f32, OtherCar)]) {
        while self.others.len() > list.len() {
            self.others.pop();
        }
        for (k, (cyl, tone, red, o)) in list.iter().enumerate() {
            if k >= self.others.len() {
                let e = EngineSynth::new(*cyl, *tone, *red, 999 + k as u32 * 7919, self.sr);
                self.others.push((e, *o, 0.0));
            }
            let slot = &mut self.others[k];
            if slot.0.cyl != (*cyl).clamp(2, 16) {
                slot.0 = EngineSynth::new(*cyl, *tone, *red, 999 + k as u32 * 7919, self.sr);
            }
            slot.0.redline = *red;
            slot.1 = *o;
        }
    }

    // ---------------- ortam
    pub fn amb_start(&mut self, theme: &str, night: bool, rain: bool) {
        let sr = self.sr;
        let mut loops = Vec::new();
        let mut lp = |t: FT, f: f32, q: f32, g: f32, lf: f32, la: f32| loops.push(AmbLoop { f: Biquad::new(t, f, q, sr), g, lfo_f: lf, lfo_a: la, sweep: None });
        let mut hum = None;
        match theme {
            "monaco" => {
                lp(FT::Lp, 520.0, 0.7, 0.16, 0.09, 0.1);
                lp(FT::Bp, 1800.0, 0.5, 0.025, 0.13, 0.02);
            }
            "forest" => {
                lp(FT::Bp, 700.0, 0.4, 0.07, 0.11, 0.05);
                lp(FT::Hp, 4200.0, 0.3, 0.012, 0.21, 0.01);
            }
            "city" | "tokyo" => {
                lp(FT::Lp, 240.0, 0.7, 0.12, 0.05, 0.03);
                lp(FT::Bp, 1100.0, 0.6, 0.018, 0.08, 0.01);
            }
            "industrial" => {
                lp(FT::Lp, 200.0, 0.7, 0.09, 0.04, 0.03);
                hum = Some((0.0, Biquad::new(FT::Lp, 140.0, 0.7, sr)));
            }
            "snow" | "desert" => {
                loops.push(AmbLoop { f: Biquad::new(FT::Bp, 420.0, 3.0, sr), g: 0.07, lfo_f: 0.07, lfo_a: 0.05, sweep: Some((420.0, 260.0, FT::Bp, 3.0)) });
            }
            _ => {}
        }
        if rain {
            loops.push(AmbLoop { f: Biquad::new(FT::Hp, 2400.0, 0.4, sr), g: 0.09, lfo_f: 0.3, lfo_a: 0.015, sweep: None });
            loops.push(AmbLoop { f: Biquad::new(FT::Lp, 900.0, 0.5, sr), g: 0.06, lfo_f: 0.0, lfo_a: 0.0, sweep: None });
        }
        self.amb = Some(Ambience { loops, hum, g: 0.0, gt: 1.0, t: 0.0, next_ev: 2.0 + self.rng.f() * 3.0, theme: theme.into(), night, rain });
    }
    pub fn amb_stop(&mut self) {
        self.amb = None;
    }
    pub fn amb_speed(&mut self, speed: f32) {
        if let Some(a) = self.amb.as_mut() {
            a.gt = (1.0 - speed / 70.0).max(0.25);
        }
    }

    // ---------------- müzik
    pub fn music_on(&mut self, on: bool) {
        if on && !self.music.on {
            self.music.bar = 0;
            self.music.step = 0;
            self.music.next = self.time + 0.12;
        }
        self.music.on = on;
    }
    pub fn music_is_on(&self) -> bool {
        self.music.on
    }
    pub fn music_vol(&mut self, v: f32) {
        self.music.vol = v;
    }
    pub fn music_skip(&mut self) {
        self.music.song = (self.music.song + 1) % SONGS.len();
        self.music.bar = 0;
        self.music.step = 0;
        self.music.next = self.music.next.max(self.time + 0.05);
    }
    pub fn song_name(&self) -> &'static str {
        SONGS[self.music.song].name
    }

    // ---------------- tek seferlik sesler
    fn push(&mut self, v: Voice) {
        if self.voices.len() < 400 {
            self.voices.push(v);
        }
    }
    fn tone(&mut self, w: Wave, f0: f32, f1: f32, at: f32, a: f32, d: f32, peak: f32, bus: Bus) {
        let mut f = Param::c(f0).set(f0, at);
        if f1 != f0 {
            f = f.exp(f1, at + a + d);
        }
        let g = Param::c(0.0001).set(0.0001, at).lin(peak, at + a).exp(0.0001, at + a + d);
        self.push(Voice::new(bus, at, at + a + d + 0.05, g).src(Src::osc(w, f)));
    }
    fn burst(&mut self, at: f32, dur: f32, t: FT, f: f32, q: f32, peak: f32, bus: Bus) {
        let g = Param::c(0.0001).set(0.0001, at).lin(peak, at + 0.002).exp(0.0001, at + dur);
        self.push(Voice::new(bus, at, at + dur + 0.02, g).src(Src::noise()).filter(t, Param::c(f), q));
    }
    /// gürültü + (değişken) filtre + atak/sönüm zarfı
    fn nz_env(&mut self, t: FT, f: Param, q: f32, a: f32, d: f32, peak: f32, bus: Bus) {
        let g = Param::c(0.0001).set(0.0001, 0.0).lin(peak, a).exp(0.0001, a + d);
        self.push(Voice::new(bus, 0.0, a + d + 0.02, g).src(Src::noise()).filter(t, f, q));
    }

    pub fn sfx(&mut self, name: &'static str, amount: f32) {
        let t = self.time;
        let gap = match name {
            "passby" => 0.22,
            "scrape" => 0.11,
            "impact" => 0.08,
            "thud" | "carhit" | "crunch" | "boom" => 0.12,
            "glass" => 0.3,
            "blowoff" => 0.25,
            "backfire" => 0.06,
            "crackle" => 0.08,
            "shift" => 0.07,
            "position" => 0.35,
            "hover" => 0.05,
            "tick" => 0.035,
            "beep" => 0.05,
            _ => 0.03,
        };
        if let Some(l) = self.last.get(name) {
            if t - l < gap {
                return;
            }
        }
        self.recent.retain(|x| t - x <= 0.3);
        let important = matches!(name, "go" | "beep" | "finish" | "lap" | "best" | "finalLap" | "click" | "back" | "buy" | "levelup" | "error" | "starter" | "catch" | "swoosh" | "toggle");
        if self.recent.len() >= 12 && !important {
            return;
        }
        self.last.insert(name, t);
        self.recent.push(t);
        let r = |m: &mut Self| m.rng.f();
        use Bus::*;
        use Wave::*;
        match name {
            "starter" => {
                let dur = 0.8;
                let g = Param::c(0.0001).set(0.0001, 0.0).lin(0.05, 0.05).set(0.05, dur - 0.05).exp(0.0001, dur);
                self.push(Voice::new(Sfx, 0.0, dur + 0.05, g).src(Src::osc(Saw, Param::c(140.0).lin(210.0, dur))).filter(FT::Bp, Param::c(900.0), 2.0));
                let cyl = if amount > 0.0 { amount } else { 6.0 };
                let rate = 4.5 * cyl / 2.0;
                let mut k = 0;
                while k as f32 / rate < dur {
                    self.burst(k as f32 / rate, 0.05, FT::Lp, 260.0, 2.0, 0.22 + (k % 2) as f32 * 0.08, Sfx);
                    k += 1;
                }
            }
            "catch" => {
                self.burst(0.0, 0.18, FT::Lp, 500.0, 1.0, 0.5, Sfx);
                self.tone(Sine, 70.0, 40.0, 0.0, 0.005, 0.25, 0.35, Sfx);
            }
            "thud" => {
                self.tone(Sine, 85.0, 38.0, 0.0, 0.003, 0.14, 0.18 + amount * 0.4, Sfx);
                self.burst(0.0, 0.08, FT::Lp, 300.0, 1.0, 0.08 + amount * 0.2, Sfx);
            }
            "glass" => {
                for _ in 0..9 {
                    let at = r(self) * 0.35;
                    let (f0, f1, d) = (2500.0 + r(self) * 4000.0, 2400.0 + r(self) * 3000.0, 0.08 + r(self) * 0.2);
                    self.tone(Sine, f0, f1, at, 0.001, d, 0.03 * amount, Sfx);
                }
                self.burst(0.0, 0.2, FT::Hp, 4000.0, 1.0, 0.12 * amount, Sfx);
            }
            "crunch" => {
                for _ in 0..6 {
                    let (at, d, f) = (r(self) * 0.18, 0.03 + r(self) * 0.04, 900.0 + r(self) * 1800.0);
                    self.burst(at, d, FT::Bp, f, 3.0, 0.1 + amount * 0.15, Sfx);
                }
            }
            "carhit" => {
                let a = (amount / 12.0).min(1.0);
                self.tone(Sine, 70.0, 34.0, 0.0, 0.003, 0.3, 0.5 + a * 0.4, Sfx);
                self.burst(0.0, 0.35, FT::Lp, 500.0 + a * 600.0, 1.0, 0.3 + a * 0.5, Sfx);
                for fr in [310.0, 760.0, 1480.0] {
                    let (f0, d) = (fr * (0.9 + r(self) * 0.2), 0.2 + r(self) * 0.25);
                    self.tone(Sine, f0, fr * 0.97, 0.0, 0.001, d, 0.025 + a * 0.05, Sfx);
                }
                if a > 0.5 {
                    self.sfx("crunch", a);
                }
            }
            "lap" => {
                self.tone(Tri, 880.0, 880.0, 0.0, 0.005, 0.18, 0.1, Sfx);
                self.tone(Tri, 1318.0, 1318.0, 0.09, 0.005, 0.3, 0.1, Sfx);
            }
            "best" => {
                for (i, f) in [784.0, 988.0, 1175.0, 1568.0].iter().enumerate() {
                    self.tone(Tri, *f, *f, i as f32 * 0.07, 0.005, 0.35, 0.1, Sfx);
                }
                self.tone(Sine, 1568.0, 1568.0, 0.28, 0.01, 0.6, 0.05, Sfx);
            }
            "finalLap" => {
                for k in 0..3 {
                    self.tone(Square, 660.0, 660.0, 0.5 + k as f32 * 0.16, 0.005, 0.1, 0.05, Sfx);
                    self.tone(Square, 990.0, 990.0, 0.5 + k as f32 * 0.16 + 0.07, 0.005, 0.08, 0.04, Sfx);
                }
            }
            "finish" => {
                let win = amount >= 1.0;
                let notes: &[f32] = if win { &[523.0, 659.0, 784.0, 1046.0, 784.0, 1046.0] } else { &[523.0, 622.0, 784.0, 932.0] };
                for (i, f) in notes.iter().enumerate() {
                    let d = if i == notes.len() - 1 { 1.2 } else { 0.22 };
                    self.tone(Saw, *f, *f, i as f32 * 0.12, 0.01, d, 0.045, Sfx);
                    self.tone(Tri, f * 2.0, f * 2.0, i as f32 * 0.12, 0.01, 0.2, 0.03, Sfx);
                }
                if win {
                    for f in [523.0, 659.0, 784.0] {
                        self.tone(Sine, f, f, notes.len() as f32 * 0.12, 0.05, 1.6, 0.05, Sfx);
                    }
                }
                // seyirci: ıslık + alkış
                for _ in 0..5 {
                    let at = r(self) * 1.2;
                    let f0 = 1800.0 + r(self) * 900.0;
                    let g = Param::c(0.0001).set(0.0001, at).lin(0.012, at + 0.04).exp(0.0001, at + 0.5);
                    self.push(Voice::new(Amb, at, at + 0.55, g).src(Src::osc(Sine, Param::c(f0).set(f0, at).lin(f0 * 1.35, at + 0.18).lin(f0 * 1.1, at + 0.45))));
                }
                for _ in 0..40 {
                    let (at, f) = (r(self) * 2.2, 1500.0 + r(self) * 1500.0);
                    self.burst(at, 0.03, FT::Bp, f, 1.2, 0.05, Amb);
                }
            }
            "passby" => {
                let side = if amount < 0.0 { -1.0 } else { 1.0 };
                let k = amount.abs().min(1.0);
                let pan = Param::c(side * 0.25).lin(side * 0.9, 0.55);
                let g = Param::c(0.0001).exp(0.2 * k, 0.16).exp(0.0001, 0.7);
                self.push(Voice::new(Sfx, 0.0, 0.75, g).src(Src::noise()).filter(FT::Bp, Param::c(2200.0).exp(420.0, 0.6), 1.1).pan(pan.clone()));
                let og = Param::c(0.0001).exp(0.06 * k, 0.14).exp(0.0001, 0.6);
                self.push(Voice::new(Sfx, 0.0, 0.65, og).src(Src::osc(Saw, Param::c(240.0 + 80.0 * k).exp(140.0, 0.55))).filter(FT::Lp, Param::c(800.0), 0.7).pan(pan));
            }
            "swoosh" => self.nz_env(FT::Bp, Param::c(500.0).exp(3200.0, 0.22), 0.9, 0.06, 0.22, 0.06, Sfx),
            "back" => self.tone(Tri, 700.0, 420.0, 0.0, 0.002, 0.08, 0.09, Sfx),
            "tick" => self.tone(Square, 2200.0, 2200.0, 0.0, 0.001, 0.02, 0.025, Sfx),
            "toggle" => self.tone(Tri, 1200.0, 1600.0, 0.0, 0.002, 0.06, 0.08, Sfx),
            "error" => {
                self.tone(Square, 220.0, 180.0, 0.0, 0.005, 0.15, 0.06, Sfx);
                self.tone(Square, 180.0, 150.0, 0.12, 0.005, 0.2, 0.06, Sfx);
            }
            "levelup" => {
                for (i, f) in [523.0, 659.0, 784.0, 1046.0, 1318.0].iter().enumerate() {
                    self.tone(Tri, *f, *f, i as f32 * 0.06, 0.005, 0.4, 0.08, Sfx);
                }
                self.burst(0.3, 0.6, FT::Hp, 6000.0, 0.5, 0.03, Sfx);
            }
            "gull" => {
                let n = 2 + (r(self) * 3.0) as usize;
                let mut f = Param::c(1500.0);
                let mut g = Param::c(0.0);
                for k in 0..n {
                    let at = k as f32 * 0.22;
                    f = f.set(1500.0, at).lin(2300.0, at + 0.06).lin(1300.0, at + 0.18);
                    g = g.set(0.0001, at).lin(0.03, at + 0.03).lin(0.0001, at + 0.19);
                }
                let p = r(self) * 2.0 - 1.0;
                self.push(Voice::new(Amb, 0.0, n as f32 * 0.22 + 0.1, g).src(Src::osc(Saw, f)).filter(FT::Bp, Param::c(1900.0), 3.0).pan(Param::c(p)));
            }
            "bird" => {
                let n = 3 + (r(self) * 6.0) as usize;
                let base = 2600.0 + r(self) * 2000.0;
                let mut at = 0.0;
                for _ in 0..n {
                    let (f0, f1) = (base * (0.9 + r(self) * 0.3), base * (1.1 + r(self) * 0.4));
                    self.tone(Sine, f0, f1, at, 0.005, 0.05, 0.012, Amb);
                    at += 0.07 + r(self) * 0.05;
                }
            }
            "owl" => {
                self.tone(Sine, 420.0, 380.0, 0.0, 0.05, 0.35, 0.02, Amb);
                self.tone(Sine, 400.0, 360.0, 0.6, 0.05, 0.5, 0.02, Amb);
            }
            "horn" => {
                let f0 = 330.0 + r(self) * 120.0;
                for m in [1.0, 1.26] {
                    let d = 0.3 + r(self) * 0.4;
                    self.tone(Saw, f0 * m, f0 * m, 0.0, 0.02, d, 0.006, Amb);
                }
            }
            "clank" => {
                for fr in [180.0, 470.0, 1210.0] {
                    self.tone(Sine, fr, fr * 0.98, 0.0, 0.001, 0.6, 0.012, Amb);
                }
                self.burst(0.0, 0.1, FT::Bp, 800.0, 2.0, 0.03, Amb);
            }
            "boom" => {
                self.burst(0.0, 0.5, FT::Lp, 400.0, 1.0, 0.4, Amb);
                self.tone(Sine, 60.0, 30.0, 0.0, 0.003, 0.5, 0.3, Amb);
                for _ in 0..16 {
                    let (at, f, p) = (0.25 + r(self) * 0.9, 2500.0 + r(self) * 3000.0, 0.03 + r(self) * 0.04);
                    self.burst(at, 0.02, FT::Hp, f, 1.0, p, Amb);
                }
            }
            "thunder" => {
                let g = Param::c(0.0001).lin(0.5, 0.08).exp(0.15, 0.8).exp(0.0001, 3.4);
                self.push(Voice::new(Amb, 0.0, 3.5, g).src(Src::noise()).filter(FT::Lp, Param::c(900.0).exp(90.0, 3.0), 0.7));
            }
            "blowoff" => {
                if r(self) < 0.45 {
                    let rate = 22.0 + r(self) * 8.0;
                    let mut g = Param::c(0.0);
                    let mut at = 0.0;
                    while at < 0.45 {
                        let pk = 0.22 * amount.min(1.0) * (1.0 - at / 0.5f32).powf(1.5);
                        g = g.set(0.0001, at).lin(pk, at + 0.006).exp(0.0001, at + 0.9 / rate);
                        at += 1.0 / rate;
                    }
                    self.push(Voice::new(Sfx, 0.0, 0.6, g).src(Src::noise()).filter(FT::Bp, Param::c(1400.0), 1.5));
                } else {
                    self.nz_env(FT::Bp, Param::c(3800.0).exp(700.0, 0.5), 2.5, 0.008, 0.5, 0.3 * amount.min(1.0), Sfx);
                    self.nz_env(FT::Hp, Param::c(5000.0), 0.7, 0.003, 0.2, 0.08, Sfx);
                }
            }
            "backfire" => {
                self.nz_env(FT::Lp, Param::c(1100.0), 0.7, 0.001, 0.09, 0.8, Sfx);
                self.tone(Sine, 110.0, 45.0, 0.0, 0.001, 0.12, 0.5, Sfx);
            }
            "impact" => {
                let a = (amount / 12.0).min(1.0);
                self.nz_env(FT::Lp, Param::c(220.0 + a * 500.0), 0.7, 0.002, 0.25 + a * 0.3, 0.25 + a * 0.75, Sfx);
                self.tone(Sine, 90.0, 40.0, 0.0, 0.002, 0.25, 0.4 + a * 0.5, Sfx);
                for fr in [420.0, 1130.0, 2310.0] {
                    let (f, d) = (fr * (0.9 + r(self) * 0.2), 0.25 + r(self) * 0.3);
                    self.tone(Sine, f, f, 0.0, 0.001, d, 0.03 + a * 0.06, Sfx);
                }
                self.nz_env(FT::Hp, Param::c(2500.0), 0.7, 0.001, 0.12, 0.05 + a * 0.2, Sfx);
                if a > 0.45 {
                    self.sfx("crunch", a);
                }
                if a > 0.75 && r(self) < 0.6 {
                    self.sfx("glass", a);
                }
            }
            "scrape" => {
                let f = 2200.0 + r(self) * 1200.0;
                self.nz_env(FT::Bp, Param::c(f), 3.0, 0.01, 0.14, (amount * 0.015).min(0.18), Sfx);
            }
            "shift" => {
                self.nz_env(FT::Bp, Param::c(1400.0), 3.0, 0.001, 0.035, 0.09, Sfx);
                self.tone(Sine, 70.0, 70.0, 0.0, 0.001, 0.07, 0.18, Sfx);
                self.burst(0.012, 0.025, FT::Hp, 3000.0, 1.0, 0.05, Sfx);
                self.tone(Square, 320.0, 260.0, 0.01, 0.001, 0.03, 0.03, Sfx);
            }
            "beep" | "go" => {
                let go = name == "go";
                let f = if go { 1046.0 } else { 523.0 };
                for (w, m, pk) in [(Square, 1.0, 0.11), (Sine, 2.0, 0.06), (Sine, 1.0, 0.12)] {
                    let d = if go { 0.9 } else { 0.3 };
                    let g = Param::c(0.0001).lin(pk, 0.003).exp(0.0001, 0.003 + d);
                    self.push(Voice::new(Sfx, 0.0, 1.0, g).src(Src::osc(w, Param::c(f * m))).filter(FT::Lp, Param::c(2600.0), 0.7));
                }
                if go {
                    self.tone(Saw, 523.0, 523.0, 0.0, 0.01, 0.8, 0.03, Sfx);
                    self.tone(Saw, 784.0, 784.0, 0.0, 0.01, 0.8, 0.025, Sfx);
                }
            }
            "click" | "hover" => {
                let c = name == "click";
                self.tone(Tri, if c { 900.0 } else { 1500.0 }, if c { 500.0 } else { 1300.0 }, 0.0, 0.002, 0.06, if c { 0.12 } else { 0.03 }, Sfx);
            }
            "buy" => {
                for (i, fr) in [660.0, 880.0, 1320.0].iter().enumerate() {
                    self.tone(Tri, *fr, *fr, i as f32 * 0.07, 0.01, 0.24, 0.13, Sfx);
                }
            }
            "combo" => {
                let g = Param::c(0.0001).lin(0.07, 0.005).exp(0.0001, 0.205);
                self.push(Voice::new(Sfx, 0.0, 0.3, g).src(Src::osc(Saw, Param::c(440.0).exp(880.0 + amount * 120.0, 0.15))).filter(FT::Lp, Param::c(2400.0), 0.7));
            }
            "nitroStart" => self.nz_env(FT::Hp, Param::c(300.0).exp(2600.0, 0.35), 0.7, 0.02, 0.45, 0.22, Sfx),
            "whoosh" => self.nz_env(FT::Bp, Param::c(400.0).exp(1600.0, 0.2).exp(300.0, 0.6), 1.2, 0.12, 0.45, (0.08 * amount).min(0.25), Sfx),
            "position" => {
                for (i, fr) in [880.0, 1320.0].iter().enumerate() {
                    let f = if amount > 0.0 { *fr } else { fr * 0.75 };
                    self.tone(Sine, f, f, i as f32 * 0.08, 0.01, 0.19, 0.08, Sfx);
                }
            }
            _ => {}
        }
    }

    // ---------------- müzik sesleri
    fn m_env(peak: f32, a: f32, d: f32, sus: f32, rel: f32, end: f32) -> Param {
        Param::c(0.0001).set(0.0001, 0.0).lin(peak, a).target(peak * sus, a, d).target(0.0001, end, rel)
    }
    fn m_kick(&mut self, v: f32) {
        let f = Param::c(165.0).exp(48.0, 0.09).exp(38.0, 0.35);
        let g = Param::c(0.0001).lin(0.72 * v, 0.003).exp(0.0001, 0.36);
        let mut s = Src::osc(Wave::Sine, f);
        s.clip = true;
        self.push(Voice::new(Bus::MDrums, 0.0, 0.45, g).src(s));
        let g2 = Param::c(0.26 * v).exp(0.0001, 0.012);
        self.push(Voice::new(Bus::MDrums, 0.0, 0.02, g2).src(Src::noise()).filter(FT::Hp, Param::c(3500.0), 0.7));
        // yan zincir pompası
        self.music.duck = Param::c(1.0).set(1.0, 0.0).lin(0.32, 0.008).target(1.0, 0.03, 0.075);
        self.music.duck_t = 0.0;
    }
    fn m_snare(&mut self, v: f32, roll: bool) {
        let g = Param::c(0.0001).lin(0.32 * v, 0.002).exp(0.0001, if roll { 0.09 } else { 0.22 });
        self.push(Voice::new(Bus::MDrums, 0.0, 0.25, g).src(Src::noise()).filter(FT::Bp, Param::c(if roll { 2600.0 } else { 1900.0 }), 0.7).sends(0.0, if roll { 0.0 } else { 1.0 }));
        if !roll {
            let g = Param::c(0.22 * v).exp(0.0001, 0.12);
            self.push(Voice::new(Bus::MDrums, 0.0, 0.14, g).src(Src::osc(Wave::Tri, Param::c(240.0).exp(170.0, 0.08))));
            for k in 0..3 {
                let tk = k as f32 * 0.011;
                let g = Param::c(0.0001).set(0.0001, tk).lin(0.16 * v, tk + 0.001).exp(0.0001, tk + if k == 2 { 0.14 } else { 0.02 });
                self.push(Voice::new(Bus::MDrums, tk, tk + 0.16, g).src(Src::noise()).filter(FT::Bp, Param::c(1200.0), 1.4).sends(0.0, 1.0));
            }
        }
    }
    fn m_hat(&mut self, v: f32, open: bool) {
        let pk = v * 1.6 * (0.85 + self.rng.f() * 0.3);
        let g = Param::c(pk).exp(0.0001, if open { 0.2 } else { 0.045 });
        self.push(Voice::new(Bus::MDrums, 0.0, if open { 0.22 } else { 0.06 }, g).src(Src::noise()).filter(FT::Hp, Param::c(if open { 7000.0 } else { 8500.0 }), 0.7).pan(Param::c(if open { 0.25 } else { -0.15 })));
    }
    fn m_crash(&mut self, v: f32) {
        let g = Param::c(v).exp(0.0001, 2.2);
        self.push(Voice::new(Bus::MDrums, 0.0, 2.3, g).src(Src::noise()).filter(FT::Hp, Param::c(4500.0), 0.7).sends(0.0, 1.0));
    }
    fn m_riser(&mut self, dur: f32) {
        let g = Param::c(0.0001).exp(0.12, dur * 0.95).lin(0.0001, dur + 0.02);
        self.push(Voice::new(Bus::MBus, 0.0, dur + 0.05, g).src(Src::noise()).filter(FT::Bp, Param::c(400.0).exp(7000.0, dur), 3.0).sends(0.0, 1.0));
    }
    fn m_bass(&mut self, m: i32, len: f32, v: f32) {
        let fr = mtof(m as f32);
        let f = Param::c(260.0).lin(1500.0 * v, 0.012).target(300.0, 0.012, 0.07);
        let g = Self::m_env(0.24 * v, 0.004, 0.12, 0.7, 0.03, len);
        let mut vo = Voice::new(Bus::MDuck, 0.0, len + 0.15, g).filter(FT::Lp, f, 5.0);
        for det in [-9.0, 9.0] {
            let mut s = Src::osc(Wave::Saw, Param::c(fr));
            s.detune = det;
            vo = vo.src(s);
        }
        self.push(vo);
        let sg = Self::m_env(0.12 * v, 0.004, 0.2, 0.85, 0.03, len);
        self.push(Voice::new(Bus::MDuck, 0.0, len + 0.2, sg).src(Src::osc(Wave::Sine, Param::c(fr / 2.0))));
    }
    fn m_sub(&mut self, m: i32, len: f32) {
        let g = Self::m_env(0.16, 0.4, 1.0, 1.0, 0.3, len);
        self.push(Voice::new(Bus::MDuck, 0.0, len + 1.5, g).src(Src::osc(Wave::Sine, Param::c(mtof(m as f32) / 2.0))));
    }
    fn m_pad(&mut self, chord: [i32; 3], len: f32, v: f32) {
        for m in chord {
            let fr = mtof(m as f32);
            for k in 0..3 {
                let g = Self::m_env(0.15 * v, 0.35, 1.2, 0.85, 0.3, len - 0.05);
                let mut s = Src::osc(Wave::Saw, Param::c(fr));
                s.detune = (k as f32 - 1.0) * 13.0 + (self.rng.f() - 0.5) * 3.0;
                s.phase = self.rng.f();
                self.push(Voice::new(Bus::MPad, 0.0, len + 1.2, g).src(s).pan(Param::c((k as f32 - 1.0) * 0.6)));
            }
        }
    }
    fn m_pluck(&mut self, m: i32, len: f32, v: f32) {
        let fr = mtof(m as f32);
        let f = Param::c(5200.0).target(700.0, 0.0, 0.06);
        let g = Param::c(0.0001).lin(0.075 * v, 0.003).target(0.0001, 0.01, len * 0.45);
        let mut o1 = Src::osc(Wave::Saw, Param::c(fr));
        o1.detune = -6.0;
        let mut o2 = Src::osc(Wave::Square, Param::c(fr));
        o2.detune = 6.0;
        o2.mul = 0.5;
        self.push(Voice::new(Bus::MArp, 0.0, len * 2.0, g).src(o1).src(o2).filter(FT::Lp, f, 3.0));
    }
    fn m_lead(&mut self, m: i32, len: f32) {
        let fr = mtof(m as f32);
        let f = Param::c(1500.0).lin(6500.0, 0.03).target(3400.0, 0.03, 0.25);
        let g = Self::m_env(0.075, 0.012, 0.3, 0.8, 0.12, len * 0.95);
        let depth = Param::c(0.0).lin(14.0, (len * 0.7).min(0.5));
        let mut vo = Voice::new(Bus::MLead, 0.0, len + 0.7, g).filter(FT::Lp, f, 2.0).sends(1.0, 1.0);
        for k in 0..3 {
            let mut s = Src::osc(Wave::Saw, Param::c(fr));
            s.detune = (k as f32 - 1.0) * 9.0;
            s.vib = Some((5.2, depth.clone()));
            s.phase = self.rng.f();
            vo = vo.src(s);
        }
        let mut sq = Src::osc(Wave::Square, Param::c(fr / 2.0));
        sq.mul = 0.25;
        sq.vib = Some((5.2, depth));
        self.push(vo.src(sq));
    }
    fn m_bell(&mut self, m: i32, len: f32) {
        let fr = mtof(m as f32);
        let g = Param::c(0.0001).lin(0.07, 0.004).target(0.0001, 0.01, (len * 0.6).max(0.2));
        let mut s = Src::osc(Wave::Sine, Param::c(fr));
        s.fm = Some((3.5, Param::c(fr * 2.2).target(fr * 0.2, 0.0, 0.15), 0.0));
        self.push(Voice::new(Bus::MDuck, 0.0, len * 2.0 + 1.0, g).src(s).sends(1.0, 1.0));
    }

    fn music_step(&mut self) {
        let song = &SONGS[self.music.song];
        let s16 = 60.0 / song.bpm / 4.0;
        let (bar, st) = (self.music.bar, self.music.step as usize);
        let mut b = bar;
        let mut sec = ("outro", 0u32, 4u32);
        for (name, n) in PLAN {
            if b < n {
                sec = (name, b, n);
                break;
            }
            b -= n;
        }
        let (sn, si, sl) = sec;
        let part = if sn == "chorus" { song.chorus } else { song.verse };
        let ci = (si % 4) as usize;
        let ch = part.0[ci];
        let root = part.1[ci];
        let last_bar = si == sl - 1;
        let drums = sn == "verse" || sn == "chorus";
        if st == 0 {
            self.music.arp_ft = match sn {
                "chorus" => 6500.0,
                "verse" => 3200.0,
                "intro" => 900.0 + si as f32 * 500.0,
                "break" => 1100.0,
                _ => 1800.0 - si as f32 * 300.0,
            };
            self.music.pad_ft = match sn {
                "chorus" => 3200.0,
                "break" => 900.0 + si as f32 * 700.0,
                _ => 1600.0,
            };
            if si == 0 && (sn == "chorus" || sn == "verse") {
                self.m_crash(if sn == "chorus" { 0.22 } else { 0.14 });
            }
        }
        if drums {
            if st % 4 == 0 {
                self.m_kick(1.0);
            }
            if st == 4 || st == 12 {
                self.m_snare(if sn == "chorus" { 1.0 } else { 0.8 }, false);
            }
            if sn == "chorus" || st % 2 == 0 {
                self.m_hat((if st % 4 == 2 { 0.07 } else { 0.035 }) * if sn == "chorus" { 1.1 } else { 0.9 }, st % 4 == 2 && sn == "chorus");
            }
            if last_bar && st >= 8 {
                self.m_snare(0.35 + (st as f32 - 8.0) * 0.08, true);
            }
        } else if sn == "intro" && si >= 2 {
            if st % 4 == 0 {
                self.m_kick(0.55);
            }
        } else if sn == "outro" && st % 4 == 0 && si < 2 {
            self.m_kick(0.6);
        }
        if last_bar && st == 0 && (sn == "intro" || sn == "break") {
            self.m_riser(s16 * 16.0);
        }
        if sn != "intro" && sn != "break" {
            let off = song.bass_pat[st];
            if off != N {
                let long = song.bass_pat[(st + 1) % 16] == N;
                self.m_bass(root + off, s16 * if long { 1.8 } else { 0.9 }, if sn == "chorus" { 1.0 } else { 0.85 });
            }
        } else if sn == "break" && st == 0 {
            self.m_sub(root, s16 * 15.5);
        }
        if st == 0 {
            self.m_pad(ch, s16 * 16.0, if sn == "break" || sn == "intro" { 1.15 } else { 0.9 });
        }
        let ext = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12];
        if !(sn == "outro" && si >= 2) {
            self.m_pluck(ext[song.arp_pat[st]] + 12, s16 * 0.95, if sn == "chorus" { 0.85 } else { 1.0 });
        }
        if sn == "chorus" {
            for n in song.lead[(si % 8) as usize] {
                if n[0] as usize == st {
                    self.m_lead(n[1], s16 * n[2] as f32);
                }
            }
        } else if sn == "verse" && si >= 4 {
            for n in song.hook[(si % 4) as usize] {
                if n[0] as usize == st {
                    self.m_bell(n[1] + 12, s16 * n[2] as f32);
                }
            }
        }
        // sıradaki adım
        self.music.step += 1;
        if self.music.step >= 16 {
            self.music.step = 0;
            self.music.bar += 1;
            let total: u32 = PLAN.iter().map(|p| p.1).sum();
            if self.music.bar >= total {
                self.music.bar = 0;
                self.music.song = (self.music.song + 1) % SONGS.len();
            }
        }
        self.music.next += s16 as f64;
    }
}

impl AudioSource for Mixer {
    fn render(&mut self, out: &mut [f32], rate: f32) {
        if (rate - self.sr).abs() > 1.0 {
            let (m, e, x, mu, mv) = (self.master, self.engine_vol, self.sfx_vol, self.music.on, self.music.vol);
            *self = Mixer::new(rate);
            self.master = m;
            self.engine_vol = e;
            self.sfx_vol = x;
            self.music.on = mu;
            self.music.vol = mv;
        }
        let frames = out.len() / 2;
        let sr = self.sr;
        let dt = frames as f32 / sr;
        // tamponlar: [sfx, amb, eng, tyre, m_duck, m_drums, m_arp, m_pad, m_lead, m_bus, delay_in, verb_in]
        let nb = 12;
        let mut buf = std::mem::take(&mut self.buf);
        buf.resize(out.len() * nb, 0.0);
        buf.iter_mut().for_each(|x| *x = 0.0);
        let len = out.len();
        let (b_sfx, rest) = buf.split_at_mut(len);
        let (b_amb, rest) = rest.split_at_mut(len);
        let (b_eng, rest) = rest.split_at_mut(len);
        let (b_tyre, rest) = rest.split_at_mut(len);
        let (b_duck, rest) = rest.split_at_mut(len);
        let (b_drums, rest) = rest.split_at_mut(len);
        let (b_arp, rest) = rest.split_at_mut(len);
        let (b_pad, rest) = rest.split_at_mut(len);
        let (b_lead, rest) = rest.split_at_mut(len);
        let (b_mbus, rest) = rest.split_at_mut(len);
        let (b_dly, b_verb) = rest.split_at_mut(len);

        // müzik sıralayıcı: bu tampon içinde başlayan adımlar
        if self.music.on || self.music.g > 0.001 {
            let mut guard = 0;
            while self.music.on && self.music.next < self.time + dt as f64 && guard < 8 {
                // gecikmeli başlat: adımın tampon içindeki konumu
                let delay = ((self.music.next - self.time).max(0.0)) as f32;
                let n0 = self.voices.len();
                self.music_step();
                for v in self.voices[n0..].iter_mut() {
                    v.t = -delay;
                }
                guard += 1;
            }
            if !self.music.on {
                self.music.next = self.time;
            }
        }

        // ---- sesler
        let mut rng = self.rng;
        let inv = 1.0 / sr;
        for v in self.voices.iter_mut() {
            let target: &mut [f32] = match v.bus {
                Bus::Sfx => b_sfx,
                Bus::Amb => b_amb,
                Bus::MDuck => b_duck,
                Bus::MDrums => b_drums,
                Bus::MArp => b_arp,
                Bus::MPad => b_pad,
                Bus::MLead => b_lead,
                Bus::MBus => b_mbus,
            };
            for i in 0..frames {
                let t = v.t;
                v.t += inv;
                if t < v.start {
                    continue;
                }
                if t > v.end {
                    break;
                }
                let mut x = 0.0;
                for s in v.srcs.iter_mut() {
                    if s.wave == Wave::Noise {
                        x += rng.n() * s.mul;
                        continue;
                    }
                    let mut f = s.freq.at(t);
                    let mut cents = s.detune;
                    if let Some((rate, d)) = s.vib.as_mut() {
                        cents += (t * TAU * *rate).sin() * d.at(t);
                    }
                    if cents != 0.0 {
                        f *= 2f32.powf(cents / 1200.0);
                    }
                    if let Some((ratio, idx, mph)) = s.fm.as_mut() {
                        *mph = (*mph + f * *ratio * inv) % 1.0;
                        f += (*mph * TAU).sin() * idx.at(t);
                    }
                    s.phase = (s.phase + f * inv).rem_euclid(1.0);
                    let mut y = wave(s.wave, s.phase, &mut rng);
                    if s.clip {
                        y = (y * 1.6).tanh();
                    }
                    x += y * s.mul;
                }
                if let Some((bq, ft, fp, q)) = v.filt.as_mut() {
                    if v.k % 16 == 0 {
                        bq.set(*ft, fp.at(t), *q, sr);
                    }
                    x = bq.run(x);
                }
                v.k += 1;
                x *= v.gain.at(t);
                let p = v.pan.at(t).clamp(-1.0, 1.0);
                let (gl, gr) = (((1.0 - p) * 0.5).sqrt(), ((1.0 + p) * 0.5).sqrt());
                target[i * 2] += x * gl * std::f32::consts::SQRT_2;
                target[i * 2 + 1] += x * gr * std::f32::consts::SQRT_2;
                if v.sends.0 > 0.0 {
                    b_dly[i * 2] += x * v.sends.0;
                }
                if v.sends.1 > 0.0 {
                    b_verb[i * 2] += x * v.sends.1;
                }
            }
        }
        self.voices.retain(|v| v.t <= v.end);

        // ---- oyuncu aracı
        let mut evs = Vec::new();
        if let Some(c) = self.car.as_mut() {
            c.render(b_tyre, b_eng, sr, &mut rng, &mut evs);
        }
        // ---- rakip motorları
        let mut mono = vec![0.0f32; frames];
        for (e, o, g) in self.others.iter_mut() {
            mono.iter_mut().for_each(|x| *x = 0.0);
            e.rpm = o.rpm * o.pitch;
            e.thr = o.thr;
            e.gain = 1.0;
            e.render(&mut mono, sr);
            let (gl, gr) = (((1.0 - o.pan) * 0.5).sqrt(), ((1.0 + o.pan) * 0.5).sqrt());
            for i in 0..frames {
                *g += (o.gain * 0.7 - *g) * 0.001;
                b_eng[i * 2] += mono[i] * *g * gl;
                b_eng[i * 2 + 1] += mono[i] * *g * gr;
            }
        }
        // ---- ortam
        if let Some(a) = self.amb.as_mut() {
            a.t += dt;
            tgt(&mut a.g, a.gt, dt, 0.5);
            for l in a.loops.iter_mut() {
                if let Some((f0, sw, ft, q)) = l.sweep {
                    l.f.set(ft, f0 + (a.t * TAU * 0.05).sin() * sw, q, sr);
                }
            }
            for i in 0..frames {
                let tt = a.t + i as f32 * inv;
                let mut x = 0.0;
                for l in a.loops.iter_mut() {
                    let g = (l.g + (tt * TAU * l.lfo_f).sin() * l.lfo_a).max(0.0);
                    x += l.f.run(rng.n()) * g;
                }
                if let Some((ph, f)) = a.hum.as_mut() {
                    *ph = (*ph + 50.0 * inv) % 1.0;
                    x += f.run(2.0 * *ph - 1.0) * 0.025;
                }
                b_amb[i * 2] += x * a.g;
                b_amb[i * 2 + 1] += x * a.g;
            }
            a.next_ev -= dt;
            if a.next_ev <= 0.0 {
                let r = rng.f();
                let (th, night, rain) = (a.theme.clone(), a.night, a.rain);
                a.next_ev = match th.as_str() {
                    "monaco" => {
                        evs.push(("gull", 1.0));
                        4.0 + r * 7.0
                    }
                    "forest" => {
                        if !night && !rain {
                            evs.push(("bird", 1.0));
                        } else if night {
                            evs.push(("owl", 1.0));
                        }
                        1.5 + r * 4.0
                    }
                    "city" | "tokyo" => {
                        evs.push(("horn", 1.0));
                        8.0 + r * 12.0
                    }
                    "industrial" => {
                        evs.push(("clank", 1.0));
                        5.0 + r * 8.0
                    }
                    _ => 10.0,
                };
                if rain && rng.f() < 0.25 {
                    evs.push(("thunder", 1.0));
                }
            }
        }
        self.rng = rng;
        for (n, a) in evs {
            if n == "catch" {
                self.events.push((n, a));
            }
            self.sfx(n, a);
        }

        // ---- müzik kanalı
        let m = &mut self.music;
        let want = if m.on { m.vol * 0.6 } else { 0.0 };
        let mut mus = vec![0.0f32; len];
        if m.g > 0.0005 || want > 0.0 {
            tgt(&mut m.arp_fc, m.arp_ft, dt, 0.4);
            tgt(&mut m.pad_fc, m.pad_ft, dt, 0.8);
            m.arp_f.set(FT::Lp, m.arp_fc, 1.2, sr);
            m.pad_f.set(FT::Lp, m.pad_fc, 0.7, sr);
            let dlen = m.dl.len();
            let dly = ((60.0 / SONGS[m.song].bpm * 0.75) * sr) as usize % dlen.max(1);
            let hl = m.haas.len();
            for i in 0..frames {
                m.duck_t += inv;
                let duck = m.duck.at(m.duck_t);
                let (l, r) = (i * 2, i * 2 + 1);
                // pad + arp filtreleri (stereo → tek filtre, ortak)
                let pad = m.pad_f.run((b_pad[l] + b_pad[r]) * 0.5) * 0.09;
                let arp = m.arp_f.run((b_arp[l] + b_arp[r]) * 0.5);
                let lead_m = m.lead_eq.run((b_lead[l] + b_lead[r]) * 0.5);
                // lead Haas genişliği
                let hd = m.haas[m.hi];
                m.haas[m.hi] = lead_m;
                m.hi = (m.hi + 1) % hl;
                // ping-pong yankı
                let din = m.dlp.run(b_dly[l] + arp * 1.0 + lead_m);
                let ri = (m.di + dlen - dly.max(1)) % dlen;
                let (ol, or) = (m.dl[ri], m.dr[ri]);
                m.dl[m.di] = din + or * 0.38;
                m.dr[m.di] = ol * 0.38;
                m.di = (m.di + 1) % dlen;
                let vin = b_verb[l] + pad + lead_m;
                let (vl, vr) = (m.verb[0].run(vin) * 0.32, m.verb[1].run(vin) * 0.32);
                let dl = (ol * 0.15 + or * 0.85) * 0.42;
                let dr = (ol * 0.85 + or * 0.15) * 0.42;
                let duckl = b_duck[l] + pad * 0.8 + arp + lead_m + dl + vl;
                let duckr = b_duck[r] + pad * 1.2 * 0.83 + arp + hd + dr + vr;
                let mut ml = duckl * duck + b_drums[l] * 0.9 + b_mbus[l];
                let mut mr = duckr * duck + b_drums[r] * 0.9 + b_mbus[r];
                ml = m.hs[0].run(m.ls[0].run(m.hp[0].run(ml)));
                mr = m.hs[1].run(m.ls[1].run(m.hp[1].run(mr)));
                tgt(&mut m.g, want, inv, if m.on { 0.6 } else { 0.35 });
                mus[l] = (ml * 0.7).tanh() * m.g;
                mus[r] = (mr * 0.7).tanh() * m.g;
            }
        } else {
            m.duck_t += dt;
        }

        // ---- son karışım
        let gate_t = if self.paused { 0.0 } else { 1.0 };
        let amb_g = 0.6 * self.sfx_vol;
        for i in 0..frames {
            self.gate += (gate_t - self.gate) * if self.paused { 0.002 } else { 0.0004 };
            for c in 0..2 {
                let k = i * 2 + c;
                let game = b_eng[k] * self.engine_vol + b_amb[k] * amb_g + b_tyre[k] * self.sfx_vol;
                let x = (b_sfx[k] * self.sfx_vol + game * self.gate) * self.master + mus[k];
                // kompresör + yumuşak kırpıcı
                let a = x.abs();
                let want = if a > 0.6 { 0.6 / a } else { 1.0 };
                self.lim_g += (want - self.lim_g) * if want < self.lim_g { 0.05 } else { 0.0003 };
                let y = x * self.lim_g;
                out[k] += (y * 1.15).tanh() / 1.15f32.tanh() * 0.9;
            }
        }
        self.time += dt as f64;
        self.buf = buf;
    }
}
