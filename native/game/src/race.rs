// ============================================================
//  Apex Racing — yarış akışı (js/game.js'in karşılığı)
//  ızgara, giriş + geri sayım, yapay zekâ rakipler, tur sayımı, drift puanı, sürüş yardımı,
//  otopilot, geri sarma, hayalet, tekrar izleme, sıralama ve bitiş
// ============================================================
use crate::ai::{self, AiBrain, AiDriver, CarSnap, Rng, AI_NAMES};
use crate::car::{CarModels, CarVisual};
use crate::data::{self, cars, compute_spec, db, default_tune, hex_srgb, part_levels, part_order, CarDef, Tod, TrackDef};
use crate::hud::{self, fmt_time};
use crate::physics::{collide_vehicles, Assist, Controls, Event, Model, Vehicle};
use crate::save::Save;
use crate::track::Track;
use crate::world::{self, World};
use apex_engine::gfx::{Camera, Frame, Renderer};
use apex_engine::ui::{Align, Font, UiBatch};
use glam::{Quat, Vec3};
use serde_json::{json, Value};

pub const DT: f32 = 1.0 / 300.0;
const MAX_STEPS: u32 = 26;
pub const REWARD: [f32; 8] = [6000., 4200., 3000., 2000., 1400., 1000., 700., 500.];

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Race,
    Drift,
    Time,
    Free,
}
impl Mode {
    pub fn key(self) -> &'static str {
        match self {
            Mode::Race => "race",
            Mode::Drift => "drift",
            Mode::Time => "time",
            Mode::Free => "free",
        }
    }
    pub fn from(s: &str) -> Self {
        match s {
            "drift" => Mode::Drift,
            "time" => Mode::Time,
            "free" => Mode::Free,
            _ => Mode::Race,
        }
    }
    pub fn name(self) -> String {
        data::s(&db()["MODES"][self.key()], "name").to_string()
    }
}

pub fn tod_from(s: &str) -> Tod {
    match s {
        "sunset" => Tod::Sunset,
        "night" => Tod::Night,
        _ => Tod::Day,
    }
}
pub fn tod_key(t: Tod) -> &'static str {
    match t {
        Tod::Day => "day",
        Tod::Sunset => "sunset",
        Tod::Night => "night",
    }
}

#[derive(Clone, Debug)]
pub struct RaceCfg {
    pub mode: Mode,
    pub track: String,
    pub laps: u32,
    pub opponents: u32,
    pub difficulty: String,
    pub tod: Tod,
    pub rain: bool,
    pub drift_time: f32,
    pub career: Option<String>,
}

impl Default for RaceCfg {
    fn default() -> Self {
        Self { mode: Mode::Race, track: "mountain".into(), laps: 3, opponents: 5, difficulty: "normal".into(), tod: Tod::Day, rain: false, drift_time: 150.0, career: None }
    }
}

/// çok oyunculu yarış bilgisi (App ağ katmanından doldurur)
pub struct MpRace {
    pub my_id: String,
    pub grid: Vec<String>,
    pub order: Vec<String>,
    pub wait: bool,
    pub go_in: Option<f32>,
    pub dnf_t: Option<f32>,
}

/// ağdaki bir oyuncunun son durumu
#[derive(Clone, Default)]
pub struct NetState {
    pub p: [f32; 3],
    pub q: [f32; 4],
    pub v: [f32; 3],
    pub st: f32,
    pub lap: i32,
    pub idx: usize,
    pub n: bool,
    pub b: bool,
    pub r: f32,
    pub th: f32,
    pub sc: f32,
    pub f: bool,
}

pub struct RemoteSt {
    pub target: NetState,
    pub age: f32,
    pub init: bool,
}

#[derive(Default, Clone, Copy)]
pub struct RaceInput {
    pub c: Controls,
    pub camera: bool,
    pub reset: bool,
    pub rewind: bool,
    pub look_back: bool,
    pub autopilot: bool,
}

pub struct Racer {
    pub id: String,
    pub name: String,
    pub car: CarDef,
    pub cs: Value,
    pub veh: Vehicle,
    pub vis: CarVisual,
    pub is_player: bool,
    pub slot: usize,
    pub lap: i32,
    pub half: bool,
    pub last_idx: usize,
    pub lap_start: f32,
    pub best: Option<f32>,
    pub last: Option<f32>,
    pub finished: bool,
    pub finish_time: Option<f32>,
    pub dnf: bool,
    pub color: [f32; 4],
    pub ai: Option<AiDriver>,
    pub lap_hits: u32,
    pub remote: Option<RemoteSt>,
    pub score: f32,
    safe: (f32, f32, usize),
    pb_f: Option<f32>,
    rec: Vec<[f32; 17]>,
}

#[derive(Default, Clone)]
pub struct Drift {
    pub active: bool,
    pub pts: f32,
    pub mult: u32,
    pub total: f32,
    pub idle: f32,
    pub chain: f32,
    pub show: f32,
    pub best: f32,
    pub state: u8, // 0 yok, 1 bankaya, 2 kayıp
    pub last_pts: f32,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum State {
    Intro,
    Countdown,
    Race,
    Finished,
    Replay,
}

pub struct StandEntry {
    pub idx: usize,
    pub name: String,
    pub car: String,
    pub me: bool,
    pub finished: bool,
    pub time: Option<f32>,
    pub best: Option<f32>,
    pub prog: f32,
    pub score: f32,
    pub color: [f32; 4],
    pub dnf: bool,
    pub remote: bool,
}

struct Snap {
    t: f32,
    rec_len: usize,
    ghost_len: usize,
    racers: Vec<SnapR>,
}
struct SnapR {
    lap: i32,
    half: bool,
    last_idx: usize,
    lap_start: f32,
    best: Option<f32>,
    last: Option<f32>,
    pos: Vec3,
    quat: Quat,
    vel: Vec3,
    ang: Vec3,
    gear: i32,
    rpm: f32,
    steer: f32,
    nitro: f32,
    turbo: f32,
    idx: Option<usize>,
    w: Vec<[f32; 3]>,
}

pub struct ReplaySt {
    pub t: f32,
    pub speed: f32,
    pub playing: bool,
    pub cam: u32,
    pub focus: usize,
    pub end: f32,
    cam_t: f32,
    tv_i: usize,
}

struct Cam {
    pos: Vec3,
    look: Vec3,
    fov: f32,
    roll: f32,
    snap: bool,
}

pub const CAM_NAMES: [&str; 4] = ["TAKİP", "YAKIN", "KAPUT", "TAMPON"];

pub struct Race {
    pub cfg: RaceCfg,
    pub def: TrackDef,
    pub track: Track,
    world: World,
    pub racers: Vec<Racer>,
    pub player: usize,
    pub state: State,
    pub time: f32,
    pub race_time: f32,
    intro_t: f32,
    count_t: f32,
    count_step: i32,
    pub laps: u32,
    pub drift: Drift,
    acc: f32,
    pub cam_mode: u32,
    cam: Cam,
    shake: f32,
    brain: Option<AiBrain>,
    pilot: Option<AiDriver>,
    pub autopilot: bool,
    ap_lap: bool,
    ap_ov: f32,
    ap_auto: Option<bool>,
    wrong_t: f32,
    stuck_t: f32,
    pub msg: Option<(String, f32, u8)>,
    pub big: Option<(String, f32)>,
    finish_t: Option<f32>,
    pub want_results: bool,
    /// ses olayları (App okur ve boşaltır)
    pub sfx: Vec<(&'static str, f32)>,
    /// açılan başarımlar (App okur)
    pub unlocks: Vec<&'static str>,
    snaps: Vec<Snap>,
    snap_t: f32,
    pub rewinds: u32,
    rewinds_lap: u32,
    rec_t: f32,
    rec_frames: usize,
    ghost_rec: Vec<[f32; 7]>,
    ghost_rec_t: f32,
    ghost: Option<(Vec<[f32; 7]>, CarVisual)>,
    ghost_best: Option<f32>,
    prev_best: Option<f32>,
    pub replay: Option<ReplaySt>,
    pub mp: Option<MpRace>,
    pub assist_brake: f32,
    pub look_back: bool,
    fov_base: f32,
    shake_k: f32,
    assist_lvl: String,
    pub mph: bool,
    pub show_fps: bool,
    pub record_best: Option<f32>,
    rng: Rng,
    tv: Vec<Vec3>,
    nitro_kick: f32,
    pub hit_flash: f32,
    pub bloom: bool,
    pub shadows: bool,
    pending_ghost: Option<Vec<[f32; 7]>>,
    /// oyuncu bu karede bitirdi (App ağa bildirir)
    pub finished_now: bool,
}

/// ızgara konumu (game.js gridSlot)
pub fn grid_slot(tr: &Track, k: usize) -> (f32, f32, f32, usize) {
    let row = (k / 2) as isize;
    let col = k % 2;
    let i = tr.wrap(-6 - row * 4 - col as isize * 2);
    let lat = if col == 1 { 1.0 } else { -1.0 } * (3.2f32).min(tr.half - 2.0);
    let (x, z, h) = tr.point_at(i as isize, lat);
    (x, z, h, i)
}

/// AI / ağ için görünümden araç kaydı (game.js lookToCs)
pub fn look_to_cs(car: &CarDef, look: &Value) -> Value {
    let mut parts = json!({});
    for k in part_order() {
        parts[k] = json!(look["parts"][k].as_u64().unwrap_or(0));
    }
    let mut tune = default_tune(car);
    if let Some(o) = look["tune"].as_object() {
        for (k, v) in o {
            tune[k] = v.clone();
        }
    }
    let mut paint = json!({ "color": car.color, "finish": "parlak", "color2": "#111", "rim": 0, "rimColor": "#ccc", "caliper": "#d71920", "neon": "none", "plate": "APEX" });
    if let Some(o) = look["paint"].as_object() {
        for (k, v) in o {
            paint[k] = v.clone();
        }
    }
    json!({ "parts": parts, "owned": {}, "tune": tune, "paint": paint })
}

/// oyuncu sürüş yardımları (game.js playerAssist)
pub fn player_assist(set: &Value, mode: Mode) -> Assist {
    let model = if mode == Mode::Drift { "drift" } else { set["driveModel"].as_str().unwrap_or("arcade") };
    let abs = set["abs"].as_bool().unwrap_or(true);
    let tcs = set["tcs"].as_bool().unwrap_or(true);
    let auto = set["gearbox"].as_str().unwrap_or("auto") == "auto";
    let da = set["driftAssist"].as_f64().unwrap_or(0.5) as f32;
    match model {
        "drift" => Assist { abs, tcs: false, drift: da.max(0.5), auto, model: Model::Drift },
        "sim" => Assist { abs, tcs, drift: 0.0, auto, model: Model::Sim },
        _ => Assist { abs: true, tcs, drift: 0.0, auto, model: Model::Arcade },
    }
}

fn ghost_path(track: &str) -> Option<std::path::PathBuf> {
    crate::save::save_dir().map(|d| d.join(format!("ghost_{track}.json")))
}

impl Race {
    #[allow(clippy::too_many_arguments)]
    pub fn new(gfx: &mut Renderer, models: &mut CarModels, save: &Save, cfg: RaceCfg, mp: Option<(MpRace, Vec<(String, String, Value)>)>) -> Result<Self, String> {
        let def = data::tracks().into_iter().find(|t| t.id == cfg.track).ok_or_else(|| format!("Bilinmeyen pist: {}", cfg.track))?;
        let track = Track::new(&def);
        let world = World::new(gfx, &track);
        let set = save.set().clone();
        let laps = match cfg.mode {
            Mode::Free | Mode::Drift => u32::MAX,
            _ => cfg.laps.max(1),
        };
        let mut rng = Rng::seeded();
        let tv = (0..track.n).step_by((track.n / 14).max(1)).map(|i| {
            let side = if (i / 7) % 2 == 0 { 1.0 } else { -1.0 };
            let (x, z, _) = track.point_at(i as isize, side * (track.wall_dist + 6.0));
            Vec3::new(x, 4.5, z)
        }).collect();
        let mut r = Race {
            cfg: cfg.clone(),
            def,
            track,
            world,
            racers: Vec::new(),
            player: 0,
            state: State::Intro,
            time: 0.0,
            race_time: 0.0,
            intro_t: 0.0,
            count_t: 0.0,
            count_step: -1,
            laps,
            drift: Drift { mult: 1, ..Default::default() },
            acc: 0.0,
            cam_mode: set["camera"].as_u64().unwrap_or(0).min(3) as u32,
            cam: Cam { pos: Vec3::ZERO, look: Vec3::ZERO, fov: 62.0, roll: 0.0, snap: true },
            shake: 0.0,
            brain: None,
            pilot: None,
            autopilot: false,
            ap_lap: false,
            ap_ov: 0.0,
            ap_auto: None,
            wrong_t: 0.0,
            stuck_t: 0.0,
            msg: None,
            big: None,
            finish_t: None,
            want_results: false,
            sfx: Vec::new(),
            unlocks: Vec::new(),
            snaps: Vec::new(),
            snap_t: 0.0,
            rewinds: 0,
            rewinds_lap: 0,
            rec_t: 0.0,
            rec_frames: 0,
            ghost_rec: Vec::new(),
            ghost_rec_t: 0.0,
            ghost: None,
            ghost_best: None,
            prev_best: None,
            replay: None,
            mp: None,
            assist_brake: 0.0,
            look_back: false,
            fov_base: set["fov"].as_f64().unwrap_or(62.0) as f32,
            shake_k: set["shake"].as_f64().unwrap_or(1.0) as f32,
            assist_lvl: set["drivingAssist"].as_str().unwrap_or("full").to_string(),
            mph: set["units"].as_str() == Some("mph"),
            show_fps: set["showFps"].as_bool().unwrap_or(true),
            record_best: save.best(&cfg.track),
            rng: Rng(0),
            tv,
            nitro_kick: 0.0,
            hit_flash: 0.0,
            bloom: set["bloom"].as_bool().unwrap_or(true),
            shadows: set["shadows"].as_bool().unwrap_or(true),
            pending_ghost: None,
            finished_now: false,
        };
        r.rng = Rng(rng.0 ^ 0x5851F42D4C957F2D);

        // ---- oyuncu
        let car = data::car_by_id(&save.selected());
        let cs = save.cs(&car.id).clone();
        let my_slot = match &mp {
            Some((m, _)) => m.grid.iter().position(|g| *g == m.my_id).unwrap_or(0),
            None if cfg.mode == Mode::Race => cfg.opponents.min(7) as usize,
            None => 0,
        };
        let pi = r.add_racer(gfx, models, "me", save.name(), car, cs, true, my_slot)?;
        r.player = pi;
        r.racers[pi].veh.assist = player_assist(&set, cfg.mode);

        // ---- rakipler
        if cfg.mode == Mode::Race && mp.is_none() {
            let skill = match cfg.difficulty.as_str() {
                "easy" => 0.8,
                "hard" => 0.95,
                "legend" => 1.0,
                _ => 0.88,
            };
            r.brain = Some(AiBrain::new(&r.track, &save.v["aiBrain"][&cfg.track]));
            let mut names: Vec<&str> = AI_NAMES.to_vec();
            for i in (1..names.len()).rev() {
                let j = (rng.next() * (i + 1) as f32) as usize % (i + 1);
                names.swap(i, j);
            }
            let pool: Vec<CarDef> = cars().into_iter().filter(|c| !c.exclusive).collect();
            let lvl = match cfg.difficulty.as_str() {
                "easy" => 0,
                "normal" => 1,
                "hard" => 2,
                _ => 3,
            };
            let presets = db()["PAINT_PRESETS"].as_array().unwrap().clone();
            for k in 0..cfg.opponents as usize {
                let c = pool[(rng.next() * pool.len() as f32) as usize % pool.len()].clone();
                let mut parts = json!({});
                for p in part_order() {
                    let mut l = lvl as i64 - if rng.next() < 0.4 { 1 } else { 0 };
                    l = l.clamp(0, part_levels(p) as i64 - 1);
                    parts[p] = json!(l);
                }
                if parts["tires"] == json!(4) {
                    parts["tires"] = json!(3);
                }
                parts["diff"] = json!(parts["diff"].as_i64().unwrap_or(0).min(2));
                let fin = ["metalik", "parlak", "inci", "mat"][k % 4];
                let look = json!({ "carId": c.id, "parts": parts, "paint": { "factory": false, "color": presets[(k * 5 + 3) % presets.len()], "finish": fin, "plate": format!("AI {}", k + 1) } });
                let cs = look_to_cs(&c, &look);
                let i = r.add_racer(gfx, models, &format!("ai{k}"), names[k % names.len()], c, cs, false, k)?;
                let sk = skill * (1.012 - (k % 4) as f32 * 0.008);
                let lane = (((k as f32 * 0.618) % 1.0) - 0.5) * 0.6;
                r.racers[i].ai = Some(AiDriver::new(sk, lane, k as u32));
                r.racers[i].veh.assist = Assist { abs: true, tcs: true, drift: 0.0, auto: true, model: Model::Arcade };
            }
        }
        // ---- ağ oyuncuları
        if let Some((m, players)) = mp {
            for (id, name, look) in players {
                if id == m.my_id {
                    continue;
                }
                let car = data::car_by_id(look["carId"].as_str().unwrap_or("ctsv"));
                let cs = look_to_cs(&car, &look);
                let slot = m.grid.iter().position(|g| *g == id).unwrap_or(7);
                let i = r.add_racer(gfx, models, &id, &name, car, cs, false, slot)?;
                r.racers[i].remote = Some(RemoteSt { target: NetState::default(), age: 0.0, init: false });
            }
            r.mp = Some(m);
        }
        // ---- hayalet (zamana karşı)
        if cfg.mode == Mode::Time {
            if let Some(p) = ghost_path(&cfg.track) {
                if let Some(g) = std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
                    let t = g["t"].as_f64().unwrap_or(0.0) as f32;
                    let d: Vec<[f32; 7]> = g["d"].as_array().map(|a| a.iter().filter_map(|x| serde_json::from_value(x.clone()).ok()).collect()).unwrap_or_default();
                    if t > 0.0 && !d.is_empty() {
                        r.ghost_best = Some(t);
                        r.set_ghost(gfx, models, save, d);
                        r.message(&format!("EN İYİ TUR HAYALETİN: {}", fmt_time(t)), 4.0, 0);
                    }
                }
            }
        }
        r.place_grid();
        Ok(r)
    }

    #[allow(clippy::too_many_arguments)]
    fn add_racer(&mut self, gfx: &mut Renderer, models: &mut CarModels, id: &str, name: &str, mut car: CarDef, cs: Value, is_player: bool, slot: usize) -> Result<usize, String> {
        let vis = models.visual(gfx, &mut car, &cs)?;
        let spec = compute_spec(&car, &cs);
        let mut veh = Vehicle::new(spec);
        veh.wet = if self.cfg.rain { 1.0 } else { 0.0 };
        let color = if cs["paint"]["factory"].as_bool() == Some(false) { hex_srgb(cs["paint"]["color"].as_str().unwrap_or(&car.color), 1.0) } else { hex_srgb(&car.color, 1.0) };
        self.racers.push(Racer {
            id: id.into(),
            name: name.into(),
            car,
            cs,
            veh,
            vis,
            is_player,
            slot,
            lap: 0,
            half: true,
            last_idx: 0,
            lap_start: 0.0,
            best: None,
            last: None,
            finished: false,
            finish_time: None,
            dnf: false,
            color,
            ai: None,
            lap_hits: 0,
            remote: None,
            score: 0.0,
            safe: (0.0, 0.0, 0),
            pb_f: None,
            rec: Vec::new(),
        });
        Ok(self.racers.len() - 1)
    }

    fn set_ghost(&mut self, gfx: &mut Renderer, models: &mut CarModels, save: &Save, d: Vec<[f32; 7]>) {
        let mut car = data::car_by_id(&save.selected());
        let mut cs = save.cs(&car.id).clone();
        cs["paint"]["factory"] = json!(false);
        cs["paint"]["color"] = json!("#9fdcff");
        cs["paint"]["finish"] = json!("krom");
        if let Ok(mut v) = models.visual(gfx, &mut car, &cs) {
            v.alpha = 0.35;
            self.ghost = Some((d, v));
        }
    }

    fn place_grid(&mut self) {
        let tr = &self.track;
        for r in self.racers.iter_mut() {
            let (x, z, h, i) = grid_slot(tr, r.slot);
            r.veh.place_at(x, z, h);
            r.veh.track_idx = Some(i);
            r.last_idx = i;
            r.lap = 0;
            r.half = true;
            r.finished = false;
            r.finish_time = None;
            r.best = None;
            r.last = None;
            r.dnf = false;
            r.safe = (x, z, i);
            if r.remote.is_none() {
                for _ in 0..60 {
                    r.veh.controls.brake = 1.0;
                    r.veh.step(DT, Some(tr));
                }
                r.veh.events.clear();
            }
        }
    }

    pub fn message(&mut self, s: &str, t: f32, kind: u8) {
        self.msg = Some((s.to_string(), t, kind));
    }

    /// TEKRAR: aynı ayarlarla baştan başla
    pub fn restart(&mut self) {
        for r in self.racers.iter_mut() {
            r.rec.clear();
            r.lap_hits = 0;
        }
        self.rec_frames = 0;
        self.rec_t = 0.0;
        self.time = 0.0;
        self.race_time = 0.0;
        self.state = State::Countdown;
        self.count_t = 0.0;
        self.count_step = -1;
        self.finish_t = None;
        self.want_results = false;
        self.drift = Drift { mult: 1, ..Default::default() };
        self.snaps.clear();
        self.replay = None;
        self.autopilot = false;
        self.ghost_rec.clear();
        self.prev_best = None;
        self.place_grid();
        self.cam.snap = true;
        self.msg = None;
    }

    pub fn racing(&self) -> bool {
        matches!(self.state, State::Race | State::Finished)
    }

    fn end_intro(&mut self) {
        self.state = State::Countdown;
        self.count_t = 0.0;
        self.count_step = -1;
        self.cam.snap = true;
    }

    /// çok oyunculu: host başlattı (sn sonra geri sayım)
    pub fn mp_go(&mut self, delay: f32) {
        if let Some(m) = self.mp.as_mut() {
            if m.wait && m.go_in.is_none() {
                m.go_in = Some(delay.clamp(0.0, 5.0));
            }
        }
    }

    // ------------------------------------------------------------
    pub fn update(&mut self, dt: f32, inp: &RaceInput) {
        let dt = dt.min(0.08);
        self.time += dt;
        if self.state == State::Replay {
            self.update_replay(dt, inp);
            return;
        }
        let p = self.player;
        // ---- giriş
        if self.state == State::Intro {
            self.intro_t += dt;
            let mut start = false;
            if let Some(m) = self.mp.as_mut() {
                if self.intro_t > 3.2 {
                    self.intro_t = 3.2;
                }
                if let Some(g) = m.go_in.as_mut() {
                    *g -= dt;
                    if *g <= 0.0 {
                        m.wait = false;
                        start = true;
                    }
                }
                let waiting = m.go_in.is_none();
                if waiting {
                    self.msg = Some(("RAKİPLER BEKLENİYOR…".into(), 0.3, 0));
                }
            } else if self.intro_t >= 3.2 || (self.intro_t > 0.6 && (inp.c.throttle > 0.6 || inp.c.brake > 0.6 || inp.c.handbrake > 0.5)) {
                start = true;
            }
            if start {
                self.end_intro();
            }
        }
        // ---- geri sayım
        if self.state == State::Countdown {
            self.count_t += dt;
            let step = (self.count_t / 0.7).floor() as i32;
            if step != self.count_step && step <= 5 {
                self.count_step = step;
                if (1..=5).contains(&step) {
                    self.sfx.push(("beep", 1.0));
                    if step >= 3 {
                        self.big = Some(((6 - step).to_string(), 0.65));
                    }
                }
            }
            if self.count_t >= 4.2 {
                self.state = State::Race;
                self.race_time = 0.0;
                self.big = Some(("GO!".into(), 0.9));
                self.sfx.push(("go", 1.0));
                for r in self.racers.iter_mut() {
                    r.lap_start = 0.0;
                }
            }
        } else if self.racing() {
            self.race_time += dt;
            let pf = self.racers[p].finished;
            if let Some(m) = self.mp.as_mut() {
                if let Some(t) = m.dnf_t.as_mut() {
                    if !pf {
                        let prev = t.ceil() as i32;
                        *t -= dt;
                        let now = t.ceil() as i32;
                        let done = *t <= 0.0;
                        if now != prev && (prev <= 10 || prev % 5 == 0) {
                            self.msg = Some((format!("SON {} SANİYE", now.max(0)), 1.1, 2));
                            if prev <= 5 {
                                self.sfx.push(("beep", 0.6));
                            }
                        }
                        if done {
                            self.racers[p].dnf = true;
                            self.finish_player();
                        }
                    }
                }
            }
        }

        let racing = self.racing();
        for r in self.racers.iter_mut() {
            r.veh.hold = !racing;
        }
        // ---- oyuncu kumandası
        {
            let c = &mut self.racers[p].veh.controls;
            c.throttle = inp.c.throttle;
            c.brake = if racing { inp.c.brake } else { 1.0 };
            c.steer = inp.c.steer;
            c.analog = inp.c.analog;
            c.handbrake = if racing { inp.c.handbrake } else { 1.0 };
            c.nitro = racing && inp.c.nitro;
            if inp.c.shift_up {
                c.shift_up = true;
            }
            if inp.c.shift_down {
                c.shift_down = true;
            }
        }
        if inp.camera {
            self.cam_mode = (self.cam_mode + 1) % 4;
            self.cam.snap = true;
        }
        if inp.reset && racing {
            self.respawn(p);
        }
        if inp.autopilot && racing && !self.racers[p].finished {
            let on = !self.autopilot;
            self.set_autopilot(on);
        }
        self.look_back = inp.look_back;
        if self.racers[p].finished {
            let st = self.auto_steer(p);
            let c = &mut self.racers[p].veh.controls;
            c.throttle = 0.25;
            c.brake = 0.0;
            c.nitro = false;
            c.steer = st;
            self.assist_brake = 0.0;
        } else if racing && self.autopilot {
            self.run_autopilot(dt, inp);
            self.assist_brake = 0.0;
        } else if racing {
            self.apply_assist();
        } else {
            self.assist_brake = 0.0;
        }
        let was_nitro = self.racers[p].veh.nitro_active;

        // ---- yapay zekâ
        let snaps: Vec<CarSnap> = self.racers.iter().map(|r| CarSnap { pos: r.veh.pos, vel: r.veh.vel, info: r.veh.track_info, is_player: r.is_player }).collect();
        let mut respawn = Vec::new();
        {
            let (racers, brain, track) = (&mut self.racers, &mut self.brain, &self.track);
            for (i, r) in racers.iter_mut().enumerate() {
                if let Some(a) = r.ai.as_mut() {
                    a.update(dt, &mut r.veh, i, &snaps, track, brain.as_mut(), racing);
                    if racing && a.needs_respawn(&r.veh) {
                        respawn.push(i);
                    }
                }
            }
        }
        for i in respawn {
            self.respawn(i);
        }
        if racing {
            if let Some(b) = self.brain.as_mut() {
                b.exp += dt / 600.0;
                if !self.racers[p].finished && !self.autopilot {
                    b.observe(&self.track, &self.racers[p].veh);
                }
            }
        }
        self.update_remotes(dt);
        self.update_draft();
        if racing {
            self.update_pass_by();
        }

        // ---- fizik (sabit adım)
        self.acc += dt;
        let mut n = 0;
        let nr = self.racers.len();
        while self.acc >= DT && n < MAX_STEPS {
            for i in 0..nr {
                if self.racers[i].remote.is_some() {
                    continue;
                }
                let tr = &self.track;
                let r = &mut self.racers[i];
                r.veh.step(DT, Some(tr));
                r.veh.controls.shift_up = false;
                r.veh.controls.shift_down = false;
                self.nan_guard(i);
            }
            let mut lose = false;
            for i in 0..nr {
                for j in i + 1..nr {
                    let (a, b) = self.racers.split_at_mut(j);
                    let (ra, rb) = (&mut a[i], &mut b[0]);
                    let hit = collide_vehicles(&mut ra.veh, &mut rb.veh);
                    if hit > 2.0 && (ra.is_player || rb.is_player) {
                        self.sfx.push(("carhit", hit));
                        self.shake = (self.shake + hit * 0.05).min(1.0);
                        lose = true;
                    }
                    // ağ oyuncusu kinematik: çarpışma onu itmez
                    if rb.remote.is_some() {
                        rb.veh.vel = Vec3::ZERO;
                    }
                }
            }
            if lose {
                self.lose_combo();
            }
            self.acc -= DT;
            n += 1;
        }
        if n >= MAX_STEPS {
            self.acc = 0.0;
        }
        // ---- olaylar
        for i in 0..nr {
            let evs: Vec<Event> = std::mem::take(&mut self.racers[i].veh.events);
            for e in evs {
                let is_p = i == p;
                match e {
                    Event::Shift(_) => {
                        if is_p && !self.racers[i].veh.spec.ev {
                            self.sfx.push(("shift", 1.0));
                        }
                    }
                    Event::Wall(v, pos) => {
                        if is_p {
                            self.sfx.push(("impact", v));
                            self.shake = (self.shake + v * 0.08).min(1.0);
                            if v > 3.0 {
                                self.hit_flash = (v * 0.08).min(1.0);
                            }
                            self.lose_combo();
                            self.racers[i].lap_hits += 1;
                        } else {
                            let (racers, brain) = (&mut self.racers, &mut self.brain);
                            if let Some(a) = racers[i].ai.as_mut() {
                                a.on_wall(v, brain.as_mut());
                            }
                            if pos.distance_squared(self.racers[p].veh.pos) < 400.0 {
                                self.sfx.push(("impact", v * 0.5));
                            }
                        }
                    }
                    Event::Scrape(v) => {
                        if is_p && self.rng.next() < 0.3 {
                            self.sfx.push(("scrape", v));
                        }
                    }
                }
            }
        }
        {
            let v = &self.racers[p].veh;
            if v.nitro_active && !was_nitro {
                self.sfx.push(("nitroStart", 1.0));
                self.unlocks.push("nitro");
                self.nitro_kick = 1.0;
                self.shake = (self.shake + 0.35).min(1.0);
            }
            let kmh = v.speed * 3.6;
            if kmh >= 250.0 {
                self.unlocks.push("speed_250");
            }
            if kmh >= 300.0 {
                self.unlocks.push("speed_300");
            }
        }

        // ---- tur takibi
        for i in 0..nr {
            self.track_lap(i);
        }
        self.update_drift(dt);

        // ---- yanlış yön / sıkışma
        if racing && !self.racers[p].finished && self.cfg.mode != Mode::Free {
            let v = &self.racers[p].veh;
            let i = v.track_idx.unwrap_or(0);
            let f = v.quat * Vec3::Z;
            let dot = f.x * self.track.tx[i] + f.z * self.track.tz[i];
            if dot < -0.4 && v.speed > 5.0 {
                self.wrong_t += dt;
                if self.wrong_t > 1.5 {
                    self.message("YANLIŞ YÖN", 0.5, 2);
                }
            } else {
                self.wrong_t = 0.0;
            }
        }
        if racing && !self.racers[p].finished && self.racers[p].veh.speed < 1.0 && self.racers[p].veh.controls.throttle > 0.5 {
            self.stuck_t += dt;
            if self.stuck_t > 3.0 {
                self.message("SIKIŞTIN MI?  R: PİSTE DÖN", 1.5, 2);
                self.stuck_t = 0.0;
            }
        } else {
            self.stuck_t = 0.0;
        }
        // drift modu süre sınırı
        if self.cfg.mode == Mode::Drift && self.state == State::Race && self.race_time >= self.cfg.drift_time && !self.racers[p].finished {
            self.bank_drift();
            self.finish_player();
        }
        // hayalet kaydı
        if self.cfg.mode == Mode::Time && self.state == State::Race && !self.racers[p].finished {
            self.ghost_rec_t += dt;
            if self.ghost_rec_t >= 0.05 {
                self.ghost_rec_t = 0.0;
                let v = &self.racers[p].veh;
                self.ghost_rec.push([v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w]);
            }
        }
        // gaz kesmede egzoz patlaması (yalnızca ses)
        {
            let v = &self.racers[p].veh;
            if v.throttle_eff < 0.05 && v.rpm > v.spec.redline * 0.6 && v.spec.exhaust_tone >= 1.0 && !v.spec.ev && self.rng.next() < 0.012 * v.spec.exhaust_tone {
                self.sfx.push(("backfire", 1.0));
            }
        }
        if let Some(t) = self.finish_t.as_mut() {
            *t += dt;
            if *t > 2.6 && !self.want_results {
                self.want_results = true;
            }
        }
        self.record(dt);
        self.snapshot(dt);
        if inp.rewind {
            self.rewind(3.0);
        }
        // mesajlar
        if let Some(m) = self.msg.as_mut() {
            m.1 -= dt;
            if m.1 <= 0.0 {
                self.msg = None;
            }
        }
        if let Some(m) = self.big.as_mut() {
            m.1 -= dt;
            if m.1 <= 0.0 {
                self.big = None;
            }
        }
        self.shake = (self.shake - dt * 2.2).max(0.0);
        self.nitro_kick = (self.nitro_kick - dt * 3.0).max(0.0);
    }

    fn nan_guard(&mut self, i: usize) {
        let r = &mut self.racers[i];
        let v = &mut r.veh;
        let (p, q, w) = (v.pos, v.quat, v.vel);
        let ok = (p.x + p.y + p.z + q.x + q.y + q.z + q.w + w.x + w.y + w.z).is_finite() && p.y.abs() < 500.0 && p.y > -20.0 && w.length_squared() < 160000.0;
        if ok {
            if self.rng.next() < 0.034 {
                r.safe = (p.x, p.z, v.track_idx.unwrap_or(0));
            }
            return;
        }
        let (sx, sz, si) = r.safe;
        let (px, pz, h) = self.track.point_at(si as isize, 0.0);
        v.place_at(if sx.is_finite() { sx } else { px }, if sz.is_finite() { sz } else { pz }, h);
        v.track_idx = Some(si);
        if r.is_player {
            self.cam.snap = true;
        }
    }

    pub fn respawn(&mut self, i: usize) {
        let tr = &self.track;
        let r = &mut self.racers[i];
        if r.remote.is_some() {
            return;
        }
        let v = &mut r.veh;
        let info = tr.nearest(v.pos.x, v.pos.z, v.track_idx);
        let lat = (info.lat * 0.5).clamp(-tr.half + 2.0, tr.half - 2.0);
        let (x, z, h) = tr.point_at(info.i as isize, lat);
        v.place_at(x, z, h);
        v.track_idx = Some(info.i);
        if r.is_player {
            self.lose_combo();
            self.cam.snap = true;
            self.message("PİSTE DÖNÜLDÜ", 1.0, 0);
        }
    }

    fn auto_steer(&self, i: usize) -> f32 {
        let v = &self.racers[i].veh;
        let tr = &self.track;
        let ti = (v.track_idx.unwrap_or(0) + 8) % tr.n;
        let (px, pz, _) = tr.point_at(ti as isize, 0.0);
        let f = v.quat * Vec3::Z;
        let (dx, dz) = (px - v.pos.x, pz - v.pos.z);
        let rt = dx * -f.z + dz * f.x;
        (rt * 0.15).clamp(-1.0, 1.0)
    }

    fn update_draft(&mut self) {
        let all: Vec<Vec3> = self.racers.iter().map(|r| r.veh.pos).collect();
        for (k, r) in self.racers.iter_mut().enumerate() {
            let v = &mut r.veh;
            let mut d: f32 = 0.0;
            if v.speed > 15.0 {
                let mut f = v.quat * Vec3::Z;
                f.y = 0.0;
                let f = f.normalize_or_zero();
                for (j, o) in all.iter().enumerate() {
                    if j == k {
                        continue;
                    }
                    let (dx, dz) = (o.x - v.pos.x, o.z - v.pos.z);
                    let fw = dx * f.x + dz * f.z;
                    if !(3.0..=28.0).contains(&fw) {
                        continue;
                    }
                    let lat = (dx * -f.z + dz * f.x).abs();
                    if lat > 2.4 {
                        continue;
                    }
                    d = d.max((1.0 - fw / 28.0) * 0.42 * (1.0 - lat / 2.4));
                }
            }
            v.draft = d;
        }
    }

    fn update_pass_by(&mut self) {
        let p = self.player;
        let v = &self.racers[p].veh;
        let f = v.quat * Vec3::Z;
        let (fx, fz) = (f.x, f.z);
        let (vp, vv) = (v.pos, v.vel);
        let mut out = Vec::new();
        for (k, r) in self.racers.iter_mut().enumerate() {
            if k == p {
                continue;
            }
            let o = &r.veh;
            let (dx, dz) = (o.pos.x - vp.x, o.pos.z - vp.z);
            let fwd = dx * fx + dz * fz;
            let lat = dx * -fz + dz * fx;
            let prev = r.pb_f.replace(fwd);
            let Some(prev) = prev else { continue };
            if prev.signum() == fwd.signum() || lat.abs() > 4.5 || fwd.abs() > 8.0 {
                continue;
            }
            let rel = ((o.vel.x - vv.x) * fx + (o.vel.z - vv.z) * fz).abs();
            if rel < 5.0 {
                continue;
            }
            let k = (rel / 25.0).min(1.0) * (1.0 - lat.abs() / 6.0);
            out.push(lat.signum() * k);
        }
        for k in out {
            self.sfx.push(("passby", k));
            self.shake = (self.shake + 0.12 * k.abs()).min(1.0);
        }
    }

    // ---- sürüş yardımı: fren yardımı + saf takip direksiyon yardımı (game.js applyAssist)
    fn apply_assist(&mut self) {
        self.assist_brake = 0.0;
        let lvl = self.assist_lvl.as_str();
        let p = self.player;
        let tr = &self.track;
        let v = &self.racers[p].veh;
        if lvl == "off" || v.assist.model == Model::Drift || self.cfg.mode == Mode::Drift {
            return;
        }
        let Some(info) = v.track_info else { return };
        let speed = v.speed;
        if speed < 5.0 || v.gear < 0 || v.controls.handbrake > 0.3 {
            return;
        }
        let full = lvl == "full";
        let tgt = ai::target_speed(v, tr, 1.0, self.brain.as_ref(), info.i, speed) * if full { 0.98 } else { 1.04 };
        let over = speed - tgt;
        let mut c = v.controls;
        let mut ab = 0.0;
        if over > if full { 0.4 } else { 1.2 } {
            ab = (0.12 + over * if full { 0.2 } else { 0.16 }).min(1.0);
            if ab > c.brake {
                c.brake = ab;
            } else {
                ab = 0.0;
            }
            c.throttle = c.throttle.min((0.6 - over * 0.4).max(0.0));
            c.nitro = false;
        }
        let half = tr.half - 1.4;
        let mut lat = info.lat.clamp(-half, half);
        lat = lat * 0.7 + tr.line[info.i] * 0.85 * 0.3;
        let ld = 6.0 + speed * 0.42;
        let (px, pz, _) = tr.point_at((info.i + (ld / tr.step).round() as usize) as isize, lat);
        let mut fa = v.quat * Vec3::Z;
        fa.y = 0.0;
        let fa = fa.normalize_or_zero();
        let (dx, dz) = (px - v.pos.x, pz - v.pos.z);
        let fw = dx * fa.x + dz * fa.z;
        let rt = dx * -fa.z + dz * fa.x;
        let alpha = (-rt).atan2(fw.max(0.1));
        let need = (-(2.0 * v.spec.wheelbase * alpha.sin() / ld).atan() / (v.spec.steer.to_radians())).clamp(-1.0, 1.0);
        let pst = c.steer;
        let fut = tr.nearest(v.pos.x + v.vel.x * 0.7, v.pos.z + v.vel.z * 0.7, Some(info.i));
        let dl = fut.lat - info.lat;
        let danger = fut.lat.abs() > tr.half - 0.6 && fut.lat.signum() == (if dl != 0.0 { dl } else { fut.lat }).signum();
        let mut out = pst;
        if pst.abs() > 0.05 && pst.signum() == need.signum() {
            let k = if full { 1.0 } else { 0.85 };
            if need.abs() * k > pst.abs() {
                out = need * k;
            }
        } else if pst.abs() <= 0.05 && danger {
            out = need * if full { 0.8 } else { 0.6 };
        } else if danger && full && pst.signum() != need.signum() {
            out = pst * 0.5 + need * 0.5;
        }
        c.steer = out.clamp(-1.0, 1.0);
        self.racers[p].veh.controls = c;
        self.assist_brake = ab;
    }

    fn set_autopilot(&mut self, on: bool) {
        if on && (self.cfg.mode == Mode::Drift || self.mp.is_some()) {
            self.message("OTOPİLOT BU MODDA YOK", 1.5, 2);
            return;
        }
        self.autopilot = on;
        let p = self.player;
        if on {
            if self.pilot.is_none() {
                self.pilot = Some(AiDriver::new(1.0, 0.0, 99));
            }
            self.ap_auto = Some(self.racers[p].veh.assist.auto);
            self.racers[p].veh.assist.auto = true;
            self.ap_lap = true;
            self.ap_ov = 0.0;
        } else if let Some(a) = self.ap_auto.take() {
            self.racers[p].veh.assist.auto = a;
        }
        self.message(if on { "OTOPİLOT AÇIK" } else { "OTOPİLOT KAPALI" }, 1.4, if on { 1 } else { 0 });
        self.sfx.push(("toggle", 1.0));
    }

    fn run_autopilot(&mut self, dt: f32, inp: &RaceInput) {
        let p = self.player;
        let snaps: Vec<CarSnap> = self.racers.iter().map(|r| CarSnap { pos: r.veh.pos, vel: r.veh.vel, info: r.veh.track_info, is_player: false }).collect();
        let mut need = false;
        if let Some(pl) = self.pilot.as_mut() {
            pl.update(dt, &mut self.racers[p].veh, p, &snaps, &self.track, None, true);
            need = pl.needs_respawn(&self.racers[p].veh);
        }
        if need {
            self.respawn(p);
        }
        let ov = inp.c.steer.abs() > 0.55 || inp.c.brake > 0.5 || inp.c.handbrake > 0.5;
        self.ap_ov = if ov { self.ap_ov + dt } else { 0.0 };
        if self.ap_ov > 0.35 {
            self.set_autopilot(false);
        }
        let v = &mut self.racers[p].veh;
        if v.controls.nitro && !(inp.c.nitro || v.nitro > v.spec.nitro_cap * 0.3) {
            v.controls.nitro = false;
        }
    }

    // ---- tur sayımı (game.js trackLap)
    fn track_lap(&mut self, i: usize) {
        if matches!(self.state, State::Countdown | State::Intro) {
            return;
        }
        if self.racers[i].remote.is_some() {
            return;
        }
        let n = self.track.n;
        let r = &mut self.racers[i];
        let idx = r.veh.track_idx.unwrap_or(0);
        let last = r.last_idx;
        let nf = n as f32;
        let (idf, lf) = (idx as f32, last as f32);
        let mut player_lap = None;
        let mut finished_now = false;
        let mut final_lap = false;
        if idf > nf * 0.4 && idf < nf * 0.6 {
            r.half = true;
        }
        if lf > nf * 0.8 && idf < nf * 0.2 {
            if r.half {
                r.lap += 1;
                r.half = false;
                if r.lap > 1 {
                    let lt = self.race_time - r.lap_start;
                    r.last = Some(lt);
                    if r.best.map(|b| lt < b).unwrap_or(true) {
                        r.best = Some(lt);
                    }
                    if r.is_player {
                        player_lap = Some(lt);
                    }
                }
                r.lap_start = self.race_time;
                if r.lap as u32 > self.laps && self.laps != u32::MAX && !r.finished {
                    r.finished = true;
                    r.finish_time = Some(self.race_time);
                    finished_now = r.is_player;
                } else if r.is_player && r.lap as u32 == self.laps && self.laps > 1 && self.laps != u32::MAX {
                    final_lap = true;
                }
                if r.is_player && r.lap == 1 {
                    self.ghost_rec.clear();
                    self.ghost_rec_t = 0.0;
                }
            }
        } else if lf < nf * 0.2 && idf > nf * 0.8 && r.lap > 0 {
            r.lap -= 1;
            r.half = true;
        }
        r.last_idx = idx;
        if let Some(lt) = player_lap {
            self.on_player_lap(lt);
        }
        if final_lap {
            self.message("SON TUR!", 2.0, 1);
            self.sfx.push(("finalLap", 1.0));
        }
        if finished_now {
            self.finish_player();
        }
    }

    fn on_player_lap(&mut self, lt: f32) {
        let p = self.player;
        if self.racers[p].lap_hits == 0 {
            self.unlocks.push("clean_lap");
        }
        self.racers[p].lap_hits = 0;
        let rec = self.record_best;
        let mut txt = format!("TUR {}", fmt_time(lt));
        if let Some(r) = self.prev_best.or(rec) {
            let d = lt - r;
            txt += &format!("  ({}{:.3})", if d < 0.0 { "−" } else { "+" }, d.abs());
        }
        self.prev_best = Some(self.prev_best.map(|b| b.min(lt)).unwrap_or(lt));
        let ap = self.ap_lap;
        self.ap_lap = self.autopilot;
        if ap {
            txt += "  · OTOPİLOT";
            self.sfx.push(("lap", 1.0));
        } else if rec.map(|r| lt < r).unwrap_or(true) {
            self.record_best = Some(lt);
            txt += "  · REKOR!";
            self.sfx.push(("best", 1.0));
        } else {
            self.sfx.push(("lap", 1.0));
        }
        self.message(&txt, 2.5, 1);
        if self.cfg.mode == Mode::Time {
            if !ap && self.ghost_best.map(|g| lt < g).unwrap_or(true) && self.ghost_rec.len() > 10 {
                self.ghost_best = Some(lt);
                let d = std::mem::take(&mut self.ghost_rec);
                if self.rewinds_lap == 0 {
                    if let Some(pth) = ghost_path(&self.cfg.track) {
                        if let Some(dir) = pth.parent() {
                            let _ = std::fs::create_dir_all(dir);
                        }
                        let _ = std::fs::write(pth, json!({ "t": lt, "d": d }).to_string());
                    }
                }
                if let Some(g) = self.ghost.as_mut() {
                    g.0 = d;
                } else {
                    self.pending_ghost = Some(d);
                }
            }
            self.rewinds_lap = 0;
            self.ghost_rec.clear();
        }
    }

    fn finish_player(&mut self) {
        let p = self.player;
        if self.finish_t.is_some() {
            return;
        }
        self.racers[p].finished = true;
        if self.autopilot {
            self.autopilot = false;
            if let Some(a) = self.ap_auto.take() {
                self.racers[p].veh.assist.auto = a;
            }
        }
        if self.racers[p].finish_time.is_none() {
            self.racers[p].finish_time = Some(self.race_time);
        }
        self.state = State::Finished;
        self.finish_t = Some(0.0);
        let pos = self.standings().iter().position(|e| e.me).unwrap_or(0) + 1;
        self.sfx.push(("finish", if pos == 1 || self.cfg.mode != Mode::Race { 1.0 } else { 0.0 }));
        if self.racers[p].dnf {
            self.message("SÜRE BİTTİ — DNF", 2.5, 2);
        } else if self.cfg.mode == Mode::Drift {
            self.message("SÜRE DOLDU!", 2.5, 1);
        } else if self.mp.is_some() && self.cfg.mode == Mode::Race {
            let m = self.mp.as_ref().unwrap();
            let k = m.order.len() + if m.order.contains(&m.my_id) { 0 } else { 1 };
            self.message(&if k == 1 { "KAZANDIN!".to_string() } else { format!("{k}. OLDUN") }, 3.0, 1);
        } else {
            self.message("BİTİŞ!", 2.5, 1);
        }
        self.finished_now = true;
    }

    // ---- drift puanı
    fn update_drift(&mut self, dt: f32) {
        let p = self.player;
        if self.state != State::Race || self.racers[p].finished {
            if self.drift.show > 0.0 {
                self.drift.show -= dt;
            }
            return;
        }
        let v = &self.racers[p].veh;
        let ang = v.drift_angle.abs().to_degrees();
        let drifting = v.speed > 7.0 && ang > 12.0 && ang < 115.0 && v.grounded >= 2 && v.speed_long > 1.0;
        let speed = v.speed;
        let d = &mut self.drift;
        if drifting {
            if !d.active {
                d.active = true;
                d.chain = 0.0;
                d.pts = 0.0;
                d.mult = 1;
            }
            d.idle = 0.0;
            d.chain += dt;
            let m = (1 + (d.chain / 2.5).floor() as u32).min(5);
            if m > d.mult {
                d.mult = m;
                self.sfx.push(("combo", m as f32));
            }
            d.pts += (ang - 10.0) * speed * dt * 0.32 * d.mult as f32;
            d.state = 0;
        } else if d.active {
            d.idle += dt;
            if d.idle > 1.1 {
                self.bank_drift();
            }
        } else if d.show > 0.0 {
            d.show -= dt;
        }
    }
    fn bank_drift(&mut self) {
        let d = &mut self.drift;
        if !d.active {
            return;
        }
        let pts = d.pts.round();
        d.active = false;
        if pts > 50.0 {
            d.total += pts;
            d.best = d.best.max(pts);
            d.state = 1;
            d.show = 1.2;
            d.last_pts = pts;
            if pts >= 5000.0 {
                self.unlocks.push("drift_5k");
                self.message(&format!("EFSANE DRIFT! +{}", pts as i64), 1.6, 1);
            } else if pts > 2000.0 {
                self.message(&format!("HARİKA DRIFT! +{}", pts as i64), 1.4, 1);
            }
        }
        self.drift.pts = 0.0;
    }
    fn lose_combo(&mut self) {
        let d = &mut self.drift;
        if !d.active || d.pts < 50.0 {
            return;
        }
        d.state = 2;
        d.show = 1.2;
        d.last_pts = d.pts.round();
        d.active = false;
        d.pts = 0.0;
        self.message("KOMBO KAYBOLDU", 1.2, 2);
    }

    // ---- geri sarma
    fn snapshot(&mut self, dt: f32) {
        if self.mp.is_some() || self.state != State::Race || self.racers[self.player].finished {
            return;
        }
        self.snap_t += dt;
        if self.snap_t < 0.1 {
            return;
        }
        self.snap_t = 0.0;
        let racers = self
            .racers
            .iter()
            .map(|r| {
                let v = &r.veh;
                SnapR {
                    lap: r.lap,
                    half: r.half,
                    last_idx: r.last_idx,
                    lap_start: r.lap_start,
                    best: r.best,
                    last: r.last,
                    pos: v.pos,
                    quat: v.quat,
                    vel: v.vel,
                    ang: v.ang_vel,
                    gear: v.gear,
                    rpm: v.rpm,
                    steer: v.steer_angle,
                    nitro: v.nitro,
                    turbo: v.turbo,
                    idx: v.track_idx,
                    w: v.wheels.iter().map(|w| [w.omega, w.comp, w.comp_vel]).collect(),
                }
            })
            .collect();
        self.snaps.push(Snap { t: self.race_time, rec_len: self.rec_frames, ghost_len: self.ghost_rec.len(), racers });
        if self.snaps.len() > 100 {
            self.snaps.remove(0);
        }
    }

    fn rewind(&mut self, sec: f32) {
        if self.mp.is_some() || self.cfg.mode == Mode::Drift || self.state != State::Race || self.racers[self.player].finished || self.snaps.is_empty() {
            return;
        }
        let target = self.race_time - sec;
        let mut k = self.snaps.len() - 1;
        while k > 0 && self.snaps[k].t > target {
            k -= 1;
        }
        let s = self.snaps.remove(k);
        self.snaps.truncate(k);
        self.race_time = s.t;
        for (r, d) in self.racers.iter_mut().zip(s.racers.iter()) {
            r.lap = d.lap;
            r.half = d.half;
            r.last_idx = d.last_idx;
            r.lap_start = d.lap_start;
            r.best = d.best;
            r.last = d.last;
            r.rec.truncate(s.rec_len);
            let v = &mut r.veh;
            v.pos = d.pos;
            v.quat = d.quat;
            v.vel = d.vel;
            v.ang_vel = d.ang;
            v.gear = d.gear;
            v.rpm = d.rpm;
            v.steer_angle = d.steer;
            v.nitro = d.nitro;
            v.turbo = d.turbo;
            v.track_idx = d.idx;
            v.track_info = None;
            for (w, q) in v.wheels.iter_mut().zip(d.w.iter()) {
                w.omega = q[0];
                w.comp = q[1];
                w.comp_vel = q[2];
            }
        }
        self.rec_frames = s.rec_len;
        self.ghost_rec.truncate(s.ghost_len);
        self.rewinds += 1;
        self.rewinds_lap += 1;
        self.cam.snap = true;
        self.shake = 0.0;
        self.lose_combo();
        self.message(&format!("{} SN GERİ SARILDI", sec as i32), 1.2, 0);
        self.sfx.push(("back", 1.0));
    }

    // ---- tekrar izleme kaydı (30 Hz)
    fn record(&mut self, dt: f32) {
        if !self.racing() || self.rec_frames > 30 * 600 {
            return;
        }
        self.rec_t += dt;
        while self.rec_t >= 1.0 / 30.0 {
            self.rec_t -= 1.0 / 30.0;
            for r in self.racers.iter_mut() {
                let v = &r.veh;
                r.rec.truncate(self.rec_frames);
                r.rec.push([v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w, v.steer_angle, v.speed_long, v.wheels[0].len, v.wheels[1].len, v.wheels[2].len, v.wheels[3].len, v.controls.brake, v.nitro_active as u8 as f32, v.rpm, v.throttle_eff]);
            }
            self.rec_frames += 1;
        }
    }

    pub fn start_replay(&mut self) -> bool {
        if self.rec_frames < 10 {
            return false;
        }
        self.unlocks.push("director");
        self.state = State::Replay;
        self.replay = Some(ReplaySt { t: 0.0, speed: 1.0, playing: true, cam: 0, focus: self.player, end: (self.rec_frames - 1) as f32 / 30.0, cam_t: 0.0, tv_i: 0 });
        self.cam.snap = true;
        true
    }
    pub fn stop_replay(&mut self) {
        self.state = State::Finished;
        self.replay = None;
    }

    fn sample(r: &Racer, t: f32) -> Option<[f32; 17]> {
        let n = r.rec.len();
        if n == 0 {
            return None;
        }
        let f = (t * 30.0).clamp(0.0, n as f32 - 1.001);
        let i = f.floor() as usize;
        let u = f - i as f32;
        let a = &r.rec[i];
        let b = &r.rec[(i + 1).min(n - 1)];
        let mut o = [0.0; 17];
        for k in 0..17 {
            o[k] = a[k] + (b[k] - a[k]) * u;
        }
        let qa = Quat::from_xyzw(a[3], a[4], a[5], a[6]);
        let qb = Quat::from_xyzw(b[3], b[4], b[5], b[6]);
        let q = qa.slerp(qb, u);
        o[3] = q.x;
        o[4] = q.y;
        o[5] = q.z;
        o[6] = q.w;
        Some(o)
    }

    fn update_replay(&mut self, dt: f32, inp: &RaceInput) {
        let Some(rp) = self.replay.as_mut() else { return };
        if rp.playing {
            rp.t += dt * rp.speed;
        }
        if rp.t > rp.end {
            rp.t = 0.0;
            self.cam.snap = true;
        }
        rp.t = rp.t.clamp(0.0, rp.end);
        if inp.camera {
            rp.cam = (rp.cam + 1) % 4;
            self.cam.snap = true;
        }
        rp.cam_t += dt;
        let t = rp.t;
        for r in self.racers.iter_mut() {
            if let Some(o) = Self::sample(r, t) {
                let v = &mut r.veh;
                v.pos = Vec3::new(o[0], o[1], o[2]);
                v.quat = Quat::from_xyzw(o[3], o[4], o[5], o[6]).normalize();
                v.steer_angle = o[7];
                v.speed_long = o[8];
                v.speed = o[8].abs();
                for k in 0..4 {
                    v.wheels[k].len = o[9 + k];
                    let r0 = v.wheels[k].r.max(0.1);
                    v.wheels[k].rot += o[8] / r0 * dt * rp.speed * if rp.playing { 1.0 } else { 0.0 };
                }
                v.controls.brake = o[13];
                v.nitro_active = o[14] > 0.5;
                v.rpm = o[15];
                v.throttle_eff = o[16];
            }
        }
    }

    pub fn replay_seek(&mut self, d: f32) {
        if let Some(rp) = self.replay.as_mut() {
            rp.t = (rp.t + d).clamp(0.0, rp.end);
            self.cam.snap = true;
        }
    }
    pub fn replay_focus_next(&mut self) {
        let n = self.racers.len();
        if let Some(rp) = self.replay.as_mut() {
            rp.focus = (rp.focus + 1) % n;
            self.cam.snap = true;
        }
    }

    // ---- ağ
    pub fn update_remotes(&mut self, dt: f32) {
        let k = 1.0 - (-14.0 * dt).exp();
        for r in self.racers.iter_mut() {
            let Some(rs) = r.remote.as_mut() else { continue };
            rs.age += dt;
            let s = &rs.target;
            if s.q == [0.0; 4] {
                continue;
            }
            let age = rs.age.min(0.25);
            let tp = Vec3::new(s.p[0] + s.v[0] * age, s.p[1] + s.v[1] * age, s.p[2] + s.v[2] * age);
            let tq = Quat::from_xyzw(s.q[0], s.q[1], s.q[2], s.q[3]).normalize();
            let v = &mut r.veh;
            if !rs.init || v.pos.distance_squared(tp) > 400.0 {
                v.pos = tp;
                v.quat = tq;
                rs.init = true;
            }
            v.pos = v.pos.lerp(tp, k);
            v.quat = v.quat.slerp(tq, k);
            v.vel = Vec3::from(s.v);
            v.speed = (s.v[0] * s.v[0] + s.v[2] * s.v[2]).sqrt();
            v.steer_angle += (s.st - v.steer_angle) * k;
            v.rpm = s.r.max(800.0);
            v.throttle_eff = s.th;
            v.controls.brake = if s.b { 1.0 } else { 0.0 };
            v.nitro_active = s.n;
            v.track_idx = Some(s.idx.min(self.track.n - 1));
            for w in v.wheels.iter_mut() {
                w.len = w.rest_len * 0.75;
                w.rot += v.speed / w.r.max(0.1) * dt;
            }
            r.lap = s.lap;
            r.score = s.sc;
        }
    }

    pub fn on_net_state(&mut self, id: &str, s: NetState) {
        if let Some(r) = self.racers.iter_mut().find(|r| r.id == id) {
            if let Some(rs) = r.remote.as_mut() {
                rs.target = s;
                rs.age = 0.0;
            }
        }
    }

    pub fn on_net_finish(&mut self, id: &str, time: f32, best: Option<f32>, score: f32, dnf: bool) {
        let name = if let Some(r) = self.racers.iter_mut().find(|r| r.id == id) {
            r.finished = true;
            r.finish_time = Some(time);
            r.best = best;
            r.score = score;
            r.dnf = dnf;
            r.name.clone()
        } else {
            "Rakip".into()
        };
        let pf = self.racers[self.player].finished;
        if !dnf && self.cfg.mode == Mode::Race && !pf {
            if let Some(m) = self.mp.as_mut() {
                if m.dnf_t.is_none() {
                    m.dnf_t = Some(45.0);
                    self.message(&format!("{name} BİTİRDİ · SON 45 SANİYE"), 2.5, 2);
                }
            }
        }
    }

    pub fn remove_remote(&mut self, id: &str) {
        if let Some(i) = self.racers.iter().position(|r| r.id == id && r.remote.is_some()) {
            self.racers.remove(i);
            if self.player > i {
                self.player -= 1;
            }
        }
    }

    pub fn net_state(&self) -> NetState {
        let r = &self.racers[self.player];
        let v = &r.veh;
        NetState {
            p: v.pos.to_array(),
            q: [v.quat.x, v.quat.y, v.quat.z, v.quat.w],
            v: v.vel.to_array(),
            st: v.steer_angle,
            lap: r.lap,
            idx: v.track_idx.unwrap_or(0),
            n: v.nitro_active,
            b: v.controls.brake > 0.1,
            r: v.rpm,
            th: v.throttle_eff,
            sc: (self.drift.total + self.drift.pts).round(),
            f: r.finished,
        }
    }

    // ---- sıralama
    pub fn standings(&self) -> Vec<StandEntry> {
        let n = self.track.n as f32;
        let mut list: Vec<StandEntry> = self
            .racers
            .iter()
            .enumerate()
            .map(|(i, r)| StandEntry {
                idx: i,
                name: r.name.clone(),
                car: r.car.name.clone(),
                me: r.is_player,
                finished: r.finished,
                time: r.finish_time,
                best: r.best,
                prog: r.lap as f32 * n + r.veh.track_idx.unwrap_or(0) as f32,
                score: if r.is_player { (self.drift.total + self.drift.pts).round() } else { r.score },
                color: r.color,
                dnf: r.dnf,
                remote: r.remote.is_some(),
            })
            .collect();
        if self.cfg.mode == Mode::Drift {
            list.sort_by(|a, b| b.score.total_cmp(&a.score));
            return list;
        }
        if let Some(m) = &self.mp {
            let id_of = |e: &StandEntry| if e.me { m.my_id.clone() } else { self.racers[e.idx].id.clone() };
            let rank = |e: &StandEntry| if e.dnf { 3 } else if e.finished { 1 } else { 2 };
            list.sort_by(|a, b| {
                let (ra, rb) = (rank(a), rank(b));
                ra.cmp(&rb).then_with(|| match ra {
                    1 => {
                        let oa = m.order.iter().position(|x| *x == id_of(a)).unwrap_or(99);
                        let ob = m.order.iter().position(|x| *x == id_of(b)).unwrap_or(99);
                        oa.cmp(&ob).then(a.time.unwrap_or(0.0).total_cmp(&b.time.unwrap_or(0.0)))
                    }
                    2 => b.prog.total_cmp(&a.prog),
                    _ => std::cmp::Ordering::Equal,
                })
            });
            return list;
        }
        list.sort_by(|a, b| match (a.finished, b.finished) {
            (true, true) => a.time.unwrap_or(0.0).total_cmp(&b.time.unwrap_or(0.0)),
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => b.prog.total_cmp(&a.prog),
        });
        list
    }

    /// öğrenen beyni kayda yaz
    pub fn store_brain(&self, save: &mut Save) {
        if let Some(b) = &self.brain {
            save.v["aiBrain"][&self.cfg.track] = b.to_json();
        }
    }

    // ------------------------------------------------------------
    //  kamera + sahne
    // ------------------------------------------------------------
    fn camera(&mut self, dt: f32) -> Camera {
        let focus = self.replay.as_ref().map(|r| r.focus).unwrap_or(self.player);
        let v = &self.racers[focus].veh;
        let mut fwd = v.quat * Vec3::Z;
        fwd.y = 0.0;
        fwd = fwd.normalize_or_zero();
        let speed = v.speed;
        // giriş: aracın etrafında dönen kamera, sonunda takip kamerasına oturur
        if self.state == State::Intro {
            let k = (self.intro_t / 3.2).clamp(0.0, 1.0);
            let e = 1.0 - (1.0 - k).powi(3);
            let ang = std::f32::consts::PI * (1.0 - e) * 1.6;
            let back = -fwd;
            let side = Vec3::new(-back.z, 0.0, back.x);
            let dist = 5.8 + (1.0 - e) * 6.0;
            let dir = (back * ang.cos() + side * ang.sin()).normalize_or_zero();
            let pos = v.pos + dir * dist + Vec3::Y * (1.65 + (1.0 - e) * 2.5);
            self.cam.pos = pos;
            self.cam.look = v.pos + Vec3::Y * 0.6 + fwd * 3.0 * e;
            self.cam.fov = self.fov_base;
            return Camera { pos, target: self.cam.look, up: Vec3::Y, fov_y: self.cam.fov, near: 0.1, far: 2600.0 };
        }
        // tekrar izleme kameraları
        if let Some(rp) = self.replay.as_mut() {
            if rp.cam == 0 || rp.cam == 3 {
                // pist kenarı TV kameraları: en yakın kameraya geç
                let mut best = (f32::MAX, 0);
                for (i, p) in self.tv.iter().enumerate() {
                    let d = p.distance_squared(v.pos);
                    if d < best.0 {
                        best = (d, i);
                    }
                }
                if best.1 != rp.tv_i {
                    rp.tv_i = best.1;
                }
                let mut pos = self.tv[rp.tv_i];
                if rp.cam == 3 {
                    pos = v.pos + Vec3::new(18.0, 26.0, 12.0);
                }
                let d = pos.distance(v.pos);
                let fov = (2.0 * (5.0 / d.max(1.0)).atan().to_degrees() * 2.2).clamp(8.0, 60.0);
                return Camera { pos, target: v.pos + Vec3::Y * 0.5, up: Vec3::Y, fov_y: fov, near: 0.5, far: 2600.0 };
            }
        }
        let mode = match &self.replay {
            Some(rp) if rp.cam == 1 => 0,
            Some(_) => 2,
            None => self.cam_mode,
        };
        let mut dir = fwd;
        if speed > 4.0 {
            let mut vd = v.vel;
            vd.y = 0.0;
            let vd = vd.normalize_or_zero();
            dir = dir.lerp(vd, (0.2 + v.drift_angle.abs() * 0.4).min(0.45)).normalize_or_zero();
        }
        if self.look_back {
            dir = -dir;
        }
        let c = &mut self.cam;
        let (dist, height, ahead, fov_add) = match mode {
            0 => (5.6 + (speed * 0.018).min(1.6), 1.65 + (speed * 0.004).min(0.3), 3.0 + (speed * 0.09).min(6.0), 0.0),
            1 => (4.2 + (speed * 0.012).min(1.0), 1.25, 3.0 + (speed * 0.08).min(5.0), 4.0),
            _ => (-0.6, 1.05, 10.0, 10.0),
        };
        let want = v.pos - dir * dist + Vec3::Y * height;
        let look_want = v.pos + dir * ahead + Vec3::Y * 0.75;
        if c.snap || mode >= 2 {
            c.pos = want;
            c.look = look_want;
            c.snap = false;
        } else {
            c.pos = c.pos.lerp(want, 1.0 - (-dt * 9.0).exp());
            c.look = c.look.lerp(look_want, 1.0 - (-dt * 14.0).exp());
        }
        if mode >= 2 {
            let up = v.quat * Vec3::Y;
            let (zf, yh) = if mode == 2 { (0.6, 0.62) } else { (v.spec.wheelbase * 0.5 + 1.1, 0.05) };
            let d = if self.look_back { -1.0 } else { 1.0 };
            c.pos = v.pos + (v.quat * Vec3::new(0.0, 0.0, zf * d)) + up * yh;
            c.look = c.pos + v.quat * Vec3::Z * 10.0 * d;
        }
        c.pos.y = c.pos.y.max(0.35);
        let fov_t = self.fov_base + fov_add + (speed * 0.17).min(18.0) + if v.nitro_active { 8.0 } else { 0.0 } + self.nitro_kick * 6.0;
        c.fov += (fov_t - c.fov) * (dt * 4.0).min(1.0);
        c.roll += (-v.ang_vel.y * 0.035 - c.roll) * (dt * 4.0).min(1.0);
        c.roll = c.roll.clamp(-0.07, 0.07);
        let mut pos = c.pos;
        // sarsıntı (çarpışma, nitro)
        let sh = self.shake * self.shake_k * 0.08;
        if sh > 0.0005 && mode < 2 {
            let t = self.time * 47.0;
            pos += Vec3::new((t * 1.3).sin(), (t * 1.7).cos(), (t * 0.9).sin()) * sh;
        }
        let view_dir = (c.look - pos).normalize_or_zero();
        let up = if mode < 2 { Quat::from_axis_angle(view_dir, -c.roll) * Vec3::Y } else { v.quat * Vec3::Y };
        let near = if mode >= 2 { 0.1 } else { ((pos.y - v.pos.y).max(0.0) * 0.12).clamp(0.1, 14.0) };
        Camera { pos, target: c.look, up, fov_y: c.fov, near, far: 2600.0 }
    }

    pub fn draw(&mut self, frame: &mut Frame, dt: f32) {
        let cam = self.camera(dt);
        frame.camera = cam;
        let mut env = world::environment(self.def.theme, self.cfg.tod);
        if self.cfg.rain {
            env.fog_density = env.fog_density.max(0.004) * 1.6;
            env.fog_color = env.fog_color * 0.6 + Vec3::new(0.32, 0.35, 0.4) * 0.4;
            env.sun_color *= 0.45;
            env.clouds = 1.0;
            env.saturation = 0.85;
            env.sky_top = env.sky_top * 0.5 + Vec3::splat(0.25);
            env.sky_horizon = env.sky_horizon * 0.5 + Vec3::splat(0.3);
        }
        if !self.bloom {
            env.bloom = 0.0;
        }
        let focus = self.replay.as_ref().map(|r| r.focus).unwrap_or(self.player);
        let fp = self.racers[focus].veh.pos;
        env.shadow_center = fp + (self.racers[focus].veh.quat * Vec3::Z) * 14.0;
        env.shadow_radius = if self.shadows { 48.0 } else { 0.0 };
        frame.env = env;
        let lit = if self.state == State::Countdown { self.count_step.clamp(0, 5) as u32 } else { 0 };
        self.world.draw(frame, lit);
        let cp = cam.pos;
        for (i, r) in self.racers.iter().enumerate() {
            // kaput / tampon kamerasında kendi aracını çizme
            if i == focus && self.state != State::Replay && self.cam_mode >= 2 && self.state != State::Intro {
                continue;
            }
            if r.veh.pos.distance_squared(cp) > 700.0 * 700.0 {
                continue;
            }
            r.vis.draw(frame, &r.veh);
        }
        // hayalet
        if self.cfg.mode == Mode::Time && self.state == State::Race {
            if let Some(d) = self.pending_ghost.take() {
                if let Some(g) = self.ghost.as_mut() {
                    g.0 = d;
                }
            }
            if let Some((d, vis)) = &self.ghost {
                let t = (self.race_time - self.racers[self.player].lap_start) / 0.05;
                let i = t.floor() as usize;
                let f = t - i as f32;
                if i < d.len() && self.racers[self.player].lap >= 1 {
                    let a = d[i];
                    let b = d[(i + 1).min(d.len() - 1)];
                    let pos = Vec3::new(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
                    let q = Quat::from_xyzw(a[3], a[4], a[5], a[6]).slerp(Quat::from_xyzw(b[3], b[4], b[5], b[6]), f);
                    vis.draw_at(frame, pos, q, &self.racers[self.player].veh);
                }
            }
        }
    }

    // ------------------------------------------------------------
    //  gösterge
    // ------------------------------------------------------------
    pub fn draw_hud(&self, ui: &mut UiBatch, w: f32, h: f32, fps: f32) {
        let s = (h / 720.0).clamp(0.6, 2.5);
        let white = [1.0, 1.0, 1.0, 1.0];
        let dim = [1.0, 1.0, 1.0, 0.55];
        let panel = [0.03, 0.04, 0.07, 0.62];
        let pink = [1.0, 0.18, 0.53, 1.0];
        let cyan = [0.0, 0.83, 1.0, 1.0];
        let p = &self.racers[self.player];
        if let Some(rp) = &self.replay {
            // tekrar izleme çubuğu
            let bw = w * 0.6;
            let bx = (w - bw) / 2.0;
            let by = h - 90.0 * s;
            ui.rect(bx - 16.0 * s, by - 34.0 * s, bw + 32.0 * s, 80.0 * s, panel);
            ui.text("● REPLAY", bx, by - 26.0 * s, 15.0 * s, Font::Bold, Align::Left, [1.0, 0.25, 0.3, 1.0]);
            ui.text(&format!("{}  /  {}", fmt_time(rp.t.max(0.001)), fmt_time(rp.end)), bx + bw / 2.0, by - 26.0 * s, 15.0 * s, Font::Medium, Align::Center, white);
            ui.text(&self.racers[rp.focus].name, bx + bw, by - 26.0 * s, 15.0 * s, Font::Bold, Align::Right, white);
            ui.rect(bx, by, bw, 6.0 * s, [1.0, 1.0, 1.0, 0.15]);
            ui.rect(bx, by, bw * rp.t / rp.end.max(0.01), 6.0 * s, pink);
            ui.text("Boşluk: oynat/duraklat · ← →: sar · 1/2/3: hız · C: kamera · Tab: araç değiştir · Esc: çık", w / 2.0, by + 16.0 * s, 12.0 * s, Font::Medium, Align::Center, dim);
            return;
        }
        if self.state == State::Intro {
            // sinematik şeritler + pist adı
            let k = (1.0 - (self.intro_t - 2.4).max(0.0) / 0.8).clamp(0.0, 1.0);
            ui.rect(0.0, 0.0, w, 70.0 * s * k, [0.0, 0.0, 0.0, 0.9]);
            ui.rect(0.0, h - 70.0 * s * k, w, 70.0 * s * k, [0.0, 0.0, 0.0, 0.9]);
            let a = (self.intro_t / 0.5).min(1.0) * k;
            ui.text_shadow(self.def.name, w / 2.0, h * 0.62, 46.0 * s, Font::Bold, Align::Center, [1.0, 1.0, 1.0, a]);
            let sub = format!("{} · {} · {}", self.cfg.mode.name().to_uppercase(), if self.laps == u32::MAX { "∞ tur".into() } else { format!("{} tur", self.laps) }, p.car.name);
            ui.text(&sub, w / 2.0, h * 0.62 + 56.0 * s, 17.0 * s, Font::Medium, Align::Center, [1.0, 1.0, 1.0, a * 0.8]);
            if self.mp.is_none() {
                ui.text("Gaz: geç", w / 2.0, h - 50.0 * s, 13.0 * s, Font::Medium, Align::Center, [1.0, 1.0, 1.0, a * 0.5]);
            }
        }
        hud::gauge(ui, w, h, &p.veh, self.mph);

        // ---- sol üst: sıra / tur / süre
        let px = 28.0 * s;
        let py = 26.0 * s;
        let st = self.standings();
        let my = st.iter().position(|e| e.me).unwrap_or(0) + 1;
        ui.slant(px, py, 330.0 * s, 112.0 * s, 10.0 * s, panel);
        ui.rect(px, py, 4.0 * s, 112.0 * s, pink);
        let mut x = px + 20.0 * s;
        if self.cfg.mode == Mode::Race || self.mp.is_some() {
            ui.text("SIRA", x, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, dim);
            ui.text(&format!("{my}/{}", st.len()), x, py + 30.0 * s, 36.0 * s, Font::Bold, Align::Left, white);
            x += 96.0 * s;
        }
        if self.laps != u32::MAX {
            ui.text("TUR", x, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, dim);
            ui.text(&format!("{}/{}", (p.lap.max(1) as u32).min(self.laps), self.laps), x, py + 30.0 * s, 36.0 * s, Font::Bold, Align::Left, white);
            x += 90.0 * s;
        }
        let lap_t = if self.racing() && p.lap >= 1 && !p.finished { self.race_time - p.lap_start } else if self.racing() { self.race_time } else { 0.0 };
        if self.cfg.mode == Mode::Drift {
            let left = (self.cfg.drift_time - self.race_time).max(0.0);
            ui.text("KALAN", x, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, dim);
            ui.text(&format!("{:.0} sn", left.ceil()), x, py + 34.0 * s, 28.0 * s, Font::Bold, Align::Left, if left < 10.0 { pink } else { white });
        } else {
            ui.text("SÜRE", x, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, dim);
            ui.text(&fmt_time(lap_t.max(0.0001)), x, py + 34.0 * s, 28.0 * s, Font::Bold, Align::Left, white);
        }
        let best = p.best.map(fmt_time).unwrap_or_else(|| "-:--.---".into());
        let rec = self.record_best.map(fmt_time).unwrap_or_else(|| "-:--.---".into());
        ui.text(&format!("EN İYİ  {best}     REKOR  {rec}"), px + 20.0 * s, py + 80.0 * s, 13.0 * s, Font::Medium, Align::Left, dim);

        // ---- sol: sıralama listesi
        if st.len() > 1 && self.cfg.mode != Mode::Free {
            let mut y = py + 128.0 * s;
            for (k, e) in st.iter().enumerate().take(8) {
                let bg = if e.me { [1.0, 0.18, 0.53, 0.35] } else { [0.03, 0.04, 0.07, 0.5] };
                ui.rect(px, y, 230.0 * s, 24.0 * s, bg);
                ui.rect(px, y, 4.0 * s, 24.0 * s, e.color);
                ui.text(&format!("{}", k + 1), px + 12.0 * s, y + 4.0 * s, 14.0 * s, Font::Bold, Align::Left, white);
                ui.text(&e.name, px + 36.0 * s, y + 5.0 * s, 13.0 * s, Font::Medium, Align::Left, white);
                let tail = if self.cfg.mode == Mode::Drift {
                    format!("{}", e.score as i64)
                } else if e.finished {
                    if e.dnf { "DNF".into() } else { "✓".into() }
                } else {
                    String::new()
                };
                ui.text(&tail, px + 222.0 * s, y + 5.0 * s, 13.0 * s, Font::Medium, Align::Right, dim);
                y += 27.0 * s;
            }
        }

        // ---- sağ üst: mini harita
        self.minimap(ui, w - 200.0 * s, 46.0 * s, 170.0 * s, s);
        if self.show_fps {
            ui.text(&format!("{:.0} FPS · {}", fps, CAM_NAMES[self.cam_mode as usize]), w - 20.0 * s, 16.0 * s, 12.0 * s, Font::Medium, Align::Right, dim);
        }

        // ---- drift paneli
        let d = &self.drift;
        if d.active || d.show > 0.0 {
            let (val, lbl, col) = if d.active {
                (format!("{}", d.pts.round() as i64), if d.idle > 0.1 { "DEVAM ET…" } else { "DRIFT" }, white)
            } else if d.state == 2 {
                (format!("{}", d.last_pts as i64), "ÇARPIŞMA", [1.0, 0.35, 0.3, 1.0])
            } else {
                (format!("+{}", d.last_pts as i64), "PUAN", [0.5, 1.0, 0.6, 1.0])
            };
            let cx = w / 2.0;
            let y = h * 0.12;
            ui.text(lbl, cx, y, 14.0 * s, Font::Bold, Align::Center, cyan);
            ui.text_shadow(&val, cx, y + 18.0 * s, 44.0 * s, Font::Bold, Align::Center, col);
            if d.active {
                ui.text_shadow(&format!("×{}", d.mult), cx + ui.measure(&val, 44.0 * s, Font::Bold) / 2.0 + 30.0 * s, y + 26.0 * s, 28.0 * s, Font::Bold, Align::Center, pink);
                let bw = 160.0 * s;
                ui.rect(cx - bw / 2.0, y + 72.0 * s, bw, 4.0 * s, [1.0, 1.0, 1.0, 0.2]);
                ui.rect(cx - bw / 2.0, y + 72.0 * s, bw * ((d.chain % 2.5) / 2.5), 4.0 * s, pink);
            }
        }
        if matches!(self.cfg.mode, Mode::Drift | Mode::Free) {
            ui.text(&format!("TOPLAM DRIFT  {}", d.total as i64), w / 2.0, 14.0 * s, 15.0 * s, Font::Bold, Align::Center, white);
        }
        if self.assist_brake > 0.15 {
            ui.rect(w / 2.0 - 40.0 * s, h - 120.0 * s, 80.0 * s, 26.0 * s, [0.95, 0.2, 0.2, 0.85]);
            ui.text("FREN", w / 2.0, h - 116.0 * s, 14.0 * s, Font::Bold, Align::Center, white);
        }
        if self.autopilot {
            ui.rect(w / 2.0 - 110.0 * s, h - 160.0 * s, 220.0 * s, 28.0 * s, [0.0, 0.6, 0.8, 0.85]);
            ui.text("OTOPİLOT · O / müdahale et", w / 2.0, h - 155.0 * s, 14.0 * s, Font::Bold, Align::Center, white);
        }
        // ---- büyük geri sayım
        if let Some((t, life)) = &self.big {
            let a = life.min(0.3) / 0.3;
            let sz = 120.0 * s * (1.0 + (0.65 - life).max(0.0) * 0.4);
            let c = if t == "GO!" { [0.4, 1.0, 0.5, a] } else { [1.0, 1.0, 1.0, a] };
            ui.text_shadow(t, w / 2.0, h * 0.3 - sz * 0.4, sz, Font::Bold, Align::Center, c);
        }
        // ---- orta mesaj
        if let Some((m, t, kind)) = &self.msg {
            let a = t.min(0.4) / 0.4;
            let mw = ui.measure(m, 26.0 * s, Font::Bold) + 60.0 * s;
            let bg = match kind {
                1 => [0.05, 0.35, 0.2, 0.78 * a],
                2 => [0.45, 0.06, 0.08, 0.8 * a],
                _ => [0.03, 0.04, 0.07, 0.72 * a],
            };
            ui.slant(w / 2.0 - mw / 2.0, h * 0.24, mw, 50.0 * s, 12.0 * s, bg);
            ui.text_shadow(m, w / 2.0, h * 0.24 + 11.0 * s, 26.0 * s, Font::Bold, Align::Center, [1.0, 1.0, 1.0, a]);
        }
        if self.hit_flash > 0.0 {
            ui.rect(0.0, 0.0, w, h, [1.0, 0.1, 0.05, self.hit_flash * 0.25]);
        }
        ui.text("W/S gaz-fren · A/D direksiyon · Boşluk el freni · Shift nitro · E/Q vites · C kamera · R piste dön · T geri sar · O otopilot · B arkaya bak · Esc duraklat", 20.0 * s, h - 22.0 * s, 11.0 * s, Font::Medium, Align::Left, [1.0, 1.0, 1.0, 0.35]);
    }

    fn minimap(&self, ui: &mut UiBatch, x: f32, y: f32, size: f32, s: f32) {
        let tr = &self.track;
        let (mut x0, mut x1, mut z0, mut z1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
        for i in 0..tr.n {
            x0 = x0.min(tr.x[i]);
            x1 = x1.max(tr.x[i]);
            z0 = z0.min(tr.z[i]);
            z1 = z1.max(tr.z[i]);
        }
        let k = size / (x1 - x0).max(z1 - z0).max(1.0);
        let (cx, cz) = ((x0 + x1) / 2.0, (z0 + z1) / 2.0);
        let ox = x + size / 2.0;
        let oy = y + size / 2.0;
        // harita: pist +x sağda → ekranda ters çevir (kuzey yukarı, sağ el)
        let map = |px: f32, pz: f32| (ox - (px - cx) * k, oy - (pz - cz) * k);
        ui.rect(x - 10.0 * s, y - 10.0 * s, size + 20.0 * s, size + 20.0 * s, [0.03, 0.04, 0.07, 0.45]);
        let step = 3;
        let mut i = 0;
        while i < tr.n {
            let j = (i + step) % tr.n;
            let (ax, ay) = map(tr.x[i], tr.z[i]);
            let (bx, by) = map(tr.x[j], tr.z[j]);
            ui.line(ax, ay, bx, by, 4.0 * s, [1.0, 1.0, 1.0, 0.55]);
            i += step;
        }
        let (sx, sy) = map(tr.x[0], tr.z[0]);
        ui.rect(sx - 3.0 * s, sy - 3.0 * s, 6.0 * s, 6.0 * s, [1.0, 1.0, 1.0, 1.0]);
        for (i, r) in self.racers.iter().enumerate() {
            let (px, py) = map(r.veh.pos.x, r.veh.pos.z);
            let sz = if i == self.player { 9.0 } else { 6.0 } * s;
            ui.rect(px - sz / 2.0, py - sz / 2.0, sz, sz, if i == self.player { [1.0, 0.18, 0.53, 1.0] } else { r.color });
        }
    }
}
