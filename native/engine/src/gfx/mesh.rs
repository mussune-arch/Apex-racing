// APEX motoru — köşe (vertex) biçimi ve geometri oluşturma yardımcıları
use glam::{Vec2, Vec3};

#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Vertex {
    pub pos: [f32; 3],
    pub nor: [f32; 3],
    pub uv: [f32; 2],
    /// RGBA8 (doğrusal değil, sRGB kodlu renk 0..255)
    pub col: [u8; 4],
}

impl Vertex {
    pub fn new(pos: Vec3, nor: Vec3, uv: Vec2, col: [u8; 4]) -> Self {
        Self { pos: pos.to_array(), nor: nor.to_array(), uv: uv.to_array(), col }
    }
    pub fn layout() -> wgpu::VertexBufferLayout<'static> {
        const ATTRS: [wgpu::VertexAttribute; 4] = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 3 => Unorm8x4];
        wgpu::VertexBufferLayout { array_stride: std::mem::size_of::<Vertex>() as u64, step_mode: wgpu::VertexStepMode::Vertex, attributes: &ATTRS }
    }
}

pub const WHITE: [u8; 4] = [255, 255, 255, 255];

/// sRGB renk kodunu (0..255) köşe rengine çevir; gölgelendirici doğrusal çarpan bekler → burada doğrusallaştır
pub fn rgb(r: u8, g: u8, b: u8) -> [u8; 4] {
    let lin = |c: u8| -> u8 {
        let x = c as f32 / 255.0;
        let l = if x <= 0.04045 { x / 12.92 } else { ((x + 0.055) / 1.055).powf(2.4) };
        (l * 255.0).round() as u8
    };
    [lin(r), lin(g), lin(b), 255]
}

#[derive(Default, Clone)]
pub struct MeshData {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
}

impl MeshData {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn is_empty(&self) -> bool {
        self.indices.is_empty()
    }
    pub fn vertex(&mut self, v: Vertex) -> u32 {
        self.vertices.push(v);
        self.vertices.len() as u32 - 1
    }
    /// dörtgen: a-b-c-d saat yönünün tersine (önden bakınca)
    pub fn quad(&mut self, a: Vec3, b: Vec3, c: Vec3, d: Vec3, uv: [Vec2; 4], col: [u8; 4]) {
        let n = (b - a).cross(d - a).normalize_or_zero();
        let i = self.vertices.len() as u32;
        for (p, t) in [a, b, c, d].into_iter().zip(uv) {
            self.vertices.push(Vertex::new(p, n, t, col));
        }
        self.indices.extend_from_slice(&[i, i + 1, i + 2, i, i + 2, i + 3]);
    }
    /// eksene hizalı kutu (merkez + yarı boyutlar)
    pub fn add_box(&mut self, c: Vec3, h: Vec3, col: [u8; 4]) {
        let p = |x: f32, y: f32, z: f32| c + Vec3::new(x * h.x, y * h.y, z * h.z);
        let uv = [Vec2::new(0.0, 0.0), Vec2::new(1.0, 0.0), Vec2::new(1.0, 1.0), Vec2::new(0.0, 1.0)];
        self.quad(p(-1., -1., 1.), p(1., -1., 1.), p(1., 1., 1.), p(-1., 1., 1.), uv, col);
        self.quad(p(1., -1., -1.), p(-1., -1., -1.), p(-1., 1., -1.), p(1., 1., -1.), uv, col);
        self.quad(p(1., -1., 1.), p(1., -1., -1.), p(1., 1., -1.), p(1., 1., 1.), uv, col);
        self.quad(p(-1., -1., -1.), p(-1., -1., 1.), p(-1., 1., 1.), p(-1., 1., -1.), uv, col);
        self.quad(p(-1., 1., 1.), p(1., 1., 1.), p(1., 1., -1.), p(-1., 1., -1.), uv, col);
        self.quad(p(-1., -1., -1.), p(1., -1., -1.), p(1., -1., 1.), p(-1., -1., 1.), uv, col);
    }
    /// dikey silindir (gövde, direk, ağaç gövdesi)
    pub fn add_cylinder(&mut self, base: Vec3, r0: f32, r1: f32, h: f32, seg: u32, col: [u8; 4]) {
        let i0 = self.vertices.len() as u32;
        let slope = (r0 - r1) / h;
        for s in 0..=seg {
            let a = s as f32 / seg as f32 * std::f32::consts::TAU;
            let (sn, cs) = a.sin_cos();
            let n = Vec3::new(cs, slope, sn).normalize();
            self.vertices.push(Vertex::new(base + Vec3::new(cs * r0, 0.0, sn * r0), n, Vec2::new(s as f32 / seg as f32, 0.0), col));
            self.vertices.push(Vertex::new(base + Vec3::new(cs * r1, h, sn * r1), n, Vec2::new(s as f32 / seg as f32, 1.0), col));
        }
        for s in 0..seg {
            let a = i0 + s * 2;
            self.indices.extend_from_slice(&[a, a + 1, a + 3, a, a + 3, a + 2]);
        }
    }
    /// koni (ağaç tacı vb.)
    pub fn add_cone(&mut self, base: Vec3, r: f32, h: f32, seg: u32, col: [u8; 4]) {
        let tip = base + Vec3::Y * h;
        let i0 = self.vertices.len() as u32;
        for s in 0..=seg {
            let a = s as f32 / seg as f32 * std::f32::consts::TAU;
            let (sn, cs) = a.sin_cos();
            let n = Vec3::new(cs * h, r, sn * h).normalize();
            self.vertices.push(Vertex::new(base + Vec3::new(cs * r, 0.0, sn * r), n, Vec2::new(s as f32 / seg as f32, 0.0), col));
            self.vertices.push(Vertex::new(tip, n, Vec2::new(s as f32 / seg as f32, 1.0), col));
        }
        for s in 0..seg {
            let a = i0 + s * 2;
            self.indices.extend_from_slice(&[a, a + 1, a + 2]);
        }
    }
    pub fn append(&mut self, o: &MeshData) {
        let base = self.vertices.len() as u32;
        self.vertices.extend_from_slice(&o.vertices);
        self.indices.extend(o.indices.iter().map(|i| i + base));
    }
    pub fn bounds(&self) -> (Vec3, f32) {
        if self.vertices.is_empty() {
            return (Vec3::ZERO, 0.0);
        }
        let mut mn = Vec3::splat(f32::MAX);
        let mut mx = Vec3::splat(f32::MIN);
        for v in &self.vertices {
            let p = Vec3::from(v.pos);
            mn = mn.min(p);
            mx = mx.max(p);
        }
        let c = (mn + mx) * 0.5;
        let r = self.vertices.iter().map(|v| Vec3::from(v.pos).distance(c)).fold(0.0, f32::max);
        (c, r)
    }
}
