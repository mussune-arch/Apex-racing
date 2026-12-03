// ============================================================
//  Apex Racing — araç görseli: pişirilmiş .apxcar modelini GPU'ya yükle ve fizikle eşleştir
//  Model (ağ + doku) bir kez yüklenir (CarModels önbelleği); her yarışçı yalnızca kendi boya malzemesini alır.
// ============================================================
use crate::data::{hex_lin, CarDef};
use crate::physics::Vehicle;
use apex_engine::assets::{CarAsset, CarKit, PartRole};
use apex_engine::gfx::mesh::{MeshData, WHITE};
use apex_engine::gfx::texture::TextureData;
use apex_engine::gfx::{Blend, Frame, MaterialDesc, MaterialId, MeshId, Renderer};
use glam::{Mat4, Quat, Vec3, Vec4};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Clone)]
struct PieceSrc {
    mesh: MeshId,
    mat: usize,
    role: PartRole,
    fixed: bool,
}

/// bir araç modelinin GPU'daki ortak kısmı
pub struct CarModel {
    pub kit: CarKit,
    descs: Vec<MaterialDesc>,
    mats: Vec<MaterialId>,
    bright: Vec<Option<MaterialId>>,
    body: Vec<PieceSrc>,
    wheels: [Vec<PieceSrc>; 4],
    /// boya tipine göre boya malzemeleri (renk çizimde tint ile verilir)
    paint_mats: HashMap<String, MaterialId>,
}

pub fn asset_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.join("assets"));
            v.push(d.join("../../assets"));
            v.push(d.join("../../../assets"));
        }
    }
    v.push(PathBuf::from("assets"));
    v.push(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../assets")));
    v
}

fn load_car_file(model: &str) -> Result<Vec<u8>, String> {
    for d in asset_dirs() {
        let p = d.join("cars").join(format!("{model}.apxcar"));
        if let Ok(b) = std::fs::read(&p) {
            return Ok(b);
        }
    }
    Err(format!("Araç modeli bulunamadı: assets/cars/{model}.apxcar (exe'nin yanındaki assets klasörü silinmiş olabilir)"))
}

#[derive(Default)]
pub struct CarModels {
    map: HashMap<String, CarModel>,
    blob: Option<(MeshId, MaterialId)>,
    kits: HashMap<String, CarKit>,
}

impl CarModels {
    /// yalnızca ölçüler (garaj istatistikleri için, GPU'suz)
    pub fn kit(&mut self, model: &str) -> Option<CarKit> {
        if let Some(m) = self.map.get(model) {
            return Some(m.kit.clone());
        }
        if let Some(k) = self.kits.get(model) {
            return Some(k.clone());
        }
        let b = load_car_file(model).ok()?;
        let a = apex_engine::assets::load_car(&b).ok()?;
        self.kits.insert(model.into(), a.kit.clone());
        Some(a.kit)
    }

    pub fn get(&mut self, gfx: &mut Renderer, model: &str) -> Result<&mut CarModel, String> {
        if !self.map.contains_key(model) {
            let bytes = load_car_file(model)?;
            let asset = apex_engine::assets::load_car(&bytes)?;
            let m = CarModel::new(gfx, &asset);
            self.map.insert(model.into(), m);
        }
        Ok(self.map.get_mut(model).unwrap())
    }

    pub fn blob(&mut self, gfx: &mut Renderer) -> (MeshId, MaterialId) {
        if self.blob.is_none() {
            self.blob = Some(blob_shadow(gfx));
        }
        self.blob.unwrap()
    }

    /// araç tanımını model ölçülerine uyarla ve görseli kur
    pub fn visual(&mut self, gfx: &mut Renderer, car: &mut CarDef, cs: &Value) -> Result<CarVisual, String> {
        let blob = self.blob(gfx);
        let model = car.model.clone();
        let m = self.get(gfx, &model)?;
        let sc = crate::data::apply_kit_dims(car, &m.kit);
        Ok(CarVisual::new(gfx, m, car, cs, sc, blob))
    }
}

/// aracın altındaki yumuşak temas gölgesi (güneş gölgesine ek olarak zemine oturtur)
fn blob_shadow(gfx: &mut Renderer) -> (MeshId, MaterialId) {
    let n = 128u32;
    let mut px = Vec::with_capacity((n * n * 4) as usize);
    for y in 0..n {
        for x in 0..n {
            let u = (x as f32 + 0.5) / n as f32 * 2.0 - 1.0;
            let v = (y as f32 + 0.5) / n as f32 * 2.0 - 1.0;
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

impl CarModel {
    fn new(gfx: &mut Renderer, asset: &CarAsset) -> Self {
        let tex: Vec<_> = asset.textures.iter().map(|t| gfx.create_texture(t, true)).collect();
        let mut descs = Vec::new();
        let mut mats = Vec::new();
        for m in &asset.materials {
            let mut d: MaterialDesc = m.desc.clone();
            d.texture = m.tex.map(|i| tex[i]);
            mats.push(gfx.create_material(&d));
            descs.push(d);
        }
        let mut bright: Vec<Option<MaterialId>> = vec![None; mats.len()];
        let mut body = Vec::new();
        for p in &asset.parts {
            if p.mesh.is_empty() {
                continue;
            }
            if p.role == PartRole::Tail && bright[p.mat].is_none() {
                let mut b = descs[p.mat].clone();
                b.emissive = [b.emissive[0].max(0.3) * 3.2, b.emissive[1] * 2.0, b.emissive[2] * 2.0];
                bright[p.mat] = Some(gfx.create_material(&b));
            }
            body.push(PieceSrc { mesh: gfx.create_mesh(&p.mesh), mat: p.mat, role: p.role, fixed: p.fixed });
        }
        let wheels = std::array::from_fn(|k| asset.wheels[k].parts.iter().filter(|p| !p.mesh.is_empty()).map(|p| PieceSrc { mesh: gfx.create_mesh(&p.mesh), mat: p.mat, role: p.role, fixed: p.fixed }).collect());
        Self { kit: asset.kit.clone(), descs, mats, bright, body, wheels, paint_mats: HashMap::new() }
    }

    /// boya tipine göre malzeme (web: FINISHES)
    fn paint_mat(&mut self, gfx: &mut Renderer, finish: &str) -> MaterialId {
        if let Some(m) = self.paint_mats.get(finish) {
            return *m;
        }
        let (rough, metal, coat) = match finish {
            "metalik" => (0.32, 0.65, 1.0),
            "mat" => (0.72, 0.1, 0.0),
            "inci" => (0.24, 0.35, 1.0),
            "krom" => (0.08, 1.0, 1.0),
            "karbon" => (0.48, 0.25, 0.4),
            _ => (0.2, 0.05, 1.0),
        };
        let m = gfx.create_material(&MaterialDesc { base: [1.0; 4], rough, metal, clearcoat: coat, paint: true, ..Default::default() });
        self.paint_mats.insert(finish.into(), m);
        m
    }
}

struct Piece {
    mesh: MeshId,
    mat: MaterialId,
    brake_mat: Option<MaterialId>,
    tint: Vec4,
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
    /// saydamlık (hayalet araç için < 1)
    pub alpha: f32,
}

impl CarVisual {
    fn new(gfx: &mut Renderer, m: &mut CarModel, car: &CarDef, cs: &Value, sc: f32, blob: (MeshId, MaterialId)) -> Self {
        let paint = &cs["paint"];
        let factory = paint["factory"].as_bool() != Some(false);
        let color = hex_lin(paint["color"].as_str().unwrap_or(&car.color));
        let finish = paint["finish"].as_str().unwrap_or("parlak").to_string();
        let pm = if factory { None } else { Some(m.paint_mat(gfx, &finish)) };
        let tint = Vec4::new(color[0], color[1], color[2], 1.0);
        let body = m
            .body
            .iter()
            .map(|p| {
                let (mat, t) = match (p.role, pm) {
                    (PartRole::Paint, Some(pm)) => (pm, tint),
                    _ => (m.mats[p.mat], Vec4::ONE),
                };
                Piece { mesh: p.mesh, mat, brake_mat: if p.role == PartRole::Tail { m.bright[p.mat] } else { None }, tint: t, fixed: p.fixed }
            })
            .collect();
        let wheels = std::array::from_fn(|k| m.wheels[k].iter().map(|p| Piece { mesh: p.mesh, mat: m.mats[p.mat], brake_mat: None, tint: Vec4::ONE, fixed: p.fixed }).collect());
        let _ = &m.descs;
        Self { body, wheels, sc, cg_h: car.cg_h, com_z: car.wheelbase * (car.front_weight - 0.5), blob, size: (car.body[1] * 0.56, car.body[0] * 0.55), alpha: 1.0 }
    }

    pub fn draw(&self, frame: &mut Frame, v: &Vehicle) {
        self.draw_at(frame, v.pos, v.quat, v);
    }

    /// konum/yön ayrı verilerek çiz (tekrar oynatma, hayalet, ağ oyuncusu)
    pub fn draw_at(&self, frame: &mut Frame, pos: Vec3, quat: Quat, v: &Vehicle) {
        let root = Mat4::from_rotation_translation(quat, pos);
        let body = root * Mat4::from_translation(Vec3::new(0.0, -self.cg_h, -self.com_z)) * Mat4::from_scale(Vec3::splat(self.sc));
        let fwd = quat * Vec3::Z;
        let yaw = fwd.x.atan2(fwd.z);
        let h = (pos.y - self.cg_h).max(0.0);
        let fade = (1.0 - h / 1.2).clamp(0.0, 1.0) * self.alpha;
        if fade > 0.01 {
            let m = Mat4::from_translation(Vec3::new(pos.x, 0.025, pos.z) - Vec3::new(fwd.x, 0.0, fwd.z) * self.com_z) * Mat4::from_rotation_y(yaw) * Mat4::from_scale(Vec3::new(self.size.0, 1.0, self.size.1));
            frame.draw_tinted(self.blob.0, self.blob.1, m, Vec4::new(1.0, 1.0, 1.0, fade));
        }
        let braking = v.controls.brake > 0.1 && v.gear >= 0;
        for p in &self.body {
            let mat = if braking { p.brake_mat.unwrap_or(p.mat) } else { p.mat };
            frame.draw_tinted(p.mesh, mat, body, p.tint * Vec4::new(1.0, 1.0, 1.0, self.alpha));
        }
        for (k, w) in v.wheels.iter().enumerate() {
            let local = w.hp - Vec3::Y * w.len;
            let steer = if w.front { Quat::from_rotation_y(-v.steer_angle) } else { Quat::IDENTITY };
            let hub = root * Mat4::from_rotation_translation(steer, local);
            let spin = hub * Mat4::from_rotation_x(w.rot) * Mat4::from_scale(Vec3::splat(self.sc));
            let fixed = hub * Mat4::from_scale(Vec3::splat(self.sc));
            for p in &self.wheels[k] {
                frame.draw_tinted(p.mesh, p.mat, if p.fixed { fixed } else { spin }, p.tint);
            }
        }
    }
}
