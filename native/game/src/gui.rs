// ============================================================
//  Apex Racing — anlık (immediate-mode) menü bileşenleri
//  düğme, anahtar, kaydırıcı, seçim şeridi, metin kutusu, kaydırmalı alan
//  Koordinatlar fiziksel piksel; `s` ölçek (720p = 1)
// ============================================================
use apex_engine::input::{Input, Key};
use apex_engine::ui::{Align, Font, UiBatch};
use std::collections::HashMap;

pub const BG: [f32; 4] = [0.035, 0.045, 0.08, 1.0];
pub const GLASS: [f32; 4] = [0.07, 0.085, 0.14, 0.82];
pub const GLASS2: [f32; 4] = [0.11, 0.13, 0.2, 0.9];
pub const PINK: [f32; 4] = [1.0, 0.18, 0.53, 1.0];
pub const CYAN: [f32; 4] = [0.0, 0.83, 1.0, 1.0];
pub const WHITE: [f32; 4] = [1.0, 1.0, 1.0, 1.0];
pub const MUTED: [f32; 4] = [0.6, 0.64, 0.73, 1.0];
pub const GOOD: [f32; 4] = [0.33, 0.9, 0.55, 1.0];
pub const BAD: [f32; 4] = [1.0, 0.35, 0.35, 1.0];
pub const GOLD: [f32; 4] = [1.0, 0.79, 0.29, 1.0];

pub fn with_a(c: [f32; 4], a: f32) -> [f32; 4] {
    [c[0], c[1], c[2], c[3] * a]
}

#[derive(Default)]
pub struct GuiState {
    /// sürüklenen kaydırıcı
    pub drag: Option<u64>,
    /// yazı yazılan kutu
    pub focus: Option<u64>,
    pub scroll: HashMap<u64, f32>,
    pub sfx: Vec<&'static str>,
    hover_prev: Option<u64>,
    hover_now: Option<u64>,
    pub caret_t: f32,
}

pub fn hid(s: &str) -> u64 {
    let mut h: u64 = 1469598103934665603;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    h
}

pub struct Gui<'a> {
    pub ui: &'a mut UiBatch,
    pub inp: &'a Input,
    pub st: &'a mut GuiState,
    pub s: f32,
    pub w: f32,
    pub h: f32,
    /// tıklama bu karede tüketildi mi
    used: bool,
    /// bir kaydırmalı alanın içindeyken görünür bölge
    clip: Option<[f32; 4]>,
    /// fare bir modal katmanın altında kalıyorsa false
    pub enabled: bool,
}

impl<'a> Gui<'a> {
    pub fn new(ui: &'a mut UiBatch, inp: &'a Input, st: &'a mut GuiState, w: f32, h: f32, dt: f32) -> Self {
        let s = (h / 720.0).min(w / 1280.0).clamp(0.55, 3.0);
        st.caret_t += dt;
        st.hover_prev = st.hover_now.take();
        if !inp.mouse_down[0] {
            st.drag = None;
        }
        Self { ui, inp, st, s, w, h, used: false, clip: None, enabled: true }
    }

    pub fn mouse(&self) -> (f32, f32) {
        self.inp.mouse
    }
    pub fn over(&self, x: f32, y: f32, w: f32, h: f32) -> bool {
        if !self.enabled {
            return false;
        }
        let (mx, my) = self.inp.mouse;
        if let Some([cx0, cy0, cx1, cy1]) = self.clip {
            if mx < cx0 || mx > cx1 || my < cy0 || my > cy1 {
                return false;
            }
        }
        mx >= x && mx <= x + w && my >= y && my <= y + h
    }
    pub fn clicked(&mut self, x: f32, y: f32, w: f32, h: f32) -> bool {
        if !self.used && self.inp.mouse_hit[0] && self.over(x, y, w, h) {
            self.used = true;
            return true;
        }
        false
    }
    fn hover_sound(&mut self, id: u64) {
        self.st.hover_now = Some(id);
        if self.st.hover_prev != Some(id) {
            self.st.sfx.push("hover");
        }
    }

    // ---------- çizim yardımcıları
    pub fn text(&mut self, t: &str, x: f32, y: f32, size: f32, bold: bool, align: Align, c: [f32; 4]) -> f32 {
        self.ui.text(t, x, y, size * self.s, if bold { Font::Bold } else { Font::Medium }, align, c)
    }
    pub fn measure(&self, t: &str, size: f32, bold: bool) -> f32 {
        self.ui.measure(t, size * self.s, if bold { Font::Bold } else { Font::Medium })
    }
    /// satır kaydırmalı metin; kullanılan yükseklik döner
    pub fn wrap(&mut self, t: &str, x: f32, y: f32, w: f32, size: f32, c: [f32; 4]) -> f32 {
        let lh = size * self.s * 1.35;
        let mut line = String::new();
        let mut yy = y;
        for word in t.split(' ') {
            let cand = if line.is_empty() { word.to_string() } else { format!("{line} {word}") };
            if self.measure(&cand, size, false) > w && !line.is_empty() {
                self.text(&line, x, yy, size, false, Align::Left, c);
                yy += lh;
                line = word.to_string();
            } else {
                line = cand;
            }
        }
        if !line.is_empty() {
            self.text(&line, x, yy, size, false, Align::Left, c);
            yy += lh;
        }
        yy - y
    }
    pub fn panel(&mut self, x: f32, y: f32, w: f32, h: f32) {
        self.ui.rect(x, y, w, h, GLASS);
        self.ui.rect(x, y, w, 1.0, [1.0, 1.0, 1.0, 0.08]);
    }
    pub fn header(&mut self, t: &str, x: f32, y: f32) {
        let s = self.s;
        self.ui.rect(x, y + 4.0 * s, 4.0 * s, 16.0 * s, PINK);
        self.text(t, x + 12.0 * s, y + 2.0 * s, 15.0, true, Align::Left, WHITE);
    }
    pub fn bar(&mut self, x: f32, y: f32, w: f32, h: f32, v: f32, c: [f32; 4]) {
        self.ui.rect(x, y, w, h, [1.0, 1.0, 1.0, 0.1]);
        self.ui.rect_grad(x, y, w * v.clamp(0.0, 1.0), h, with_a(c, 0.7), c);
    }

    // ---------- düğmeler
    /// kind: 0 normal, 1 ana (pembe), 2 seçili, 3 sessiz/kapalı
    pub fn button(&mut self, id: &str, x: f32, y: f32, w: f32, h: f32, label: &str, kind: u8) -> bool {
        let hid = hid(id);
        let disabled = kind == 3;
        let hov = !disabled && self.over(x, y, w, h);
        if hov {
            self.hover_sound(hid);
        }
        let s = self.s;
        let (bg, fg) = match kind {
            1 => (if hov { [1.0, 0.3, 0.62, 1.0] } else { PINK }, WHITE),
            2 => ([0.0, 0.55, 0.7, 0.9], WHITE),
            3 => ([0.1, 0.11, 0.16, 0.6], [1.0, 1.0, 1.0, 0.3]),
            _ => (if hov { [0.18, 0.21, 0.32, 0.95] } else { GLASS2 }, WHITE),
        };
        self.ui.rect(x, y, w, h, bg);
        if hov && kind != 1 {
            self.ui.rect(x, y + h - 2.0 * s, w, 2.0 * s, CYAN);
        }
        let size = (h / s * 0.36).clamp(11.0, 22.0);
        self.text(label, x + w / 2.0, y + h / 2.0 - size * s * 0.62, size, true, Align::Center, fg);
        if !disabled && self.clicked(x, y, w, h) {
            self.st.sfx.push("click");
            return true;
        }
        false
    }

    /// büyük menü düğmesi (eğik şerit + alt yazı)
    pub fn big_button(&mut self, id: &str, x: f32, y: f32, w: f32, h: f32, label: &str, sub: &str, primary: bool) -> bool {
        let hid = hid(id);
        let hov = self.over(x, y, w, h);
        if hov {
            self.hover_sound(hid);
        }
        let s = self.s;
        let off = if hov { 8.0 * s } else { 0.0 };
        let bg = if primary { if hov { [1.0, 0.3, 0.62, 1.0] } else { PINK } } else if hov { [0.17, 0.2, 0.31, 0.95] } else { GLASS };
        self.ui.slant(x + off, y, w, h, 10.0 * s, bg);
        if !primary {
            self.ui.rect(x + off, y, 3.0 * s, h, if hov { CYAN } else { with_a(CYAN, 0.4) });
        }
        self.text(label, x + off + 22.0 * s, y + h * 0.18, 21.0, true, Align::Left, WHITE);
        if !sub.is_empty() {
            self.text(sub, x + off + 22.0 * s, y + h * 0.56, 12.5, false, Align::Left, if primary { [1.0, 1.0, 1.0, 0.85] } else { MUTED });
        }
        if self.clicked(x, y, w, h) {
            self.st.sfx.push("click");
            return true;
        }
        false
    }

    /// açık/kapalı anahtarı
    pub fn toggle(&mut self, id: &str, x: f32, y: f32, on: bool) -> bool {
        let s = self.s;
        let (w, h) = (46.0 * s, 24.0 * s);
        let hov = self.over(x, y, w, h);
        if hov {
            self.hover_sound(hid(id));
        }
        self.ui.rect(x, y, w, h, if on { PINK } else { [0.22, 0.24, 0.32, 1.0] });
        let kx = if on { x + w - h + 3.0 * s } else { x + 3.0 * s };
        self.ui.rect(kx, y + 3.0 * s, h - 6.0 * s, h - 6.0 * s, WHITE);
        if self.clicked(x, y, w, h) {
            self.st.sfx.push("toggle");
            return true;
        }
        false
    }

    /// kaydırıcı: değişirse yeni değer
    pub fn slider(&mut self, id: &str, x: f32, y: f32, w: f32, val: f32, min: f32, max: f32, step: f32) -> Option<f32> {
        let s = self.s;
        let h = 22.0 * s;
        let hid = hid(id);
        let k = ((val - min) / (max - min)).clamp(0.0, 1.0);
        let ty = y + h / 2.0 - 2.0 * s;
        self.ui.rect(x, ty, w, 4.0 * s, [1.0, 1.0, 1.0, 0.15]);
        self.ui.rect(x, ty, w * k, 4.0 * s, PINK);
        let hov = self.over(x - 6.0 * s, y, w + 12.0 * s, h);
        let kx = x + w * k;
        let ks = if hov || self.st.drag == Some(hid) { 16.0 } else { 13.0 } * s;
        self.ui.rect(kx - ks / 2.0, y + h / 2.0 - ks / 2.0, ks, ks, WHITE);
        if hov && self.inp.mouse_hit[0] && !self.used {
            self.used = true;
            self.st.drag = Some(hid);
        }
        if self.st.drag == Some(hid) {
            let f = ((self.inp.mouse.0 - x) / w).clamp(0.0, 1.0);
            let mut v = min + f * (max - min);
            if step > 0.0 {
                v = (v / step).round() * step;
            }
            v = v.clamp(min, max);
            if (v - val).abs() > 1e-6 {
                return Some(v);
            }
        }
        // tekerlek ile ince ayar
        if hov && self.inp.wheel != 0.0 && step > 0.0 {
            let v = (val + self.inp.wheel.signum() * step).clamp(min, max);
            if (v - val).abs() > 1e-6 {
                return Some(v);
            }
        }
        None
    }
    pub fn slider_released(&self) -> bool {
        self.inp.mouse_up[0]
    }

    /// seçim şeridi: tıklanan seçenek
    pub fn seg(&mut self, id: &str, x: f32, y: f32, w: f32, h: f32, opts: &[&str], sel: Option<usize>) -> Option<usize> {
        let n = opts.len().max(1);
        let bw = w / n as f32;
        let mut out = None;
        self.ui.rect(x, y, w, h, [0.05, 0.06, 0.1, 0.9]);
        for (i, o) in opts.iter().enumerate() {
            let bx = x + bw * i as f32;
            let on = sel == Some(i);
            let hov = self.over(bx, y, bw, h);
            if hov {
                self.hover_sound(hid(id) ^ i as u64);
            }
            if on {
                self.ui.rect(bx + 2.0, y + 2.0, bw - 4.0, h - 4.0, PINK);
            } else if hov {
                self.ui.rect(bx + 2.0, y + 2.0, bw - 4.0, h - 4.0, [1.0, 1.0, 1.0, 0.08]);
            }
            let size = (h / self.s * 0.38).clamp(10.0, 16.0);
            let mut size2 = size;
            while self.measure(o, size2, true) > bw - 6.0 && size2 > 8.0 {
                size2 -= 0.5;
            }
            self.text(o, bx + bw / 2.0, y + h / 2.0 - size2 * self.s * 0.62, size2, true, Align::Center, if on { WHITE } else { MUTED });
            if self.clicked(bx, y, bw, h) {
                self.st.sfx.push("click");
                out = Some(i);
            }
        }
        out
    }

    /// metin kutusu: Enter'a basılırsa true
    pub fn text_input(&mut self, id: &str, x: f32, y: f32, w: f32, h: f32, val: &mut String, max: usize, placeholder: &str) -> bool {
        let s = self.s;
        let hid = hid(id);
        let focused = self.st.focus == Some(hid);
        let hov = self.over(x, y, w, h);
        if self.inp.mouse_hit[0] && !self.used {
            if hov {
                self.st.focus = Some(hid);
                self.st.caret_t = 0.0;
                self.used = true;
            } else if focused {
                self.st.focus = None;
            }
        }
        self.ui.rect(x, y, w, h, [0.03, 0.035, 0.06, 1.0]);
        self.ui.rect(x, y + h - 2.0 * s, w, 2.0 * s, if focused { CYAN } else { [1.0, 1.0, 1.0, 0.15] });
        let mut enter = false;
        if focused {
            for ch in self.inp.text.chars() {
                if !ch.is_control() && val.chars().count() < max {
                    val.push(ch);
                }
            }
            if self.inp.hit(Key::Backspace) {
                val.pop();
            }
            if self.inp.hit(Key::Enter) || self.inp.hit(Key::NumpadEnter) {
                enter = true;
            }
        }
        let size = (h / s * 0.42).clamp(11.0, 18.0);
        let ty = y + h / 2.0 - size * s * 0.62;
        if val.is_empty() && !focused {
            self.text(placeholder, x + 10.0 * s, ty, size, false, Align::Left, [1.0, 1.0, 1.0, 0.3]);
        } else {
            let tw = self.text(val, x + 10.0 * s, ty, size, false, Align::Left, WHITE);
            if focused && (self.st.caret_t * 2.0) as i32 % 2 == 0 {
                self.ui.rect(x + 11.0 * s + tw, y + h * 0.22, 2.0 * s, h * 0.56, CYAN);
            }
        }
        enter
    }

    // ---------- kaydırmalı alan
    /// içerik y başlangıcını döner; sonra çizimler `end_scroll` çağrılana kadar kırpılır
    pub fn begin_scroll(&mut self, id: &str, x: f32, y: f32, w: f32, h: f32, content_h: f32) -> f32 {
        let hid = hid(id);
        let max = (content_h - h).max(0.0);
        let mut off = *self.st.scroll.get(&hid).unwrap_or(&0.0);
        if self.over(x, y, w, h) && self.inp.wheel != 0.0 {
            off -= self.inp.wheel * 60.0 * self.s;
        }
        off = off.clamp(0.0, max);
        self.st.scroll.insert(hid, off);
        // kaydırma çubuğu
        if max > 0.0 {
            let s = self.s;
            let th = h * h / content_h;
            let ty = y + (h - th) * off / max;
            self.ui.rect(x + w - 4.0 * s, y, 3.0 * s, h, [1.0, 1.0, 1.0, 0.06]);
            self.ui.rect(x + w - 4.0 * s, ty, 3.0 * s, th, [1.0, 1.0, 1.0, 0.35]);
        }
        let c = [x, y, x + w, y + h];
        self.clip = Some(c);
        self.ui.clip = Some(c);
        y - off
    }
    pub fn end_scroll(&mut self) {
        self.clip = None;
        self.ui.clip = None;
    }
    /// kaydırılmış bir satır görünür mü (çizimi atlamak için)
    pub fn visible(&self, y: f32, h: f32) -> bool {
        match self.clip {
            Some([_, y0, _, y1]) => y + h >= y0 && y <= y1,
            None => true,
        }
    }

    /// tam ekran karartma (modal); altında kalan bileşenler tıklanmasın
    pub fn dim(&mut self, a: f32) {
        self.ui.rect(0.0, 0.0, self.w, self.h, [0.0, 0.0, 0.0, a]);
    }
    pub fn consume(&mut self) {
        self.used = true;
    }
    pub fn esc(&self) -> bool {
        self.inp.hit(Key::Escape) && self.st.focus.is_none()
    }
}
