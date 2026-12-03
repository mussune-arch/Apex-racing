// ============================================================
//  Apex Racing — araç fiziği (js/physics.js'in birebir karşılığı)
//  Gövde ekseni: x = sol, y = yukarı, z = ileri. Orijin = ağırlık merkezi.
// ============================================================
use crate::data::{torque_shape, Drive, Spec};
use crate::track::{surf, SurfKind, Track, TrackInfo};
use glam::{Quat, Vec3};

const G: f32 = 9.81;

fn pacejka_c(tail: f32) -> f32 {
    2.0 - 2.0 * tail.clamp(0.5, 0.97).asin() / std::f32::consts::PI
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Model {
    Arcade,
    Sim,
    Drift,
}

#[derive(Clone, Copy, Debug)]
pub struct Assist {
    pub abs: bool,
    pub tcs: bool,
    pub drift: f32,
    pub auto: bool,
    pub model: Model,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Controls {
    pub throttle: f32,
    pub brake: f32,
    pub steer: f32,
    pub handbrake: f32,
    pub nitro: bool,
    pub shift_up: bool,
    pub shift_down: bool,
    pub analog: bool,
}

#[derive(Clone, Debug)]
pub struct Wheel {
    pub i: usize,
    pub front: bool,
    pub left: bool,
    pub driven: bool,
    pub hp: Vec3,
    pub rest_len: f32,
    pub max_comp: f32,
    pub k: f32,
    pub c: f32,
    pub arb: f32,
    pub r: f32,
    pub iw: f32,
    pub comp: f32,
    pub comp_vel: f32,
    pub fz: f32,
    pub static_load: f32,
    pub omega: f32,
    pub rot: f32,
    pub contact: bool,
    pub slip_ratio: f32,
    pub slip_angle: f32,
    pub slip_vel: f32,
    pub fx: f32,
    pub fy: f32,
    pub lat_grip: f32,
    pub long_grip: f32,
    pub peak_sa: f32,
    pub peak_sr: f32,
    pub toe: f32,
    pub surface: SurfKind,
    pub world_pos: Vec3,
    pub hp_world: Vec3,
    pub len: f32,
    pub heat: f32,
}

#[derive(Clone, Copy, Debug)]
pub enum Event {
    Shift(i32),
    Wall(f32, Vec3),
    Scrape(f32),
}

pub struct Vehicle {
    pub spec: Spec,
    pub pos: Vec3,
    pub quat: Quat,
    pub vel: Vec3,
    pub ang_vel: Vec3,
    force: Vec3,
    torque: Vec3,
    pub controls: Controls,
    pub assist: Assist,
    pub track_idx: Option<usize>,
    pub track_info: Option<TrackInfo>,
    pub wet: f32,
    pub mass: f32,
    inv_mass: f32,
    pub inertia: Vec3,
    inv_inertia: Vec3,
    pub axle_z: [f32; 2],
    tire_c: f32,
    tire_b: f32,
    tire_cx: f32,
    tire_bx: f32,
    pub wheels: Vec<Wheel>,
    driven_count: usize,
    pub gear: i32,
    pub gear_count: i32,
    pub rpm: f32,
    shift_timer: f32,
    shift_cooldown: f32,
    pub turbo: f32,
    pub nitro: f32,
    pub nitro_active: bool,
    pub steer_angle: f32,
    pub rev_limiter: bool,
    reverse_timer: f32,
    clutch_engaged: bool,
    tcs_cut: f32,
    pub wall_hit_cooldown: f32,
    pub air_time: f32,
    pub speed: f32,
    pub speed_long: f32,
    pub drift_angle: f32,
    pub grounded: u32,
    pub max_slip: f32,
    esc_cut: f32,
    od_k: f32,
    drive_torque: f32,
    pub throttle_eff: f32,
    pub engine_load: f32,
    pub hold: bool,
    pub draft: f32,
    dt: f32,
    pub events: Vec<Event>,
}

impl Vehicle {
    pub fn new(spec: Spec) -> Self {
        let mut v = Self {
            spec: spec.clone(),
            pos: Vec3::ZERO,
            quat: Quat::IDENTITY,
            vel: Vec3::ZERO,
            ang_vel: Vec3::ZERO,
            force: Vec3::ZERO,
            torque: Vec3::ZERO,
            controls: Controls::default(),
            assist: Assist { abs: true, tcs: true, drift: 0.0, auto: true, model: Model::Arcade },
            track_idx: None,
            track_info: None,
            wet: 0.0,
            mass: 0.0,
            inv_mass: 0.0,
            inertia: Vec3::ONE,
            inv_inertia: Vec3::ONE,
            axle_z: [0.0; 2],
            tire_c: 0.0,
            tire_b: 0.0,
            tire_cx: 0.0,
            tire_bx: 0.0,
            wheels: Vec::new(),
            driven_count: 2,
            gear: 1,
            gear_count: 6,
            rpm: 0.0,
            shift_timer: 0.0,
            shift_cooldown: 0.0,
            turbo: 0.0,
            nitro: 0.0,
            nitro_active: false,
            steer_angle: 0.0,
            rev_limiter: false,
            reverse_timer: 0.0,
            clutch_engaged: false,
            tcs_cut: 1.0,
            wall_hit_cooldown: 0.0,
            air_time: 0.0,
            speed: 0.0,
            speed_long: 0.0,
            drift_angle: 0.0,
            grounded: 4,
            max_slip: 0.0,
            esc_cut: 1.0,
            od_k: 1.0,
            drive_torque: 0.0,
            throttle_eff: 0.0,
            engine_load: 0.0,
            hold: false,
            draft: 0.0,
            dt: 1.0 / 300.0,
            events: Vec::new(),
        };
        v.set_spec(spec);
        v.reset();
        v
    }

    pub fn set_spec(&mut self, s: Spec) {
        self.mass = s.mass;
        self.inv_mass = 1.0 / s.mass;
        let k = 0.95;
        self.inertia = Vec3::new(s.mass / 12.0 * (s.l * s.l + s.h * s.h) * k, s.mass / 12.0 * (s.l * s.l + s.w * s.w) * k, s.mass / 12.0 * (s.w * s.w + s.h * s.h) * k);
        self.inv_inertia = Vec3::ONE / self.inertia;
        let fw = s.front_weight;
        let zf = s.wheelbase * (1.0 - fw);
        let zr = -s.wheelbase * fw;
        self.axle_z = [zf, zr];
        let rest_len: f32 = 0.32;
        self.tire_c = pacejka_c(s.tail);
        self.tire_b = (std::f32::consts::PI / (2.0 * self.tire_c)).tan();
        self.tire_cx = pacejka_c((s.tail + 0.14).min(0.95));
        self.tire_bx = (std::f32::consts::PI / (2.0 * self.tire_cx)).tan();
        let old = std::mem::take(&mut self.wheels);
        for i in 0..4 {
            let front = i < 2;
            let left = i % 2 == 0;
            let k = if front { s.spring_f } else { s.spring_r };
            let load = s.mass * G * (if front { fw } else { 1.0 - fw }) / 2.0;
            let sag = (rest_len * 0.6).min(load / k);
            let ride = if front { s.ride_f } else { s.ride_r };
            let hp = Vec3::new((if left { 1.0 } else { -1.0 }) * s.track / 2.0, s.wheel_r - (s.cg_h + ride) + rest_len - sag, if front { zf } else { zr });
            let driven = s.drive == Drive::Awd || if s.drive == Drive::Rwd { !front } else { front };
            let press = if front { s.press_f } else { s.press_r };
            let camber = if front { s.camber_f } else { s.camber_r };
            let ca = camber.abs();
            let camber_lat = 1.0 + 0.035 * ca.min(3.0) - 0.045 * (ca - 3.0).max(0.0);
            let camber_long = 1.0 - 0.018 * ca;
            let press_grip = 1.0 - 0.0018 * (press - 31.0) * (press - 31.0);
            let mut w = Wheel {
                i,
                front,
                left,
                driven,
                hp,
                rest_len,
                max_comp: rest_len - 0.03,
                k,
                c: if front { s.damper_f } else { s.damper_r },
                arb: if front { s.arb_f } else { s.arb_r },
                r: s.wheel_r,
                iw: if front { 0.95 } else { 1.1 },
                comp: sag,
                comp_vel: 0.0,
                fz: load,
                static_load: load,
                omega: 0.0,
                rot: 0.0,
                contact: true,
                slip_ratio: 0.0,
                slip_angle: 0.0,
                slip_vel: 0.0,
                fx: 0.0,
                fy: 0.0,
                lat_grip: camber_lat * press_grip * if front { 1.0 } else { 1.06 },
                long_grip: camber_long * press_grip,
                peak_sa: 0.13 + (31.0 - press) * 0.002 + if s.drift_tire { 0.04 } else { 0.0 },
                peak_sr: if s.drift_tire { 0.13 } else { 0.1 },
                toe: if front { 0.0 } else { s.toe_r.to_radians() * if left { -1.0 } else { 1.0 } },
                surface: SurfKind::Asphalt,
                world_pos: Vec3::ZERO,
                hp_world: Vec3::ZERO,
                len: rest_len - sag,
                heat: 0.0,
            };
            if let Some(o) = old.get(i) {
                w.omega = o.omega;
                w.rot = o.rot;
            }
            self.wheels.push(w);
        }
        self.driven_count = self.wheels.iter().filter(|w| w.driven).count();
        if self.nitro > s.nitro_cap {
            self.nitro = s.nitro_cap;
        }
        self.gear_count = s.gears.len() as i32;
        self.spec = s;
    }

    pub fn reset(&mut self) {
        self.vel = Vec3::ZERO;
        self.ang_vel = Vec3::ZERO;
        self.gear = 1;
        self.rpm = self.spec.idle;
        self.shift_timer = 0.0;
        self.shift_cooldown = 0.0;
        self.turbo = 0.0;
        self.nitro = self.spec.nitro_cap;
        self.nitro_active = false;
        self.steer_angle = 0.0;
        self.rev_limiter = false;
        self.reverse_timer = 0.0;
        self.clutch_engaged = false;
        self.tcs_cut = 1.0;
        self.wall_hit_cooldown = 0.0;
        self.air_time = 0.0;
        self.speed = 0.0;
        self.speed_long = 0.0;
        self.drift_angle = 0.0;
        for w in self.wheels.iter_mut() {
            w.omega = 0.0;
            w.comp = w.static_load / w.k;
            w.comp_vel = 0.0;
        }
    }

    pub fn place_at(&mut self, x: f32, z: f32, heading: f32) {
        self.pos = Vec3::new(x, self.spec.cg_h + 0.02, z);
        self.quat = Quat::from_axis_angle(Vec3::Y, heading);
        self.reset();
    }

    pub fn gear_ratio(&self) -> f32 {
        let s = &self.spec;
        if self.gear > 0 {
            return s.gears[(self.gear - 1) as usize] * s.final_drive * if self.gear == self.gear_count { self.od_k } else { 1.0 };
        }
        if self.gear < 0 {
            return -3.1 * s.final_drive;
        }
        0.0
    }

    fn engine_torque(&self, rpm: f32) -> f32 {
        let s = &self.spec;
        s.peak_torque * torque_shape(rpm, s.peak_rpm, s.redline, s.ev) * (1.0 + self.turbo)
    }

    fn shift(&mut self, dir: i32) {
        let ng = self.gear + dir;
        if ng > self.gear_count || ng < -1 {
            return;
        }
        if self.shift_timer > 0.0 {
            return;
        }
        if dir < 0 && self.gear == 1 && self.speed_long > 2.0 {
            return;
        }
        if dir > 0 && self.gear == -1 && self.speed_long < -2.0 {
            return;
        }
        self.gear = ng;
        self.shift_timer = self.spec.shift_time;
        self.shift_cooldown = 0.6;
        self.events.push(Event::Shift(dir));
    }

    pub fn fwd(&self) -> Vec3 {
        self.quat * Vec3::Z
    }

    /// Ana fizik adımı
    pub fn step(&mut self, dt: f32, track: Option<&Track>) {
        self.dt = dt;
        let q = self.quat;
        let fwd = q * Vec3::Z;
        let up = q * Vec3::Y;
        let left = q * Vec3::X;
        let right = -left;
        let speed = self.vel.length();
        self.speed = speed;
        self.speed_long = self.vel.dot(fwd);
        let c = self.controls;
        let m = self.mass;

        if let Some(tr) = track {
            let inf = tr.nearest(self.pos.x, self.pos.z, self.track_idx);
            self.track_idx = Some(inf.i);
            self.track_info = Some(inf);
        }

        // -------- direksiyon
        let s = self.spec.clone();
        let max_steer = s.steer.to_radians();
        let mut target = c.steer * max_steer;
        let arcade = self.assist.model == Model::Arcade;
        if arcade {
            let vv = self.speed_long.abs().max(4.0);
            let d_max = max_steer.min(s.wheelbase * 1.75 * G * s.mu / (vv * vv) + 0.11);
            target = target.clamp(-d_max, d_max);
        } else if !c.analog {
            target *= 1.0 / (1.0 + (self.speed_long - 8.0).max(0.0) * 0.022);
        }
        if self.assist.drift > 0.0 && speed > 4.0 && self.speed_long > 1.0 {
            let v_lat = self.vel.dot(right);
            let slide = v_lat.atan2(self.speed_long.abs());
            let k = 0.25 + 0.75 * self.assist.drift;
            let slide_amt = (slide.abs() / 0.25).min(1.0);
            target = target * (1.0 - 0.35 * slide_amt * self.assist.drift) + slide * k;
        }
        target = target.clamp(-max_steer, max_steer);
        let rate = 3.2 * s.steer_speed * max_steer;
        let d = target - self.steer_angle;
        self.steer_angle += d.signum() * d.abs().min(rate * dt);

        // -------- aktarma
        self.update_drivetrain(dt);

        // -------- kuvvetler
        self.force = Vec3::new(0.0, -m * G, 0.0);
        self.torque = Vec3::ZERO;
        let mut grounded = 0;

        for w in self.wheels.iter_mut() {
            let hp = q * w.hp + self.pos;
            w.hp_world = hp;
            let mut len = w.rest_len;
            let mut contact = false;
            if up.y > 0.15 {
                len = (hp.y - w.r) / up.y;
                if len < w.rest_len {
                    contact = true;
                } else {
                    len = w.rest_len;
                }
            }
            let comp = (w.rest_len - len).max(0.0);
            w.comp_vel = (comp - w.comp) / dt;
            w.comp = comp;
            w.contact = contact;
            w.len = (w.rest_len - w.max_comp).max(len);
        }
        let arb_f = (self.wheels[0].comp - self.wheels[1].comp) * self.wheels[0].arb;
        let arb_r = (self.wheels[2].comp - self.wheels[3].comp) * self.wheels[2].arb;

        let surf_info = self.track_info;
        let mut any_slip: f32 = 0.0;
        for wi in 0..4 {
            let wc = self.wheels[wi].hp_world - up * self.wheels[wi].len;
            self.wheels[wi].world_pos = wc;
            if !self.wheels[wi].contact {
                let w = &mut self.wheels[wi];
                w.fz = 0.0;
                w.slip_vel = 0.0;
                w.fx = 0.0;
                w.fy = 0.0;
                self.spin_free(wi, dt);
                continue;
            }
            grounded += 1;
            let (fs, front, left_side) = {
                let w = &self.wheels[wi];
                let mut fs = w.k * w.comp;
                fs += if w.comp_vel > 0.0 { w.c * w.comp_vel } else { w.c * 1.35 * w.comp_vel };
                if w.comp > w.max_comp * 0.85 {
                    fs += w.k * 9.0 * (w.comp - w.max_comp * 0.85) + w.c * 2.0 * w.comp_vel.max(0.0);
                }
                let arb = if w.front { arb_f } else { arb_r };
                fs += if w.left { arb } else { -arb };
                (fs.max(0.0), w.front, w.left)
            };
            let _ = left_side;
            self.wheels[wi].fz = fs;
            self.add_force_at(up * fs, wc);

            let sf = match track {
                Some(tr) => tr.surface_at(wc.x, wc.z, surf_info.as_ref()),
                None => surf(SurfKind::Asphalt),
            };
            self.wheels[wi].surface = sf.kind;
            if sf.bump > 0.0 && speed > 3.0 {
                let bump = (self.pos.x * 7.0 + self.pos.z * 5.0 + wi as f32).sin() * sf.bump * fs * 0.25;
                self.add_force_at(up * bump, wc);
            }

            let sa = (if front { self.steer_angle } else { 0.0 }) + self.wheels[wi].toe;
            let (sn, cs) = sa.sin_cos();
            let mut wf = fwd * cs + right * sn;
            wf.y = 0.0;
            let wf = wf.normalize();
            let wr = wf.cross(Vec3::Y).normalize();
            let mut cp = wc;
            cp.y = 0.0;
            let r = cp - self.pos;
            let vp = self.ang_vel.cross(r) + self.vel;
            let v_long = vp.dot(wf);
            let v_lat = vp.dot(wr);

            let w = &self.wheels[wi];
            let denom = v_long.abs().max(2.5);
            let sr = (w.omega * w.r - v_long) / denom;
            let slip_a = v_lat.atan2(v_long.abs().max(2.0));
            let sx = sr / w.peak_sr;
            let sy = slip_a / w.peak_sa;
            let s_n = sx.hypot(sy);
            let load_ratio = fs / w.static_load;
            let load_sens = 1.0 - 0.09 * (load_ratio - 1.0);
            let on_tarmac = matches!(sf.kind, SurfKind::Asphalt | SurfKind::Curb | SurfKind::Concrete);
            let mu = (if arcade { 1.55 } else { 1.12 }) * s.mu * sf.mu * load_sens * (1.0 - self.wet * if arcade { 0.15 } else { 0.2 });
            let fmax = mu * fs;
            let (mut fx, mut fy) = (0.0f32, 0.0f32);
            if s_n > 1e-5 && arcade {
                let ay = sy.abs();
                let ax = sx.abs();
                let fyn = (self.tire_c * (self.tire_b * ay).atan()).sin() * (1.0 - 0.28 * (ax / 4.0).min(1.0));
                let fxn = (self.tire_cx * (self.tire_bx * ax).atan()).sin() * (1.0 - 0.2 * (ay / 4.0).min(1.0));
                fx = fmax * fxn * sx.signum() * w.long_grip;
                fy = -fmax * fyn * sy.signum() * w.lat_grip * (if front { 1.1 } else { 1.32 }) * if on_tarmac { 1.0 } else { 0.85 };
                let cap = fmax * 1.25;
                let mag = fx.hypot(fy);
                if mag > cap {
                    fx *= cap / mag;
                    fy *= cap / mag;
                }
            } else if s_n > 1e-5 {
                let f = (self.tire_c * (self.tire_b * s_n).atan()).sin();
                let fxn = (self.tire_cx * (self.tire_bx * s_n).atan()).sin();
                fx = fmax * fxn * (sx / s_n) * w.long_grip;
                fy = -fmax * f * (sy / s_n) * w.lat_grip;
            }
            let m_share = fs / G;
            let max_fy = v_lat.abs() * m_share / dt * 0.85;
            if fy.abs() > max_fy {
                fy = fy.signum() * max_fy;
            }
            let ieff = self.wheel_inertia(wi);
            let w = &self.wheels[wi];
            let max_fx = (w.omega * w.r - v_long).abs() / (dt * (w.r * w.r / ieff + 1.0 / m_share.max(50.0))) * 0.9;
            if fx.abs() > max_fx {
                fx = fx.signum() * max_fx;
            }
            let roll = sf.roll * fs * v_long.signum() * v_long.abs().min(1.0);
            {
                let w = &mut self.wheels[wi];
                w.slip_ratio = sr;
                w.slip_angle = slip_a;
                w.fx = fx;
                w.fy = fy;
            }
            let f = wf * (fx - roll) + wr * fy;
            self.add_force_at(f, cp + up * 0.14);
            let w_r = self.wheels[wi].r;
            let w_omega = self.wheels[wi].omega;
            self.wheels[wi].slip_vel = (w_omega * w_r - v_long).hypot(v_lat);
            any_slip = any_slip.max(self.wheels[wi].slip_vel);
            let drive = self.wheel_drive_torque(wi);
            self.wheels[wi].omega += (drive - fx * w_r) / ieff * dt;
            self.apply_brakes(wi, dt, ieff, v_long);
            let om = self.wheels[wi].omega;
            self.wheels[wi].rot += om * dt;
        }
        self.apply_diffs();
        self.grounded = grounded;
        self.max_slip = any_slip;

        if self.nitro_active && grounded >= 2 {
            self.force += fwd * (m * s.nitro_pow * 3.2);
        }

        // -------- aerodinamik
        let vsq = speed * speed;
        if speed > 0.5 {
            let drag_k = if s.unlimited { 1.0 / (1.0 + vsq / 5200.0) } else { 1.0 };
            self.force += self.vel * (-0.5 * 1.2 * s.cd_a * (1.0 - self.draft) * speed * drag_k);
            let down = 0.5 * 1.2 * (s.cl_a + 0.12) * vsq;
            let pf = q * Vec3::new(0.0, 0.0, self.axle_z[0]) + self.pos;
            self.add_force_at(up * (-down * s.aero_bal), pf);
            let pr = q * Vec3::new(0.0, 0.0, self.axle_z[1]) + self.pos;
            self.add_force_at(up * (-down * (1.0 - s.aero_bal)), pr);
        }
        if grounded == 0 {
            self.air_time += dt;
        } else {
            self.air_time = 0.0;
        }

        // -------- ESC (arcade)
        self.esc_cut = 1.0;
        if arcade && speed > 4.0 && grounded >= 2 && c.handbrake < 0.3 {
            let iy = self.inertia.y;
            let yaw = self.ang_vel.dot(up);
            let r_max = 1.85 * G * s.mu / speed.max(5.0);
            let r_des = (-self.speed_long * self.steer_angle.tan() / s.wheelbase).clamp(-r_max, r_max);
            let ex = yaw - r_des;
            let lim = 0.08 + r_des.abs() * 0.15;
            if ex.abs() > lim {
                self.torque += up * (-(ex - ex.signum() * lim) * iy * 10.0);
            }
            let da = self.drift_angle;
            if da.abs() > 0.1 {
                self.torque += up * (-da.signum() * (da.abs() - 0.1) * iy * 28.0);
                self.esc_cut = (1.0 - (da.abs() - 0.1) * 3.0).max(0.25);
            }
            self.torque += up * (-yaw * iy * 0.25 * (speed / 25.0).min(1.0));
            let (w0, w1) = (&self.wheels[0], &self.wheels[1]);
            let f_sat = (w0.slip_angle.abs() + w1.slip_angle.abs()) * 0.5 / w0.peak_sa;
            if f_sat > 1.1 && c.steer.abs() > 0.3 && speed > 8.0 {
                self.force += self.vel * (-m * G * ((f_sat - 1.1) * 0.6).min(0.5) * c.steer.abs() / speed);
            }
            let v_lat_b = self.vel.dot(right);
            self.force += right * (-v_lat_b * m * 0.6 * (speed / 10.0).min(1.0));
        }

        // -------- spin önleme
        if self.assist.drift > 0.0 && speed > 6.0 && grounded >= 2 {
            let iy = self.inertia.y;
            let da = self.drift_angle;
            let lim = 0.55 + (1.0 - self.assist.drift) * 0.5;
            if da.abs() > lim {
                let ex = da.abs() - lim;
                self.torque += up * (-da.signum() * ex * iy * 30.0 * self.assist.drift);
            }
            self.torque += up * (-self.ang_vel.dot(up) * iy * 0.35 * self.assist.drift * (speed / 20.0).min(1.0));
        }

        // -------- entegrasyon
        self.vel += self.force * (self.inv_mass * dt);
        let aa = self.apply_inv_inertia(self.torque);
        self.ang_vel += aa * dt;
        self.ang_vel *= 1.0 - 0.15 * dt;
        if speed < 0.3 && c.throttle < 0.05 && grounded >= 3 {
            self.vel *= 1.0 - (6.0 * dt).min(1.0);
            self.ang_vel.y *= 1.0 - (6.0 * dt).min(1.0);
        }
        self.pos += self.vel * dt;
        let av = self.ang_vel * (dt * 0.5);
        let dq = Quat::from_xyzw(av.x, av.y, av.z, 0.0) * self.quat;
        self.quat = Quat::from_xyzw(self.quat.x + dq.x, self.quat.y + dq.y, self.quat.z + dq.z, self.quat.w + dq.w).normalize();

        self.collide_ground();
        if let Some(tr) = track {
            self.collide_walls(tr);
        }
        if self.wall_hit_cooldown > 0.0 {
            self.wall_hit_cooldown -= dt;
        }

        if speed > 3.0 {
            let mut f = self.quat * Vec3::Z;
            f.y = 0.0;
            let f = f.normalize();
            let mut v = self.vel;
            v.y = 0.0;
            let v = v.normalize();
            let cross_y = f.x * v.z - f.z * v.x;
            self.drift_angle = cross_y.atan2(f.dot(v));
        } else {
            self.drift_angle = 0.0;
        }
    }

    fn wheel_inertia(&self, wi: usize) -> f32 {
        let w = &self.wheels[wi];
        if w.driven && self.clutch_engaged {
            let r = self.gear_ratio();
            return w.iw + 0.22 * r * r / self.driven_count as f32;
        }
        w.iw
    }

    fn spin_free(&mut self, wi: usize, dt: f32) {
        let ieff = self.wheel_inertia(wi);
        let drive = self.wheel_drive_torque(wi);
        self.wheels[wi].omega += drive / ieff * dt;
        let vl = self.wheels[wi].omega * self.wheels[wi].r;
        self.apply_brakes(wi, dt, ieff, vl);
        let w = &mut self.wheels[wi];
        w.omega *= 1.0 - 0.3 * dt;
        w.rot += w.omega * dt;
    }

    fn apply_brakes(&mut self, wi: usize, dt: f32, ieff: f32, v_long: f32) {
        let s = &self.spec;
        let c = &self.controls;
        let mut brake_in = if self.gear < 0 { c.throttle } else { c.brake };
        if self.gear < 0 && self.speed_long > 0.5 {
            brake_in = brake_in.max(c.brake);
        }
        let w = &self.wheels[wi];
        let mut tb = 0.0;
        if brake_in > 0.0 {
            tb = 2.0 * s.brake_torque * (if w.front { s.brake_bias } else { 1.0 - s.brake_bias }) * brake_in * if self.assist.model == Model::Arcade { 1.3 } else { 1.0 };
            if self.assist.abs && v_long.abs() > 3.0 && w.slip_ratio < -0.16 {
                tb *= 0.35;
            }
        }
        if !w.front && c.handbrake > 0.0 {
            tb += s.hb_torque * c.handbrake;
        }
        let w = &mut self.wheels[wi];
        w.heat = (w.heat + (tb * w.omega.abs() * 0.0000025 - 0.25) * dt).clamp(0.0, 1.2);
        if tb > 0.0 {
            let dw = tb / ieff * dt;
            if w.omega.abs() <= dw {
                w.omega = 0.0;
            } else {
                w.omega -= w.omega.signum() * dw;
            }
        }
    }

    fn wheel_drive_torque(&self, wi: usize) -> f32 {
        let w = &self.wheels[wi];
        if !w.driven || self.drive_torque == 0.0 {
            return 0.0;
        }
        if !w.front && self.controls.handbrake > 0.3 {
            return 0.0;
        }
        let share = if self.spec.drive == Drive::Awd { (if w.front { 1.0 - self.spec.awd_rear } else { self.spec.awd_rear }) / 2.0 } else { 0.5 };
        self.drive_torque * share
    }

    fn apply_diffs(&mut self) {
        let s = &self.spec;
        let pairs: &[(usize, usize)] = match s.drive {
            Drive::Awd => &[(0, 1), (2, 3)],
            Drive::Rwd => &[(2, 3)],
            Drive::Fwd => &[(0, 1)],
        };
        let hb = self.controls.handbrake;
        for &(a, b) in pairs {
            if !self.wheels[a].front && hb > 0.3 {
                continue;
            }
            let lock = if self.wheels[a].front { s.lock.min(0.35) } else { s.lock };
            let avg = (self.wheels[a].omega + self.wheels[b].omega) / 2.0;
            let k = lock * 0.5;
            self.wheels[a].omega += (avg - self.wheels[a].omega) * k;
            self.wheels[b].omega += (avg - self.wheels[b].omega) * k;
        }
        if s.drive == Drive::Awd && hb < 0.3 {
            let f = (self.wheels[0].omega + self.wheels[1].omega) / 2.0;
            let r = (self.wheels[2].omega + self.wheels[3].omega) / 2.0;
            let d = (r - f) * 0.08;
            self.wheels[0].omega += d;
            self.wheels[1].omega += d;
            self.wheels[2].omega -= d;
            self.wheels[3].omega -= d;
        }
    }

    fn update_drivetrain(&mut self, dt: f32) {
        let s = self.spec.clone();
        if self.shift_cooldown > 0.0 {
            self.shift_cooldown -= dt;
        }
        if self.controls.shift_up {
            self.controls.shift_up = false;
            self.shift(1);
        }
        if self.controls.shift_down {
            self.controls.shift_down = false;
            self.shift(-1);
        }
        let c = self.controls;
        if self.assist.auto && !self.hold {
            if self.gear >= 1 && self.speed_long < 0.8 && c.brake > 0.5 && c.throttle < 0.1 {
                self.reverse_timer += dt;
                if self.reverse_timer > 0.35 {
                    self.gear = -1;
                    self.reverse_timer = 0.0;
                    self.shift_timer = 0.1;
                }
            } else if self.gear == -1 && self.speed_long > -0.8 && c.throttle > 0.5 && c.brake < 0.1 {
                self.reverse_timer += dt;
                if self.reverse_timer > 0.2 {
                    self.gear = 1;
                    self.reverse_timer = 0.0;
                    self.shift_timer = 0.1;
                }
            } else {
                self.reverse_timer = 0.0;
            }
        }
        let mut throttle = if self.gear < 0 { c.brake } else { c.throttle };
        if self.gear < 0 && self.assist.auto {
            throttle = c.brake;
        }
        if self.hold {
            if self.gear < 0 {
                self.gear = 1;
            }
            throttle = c.throttle;
        }
        let (mut drv, mut n) = (0.0, 0);
        for w in &self.wheels {
            if w.driven && !(!w.front && c.handbrake > 0.3 && s.drive != Drive::Awd) {
                drv += w.omega;
                n += 1;
            }
        }
        let driven_omega = if n > 0 { drv / n as f32 } else { 0.0 };
        self.od_k = 1.0;
        if s.unlimited && self.gear == self.gear_count {
            let nominal = driven_omega.abs() * s.gears[(self.gear - 1) as usize] * s.final_drive * 60.0 / std::f32::consts::TAU;
            let cap = s.redline * 0.93;
            if nominal > cap {
                self.od_k = cap / nominal;
            }
        }
        let ratio = self.gear_ratio();
        let wheel_rpm = driven_omega * ratio * 60.0 / std::f32::consts::TAU;

        if self.assist.tcs && self.speed > 1.5 {
            let (mut sl, mut cnt) = (0.0, 0);
            for w in &self.wheels {
                if w.driven && w.contact {
                    sl += w.slip_ratio;
                    cnt += 1;
                }
            }
            let sl = if cnt > 0 { sl / cnt as f32 } else { 0.0 };
            let tgt = if sl > 0.16 { 0.25 } else { 1.0 };
            self.tcs_cut += (tgt - self.tcs_cut) * (dt * 18.0).min(1.0);
            throttle *= self.tcs_cut;
        }

        if s.boost > 0.0 {
            let rf = ((self.rpm - 2200.0) / 2600.0).clamp(0.0, 1.0);
            let tgt = s.boost * throttle * rf;
            let rate_up = 1.0 / (0.25 + s.turbo_lag);
            self.turbo += (tgt - self.turbo) * (dt * if tgt > self.turbo { rate_up } else { 4.0 }).min(1.0);
        }

        self.nitro_active = false;
        if c.nitro && self.nitro > 0.0 && s.nitro_cap > 0.0 && throttle > 0.1 && self.gear > 0 {
            self.nitro_active = true;
            self.nitro = (self.nitro - dt).max(0.0);
        }

        let mut torque = 0.0;
        let (idle, red) = (s.idle, s.redline);
        if self.shift_timer > 0.0 {
            self.shift_timer -= dt;
            self.clutch_engaged = false;
            let tg = if self.gear != 0 { idle.max(wheel_rpm.abs()) } else { idle + throttle * (red - idle) };
            self.rpm += (tg - self.rpm) * (dt * 14.0).min(1.0);
        } else if self.gear == 0 {
            self.clutch_engaged = false;
            let tg = idle + throttle * (red - idle);
            self.rpm += (tg - self.rpm) * (dt * 6.0).min(1.0);
        } else {
            let wr = wheel_rpm.abs();
            let launch = (idle * 1.3).max(s.launch_rpm);
            let slip_target = idle + (launch - idle) * throttle;
            let low_gear = self.gear == 1 || self.gear == -1;
            if (low_gear && wr < slip_target && wr < launch) || (!low_gear && wr < idle * 1.05) {
                self.clutch_engaged = wr > idle * 1.05 && throttle < 0.05;
                let tg = wr.max(slip_target);
                self.rpm += (tg - self.rpm) * (dt * 10.0).min(1.0);
                torque = if throttle > 0.02 { self.engine_torque(self.rpm) * throttle } else { 0.0 };
                if throttle <= 0.02 && wr > idle {
                    torque = -s.peak_torque * 0.05;
                }
            } else {
                self.clutch_engaged = true;
                self.rpm = (idle * 0.85).max(wr);
                torque = self.engine_torque(self.rpm) * throttle - s.peak_torque * 0.16 * (1.0 - throttle) * (self.rpm / red);
            }
            self.rev_limiter = self.rpm >= red;
            if self.rpm >= red {
                torque = torque.min(-s.peak_torque * 0.1);
                self.rpm = self.rpm.min(red + 80.0);
            }
            if self.nitro_active {
                torque *= 1.0 + s.nitro_pow;
            }
            if torque > 0.0 && self.esc_cut < 1.0 {
                torque *= self.esc_cut;
            }
        }
        if self.rpm < idle * 0.8 {
            self.rpm = idle * 0.8;
        }
        self.throttle_eff = throttle;
        self.engine_load = torque / (s.peak_torque * (1.0 + s.boost));
        self.drive_torque = if self.gear != 0 && self.shift_timer <= 0.0 { torque * ratio * 0.9 } else { 0.0 };

        if self.assist.auto && self.gear > 0 && self.shift_timer <= 0.0 && self.shift_cooldown <= 0.0 {
            let wr = self.speed_long.abs() / s.wheel_r * ratio * 60.0 / std::f32::consts::TAU;
            if self.rpm > red * 0.955 && wr > red * 0.78 && self.gear < self.gear_count && self.clutch_engaged && throttle > 0.3 {
                self.shift(1);
            } else if self.gear > 1 {
                let gi = self.gear as usize;
                let lower = wr * s.gears[gi - 2] / s.gears[gi - 1];
                let kick = throttle > 0.85 && self.speed_long > 8.0 && lower < red * 0.86 && self.rpm < s.peak_rpm * 0.8;
                let crawl = self.gear > 2 && self.speed < 3.0;
                if (lower < red * 0.7 && self.rpm < (idle * 2.3).max(s.peak_rpm * 0.55)) || kick || crawl {
                    self.shift(-1);
                }
            }
        }
    }

    fn add_force_at(&mut self, f: Vec3, point: Vec3) {
        self.force += f;
        self.torque += (point - self.pos).cross(f);
    }

    fn apply_inv_inertia(&self, v: Vec3) -> Vec3 {
        let local = self.quat.inverse() * v;
        self.quat * (local * self.inv_inertia)
    }

    pub fn apply_impulse(&mut self, j: Vec3, point: Vec3) {
        self.vel += j * self.inv_mass;
        let r = point - self.pos;
        self.ang_vel += self.apply_inv_inertia(r.cross(j));
    }

    pub fn point_velocity(&self, point: Vec3) -> Vec3 {
        self.ang_vel.cross(point - self.pos) + self.vel
    }

    pub fn eff_mass_inv(&self, point: Vec3, n: Vec3) -> f32 {
        let r = point - self.pos;
        let rn = self.apply_inv_inertia(r.cross(n));
        self.inv_mass + rn.cross(r).dot(n)
    }

    fn collide_ground(&mut self) {
        let s = &self.spec;
        let hw = s.w / 2.0 - 0.05;
        let hl = s.l / 2.0 - 0.05;
        let y_top = s.h - s.cg_h - 0.1;
        let y_bot = 0.2 - s.cg_h;
        let pts = [
            [hw, y_bot, hl],
            [-hw, y_bot, hl],
            [hw, y_bot, -hl],
            [-hw, y_bot, -hl],
            [hw, y_top, hl * 0.4],
            [-hw, y_top, hl * 0.4],
            [hw, y_top, -hl * 0.5],
            [-hw, y_top, -hl * 0.5],
            [0.0, y_top + 0.05, 0.0],
        ];
        let n = Vec3::Y;
        for p in pts {
            let wp = self.quat * Vec3::from(p) + self.pos;
            if wp.y < 0.0 {
                self.pos.y += -wp.y * 0.8;
                let pv = self.point_velocity(wp);
                let vn = pv.dot(n);
                if vn < 0.0 {
                    let k = self.eff_mass_inv(wp, n);
                    let j = -1.2 * vn / k;
                    let mut f = n * j;
                    let t = pv - n * vn;
                    let vt = t.length();
                    if vt > 0.01 {
                        f += t * (-(j * 0.6).min(vt / k) / vt);
                    }
                    self.apply_impulse(f, wp);
                    self.events.push(Event::Scrape(vn.abs() + vt * 0.2));
                }
            }
        }
    }

    fn collide_walls(&mut self, tr: &Track) {
        let s = &self.spec;
        let hw = s.w / 2.0;
        let hl = s.l / 2.0;
        let pts = [[hw, hl], [-hw, hl], [hw, -hl], [-hw, -hl], [hw, 0.0], [-hw, 0.0]];
        let mut touched = false;
        for p in pts {
            let mut wp = self.quat * Vec3::new(p[0], 0.1, p[1]) + self.pos;
            let Some(hit) = tr.wall_hit(wp.x, wp.z, self.track_idx) else { continue };
            let n = Vec3::new(hit.nx, 0.0, hit.nz);
            touched = true;
            self.pos += n * hit.pen;
            wp += n * hit.pen;
            let pv = self.point_velocity(wp);
            let vn = pv.dot(n);
            if vn < 0.0 {
                let k = self.eff_mass_inv(wp, n);
                let j = -1.25 * vn / k;
                let mut f = n * j;
                let mut t = pv - n * vn;
                t.y = 0.0;
                let vt = t.length();
                if vt > 0.01 {
                    f += t * (-(j * 0.5).min(vt / k) / vt);
                }
                self.apply_impulse(f, wp);
                if -vn > 1.5 && self.wall_hit_cooldown <= 0.0 {
                    self.wall_hit_cooldown = 0.25;
                    self.events.push(Event::Wall(-vn, wp));
                } else if vt > 4.0 {
                    self.events.push(Event::Scrape(vt * 0.3));
                }
            }
        }
        if touched && self.speed > 8.0 {
            self.vel *= 1.0 - (1.8 * self.dt).min(0.03);
        }
    }
}

/// İki araç arası çarpışma (dairelerle yaklaşık)
pub fn collide_vehicles(a: &mut Vehicle, b: &mut Vehicle) -> f32 {
    let (dx, dz) = (a.pos.x - b.pos.x, a.pos.z - b.pos.z);
    if dx * dx + dz * dz > 49.0 || (a.pos.y - b.pos.y).abs() > 1.5 {
        return 0.0;
    }
    let ra = a.spec.w * 0.5;
    let rb = b.spec.w * 0.5;
    let off_a = [-a.spec.l * 0.3, 0.0, a.spec.l * 0.3];
    let off_b = [-b.spec.l * 0.3, 0.0, b.spec.l * 0.3];
    let mut hit_max: f32 = 0.0;
    for oa in off_a {
        for ob in off_b {
            let pa = a.quat * Vec3::new(0.0, 0.0, oa) + a.pos;
            let pb = b.quat * Vec3::new(0.0, 0.0, ob) + b.pos;
            let mut n = pa - pb;
            n.y = 0.0;
            let d = n.length();
            let rs = ra + rb;
            if d >= rs || d < 1e-4 {
                continue;
            }
            let n = n / d;
            let pen = rs - d;
            let (ia, ib) = (a.inv_mass, b.inv_mass);
            let sum = ia + ib;
            a.pos += n * (pen * ia / sum);
            b.pos -= n * (pen * ib / sum);
            let mut cp = pb + n * rb;
            cp.y = (a.pos.y + b.pos.y) / 2.0;
            let vrel = (a.point_velocity(cp) - b.point_velocity(cp)).dot(n);
            if vrel < 0.0 {
                let k = a.eff_mass_inv(cp, n) + b.eff_mass_inv(cp, n);
                let j = -1.3 * vrel / k;
                a.apply_impulse(n * j, cp);
                b.apply_impulse(-n * j, cp);
                hit_max = hit_max.max(-vrel);
            }
        }
    }
    hit_max
}
