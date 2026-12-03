// ============================================================
//  APEX motoru
//  Apex Racing için yazılmış oyun motoru. Katmanlar:
//   app    — pencere, olay döngüsü, kare zamanlaması, penceresiz test modu
//   gfx    — wgpu üstünde PBR çizim: gölge, gökyüzü, sis, MSAA, parlama, ton eşleme
//   ui     — anlık 2B arayüz (dikdörtgen, yay, metin; Inter yazı tipi)
//   input  — klavye durumu
//   assets — pişirilmiş araç modelleri (.apxcar)
// ============================================================
pub mod app;
pub mod assets;
pub mod audio;
pub mod gfx;
pub mod input;
pub mod ui;

pub use app::{log_error, run, run_headless, Engine, Game};
pub use glam;
pub use input::Key;
