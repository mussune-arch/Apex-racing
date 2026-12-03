// ============================================================
//  APEX motoru — uygulama döngüsü (pencere, olaylar, kare zamanlaması)
// ============================================================
use crate::gfx::{Frame, Renderer};
use crate::input::Input;
use crate::ui::UiBatch;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use winit::application::ApplicationHandler;
use winit::event::{ElementState, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::PhysicalKey;
use winit::window::{Fullscreen, Window, WindowId};

/// Oyunun motora verdiği arayüz
pub trait Game: 'static {
    /// pencere ve çizim motoru hazır olunca bir kez
    fn init(&mut self, eng: &mut Engine);
    /// her kare: girdi oku, simülasyonu ilerlet, `eng.frame` ve `eng.ui`'yi doldur
    fn update(&mut self, eng: &mut Engine, dt: f32);
}

pub struct Engine {
    pub gfx: Renderer,
    pub input: Input,
    pub frame: Frame,
    pub ui: UiBatch,
    /// başlangıçtan beri geçen süre (s)
    pub time: f64,
    pub fps: f32,
    pub headless: bool,
    /// false: bu kareyi çizme (penceresiz hızlı simülasyon için)
    pub render: bool,
    quit: bool,
    shot: Option<PathBuf>,
    window: Option<Arc<Window>>,
    gilrs: Option<gilrs::Gilrs>,
}

impl Engine {
    fn new(gfx: Renderer, window: Option<Arc<Window>>) -> Self {
        let atlas = gfx.ui.atlas.clone();
        Self { gfx, input: Input::default(), frame: Frame::default(), ui: UiBatch::new(atlas), time: 0.0, fps: 60.0, headless: window.is_none(), render: true, quit: false, shot: None, gilrs: if window.is_some() { gilrs::Gilrs::new().ok() } else { None }, window }
    }
    pub fn size(&self) -> (u32, u32) {
        self.gfx.size()
    }
    pub fn quit(&mut self) {
        self.quit = true;
    }
    /// bu kare çizildikten sonra PNG kaydet (pencere dışı modda)
    pub fn screenshot(&mut self, path: impl Into<PathBuf>) {
        self.shot = Some(path.into());
    }
    /// kumanda olaylarını oku
    fn poll_pad(&mut self) {
        use gilrs::{Axis, Button, EventType};
        let Some(g) = self.gilrs.as_mut() else { return };
        let map = |b: Button| -> Option<usize> {
            Some(match b {
                Button::South => 0,
                Button::East => 1,
                Button::West => 2,
                Button::North => 3,
                Button::LeftTrigger => 4,
                Button::RightTrigger => 5,
                Button::Select => 6,
                Button::Start => 7,
                Button::DPadUp => 8,
                Button::DPadDown => 9,
                Button::DPadLeft => 10,
                Button::DPadRight => 11,
                _ => return None,
            })
        };
        while let Some(ev) = g.next_event() {
            let p = &mut self.input.pad;
            match ev.event {
                EventType::ButtonPressed(b, _) => {
                    if let Some(i) = map(b) {
                        if !p.down[i] {
                            p.hit[i] = true;
                        }
                        p.down[i] = true;
                    }
                }
                EventType::ButtonReleased(b, _) => {
                    if let Some(i) = map(b) {
                        p.down[i] = false;
                    }
                }
                EventType::ButtonChanged(Button::RightTrigger2, v, _) => p.rt = v,
                EventType::ButtonChanged(Button::LeftTrigger2, v, _) => p.lt = v,
                EventType::AxisChanged(Axis::LeftStickX, v, _) => p.lx = v,
                EventType::AxisChanged(Axis::LeftStickY, v, _) => p.ly = v,
                EventType::Disconnected => *p = Default::default(),
                _ => {}
            }
        }
        self.input.pad.connected = g.gamepads().any(|(_, gp)| gp.is_connected());
    }

    pub fn toggle_fullscreen(&self) {
        if let Some(w) = &self.window {
            w.set_fullscreen(if w.fullscreen().is_some() { None } else { Some(Fullscreen::Borderless(None)) });
        }
    }
    fn draw(&mut self) -> Result<(), String> {
        if !self.render && self.headless {
            self.frame.draws.clear();
            self.ui.clear();
            self.input.end_frame();
            self.render = true;
            return Ok(());
        }
        self.gfx.render(&self.frame, &self.ui)?;
        if let Some(p) = self.shot.take() {
            if self.headless {
                self.gfx.save_png(&p)?;
            }
        }
        self.frame.draws.clear();
        self.ui.clear();
        self.input.end_frame();
        Ok(())
    }
}

/// hata günlüğü: pencereli Windows uygulamasında konsol yok → exe'nin yanına yaz
pub fn log_error(msg: &str) {
    eprintln!("{msg}");
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let _ = std::fs::write(dir.join("apex_hata.txt"), msg);
        }
    }
}

struct App<G: Game> {
    title: String,
    game: G,
    eng: Option<Engine>,
    last: Instant,
    fps_acc: (f32, u32),
}

impl<G: Game> ApplicationHandler for App<G> {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.eng.is_some() {
            return;
        }
        let attrs = Window::default_attributes().with_title(&self.title).with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0)).with_min_inner_size(winit::dpi::LogicalSize::new(640.0, 360.0));
        let window = match el.create_window(attrs) {
            Ok(w) => Arc::new(w),
            Err(e) => {
                log_error(&format!("Pencere açılamadı: {e}"));
                el.exit();
                return;
            }
        };
        let gfx = match pollster::block_on(Renderer::new_windowed(window.clone())) {
            Ok(g) => g,
            Err(e) => {
                log_error(&format!("Grafik başlatılamadı: {e}"));
                el.exit();
                return;
            }
        };
        let mut eng = Engine::new(gfx, Some(window.clone()));
        self.game.init(&mut eng);
        self.eng = Some(eng);
        self.last = Instant::now();
        window.request_redraw();
    }

    fn window_event(&mut self, el: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        let Some(eng) = self.eng.as_mut() else { return };
        match event {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::Resized(s) => eng.gfx.resize(s.width, s.height),
            WindowEvent::Focused(false) => eng.input.release_all(),
            WindowEvent::CursorMoved { position, .. } => {
                // arayüz fiziksel piksel kullanır → fare de fiziksel pikselde
                eng.input.mouse_move(position.x as f32, position.y as f32);
            }
            WindowEvent::MouseInput { state, button, .. } => {
                let b = match button {
                    winit::event::MouseButton::Left => 0,
                    winit::event::MouseButton::Right => 1,
                    winit::event::MouseButton::Middle => 2,
                    _ => 9,
                };
                eng.input.mouse_button(b, state == ElementState::Pressed);
            }
            WindowEvent::MouseWheel { delta, .. } => {
                eng.input.wheel += match delta {
                    winit::event::MouseScrollDelta::LineDelta(_, y) => y,
                    winit::event::MouseScrollDelta::PixelDelta(p) => p.y as f32 / 40.0,
                };
            }
            WindowEvent::KeyboardInput { event, .. } => {
                if event.state == ElementState::Pressed {
                    if let Some(t) = &event.text {
                        for ch in t.chars() {
                            if !ch.is_control() {
                                eng.input.text.push(ch);
                            }
                        }
                    }
                }
                if let PhysicalKey::Code(k) = event.physical_key {
                    eng.input.key_event(k, event.state == ElementState::Pressed, event.repeat);
                    if k == winit::keyboard::KeyCode::F11 && event.state == ElementState::Pressed && !event.repeat {
                        eng.toggle_fullscreen();
                    }
                }
            }
            WindowEvent::RedrawRequested => {
                let now = Instant::now();
                let dt = (now - self.last).as_secs_f32().min(0.1);
                self.last = now;
                eng.time += dt as f64;
                self.fps_acc.0 += dt;
                self.fps_acc.1 += 1;
                if self.fps_acc.0 >= 0.5 {
                    eng.fps = self.fps_acc.1 as f32 / self.fps_acc.0;
                    self.fps_acc = (0.0, 0);
                }
                eng.frame.time = eng.time as f32;
                eng.poll_pad();
                self.game.update(eng, dt);
                if let Err(e) = eng.draw() {
                    log_error(&e);
                    el.exit();
                }
                if eng.quit {
                    el.exit();
                }
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, _el: &ActiveEventLoop) {
        if let Some(w) = self.eng.as_ref().and_then(|e| e.window.as_ref()) {
            w.request_redraw();
        }
    }
}

/// Oyunu pencerede çalıştır
pub fn run<G: Game>(title: &str, game: G) -> Result<(), String> {
    let el = EventLoop::new().map_err(|e| e.to_string())?;
    el.set_control_flow(ControlFlow::Poll);
    let mut app = App { title: title.to_string(), game, eng: None, last: Instant::now(), fps_acc: (0.0, 0) };
    el.run_app(&mut app).map_err(|e| e.to_string())
}

/// Penceresiz çalıştır: sabit adımlı kareler (otomatik test, ekran görüntüsü)
pub fn run_headless<G: Game>(mut game: G, width: u32, height: u32, max_frames: u32, dt: f32) -> Result<(), String> {
    let gfx = pollster::block_on(Renderer::new_headless(width, height))?;
    eprintln!("ekran kartı: {} ({:?})", gfx.adapter_info.name, gfx.adapter_info.backend);
    let mut eng = Engine::new(gfx, None);
    game.init(&mut eng);
    for _ in 0..max_frames {
        eng.time += dt as f64;
        eng.frame.time = eng.time as f32;
        game.update(&mut eng, dt);
        eng.draw()?;
        if eng.quit {
            break;
        }
    }
    Ok(())
}
