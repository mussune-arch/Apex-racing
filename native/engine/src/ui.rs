// ============================================================
//  APEX motoru — anlık (immediate) 2B arayüz: dikdörtgenler + metin
//  Yazı tipi atlası açılışta fontdue ile bir kez rasterleştirilir.
// ============================================================
use std::collections::HashMap;
use std::num::NonZeroU64;
use wgpu::util::DeviceExt;

const FONT_BOLD: &[u8] = include_bytes!("../assets/fonts/Inter-Bold.otf");
const FONT_MED: &[u8] = include_bytes!("../assets/fonts/Inter-Medium.otf");
const ATLAS: u32 = 2048;
const BASE_PX: f32 = 64.0;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct UiVertex {
    pos: [f32; 2],
    uv: [f32; 2],
    col: [f32; 4],
}

#[derive(Clone, Copy)]
struct Glyph {
    uv: [f32; 4],
    w: f32,
    h: f32,
    xoff: f32,
    yoff: f32,
    adv: f32,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Font {
    Bold,
    Medium,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Align {
    Left,
    Center,
    Right,
}

pub struct FontAtlas {
    glyphs: HashMap<(Font, char), Glyph>,
    ascent: HashMap<Font, f32>,
    white_uv: [f32; 2],
}

/// Bir karenin arayüz çizim listesi (oyun doldurur, motor çizer)
pub struct UiBatch {
    verts: Vec<UiVertex>,
    idx: Vec<u32>,
    pub(crate) atlas: std::sync::Arc<FontAtlas>,
    /// kırpma dikdörtgeni (x0, y0, x1, y1): kaydırılan listeler için. Yalnızca dik dörtgen çizimleri kırpılır.
    pub clip: Option<[f32; 4]>,
}

impl UiBatch {
    pub(crate) fn new(atlas: std::sync::Arc<FontAtlas>) -> Self {
        Self { verts: Vec::new(), idx: Vec::new(), atlas, clip: None }
    }
    pub fn clear(&mut self) {
        self.verts.clear();
        self.idx.clear();
    }
    fn quad(&mut self, mut x0: f32, mut y0: f32, mut x1: f32, mut y1: f32, mut uv: [f32; 4], c: [f32; 4]) {
        if let Some([cx0, cy0, cx1, cy1]) = self.clip {
            if x1 <= cx0 || x0 >= cx1 || y1 <= cy0 || y0 >= cy1 || x1 <= x0 || y1 <= y0 {
                return;
            }
            let (w, h) = (x1 - x0, y1 - y0);
            let (du, dv) = (uv[2] - uv[0], uv[3] - uv[1]);
            if x0 < cx0 {
                uv[0] += du * (cx0 - x0) / w;
                x0 = cx0;
            }
            if x1 > cx1 {
                uv[2] -= du * (x1 - cx1) / w;
                x1 = cx1;
            }
            if y0 < cy0 {
                uv[1] += dv * (cy0 - y0) / h;
                y0 = cy0;
            }
            if y1 > cy1 {
                uv[3] -= dv * (y1 - cy1) / h;
                y1 = cy1;
            }
        }
        let i = self.verts.len() as u32;
        self.verts.push(UiVertex { pos: [x0, y0], uv: [uv[0], uv[1]], col: c });
        self.verts.push(UiVertex { pos: [x1, y0], uv: [uv[2], uv[1]], col: c });
        self.verts.push(UiVertex { pos: [x1, y1], uv: [uv[2], uv[3]], col: c });
        self.verts.push(UiVertex { pos: [x0, y1], uv: [uv[0], uv[3]], col: c });
        self.idx.extend_from_slice(&[i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    /// düz renkli dikdörtgen (renk: sRGB 0..1, alfa)
    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, c: [f32; 4]) {
        let u = self.atlas.white_uv;
        self.quad(x, y, x + w, y + h, [u[0], u[1], u[0], u[1]], c);
    }
    /// kalınlıklı çizgi parçası
    pub fn line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, w: f32, c: [f32; 4]) {
        let (dx, dy) = (x1 - x0, y1 - y0);
        let l = (dx * dx + dy * dy).sqrt().max(1e-4);
        let (nx, ny) = (-dy / l * w * 0.5, dx / l * w * 0.5);
        let u = self.atlas.white_uv;
        let i = self.verts.len() as u32;
        for p in [[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]] {
            self.verts.push(UiVertex { pos: p, uv: u, col: c });
        }
        self.idx.extend_from_slice(&[i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    /// yatay renk geçişli dikdörtgen
    pub fn rect_grad(&mut self, x: f32, y: f32, w: f32, h: f32, left: [f32; 4], right: [f32; 4]) {
        if self.clip.is_some() {
            let m = [(left[0] + right[0]) * 0.5, (left[1] + right[1]) * 0.5, (left[2] + right[2]) * 0.5, (left[3] + right[3]) * 0.5];
            self.rect(x, y, w, h, m);
            return;
        }
        let u = self.atlas.white_uv;
        let i = self.verts.len() as u32;
        self.verts.push(UiVertex { pos: [x, y], uv: u, col: left });
        self.verts.push(UiVertex { pos: [x + w, y], uv: u, col: right });
        self.verts.push(UiVertex { pos: [x + w, y + h], uv: u, col: right });
        self.verts.push(UiVertex { pos: [x, y + h], uv: u, col: left });
        self.idx.extend_from_slice(&[i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    /// eğik (paralelkenar) şerit — yarış arayüzü görünümü
    pub fn slant(&mut self, x: f32, y: f32, w: f32, h: f32, skew: f32, c: [f32; 4]) {
        let u = self.atlas.white_uv;
        let i = self.verts.len() as u32;
        self.verts.push(UiVertex { pos: [x + skew, y], uv: u, col: c });
        self.verts.push(UiVertex { pos: [x + w + skew, y], uv: u, col: c });
        self.verts.push(UiVertex { pos: [x + w, y + h], uv: u, col: c });
        self.verts.push(UiVertex { pos: [x, y + h], uv: u, col: c });
        self.idx.extend_from_slice(&[i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    /// halka dilimi (hız göstergesi yayı): açılar radyan, saat yönünde
    pub fn arc(&mut self, cx: f32, cy: f32, r0: f32, r1: f32, a0: f32, a1: f32, c: [f32; 4]) {
        let u = self.atlas.white_uv;
        let seg = (((a1 - a0).abs() * r1 / 6.0).ceil() as u32).clamp(2, 128);
        let i0 = self.verts.len() as u32;
        for s in 0..=seg {
            let a = a0 + (a1 - a0) * s as f32 / seg as f32;
            let (sn, cs) = a.sin_cos();
            self.verts.push(UiVertex { pos: [cx + cs * r0, cy + sn * r0], uv: u, col: c });
            self.verts.push(UiVertex { pos: [cx + cs * r1, cy + sn * r1], uv: u, col: c });
        }
        for s in 0..seg {
            let a = i0 + s * 2;
            self.idx.extend_from_slice(&[a, a + 1, a + 3, a, a + 3, a + 2]);
        }
    }
    pub fn measure(&self, text: &str, size: f32, font: Font) -> f32 {
        let k = size / BASE_PX;
        text.chars().map(|ch| self.atlas.glyphs.get(&(font, ch)).or_else(|| self.atlas.glyphs.get(&(font, '?'))).map(|g| g.adv * k).unwrap_or(0.0)).sum()
    }
    /// metin: (x, y) = taban çizgisinin değil, satırın üst kenarı
    pub fn text(&mut self, text: &str, x: f32, y: f32, size: f32, font: Font, align: Align, c: [f32; 4]) -> f32 {
        let k = size / BASE_PX;
        let w = self.measure(text, size, font);
        let mut px = match align {
            Align::Left => x,
            Align::Center => x - w * 0.5,
            Align::Right => x - w,
        };
        let base = y + self.atlas.ascent[&font] * k;
        let atlas = self.atlas.clone();
        for ch in text.chars() {
            let Some(g) = atlas.glyphs.get(&(font, ch)).or_else(|| atlas.glyphs.get(&(font, '?'))) else { continue };
            if g.w > 0.0 {
                let gx = (px + g.xoff * k).round();
                let gy = (base - (g.yoff + g.h) * k).round();
                self.quad(gx, gy, gx + g.w * k, gy + g.h * k, g.uv, c);
            }
            px += g.adv * k;
        }
        w
    }
    /// gölgeli metin (okunurluk için)
    pub fn text_shadow(&mut self, text: &str, x: f32, y: f32, size: f32, font: Font, align: Align, c: [f32; 4]) -> f32 {
        let d = (size * 0.06).max(1.0);
        self.text(text, x + d, y + d, size, font, align, [0.0, 0.0, 0.0, c[3] * 0.55]);
        self.text(text, x, y, size, font, align, c)
    }
}

pub(crate) struct UiRenderer {
    pipe: wgpu::RenderPipeline,
    bind: wgpu::BindGroup,
    ubuf: wgpu::Buffer,
    vbuf: wgpu::Buffer,
    ibuf: wgpu::Buffer,
    vcap: u64,
    icap: u64,
    pub atlas: std::sync::Arc<FontAtlas>,
}

impl UiRenderer {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, fmt: wgpu::TextureFormat) -> Self {
        // ---- atlas
        let mut px = vec![0u8; (ATLAS * ATLAS) as usize];
        // sol üst 4x4: tam beyaz (düz renkli dikdörtgenler için)
        for y in 0..4 {
            for x in 0..4 {
                px[(y * ATLAS + x) as usize] = 255;
            }
        }
        let mut glyphs = HashMap::new();
        let mut ascent = HashMap::new();
        let (mut cx, mut cy, mut row_h) = (6u32, 2u32, 0u32);
        let chars: Vec<char> = (32u8..127).map(|c| c as char).chain("çğıöşüÇĞİÖŞÜâîûÂÎÛéáíóúñ°·•→←↑↓×–—…₺₂∞−✓●▶■◆★▲▼".chars()).collect();
        for (font, bytes) in [(Font::Bold, FONT_BOLD), (Font::Medium, FONT_MED)] {
            let f = fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default()).expect("yazı tipi");
            let lm = f.horizontal_line_metrics(BASE_PX).map(|m| m.ascent).unwrap_or(BASE_PX * 0.8);
            ascent.insert(font, lm);
            for &ch in &chars {
                if ch != ' ' && f.lookup_glyph_index(ch) == 0 {
                    continue; // yazı tipinde yok → '?' gösterilir
                }
                let (m, bmp) = f.rasterize(ch, BASE_PX);
                if cx + m.width as u32 + 2 >= ATLAS {
                    cx = 2;
                    cy += row_h + 2;
                    row_h = 0;
                }
                if cy + m.height as u32 >= ATLAS {
                    break;
                }
                for y in 0..m.height {
                    for x in 0..m.width {
                        px[((cy + y as u32) * ATLAS + cx + x as u32) as usize] = bmp[y * m.width + x];
                    }
                }
                let a = ATLAS as f32;
                glyphs.insert(
                    (font, ch),
                    Glyph {
                        uv: [cx as f32 / a, cy as f32 / a, (cx + m.width as u32) as f32 / a, (cy + m.height as u32) as f32 / a],
                        w: m.width as f32,
                        h: m.height as f32,
                        xoff: m.xmin as f32,
                        yoff: m.ymin as f32,
                        adv: m.advance_width,
                    },
                );
                cx += m.width as u32 + 2;
                row_h = row_h.max(m.height as u32);
            }
        }
        let tex = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("ui atlas"),
                size: wgpu::Extent3d { width: ATLAS, height: ATLAS, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &px,
        );
        let view = tex.create_view(&Default::default());
        let smp = device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() });
        let ubuf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("ui u"), size: 16, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ui"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: NonZeroU64::new(16) },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry { binding: 2, visibility: wgpu::ShaderStages::FRAGMENT, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None },
            ],
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("ui"),
            layout: &bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: ubuf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&smp) },
            ],
        });
        let sh = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("ui"), source: wgpu::ShaderSource::Wgsl(include_str!("gfx/ui.wgsl").into()) });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some("ui"), bind_group_layouts: &[&bgl], push_constant_ranges: &[] });
        const ATTRS: [wgpu::VertexAttribute; 3] = wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x2, 2 => Float32x4];
        let pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("ui"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &sh,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[wgpu::VertexBufferLayout { array_stride: std::mem::size_of::<UiVertex>() as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: &ATTRS }],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &sh,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: fmt, blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview: None,
            cache: None,
        });
        let vcap = 4096;
        let icap = 8192;
        let vbuf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("ui vb"), size: vcap * std::mem::size_of::<UiVertex>() as u64, usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let ibuf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("ui ib"), size: icap * 4, usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let atlas = std::sync::Arc::new(FontAtlas { glyphs, ascent, white_uv: [1.5 / ATLAS as f32, 1.5 / ATLAS as f32] });
        Self { pipe, bind, ubuf, vbuf, ibuf, vcap, icap, atlas }
    }

    pub fn render(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, enc: &mut wgpu::CommandEncoder, target: &wgpu::TextureView, b: &UiBatch, w: u32, h: u32) {
        if b.idx.is_empty() {
            return;
        }
        let nv = b.verts.len() as u64;
        let ni = b.idx.len() as u64;
        if nv > self.vcap {
            self.vcap = nv.next_power_of_two();
            self.vbuf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("ui vb"), size: self.vcap * std::mem::size_of::<UiVertex>() as u64, usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        }
        if ni > self.icap {
            self.icap = ni.next_power_of_two();
            self.ibuf = device.create_buffer(&wgpu::BufferDescriptor { label: Some("ui ib"), size: self.icap * 4, usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        }
        // sRGB yüzey: arayüz renkleri sRGB verildi → doğrusala çevirip yaz (yüzey tekrar sRGB'ye kodlar)
        let lin: Vec<UiVertex> = b
            .verts
            .iter()
            .map(|v| {
                let f = |c: f32| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
                UiVertex { pos: v.pos, uv: v.uv, col: [f(v.col[0]), f(v.col[1]), f(v.col[2]), v.col[3]] }
            })
            .collect();
        queue.write_buffer(&self.vbuf, 0, bytemuck::cast_slice(&lin));
        queue.write_buffer(&self.ibuf, 0, bytemuck::cast_slice(&b.idx));
        queue.write_buffer(&self.ubuf, 0, bytemuck::cast_slice(&[w as f32, h as f32, 0.0, 0.0]));
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("ui"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: target, resolve_target: None, ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store } })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
        });
        pass.set_pipeline(&self.pipe);
        pass.set_bind_group(0, &self.bind, &[]);
        pass.set_vertex_buffer(0, self.vbuf.slice(..));
        pass.set_index_buffer(self.ibuf.slice(..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..ni as u32, 0, 0..1);
    }
}
