// APEX motoru — girdi: klavye durumu (basılı / bu karede basıldı)
use std::collections::HashSet;
pub use winit::keyboard::KeyCode as Key;

/// oyun kumandası (ilk bağlı kumanda)
#[derive(Default, Clone, Copy, Debug)]
pub struct PadState {
    pub connected: bool,
    pub lx: f32,
    pub ly: f32,
    pub rt: f32,
    pub lt: f32,
    pub down: [bool; 16],
    pub hit: [bool; 16],
}

/// kumanda tuşları (PadState.down / hit indisleri)
pub mod pad {
    pub const A: usize = 0;
    pub const B: usize = 1;
    pub const X: usize = 2;
    pub const Y: usize = 3;
    pub const LB: usize = 4;
    pub const RB: usize = 5;
    pub const BACK: usize = 6;
    pub const START: usize = 7;
    pub const UP: usize = 8;
    pub const DOWN: usize = 9;
    pub const LEFT: usize = 10;
    pub const RIGHT: usize = 11;
}

#[derive(Default)]
pub struct Input {
    pub pad: PadState,
    down: HashSet<Key>,
    pressed: HashSet<Key>,
    /// otomatik test / tekrar oynatma için dışarıdan basılı tutulan tuşlar
    forced: HashSet<Key>,
    /// fare konumu (fiziksel piksel = arayüz koordinatı, sol üst 0,0)
    pub mouse: (f32, f32),
    /// fare tuşları: 0 sol, 1 sağ, 2 orta
    pub mouse_down: [bool; 3],
    pub mouse_hit: [bool; 3],
    pub mouse_up: [bool; 3],
    /// bu karedeki tekerlek hareketi (yukarı = pozitif, satır)
    pub wheel: f32,
    /// bu karede yazılan karakterler (metin kutuları için)
    pub text: String,
    /// fare bu kare hareket etti mi
    pub mouse_moved: bool,
}

impl Input {
    pub fn down(&self, k: Key) -> bool {
        self.down.contains(&k) || self.forced.contains(&k)
    }
    pub fn any_down(&self, keys: &[Key]) -> bool {
        keys.iter().any(|&k| self.down(k))
    }
    /// bu karede yeni basıldı mı
    pub fn hit(&self, k: Key) -> bool {
        self.pressed.contains(&k)
    }
    pub fn any_hit(&self, keys: &[Key]) -> bool {
        keys.iter().any(|&k| self.hit(k))
    }
    pub fn key_event(&mut self, k: Key, pressed: bool, repeat: bool) {
        if pressed {
            if !repeat && self.down.insert(k) {
                self.pressed.insert(k);
            }
        } else {
            self.down.remove(&k);
        }
    }
    /// betik (test) girdisi: tuşu basılı tut / bırak
    pub fn force(&mut self, k: Key, on: bool) {
        if on {
            if self.forced.insert(k) {
                self.pressed.insert(k);
            }
        } else {
            self.forced.remove(&k);
        }
    }
    pub fn clear_forced(&mut self) {
        self.forced.clear();
    }
    pub fn release_all(&mut self) {
        self.down.clear();
        self.mouse_down = [false; 3];
    }
    pub fn mouse_button(&mut self, b: usize, pressed: bool) {
        if b > 2 {
            return;
        }
        if pressed && !self.mouse_down[b] {
            self.mouse_hit[b] = true;
        }
        if !pressed && self.mouse_down[b] {
            self.mouse_up[b] = true;
        }
        self.mouse_down[b] = pressed;
    }
    pub fn mouse_move(&mut self, x: f32, y: f32) {
        self.mouse = (x, y);
        self.mouse_moved = true;
    }
    /// fare tıklaması bu karede bir arayüz öğesi tarafından kullanıldı
    pub fn consume_click(&mut self) {
        self.mouse_hit = [false; 3];
    }
    pub(crate) fn end_frame(&mut self) {
        self.pressed.clear();
        self.mouse_hit = [false; 3];
        self.mouse_up = [false; 3];
        self.wheel = 0.0;
        self.text.clear();
        self.mouse_moved = false;
        self.pad.hit = [false; 16];
    }
}
