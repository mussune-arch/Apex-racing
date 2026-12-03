// APEX motoru — doku verisi: PNG çözme, mipmap üretimi, prosedürel dokular
pub struct TextureData {
    pub width: u32,
    pub height: u32,
    /// RGBA8
    pub pixels: Vec<u8>,
}

impl TextureData {
    pub fn new(width: u32, height: u32, pixels: Vec<u8>) -> Self {
        assert_eq!(pixels.len(), (width * height * 4) as usize);
        Self { width, height, pixels }
    }
    pub fn solid(c: [u8; 4]) -> Self {
        Self { width: 1, height: 1, pixels: c.to_vec() }
    }
    pub fn from_png(bytes: &[u8]) -> Result<Self, String> {
        let dec = png::Decoder::new(std::io::Cursor::new(bytes));
        let mut dec = dec;
        dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut rd = dec.read_info().map_err(|e| e.to_string())?;
        let mut buf = vec![0; rd.output_buffer_size()];
        let info = rd.next_frame(&mut buf).map_err(|e| e.to_string())?;
        let (w, h) = (info.width, info.height);
        let px = &buf[..info.buffer_size()];
        let pixels = match info.color_type {
            png::ColorType::Rgba => px.to_vec(),
            png::ColorType::Rgb => px.chunks(3).flat_map(|c| [c[0], c[1], c[2], 255]).collect(),
            png::ColorType::GrayscaleAlpha => px.chunks(2).flat_map(|c| [c[0], c[0], c[0], c[1]]).collect(),
            png::ColorType::Grayscale => px.iter().flat_map(|&c| [c, c, c, 255]).collect(),
            png::ColorType::Indexed => return Err("indeksli PNG desteklenmiyor".into()),
        };
        Ok(Self { width: w, height: h, pixels })
    }
    /// kutu filtreli mipmap zinciri (0. seviye dahil)
    pub fn mip_chain(&self) -> Vec<TextureData> {
        let mut out = vec![TextureData { width: self.width, height: self.height, pixels: self.pixels.clone() }];
        loop {
            let last = out.last().unwrap();
            if last.width == 1 && last.height == 1 {
                break;
            }
            let (w, h) = ((last.width / 2).max(1), (last.height / 2).max(1));
            let mut px = vec![0u8; (w * h * 4) as usize];
            for y in 0..h {
                for x in 0..w {
                    for c in 0..4 {
                        let mut s = 0u32;
                        for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                            let sx = (x * 2 + dx).min(last.width - 1);
                            let sy = (y * 2 + dy).min(last.height - 1);
                            s += last.pixels[((sy * last.width + sx) * 4 + c) as usize] as u32;
                        }
                        px[((y * w + x) * 4 + c) as usize] = ((s + 2) / 4) as u8;
                    }
                }
            }
            out.push(TextureData { width: w, height: h, pixels: px });
        }
        out
    }
    /// karo yapan değer gürültüsü (asfalt, çim vb. prosedürel doku temeli)
    pub fn noise(size: u32, seed: u32, f: impl Fn(f32, f32, f32) -> [u8; 4]) -> Self {
        let mut px = Vec::with_capacity((size * size * 4) as usize);
        for y in 0..size {
            for x in 0..size {
                let n = fbm(x as f32, y as f32, size, seed);
                px.extend_from_slice(&f(x as f32 / size as f32, y as f32 / size as f32, n));
            }
        }
        Self { width: size, height: size, pixels: px }
    }
}

pub fn hash2(x: i32, y: i32, seed: u32) -> f32 {
    let mut h = (x as u32).wrapping_mul(374761393) ^ (y as u32).wrapping_mul(668265263) ^ seed.wrapping_mul(2246822519);
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^= h >> 16;
    (h & 0xffffff) as f32 / 16777215.0
}

/// karo yapan (periyodik) değer gürültüsü
fn vnoise(x: f32, y: f32, period: i32, seed: u32) -> f32 {
    let (xi, yi) = (x.floor() as i32, y.floor() as i32);
    let (fx, fy) = (x - xi as f32, y - yi as f32);
    let u = fx * fx * (3.0 - 2.0 * fx);
    let v = fy * fy * (3.0 - 2.0 * fy);
    let w = |a: i32| a.rem_euclid(period);
    let a = hash2(w(xi), w(yi), seed);
    let b = hash2(w(xi + 1), w(yi), seed);
    let c = hash2(w(xi), w(yi + 1), seed);
    let d = hash2(w(xi + 1), w(yi + 1), seed);
    a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

pub fn fbm(x: f32, y: f32, size: u32, seed: u32) -> f32 {
    let mut s = 0.0;
    let mut amp = 0.5;
    let mut cells = 8;
    let mut tot = 0.0;
    for o in 0..5 {
        let k = cells as f32 / size as f32;
        s += vnoise(x * k, y * k, cells, seed + o) * amp;
        tot += amp;
        amp *= 0.5;
        cells *= 2;
    }
    s / tot
}
