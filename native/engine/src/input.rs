// APEX motoru — girdi: klavye durumu (basılı / bu karede basıldı)
use std::collections::HashSet;
pub use winit::keyboard::KeyCode as Key;

#[derive(Default)]
pub struct Input {
    down: HashSet<Key>,
    pressed: HashSet<Key>,
    /// otomatik test / tekrar oynatma için dışarıdan basılı tutulan tuşlar
    forced: HashSet<Key>,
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
    }
    pub(crate) fn end_frame(&mut self) {
        self.pressed.clear();
    }
}
