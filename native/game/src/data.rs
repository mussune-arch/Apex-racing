// ============================================================
//  Apex Racing — oyun verileri: arabalar, pistler, teknik özellik hesabı
//  (js/data.js'in birebir karşılığı; stok parça + varsayılan ayar)
// ============================================================
#![allow(dead_code)]

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Drive {
    Rwd,
    Fwd,
    Awd,
}

#[derive(Clone, Debug)]
pub struct CarDef {
    pub id: &'static str,
    pub name: &'static str,
    pub class: &'static str,
    pub model: &'static str,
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
    pub gears: &'static [f32],
    pub final_drive: f32,
    pub steer: f32,
    pub aero_base: f32,
    pub color: [u8; 3],
    pub body: [f32; 3], // L, W, H
    pub exclusive: bool,
    pub unlimited: bool,
}

macro_rules! car {
    ($id:expr, $name:expr, $cls:expr, $model:expr, $drive:expr, $mass:expr, $hp:expr, $peak:expr, $red:expr, $idle:expr, $cyl:expr,
     $wb:expr, $tr:expr, $wr:expr, $tw:expr, $fw:expr, $cg:expr, $gears:expr, $fin:expr, $steer:expr, $aero:expr, $col:expr, $body:expr, $ex:expr, $un:expr) => {
        CarDef {
            id: $id, name: $name, class: $cls, model: $model, drive: $drive, mass: $mass, hp: $hp, peak_rpm: $peak, redline: $red, idle: $idle, cyl: $cyl,
            wheelbase: $wb, track: $tr, wheel_r: $wr, tire_w: $tw, front_weight: $fw, cg_h: $cg, gears: $gears, final_drive: $fin, steer: $steer,
            aero_base: $aero, color: $col, body: $body, exclusive: $ex, unlimited: $un,
        }
    };
}

pub fn cars() -> Vec<CarDef> {
    use Drive::*;
    vec![
        car!("ctsv", "Cadillac CTS-V Race", "GT Sedan", "ctsv", Rwd, 1450., 500., 5400., 6800., 850., 8, 2.88, 1.62, 0.34, 0.28, 0.53, 0.46, &[2.97, 2.07, 1.43, 1.13, 0.92, 0.78], 3.7, 33., 0.5, [0xc8, 0x10, 0x2e], [4.9, 1.92, 1.40], false, false),
        car!("clk", "Mercedes-Benz CLK DTM", "DTM Turing", "clk", Rwd, 1080., 470., 7000., 8500., 1000., 8, 2.72, 1.60, 0.33, 0.28, 0.51, 0.40, &[3.2, 2.3, 1.75, 1.4, 1.15, 0.96], 3.9, 32., 0.5, [0xc0, 0xc6, 0xcc], [4.65, 1.94, 1.25], false, false),
        car!("m3gtr", "BMW M3 GTR", "GT2", "m3gtr", Rwd, 1120., 460., 7200., 8800., 1000., 8, 2.73, 1.62, 0.335, 0.29, 0.50, 0.42, &[3.1, 2.25, 1.72, 1.38, 1.15, 0.97], 3.8, 32., 0.5, [0xf5, 0xf5, 0xf5], [4.6, 1.96, 1.30], false, false),
        car!("corvette", "Chevrolet Corvette C6.R", "GT1", "corvette", Rwd, 1245., 590., 5800., 7200., 850., 8, 2.69, 1.64, 0.34, 0.31, 0.50, 0.40, &[2.9, 2.1, 1.6, 1.28, 1.05, 0.88], 3.6, 31., 0.5, [0xff, 0xc2, 0x0e], [4.6, 2.0, 1.22], false, false),
        car!("r8c", "Audi R8C", "Le Mans Prototip", "r8c", Rwd, 950., 610., 6500., 7800., 1100., 8, 2.73, 1.62, 0.33, 0.31, 0.42, 0.34, &[3.0, 2.2, 1.7, 1.38, 1.15, 0.98], 3.7, 30., 1.0, [0xd0, 0xd4, 0xda], [4.65, 1.98, 1.08], false, false),
        car!("eb110", "Bugatti EB110 LM", "GT1 Süper Araba", "eb110", Rwd, 1250., 650., 7600., 8750., 1000., 12, 2.55, 1.60, 0.33, 0.3, 0.42, 0.38, &[3.1, 2.25, 1.73, 1.39, 1.15, 0.98], 3.6, 31., 0.5, [0x1f, 0x4f, 0xbf], [4.45, 1.94, 1.12], false, false),
        car!("phantom", "APEX Phantom X", "Sana Özel · Sınırsız", "eb110", Awd, 1180., 1350., 7800., 9200., 1050., 12, 2.55, 1.60, 0.33, 0.32, 0.44, 0.34, &[2.9, 2.05, 1.58, 1.27, 1.04, 0.86], 3.4, 31., 1.1, [0x5a, 0x16, 0xd8], [4.45, 1.94, 1.12], true, true),
    ]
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

/// Stok parçalar + varsayılan ayarlarla özellik hesabı (data.js computeSpec)
pub fn compute_spec(car: &CarDef) -> Spec {
    let redline = car.redline;
    let hp = car.hp;
    let mut max_shape: f32 = 0.0;
    let mut r = car.idle;
    while r <= redline {
        max_shape = max_shape.max(torque_shape(r, car.peak_rpm, redline, false) * r);
        r += 50.0;
    }
    let peak_torque = hp * 745.7 / (max_shape * 2.0 * std::f32::consts::PI / 60.0);
    let wing = 0.5;
    let cl_a = car.aero_base + 0.0 * (0.6 + wing * 0.8);
    Spec {
        drive: car.drive,
        mass: car.mass,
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
        front_weight: car.front_weight,
        cg_h: car.cg_h,
        l: car.body[0],
        w: car.body[1],
        h: car.body[2],
        gears: car.gears.to_vec(),
        final_drive: car.final_drive,
        shift_time: 0.32,
        lock: 0.08,
        awd_rear: 0.62,
        spring_f: 46_000.0,
        spring_r: 43_000.0,
        damper_f: 3_600.0,
        damper_r: 3_400.0,
        arb_f: 11_000.0,
        arb_r: 8_000.0,
        ride_f: 0.0,
        ride_r: 0.0,
        camber_f: -0.8,
        camber_r: -0.5,
        toe_r: 0.1,
        press_f: 32.0,
        press_r: 32.0,
        mu: 1.0,
        tail: 0.78,
        drift_tire: false,
        brake_torque: 2600.0,
        brake_bias: 0.64,
        hb_torque: 3200.0,
        cl_a,
        aero_bal: 0.40,
        cd_a: 0.72,
        steer: car.steer,
        steer_speed: 1.0,
        boost: 0.0,
        turbo_lag: 0.0,
        nitro_cap: 0.0,
        nitro_pow: 0.0,
        launch_rpm: 3000.0,
        ev: false,
        unlimited: car.unlimited,
    }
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
