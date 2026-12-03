// ============================================================
//  Apex Racing — yarış göstergesi: hız, vites, devir yayı, tur ve süre
// ============================================================
use crate::physics::Vehicle;
use apex_engine::ui::{Align, Font, UiBatch};

pub struct HudInfo<'a> {
    pub lap: u32,
    pub laps: u32,
    pub lap_time: f32,
    pub best: Option<f32>,
    pub last: Option<f32>,
    pub track_name: &'a str,
    pub car_name: &'a str,
    pub fps: f32,
    pub cam_name: &'a str,
    pub msg: Option<(&'a str, f32)>,
}

pub fn fmt_time(t: f32) -> String {
    let m = (t / 60.0).floor() as u32;
    let s = t - m as f32 * 60.0;
    format!("{m}:{s:06.3}")
}

const WHITE: [f32; 4] = [1.0, 1.0, 1.0, 1.0];
const DIM: [f32; 4] = [1.0, 1.0, 1.0, 0.55];
const PANEL: [f32; 4] = [0.03, 0.04, 0.07, 0.62];
const ACCENT: [f32; 4] = [1.0, 0.24, 0.16, 1.0];

pub fn draw(ui: &mut UiBatch, w: f32, h: f32, v: &Vehicle, info: &HudInfo) {
    let s = (h / 720.0).clamp(0.6, 2.5);

    // ---- sağ alt: devir yayı + hız + vites
    let r = 112.0 * s;
    let cx = w - r - 36.0 * s;
    let cy = h - r - 30.0 * s;
    let a0 = std::f32::consts::PI * 0.75;
    let span = std::f32::consts::PI * 1.5;
    ui.arc(cx, cy, r * 0.0, r + 6.0 * s, 0.0, std::f32::consts::TAU, [0.02, 0.03, 0.06, 0.55]);
    ui.arc(cx, cy, r - 14.0 * s, r - 4.0 * s, a0, a0 + span, [1.0, 1.0, 1.0, 0.12]);
    let red = v.spec.redline.max(1000.0);
    let frac = (v.rpm / red).clamp(0.0, 1.0);
    let rcol = if frac > 0.92 { ACCENT } else if frac > 0.8 { [1.0, 0.72, 0.18, 1.0] } else { [0.35, 0.85, 1.0, 1.0] };
    ui.arc(cx, cy, r - 14.0 * s, r - 4.0 * s, a0, a0 + span * frac, rcol);
    // kırmızı bölge işareti
    let rz = 0.9;
    ui.arc(cx, cy, r - 2.0 * s, r + 1.0 * s, a0 + span * rz, a0 + span, [1.0, 0.2, 0.15, 0.85]);
    // bin devir çentikleri
    let kmax = (red / 1000.0).ceil() as i32;
    for k in 0..=kmax {
        let f = (k as f32 * 1000.0 / red).min(1.0);
        let a = a0 + span * f;
        ui.arc(cx, cy, r - 20.0 * s, r - 15.0 * s, a - 0.012, a + 0.012, DIM);
    }
    let kmh = (v.speed * 3.6).round() as i32;
    ui.text_shadow(&format!("{kmh}"), cx, cy - 52.0 * s, 64.0 * s, Font::Bold, Align::Center, WHITE);
    ui.text(&"KM/H".to_string(), cx, cy + 12.0 * s, 13.0 * s, Font::Medium, Align::Center, DIM);
    let gear = match v.gear {
        g if g < 0 => "R".to_string(),
        0 => "N".to_string(),
        g => g.to_string(),
    };
    let gcol = if v.rev_limiter { ACCENT } else { WHITE };
    ui.text_shadow(&gear, cx, cy + 36.0 * s, 40.0 * s, Font::Bold, Align::Center, gcol);

    // nitro çubuğu
    if v.spec.nitro_cap > 0.0 {
        let bw = 150.0 * s;
        let bx = cx - bw / 2.0;
        let by = cy + r + 8.0 * s;
        ui.rect(bx, by, bw, 6.0 * s, [1.0, 1.0, 1.0, 0.15]);
        ui.rect(bx, by, bw * (v.nitro / v.spec.nitro_cap).clamp(0.0, 1.0), 6.0 * s, [0.3, 0.7, 1.0, 1.0]);
    }

    // ---- sol üst: tur + süre
    let px = 28.0 * s;
    let py = 26.0 * s;
    ui.slant(px, py, 270.0 * s, 112.0 * s, 10.0 * s, PANEL);
    ui.rect(px, py, 4.0 * s, 112.0 * s, ACCENT);
    ui.text(&"TUR".to_string(), px + 20.0 * s, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, DIM);
    ui.text(&format!("{}/{}", info.lap.min(info.laps), info.laps), px + 20.0 * s, py + 30.0 * s, 36.0 * s, Font::Bold, Align::Left, WHITE);
    ui.text(&"SÜRE".to_string(), px + 120.0 * s, py + 12.0 * s, 13.0 * s, Font::Medium, Align::Left, DIM);
    ui.text(&fmt_time(info.lap_time), px + 120.0 * s, py + 34.0 * s, 28.0 * s, Font::Bold, Align::Left, WHITE);
    let best = info.best.map(fmt_time).unwrap_or_else(|| "-:--.---".into());
    ui.text(&format!("EN İYİ  {best}"), px + 20.0 * s, py + 80.0 * s, 14.0 * s, Font::Medium, Align::Left, DIM);

    // ---- üst orta: pist / araba
    ui.text_shadow(&format!("{}  ·  {}", info.track_name, info.car_name), w / 2.0, 22.0 * s, 17.0 * s, Font::Medium, Align::Center, [1.0, 1.0, 1.0, 0.8]);

    // ---- sağ üst: fps
    ui.text(&format!("{:.0} FPS · {}", info.fps, info.cam_name), w - 20.0 * s, 18.0 * s, 13.0 * s, Font::Medium, Align::Right, DIM);

    // ---- sol alt: tuşlar
    ui.text(
        &"W/S gaz-fren · A/D direksiyon · Boşluk el freni · Shift nitro · C kamera · R sıfırla · F11 tam ekran · Esc çıkış".to_string(),
        20.0 * s,
        h - 26.0 * s,
        12.0 * s,
        Font::Medium,
        Align::Left,
        [1.0, 1.0, 1.0, 0.42],
    );

    // ---- orta mesaj (tur zamanı vb.)
    if let Some((m, t)) = info.msg {
        let a = (t.min(1.0)).clamp(0.0, 1.0);
        let mw = ui.measure(m, 30.0 * s, Font::Bold) + 60.0 * s;
        ui.slant(w / 2.0 - mw / 2.0, h * 0.22, mw, 56.0 * s, 12.0 * s, [0.03, 0.04, 0.07, 0.7 * a]);
        ui.text_shadow(m, w / 2.0, h * 0.22 + 11.0 * s, 30.0 * s, Font::Bold, Align::Center, [1.0, 1.0, 1.0, a]);
    }
}
