// ============================================================
//  APEX RACING — yerel sürüm (APEX motoru üstünde)
//  Web sürümünün tamamı: ana menü + 3B sergi salonu, hızlı yarış, kariyer, garaj (araç, parça,
//  ayar, boya, istatistik/dyno, gizli kod), ayarlar, yardım + başarımlar, çok oyunculu lobi (LAN/IP),
//  duraklatma, sonuç ekranı, replay, ses (motor sentezi, efektler, ortam, müzik).
//
//  Ortam değişkenleri (geliştirici testleri):
//    APEX_TEST=cikti.png    penceresiz test + ekran görüntüleri (APEX_SHOTS=kare,kare…, APEX_FRAMES=n)
//    APEX_SCREEN=menu|play|career|garage|settings|help|mp|race   (APEX_TAB=garaj sekmesi)
//    APEX_TRACK / APEX_CAR / APEX_MODE / APEX_LAPS / APEX_OPP   test yarışı
//    APEX_WAV=ses.wav       test boyunca üretilen sesi WAV olarak yaz
//    APEX_PHYS=araba        fizik karşılaştırma testi    APEX_NETTEST=1  ağ (lobi) testi
// ============================================================
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod ai;
mod car;
mod data;
mod gui;
mod hud;
mod net;
mod physics;
mod race;
mod save;
mod sound;
mod track;
mod world;

use apex_engine::audio::{Audio, AudioSource};
use apex_engine::gfx::mesh::{rgb, MeshData};
use apex_engine::gfx::{Camera, Environment, Frame, MaterialDesc, MaterialId, MeshId, Renderer};
use apex_engine::input::{pad, Input};
use apex_engine::ui::{Align, Font};
use apex_engine::{Engine, Game, Key};
use car::{CarModels, CarVisual};
use data::{car_by_id, cars, compute_spec, db, f, part_order, s as js, CarDef, Drive};
use glam::{Mat4, Quat, Vec3};
use gui::{hid, with_a, Gui, GuiState, BAD, CYAN, GLASS, GLASS2, GOLD, GOOD, MUTED, PINK, WHITE};
use net::{Net, NetEvent, Room, Scanner};
use physics::{Controls, Vehicle};
use hud::fmt_time;
use race::{Mode, MpRace, Race, RaceCfg, RaceInput, State as RState};
use save::Save;
use serde_json::{json, Value};
use sound::{CarParams, Mixer, OtherCar};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

const DIFFS: [&str; 4] = ["easy", "normal", "hard", "legend"];
const DIFF_N: [&str; 4] = ["Kolay", "Normal", "Zor", "Efsane"];
const TODS: [&str; 3] = ["day", "sunset", "night"];
const TOD_N: [&str; 3] = ["Gündüz", "Gün batımı", "Gece"];
const MODES: [&str; 4] = ["race", "drift", "time", "free"];

// ------------------------------------------------------------
//  kumanda: klavye (yumuşatılmış, js/input.js) + oyun kumandası
// ------------------------------------------------------------
#[derive(Default)]
struct Pad {
    steer: f32,
    throttle: f32,
    brake: f32,
}

impl Pad {
    fn read(&mut self, i: &Input, dt: f32, sens: f32) -> RaceInput {
        let l = i.any_down(&[Key::KeyA, Key::ArrowLeft]);
        let r = i.any_down(&[Key::KeyD, Key::ArrowRight]);
        let target = (r as i32 - l as i32) as f32;
        let p = &i.pad;
        let lx = if p.connected && p.lx.abs() > 0.12 { p.lx.signum() * ((p.lx.abs() - 0.12) / 0.88).powf(1.4) } else { 0.0 };
        let mut analog = false;
        if target == 0.0 && lx != 0.0 {
            self.steer = lx.clamp(-1.0, 1.0);
            analog = true;
        } else {
            let rate = if target == 0.0 {
                7.0
            } else if target.signum() != self.steer.signum() {
                10.0
            } else {
                5.4
            } * sens;
            let d = target - self.steer;
            self.steer += d.signum() * d.abs().min(rate * dt);
        }
        let up = i.any_down(&[Key::KeyW, Key::ArrowUp]) as i32 as f32;
        let dn = i.any_down(&[Key::KeyS, Key::ArrowDown]) as i32 as f32;
        self.throttle += (up - self.throttle) * (dt * 10.0).min(1.0);
        self.brake += (dn - self.brake) * (dt * 12.0).min(1.0);
        let kt = if up > 0.0 { self.throttle.max(0.5) } else if self.throttle > 0.05 { self.throttle } else { 0.0 };
        let kb = if dn > 0.0 { self.brake.max(0.6) } else { 0.0 };
        let (pt, pb) = if p.connected { (p.rt, p.lt) } else { (0.0, 0.0) };
        RaceInput {
            c: Controls {
                throttle: kt.max(pt),
                brake: kb.max(pb),
                steer: self.steer,
                handbrake: (i.down(Key::Space) || p.down[pad::A]) as i32 as f32,
                nitro: i.any_down(&[Key::ShiftLeft, Key::ShiftRight, Key::KeyN]) || p.down[pad::X] || p.down[pad::B],
                shift_up: i.hit(Key::KeyE) || p.hit[pad::RB],
                shift_down: i.hit(Key::KeyQ) || p.hit[pad::LB],
                analog: analog || pt > 0.02 || pb > 0.02,
            },
            camera: i.hit(Key::KeyC) || p.hit[pad::Y],
            reset: i.hit(Key::KeyR) || p.hit[pad::BACK],
            rewind: i.any_hit(&[Key::KeyT, Key::Backspace]),
            look_back: i.down(Key::KeyB),
            autopilot: i.hit(Key::KeyO),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Screen {
    Menu,
    Play,
    Career,
    Garage,
    Settings,
    Help,
    Mp,
    Race,
}

/// 3B sergi salonu (menü arka planı)
#[derive(Default)]
struct Showroom {
    key: String,
    vis: Option<CarVisual>,
    veh: Option<Vehicle>,
    yaw: f32,
    floor: Vec<(MeshId, MaterialId)>,
    drag: Option<f32>,
    err: Option<String>,
}

struct Toast {
    title: String,
    sub: String,
    t: f32,
    color: [f32; 4],
}

struct Results {
    title: String,
    reward: f64,
    medal: Option<u32>,
    medal_new: bool,
    t: f32,
    hidden: bool,
    ticks: f32,
}

enum Pending {
    Race(RaceCfg, Option<(MpRace, Vec<(String, String, Value)>)>),
}

/// hızlı yarış seçimleri
struct PlayCfg {
    mode: usize,
    track: usize,
    laps: u32,
    opp: u32,
    diff: usize,
    tod: usize,
    rain: bool,
    drift_time: f32,
}

struct Test {
    out: PathBuf,
    shots: Vec<u32>,
    frames: u32,
    wav: Option<PathBuf>,
    audio: Vec<f32>,
    ap_on: bool,
}

struct App {
    save: Save,
    models: CarModels,
    mixer: Arc<Mutex<Mixer>>,
    audio: Option<Audio>,
    gst: GuiState,
    screen: Screen,
    race: Option<Race>,
    pending: Option<(Pending, u32)>,
    pad: Pad,
    paused: bool,
    results: Option<Results>,
    show: Showroom,
    play: PlayCfg,
    g_tab: usize,
    g_car: String,
    toasts: Vec<Toast>,
    net: Option<Net>,
    scanner: Option<Scanner>,
    join_ip: String,
    chat_in: String,
    code_in: String,
    code_msg: Option<(String, bool)>,
    mp_err: Option<String>,
    net_t: f32,
    apply_gfx: bool,
    quit: bool,
    fullscreen: bool,
    t: f32,
    frame_no: u32,
    save_t: f32,
    test: Option<Test>,
    music_started: bool,
    paused_settings: bool,
    ach_scroll_dummy: f32,
}

fn now_secs() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn theme_key(t: data::Theme) -> &'static str {
    use data::Theme::*;
    match t {
        Monaco => "monaco",
        Tokyo => "tokyo",
        City => "city",
        Forest => "forest",
        Industrial => "industrial",
        Desert => "desert",
        Snow => "snow",
    }
}

fn track_list() -> Vec<data::TrackDef> {
    data::tracks()
}

fn studio_env() -> Environment {
    Environment {
        sun_dir: Vec3::new(0.35, 0.88, 0.32).normalize(),
        sun_color: Vec3::new(2.4, 2.3, 2.25),
        sky_top: Vec3::new(0.015, 0.02, 0.045),
        sky_horizon: Vec3::new(0.09, 0.06, 0.13),
        ground: Vec3::new(0.05, 0.05, 0.07),
        fog_color: Vec3::new(0.05, 0.045, 0.085),
        fog_density: 0.018,
        ambient: 0.75,
        exposure: 1.1,
        bloom: 0.8,
        vignette: 0.9,
        saturation: 1.1,
        clouds: 0.0,
        shadow_center: Vec3::ZERO,
        shadow_radius: 7.0,
    }
}

impl App {
    fn new(test: Option<Test>) -> Self {
        let save = if test.is_some() && std::env::var("APEX_SAVE_DIR").is_err() { Save::memory() } else { Save::load() };
        let sel = save.selected();
        let set = save.set().clone();
        let mut m = Mixer::new(48000.0);
        m.master = f(&set, "master");
        m.engine_vol = f(&set, "engineVol");
        m.sfx_vol = f(&set, "sfxVol");
        m.music_vol(f(&set, "music"));
        Self {
            save,
            models: CarModels::default(),
            mixer: Arc::new(Mutex::new(m)),
            audio: None,
            gst: GuiState::default(),
            screen: Screen::Menu,
            race: None,
            pending: None,
            pad: Pad::default(),
            paused: false,
            results: None,
            show: Showroom::default(),
            play: PlayCfg { mode: 0, track: 3, laps: 3, opp: 5, diff: 1, tod: 0, rain: false, drift_time: 150.0 },
            g_tab: 0,
            g_car: sel,
            toasts: Vec::new(),
            net: None,
            scanner: None,
            join_ip: String::new(),
            chat_in: String::new(),
            code_in: String::new(),
            code_msg: None,
            mp_err: None,
            net_t: 0.0,
            apply_gfx: true,
            quit: false,
            fullscreen: false,
            t: 0.0,
            frame_no: 0,
            save_t: 0.0,
            test,
            music_started: false,
            paused_settings: false,
            ach_scroll_dummy: 0.0,
        }
    }

    fn mix(&self) -> std::sync::MutexGuard<'_, Mixer> {
        self.mixer.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn toast(&mut self, title: &str, sub: &str, color: [f32; 4]) {
        self.toasts.push(Toast { title: title.into(), sub: sub.into(), t: 0.0, color });
        if self.toasts.len() > 4 {
            self.toasts.remove(0);
        }
    }

    // ---------------- ilerleme
    fn unlock(&mut self, id: &str) {
        if self.save.v["ach"][id].as_bool().unwrap_or(false) {
            return;
        }
        let Some(a) = db()["ACHIEVEMENTS"].as_array().and_then(|a| a.iter().find(|x| js(x, "id") == id)).cloned() else { return };
        self.save.v["ach"][id] = json!(true);
        let r = f(&a, "r") as f64;
        self.save.add_money(r);
        self.save.persist();
        self.toast(&format!("BAŞARIM · {}", js(&a, "n")), &format!("{} · +{}", js(&a, "d"), fmt_money(r)), GOLD);
        self.mix().sfx("best", 1.0);
    }

    fn add_xp(&mut self, x: f64) {
        let (l0, _, _) = data::level_of(self.save.xp());
        self.save.v["xp"] = json!((self.save.xp() + x).round());
        let (l1, _, _) = data::level_of(self.save.xp());
        if l1 > l0 {
            let bonus = l1 as f64 * 1500.0;
            self.save.add_money(bonus);
            self.toast(&format!("SEVİYE {l1}!"), &format!("Seviye bonusu +{}", fmt_money(bonus)), CYAN);
            self.mix().sfx("levelup", 1.0);
        }
    }

    fn my_look(&self) -> Value {
        let id = self.save.selected();
        let cs = self.save.cs(&id);
        json!({ "carId": id, "parts": cs["parts"], "tune": cs["tune"], "paint": cs["paint"] })
    }

    fn next_career_event(&self) -> Option<(Value, Value)> {
        let pts = self.save.medal_points();
        let car = db()["CAREER"].as_array()?;
        for t in car {
            if pts < f(t, "need") as u32 {
                break;
            }
            for e in t["events"].as_array()? {
                if self.save.v["career"][js(e, "id")].as_u64().unwrap_or(0) == 0 {
                    return Some((e.clone(), t.clone()));
                }
            }
        }
        for t in car {
            if pts < f(t, "need") as u32 {
                break;
            }
            for e in t["events"].as_array()? {
                if self.save.v["career"][js(e, "id")].as_u64().unwrap_or(0) > 1 {
                    return Some((e.clone(), t.clone()));
                }
            }
        }
        None
    }

    fn career_cfg(e: &Value) -> RaceCfg {
        let mode = Mode::from(js(e, "mode"));
        RaceCfg {
            mode,
            track: js(e, "track").into(),
            laps: e["laps"].as_u64().unwrap_or(3) as u32,
            opponents: if mode == Mode::Race { e["opponents"].as_u64().unwrap_or(5) as u32 } else { 0 },
            difficulty: e["difficulty"].as_str().unwrap_or("normal").into(),
            tod: race::tod_from(js(e, "tod")),
            rain: js(e, "weather") == "rain",
            drift_time: e["time"].as_f64().unwrap_or(150.0) as f32,
            career: Some(js(e, "id").into()),
        }
    }

    fn quick_cfg(&self) -> RaceCfg {
        let tr = track_list();
        let mode = Mode::from(MODES[self.play.mode]);
        RaceCfg {
            mode,
            track: tr[self.play.track.min(tr.len() - 1)].id.into(),
            laps: self.play.laps,
            opponents: if mode == Mode::Race { self.play.opp } else { 0 },
            difficulty: DIFFS[self.play.diff].into(),
            tod: race::tod_from(TODS[self.play.tod]),
            rain: self.play.rain,
            drift_time: self.play.drift_time,
            career: None,
        }
    }

    fn start(&mut self, p: Pending) {
        self.pending = Some((p, 0));
    }

    // ---------------- yarış yaşam döngüsü
    fn build_race(&mut self, eng: &mut Engine, p: Pending) {
        let Pending::Race(cfg, mp) = p;
        let is_mp = mp.is_some();
        match Race::new(&mut eng.gfx, &mut self.models, &self.save, cfg, mp) {
            Ok(r) => {
                let theme = theme_key(r.def.theme);
                let night = r.cfg.tod == data::Tod::Night;
                let rain = r.cfg.rain;
                let sp = r.racers[r.player].veh.spec.clone();
                {
                    let mut m = self.mix();
                    m.music_on(false);
                    m.paused = false;
                    m.car_start(sp.cyl, sp.exhaust_tone, sp.redline, sp.boost, sp.ev, true);
                    m.amb_start(theme, night, rain);
                }
                self.race = Some(r);
                self.screen = Screen::Race;
                self.results = None;
                self.paused = false;
                if is_mp {
                    if let Some(n) = self.net.as_mut() {
                        n.loaded();
                    }
                }
            }
            Err(e) => {
                apex_engine::log_error(&e);
                self.toast("YARIŞ BAŞLATILAMADI", &e, BAD);
                if is_mp {
                    self.screen = Screen::Mp;
                }
            }
        }
    }

    fn end_race(&mut self) {
        if let Some(r) = self.race.take() {
            r.store_brain(&mut self.save);
            self.save.persist();
        }
        let mut m = self.mix();
        m.car_stop();
        m.amb_stop();
        m.others_update(&[]);
        m.paused = false;
        m.music_on(true);
        drop(m);
        self.results = None;
        self.paused = false;
    }

    fn compute_results(&mut self) {
        let Some(race) = self.race.as_ref() else { return };
        let st = race.standings();
        let my_pos = st.iter().position(|e| e.me).unwrap_or(0) + 1;
        let p = &race.racers[race.player];
        let mode = race.cfg.mode;
        let mp = race.mp.is_some();
        let track = race.cfg.track.clone();
        let total = race.drift.total as f64;
        let laps = race.laps;
        let (finished, best, diff, rain, night) = (p.finished && !p.dnf, p.best, race.cfg.difficulty.clone(), race.cfg.rain, race.cfg.tod == data::Tod::Night);
        let career = race.cfg.career.clone();
        let tlen = race.track.length;
        let sv = &mut self.save;
        sv.v["stats"]["races"] = json!(f(&sv.v["stats"], "races") + 1.0);
        let mut reward: f64 = 0.0;
        match mode {
            Mode::Race => {
                let base = race::REWARD.get(my_pos - 1).copied().unwrap_or(300.0) as f64;
                let dk = match diff.as_str() {
                    "easy" => 0.7,
                    "hard" => 1.35,
                    "legend" => 1.8,
                    _ => 1.0,
                };
                reward = base * dk * if mp { 1.2 } else { 1.0 } * (0.6 + 0.2 * laps.min(5) as f64);
                if my_pos == 1 {
                    sv.v["stats"]["wins"] = json!(f(&sv.v["stats"], "wins") + 1.0);
                }
            }
            Mode::Drift => {
                reward = total / 8.0;
                if total > f(&sv.v["bestDrift"], &track) as f64 {
                    sv.v["bestDrift"][&track] = json!(total.round());
                }
                if mp && my_pos == 1 {
                    sv.v["stats"]["wins"] = json!(f(&sv.v["stats"], "wins") + 1.0);
                }
            }
            Mode::Time => {
                reward = 1500.0 + if best.is_some() && best.unwrap() <= sv.best(&track).unwrap_or(f32::INFINITY) + 1e-3 { 1500.0 } else { 0.0 };
            }
            Mode::Free => {}
        }
        reward += total / 25.0;
        let mut medal = None;
        let mut medal_new = false;
        if let Some(cid) = &career {
            let e = db()["CAREER"].as_array().and_then(|ts| ts.iter().flat_map(|t| t["events"].as_array().cloned().unwrap_or_default()).find(|e| js(e, "id") == cid));
            if let Some(e) = e {
                let md: u32 = match Mode::from(js(&e, "mode")) {
                    Mode::Race => {
                        if finished && my_pos <= 3 {
                            my_pos as u32
                        } else {
                            0
                        }
                    }
                    Mode::Drift => {
                        let m = &e["medals"];
                        let t = total as f32;
                        if t >= m[0].as_f64().unwrap_or(1e9) as f32 {
                            1
                        } else if t >= m[1].as_f64().unwrap_or(1e9) as f32 {
                            2
                        } else if t >= m[2].as_f64().unwrap_or(1e9) as f32 {
                            3
                        } else {
                            0
                        }
                    }
                    _ => match best {
                        Some(b) if b > 0.0 => {
                            let v = tlen / b;
                            let m = &e["medals"];
                            if v >= m[0].as_f64().unwrap_or(1e9) as f32 {
                                1
                            } else if v >= m[1].as_f64().unwrap_or(1e9) as f32 {
                                2
                            } else if v >= m[2].as_f64().unwrap_or(1e9) as f32 {
                                3
                            } else {
                                0
                            }
                        }
                        _ => 0,
                    },
                };
                let prev = sv.v["career"][cid.as_str()].as_u64().unwrap_or(0) as u32;
                reward = f(&e, "reward") as f64 * [0.15, 1.0, 0.65, 0.4][md as usize] + total / 30.0;
                if md > 0 && (prev == 0 || md < prev) {
                    sv.v["career"][cid.as_str()] = json!(md);
                    reward *= 1.5;
                    medal_new = true;
                }
                medal = Some(md);
            }
        }
        let mut un: Vec<&str> = Vec::new();
        if mode == Mode::Race && finished && !mp {
            if my_pos == 1 {
                un.push("first_win");
            }
            if my_pos <= 3 {
                un.push("podium");
            }
            if my_pos == 1 && diff == "legend" {
                un.push("legend_win");
            }
            if my_pos == 1 && rain {
                un.push("rain_win");
            }
        }
        if night && finished {
            un.push("night");
        }
        if total >= 25000.0 {
            un.push("drift_25k");
        }
        if medal == Some(1) {
            un.push("gold");
        }
        let xp = 150.0 + if mode == Mode::Race { (8i32 - my_pos as i32).max(0) as f64 * 60.0 } else { 0.0 } + total / 40.0 + medal.filter(|&m| m > 0).map(|m| (4 - m) as f64 * 200.0).unwrap_or(0.0);
        let reward = (reward / 10.0).round() * 10.0;
        sv.add_money(reward);
        sv.v["stats"]["driftTotal"] = json!(f(&sv.v["stats"], "driftTotal") as f64 + total.round());
        let title = match mode {
            Mode::Drift => "DRIFT SONUÇLARI".to_string(),
            Mode::Time => "ZAMANA KARŞI".to_string(),
            _ => {
                if my_pos == 1 && finished {
                    "ZAFER!".to_string()
                } else {
                    "YARIŞ BİTTİ".to_string()
                }
            }
        };
        for u in un {
            self.unlock(u);
        }
        self.add_xp(xp);
        self.save.persist();
        self.results = Some(Results { title, reward, medal, medal_new, t: 0.0, hidden: false, ticks: 0.0 });
    }

    // ---------------- ayarlar
    fn apply_audio_settings(&mut self) {
        let set = self.save.set().clone();
        let mut m = self.mix();
        m.master = f(&set, "master");
        m.engine_vol = f(&set, "engineVol");
        m.sfx_vol = f(&set, "sfxVol");
        m.music_vol(f(&set, "music"));
    }

    // ---------------- sergi salonu
    fn showroom_car(&mut self, gfx: &mut Renderer, id: &str) {
        let cs = self.save.cs(id).clone();
        let key = format!("{id}|{}|{}", cs["paint"], cs["tune"]["rideF"]);
        if self.show.key == key {
            return;
        }
        self.show.key = key;
        let mut car = car_by_id(id);
        match self.models.visual(gfx, &mut car, &cs) {
            Ok(v) => {
                let mut veh = Vehicle::new(compute_spec(&car, &cs));
                veh.place_at(0.0, 0.0, 0.0);
                veh.controls = Controls { brake: 1.0, ..Default::default() };
                for _ in 0..400 {
                    veh.step(1.0 / 300.0, None);
                }
                self.show.vis = Some(v);
                self.show.veh = Some(veh);
                self.show.err = None;
            }
            Err(e) => {
                self.show.vis = None;
                self.show.veh = None;
                self.show.err = Some(e);
            }
        }
    }

    fn showroom_floor(&mut self, gfx: &mut Renderer) {
        if !self.show.floor.is_empty() {
            return;
        }
        let mut ground = MeshData::new();
        ground.add_cylinder(Vec3::new(0.0, -0.06, 0.0), 80.0, 80.0, 0.05, 64, rgb(255, 255, 255));
        let m_ground = gfx.create_material(&MaterialDesc { base: [0.035, 0.035, 0.05, 1.0], rough: 0.5, metal: 0.0, ..Default::default() });
        let mut disk = MeshData::new();
        disk.add_cylinder(Vec3::new(0.0, -0.04, 0.0), 3.6, 3.6, 0.05, 72, rgb(255, 255, 255));
        let m_disk = gfx.create_material(&MaterialDesc { base: [0.06, 0.065, 0.08, 1.0], rough: 0.18, metal: 0.6, clearcoat: 1.0, ..Default::default() });
        let mut ring = MeshData::new();
        ring.add_cylinder(Vec3::new(0.0, -0.05, 0.0), 3.75, 3.75, 0.05, 72, rgb(255, 255, 255));
        let m_ring = gfx.create_material(&MaterialDesc { base: [1.0, 0.2, 0.55, 1.0], emissive: [3.2, 0.5, 1.4], ..Default::default() });
        let mut back = MeshData::new();
        // arka plan: neon çubuklar
        for k in 0..9 {
            let a = -1.2 + k as f32 * 0.3;
            back.add_box(Vec3::new(a.sin() * 22.0, 3.0, -a.cos() * 22.0), Vec3::new(0.12, 3.0, 0.12), rgb(255, 255, 255));
        }
        let m_back = gfx.create_material(&MaterialDesc { base: [0.2, 0.8, 1.0, 1.0], emissive: [0.0, 1.6, 2.4], ..Default::default() });
        for (mesh, mat) in [(ground, m_ground), (ring, m_ring), (disk, m_disk), (back, m_back)] {
            let id = gfx.create_mesh(&mesh);
            self.show.floor.push((id, mat));
        }
    }

    fn draw_showroom(&mut self, eng: &mut Engine, dt: f32, shift: f32) {
        let gfx = &mut eng.gfx;
        self.showroom_floor(gfx);
        let id = if self.screen == Screen::Garage { self.g_car.clone() } else { self.save.selected() };
        self.showroom_car(gfx, &id);
        // sağ tık / sürükleme ile döndür (paneller dışında)
        let inp = &eng.input;
        if inp.mouse_down[1] {
            if let Some(x0) = self.show.drag {
                self.show.yaw += (inp.mouse.0 - x0) * 0.008;
            }
            self.show.drag = Some(inp.mouse.0);
        } else {
            self.show.drag = None;
            self.show.yaw += dt * 0.22;
        }
        let fr = &mut eng.frame;
        fr.env = studio_env();
        let a: f32 = 0.55;
        let d = 8.6;
        let look = Vec3::new(0.0, 0.5, 0.0);
        let pos = Vec3::new(a.sin() * d, 1.9, a.cos() * d);
        let fwd = (look - pos).normalize();
        let right = fwd.cross(Vec3::Y).normalize();
        fr.camera = Camera { pos, target: look - right * shift, up: Vec3::Y, fov_y: 40.0, near: 0.1, far: 300.0 };
        for (m, mat) in &self.show.floor {
            fr.draw(*m, *mat, Mat4::from_rotation_y(self.show.yaw));
        }
        if let (Some(vis), Some(veh)) = (&self.show.vis, &self.show.veh) {
            let q = Quat::from_rotation_y(self.show.yaw);
            vis.draw_at(fr, Vec3::new(0.0, veh.pos.y, 0.0), q, veh);
        }
    }

    // =====================================================================
    //  ekranlar
    // =====================================================================
    /// üst çubuk: başlık + geri + para/seviye. Geri basılırsa true
    fn top_bar(&mut self, g: &mut Gui, title: &str) -> bool {
        let s = g.s;
        let w = g.w;
        g.ui.rect_grad(0.0, 0.0, w, 64.0 * s, [0.02, 0.025, 0.05, 0.92], [0.02, 0.025, 0.05, 0.6]);
        let back = g.button("top_back", 20.0 * s, 14.0 * s, 110.0 * s, 36.0 * s, "← GERİ", 0) || g.esc();
        g.text(title, 150.0 * s, 16.0 * s, 24.0, true, Align::Left, WHITE);
        self.wallet(g, w - 20.0 * s, 12.0 * s);
        back
    }

    fn wallet(&mut self, g: &mut Gui, xr: f32, y: f32) {
        let s = g.s;
        let (lvl, x, need) = data::level_of(self.save.xp());
        let money = fmt_money(self.save.money());
        let mw = g.measure(&money, 19.0, true);
        g.text(&money, xr, y + 2.0 * s, 19.0, true, Align::Right, GOLD);
        let lx = xr - mw - 190.0 * s;
        g.text(&format!("SEVİYE {lvl}"), lx, y, 12.0, true, Align::Left, CYAN);
        g.text(self.save.name(), lx + 160.0 * s, y, 12.0, false, Align::Right, MUTED);
        g.bar(lx, y + 22.0 * s, 160.0 * s, 5.0 * s, (x / need) as f32, CYAN);
    }

    fn screen_menu(&mut self, g: &mut Gui) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        g.ui.rect_grad(0.0, 0.0, w * 0.55, h, [0.01, 0.01, 0.03, 0.88], [0.01, 0.01, 0.03, 0.0]);
        let x = 60.0 * s;
        let mut y = 56.0 * s;
        g.ui.text_shadow("APEX", x, y, 74.0 * s, Font::Bold, Align::Left, WHITE);
        let aw = g.ui.measure("APEX", 74.0 * s, Font::Bold);
        g.ui.text_shadow("RACING", x + aw + 16.0 * s, y + 8.0 * s, 74.0 * s, Font::Bold, Align::Left, PINK);
        y += 92.0 * s;
        g.text("Yerel sürüm · APEX motoru (Rust + wgpu)", x + 4.0 * s, y, 13.0, false, Align::Left, MUTED);
        y += 40.0 * s;
        let bw = 380.0 * s;
        let bh = 62.0 * s;
        let gap = 10.0 * s;
        let car = car_by_id(&self.save.selected());
        if g.big_button("m_play", x, y, bw, bh, "HIZLI YARIŞ", &format!("{} · mod, pist ve rakip seç", car.name), true) {
            self.screen = Screen::Play;
        }
        y += bh + gap;
        let sub = match self.next_career_event() {
            Some((e, t)) => format!("Sıradaki: {} · {} · {}", js(&e, "name"), js(&t, "name"), fmt_money(f(&e, "reward") as f64)),
            None => "Tüm etkinlikler altın!".into(),
        };
        if g.big_button("m_career", x, y, bw, bh, "KARİYER", &sub, false) {
            self.screen = Screen::Career;
        }
        y += bh + gap;
        if g.big_button("m_garage", x, y, bw, bh, "GARAJ", "Araç al, parça tak, ayar yap, boya", false) {
            self.g_car = self.save.selected();
            self.screen = Screen::Garage;
        }
        y += bh + gap;
        if g.big_button("m_mp", x, y, bw, bh, "ÇOK OYUNCULU", "Yerel ağ / IP ile arkadaşlarınla yarış", false) {
            self.screen = Screen::Mp;
        }
        y += bh + gap;
        let half = (bw - gap) / 2.0;
        if g.button("m_set", x, y, half, 44.0 * s, "AYARLAR", 0) {
            self.screen = Screen::Settings;
        }
        if g.button("m_help", x + half + gap, y, half, 44.0 * s, "YARDIM & BAŞARIMLAR", 0) {
            self.screen = Screen::Help;
        }
        y += 44.0 * s + gap;
        if g.button("m_quit", x, y, half, 40.0 * s, "ÇIKIŞ", 0) {
            self.quit = true;
        }
        // sağ üst: cüzdan
        self.wallet(g, w - 30.0 * s, 26.0 * s);
        // sağ alt: seçili araç
        let px = w - 430.0 * s;
        let py = h - 170.0 * s;
        g.panel(px, py, 400.0 * s, 140.0 * s);
        g.text(&car.class.to_uppercase(), px + 20.0 * s, py + 14.0 * s, 11.0, true, Align::Left, CYAN);
        g.text(&car.name, px + 20.0 * s, py + 32.0 * s, 22.0, true, Align::Left, WHITE);
        let cs = self.save.cs(&car.id).clone();
        let mut c2 = car.clone();
        if let Some(k) = self.models.kit(&c2.model) {
            data::apply_kit_dims(&mut c2, &k);
        }
        let sp = compute_spec(&c2, &cs);
        let rt = data::rating_of(&sp);
        g.text(&format!("{:.0} HP · {:.0} kg · {} · ~{:.0} km/s", sp.hp * (1.0 + sp.boost * 0.8), sp.mass, sp.drive.name(), rt.top.min(999.0)), px + 20.0 * s, py + 66.0 * s, 13.0, false, Align::Left, MUTED);
        let owned: Vec<CarDef> = cars().into_iter().filter(|c| self.save.owns(&c.id)).collect();
        if owned.len() > 1 {
            let i = owned.iter().position(|c| c.id == car.id).unwrap_or(0);
            if g.button("m_prev", px + 20.0 * s, py + 94.0 * s, 44.0 * s, 32.0 * s, "◀", 0) {
                let n = owned[(i + owned.len() - 1) % owned.len()].id.clone();
                self.save.v["selected"] = json!(n);
                self.save.persist();
            }
            g.text(&format!("{}/{}", i + 1, owned.len()), px + 90.0 * s, py + 100.0 * s, 14.0, true, Align::Center, MUTED);
            if g.button("m_next", px + 116.0 * s, py + 94.0 * s, 44.0 * s, 32.0 * s, "▶", 0) {
                let n = owned[(i + 1) % owned.len()].id.clone();
                self.save.v["selected"] = json!(n);
                self.save.persist();
            }
        }
        if g.button("m_tog", px + 260.0 * s, py + 94.0 * s, 120.0 * s, 32.0 * s, "GARAJA GİT", 0) {
            self.g_car = self.save.selected();
            self.screen = Screen::Garage;
        }
        // müzik
        let song = self.mix().song_name();
        g.text(&format!("MÜZİK: {song}"), 60.0 * s, h - 40.0 * s, 12.0, false, Align::Left, MUTED);
        let sw = g.measure(&format!("MÜZİK: {song}"), 12.0, false);
        if g.button("m_skip", 70.0 * s + sw, h - 46.0 * s, 70.0 * s, 26.0 * s, "SONRAKİ", 0) {
            self.mix().music_skip();
        }
        g.text("Sağ fare tuşuyla sürükle: aracı döndür · F11: tam ekran", w - 30.0 * s, h - 22.0 * s, 11.0, false, Align::Right, with_a(MUTED, 0.6));
    }

    fn screen_play(&mut self, g: &mut Gui) {
        if self.top_bar(g, "HIZLI YARIŞ") {
            self.screen = Screen::Menu;
            return;
        }
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let x = 30.0 * s;
        let y0 = 80.0 * s;
        let pw = (w * 0.62).min(900.0 * s);
        g.panel(x, y0, pw, h - y0 - 30.0 * s);
        let ix = x + 24.0 * s;
        let iw = pw - 48.0 * s;
        let mut y = y0 + 18.0 * s;
        g.header("MOD", ix, y);
        y += 30.0 * s;
        let names: Vec<String> = MODES.iter().map(|m| Mode::from(m).name()).collect();
        let nr: Vec<&str> = names.iter().map(|x| x.as_str()).collect();
        if let Some(i) = g.seg("p_mode", ix, y, iw, 38.0 * s, &nr, Some(self.play.mode)) {
            self.play.mode = i;
        }
        y += 44.0 * s;
        g.text(js(&db()["MODES"][MODES[self.play.mode]], "desc"), ix, y, 12.5, false, Align::Left, MUTED);
        y += 30.0 * s;
        g.header("PİST", ix, y);
        y += 30.0 * s;
        let tr = track_list();
        let cols = 4;
        let tw = (iw - (cols - 1) as f32 * 8.0 * s) / cols as f32;
        for (i, t) in tr.iter().enumerate() {
            let cx = ix + (i % cols) as f32 * (tw + 8.0 * s);
            let cy = y + (i / cols) as f32 * 52.0 * s;
            if g.button(&format!("p_tr{i}"), cx, cy, tw, 44.0 * s, t.name, if self.play.track == i { 2 } else { 0 }) {
                self.play.track = i;
            }
        }
        y += ((tr.len() + cols - 1) / cols) as f32 * 52.0 * s + 4.0 * s;
        let t = &tr[self.play.track.min(tr.len() - 1)];
        let desc = js(data::track_json(t.id), "desc").to_string();
        y += g.wrap(&desc, ix, y, iw, 12.0, MUTED) + 12.0 * s;
        let mode = Mode::from(MODES[self.play.mode]);
        let lw = 150.0 * s;
        let row = |g: &mut Gui, y: f32, label: &str| {
            g.text(label, ix, y + 8.0 * s, 13.0, true, Align::Left, WHITE);
        };
        if matches!(mode, Mode::Race | Mode::Time) {
            row(g, y, "Tur sayısı");
            let opts = [1u32, 2, 3, 5, 10];
            let labels: Vec<String> = opts.iter().map(|x| x.to_string()).collect();
            let lr: Vec<&str> = labels.iter().map(|x| x.as_str()).collect();
            if let Some(i) = g.seg("p_laps", ix + lw, y, iw - lw, 32.0 * s, &lr, opts.iter().position(|&x| x == self.play.laps)) {
                self.play.laps = opts[i];
            }
            y += 40.0 * s;
        }
        if mode == Mode::Race {
            row(g, y, "Rakip");
            let labels: Vec<String> = (0..=7).map(|x| x.to_string()).collect();
            let lr: Vec<&str> = labels.iter().map(|x| x.as_str()).collect();
            if let Some(i) = g.seg("p_opp", ix + lw, y, iw - lw, 32.0 * s, &lr, Some(self.play.opp as usize)) {
                self.play.opp = i as u32;
            }
            y += 40.0 * s;
            row(g, y, "Zorluk");
            if let Some(i) = g.seg("p_diff", ix + lw, y, iw - lw, 32.0 * s, &DIFF_N, Some(self.play.diff)) {
                self.play.diff = i;
            }
            y += 40.0 * s;
        }
        if mode == Mode::Drift {
            row(g, y, "Süre");
            let opts = [60.0f32, 90.0, 150.0, 300.0];
            if let Some(i) = g.seg("p_dt", ix + lw, y, iw - lw, 32.0 * s, &["1 dk", "1.5 dk", "2.5 dk", "5 dk"], opts.iter().position(|&x| x == self.play.drift_time)) {
                self.play.drift_time = opts[i];
            }
            y += 40.0 * s;
        }
        row(g, y, "Zaman");
        if let Some(i) = g.seg("p_tod", ix + lw, y, iw - lw, 32.0 * s, &TOD_N, Some(self.play.tod)) {
            self.play.tod = i;
        }
        y += 40.0 * s;
        row(g, y, "Hava");
        if let Some(i) = g.seg("p_rain", ix + lw, y, iw - lw, 32.0 * s, &["Açık", "Yağmurlu"], Some(self.play.rain as usize)) {
            self.play.rain = i == 1;
        }
        y += 52.0 * s;
        let best = self.save.best(t.id).map(fmt_time).unwrap_or_else(|| "—".into());
        g.text(&format!("Pist rekorun: {best}"), ix, y + 10.0 * s, 13.0, false, Align::Left, MUTED);
        let by = (h - 30.0 * s - 70.0 * s).max(y);
        if g.button("p_go", ix + iw - 260.0 * s, by, 260.0 * s, 52.0 * s, "YARIŞA BAŞLA ▶", 1) || g.inp.hit(Key::Enter) {
            let cfg = self.quick_cfg();
            self.start(Pending::Race(cfg, None));
        }
    }

    fn screen_career(&mut self, g: &mut Gui) {
        if self.top_bar(g, "KARİYER") {
            self.screen = Screen::Menu;
            return;
        }
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let pts = self.save.medal_points();
        let x = 30.0 * s;
        let y0 = 80.0 * s;
        let pw = w - 60.0 * s;
        g.text(&format!("Madalya puanı: {pts}   (altın 3 · gümüş 2 · bronz 1)"), x, y0, 14.0, true, Align::Left, GOLD);
        let tiers = db()["CAREER"].as_array().cloned().unwrap_or_default();
        let cols = 3usize;
        let cw = (pw - (cols - 1) as f32 * 10.0 * s) / cols as f32;
        let ch = 86.0 * s;
        let mut content = 0.0;
        for t in &tiers {
            let n = t["events"].as_array().map(|a| a.len()).unwrap_or(0);
            content += 50.0 * s + ((n + cols - 1) / cols) as f32 * (ch + 10.0 * s) + 10.0 * s;
        }
        let vy = y0 + 30.0 * s;
        let vh = h - vy - 20.0 * s;
        let mut y = g.begin_scroll("career", x, vy, pw + 10.0 * s, vh, content);
        let mut start: Option<Value> = None;
        for t in &tiers {
            let need = f(t, "need") as u32;
            let locked = pts < need;
            g.header(&format!("{}{}", js(t, "name"), if locked { format!("  ·  KİLİTLİ — {need} madalya puanı gerekli") } else { String::new() }), x, y + 10.0 * s);
            g.text(js(t, "desc"), x + pw, y + 14.0 * s, 12.0, false, Align::Right, MUTED);
            y += 50.0 * s;
            for (k, e) in t["events"].as_array().cloned().unwrap_or_default().iter().enumerate() {
                let cx = x + (k % cols) as f32 * (cw + 10.0 * s);
                let cy = y + (k / cols) as f32 * (ch + 10.0 * s);
                if !g.visible(cy, ch) {
                    continue;
                }
                let md = self.save.v["career"][js(e, "id")].as_u64().unwrap_or(0);
                let hov = !locked && g.over(cx, cy, cw, ch);
                g.ui.rect(cx, cy, cw, ch, if hov { GLASS2 } else { GLASS });
                let mc = if md > 0 { data::hex_srgb(js(&db()["MEDAL"][md.to_string()], "c"), 1.0) } else { [1.0, 1.0, 1.0, 0.15] };
                g.ui.rect(cx, cy, 4.0 * s, ch, mc);
                let a = if locked { 0.4 } else { 1.0 };
                g.text(js(e, "name"), cx + 16.0 * s, cy + 10.0 * s, 16.0, true, Align::Left, with_a(WHITE, a));
                let tn = data::tracks().into_iter().find(|tt| tt.id == js(e, "track")).map(|tt| tt.name).unwrap_or("");
                let mode = Mode::from(js(e, "mode"));
                let det = match mode {
                    Mode::Race => format!("{} · {} tur · {} rakip · {}", mode.name(), e["laps"].as_u64().unwrap_or(3), e["opponents"].as_u64().unwrap_or(5), DIFF_N[DIFFS.iter().position(|d| *d == js(e, "difficulty")).unwrap_or(1)]),
                    Mode::Drift => format!("{} · {:.0} sn · altın {}", mode.name(), f(e, "time"), e["medals"][0].as_f64().unwrap_or(0.0)),
                    _ => format!("{} · {} tur", mode.name(), e["laps"].as_u64().unwrap_or(1)),
                };
                g.text(&format!("{tn} · {det}"), cx + 16.0 * s, cy + 36.0 * s, 11.5, false, Align::Left, with_a(MUTED, a));
                g.text(&format!("Ödül {}", fmt_money(f(e, "reward") as f64)), cx + 16.0 * s, cy + 58.0 * s, 12.0, true, Align::Left, with_a(GOLD, a));
                if md > 0 {
                    g.text(&format!("● {}", js(&db()["MEDAL"][md.to_string()], "n")), cx + cw - 14.0 * s, cy + 58.0 * s, 12.0, true, Align::Right, mc);
                }
                if !locked && g.clicked(cx, cy, cw, ch) {
                    g.st.sfx.push("click");
                    start = Some(e.clone());
                }
            }
            let n = t["events"].as_array().map(|a| a.len()).unwrap_or(0);
            y += ((n + cols - 1) / cols) as f32 * (ch + 10.0 * s) + 10.0 * s;
        }
        g.end_scroll();
        if let Some(e) = start {
            self.start(Pending::Race(Self::career_cfg(&e), None));
        }
    }

    // ---------------- garaj
    fn screen_garage(&mut self, g: &mut Gui) {
        if self.top_bar(g, "GARAJ") {
            self.screen = Screen::Menu;
            return;
        }
        let s = g.s;
        let h = g.h;
        let x = 24.0 * s;
        let y0 = 76.0 * s;
        let pw = (g.w * 0.46).clamp(520.0 * s, 760.0 * s);
        let tabs = ["ARAÇLAR", "PARÇALAR", "AYAR", "BOYA", "İSTATİSTİK", "GİZLİ KOD"];
        if let Some(i) = g.seg("g_tabs", x, y0, pw, 38.0 * s, &tabs, Some(self.g_tab)) {
            self.g_tab = i;
        }
        let py = y0 + 46.0 * s;
        let ph = h - py - 20.0 * s;
        g.panel(x, py, pw, ph);
        let car = car_by_id(&self.g_car);
        let owned = self.save.owns(&car.id);
        // sağ: araç başlığı
        let rx = g.w - 30.0 * s;
        g.text(&car.class.to_uppercase(), rx, y0 + 4.0 * s, 12.0, true, Align::Right, CYAN);
        g.text(&car.name, rx, y0 + 22.0 * s, 26.0, true, Align::Right, WHITE);
        let inner = (x + 18.0 * s, py + 16.0 * s, pw - 36.0 * s, ph - 32.0 * s);
        if self.g_tab != 0 && self.g_tab != 5 && !owned {
            g.wrap("Bu araca sahip değilsin. ARAÇLAR sekmesinden satın alabilirsin.", inner.0, inner.1, inner.2, 14.0, MUTED);
            return;
        }
        match self.g_tab {
            0 => self.g_cars(g, inner),
            1 => self.g_parts(g, inner, &car),
            2 => self.g_tune(g, inner, &car),
            3 => self.g_paint(g, inner, &car),
            4 => self.g_stats(g, inner, &car),
            _ => self.g_code(g, inner),
        }
    }

    fn g_cars(&mut self, g: &mut Gui, (x, y, w, h): (f32, f32, f32, f32)) {
        let s = g.s;
        let list: Vec<CarDef> = cars().into_iter().filter(|c| !c.exclusive || self.save.owns(&c.id)).collect();
        let rh = 74.0 * s;
        let content = list.len() as f32 * (rh + 8.0 * s);
        let mut yy = g.begin_scroll("g_cars", x, y, w + 10.0 * s, h, content);
        let sel = self.save.selected();
        for c in &list {
            if g.visible(yy, rh) {
                let on = c.id == self.g_car;
                let hov = g.over(x, yy, w, rh);
                g.ui.rect(x, yy, w, rh, if on { [0.0, 0.45, 0.6, 0.5] } else if hov { GLASS2 } else { [1.0, 1.0, 1.0, 0.03] });
                g.ui.rect(x, yy, 4.0 * s, rh, data::hex_srgb(&c.color, 1.0));
                g.text(&c.name, x + 16.0 * s, yy + 10.0 * s, 16.0, true, Align::Left, WHITE);
                g.text(&format!("{} · {:.0} HP · {} · {:.0} kg", c.class, c.hp, c.drive.name(), c.mass), x + 16.0 * s, yy + 34.0 * s, 11.5, false, Align::Left, MUTED);
                let owns = self.save.owns(&c.id);
                let tag = if c.id == sel { "SEÇİLİ".to_string() } else if owns { "SENİN".into() } else { fmt_money(c.price as f64) };
                g.text(&tag, x + w - 14.0 * s, yy + 12.0 * s, 14.0, true, Align::Right, if owns { GOOD } else { GOLD });
                if g.clicked(x, yy, w - 150.0 * s, rh) {
                    g.st.sfx.push("click");
                    self.g_car = c.id.clone();
                }
                let bx = x + w - 134.0 * s;
                let by = yy + rh - 36.0 * s;
                if owns {
                    if c.id != sel && g.button(&format!("gc_sel{}", c.id), bx, by, 120.0 * s, 28.0 * s, "SEÇ", 0) {
                        self.save.v["selected"] = json!(c.id);
                        self.g_car = c.id.clone();
                        self.save.persist();
                        let l = self.my_look_for(&c.id);
                        if let Some(n) = self.net.as_mut() {
                            n.set_look(l);
                        }
                    }
                } else {
                    let can = self.save.money() >= c.price as f64;
                    if g.button(&format!("gc_buy{}", c.id), bx, by, 120.0 * s, 28.0 * s, "SATIN AL", if can { 1 } else { 3 }) {
                        self.buy_car(&c.id);
                    }
                }
            }
            yy += rh + 8.0 * s;
        }
        g.end_scroll();
        let _ = h;
    }

    fn my_look_for(&self, id: &str) -> Value {
        let cs = self.save.cs(id);
        json!({ "carId": id, "parts": cs["parts"], "tune": cs["tune"], "paint": cs["paint"] })
    }

    fn buy_car(&mut self, id: &str) {
        let c = car_by_id(id);
        if self.save.owns(id) || self.save.money() < c.price as f64 {
            self.mix().sfx("error", 1.0);
            return;
        }
        self.save.add_money(-(c.price as f64));
        self.save.v["ownedCars"][id] = json!(true);
        self.save.v["selected"] = json!(id);
        self.g_car = id.into();
        self.save.persist();
        self.mix().sfx("buy", 1.0);
        self.toast("YENİ ARAÇ", &format!("{} garajında!", c.name), GOOD);
        let all = cars();
        let n = all.iter().filter(|c| self.save.owns(&c.id)).count();
        if n >= 3 {
            self.unlock("collector");
        }
        if all.iter().filter(|c| !c.exclusive).all(|c| self.save.owns(&c.id)) {
            self.unlock("all_cars");
        }
    }

    fn g_parts(&mut self, g: &mut Gui, (x, y, w, h): (f32, f32, f32, f32), car: &CarDef) {
        let s = g.s;
        let order = part_order();
        let rh = 92.0 * s;
        let content = order.len() as f32 * (rh + 8.0 * s);
        let mut yy = g.begin_scroll("g_parts", x, y, w + 10.0 * s, h, content);
        let mut act: Option<(String, usize)> = None;
        for k in order {
            if g.visible(yy, rh) {
                let p = &data::parts()[k];
                let cs = self.save.cs(&car.id).clone();
                let cur = cs["parts"][k].as_u64().unwrap_or(0) as usize;
                let lv = p["levels"].as_array().cloned().unwrap_or_default();
                g.ui.rect(x, yy, w, rh, [1.0, 1.0, 1.0, 0.03]);
                g.text(js(p, "name"), x + 14.0 * s, yy + 10.0 * s, 15.0, true, Align::Left, WHITE);
                g.text(js(&lv[cur.min(lv.len() - 1)], "n"), x + w - 14.0 * s, yy + 12.0 * s, 12.0, false, Align::Right, CYAN);
                let n = lv.len();
                let bw = (w - 28.0 * s - (n - 1) as f32 * 6.0 * s) / n as f32;
                for (i, l) in lv.iter().enumerate() {
                    let bx = x + 14.0 * s + i as f32 * (bw + 6.0 * s);
                    let by = yy + 40.0 * s;
                    let has = i == 0 || cs["owned"][k].as_array().map(|a| a.iter().any(|v| v.as_u64() == Some(i as u64))).unwrap_or(false);
                    let label = if i == cur { "TAKILI".to_string() } else if has { "TAK".into() } else { fmt_money(f(l, "p") as f64) };
                    let kind = if i == cur { 2 } else if has { 0 } else if self.save.money() >= f(l, "p") as f64 { 1 } else { 3 };
                    if g.button(&format!("gp_{k}_{i}"), bx, by, bw, 40.0 * s, &label, kind) && i != cur {
                        act = Some((k.to_string(), i));
                    }
                    if g.over(bx, by, bw, 40.0 * s) {
                        let tip = js(l, "n").to_string();
                        g.text(&tip, x + 14.0 * s + g.measure(js(p, "name"), 15.0, true) + 16.0 * s, yy + 13.0 * s, 11.5, false, Align::Left, MUTED);
                    }
                }
            }
            yy += rh + 8.0 * s;
        }
        g.end_scroll();
        if let Some((k, i)) = act {
            self.install_part(&car.id, &k, i);
        }
    }

    fn install_part(&mut self, id: &str, k: &str, i: usize) {
        let l = data::part_level(k, i).clone();
        let cs = self.save.cs(id).clone();
        let has = i == 0 || cs["owned"][k].as_array().map(|a| a.iter().any(|v| v.as_u64() == Some(i as u64))).unwrap_or(false);
        if !has {
            let p = f(&l, "p") as f64;
            if self.save.money() < p {
                self.mix().sfx("error", 1.0);
                return;
            }
            self.save.add_money(-p);
            let c = self.save.cs_mut(id);
            if !c["owned"][k].is_array() {
                c["owned"][k] = json!([0]);
            }
            c["owned"][k].as_array_mut().unwrap().push(json!(i));
            self.mix().sfx("buy", 1.0);
        } else {
            self.mix().sfx("click", 1.0);
        }
        self.save.cs_mut(id)["parts"][k] = json!(i);
        self.save.persist();
        if i >= 3 {
            self.unlock("tuner");
        }
        self.after_car_change(id);
    }

    fn after_car_change(&mut self, id: &str) {
        if self.save.selected() == id {
            let l = self.my_look_for(id);
            if let Some(n) = self.net.as_mut() {
                n.set_look(l);
            }
        }
    }

    fn g_tune(&mut self, g: &mut Gui, (x, y, w, h): (f32, f32, f32, f32), car: &CarDef) {
        let s = g.s;
        // ön ayarlar
        let presets = ["drift", "grip", "speed"];
        let pb = (w - 3.0 * 8.0 * s) / 4.0;
        for (i, p) in presets.iter().enumerate() {
            let pr = &db()["TUNE_PRESETS"][p];
            if g.button(&format!("gt_pr{p}"), x + i as f32 * (pb + 8.0 * s), y, pb, 34.0 * s, js(pr, "n"), 0) {
                let mut t = self.save.cs(&car.id)["tune"].clone();
                if let Some(o) = pr["v"].as_object() {
                    for (k, v) in o {
                        if k == "finalMul" {
                            t["final"] = json!(car.final_drive * v.as_f64().unwrap_or(1.0) as f32);
                        } else {
                            t[k] = v.clone();
                        }
                    }
                }
                self.save.cs_mut(&car.id)["tune"] = t;
                self.save.persist();
                self.after_car_change(&car.id);
            }
        }
        if g.button("gt_def", x + 3.0 * (pb + 8.0 * s), y, pb, 34.0 * s, "VARSAYILAN", 0) {
            self.save.cs_mut(&car.id)["tune"] = data::default_tune(car);
            self.save.persist();
            self.after_car_change(&car.id);
        }
        let y = y + 46.0 * s;
        let h = h - 46.0 * s;
        let groups = db()["TUNE"].as_array().cloned().unwrap_or_default();
        let rh = 46.0 * s;
        let items = |gr: &Value| -> Vec<Value> { gr["items"].as_array().cloned().unwrap_or_default().into_iter().filter(|it| !(it["awd"].as_bool() == Some(true) && car.drive != Drive::Awd)).collect() };
        let content: f32 = groups.iter().map(|gr| 34.0 * s + items(gr).len() as f32 * rh).sum();
        let mut yy = g.begin_scroll("g_tune", x, y, w + 10.0 * s, h, content);
        let cs = self.save.cs(&car.id).clone();
        let mut changed: Option<(String, f32)> = None;
        for gr in &groups {
            g.header(js(gr, "group"), x, yy + 6.0 * s);
            yy += 34.0 * s;
            for it in items(gr) {
                if g.visible(yy, rh) {
                    let k = js(&it, "k").to_string();
                    let req = &it["req"];
                    let mut locked: Option<String> = None;
                    if let Some(rp) = req[0].as_str() {
                        let need = req[1].as_u64().unwrap_or(1);
                        let have = cs["parts"][rp].as_u64().unwrap_or(0);
                        if have < need {
                            locked = Some(format!("KİLİTLİ — {} Sv.{need} gerekli", js(&data::parts()[rp], "name")));
                        }
                    }
                    if k == "diffLock" && locked.is_none() {
                        let dl = cs["parts"]["diff"].as_u64().unwrap_or(0) as usize;
                        if !data::part_level("diff", dl)["tunable"].as_bool().unwrap_or(false) {
                            locked = Some("KİLİTLİ — ayarlanabilir diferansiyel gerekli".into());
                        }
                    }
                    let (mn, mx, st) = (f(&it, "min"), f(&it, "max"), f(&it, "s"));
                    let val = cs["tune"][&k].as_f64().map(|v| v as f32).unwrap_or(f(&it, "d"));
                    g.text(js(&it, "l"), x + 4.0 * s, yy + 4.0 * s, 13.0, false, Align::Left, if locked.is_some() { with_a(WHITE, 0.4) } else { WHITE });
                    let dec = if st < 0.1 { 2 } else if st < 1.0 { 1 } else { 0 };
                    let vt = format!("{:.*} {}", dec, val, js(&it, "u"));
                    if let Some(l) = &locked {
                        g.text(l, x + w, yy + 4.0 * s, 11.0, false, Align::Right, with_a(MUTED, 0.8));
                    } else {
                        g.text(&vt, x + w, yy + 4.0 * s, 13.0, true, Align::Right, CYAN);
                        if let Some(v) = g.slider(&format!("gt_{k}"), x + 4.0 * s, yy + 20.0 * s, w - 8.0 * s, val, mn, mx, st) {
                            changed = Some((k.clone(), v));
                        }
                    }
                }
                yy += rh;
            }
        }
        g.end_scroll();
        if let Some((k, v)) = changed {
            self.save.cs_mut(&car.id)["tune"][&k] = json!((v * 1000.0).round() / 1000.0);
            self.save.mark();
        }
        if g.slider_released() && self.save_dirty_tune(&car.id) {
            self.after_car_change(&car.id);
        }
    }

    fn save_dirty_tune(&mut self, _id: &str) -> bool {
        self.save.flush();
        true
    }

    fn g_paint(&mut self, g: &mut Gui, (x, y, w, _h): (f32, f32, f32, f32), car: &CarDef) {
        let s = g.s;
        let cs = self.save.cs(&car.id).clone();
        let factory = cs["paint"]["factory"].as_bool() != Some(false);
        let mut yy = y;
        g.text("Fabrika boyası", x, yy + 3.0 * s, 14.0, true, Align::Left, WHITE);
        let mut set: Option<(&str, Value)> = None;
        if g.toggle("gpa_fac", x + w - 46.0 * s, yy, factory) {
            set = Some(("factory", json!(!factory)));
        }
        yy += 34.0 * s;
        g.wrap("Fabrika boyası açıkken aracın orijinal model renkleri kullanılır. Renk ya da kaplama seçince özel boyaya geçilir.", x, yy, w, 11.5, MUTED);
        yy += 44.0 * s;
        g.header("RENK", x, yy);
        yy += 32.0 * s;
        let presets = db()["PAINT_PRESETS"].as_array().cloned().unwrap_or_default();
        let sw = (w - 5.0 * 8.0 * s) / 6.0;
        let cur = cs["paint"]["color"].as_str().unwrap_or(&car.color).to_lowercase();
        for (i, c) in presets.iter().enumerate() {
            let c = c.as_str().unwrap_or("#888888");
            let cx = x + (i % 6) as f32 * (sw + 8.0 * s);
            let cy = yy + (i / 6) as f32 * (46.0 * s);
            let on = !factory && cur == c.to_lowercase();
            if on {
                g.ui.rect(cx - 3.0 * s, cy - 3.0 * s, sw + 6.0 * s, 44.0 * s, WHITE);
            }
            g.ui.rect(cx, cy, sw, 38.0 * s, data::hex_srgb(c, 1.0));
            if g.clicked(cx, cy, sw, 38.0 * s) {
                g.st.sfx.push("click");
                set = Some(("color", json!(c)));
            }
        }
        yy += ((presets.len() + 5) / 6) as f32 * 46.0 * s + 10.0 * s;
        // ince renk ayarı: R G B
        let rgbv = data::hex_srgb(&cur, 1.0);
        let mut nc = [rgbv[0], rgbv[1], rgbv[2]];
        let mut moved = false;
        for (k, lbl) in ["R", "G", "B"].iter().enumerate() {
            g.text(lbl, x, yy + 3.0 * s, 13.0, true, Align::Left, MUTED);
            if let Some(v) = g.slider(&format!("gpa_c{k}"), x + 26.0 * s, yy, w - 26.0 * s, nc[k], 0.0, 1.0, 1.0 / 255.0) {
                nc[k] = v;
                moved = true;
            }
            yy += 30.0 * s;
        }
        if moved {
            let hx = format!("#{:02x}{:02x}{:02x}", (nc[0] * 255.0).round() as u8, (nc[1] * 255.0).round() as u8, (nc[2] * 255.0).round() as u8);
            set = Some(("color", json!(hx)));
        }
        yy += 10.0 * s;
        g.header("KAPLAMA", x, yy);
        yy += 32.0 * s;
        let fins: Vec<(String, String)> = db()["FINISHES"].as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string())).collect()).unwrap_or_default();
        let fl: Vec<&str> = fins.iter().map(|x| x.1.as_str()).collect();
        let curf = cs["paint"]["finish"].as_str().unwrap_or("parlak");
        if let Some(i) = g.seg("gpa_fin", x, yy, w, 36.0 * s, &fl, if factory { None } else { fins.iter().position(|x| x.0 == curf) }) {
            set = Some(("finish", json!(fins[i].0)));
        }
        if let Some((k, v)) = set {
            let p = &mut self.save.cs_mut(&car.id)["paint"];
            p[k] = v;
            if k != "factory" {
                p["factory"] = json!(false);
            }
            if moved {
                self.save.mark();
            } else {
                self.save.persist();
            }
            self.after_car_change(&car.id);
        }
    }

    fn g_stats(&mut self, g: &mut Gui, (x, y, w, h): (f32, f32, f32, f32), car: &CarDef) {
        let s = g.s;
        let cs = self.save.cs(&car.id).clone();
        let mut c2 = car.clone();
        if let Some(k) = self.models.kit(&c2.model) {
            data::apply_kit_dims(&mut c2, &k);
        }
        let sp = compute_spec(&c2, &cs);
        let rt = data::rating_of(&sp);
        let mut yy = y;
        g.wrap(&car.desc, x, yy, w, 12.5, MUTED);
        yy += 50.0 * s;
        for (lbl, v) in [("GÜÇ", rt.power), ("HIZ", rt.speed), ("YOL TUTUŞ", rt.grip), ("HIZLANMA", rt.accel), ("FREN", rt.brake)] {
            g.text(lbl, x, yy, 12.0, true, Align::Left, MUTED);
            g.bar(x + 110.0 * s, yy + 4.0 * s, w - 110.0 * s, 8.0 * s, v, PINK);
            yy += 24.0 * s;
        }
        yy += 6.0 * s;
        let hp = sp.hp * (1.0 + sp.boost * 0.8);
        let info = [
            ("Güç", format!("{:.0} HP", hp)),
            ("Ağırlık", format!("{:.0} kg", sp.mass)),
            ("Çekiş", sp.drive.name().to_string()),
            ("Tavan hız", if sp.unlimited { "sınırsız".into() } else { format!("~{:.0} km/s", rt.top) }),
            ("Devir sınırı", format!("{:.0} d/dk", sp.redline)),
            ("Vites", format!("{} ileri", sp.gears.len())),
        ];
        for (i, (k, v)) in info.iter().enumerate() {
            let cx = x + (i % 3) as f32 * (w / 3.0);
            let cy = yy + (i / 3) as f32 * 40.0 * s;
            g.text(k, cx, cy, 11.0, false, Align::Left, MUTED);
            g.text(v, cx, cy + 15.0 * s, 15.0, true, Align::Left, WHITE);
        }
        yy += 90.0 * s;
        // dyno
        g.header("DYNO", x, yy);
        yy += 30.0 * s;
        let gh = (y + h - yy - 10.0 * s).max(80.0 * s);
        g.ui.rect(x, yy, w, gh, [0.0, 0.0, 0.0, 0.35]);
        let n = 64;
        let r0 = sp.idle.max(800.0);
        let r1 = sp.redline;
        let mut pts_t = Vec::new();
        let mut pts_p = Vec::new();
        let mut tmax: f32 = 1.0;
        let mut pmax: f32 = 1.0;
        for i in 0..=n {
            let rpm = r0 + (r1 - r0) * i as f32 / n as f32;
            let boost = 1.0 + sp.boost * ((rpm - 1800.0) / 2200.0).clamp(0.0, 1.0);
            let t = sp.peak_torque * data::torque_shape(rpm, sp.peak_rpm, sp.redline, sp.ev) * boost;
            let p = t * rpm / 7121.0;
            tmax = tmax.max(t);
            pmax = pmax.max(p);
            pts_t.push((rpm, t));
            pts_p.push((rpm, p));
        }
        let ymax = tmax.max(pmax) * 1.1;
        let px = |r: f32| x + 8.0 * s + (r - r0) / (r1 - r0) * (w - 16.0 * s);
        let py = |v: f32| yy + gh - 8.0 * s - v / ymax * (gh - 24.0 * s);
        for k in 1..4 {
            let gy = yy + gh * k as f32 / 4.0;
            g.ui.rect(x, gy, w, 1.0, [1.0, 1.0, 1.0, 0.06]);
        }
        for i in 1..pts_t.len() {
            g.ui.line(px(pts_t[i - 1].0), py(pts_t[i - 1].1), px(pts_t[i].0), py(pts_t[i].1), 2.5 * s, CYAN);
            g.ui.line(px(pts_p[i - 1].0), py(pts_p[i - 1].1), px(pts_p[i].0), py(pts_p[i].1), 2.5 * s, PINK);
        }
        g.text(&format!("Tork (en çok {:.0} Nm)", tmax), x + 12.0 * s, yy + 8.0 * s, 11.5, true, Align::Left, CYAN);
        g.text(&format!("Güç (en çok {:.0} HP)", pmax), x + w - 12.0 * s, yy + 8.0 * s, 11.5, true, Align::Right, PINK);
        g.text(&format!("{:.0}", r0), x + 8.0 * s, yy + gh - 22.0 * s, 10.0, false, Align::Left, MUTED);
        g.text(&format!("{:.0} d/dk", r1), x + w - 8.0 * s, yy + gh - 22.0 * s, 10.0, false, Align::Right, MUTED);
    }

    fn g_code(&mut self, g: &mut Gui, (x, y, w, _h): (f32, f32, f32, f32)) {
        let s = g.s;
        let mut yy = y;
        g.header("GİZLİ KOD", x, yy);
        yy += 34.0 * s;
        g.wrap("Bir kodun varsa buraya yaz. Doğru kod sana özel bir araç açar.", x, yy, w, 12.5, MUTED);
        yy += 40.0 * s;
        let mut code = std::mem::take(&mut self.code_in);
        let enter = g.text_input("g_code", x, yy, w - 150.0 * s, 40.0 * s, &mut code, 32, "KOD");
        let go = g.button("g_code_go", x + w - 140.0 * s, yy, 140.0 * s, 40.0 * s, "KULLAN", 1) || enter;
        self.code_in = code;
        yy += 56.0 * s;
        if go && !self.code_in.trim().is_empty() {
            match data::redeem_code(&self.code_in) {
                Some(id) => {
                    let c = car_by_id(id);
                    if self.save.owns(id) {
                        self.code_msg = Some((format!("{} zaten garajında.", c.name), true));
                    } else {
                        self.save.v["ownedCars"][id] = json!(true);
                        self.save.v["selected"] = json!(id);
                        self.g_car = id.into();
                        self.save.persist();
                        self.mix().sfx("levelup", 1.0);
                        self.toast("GİZLİ ARAÇ AÇILDI", &c.name, GOLD);
                        self.code_msg = Some((format!("{} açıldı ve seçildi!", c.name), true));
                    }
                    self.code_in.clear();
                }
                None => {
                    self.mix().sfx("error", 1.0);
                    self.code_msg = Some(("Geçersiz kod.".into(), false));
                }
            }
        }
        if let Some((m, ok)) = &self.code_msg {
            g.text(m, x, yy, 14.0, true, Align::Left, if *ok { GOOD } else { BAD });
        }
    }

    // ---------------- ayarlar
    fn screen_settings(&mut self, g: &mut Gui) {
        if self.top_bar(g, "AYARLAR") {
            self.save.persist();
            self.screen = Screen::Menu;
            return;
        }
        self.settings_body(g, false);
    }

    fn settings_body(&mut self, g: &mut Gui, compact: bool) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let pw = (w * 0.6).clamp(520.0 * s, 820.0 * s);
        let x = if compact { (w - pw) / 2.0 } else { 30.0 * s };
        let y0 = if compact { 110.0 * s } else { 80.0 * s };
        let ph = h - y0 - if compact { 90.0 * s } else { 24.0 * s };
        g.panel(x, y0, pw, ph);
        enum R {
            H(&'static str),
            T(&'static str, &'static str),
            S(&'static str, &'static str, f32, f32, f32, u8),
            G(&'static str, &'static str, &'static [&'static str], &'static [&'static str]),
            Name,
            Full,
        }
        let rows = [
            R::H("GÖRÜNTÜ"),
            R::Full,
            R::T("shadows", "Gölgeler"),
            R::T("bloom", "Parlama (bloom)"),
            R::S("resScale", "Çözünürlük ölçeği", 0.5, 1.0, 0.05, 1),
            R::S("fov", "Görüş açısı (FOV)", 50.0, 90.0, 1.0, 2),
            R::S("shake", "Kamera sarsıntısı", 0.0, 1.5, 0.05, 1),
            R::T("showFps", "FPS göster"),
            R::G("units", "Hız birimi", &["kmh", "mph"], &["km/s", "mph"]),
            R::G("camera", "Varsayılan kamera", &["0", "1", "2", "3"], &["Takip", "Yakın", "Kaput", "Tampon"]),
            R::H("SES"),
            R::S("master", "Ana ses", 0.0, 1.0, 0.01, 0),
            R::S("engineVol", "Motor sesi", 0.0, 1.0, 0.01, 0),
            R::S("sfxVol", "Efektler", 0.0, 1.0, 0.01, 0),
            R::S("music", "Menü müziği", 0.0, 1.0, 0.01, 0),
            R::H("SÜRÜŞ"),
            R::G("driveModel", "Sürüş modeli", &["arcade", "sim", "drift"], &["Arcade", "Simülasyon", "Drift"]),
            R::G("gearbox", "Şanzıman", &["auto", "manual"], &["Otomatik", "Manuel (E/Q)"]),
            R::T("abs", "ABS"),
            R::T("tcs", "Çekiş kontrolü (TCS)"),
            R::S("driftAssist", "Drift yardımı", 0.0, 1.0, 0.05, 0),
            R::S("steerSens", "Direksiyon hassasiyeti", 0.5, 1.8, 0.05, 1),
            R::H("PROFİL"),
            R::Name,
        ];
        let rh = 44.0 * s;
        let content: f32 = rows.iter().map(|r| if matches!(r, R::H(_)) { 40.0 * s } else { rh }).sum::<f32>() + 10.0 * s;
        let ix = x + 22.0 * s;
        let iw = pw - 44.0 * s;
        let mut yy = g.begin_scroll(if compact { "set_c" } else { "set" }, x, y0 + 10.0 * s, pw - 6.0 * s, ph - 20.0 * s, content);
        let cw = (iw * 0.48).min(340.0 * s);
        let cx = ix + iw - cw;
        let mut audio = false;
        for r in rows.iter() {
            match r {
                R::H(t) => {
                    g.header(t, ix, yy + 12.0 * s);
                    yy += 40.0 * s;
                    continue;
                }
                _ => {}
            }
            if !g.visible(yy, rh) {
                yy += rh;
                continue;
            }
            g.ui.rect(ix, yy + rh - 1.0, iw, 1.0, [1.0, 1.0, 1.0, 0.05]);
            match r {
                R::T(k, l) => {
                    g.text(l, ix, yy + 12.0 * s, 14.0, false, Align::Left, WHITE);
                    let on = self.save.sb(k);
                    if g.toggle(&format!("st_{k}"), ix + iw - 46.0 * s, yy + 10.0 * s, on) {
                        self.save.v["settings"][*k] = json!(!on);
                        self.save.persist();
                        if *k == "shadows" || *k == "bloom" {
                            self.apply_gfx = true;
                        }
                    }
                }
                R::S(k, l, mn, mx, st, fmt) => {
                    g.text(l, ix, yy + 12.0 * s, 14.0, false, Align::Left, WHITE);
                    let v = self.save.sf(k);
                    let vt = match fmt {
                        0 => format!("{:.0}%", v * 100.0),
                        1 => format!("{:.2}", v),
                        _ => format!("{:.0}°", v),
                    };
                    g.text(&vt, cx - 12.0 * s, yy + 12.0 * s, 13.0, true, Align::Right, CYAN);
                    if let Some(nv) = g.slider(&format!("st_{k}"), cx, yy + 11.0 * s, cw, v, *mn, *mx, *st) {
                        self.save.v["settings"][*k] = json!((nv * 1000.0).round() / 1000.0);
                        self.save.mark();
                        if matches!(*k, "master" | "engineVol" | "sfxVol" | "music") {
                            audio = true;
                        }
                        if *k == "resScale" {
                            self.apply_gfx = true;
                        }
                    }
                }
                R::G(k, l, vals, labels) => {
                    g.text(l, ix, yy + 12.0 * s, 14.0, false, Align::Left, WHITE);
                    let cur = &self.save.v["settings"][*k];
                    let sel = vals.iter().position(|v| cur.as_str() == Some(*v) || cur.as_u64().map(|n| n.to_string()) == Some(v.to_string()));
                    if let Some(i) = g.seg(&format!("st_{k}"), cx, yy + 6.0 * s, cw, 32.0 * s, labels, sel) {
                        let v = vals[i];
                        self.save.v["settings"][*k] = if *k == "camera" { json!(v.parse::<u32>().unwrap_or(0)) } else { json!(v) };
                        self.save.persist();
                    }
                }
                R::Name => {
                    g.text("Pilot adı (çok oyunculu)", ix, yy + 12.0 * s, 14.0, false, Align::Left, WHITE);
                    let mut n = self.save.name().to_string();
                    let before = n.clone();
                    g.text_input("st_name", cx, yy + 4.0 * s, cw, 36.0 * s, &mut n, 16, "Pilot");
                    if n != before {
                        self.save.v["name"] = json!(n);
                        self.save.mark();
                    }
                }
                R::Full => {
                    g.text("Tam ekran (F11)", ix, yy + 12.0 * s, 14.0, false, Align::Left, WHITE);
                    if g.toggle("st_full", ix + iw - 46.0 * s, yy + 10.0 * s, self.fullscreen) {
                        self.fullscreen = !self.fullscreen;
                        self.apply_gfx = true;
                    }
                }
                R::H(_) => {}
            }
            yy += rh;
        }
        g.end_scroll();
        if audio {
            self.apply_audio_settings();
        }
        if g.slider_released() {
            self.save.flush();
        }
    }

    fn screen_help(&mut self, g: &mut Gui) {
        if self.top_bar(g, "YARDIM & BAŞARIMLAR") {
            self.screen = Screen::Menu;
            return;
        }
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let x = 30.0 * s;
        let y0 = 80.0 * s;
        let cw = (w - 70.0 * s) / 2.0;
        let ph = h - y0 - 24.0 * s;
        g.panel(x, y0, cw, ph);
        let mut y = y0 + 18.0 * s;
        g.header("KLAVYE", x + 20.0 * s, y);
        y += 32.0 * s;
        let keys = [
            ("W / ↑", "Gaz"),
            ("S / ↓", "Fren / geri"),
            ("A D / ← →", "Direksiyon"),
            ("Boşluk", "El freni (drift)"),
            ("Shift / N", "Nitro"),
            ("E / Q", "Vites yükselt / düşür (manuel)"),
            ("C", "Kamera değiştir"),
            ("R", "Piste geri dön"),
            ("T / Geri Sil", "Geri sar"),
            ("O", "Otopilot"),
            ("B", "Arkaya bak"),
            ("Esc", "Duraklat"),
            ("F11", "Tam ekran"),
        ];
        for (k, d) in keys {
            g.text(k, x + 20.0 * s, y, 13.0, true, Align::Left, CYAN);
            g.text(d, x + 170.0 * s, y, 13.0, false, Align::Left, WHITE);
            y += 22.0 * s;
        }
        y += 12.0 * s;
        g.header("OYUN KUMANDASI", x + 20.0 * s, y);
        y += 32.0 * s;
        let pads = [("RT / LT", "Gaz / fren"), ("Sol çubuk", "Direksiyon"), ("A", "El freni"), ("X / B", "Nitro"), ("RB / LB", "Vites"), ("Y", "Kamera"), ("Back", "Piste dön"), ("Start", "Duraklat")];
        for (k, d) in pads {
            g.text(k, x + 20.0 * s, y, 13.0, true, Align::Left, CYAN);
            g.text(d, x + 170.0 * s, y, 13.0, false, Align::Left, WHITE);
            y += 22.0 * s;
        }
        y += 10.0 * s;
        g.wrap("Menüler fareyle kullanılır. Kayıt dosyası: Windows'ta %APPDATA%\\ApexRacing\\save.json", x + 20.0 * s, y, cw - 40.0 * s, 11.5, MUTED);
        // başarımlar
        let ax = x + cw + 10.0 * s;
        g.panel(ax, y0, cw, ph);
        let list = db()["ACHIEVEMENTS"].as_array().cloned().unwrap_or_default();
        let got = list.iter().filter(|a| self.save.v["ach"][js(a, "id")].as_bool().unwrap_or(false)).count();
        g.header(&format!("BAŞARIMLAR · {got}/{}", list.len()), ax + 20.0 * s, y0 + 18.0 * s);
        let rh = 50.0 * s;
        let mut yy = g.begin_scroll("ach", ax + 10.0 * s, y0 + 54.0 * s, cw - 16.0 * s, ph - 64.0 * s, list.len() as f32 * rh);
        for a in &list {
            if g.visible(yy, rh) {
                let ok = self.save.v["ach"][js(a, "id")].as_bool().unwrap_or(false);
                let c = if ok { GOLD } else { with_a(WHITE, 0.35) };
                g.text(if ok { "★" } else { "■" }, ax + 18.0 * s, yy + 8.0 * s, 18.0, true, Align::Left, c);
                g.text(js(a, "n"), ax + 50.0 * s, yy + 6.0 * s, 14.0, true, Align::Left, if ok { WHITE } else { with_a(WHITE, 0.55) });
                g.text(js(a, "d"), ax + 50.0 * s, yy + 26.0 * s, 11.5, false, Align::Left, MUTED);
                g.text(&fmt_money(f(a, "r") as f64), ax + cw - 30.0 * s, yy + 14.0 * s, 13.0, true, Align::Right, c);
            }
            yy += rh;
        }
        g.end_scroll();
        let _ = self.ach_scroll_dummy;
    }

    // ---------------- çok oyunculu
    fn screen_mp(&mut self, g: &mut Gui) {
        let in_lobby = self.net.is_some();
        if self.top_bar(g, if in_lobby { "ÇOK OYUNCULU · LOBİ" } else { "ÇOK OYUNCULU" }) {
            if let Some(n) = self.net.as_mut() {
                n.leave();
            }
            self.net = None;
            self.scanner = None;
            self.screen = Screen::Menu;
            return;
        }
        if in_lobby {
            self.mp_lobby(g);
        } else {
            self.mp_entry(g);
        }
    }

    fn mp_entry(&mut self, g: &mut Gui) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        if self.scanner.is_none() {
            self.scanner = Some(Scanner::new());
        }
        let x = 30.0 * s;
        let y0 = 80.0 * s;
        let cw = (w - 70.0 * s) / 2.0;
        let ph = h - y0 - 24.0 * s;
        g.panel(x, y0, cw, ph);
        let ix = x + 22.0 * s;
        let iw = cw - 44.0 * s;
        let mut y = y0 + 18.0 * s;
        g.header("PİLOT", ix, y);
        y += 32.0 * s;
        let mut n = self.save.name().to_string();
        let before = n.clone();
        g.text_input("mp_name", ix, y, iw, 40.0 * s, &mut n, 16, "Pilot adı");
        if n != before {
            self.save.v["name"] = json!(n);
            self.save.mark();
        }
        y += 56.0 * s;
        g.header("ODA KUR", ix, y);
        y += 32.0 * s;
        g.wrap("Odayı sen kurarsın; arkadaşların aynı ağdaysa oda listesinde görür, değilse IP adresinle bağlanır (internet için UDP 47800 portunu yönlendirmen gerekir).", ix, y, iw, 12.0, MUTED);
        y += 62.0 * s;
        if g.button("mp_host", ix, y, iw, 48.0 * s, "ODA KUR", 1) {
            self.save.persist();
            match Net::host(self.save.name(), self.my_look()) {
                Ok(n) => {
                    self.net = Some(n);
                    self.scanner = None;
                    self.mp_err = None;
                }
                Err(e) => self.mp_err = Some(e),
            }
        }
        y += 64.0 * s;
        g.header("IP İLE KATIL", ix, y);
        y += 32.0 * s;
        let mut ip = std::mem::take(&mut self.join_ip);
        let enter = g.text_input("mp_ip", ix, y, iw - 150.0 * s, 42.0 * s, &mut ip, 40, "ör. 192.168.1.20");
        let go = g.button("mp_join", ix + iw - 140.0 * s, y, 140.0 * s, 42.0 * s, "KATIL", 0) || enter;
        self.join_ip = ip;
        if go && !self.join_ip.trim().is_empty() {
            let a = self.join_ip.clone();
            self.join(&a);
        }
        y += 60.0 * s;
        if let Some(e) = &self.mp_err {
            g.wrap(e, ix, y, iw, 13.0, BAD);
        }
        // oda listesi
        let ax = x + cw + 10.0 * s;
        g.panel(ax, y0, cw, ph);
        g.header("YEREL AĞDAKİ ODALAR", ax + 22.0 * s, y0 + 18.0 * s);
        let mut yy = y0 + 56.0 * s;
        let rooms = self.scanner.as_ref().map(|sc| sc.rooms.clone()).unwrap_or_default();
        if let Some(e) = self.scanner.as_ref().and_then(|sc| sc.error.clone()) {
            g.wrap(&e, ax + 22.0 * s, yy, cw - 44.0 * s, 12.0, BAD);
            yy += 40.0 * s;
        }
        if rooms.is_empty() {
            let dots = ".".repeat(((self.t * 2.0) as usize % 3) + 1);
            g.text(&format!("Odalar aranıyor{dots}"), ax + 22.0 * s, yy, 14.0, false, Align::Left, MUTED);
            yy += 30.0 * s;
            g.wrap("Aynı Wi-Fi / kablolu ağdaki odalar burada otomatik görünür. Görünmüyorsa güvenlik duvarı izin vermiyor olabilir; IP ile katılmayı dene.", ax + 22.0 * s, yy, cw - 44.0 * s, 12.0, MUTED);
        }
        let mut join_to = None;
        for (ip, name, n, track, _) in rooms {
            let tn = data::tracks().into_iter().find(|t| t.id == track).map(|t| t.name).unwrap_or("");
            let bx = ax + 22.0 * s;
            let bw = cw - 44.0 * s;
            let hov = g.over(bx, yy, bw, 60.0 * s);
            g.ui.rect(bx, yy, bw, 60.0 * s, if hov { GLASS2 } else { [1.0, 1.0, 1.0, 0.04] });
            g.text(&format!("{name} odası"), bx + 14.0 * s, yy + 9.0 * s, 15.0, true, Align::Left, WHITE);
            g.text(&format!("{ip} · {tn} · {n}/8 oyuncu"), bx + 14.0 * s, yy + 33.0 * s, 12.0, false, Align::Left, MUTED);
            g.text("KATIL ▶", bx + bw - 14.0 * s, yy + 20.0 * s, 14.0, true, Align::Right, CYAN);
            if g.clicked(bx, yy, bw, 60.0 * s) {
                g.st.sfx.push("click");
                join_to = Some(ip);
            }
            yy += 68.0 * s;
        }
        if let Some(ip) = join_to {
            self.join(&ip);
        }
        g.text("Not: çok oyunculu yalnızca bu yerel sürümle çalışır (web sürümüyle birlikte oynanamaz).", ax + 22.0 * s, y0 + ph - 30.0 * s, 11.0, false, Align::Left, with_a(MUTED, 0.7));
    }

    fn join(&mut self, addr: &str) {
        self.save.persist();
        match Net::join(addr, self.save.name(), self.my_look()) {
            Ok(n) => {
                self.net = Some(n);
                self.scanner = None;
                self.mp_err = None;
            }
            Err(e) => self.mp_err = Some(e),
        }
    }

    fn mp_lobby(&mut self, g: &mut Gui) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let Some(net) = self.net.as_mut() else { return };
        let x = 30.0 * s;
        let y0 = 80.0 * s;
        let cw = (w - 70.0 * s) / 2.0;
        let ph = h - y0 - 24.0 * s;
        // sol: oyuncular + oda ayarları
        g.panel(x, y0, cw, ph);
        let ix = x + 22.0 * s;
        let iw = cw - 44.0 * s;
        let mut y = y0 + 18.0 * s;
        if !net.connected {
            g.text(&net.status, ix, y, 15.0, true, Align::Left, CYAN);
            return;
        }
        let ip = if net.is_host { format!("Adresin: {}:{}", net.lan_ip.clone().unwrap_or("?".into()), net::PORT) } else { format!("Gecikme: {:.0} ms", net.ping_ms) };
        g.header(&format!("OYUNCULAR · {}/8", net.players.len()), ix, y);
        g.text(&ip, ix + iw, y + 2.0 * s, 12.0, true, Align::Right, CYAN);
        y += 34.0 * s;
        for p in net.players.clone() {
            let me = p.id == net.my_id;
            g.ui.rect(ix, y, iw, 40.0 * s, if me { [0.0, 0.45, 0.6, 0.35] } else { [1.0, 1.0, 1.0, 0.04] });
            let cn = car_by_id(p.look["carId"].as_str().unwrap_or("ctsv"));
            g.ui.rect(ix, y, 4.0 * s, 40.0 * s, data::hex_srgb(p.look["paint"]["color"].as_str().unwrap_or(&cn.color), 1.0));
            g.text(&format!("{}{}", p.name, if p.host { "  (HOST)" } else { "" }), ix + 14.0 * s, y + 5.0 * s, 14.0, true, Align::Left, WHITE);
            g.text(&cn.name, ix + 14.0 * s, y + 23.0 * s, 11.0, false, Align::Left, MUTED);
            let (t, c) = if p.host || p.ready { ("HAZIR", GOOD) } else { ("BEKLİYOR", MUTED) };
            g.text(t, ix + iw - 12.0 * s, y + 12.0 * s, 13.0, true, Align::Right, c);
            y += 46.0 * s;
        }
        y += 10.0 * s;
        g.header("ODA", ix, y);
        y += 32.0 * s;
        let tr = track_list();
        let mut room = net.room.clone();
        let host = net.is_host;
        let mut changed = false;
        if host {
            let cols = 4;
            let tw = (iw - 3.0 * 6.0 * s) / cols as f32;
            for (i, t) in tr.iter().enumerate() {
                let cx = ix + (i % cols) as f32 * (tw + 6.0 * s);
                let cy = y + (i / cols) as f32 * 40.0 * s;
                if g.button(&format!("mpt{i}"), cx, cy, tw, 34.0 * s, t.name, if room.track == t.id { 2 } else { 0 }) {
                    room.track = t.id.into();
                    changed = true;
                }
            }
            y += ((tr.len() + cols - 1) / cols) as f32 * 40.0 * s + 4.0 * s;
            let lw = 110.0 * s;
            g.text("Mod", ix, y + 7.0 * s, 13.0, true, Align::Left, WHITE);
            if let Some(i) = g.seg("mpm", ix + lw, y, iw - lw, 30.0 * s, &["Yarış", "Drift"], Some((room.mode == "drift") as usize)) {
                room.mode = ["race", "drift"][i].into();
                changed = true;
            }
            y += 36.0 * s;
            if room.mode == "race" {
                g.text("Tur", ix, y + 7.0 * s, 13.0, true, Align::Left, WHITE);
                let opts = [1u32, 2, 3, 5];
                if let Some(i) = g.seg("mpl", ix + lw, y, iw - lw, 30.0 * s, &["1", "2", "3", "5"], opts.iter().position(|&x| x == room.laps)) {
                    room.laps = opts[i];
                    changed = true;
                }
                y += 36.0 * s;
            }
            g.text("Zaman", ix, y + 7.0 * s, 13.0, true, Align::Left, WHITE);
            if let Some(i) = g.seg("mptod", ix + lw, y, iw - lw, 30.0 * s, &TOD_N, TODS.iter().position(|x| *x == room.tod)) {
                room.tod = TODS[i].into();
                changed = true;
            }
            y += 36.0 * s;
            g.text("Hava", ix, y + 7.0 * s, 13.0, true, Align::Left, WHITE);
            if let Some(i) = g.seg("mpw", ix + lw, y, iw - lw, 30.0 * s, &["Açık", "Yağmurlu"], Some((room.weather == "rain") as usize)) {
                room.weather = ["clear", "rain"][i].into();
                changed = true;
            }
            y += 46.0 * s;
        } else {
            let tn = tr.iter().find(|t| t.id == room.track).map(|t| t.name).unwrap_or("?");
            let md = if room.mode == "drift" { "Drift".to_string() } else { format!("Yarış · {} tur", room.laps) };
            g.text(&format!("{tn} · {md} · {} · {}", TOD_N[TODS.iter().position(|x| *x == room.tod).unwrap_or(0)], if room.weather == "rain" { "Yağmurlu" } else { "Açık" }), ix, y, 14.0, true, Align::Left, WHITE);
            y += 30.0 * s;
            g.text("Oda ayarlarını host belirler.", ix, y, 12.0, false, Align::Left, MUTED);
            y += 30.0 * s;
        }
        if changed {
            net.set_room(room);
        }
        let by = (y0 + ph - 70.0 * s).max(y);
        let mut leave = false;
        if host {
            let ok = net.all_ready();
            if g.button("mp_start", ix, by, iw * 0.62, 50.0 * s, if ok { "YARIŞI BAŞLAT ▶" } else { "HERKES HAZIR DEĞİL" }, if ok { 1 } else { 3 }) {
                net.start_race();
            }
        } else {
            let r = net.my_ready();
            if g.button("mp_ready", ix, by, iw * 0.62, 50.0 * s, if r { "HAZIRIM ✓" } else { "HAZIR OL" }, if r { 2 } else { 1 }) {
                net.set_ready(!r);
            }
        }
        if g.button("mp_leave", ix + iw * 0.62 + 10.0 * s, by, iw * 0.38 - 10.0 * s, 50.0 * s, "AYRIL", 0) {
            leave = true;
        }
        // sağ: sohbet
        let ax = x + cw + 10.0 * s;
        g.panel(ax, y0, cw, ph);
        g.header("SOHBET", ax + 22.0 * s, y0 + 18.0 * s);
        let lh = 22.0 * s;
        let max_lines = ((ph - 130.0 * s) / lh).max(1.0) as usize;
        let lines = net.chat.clone();
        let start = lines.len().saturating_sub(max_lines);
        let mut yy = y0 + 54.0 * s;
        for (name, text, sys) in &lines[start..] {
            if *sys {
                g.text(text, ax + 22.0 * s, yy, 12.5, false, Align::Left, with_a(CYAN, 0.85));
            } else {
                let nw = g.text(&format!("{name}:"), ax + 22.0 * s, yy, 12.5, true, Align::Left, PINK);
                g.text(text, ax + 28.0 * s + nw, yy, 12.5, false, Align::Left, WHITE);
            }
            yy += lh;
        }
        let mut msg = std::mem::take(&mut self.chat_in);
        let enter = g.text_input("mp_chat", ax + 22.0 * s, y0 + ph - 62.0 * s, cw - 150.0 * s, 42.0 * s, &mut msg, 200, "Mesaj yaz, Enter ile gönder");
        let send = g.button("mp_send", ax + cw - 120.0 * s, y0 + ph - 62.0 * s, 98.0 * s, 42.0 * s, "GÖNDER", 0) || enter;
        if send && !msg.trim().is_empty() {
            net.send_chat(&msg);
            msg.clear();
        }
        self.chat_in = msg;
        if leave {
            if let Some(n) = self.net.as_mut() {
                n.leave();
            }
            self.net = None;
        }
    }

    // ---------------- ağ olayları
    fn poll_net(&mut self, eng: &mut Engine, dt: f32) {
        if let Some(sc) = self.scanner.as_mut() {
            sc.poll();
        }
        let Some(net) = self.net.as_mut() else { return };
        net.poll();
        let evs: Vec<NetEvent> = net.events.drain(..).collect();
        let my_id = net.my_id.clone();
        for ev in evs {
            match ev {
                NetEvent::Start { grid, room, players } => {
                    if self.race.is_some() {
                        self.end_race();
                    }
                    let mode = if room.mode == "drift" { Mode::Drift } else { Mode::Race };
                    let cfg = RaceCfg { mode, track: room.track.clone(), laps: room.laps, opponents: 0, difficulty: "normal".into(), tod: race::tod_from(&room.tod), rain: room.weather == "rain", drift_time: 150.0, career: None };
                    let mp = MpRace { my_id: my_id.clone(), grid, order: Vec::new(), wait: true, go_in: None, dnf_t: None };
                    let pl = players.into_iter().map(|p| (p.id, p.name, p.look)).collect();
                    self.start(Pending::Race(cfg, Some((mp, pl))));
                }
                NetEvent::Go { delay } => {
                    if let Some(r) = self.race.as_mut() {
                        r.mp_go(delay);
                    }
                }
                NetEvent::State { id, s } => {
                    if let Some(r) = self.race.as_mut() {
                        r.on_net_state(&id, s);
                    }
                }
                NetEvent::Finish { id, time, best, score, dnf } => {
                    if let Some(r) = self.race.as_mut() {
                        r.on_net_finish(&id, time, best, score, dnf);
                    }
                }
                NetEvent::Order(o) => {
                    if let Some(m) = self.race.as_mut().and_then(|r| r.mp.as_mut()) {
                        m.order = o;
                    }
                }
                NetEvent::ToLobby => {
                    self.pending = None;
                    if self.race.is_some() {
                        self.end_race();
                    }
                    self.screen = Screen::Mp;
                }
                NetEvent::Left(id) => {
                    if let Some(r) = self.race.as_mut() {
                        r.remove_remote(&id);
                    }
                }
                NetEvent::Closed(msg) => {
                    self.net = None;
                    if self.race.as_ref().map(|r| r.mp.is_some()).unwrap_or(false) {
                        self.end_race();
                    }
                    self.pending = None;
                    self.screen = Screen::Mp;
                    self.mp_err = Some(msg.clone());
                    self.toast("BAĞLANTI", &msg, BAD);
                    return;
                }
            }
        }
        // yarış durumu yayını (20 Hz)
        self.net_t += dt;
        if let (Some(net), Some(r)) = (self.net.as_mut(), self.race.as_mut()) {
            if r.mp.is_some() {
                if self.net_t >= 0.05 {
                    self.net_t = 0.0;
                    net.send_state(&r.net_state());
                }
                if r.finished_now {
                    r.finished_now = false;
                    let p = &r.racers[r.player];
                    let score = (r.drift.total + r.drift.pts).round();
                    net.send_finish(p.finish_time.unwrap_or(r.race_time), p.best, score, p.dnf);
                }
            }
        }
        let _ = eng;
    }

    // ---------------- yarış karesi
    fn update_race(&mut self, eng: &mut Engine, dt: f32) {
        let sens = self.save.sf("steerSens").max(0.3);
        let mut inp = self.pad.read(&eng.input, dt, sens);
        let Some(race) = self.race.as_mut() else { return };
        let is_mp = race.mp.is_some();
        if let Some(t) = self.test.as_mut() {
            if !t.ap_on && race.state == RState::Race {
                inp.autopilot = true;
                t.ap_on = true;
            }
        }
        let i = &eng.input;
        if race.state == RState::Replay {
            if i.hit(Key::Space) {
                if let Some(rp) = race.replay.as_mut() {
                    rp.playing = !rp.playing;
                }
            }
            if i.hit(Key::ArrowLeft) {
                race.replay_seek(-5.0);
            }
            if i.hit(Key::ArrowRight) {
                race.replay_seek(5.0);
            }
            for (k, sp) in [(Key::Digit1, 0.25), (Key::Digit2, 1.0), (Key::Digit3, 2.0)] {
                if i.hit(k) {
                    if let Some(rp) = race.replay.as_mut() {
                        rp.speed = sp;
                    }
                }
            }
            if i.hit(Key::Tab) {
                race.replay_focus_next();
            }
            if i.hit(Key::Escape) || i.pad.hit[pad::START] {
                race.stop_replay();
                if let Some(r) = self.results.as_mut() {
                    r.hidden = false;
                }
            }
        } else if (i.hit(Key::Escape) || i.pad.hit[pad::START]) && self.results.as_ref().map(|r| r.hidden).unwrap_or(true) && self.gst.focus.is_none() {
            self.paused = !self.paused;
            self.gst.sfx.push(if self.paused { "back" } else { "click" });
        }
        let race = self.race.as_mut().unwrap();
        let frozen = self.paused && !is_mp;
        if self.paused || self.results.as_ref().map(|r| !r.hidden).unwrap_or(false) {
            inp.c = Controls { brake: if race.racers[race.player].finished { 0.4 } else { 0.0 }, ..Default::default() };
            inp.camera = false;
            inp.reset = false;
            inp.rewind = false;
            inp.autopilot = false;
        }
        if !frozen {
            race.update(dt, &inp);
        }
        self.mix().paused = frozen;
        let race = self.race.as_mut().unwrap();
        race.draw(&mut eng.frame, if frozen { 0.0 } else { dt });
        let (w, h) = eng.size();
        let show_hud = self.results.as_ref().map(|r| r.hidden).unwrap_or(true);
        if show_hud {
            race.draw_hud(&mut eng.ui, w as f32, h as f32, eng.fps);
        }
        // ---- ses
        let focus = race.replay.as_ref().map(|r| r.focus).unwrap_or(race.player);
        let v = &race.racers[focus].veh;
        let (mut slip, mut rough, mut roll, mut curb) = (0.0f32, 0.0f32, 0.0f32, 0u32);
        for w in &v.wheels {
            if !w.contact {
                continue;
            }
            use track::SurfKind::*;
            match w.surface {
                Asphalt | Curb | Concrete => slip = slip.max(w.slip_vel),
                _ => rough = rough.max((v.speed / 20.0).min(1.0)),
            }
            if w.surface == Curb {
                rough = rough.max(0.35 * (v.speed / 15.0).min(1.0));
                curb += 1;
            }
            roll += w.fz;
        }
        let cp = CarParams {
            rpm: v.rpm,
            thr: v.throttle_eff,
            boost: v.turbo,
            limiter: v.rev_limiter,
            vol: if race.cam_mode >= 2 { 1.15 } else { 1.0 },
            speed: v.speed,
            slip,
            rough,
            rolling: roll > 0.0,
            nitro: v.nitro_active,
            curb,
            speed_long: v.speed_long,
            wet: v.wet > 0.05,
        };
        let cam = eng.frame.camera;
        let fwd = (cam.target - cam.pos).normalize_or_zero();
        let right = fwd.cross(Vec3::Y).normalize_or_zero();
        let mut near: Vec<(f32, usize)> = race.racers.iter().enumerate().filter(|(k, _)| *k != focus).map(|(k, r)| (r.veh.pos.distance_squared(cam.pos), k)).filter(|(d, _)| *d < 200.0 * 200.0).collect();
        near.sort_by(|a, b| a.0.total_cmp(&b.0));
        let others: Vec<(u32, f32, f32, OtherCar)> = near
            .iter()
            .take(3)
            .map(|&(d2, k)| {
                let r = &race.racers[k];
                let d = d2.sqrt().max(1.0);
                let rel = (r.veh.pos - cam.pos) / d;
                let vr = -(r.veh.vel.dot(rel));
                let pitch = (343.0 / (343.0 - vr)).clamp(0.8, 1.25);
                let gain = 0.7 * 7.0 / (7.0 + 1.3 * (d - 7.0).max(0.0));
                (r.veh.spec.cyl, r.veh.spec.exhaust_tone, r.veh.spec.redline, OtherCar { rpm: r.veh.rpm, thr: r.veh.throttle_eff.max(0.3), gain, pan: rel.dot(right).clamp(-1.0, 1.0), pitch })
            })
            .collect();
        let sfx: Vec<(&'static str, f32)> = race.sfx.drain(..).collect();
        let unlocks: Vec<&'static str> = race.unlocks.drain(..).collect();
        let speed = v.speed;
        {
            let mixer = self.mixer.clone();
            let mut m = mixer.lock().unwrap_or_else(|e| e.into_inner());
            m.car_update(cp);
            m.others_update(&others);
            m.amb_speed(speed);
            for (n, a) in sfx {
                m.sfx(n, a);
            }
        }
        // istatistik: kat edilen yol
        if !frozen && race.state == RState::Race {
            let km = f(&self.save.v["stats"], "km") as f64 + (speed * dt) as f64 / 1000.0;
            self.save.v["stats"]["km"] = json!((km * 1000.0).round() / 1000.0);
        }
        // pist rekoru
        let race = self.race.as_ref().unwrap();
        if let Some(b) = race.record_best {
            let tr = race.cfg.track.clone();
            if self.save.best(&tr).map(|x| b < x - 1e-4).unwrap_or(true) {
                self.save.v["best"][&tr] = json!((b * 1000.0).round() / 1000.0);
                self.save.persist();
            }
        }
        for u in unlocks {
            self.unlock(u);
        }
        if self.race.as_ref().map(|r| r.want_results).unwrap_or(false) && self.results.is_none() {
            self.compute_results();
        }
        if let Some(r) = self.results.as_mut() {
            r.t += dt;
        }
    }

    fn overlay_race(&mut self, g: &mut Gui, dt: f32) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        if self.results.as_ref().map(|r| !r.hidden).unwrap_or(false) {
            self.results_ui(g, dt);
            return;
        }
        if !self.paused {
            return;
        }
        g.dim(0.55);
        let is_mp = self.race.as_ref().map(|r| r.mp.is_some()).unwrap_or(false);
        let pw = 380.0 * s;
        let px = (w - pw) / 2.0;
        let mut y = h * 0.24;
        g.ui.text_shadow("DURAKLATILDI", w / 2.0, y, 40.0 * s, Font::Bold, Align::Center, WHITE);
        y += 70.0 * s;
        if is_mp {
            g.text("Çok oyunculu yarışta oyun durmaz!", w / 2.0, y - 14.0 * s, 12.0, false, Align::Center, GOLD);
            y += 16.0 * s;
        }
        if g.button("pa_res", px, y, pw, 50.0 * s, "DEVAM ET", 1) {
            self.paused = false;
        }
        y += 60.0 * s;
        if !is_mp {
            if g.button("pa_rst", px, y, pw, 46.0 * s, "YENİDEN BAŞLAT", 0) {
                self.paused = false;
                if let Some(r) = self.race.as_mut() {
                    r.restart();
                }
                self.results = None;
            }
            y += 56.0 * s;
        }
        if g.button("pa_set", px, y, pw, 46.0 * s, "AYARLAR (ses)", 0) {
            self.paused_settings = !self.paused_settings;
        }
        y += 56.0 * s;
        if g.button("pa_quit", px, y, pw, 46.0 * s, if is_mp { "YARIŞTAN AYRIL" } else { "ANA MENÜ" }, 0) {
            self.paused = false;
            self.end_race();
            if is_mp {
                if let Some(n) = self.net.as_mut() {
                    n.leave();
                }
                self.net = None;
                self.screen = Screen::Mp;
            } else {
                self.screen = Screen::Menu;
            }
            return;
        }
        if self.paused_settings {
            // hızlı ses ayarları
            let bx = px + pw + 20.0 * s;
            let bw = 300.0 * s;
            let by = h * 0.24 + 70.0 * s;
            g.panel(bx, by, bw, 230.0 * s);
            let mut yy = by + 16.0 * s;
            let mut audio = false;
            for (k, l) in [("master", "Ana ses"), ("engineVol", "Motor"), ("sfxVol", "Efektler"), ("music", "Müzik")] {
                g.text(l, bx + 16.0 * s, yy, 12.0, true, Align::Left, WHITE);
                if let Some(v) = g.slider(&format!("pq_{k}"), bx + 16.0 * s, yy + 18.0 * s, bw - 32.0 * s, self.save.sf(k), 0.0, 1.0, 0.01) {
                    self.save.v["settings"][k] = json!((v * 100.0).round() / 100.0);
                    self.save.mark();
                    audio = true;
                }
                yy += 52.0 * s;
            }
            if audio {
                self.apply_audio_settings();
            }
        }
    }

    fn results_ui(&mut self, g: &mut Gui, dt: f32) {
        let s = g.s;
        let (w, h) = (g.w, g.h);
        let Some(res) = self.results.as_mut() else { return };
        let a = (res.t / 0.4).min(1.0);
        g.dim(0.6 * a);
        let race = self.race.as_ref().unwrap();
        let st = race.standings();
        let mode = race.cfg.mode;
        let is_mp = race.mp.is_some();
        let pw = (w * 0.7).clamp(600.0 * s, 980.0 * s);
        let px = (w - pw) / 2.0;
        let mut y = 50.0 * s;
        g.ui.text_shadow(&res.title, w / 2.0, y, 44.0 * s, Font::Bold, Align::Center, if res.title == "ZAFER!" { GOLD } else { WHITE });
        y += 66.0 * s;
        let rows = if mode == Mode::Time { 2 } else { st.len() + 1 };
        let rh = 34.0 * s;
        g.panel(px, y, pw, rows as f32 * rh + 20.0 * s);
        let mut yy = y + 10.0 * s;
        let fmt = fmt_time;
        if mode == Mode::Time {
            let p = &race.racers[race.player];
            let cols = ["EN İYİ TUR", "REKOR", "TOPLAM SÜRE"];
            let vals = [p.best.map(fmt).unwrap_or("-:--.---".into()), self.save.best(&race.cfg.track).map(fmt).unwrap_or("-:--.---".into()), p.finish_time.map(fmt).unwrap_or("-:--.---".into())];
            for k in 0..3 {
                let cx = px + pw * (k as f32 + 0.5) / 3.0;
                g.text(cols[k], cx, yy + 6.0 * s, 11.0, true, Align::Center, MUTED);
                g.text(&vals[k], cx, yy + rh + 2.0 * s, 20.0, true, Align::Center, if k == 0 { CYAN } else { WHITE });
            }
        } else {
            let hx = [px + 20.0 * s, px + 70.0 * s, px + pw * 0.42, px + pw * 0.7, px + pw - 20.0 * s];
            g.text("#", hx[0], yy + 8.0 * s, 11.0, true, Align::Left, MUTED);
            g.text("PİLOT", hx[1], yy + 8.0 * s, 11.0, true, Align::Left, MUTED);
            g.text("ARAÇ", hx[2], yy + 8.0 * s, 11.0, true, Align::Left, MUTED);
            g.text(if mode == Mode::Drift { "PUAN" } else if is_mp { "FARK" } else { "SÜRE" }, hx[3], yy + 8.0 * s, 11.0, true, Align::Left, MUTED);
            if mode != Mode::Drift {
                g.text("EN İYİ TUR", hx[4], yy + 8.0 * s, 11.0, true, Align::Right, MUTED);
            }
            yy += rh;
            let lead_t = st.first().filter(|e| e.finished && !e.dnf).and_then(|e| e.time);
            for (i, e) in st.iter().enumerate() {
                if e.me {
                    g.ui.rect(px + 8.0 * s, yy, pw - 16.0 * s, rh - 2.0 * s, [1.0, 0.18, 0.53, 0.22]);
                }
                g.text(&(i + 1).to_string(), hx[0], yy + 8.0 * s, 14.0, true, Align::Left, if i == 0 { GOLD } else { WHITE });
                g.ui.rect(hx[1], yy + 12.0 * s, 9.0 * s, 9.0 * s, e.color);
                g.text(&e.name, hx[1] + 16.0 * s, yy + 8.0 * s, 14.0, e.me, Align::Left, WHITE);
                g.text(&e.car, hx[2], yy + 9.0 * s, 12.0, false, Align::Left, MUTED);
                let t = if mode == Mode::Drift {
                    format!("{} puan", fmt_int(e.score as f64))
                } else if is_mp {
                    if e.dnf {
                        "DNF".into()
                    } else if !e.finished {
                        "yarışta…".into()
                    } else if i == 0 {
                        e.time.map(fmt).unwrap_or_default()
                    } else {
                        match (lead_t, e.time) {
                            (Some(l), Some(t)) => format!("+{:.2} sn", (t - l).max(0.0)),
                            _ => e.time.map(fmt).unwrap_or_default(),
                        }
                    }
                } else if e.finished {
                    e.time.map(fmt).unwrap_or_default()
                } else {
                    "DNF / yarışta".into()
                };
                g.text(&t, hx[3], yy + 8.0 * s, 14.0, true, Align::Left, WHITE);
                if mode != Mode::Drift {
                    g.text(&e.best.map(fmt).unwrap_or("-:--.---".into()), hx[4], yy + 9.0 * s, 12.0, false, Align::Right, MUTED);
                }
                yy += rh;
            }
        }
        y += rows as f32 * rh + 34.0 * s;
        if race.cfg.career.is_some() {
            match res.medal {
                Some(m) if m > 0 => {
                    let md = &db()["MEDAL"][m.to_string()];
                    g.text(&format!("● {} MADALYA{}", js(md, "n"), if res.medal_new { " · YENİ!" } else { "" }), w / 2.0, y, 24.0, true, Align::Center, data::hex_srgb(js(md, "c"), 1.0));
                }
                _ => {
                    g.text("MADALYA YOK — tekrar dene", w / 2.0, y, 20.0, true, Align::Center, MUTED);
                }
            }
            y += 44.0 * s;
        }
        // kazanç sayacı
        let k = ((res.t - 0.8) / 1.1).clamp(0.0, 1.0);
        let e = 1.0 - (1.0 - k).powi(3);
        let shown = (res.reward * e as f64 / 10.0).round() * 10.0;
        if k > 0.0 && k < 1.0 {
            res.ticks += dt;
            if res.ticks > 0.055 {
                res.ticks = 0.0;
                g.st.sfx.push("tick");
            }
        }
        if k >= 1.0 && res.ticks >= 0.0 {
            res.ticks = -1e9;
            if res.reward > 0.0 {
                g.st.sfx.push("buy");
            }
        }
        g.panel(w / 2.0 - 190.0 * s, y - 12.0 * s, 380.0 * s, if race.drift.total > 0.0 { 96.0 } else { 76.0 } * s);
        g.text("KAZANÇ", w / 2.0, y, 13.0, true, Align::Center, MUTED);
        g.text(&format!("+{}", fmt_money(shown)), w / 2.0, y + 18.0 * s, 32.0, true, Align::Center, GOLD);
        if race.drift.total > 0.0 {
            g.text(&format!("drift bonusu dahil ({} puan)", fmt_int(race.drift.total as f64)), w / 2.0, y + 62.0 * s, 11.5, false, Align::Center, MUTED);
        }
        y += 92.0 * s;
        // düğmeler
        let career = race.cfg.career.is_some();
        let host = self.net.as_ref().map(|n| n.is_host).unwrap_or(false);
        let mut btns: Vec<(&str, &str, u8)> = Vec::new();
        if is_mp {
            if host {
                btns.push(("again_mp", "↻ TEKRAR YARIŞ", 1));
                btns.push(("lobby", "LOBİYE DÖN", 0));
            }
            btns.push(("leave", "AYRIL", 0));
            btns.push(("replay", "▶ REPLAY", 0));
        } else {
            btns.push(("again", "TEKRAR", 1));
            btns.push(("replay", "▶ REPLAY", 0));
            if career {
                btns.push(("career", "KARİYER", 0));
            }
            btns.push(("garage", "GARAJ", 0));
            btns.push(("menu", "ANA MENÜ", 0));
        }
        let bw = 170.0 * s;
        let gap = 10.0 * s;
        let tw = btns.len() as f32 * bw + (btns.len() - 1) as f32 * gap;
        let mut bx = (w - tw) / 2.0;
        let by = y.min(h - 70.0 * s);
        let mut act = None;
        for (id, l, k) in &btns {
            if g.button(&format!("rs_{id}"), bx, by, bw, 46.0 * s, l, *k) {
                act = Some(*id);
            }
            bx += bw + gap;
        }
        if is_mp && !host {
            g.text("Host'un lobiye dönmesi bekleniyor…", w / 2.0, by + 56.0 * s, 12.0, false, Align::Center, MUTED);
        }
        match act {
            Some("again") => {
                if let Some(r) = self.race.as_mut() {
                    r.restart();
                }
                self.results = None;
            }
            Some("again_mp") => {
                if let Some(n) = self.net.as_mut() {
                    n.start_race();
                }
            }
            Some("lobby") => {
                if let Some(n) = self.net.as_mut() {
                    n.back_to_lobby();
                }
            }
            Some("leave") => {
                self.end_race();
                if let Some(n) = self.net.as_mut() {
                    n.leave();
                }
                self.net = None;
                self.screen = Screen::Menu;
            }
            Some("replay") => {
                if let Some(r) = self.race.as_mut() {
                    if r.start_replay() {
                        if let Some(res) = self.results.as_mut() {
                            res.hidden = true;
                        }
                    }
                }
            }
            Some("career") => {
                self.end_race();
                self.screen = Screen::Career;
            }
            Some("garage") => {
                self.end_race();
                self.g_car = self.save.selected();
                self.screen = Screen::Garage;
            }
            Some("menu") => {
                self.end_race();
                self.screen = Screen::Menu;
            }
            _ => {}
        }
    }

    fn draw_toasts(&mut self, g: &mut Gui, dt: f32) {
        let s = g.s;
        let w = g.w;
        let mut y = 76.0 * s;
        for t in self.toasts.iter_mut() {
            t.t += dt;
            let a = (t.t / 0.25).min(1.0) * (1.0 - ((t.t - 3.6) / 0.4).clamp(0.0, 1.0));
            let tw = (g.measure(&t.title, 15.0, true).max(g.measure(&t.sub, 12.0, false)) + 40.0 * s).max(300.0 * s);
            let x = w - tw - 24.0 * s + (1.0 - a) * 40.0 * s;
            g.ui.rect(x, y, tw, 58.0 * s, with_a(GLASS, a));
            g.ui.rect(x, y, 4.0 * s, 58.0 * s, with_a(t.color, a));
            g.text(&t.title, x + 18.0 * s, y + 9.0 * s, 15.0, true, Align::Left, with_a(t.color, a));
            g.text(&t.sub, x + 18.0 * s, y + 32.0 * s, 12.0, false, Align::Left, with_a(WHITE, a * 0.85));
            y += 66.0 * s;
        }
        self.toasts.retain(|t| t.t < 4.0);
    }
}

fn fmt_money(x: f64) -> String {
    format!("₺{}", fmt_int(x))
}

fn fmt_int(x: f64) -> String {
    let n = x.round() as i64;
    let neg = n < 0;
    let s = n.abs().to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    if neg {
        format!("-{out}")
    } else {
        out
    }
}

impl Game for App {
    fn init(&mut self, eng: &mut Engine) {
        if !eng.headless {
            self.audio = Some(Audio::start(self.mixer.clone()));
            if let Some(e) = self.audio.as_ref().and_then(|a| a.error.clone()) {
                apex_engine::log_error(&format!("Ses aygıtı açılamadı: {e}"));
            }
        }
        if self.test.is_some() {
            let scr = std::env::var("APEX_SCREEN").unwrap_or_else(|_| "race".into());
            if let Ok(c) = std::env::var("APEX_CAR") {
                self.save.v["ownedCars"][&c] = json!(true);
                self.save.v["selected"] = json!(c);
                self.g_car = c;
            }
            self.g_tab = std::env::var("APEX_TAB").ok().and_then(|x| x.parse().ok()).unwrap_or(0);
            self.screen = match scr.as_str() {
                "menu" => Screen::Menu,
                "play" => Screen::Play,
                "career" => Screen::Career,
                "garage" => Screen::Garage,
                "settings" => Screen::Settings,
                "help" => Screen::Help,
                "mp" => Screen::Mp,
                _ => Screen::Menu,
            };
            if scr == "mp" && std::env::var("APEX_HOST").is_ok() {
                if let Ok(n) = Net::host(self.save.name(), self.my_look()) {
                    self.net = Some(n);
                }
            }
            if scr == "race" {
                let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
                let cfg = RaceCfg {
                    mode: Mode::from(&env("APEX_MODE", "race")),
                    track: env("APEX_TRACK", "mountain"),
                    laps: env("APEX_LAPS", "1").parse().unwrap_or(1),
                    opponents: env("APEX_OPP", "5").parse().unwrap_or(5),
                    difficulty: env("APEX_DIFF", "normal"),
                    tod: race::tod_from(&env("APEX_TOD", "day")),
                    rain: env("APEX_RAIN", "0") == "1",
                    drift_time: 60.0,
                    career: None,
                };
                self.start(Pending::Race(cfg, None));
            }
        }
        self.mix().music_on(true);
        self.music_started = true;
    }

    fn update(&mut self, eng: &mut Engine, dt: f32) {
        self.frame_no += 1;
        self.t += dt;
        let (w, h) = eng.size();
        let (w, h) = (w as f32, h as f32);
        if eng.input.hit(Key::F11) || (eng.input.hit(Key::Enter) && eng.input.any_down(&[Key::AltLeft, Key::AltRight])) {
            self.fullscreen = !self.fullscreen;
            eng.toggle_fullscreen();
        }
        if self.apply_gfx {
            self.apply_gfx = false;
            let sc = self.save.sf("resScale").clamp(0.5, 1.0);
            if (eng.gfx.scale - sc).abs() > 1e-3 {
                eng.gfx.scale = sc;
                let (pw, ph) = eng.size();
                eng.gfx.resize(pw, ph);
            }
            if let Some(r) = self.race.as_mut() {
                r.bloom = self.save.sb("bloom");
                r.shadows = self.save.sb("shadows");
            }
        }
        // ---- bekleyen yükleme (bir kare "yükleniyor" ekranı gösterilir)
        if let Some((p, n)) = self.pending.take() {
            if n >= 1 {
                self.build_race(eng, p);
            } else {
                self.pending = Some((p, n + 1));
                eng.frame.env = studio_env();
                let s = (h / 720.0).min(w / 1280.0).clamp(0.55, 3.0);
                eng.ui.rect(0.0, 0.0, w, h, [0.02, 0.02, 0.045, 1.0]);
                eng.ui.text("YÜKLENİYOR", w / 2.0, h / 2.0 - 30.0 * s, 34.0 * s, Font::Bold, Align::Center, WHITE);
                eng.ui.text("Pist ve araçlar hazırlanıyor…", w / 2.0, h / 2.0 + 16.0 * s, 14.0 * s, Font::Medium, Align::Center, MUTED);
                eng.ui.rect(w / 2.0 - 120.0 * s, h / 2.0 + 48.0 * s, 240.0 * s, 3.0 * s, PINK);
                self.test_hooks(eng);
                return;
            }
        }
        self.poll_net(eng, dt);

        // ---- sahne
        if self.screen == Screen::Race && self.race.is_some() {
            self.update_race(eng, dt);
        } else {
            if self.screen == Screen::Race {
                self.screen = Screen::Menu;
            }
            let shift = match self.screen {
                Screen::Menu => 1.9,
                Screen::Garage => 2.3,
                _ => 0.0,
            };
            self.draw_showroom(eng, dt, shift);
            let mut m = self.mix();
            m.paused = false;
            if !m_music_on(&m) && self.music_started {
                m.music_on(true);
            }
        }

        // ---- arayüz
        let mut gst = std::mem::take(&mut self.gst);
        {
            let mut g = Gui::new(&mut eng.ui, &eng.input, &mut gst, w, h, dt);
            match self.screen {
                Screen::Menu => self.screen_menu(&mut g),
                Screen::Play => self.screen_play(&mut g),
                Screen::Career => self.screen_career(&mut g),
                Screen::Garage => self.screen_garage(&mut g),
                Screen::Settings => self.screen_settings(&mut g),
                Screen::Help => self.screen_help(&mut g),
                Screen::Mp => self.screen_mp(&mut g),
                Screen::Race => self.overlay_race(&mut g, dt),
            }
            if self.screen != Screen::Race || self.paused || self.results.as_ref().map(|r| !r.hidden).unwrap_or(false) {
                self.draw_toasts(&mut g, dt);
            } else {
                self.draw_toasts(&mut g, dt);
            }
        }
        let ui_sfx: Vec<&'static str> = gst.sfx.drain(..).collect();
        self.gst = gst;
        if !ui_sfx.is_empty() {
            let mut m = self.mix();
            for n in ui_sfx {
                m.sfx(n, 1.0);
            }
        }
        // ---- kayıt
        self.save_t += dt;
        if self.save_t > 3.0 {
            self.save_t = 0.0;
            self.save.flush();
        }
        if self.quit {
            self.save.persist();
            if let Some(n) = self.net.as_mut() {
                n.leave();
            }
            eng.quit();
        }
        self.test_hooks(eng);
    }
}

fn m_music_on(m: &Mixer) -> bool {
    m.music_is_on()
}

impl App {
    fn test_hooks(&mut self, eng: &mut Engine) {
        let n = self.frame_no;
        let dt = 1.0 / 60.0;
        let Some(t) = self.test.as_mut() else { return };
        eng.render = t.shots.contains(&(n + 1)) || t.shots.contains(&n) || std::env::var("APEX_RENDER_ALL").is_ok();
        if t.wav.is_some() {
            let frames = (48000.0 * dt) as usize;
            let mut buf = vec![0.0f32; frames * 2];
            self.mixer.lock().unwrap().render(&mut buf, 48000.0);
            t.audio.extend_from_slice(&buf);
        }
        if n % 600 == 0 {
            if let Some(r) = &self.race {
                let v = &r.racers[r.player].veh;
                eprintln!("kare {n}: durum {:?} tur {} hız {:.0} km/s vites {} sıra {}", r.state, r.racers[r.player].lap, v.speed * 3.6, v.gear, r.standings().iter().position(|e| e.me).unwrap_or(0) + 1);
            }
        }
        if t.shots.contains(&n) {
            let p = t.out.with_file_name(format!("{}_{}.png", t.out.file_stem().unwrap().to_string_lossy(), n));
            eng.screenshot(p);
            eprintln!("kare {n}: ekran görüntüsü ({:?}, çizim {} üçgen {})", self.screen, eng.gfx.stats.draws, eng.gfx.stats.triangles);
        }
        if n + 1 == t.frames {
            if let Some(p) = &t.wav {
                let _ = apex_engine::audio::write_wav(&t.audio, 48000, p);
                eprintln!("ses yazıldı: {} ({:.1} sn)", p.display(), t.audio.len() as f32 / 96000.0);
            }
            if let Some(r) = &self.race {
                let st = r.standings();
                for (i, e) in st.iter().enumerate() {
                    eprintln!("  {}. {} ({}) bitti={} süre={:?} en iyi={:?}", i + 1, e.name, e.car, e.finished, e.time, e.best);
                }
                eprintln!("sonuç: {:?}", self.results.as_ref().map(|r| (r.title.clone(), r.reward)));
            }
            eprintln!("para {} xp {} başarımlar {}", self.save.money(), self.save.xp(), self.save.v["ach"]);
        }
    }
}

/// fizik karşılaştırma testi (web sürümüyle aynı senaryo)
fn phys_test(id: &str) {
    let car = cars().into_iter().find(|c| c.id == id).expect("araba");
    let mut v = Vehicle::new(compute_spec(&car, &data::default_car_save(&car)));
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

/// ağ testi: aynı süreçte host + istemci (127.0.0.1)
fn net_test() {
    let look = json!({ "carId": "m3gtr", "parts": {}, "tune": {}, "paint": {} });
    let mut h = Net::host("Host", look.clone()).expect("host");
    let mut c = Net::join("127.0.0.1", "Misafir", look).expect("join");
    let t0 = now_secs();
    let mut step = 0;
    let mut got_start = false;
    let mut got_go = false;
    let mut got_state = false;
    while now_secs() - t0 < 8.0 {
        h.poll();
        c.poll();
        match step {
            0 if c.connected && h.players.len() == 2 && c.players.len() == 2 => {
                println!("bağlandı: istemci id={} oyuncular={:?}", c.my_id, c.players.iter().map(|p| p.name.clone()).collect::<Vec<_>>());
                c.send_chat("merhaba");
                c.set_ready(true);
                step = 1;
            }
            1 if h.all_ready() && h.chat.iter().any(|x| x.1 == "merhaba") => {
                println!("hazır + sohbet ok; yarış başlatılıyor");
                h.room.track = "tokyo".into();
                h.start_race();
                step = 2;
            }
            _ => {}
        }
        let evs: Vec<NetEvent> = c.events.drain(..).collect();
        for e in evs {
            match e {
                NetEvent::Start { grid, room, .. } => {
                    println!("istemci: start ızgara={grid:?} pist={}", room.track);
                    got_start = true;
                    c.loaded();
                }
                NetEvent::Go { delay } => {
                    println!("istemci: go {delay}");
                    got_go = true;
                    c.send_state(&race::NetState { p: [1.0, 2.0, 3.0], q: [0.0, 0.0, 0.0, 1.0], ..Default::default() });
                }
                _ => {}
            }
        }
        let evs: Vec<NetEvent> = h.events.drain(..).collect();
        for e in evs {
            match e {
                NetEvent::Start { .. } => h.loaded(),
                NetEvent::State { id, s } => {
                    println!("host: durum {id} p={:?}", s.p);
                    got_state = true;
                }
                _ => {}
            }
        }
        if got_state {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    println!("SONUÇ start={got_start} go={got_go} state={got_state}");
}

fn main() {
    if let Ok(id) = std::env::var("APEX_PHYS") {
        phys_test(&id);
        return;
    }
    if std::env::var("APEX_NETTEST").is_ok() {
        net_test();
        return;
    }
    std::panic::set_hook(Box::new(|info| {
        apex_engine::log_error(&format!("Beklenmeyen hata: {info}"));
    }));
    let test = std::env::var("APEX_TEST").ok().map(|o| Test {
        out: PathBuf::from(o),
        shots: std::env::var("APEX_SHOTS").ok().map(|s| s.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or(vec![2, 120, 300]),
        frames: std::env::var("APEX_FRAMES").ok().and_then(|s| s.parse().ok()).unwrap_or(300),
        wav: std::env::var("APEX_WAV").ok().map(PathBuf::from),
        audio: Vec::new(),
        ap_on: false,
    });
    let res = if let Some(t) = test {
        let frames = t.frames;
        let w = std::env::var("APEX_W").ok().and_then(|x| x.parse().ok()).unwrap_or(1280);
        let h = std::env::var("APEX_H").ok().and_then(|x| x.parse().ok()).unwrap_or(720);
        apex_engine::run_headless(App::new(Some(t)), w, h, frames, 1.0 / 60.0)
    } else {
        apex_engine::run("APEX RACING", App::new(None))
    };
    if let Err(e) = res {
        apex_engine::log_error(&e);
    }
}
