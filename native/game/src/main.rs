// ============================================================
//  APEX RACING — yerel sürüm (APEX motoru üstünde)
//  Aşama 1–2: pist + araç + birebir fizik + kamera + gösterge
//
//  Komut satırı / ortam:
//    ApexRacing.exe [pist] [araba]        ör. ApexRacing.exe tokyo m3gtr
//    APEX_TEST=cikti.png                  penceresiz test: senaryolu sürüş + ekran görüntüsü
// ============================================================
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod car;
mod data;
mod hud;
mod physics;
mod track;
mod world;

use apex_engine::gfx::Camera;
use apex_engine::{Engine, Game, Key};
use glam::Vec3;
use physics::{Controls, Vehicle};
use std::path::PathBuf;

const DT: f32 = 1.0 / 300.0;
const MAX_STEPS: u32 = 26;

/// klavyeden yumuşatılmış kumanda (js/input.js Controller)
#[derive(Default)]
struct Pad {
    steer: f32,
    throttle: f32,
    brake: f32,
}

impl Pad {
    fn read(&mut self, eng: &Engine, dt: f32) -> Controls {
        let i = &eng.input;
        let l = i.any_down(&[Key::KeyA, Key::ArrowLeft]);
        let r = i.any_down(&[Key::KeyD, Key::ArrowRight]);
        let target = (r as i32 - l as i32) as f32;
        let rate = if target == 0.0 {
            7.0
        } else if target.signum() != self.steer.signum() {
            10.0
        } else {
            5.4
        };
        let d = target - self.steer;
        self.steer += d.signum() * d.abs().min(rate * dt);
        let up = i.any_down(&[Key::KeyW, Key::ArrowUp]) as i32 as f32;
        let dn = i.any_down(&[Key::KeyS, Key::ArrowDown]) as i32 as f32;
        self.throttle += (up - self.throttle) * (dt * 10.0).min(1.0);
        self.brake += (dn - self.brake) * (dt * 12.0).min(1.0);
        Controls {
            throttle: if up > 0.0 { self.throttle.max(0.5) } else if self.throttle > 0.05 { self.throttle } else { 0.0 },
            brake: if dn > 0.0 { self.brake.max(0.6) } else { 0.0 },
            steer: self.steer,
            handbrake: i.down(Key::Space) as i32 as f32,
            nitro: i.any_down(&[Key::ShiftLeft, Key::ShiftRight, Key::KeyN]),
            shift_up: i.hit(Key::KeyE),
            shift_down: i.hit(Key::KeyQ),
            analog: false,
        }
    }
}

struct ChaseCam {
    pos: Vec3,
    look: Vec3,
    fov: f32,
    mode: u32,
    init: bool,
    roll: f32,
}

const CAM_NAMES: [&str; 3] = ["TAKİP", "YAKIN", "KAPUT"];

struct Racing {
    track_id: String,
    car_id: String,
    test_out: Option<PathBuf>,
    frame_no: u32,
    st: Option<State>,
}

struct State {
    def: data::TrackDef,
    car: data::CarDef,
    track: track::Track,
    world: world::World,
    visual: car::CarVisual,
    veh: Vehicle,
    pad: Pad,
    cam: ChaseCam,
    acc: f32,
    lap: u32,
    lap_time: f32,
    best: Option<f32>,
    last: Option<f32>,
    last_i: usize,
    progress: f32,
    msg: Option<(String, f32)>,
    finished: bool,
}

fn asset_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.join("assets"));
            v.push(d.join("../../assets"));
            v.push(d.join("../../../assets"));
        }
    }
    v.push(PathBuf::from("assets"));
    v.push(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../assets")));
    v
}

fn load_car_file(model: &str) -> Result<Vec<u8>, String> {
    for d in asset_dirs() {
        let p = d.join("cars").join(format!("{model}.apxcar"));
        if let Ok(b) = std::fs::read(&p) {
            return Ok(b);
        }
    }
    Err(format!("Araç modeli bulunamadı: assets/cars/{model}.apxcar (exe'nin yanındaki assets klasörü silinmiş olabilir)"))
}

impl Racing {
    fn build(&self, eng: &mut Engine) -> Result<State, String> {
        let defs = data::tracks();
        let def = defs.into_iter().find(|t| t.id == self.track_id).ok_or_else(|| format!("Bilinmeyen pist: {}", self.track_id))?;
        let mut car = data::cars().into_iter().find(|c| c.id == self.car_id && !c.exclusive).ok_or_else(|| format!("Bilinmeyen araba: {}", self.car_id))?;
        let tr = track::Track::new(&def);
        let world = world::World::new(&mut eng.gfx, &tr);
        let bytes = load_car_file(car.model)?;
        let asset = apex_engine::assets::load_car(&bytes)?;
        let sc = data::apply_kit_dims(&mut car, &asset.kit);
        let visual = car::CarVisual::new(&mut eng.gfx, &asset, &car, sc);
        let spec = data::compute_spec(&car);
        let mut veh = Vehicle::new(spec);
        let (x, z, h) = tr.point_at(-6, -tr.half * 0.35);
        veh.place_at(x, z, h);
        eng.frame.env = world::environment(def.theme, def.tod);
        let last_i = tr.nearest(x, z, None).i;
        Ok(State {
            def,
            car,
            track: tr,
            world,
            visual,
            veh,
            pad: Pad::default(),
            cam: ChaseCam { pos: Vec3::ZERO, look: Vec3::ZERO, fov: 62.0, mode: 0, init: false, roll: 0.0 },
            acc: 0.0,
            lap: 1,
            lap_time: 0.0,
            best: None,
            last: None,
            last_i,
            progress: 0.0,
            msg: None,
            finished: false,
        })
    }
}

impl State {
    /// test pilotu: pist çizgisini izleyen basit sürücü (yalnızca otomatik testte)
    fn pilot(&self) -> Controls {
        let v = &self.veh;
        let tr = &self.track;
        let i = v.track_idx.unwrap_or(0) as isize;
        let speed = v.speed;
        let la = ((7.0 + speed * 0.55) / tr.step) as isize;
        let (tx, tz, _) = tr.point_at(i + la, tr.line[tr.wrap(i + la)] * 0.6);
        let d = Vec3::new(tx - v.pos.x, 0.0, tz - v.pos.z);
        let f = v.quat * Vec3::Z;
        let r = v.quat * Vec3::NEG_X;
        let ang = d.dot(r).atan2(d.dot(f));
        let steer = (ang * 2.2).clamp(-1.0, 1.0);
        // önümüzdeki en sert virajın güvenli hızı
        let mut cmax: f32 = 1e-4;
        for k in 0..((25.0 + speed * 2.2) / tr.step) as isize {
            let j = tr.wrap(i + k);
            cmax = cmax.max(tr.curv[j].abs());
        }
        let vt = (9.81 * 1.25 * v.spec.mu / cmax).sqrt();
        let (throttle, brake) = if speed < vt { (1.0, 0.0) } else if speed < vt + 3.0 { (0.3, 0.0) } else { (0.0, 1.0) };
        Controls { throttle, brake, steer, ..Default::default() }
    }

    fn reset_on_track(&mut self) {
        let i = self.veh.track_idx.unwrap_or(0);
        let (x, z, h) = self.track.point_at(i as isize, 0.0);
        self.veh.place_at(x, z, h);
        self.cam.init = false;
    }

    fn laps(&mut self) {
        let Some(inf) = self.veh.track_info else { return };
        let n = self.track.n;
        let i = inf.i;
        // ileri doğru ilerleme (geri gitme sayılmaz)
        let mut di = i as isize - self.last_i as isize;
        if di > n as isize / 2 {
            di -= n as isize;
        }
        if di < -(n as isize) / 2 {
            di += n as isize;
        }
        self.progress += di as f32 * self.track.step;
        if self.last_i > n * 3 / 4 && i < n / 4 && self.progress > self.track.length * 0.7 {
            let t = self.lap_time;
            let txt = if self.best.map(|b| t < b).unwrap_or(true) {
                self.best = Some(t);
                format!("TUR {}  ·  {}  ·  EN İYİ", self.lap, hud::fmt_time(t))
            } else {
                format!("TUR {}  ·  {}", self.lap, hud::fmt_time(t))
            };
            self.last = Some(t);
            self.msg = Some((txt, 3.5));
            self.lap += 1;
            self.lap_time = 0.0;
            self.progress = 0.0;
            if self.lap > self.def.laps {
                self.finished = true;
                self.msg = Some((format!("YARIŞ BİTTİ  ·  EN İYİ {}", hud::fmt_time(self.best.unwrap_or(t))), 1e9));
            }
        }
        self.last_i = i;
    }

    fn camera(&mut self, dt: f32) -> Camera {
        let v = &self.veh;
        let mut fwd = v.quat * Vec3::Z;
        fwd.y = 0.0;
        fwd = fwd.normalize_or_zero();
        let speed = v.speed;
        let mut dir = fwd;
        if speed > 4.0 {
            let mut vd = v.vel;
            vd.y = 0.0;
            let vd = vd.normalize_or_zero();
            dir = dir.lerp(vd, (0.2 + v.drift_angle.abs() * 0.4).min(0.45)).normalize_or_zero();
        }
        let c = &mut self.cam;
        let (dist, height, ahead, fov_base) = match c.mode {
            0 => (5.6 + (speed * 0.018).min(1.6), 1.65 + (speed * 0.004).min(0.3), 3.0 + (speed * 0.09).min(6.0), 62.0),
            1 => (4.2 + (speed * 0.012).min(1.0), 1.25, 3.0 + (speed * 0.08).min(5.0), 66.0),
            _ => (-0.6, 1.05, 10.0, 72.0),
        };
        let want = v.pos - dir * dist + Vec3::Y * height;
        let look_want = v.pos + dir * ahead + Vec3::Y * 0.75;
        if !c.init || c.mode == 2 {
            c.pos = want;
            c.look = look_want;
            c.init = true;
        } else {
            let k = 1.0 - (-dt * 9.0).exp();
            c.pos = c.pos.lerp(want, k);
            c.look = c.look.lerp(look_want, 1.0 - (-dt * 14.0).exp());
        }
        if c.mode == 2 {
            // kaput kamerası: aracın yerel ekseninde
            let up = v.quat * Vec3::Y;
            c.pos = v.pos + (v.quat * Vec3::new(0.0, 0.0, 0.6)) + up * 0.62;
            c.look = c.pos + v.quat * Vec3::Z * 10.0;
        }
        // kamera zemine girmesin
        c.pos.y = c.pos.y.max(0.35);
        let fov_t = fov_base + (speed * 0.17).min(18.0) + if v.nitro_active { 8.0 } else { 0.0 };
        c.fov += (fov_t - c.fov) * (dt * 4.0).min(1.0);
        // virajda hafif yatış (web sürümündeki gibi)
        let yaw_rate = v.ang_vel.y;
        c.roll += (-yaw_rate * 0.035 - c.roll) * (dt * 4.0).min(1.0);
        c.roll = c.roll.clamp(-0.07, 0.07);
        let view_dir = (c.look - c.pos).normalize_or_zero();
        let up = if c.mode < 2 { glam::Quat::from_axis_angle(view_dir, -c.roll) * Vec3::Y } else { v.quat * Vec3::Y };
        // yakın düzlem: yüksekten bakarken derinlik hassasiyeti için
        let near = if c.mode >= 2 { 0.1 } else { ((c.pos.y - v.pos.y).max(0.0) * 0.12).clamp(0.1, 14.0) };
        Camera { pos: c.pos, target: c.look, up, fov_y: c.fov, near, far: 2600.0 }
    }
}

impl Game for Racing {
    fn init(&mut self, eng: &mut Engine) {
        match self.build(eng) {
            Ok(s) => self.st = Some(s),
            Err(e) => {
                apex_engine::log_error(&e);
                eng.quit();
            }
        }
    }

    fn update(&mut self, eng: &mut Engine, dt: f32) {
        let Some(st) = self.st.as_mut() else { return };
        self.frame_no += 1;
        if eng.input.hit(Key::Escape) {
            eng.quit();
        }

        // ---- kumanda
        let mut c = st.pad.read(eng, dt);
        if self.test_out.is_some() {
            c = st.pilot();
        }
        if st.finished {
            c.throttle = 0.0;
            c.brake = 0.4;
        }
        if eng.input.hit(Key::KeyC) {
            st.cam.mode = (st.cam.mode + 1) % 3;
            st.cam.init = false;
        }
        if eng.input.hit(Key::KeyR) {
            st.reset_on_track();
        }
        st.veh.controls = c;

        // ---- fizik (sabit adım)
        st.acc += dt;
        let mut steps = 0;
        while st.acc >= DT && steps < MAX_STEPS {
            st.veh.step(DT, Some(&st.track));
            // tek seferlik vites isteklerini ilk adımdan sonra temizle
            st.veh.controls.shift_up = false;
            st.veh.controls.shift_down = false;
            st.acc -= DT;
            steps += 1;
        }
        if steps == MAX_STEPS {
            st.acc = 0.0;
        }
        st.veh.events.clear();
        // sayısal patlama koruması
        let p = st.veh.pos;
        if !(p.x.is_finite() && p.y.is_finite() && p.z.is_finite()) || p.y < -20.0 || p.y.abs() > 500.0 {
            st.reset_on_track();
        }
        if !st.finished {
            st.lap_time += dt;
        }
        st.laps();
        if let Some((_, t)) = st.msg.as_mut() {
            *t -= dt;
        }
        if st.msg.as_ref().map(|m| m.1 <= 0.0).unwrap_or(false) {
            st.msg = None;
        }

        // ---- sahne
        let mut cam = st.camera(dt);
        if let Ok(a) = std::env::var("APEX_CAM_SIDE") {
            let a: f32 = a.parse().unwrap_or(1.6);
            let v = &st.veh;
            let off = v.quat * Vec3::new(a.cos() * 6.0, 0.0, a.sin() * 6.0);
            cam.pos = v.pos + off + Vec3::Y * 0.6;
            cam.target = v.pos;
            cam.fov_y = 45.0;
        }
        eng.frame.camera = cam;
        eng.frame.env.shadow_center = st.veh.pos + (st.veh.quat * Vec3::Z) * 14.0;
        eng.frame.env.shadow_radius = 48.0;
        st.world.draw(&mut eng.frame);
        st.visual.draw(&mut eng.frame, &st.veh);

        // ---- gösterge
        let (w, h) = eng.size();
        let (w, h) = (w as f32 / eng.gfx.scale.max(0.01), h as f32 / eng.gfx.scale.max(0.01));
        let info = hud::HudInfo {
            lap: st.lap,
            laps: st.def.laps,
            lap_time: st.lap_time,
            best: st.best,
            last: st.last,
            track_name: st.def.name,
            car_name: st.car.name,
            fps: eng.fps,
            cam_name: CAM_NAMES[st.cam.mode as usize],
            msg: st.msg.as_ref().map(|(s, t)| (s.as_str(), *t)),
        };
        hud::draw(&mut eng.ui, w, h, &st.veh, &info);

        // ---- test modu
        if let Some(out) = &self.test_out {
            let n = self.frame_no;
            let shots: Vec<u32> = std::env::var("APEX_SHOTS").ok().map(|s| s.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or(vec![1, 120, 300]);
            eng.render = shots.contains(&(n + 1)) || shots.contains(&n);
            if n % 600 == 0 {
                let v = &st.veh;
                eprintln!("t={:.0}s tur {} süre {:.2} hız {:.0} km/h vites {} lat {:.2} en iyi {:?}", n as f32 / 60.0, st.lap, st.lap_time, v.speed * 3.6, v.gear, v.track_info.map(|t| t.lat).unwrap_or(0.0), st.best);
            }
            if shots.contains(&n) {
                let p = out.with_file_name(format!("{}_{}.png", out.file_stem().unwrap().to_string_lossy(), n));
                eng.screenshot(p);
                let v = &st.veh;
                eprintln!(
                    "kare {n}: konum ({:.1},{:.2},{:.1}) hız {:.1} km/h vites {} devir {:.0} temas {} pist_i {:?} lat {:.2} çizim {} üçgen {}",
                    v.pos.x, v.pos.y, v.pos.z, v.speed * 3.6, v.gear, v.rpm, v.grounded, v.track_idx, v.track_info.map(|t| t.lat).unwrap_or(0.0), eng.gfx.stats.draws, eng.gfx.stats.triangles
                );
            }
        }
    }
}

/// fizik karşılaştırma testi (web sürümüyle aynı senaryo)
fn phys_test(id: &str) {
    let car = data::cars().into_iter().find(|c| c.id == id).expect("araba");
    let mut v = Vehicle::new(data::compute_spec(&car));
    v.place_at(0.0, 0.0, 0.0);
    let dt = 1.0 / 300.0;
    let marks = [0.5f32, 1., 2., 3., 4., 5., 6., 7., 8.];
    for k in 0..300 * 8 {
        let t = (k + 1) as f32 * dt;
        let mut c = Controls { throttle: if t < 5.0 { 1.0 } else { 0.0 }, brake: if (5.0..6.5).contains(&t) { 1.0 } else { 0.0 }, steer: if t >= 6.5 { 0.5 } else { 0.0 }, ..Default::default() };
        if t >= 6.5 {
            c.throttle = 0.6;
        }
        v.controls = c;
        v.step(dt, None);
        if marks.iter().any(|m| (m * 300.0).round() as i32 == k + 1) {
            println!("t={:.2} v={:.2} g={} rpm={:.0} x={:.3} y={:.4} z={:.3} yawrate={:.4}", t, v.speed * 3.6, v.gear, v.rpm, v.pos.x, v.pos.y, v.pos.z, v.ang_vel.y);
        }
    }
}

fn main() {
    if let Ok(id) = std::env::var("APEX_PHYS") {
        phys_test(&id);
        return;
    }
    std::panic::set_hook(Box::new(|info| {
        apex_engine::log_error(&format!("Beklenmeyen hata: {info}"));
    }));
    let args: Vec<String> = std::env::args().skip(1).collect();
    let track_id = args.first().cloned().unwrap_or_else(|| "mountain".into());
    let car_id = args.get(1).cloned().unwrap_or_else(|| "m3gtr".into());
    let test_out = std::env::var("APEX_TEST").ok().map(PathBuf::from);
    let game = Racing { track_id, car_id, test_out: test_out.clone(), frame_no: 0, st: None };
    let res = if test_out.is_some() {
        let frames: u32 = std::env::var("APEX_FRAMES").ok().and_then(|s| s.parse().ok()).unwrap_or(300);
        apex_engine::run_headless(game, 1280, 720, frames, 1.0 / 60.0)
    } else {
        apex_engine::run("APEX RACING", game)
    };
    if let Err(e) = res {
        apex_engine::log_error(&e);
    }
}
