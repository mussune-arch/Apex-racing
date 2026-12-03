// ============================================================
//  Apex Racing — oyun verileri
//  Arabalar, parçalar, ayarlar, kariyer ve başarımlar web sürümünün data.js'inden
//  birebir dışa aktarılan game/data/web_data.json'dan okunur (tek kaynak).
// ============================================================
#![allow(dead_code)]
use serde_json::Value;
use std::sync::OnceLock;

static DATA: OnceLock<Value> = OnceLock::new();

/// web sürümünün tüm veri tabloları (CARS, PARTS, TUNE, CAREER, ACHIEVEMENTS, ...)
pub fn db() -> &'static Value {
    DATA.get_or_init(|| serde_json::from_str(include_str!("../data/web_data.json")).expect("web_data.json"))
}

pub fn f(v: &Value, k: &str) -> f32 {
    v.get(k).and_then(|x| x.as_f64()).unwrap_or(0.0) as f32
}
pub fn fo(v: &Value, k: &str) -> Option<f32> {
    v.get(k).and_then(|x| x.as_f64()).map(|x| x as f32)
}
pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}
pub fn b(v: &Value, k: &str) -> bool {
    v.get(k).and_then(|x| x.as_bool()).unwrap_or(false)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Drive {
    Rwd,
    Fwd,
    Awd,
}

impl Drive {
    pub fn name(self) -> &'static str {
        match self {
            Drive::Rwd => "RWD",
            Drive::Fwd => "FWD",
            Drive::Awd => "AWD",
        }
    }
}

#[derive(Clone, Debug)]
pub struct CarDef {
    pub id: String,
    pub name: String,
    pub class: String,
    pub desc: String,
    pub model: String,
    pub price: f32,
    pub drive: Drive,
    pub mass: f32,
    pub hp: f32,
    pub peak_rpm: f32,
    pub redline: f32,
    pub idle: f32,
    pub cyl: u32,
    pub wheelbase: f32,
    pub track: f32,
    pub wheel_r: f32,
    pub tire_w: f32,
    pub front_weight: f32,
    pub cg_h: f32,
    pub gears: Vec<f32>,
    pub final_drive: f32,
    pub steer: f32,
    pub aero_base: f32,
    pub color: String,
    pub body: [f32; 3], // L, W, H
    pub exclusive: bool,
    pub unlimited: bool,
    pub ev: bool,
}

fn car_from(v: &Value) -> CarDef {
    let body = &v["body"];
    CarDef {
        id: s(v, "id").into(),
        name: s(v, "name").into(),
        class: s(v, "cls").into(),
        desc: s(v, "desc").into(),
        model: s(v, "model").into(),
        price: f(v, "price"),
        drive: match s(v, "drive") {
            "AWD" => Drive::Awd,
            "FWD" => Drive::Fwd,
            _ => Drive::Rwd,
        },
        mass: f(v, "mass"),
        hp: f(v, "hp"),
        peak_rpm: f(v, "peakRpm"),
        redline: f(v, "redline"),
        idle: f(v, "idle"),
        cyl: f(v, "cyl") as u32,
        wheelbase: f(v, "wheelbase"),
        track: f(v, "track"),
        wheel_r: f(v, "wheelR"),
        tire_w: f(v, "tireW"),
        front_weight: f(v, "frontWeight"),
        cg_h: f(v, "cgH"),
        gears: v["gears"].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(1.0) as f32).collect()).unwrap_or_default(),
        final_drive: f(v, "final"),
        steer: f(v, "steer"),
        aero_base: fo(v, "aeroBase").unwrap_or(0.5),
        color: s(v, "color").into(),
        body: [f(body, "L"), f(body, "W"), f(body, "H")],
        exclusive: b(v, "exclusive"),
        unlimited: b(v, "unlimited"),
        ev: b(v, "ev"),
    }
}

/// tüm arabalar (gizli araba dahil)
pub fn cars() -> Vec<CarDef> {
    db()["CARS"].as_array().unwrap().iter().map(car_from).collect()
}
pub fn car_by_id(id: &str) -> CarDef {
    let all = cars();
    all.iter().find(|c| c.id == id).cloned().unwrap_or_else(|| all[0].clone())
}

/// pistin web tanımı (açıklama vb.)
pub fn track_json(id: &str) -> &'static Value {
    db()["TRACKS"].as_array().unwrap().iter().find(|t| s(t, "id") == id).unwrap_or(&Value::Null)
}

pub fn parts() -> &'static Value {
    &db()["PARTS"]
}
pub fn part_order() -> Vec<&'static str> {
    db()["PART_ORDER"].as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect()
}
/// parçanın seviye tanımı
pub fn part_level(k: &str, i: usize) -> &'static Value {
    let lv = &parts()[k]["levels"];
    let n = lv.as_array().map(|a| a.len()).unwrap_or(1);
    &lv[i.min(n.saturating_sub(1))]
}
pub fn part_levels(k: &str) -> usize {
    parts()[k]["levels"].as_array().map(|a| a.len()).unwrap_or(1)
}

/// fabrika ayarları (data.js defaultTune)
pub fn default_tune(car: &CarDef) -> Value {
    let mut t = serde_json::Map::new();
    for g in db()["TUNE"].as_array().unwrap() {
        for it in g["items"].as_array().unwrap() {
            t.insert(s(it, "k").into(), it["d"].clone());
        }
    }
    t.insert("final".into(), serde_json::json!(car.final_drive));
    t.insert("diffLock".into(), Value::Null);
    Value::Object(t)
}

/// yeni araba kaydı (parçalar, ayarlar, boya)
pub fn default_car_save(car: &CarDef) -> Value {
    let mut parts = serde_json::Map::new();
    let mut owned = serde_json::Map::new();
    for k in part_order() {
        parts.insert(k.into(), serde_json::json!(0));
        owned.insert(k.into(), serde_json::json!([0]));
    }
    let raw = db()["CARS"].as_array().unwrap().iter().find(|c| s(c, "id") == car.id).cloned().unwrap_or(Value::Null);
    let mut paint = serde_json::json!({
        "color": car.color, "finish": s(&raw, "finish"), "color2": "#111111", "rim": 0, "rimColor": "#c9ced6",
        "caliper": "#d71920", "neon": "none", "tint": 0.75, "plate": "APEX", "livery": "none", "lcolor": "#ffffff", "number": 7
    });
    if let Some(dp) = raw.get("defPaint").and_then(|x| x.as_object()) {
        for (k, v) in dp {
            paint[k] = v.clone();
        }
    }
    serde_json::json!({ "parts": parts, "owned": owned, "tune": default_tune(car), "paint": paint })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Theme {
    Monaco,
    Tokyo,
    City,
    Forest,
    Industrial,
    Desert,
    Snow,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Tod {
    Day,
    Sunset,
    Night,
}

pub enum Shape {
    /// köşe noktaları + yuvarlatma yarıçapları (şehir sokakları)
    Points(&'static [[f32; 2]], &'static [f32]),
    /// harmonik kapalı eğri: R, sx, sz, [(n, genlik, faz)]
    Harmonic(f32, f32, f32, &'static [[f32; 3]]),
}

pub struct TrackDef {
    pub id: &'static str,
    pub name: &'static str,
    pub shape: Shape,
    pub width: f32,
    pub runoff: f32,
    pub theme: Theme,
    pub tod: Tod,
    pub laps: u32,
}

pub fn tracks() -> Vec<TrackDef> {
    use Shape::*;
    use Theme::*;
    use Tod::*;
    vec![
        TrackDef {
            id: "monaco",
            name: "Monaco Riviera",
            shape: Points(
                &[[0., 0.], [0., 250.], [30., 300.], [150., 370.], [250., 370.], [290., 330.], [270., 280.], [320., 250.], [330., 200.], [300., 150.], [420., 120.], [440., 60.], [400., -60.], [300., -80.], [220., -40.], [190., -60.], [60., -60.], [30., -90.], [0., -60.]],
                &[20., 20., 40., 40., 30., 18., 18., 25., 10., 40., 60., 40., 40., 20., 8., 20., 10., 18., 14.],
            ),
            width: 13.,
            runoff: 2.5,
            theme: Monaco,
            tod: Day,
            laps: 3,
        },
        TrackDef {
            id: "tokyo",
            name: "Tokyo Sakura",
            shape: Points(&[[260., 0.], [520., 0.], [600., 90.], [600., 300.], [420., 300.], [420., 460.], [120., 460.], [120., 300.], [-80., 300.], [-80., 120.], [0., 120.], [0., 0.]], &[0., 70., 70., 60., 60., 60., 60., 60., 60., 38., 38., 50.]),
            width: 16.,
            runoff: 4.,
            theme: Tokyo,
            tod: Sunset,
            laps: 3,
        },
        TrackDef { id: "harbor", name: "Liman Şehri", shape: Harmonic(240., 1.3, 0.85, &[[2., 0.18, 0.3], [3., 0.13, 1.1], [4., 0.07, 2.0], [5., 0.045, 0.7]]), width: 14., runoff: 4., theme: City, tod: Night, laps: 3 },
        TrackDef { id: "mountain", name: "Orman Yarış Yolu", shape: Harmonic(340., 1.1, 0.95, &[[2., 0.2, 0.], [3., 0.12, 2.], [4., 0.07, 0.5], [6., 0.03, 1.], [7., 0.018, 2.5]]), width: 12., runoff: 2.5, theme: Forest, tod: Day, laps: 3 },
        TrackDef { id: "drift", name: "Drift Arenası", shape: Harmonic(150., 1.25, 0.85, &[[2., 0.14, 0.], [3., 0.15, 1.], [4., 0.08, 2.], [5., 0.03, 0.4]]), width: 24., runoff: 5., theme: Industrial, tod: Sunset, laps: 4 },
        TrackDef { id: "desert", name: "Kanyon Otoyolu", shape: Harmonic(430., 1.35, 0.8, &[[2., 0.2, 0.4], [3., 0.06, 0.], [5., 0.015, 1.]]), width: 16., runoff: 7., theme: Desert, tod: Day, laps: 2 },
        TrackDef { id: "neon", name: "Neon Bulvarı", shape: Harmonic(300., 1.5, 0.7, &[[2., 0.24, 0.9], [3., 0.08, 0.2], [4., 0.06, 1.6], [6., 0.02, 0.3]]), width: 15., runoff: 4., theme: City, tod: Night, laps: 3 },
        TrackDef { id: "alpine", name: "Alp Geçidi", shape: Harmonic(320., 1.0, 1.05, &[[2., 0.16, 1.4], [3., 0.14, 0.6], [5., 0.05, 2.2], [7., 0.015, 0.9]]), width: 13., runoff: 6., theme: Snow, tod: Day, laps: 3 },
    ]
}

/// Fizik motorunun kullandığı hesaplanmış araç özellikleri
#[derive(Clone, Debug)]
pub struct Spec {
    pub drive: Drive,
    pub mass: f32,
    pub hp: f32,
    pub peak_torque: f32,
    pub peak_rpm: f32,
    pub redline: f32,
    pub idle: f32,
    pub cyl: u32,
    pub wheelbase: f32,
    pub track: f32,
    pub wheel_r: f32,
    pub tire_w: f32,
    pub front_weight: f32,
    pub cg_h: f32,
    pub l: f32,
    pub w: f32,
    pub h: f32,
    pub gears: Vec<f32>,
    pub final_drive: f32,
    pub shift_time: f32,
    pub lock: f32,
    pub awd_rear: f32,
    pub spring_f: f32,
    pub spring_r: f32,
    pub damper_f: f32,
    pub damper_r: f32,
    pub arb_f: f32,
    pub arb_r: f32,
    pub ride_f: f32,
    pub ride_r: f32,
    pub camber_f: f32,
    pub camber_r: f32,
    pub toe_r: f32,
    pub press_f: f32,
    pub press_r: f32,
    pub mu: f32,
    pub tail: f32,
    pub drift_tire: bool,
    pub brake_torque: f32,
    pub brake_bias: f32,
    pub hb_torque: f32,
    pub cl_a: f32,
    pub aero_bal: f32,
    pub cd_a: f32,
    pub steer: f32,
    pub steer_speed: f32,
    pub boost: f32,
    pub turbo_lag: f32,
    pub nitro_cap: f32,
    pub nitro_pow: f32,
    pub launch_rpm: f32,
    pub ev: bool,
    pub unlimited: bool,
    /// egzoz parçasının ses karakteri (0 stok … 3 düz boru)
    pub exhaust_tone: f32,
}

pub fn torque_shape(rpm: f32, peak: f32, red: f32, ev: bool) -> f32 {
    if ev {
        return if rpm < peak { 1.0 } else { (peak / rpm).max(0.15) };
    }
    if rpm < peak {
        let x = (peak - rpm) / peak;
        return (1.0 - 0.75 * x * x).max(0.25);
    }
    let x = (rpm - peak) / (red - peak + 1400.0).max(500.0);
    (1.0 - 0.55 * x * x).max(0.2)
}

/// Parça + ayardan fizik özelliği üret (data.js computeSpec'in birebir karşılığı)
pub fn compute_spec(car: &CarDef, cs: &Value) -> Spec {
    let p = &cs["parts"];
    let t = &cs["tune"];
    let pl = |k: &str| p.get(k).and_then(|x| x.as_u64()).unwrap_or(0) as usize;
    let lv = |k: &str| part_level(k, pl(k));
    let tv = |k: &str| fo(t, k);
    let tvd = |k: &str, d: f32| fo(t, k).unwrap_or(d);
    let power_mult = f(lv("engine"), "power") * f(lv("exhaust"), "power") * f(lv("ecu"), "power");
    let redline = car.redline + f(lv("engine"), "rev") + f(lv("ecu"), "rev") + if pl("ecu") >= 2 { tvd("revLimit", 0.0) } else { 0.0 };
    let hp = car.hp * power_mult;
    let mut max_shape: f32 = 0.0;
    let mut r = car.idle;
    while r <= redline {
        max_shape = max_shape.max(torque_shape(r, car.peak_rpm, redline, car.ev) * r);
        r += 50.0;
    }
    let peak_torque = hp * 745.7 / (max_shape * 2.0 * std::f32::consts::PI / 60.0);

    let susp = pl("suspension");
    let sf = susp as f32;
    let spring_f = (if susp >= 1 { tvd("springF", 52.0) } else { 46.0 + sf * 3.0 }) * 1000.0;
    let spring_r = (if susp >= 1 { tvd("springR", 48.0) } else { 43.0 + sf * 3.0 }) * 1000.0;
    let damper_f = (if susp >= 2 { tvd("damperF", 4.2) } else { 3.6 + sf * 0.4 }) * 1000.0;
    let damper_r = (if susp >= 2 { tvd("damperR", 4.0) } else { 3.4 + sf * 0.4 }) * 1000.0;
    let arb_f = (if susp >= 1 { tvd("arbF", 14.0) } else { 11.0 }) * 1000.0;
    let arb_r = (if susp >= 1 { tvd("arbR", 10.0) } else { 8.0 }) * 1000.0;
    let ride_f = (if susp >= 2 { tvd("rideF", 0.0) } else if susp == 1 { -20.0 } else { 0.0 }) / 1000.0;
    let ride_r = (if susp >= 2 { tvd("rideR", 0.0) } else if susp == 1 { -20.0 } else { 0.0 }) / 1000.0;
    let camber_f = if susp >= 2 { tvd("camberF", -1.0) } else { -0.8 };
    let camber_r = if susp >= 2 { tvd("camberR", -0.6) } else { -0.5 };
    let toe_r = if susp >= 3 { tvd("toeR", 0.1) } else { 0.1 };

    let tires = lv("tires");
    let gb = lv("gearbox");
    let spread = if b(gb, "tunable") && pl("gearbox") >= 3 { tvd("gearSpread", 1.0) } else { 1.0 };
    let n = car.gears.len();
    let gears: Vec<f32> = car
        .gears
        .iter()
        .enumerate()
        .map(|(i, &g)| {
            let mid = (n as f32 - 1.0) / 2.0;
            if mid > 0.0 {
                g * spread.powf((mid - i as f32) / mid * 0.5)
            } else {
                g
            }
        })
        .collect();
    let diff = lv("diff");
    let lock = if b(diff, "tunable") && tv("diffLock").is_some() { tv("diffLock").unwrap() / 100.0 } else { f(diff, "lock") };
    let aero = lv("aero");
    let wing = if pl("aero") >= 2 { tvd("wing", 50.0) / 100.0 } else { 0.5 };
    let cl_a = car.aero_base + f(aero, "cl") * (0.6 + wing * 0.8);
    let steer = (car.steer + f(lv("steering"), "add")) * (tvd("steerLock", 100.0) / 100.0);
    let weight_kg = f(lv("weight"), "kg");
    let nitro = lv("nitro");
    let turbo = lv("turbo");
    let final_drive = if pl("gearbox") >= 2 && tv("final").map(|x| x != 0.0).unwrap_or(false) { tv("final").unwrap() } else { car.final_drive };
    Spec {
        drive: car.drive,
        mass: car.mass - weight_kg,
        hp,
        peak_torque,
        peak_rpm: car.peak_rpm,
        redline,
        idle: car.idle,
        cyl: car.cyl,
        wheelbase: car.wheelbase,
        track: car.track,
        wheel_r: car.wheel_r,
        tire_w: car.tire_w,
        front_weight: car.front_weight - weight_kg * 0.00005,
        cg_h: car.cg_h,
        l: car.body[0],
        w: car.body[1],
        h: car.body[2],
        gears,
        final_drive,
        shift_time: f(gb, "shift"),
        lock,
        awd_rear: tvd("awdSplit", 62.0) / 100.0,
        spring_f,
        spring_r,
        damper_f,
        damper_r,
        arb_f,
        arb_r,
        ride_f,
        ride_r,
        camber_f,
        camber_r,
        toe_r,
        press_f: tvd("pressF", 32.0),
        press_r: tvd("pressR", 32.0),
        mu: f(tires, "mu"),
        tail: f(tires, "tail"),
        drift_tire: b(tires, "drift"),
        brake_torque: f(lv("brakes"), "torque") * if pl("brakes") >= 2 { tvd("brakePow", 100.0) / 100.0 } else { 1.0 },
        brake_bias: (if pl("brakes") >= 1 { tvd("brakeBias", 64.0) } else { 64.0 }) / 100.0,
        hb_torque: 3200.0 * (tvd("hbPow", 100.0) / 100.0),
        cl_a,
        aero_bal: (if pl("aero") >= 1 { tvd("aeroBal", 40.0) } else { 40.0 }) / 100.0,
        cd_a: 0.72 + f(aero, "drag"),
        steer,
        steer_speed: tvd("steerSpeed", 100.0) / 100.0,
        boost: f(turbo, "boost") * if pl("turbo") >= 1 { tvd("boost", 100.0) / 100.0 } else { 0.0 },
        turbo_lag: f(turbo, "lag"),
        nitro_cap: f(nitro, "cap") * if pl("nitro") >= 1 { 2.0 - tvd("nitroPow", 100.0) / 100.0 } else { 1.0 },
        nitro_pow: f(nitro, "pow") * if pl("nitro") >= 1 { tvd("nitroPow", 100.0) / 100.0 } else { 1.0 },
        launch_rpm: if car.ev { 0.0 } else if pl("ecu") >= 2 { tvd("launch", 3500.0) } else { 3000.0 },
        ev: car.ev,
        unlimited: car.unlimited,
        exhaust_tone: f(lv("exhaust"), "tone"),
    }
}

pub struct Rating {
    pub power: f32,
    pub speed: f32,
    pub grip: f32,
    pub accel: f32,
    pub brake: f32,
    pub top: f32,
}

/// garaj çubukları için kaba puanlar (data.js ratingOf)
pub fn rating_of(s: &Spec) -> Rating {
    let pw = (s.hp * (1.0 + s.boost * 0.8)) / s.mass;
    let top = est_top_speed(s);
    Rating {
        power: (pw / 0.75).min(1.0),
        speed: ((top - 150.0) / 230.0).min(1.0),
        grip: ((s.mu - 0.85) / 0.6 + s.cl_a * 0.08).min(1.0),
        accel: (pw / 0.7 * if s.drive == Drive::Awd { 1.1 } else { 1.0 }).min(1.0),
        brake: (s.brake_torque / 4600.0).min(1.0),
        top,
    }
}

pub fn est_top_speed(s: &Spec) -> f32 {
    if s.unlimited {
        return 999.0;
    }
    let g = s.gears[s.gears.len() - 1] * s.final_drive;
    let v_gear = s.redline * 2.0 * std::f32::consts::PI / 60.0 / g * s.wheel_r;
    let p = s.hp * 745.7 * (1.0 + s.boost * 0.7) * 0.9;
    let v_drag = (p / (0.5 * 1.2 * (s.cd_a + s.cl_a * 0.05))).cbrt();
    v_gear.min(v_drag) * 3.6
}

/// Modelin gerçek ölçülerini araca uygula (data.js applyKitDims)
pub fn apply_kit_dims(car: &mut CarDef, kit: &apex_engine::assets::CarKit) -> f32 {
    let sc = car.wheelbase / kit.wheelbase;
    car.track = kit.track * sc;
    car.wheel_r = kit.wheel_r * sc;
    car.tire_w = kit.tire_w * sc;
    car.body = [kit.length * sc, kit.width * sc, kit.height * sc];
    sc
}

/// seviye (data.js levelOf)
pub fn level_of(xp: f64) -> (u32, f64, f64) {
    let (mut lvl, mut need, mut x) = (1u32, 1000.0f64, xp);
    while x >= need {
        x -= need;
        lvl += 1;
        need = (need * 1.25).round();
    }
    (lvl, x, need)
}

/// gizli kod özeti (data.js cyrb53) — kodun kendisi saklanmaz
fn cyrb53(st: &str, seed: u32) -> String {
    let mut h1: u32 = 0xdeadbeef ^ seed;
    let mut h2: u32 = 0x41c6ce57 ^ seed;
    for ch in st.encode_utf16() {
        let c = ch as u32;
        h1 = (h1 ^ c).wrapping_mul(2654435761);
        h2 = (h2 ^ c).wrapping_mul(1597334677);
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2246822507) ^ (h2 ^ (h2 >> 13)).wrapping_mul(3266489909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2246822507) ^ (h1 ^ (h1 >> 13)).wrapping_mul(3266489909);
    let v: u64 = 4294967296u64 * (2097151 & h2) as u64 + h1 as u64;
    // 36 tabanı
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut n = v;
    let mut out = Vec::new();
    if n == 0 {
        out.push(b'0');
    }
    while n > 0 {
        out.push(digits[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

pub fn redeem_code(code: &str) -> Option<&'static str> {
    let norm: String = code.replace('İ', "I").to_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let h = cyrb53(&format!("apex:{norm}"), 7);
    if h == "o1o9oistxb" {
        Some("phantom")
    } else {
        None
    }
}

/// "#rrggbb" → doğrusal RGB
pub fn hex_lin(h: &str) -> [f32; 3] {
    let h = h.trim_start_matches('#');
    let c = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("80"), 16).unwrap_or(128) as f32 / 255.0;
    let lin = |x: f32| if x <= 0.04045 { x / 12.92 } else { ((x + 0.055) / 1.055).powf(2.4) };
    [lin(c(0)), lin(c(2)), lin(c(4))]
}
/// "#rrggbb" → sRGB 0..1 (arayüz rengi)
pub fn hex_srgb(h: &str, a: f32) -> [f32; 4] {
    let h = h.trim_start_matches('#');
    let c = |i: usize| u8::from_str_radix(h.get(i..i + 2).unwrap_or("80"), 16).unwrap_or(128) as f32 / 255.0;
    [c(0), c(2), c(4), a]
}
