// ============================================================
//  Apex Racing — yapay zekâ sürücü + öğrenen beyin (js/ai.js'in karşılığı)
// ============================================================
use crate::physics::{Model, Vehicle};
use crate::track::{Track, TrackInfo};
use glam::Vec3;
use serde_json::{json, Value};

pub const AI_NAMES: [&str; 10] = ["Kaan \"Volt\" Er", "Mira Sato", "Deniz Kaya", "Lukas Brandt", "Ece Yıldız", "Rafael Costa", "Aras Demir", "Nora Lind", "Selin Ak", "Jax Moreno"];

const SEG: usize = 24;

/// küçük, tekrarlanabilir rastgele sayı üreteci
pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
    pub fn seeded() -> Self {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(7);
        Self(t | 1)
    }
}

/// Pist bölümü başına viraj cesareti; temiz geçişte artar, hatada azalır, kayıtta saklanır
pub struct AiBrain {
    pub k: Vec<f32>,
    pub exp: f32,
    obs_seg: i64,
    obs_need: f32,
    obs_bad: bool,
}

impl AiBrain {
    pub fn new(tr: &Track, data: &Value) -> Self {
        let n = tr.n.div_ceil(SEG);
        let mut k = vec![1.0; n];
        let mut exp = 0.0;
        if let Some(a) = data["k"].as_array() {
            if a.len() == n {
                for (i, x) in a.iter().enumerate() {
                    k[i] = (x.as_f64().unwrap_or(1.0) as f32).clamp(0.86, 1.14);
                }
                exp = (data["exp"].as_f64().unwrap_or(0.0) as f32).max(0.0);
            }
        }
        Self { k, exp, obs_seg: -1, obs_need: 0.0, obs_bad: false }
    }
    pub fn seg(&self, i: usize) -> usize {
        (i / SEG) % self.k.len()
    }
    pub fn k_at(&self, i: usize) -> f32 {
        self.k[self.seg(i)]
    }
    pub fn bump(&mut self, seg: usize, d: f32) {
        self.k[seg] = (self.k[seg] + d).clamp(0.86, 1.14);
    }
    /// oyuncuyu izle: virajı bizden hızlı ve temiz geçtiyse örnek al
    pub fn observe(&mut self, tr: &Track, v: &Vehicle) {
        let Some(info) = v.track_info else { return };
        let sg = self.seg(info.i) as i64;
        if sg != self.obs_seg {
            if self.obs_seg >= 0 {
                let os = self.obs_seg as usize;
                if !self.obs_bad && self.obs_need > self.k[os] + 0.015 {
                    let d = ((self.obs_need.min(1.14) - self.k[os]) * 0.3).min(0.03);
                    self.bump(os, d);
                }
            }
            self.obs_seg = sg;
            self.obs_need = 0.0;
            self.obs_bad = false;
        }
        let k = tr.curv[info.i].abs();
        if info.lat.abs() > tr.half + 0.4 || v.drift_angle.abs() > 0.3 || v.wall_hit_cooldown > 0.0 {
            self.obs_bad = true;
        }
        if k > 1.0 / 220.0 && v.speed > 8.0 {
            self.obs_need = self.obs_need.max(v.speed * v.speed * k / (9.81 * 1.36 * 1.22 * 0.99 * 1.1));
        }
    }
    pub fn to_json(&self) -> Value {
        json!({ "k": self.k.iter().map(|x| (x * 1000.0).round() / 1000.0).collect::<Vec<_>>(), "exp": (self.exp * 100.0).round() / 100.0 })
    }
}

/// diğer araçların bu karedeki görüntüsü
#[derive(Clone, Copy)]
pub struct CarSnap {
    pub pos: Vec3,
    pub vel: Vec3,
    pub info: Option<TrackInfo>,
    pub is_player: bool,
}

pub struct AiDriver {
    pub skill: f32,
    lane: f32,
    stuck_t: f32,
    reverse_t: f32,
    stuck_count: f32,
    wobble: f32,
    seg_now: i64,
    seg_bad: bool,
    t: f32,
    side_avoid: f32,
    pass: Option<(f32, f32)>, // (taraf, zaman)
    defending: bool,
    lat_cur: Option<f32>,
    in_corner: bool,
    mistake: f32,
    mistake_k: f32,
    rng: Rng,
}

fn fwd_right(v: &Vehicle) -> (Vec3, Vec3) {
    let mut f = v.quat * Vec3::Z;
    f.y = 0.0;
    let f = f.normalize_or_zero();
    (f, Vec3::new(-f.z, 0.0, f.x))
}

/// viraj güvenli hızı (yardım ve yapay zekâ ortak) — ai.js targetSpeed
pub fn target_speed(v: &Vehicle, tr: &Track, skill: f32, brain: Option<&AiBrain>, idx: usize, speed: f32) -> f32 {
    let s = &v.spec;
    let wet = v.wet > 0.0;
    let mu_g = 9.81 * if v.assist.model == Model::Arcade { 1.36 } else { 1.0 } * s.mu * (0.86 + 0.14 * skill) * if wet { 0.8 } else { 1.0 };
    let decel = 7.6 * skill * if wet { 0.78 } else { 1.0 } * (1.0 + brain.map(|b| (b.exp * 0.004).min(0.06)).unwrap_or(0.0));
    let look = (speed * speed / (2.0 * decel) + 40.0).min(260.0);
    let mut tgt: f32 = if s.unlimited { 200.0 } else { 120.0 };
    let mut d = 0.0;
    while d < look {
        let i = (idx + (d / tr.step).round() as usize) % tr.n;
        let k = tr.curv[i].abs() + 1e-5;
        let down = 1.0 + s.cl_a * 0.05 * (speed / 50.0).min(1.0) * 4.0;
        let vmax = (mu_g * brain.map(|b| b.k_at(i)).unwrap_or(1.0) * down / k).sqrt();
        let allowed = (vmax * vmax + 2.0 * decel * d).sqrt();
        tgt = tgt.min(allowed);
        d += tr.step * 3.0;
    }
    tgt * (0.92 + 0.1 * skill)
}

impl AiDriver {
    pub fn new(skill: f32, lane: f32, seed: u32) -> Self {
        Self {
            skill,
            lane,
            stuck_t: 0.0,
            reverse_t: 0.0,
            stuck_count: 0.0,
            wobble: seed as f32 * 2.399,
            seg_now: -1,
            seg_bad: false,
            t: 0.0,
            side_avoid: 0.0,
            pass: None,
            defending: false,
            lat_cur: None,
            in_corner: false,
            mistake: 0.0,
            mistake_k: 1.0,
            rng: Rng(0x9E3779B97F4A7C15 ^ (seed as u64 + 1).wrapping_mul(0x2545F4914F6CDD1D)),
        }
    }

    pub fn update(&mut self, dt: f32, v: &mut Vehicle, me: usize, cars: &[CarSnap], tr: &Track, mut brain: Option<&mut AiBrain>, racing: bool) {
        if !racing {
            v.controls.throttle = 0.0;
            v.controls.brake = 1.0;
            v.controls.steer = 0.0;
            return;
        }
        let info = v.track_info.unwrap_or_else(|| tr.nearest(v.pos.x, v.pos.z, v.track_idx));
        let idx = info.i;
        let speed = v.speed;
        let (f, r) = fwd_right(v);
        let n = tr.n;

        // ---- trafik
        let my_lat = info.lat;
        let mut ahead: Option<usize> = None;
        let mut ahead_f = 99.0;
        for (k, o) in cars.iter().enumerate() {
            if k == me {
                continue;
            }
            let d = o.pos - v.pos;
            let fw = d.x * f.x + d.z * f.z;
            let lat = d.x * r.x + d.z * r.z;
            if fw > 0.0 && fw < 32.0 && lat.abs() < 2.6 && fw < ahead_f {
                ahead = Some(k);
                ahead_f = fw;
            }
            if fw.abs() < 5.5 && lat.abs() < 2.7 {
                self.side_avoid -= (if lat == 0.0 { 1.0 } else { lat.signum() }) * (2.7 - lat.abs()) * 0.9;
            }
        }
        self.t += dt;
        let half = tr.half - 1.6;
        let mut desired = tr.line[(idx + ((6.0 + speed * 0.42) / tr.step).round() as usize) % n] * 0.85 + self.lane * 1.2;
        let mut slow: f32 = 1.0;
        let my_tgt_now = target_speed(v, tr, self.skill, brain.as_deref(), idx, speed);
        if let Some(a) = ahead {
            let o = &cars[a];
            let o_speed = o.vel.dot(f);
            let closing = speed - o_speed;
            let o_info = o.info.unwrap_or_else(|| tr.nearest(o.pos.x, o.pos.z, Some(idx)));
            if (my_tgt_now > o_speed + 1.5 || closing > 1.5) && ahead_f < 26.0 {
                if self.pass.map(|p| self.t - p.1 > 4.0).unwrap_or(true) {
                    let room_r = tr.half - o_info.lat;
                    let room_l = tr.half + o_info.lat;
                    let upcoming = tr.line[(idx + 40) % n];
                    let mut side = if room_r > room_l { 1.0 } else { -1.0 };
                    if upcoming.abs() > 2.0 && (room_r - room_l).abs() < 4.0 {
                        side = upcoming.signum();
                    }
                    self.pass = Some((side, self.t));
                }
                desired = o_info.lat + self.pass.unwrap().0 * 3.3;
                if ahead_f < 9.0 && (my_lat - o_info.lat).abs() < 2.2 && closing > 0.5 {
                    slow = slow.min(0.9);
                }
            }
        } else if self.pass.map(|p| self.t - p.1 > 2.5).unwrap_or(false) {
            self.pass = None;
        }
        // ---- savunma
        self.defending = false;
        if ahead.is_none() && speed > 12.0 {
            let mut th: Option<usize> = None;
            let mut th_f = -99.0;
            for (k, o) in cars.iter().enumerate() {
                if k == me {
                    continue;
                }
                let d = o.pos - v.pos;
                let fw = d.x * f.x + d.z * f.z;
                let lat = d.x * r.x + d.z * r.z;
                if fw < -1.0 && fw > -30.0 && lat.abs() < 8.0 && fw > th_f {
                    let closing = o.vel.dot(f) - speed;
                    if closing > 0.3 || fw > -12.0 {
                        th = Some(k);
                        th_f = fw;
                    }
                }
            }
            if let Some(k) = th {
                let o = &cars[k];
                let exp = brain.as_ref().map(|b| b.exp).unwrap_or(0.0);
                let agg = (if o.is_player { 0.55 + (self.skill - 0.78).max(0.0) * 2.2 } else { 0.3 }) * (0.85 + exp * 0.01).min(1.0);
                let ti = o.info.unwrap_or_else(|| tr.nearest(o.pos.x, o.pos.z, Some(idx)));
                let ds = o.pos - v.pos;
                let side_lat = ds.x * r.x + ds.z * r.z;
                if th_f > -4.8 && side_lat.abs() < 3.2 {
                    desired = my_lat;
                } else {
                    let i0 = ti.i;
                    let lat_vel = o.vel.x * -tr.tz[i0] + o.vel.z * tr.tx[i0];
                    let closing = (o.vel.dot(f) - speed).max(0.5);
                    let t_reach = (-th_f / closing).clamp(0.25, 0.9);
                    let mut cover = ti.lat + lat_vel * t_reach;
                    let upc = tr.line[(idx + (45.0 / tr.step).round() as usize) % n];
                    if tr.curb[(idx + (40.0 / tr.step).round() as usize) % n] && upc.abs() > 1.5 && th_f > -20.0 {
                        cover = upc.signum() * (tr.half - 1.8);
                    }
                    let w = ((30.0 + th_f) / 16.0).min(1.0) * agg.min(1.0);
                    desired += (cover - desired) * w;
                    self.defending = w > 0.3;
                }
            }
        }
        if self.side_avoid != 0.0 {
            desired = my_lat + self.side_avoid;
            self.side_avoid *= 0.5;
            if self.side_avoid.abs() < 0.05 {
                self.side_avoid = 0.0;
            }
        }
        desired = desired.clamp(-half, half);
        let off = my_lat.abs() - tr.half;
        if off > 0.5 {
            desired = my_lat.signum() * (tr.half - 2.5);
            slow = slow.min(1.0 - (off * 0.08).min(0.35));
        }
        let lc = self.lat_cur.get_or_insert(my_lat);
        let rate = if self.pass.is_some() { 1.6 } else if self.defending { 2.1 } else { 0.9 };
        *lc += (desired - *lc) * (dt * rate).min(1.0);
        let lat = *lc;

        // ---- hata (geç fren / geniş çıkış)
        let corner_now = tr.curb[(idx + 20) % n];
        if corner_now && !self.in_corner {
            self.in_corner = true;
            let exp = brain.as_ref().map(|b| b.exp);
            let pm = (0.95 - self.skill).max(0.0) * 0.6 * exp.map(|e| (1.0 - e * 0.03).max(0.4)).unwrap_or(1.0);
            if self.rng.next() < pm {
                self.mistake = 2.5 + self.rng.next() * 2.0;
                self.mistake_k = 1.05 + self.rng.next() * 0.05;
            }
        } else if !corner_now {
            self.in_corner = false;
        }
        if self.mistake > 0.0 {
            self.mistake -= dt;
        } else {
            self.mistake_k = 1.0;
        }

        // ---- saf takip
        let ld = 6.0 + speed * 0.42;
        let ti = (idx + (ld / tr.step).round() as usize) % n;
        let (px, pz, _) = tr.point_at(ti as isize, lat);
        let (dx, dz) = (px - v.pos.x, pz - v.pos.z);
        let fw = dx * f.x + dz * f.z;
        let rt = dx * -f.z + dz * f.x;
        let alpha = (-rt).atan2(fw.max(0.1));
        let delta = (2.0 * v.spec.wheelbase * alpha.sin() / ld).atan();
        let max_steer = v.spec.steer.to_radians();
        let mut steer = -delta / max_steer;
        if self.mistake > 0.0 {
            steer += (self.t * 7.0).sin() * 0.04;
        }
        let mut tgt = my_tgt_now * slow * if self.mistake > 0.0 { self.mistake_k } else { 1.0 };
        tgt *= 0.985 + (self.t * 0.3 + self.wobble).sin() * 0.01;
        let err = tgt - speed;
        let (mut thr, mut brk) = (0.0, 0.0);
        if err > 0.0 {
            thr = (0.35 + err * 0.25).min(1.0);
        } else if err < -0.8 {
            brk = (0.15 - err * 0.3).min(1.0);
        } else {
            thr = 0.25;
        }
        if v.drift_angle.abs() > 0.35 {
            thr *= 0.5;
        }
        // ---- sıkışma kurtarma
        if speed < 1.5 && self.reverse_t <= 0.0 {
            self.stuck_t += dt;
            if self.stuck_t > 2.2 {
                self.reverse_t = 1.4;
                self.stuck_t = 0.0;
            }
        } else if speed > 3.0 {
            self.stuck_t = 0.0;
        }
        let c = &mut v.controls;
        if self.reverse_t > 0.0 {
            self.reverse_t -= dt;
            c.throttle = 0.0;
            c.brake = 1.0;
            c.steer = -(if steer == 0.0 { 1.0 } else { steer.signum() });
            c.handbrake = 0.0;
            c.nitro = false;
            self.stuck_count += dt;
            return;
        }
        c.steer = steer.clamp(-1.0, 1.0);
        c.analog = true;
        c.throttle = thr;
        c.brake = brk;
        c.handbrake = 0.0;
        let straight = tr.curv[(idx + 20) % n].abs() < 0.002 && tr.curv[(idx + 40) % n].abs() < 0.002;
        c.nitro = straight && err > 12.0 && self.skill > 0.85 && speed > 20.0;
        if v.gear < 0 && speed < 2.0 {
            v.gear = 1;
        }
        // ---- öğren
        if let Some(b) = brain.as_deref_mut() {
            let sg = b.seg(info.i) as i64;
            if info.lat.abs() > tr.half + 0.8 || v.drift_angle.abs() > 0.45 {
                self.seg_bad = true;
            }
            if sg != self.seg_now {
                if self.seg_now >= 0 && v.speed > 10.0 {
                    b.bump(self.seg_now as usize, if self.seg_bad { -0.025 } else { 0.004 });
                }
                self.seg_now = sg;
                self.seg_bad = false;
            }
        }
    }

    pub fn on_wall(&mut self, impact: f32, brain: Option<&mut AiBrain>) {
        if impact > 4.0 {
            if let Some(b) = brain {
                self.seg_bad = true;
                if self.seg_now >= 0 {
                    b.bump(self.seg_now as usize, -0.03);
                }
            }
        }
    }

    pub fn needs_respawn(&mut self, v: &Vehicle) -> bool {
        if self.stuck_count > 5.0 {
            self.stuck_count = 0.0;
            return true;
        }
        let up = v.quat * Vec3::Y;
        up.y < 0.2 && v.speed < 2.0
    }
}
