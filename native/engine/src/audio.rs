// ============================================================
//  APEX motoru — ses çıkışı
//  Oyun, örnekleri kendisi üreten bir `AudioSource` verir (motor sentezi, efektler, müzik).
//  Motor bunu işletim sisteminin ses aygıtına bağlar (Windows: WASAPI, Linux: ALSA).
//  Penceresiz modda aygıt açılmaz; `render_offline` ile WAV'a yazılıp test edilebilir.
// ============================================================
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{Arc, Mutex};

/// Stereo örnek üreten kaynak. `out` sırasıyla [sol, sağ, sol, sağ, ...]
pub trait AudioSource: Send + 'static {
    fn render(&mut self, out: &mut [f32], rate: f32);
}

pub type SharedSource = Arc<Mutex<dyn AudioSource>>;

pub struct Audio {
    _stream: Option<cpal::Stream>,
    pub rate: f32,
    pub ok: bool,
    pub error: Option<String>,
}

impl Audio {
    /// Varsayılan çıkış aygıtını aç ve kaynağı bağla
    pub fn start(src: SharedSource) -> Self {
        match Self::open(src) {
            Ok((s, rate)) => Self { _stream: Some(s), rate, ok: true, error: None },
            Err(e) => Self { _stream: None, rate: 48000.0, ok: false, error: Some(e) },
        }
    }
    pub fn none() -> Self {
        Self { _stream: None, rate: 48000.0, ok: false, error: None }
    }

    fn open(src: SharedSource) -> Result<(cpal::Stream, f32), String> {
        let host = cpal::default_host();
        let dev = host.default_output_device().ok_or("ses aygıtı yok")?;
        let cfg = dev.default_output_config().map_err(|e| e.to_string())?;
        let rate = cfg.sample_rate().0 as f32;
        let ch = cfg.channels() as usize;
        let fmt = cfg.sample_format();
        let sc: cpal::StreamConfig = cfg.into();
        let err_fn = |e| eprintln!("ses hatası: {e}");
        let mut tmp: Vec<f32> = Vec::new();
        macro_rules! build {
            ($t:ty, $conv:expr) => {{
                let src = src.clone();
                dev.build_output_stream(
                    &sc,
                    move |data: &mut [$t], _| {
                        let frames = data.len() / ch;
                        tmp.resize(frames * 2, 0.0);
                        tmp.iter_mut().for_each(|x| *x = 0.0);
                        if let Ok(mut s) = src.lock() {
                            s.render(&mut tmp, rate);
                        }
                        for f in 0..frames {
                            let (l, r) = (tmp[f * 2].clamp(-1.0, 1.0), tmp[f * 2 + 1].clamp(-1.0, 1.0));
                            for c in 0..ch {
                                let v = if ch == 1 { (l + r) * 0.5 } else if c % 2 == 0 { l } else { r };
                                data[f * ch + c] = $conv(v);
                            }
                        }
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| e.to_string())?
            }};
        }
        let stream = match fmt {
            cpal::SampleFormat::F32 => build!(f32, |v: f32| v),
            cpal::SampleFormat::I16 => build!(i16, |v: f32| (v * 32767.0) as i16),
            cpal::SampleFormat::U16 => build!(u16, |v: f32| ((v * 0.5 + 0.5) * 65535.0) as u16),
            f => return Err(format!("desteklenmeyen ses biçimi {f:?}")),
        };
        stream.play().map_err(|e| e.to_string())?;
        Ok((stream, rate))
    }
}

/// Test için: kaynağı `secs` saniye çalıştırıp 16 bit stereo WAV olarak kaydet
pub fn render_offline(src: &mut dyn AudioSource, rate: u32, secs: f32, path: &std::path::Path) -> std::io::Result<()> {
    let frames = (rate as f32 * secs) as usize;
    let mut buf = vec![0.0f32; frames * 2];
    for chunk in buf.chunks_mut(1024) {
        src.render(chunk, rate as f32);
    }
    write_wav(&buf, rate, path)
}

pub fn write_wav(buf: &[f32], rate: u32, path: &std::path::Path) -> std::io::Result<()> {
    let mut out = Vec::with_capacity(44 + buf.len() * 2);
    let data_len = (buf.len() * 2) as u32;
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 4).to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for v in buf {
        out.extend_from_slice(&((v.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    std::fs::write(path, out)
}
