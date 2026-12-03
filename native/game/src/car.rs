// ============================================================
//  Apex Racing — araç görseli: pişirilmiş .apxcar modelini GPU'ya yükle ve fizikle eşleştir
// ============================================================
use crate::data::CarDef;
use crate::physics::Vehicle;
use apex_engine::assets::{CarAsset, PartRole};
use apex_engine::gfx::mesh::{MeshData, WHITE};
use apex_engine::gfx::texture::TextureData;
use apex_engine::gfx::{Blend, Frame, MaterialDesc, MaterialId, MeshId, Renderer};
use glam::{Mat4, Quat, Vec3, Vec4};

struct Piece {
    mesh: MeshId,
    mat: MaterialId,
    /// fren lambası: frenlemede parlak malzeme
    brake_mat: Option<MaterialId>,
    fixed: bool,
}

pub struct CarVisual {
    body: Vec<Piece>,
    wheels: [Vec<Piece>; 4],
    sc: f32,
    cg_h: f32,
    com_z: f32,
    blob: (MeshId, MaterialId),
    size: (f32, f32),
}

/// aracın altındaki yumuşak temas gölgesi (güneş gölgesine ek olarak zemine oturtur)
fn blob_shadow(gfx: &mut Renderer) -> (MeshId, MaterialId) {
    let n = 128u32;
    let mut px = Vec::with_capacity((n * n * 4) as usize);
    for y in 0..n {
        for x in 0..n {
            let u = (x as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            // yuvarlatılmış dikdörtgen mesafesi
            let q = (u.abs().powf(4.0) + v.abs().powf(4.0)).powf(0.25);
            let a = (1.0 - ((q - 0.55) / 0.45).clamp(0.0, 1.0)).powf(1.6);
            px.extend_from_slice(&[0, 0, 0, (a * 255.0) as u8]);
        }
    }
    let tex = gfx.create_texture(&TextureData::new(n, n, px), false);
    let mat = gfx.create_material(&MaterialDesc { base: [0.0, 0.0, 0.0, 0.78], texture: Some(tex), blend: Blend::Alpha, unlit: true, cast_shadow: false, ..Default::default() });
    let mut m = MeshData::new();
    let uv = [glam::Vec2::new(0.0, 0.0), glam::Vec2::new(1.0, 0.0), glam::Vec2::new(1.0, 1.0), glam::Vec2::new(0.0, 1.0)];
    m.quad(Vec3::new(-1.0, 0.0, -1.0), Vec3::new(-1.0, 0.0, 1.0), Vec3::new(1.0, 0.0, 1.0), Vec3::new(1.0, 0.0, -1.0), uv, WHITE);
    (gfx.create_mesh(&m), mat)
}

impl CarVisual {
    pub fn new(gfx: &mut Renderer, asset: &CarAsset, car: &CarDef, sc: f32) -> Self {
        let tex: Vec<_> = asset.textures.iter().map(|t| gfx.create_texture(t, true)).collect();
        let mut mats = Vec::new();
        let mut bright = Vec::new();
        for m in &asset.materials {
            let mut d: MaterialDesc = m.desc.clone();
            d.texture = m.tex.map(|i| tex[i]);
            mats.push(gfx.create_material(&d));
            let mut b = d.clone();
            b.emissive = [b.emissive[0].max(0.3) * 3.2, b.emissive[1] * 2.0, b.emissive[2] * 2.0];
            bright.push(b);
        }
        let mut bright_ids: Vec<Option<MaterialId>> = vec![None; mats.len()];
        let mut body = Vec::new();
        for p in &asset.parts {
            if p.mesh.is_empty() {
                continue;
            }
            let brake_mat = if p.role == PartRole::Tail {
                if bright_ids[p.mat].is_none() {
                    bright_ids[p.mat] = Some(gfx.create_material(&bright[p.mat]));
                }
                bright_ids[p.mat]
            } else {
                None
            };
            body.push(Piece { mesh: gfx.create_mesh(&p.mesh), mat: mats[p.mat], brake_mat, fixed: p.fixed });
        }
        let wheels = std::array::from_fn(|k| {
            asset.wheels[k]
                .parts
                .iter()
                .filter(|p| !p.mesh.is_empty())
                .map(|p| Piece { mesh: gfx.create_mesh(&p.mesh), mat: mats[p.mat], brake_mat: None, fixed: p.fixed })
                .collect()
        });
        let blob = blob_shadow(gfx);
        Self { body, wheels, sc, cg_h: car.cg_h, com_z: car.wheelbase * (car.front_weight - 0.5), blob, size: (car.body[1] * 0.56, car.body[0] * 0.55) }
    }

    pub fn draw(&self, frame: &mut Frame, v: &Vehicle) {
        let root = Mat4::from_rotation_translation(v.quat, v.pos);
        let body = root * Mat4::from_translation(Vec3::new(0.0, -self.cg_h, -self.com_z)) * Mat4::from_scale(Vec3::splat(self.sc));
        // temas gölgesi: yerde, aracın yönünde; havalanınca söner
        let fwd = v.quat * Vec3::Z;
        let yaw = fwd.x.atan2(fwd.z);
        let h = (v.pos.y - self.cg_h).max(0.0);
        let fade = (1.0 - h / 1.2).clamp(0.0, 1.0);
        if fade > 0.01 {
            let m = Mat4::from_translation(Vec3::new(v.pos.x, 0.025, v.pos.z) - Vec3::new(fwd.x, 0.0, fwd.z) * self.com_z)
                * Mat4::from_rotation_y(yaw)
                * Mat4::from_scale(Vec3::new(self.size.0, 1.0, self.size.1));
            frame.draw_tinted(self.blob.0, self.blob.1, m, Vec4::new(1.0, 1.0, 1.0, fade));
        }
        let braking = v.controls.brake > 0.1 && v.gear >= 0;
        for p in &self.body {
            let mat = if braking { p.brake_mat.unwrap_or(p.mat) } else { p.mat };
            frame.draw_tinted(p.mesh, mat, body, Vec4::ONE);
        }
        for (k, w) in v.wheels.iter().enumerate() {
            let local = w.hp - Vec3::Y * w.len;
            let steer = if w.front { Quat::from_rotation_y(-v.steer_angle) } else { Quat::IDENTITY };
            let hub = root * Mat4::from_rotation_translation(steer, local);
            let spin = hub * Mat4::from_rotation_x(w.rot) * Mat4::from_scale(Vec3::splat(self.sc));
            let fixed = hub * Mat4::from_scale(Vec3::splat(self.sc));
            for p in &self.wheels[k] {
                frame.draw(p.mesh, p.mat, if p.fixed { fixed } else { spin });
            }
        }
    }
}
