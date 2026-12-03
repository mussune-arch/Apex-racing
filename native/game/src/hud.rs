// ============================================================
//  Apex Racing — yarış göstergesi: hız, vites, devir yayı, tur ve süre
// ============================================================
use crate::physics::Vehicle;
use apex_engine::ui::{Align, Font, UiBatch};

pub fn fmt_time(t: f32) -> String {
    if !t.is_finite() || t <= 0.0 {
        return "-:--.---".into();
    }
    let m = (t / 60.0).floor() as u32;
    let s = t - m as f32 * 60.0;
    format!("{m}:{s:06.3}")
}

const WHITE: [f32; 4] = [1.0, 1.0, 1.0, 1.0];
const DIM: [f32; 4] = [1.0, 1.0, 1.0, 0.55];
const ACCENT: [f32; 4] = [1.0, 0.24, 0.16, 1.0];

pub fn gauge(ui: &mut UiBatch, w: f32, h: f32, v: &Vehicle, mph: bool) {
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
    let kmh = (v.speed * if mph { 2.237 } else { 3.6 }).round() as i32;
    ui.text_shadow(&format!("{kmh}"), cx, cy - 52.0 * s, 64.0 * s, Font::Bold, Align::Center, WHITE);
    ui.text(if mph { "MPH" } else { "KM/H" }, cx, cy + 12.0 * s, 13.0 * s, Font::Medium, Align::Center, DIM);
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

}
