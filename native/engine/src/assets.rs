// ============================================================
//  APEX motoru — varlık yükleme: .apxcar (pişirilmiş araç modeli)
//  Biçim: "APXC" | sürüm u32 | json uzunluğu u32 | json | hizalı ikili blok
//  Köşe: konum(3) normal(3) uv(2) f32; indeks u32; dokular PNG.
// ============================================================
use crate::gfx::{Blend, MaterialDesc, MeshData, TextureData, Vertex};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize, Clone, Copy, Debug)]
pub struct CarKit {
    #[serde(rename = "wheelR")]
    pub wheel_r: f32,
    #[serde(rename = "tireW")]
    pub tire_w: f32,
    pub wheelbase: f32,
    pub track: f32,
    pub length: f32,
    pub width: f32,
    pub height: f32,
    #[serde(rename = "zF")]
    pub z_front: f32,
    #[serde(rename = "zR")]
    pub z_rear: f32,
}

#[derive(Deserialize)]
struct MatRec {
    #[serde(default)]
    name: String,
    base: [f32; 4],
    metal: f32,
    rough: f32,
    emissive: [f32; 3],
    tex: i32,
    alpha: String,
    cutoff: f32,
    double: bool,
    glass: bool,
    clearcoat: f32,
}

#[derive(Deserialize)]
struct TexRec {
    off: usize,
    len: usize,
}

#[derive(Deserialize)]
struct GeoRec {
    #[serde(default)]
    role: String,
    mat: usize,
    #[serde(default)]
    fixed: bool,
    #[serde(rename = "vOff")]
    v_off: usize,
    #[serde(rename = "vCount")]
    v_count: usize,
    #[serde(rename = "iOff")]
    i_off: usize,
    #[serde(rename = "iCount")]
    i_count: usize,
}

#[derive(Deserialize)]
struct WheelRec {
    center: [f32; 3],
    parts: Vec<GeoRec>,
}

#[derive(Deserialize)]
struct Header {
    kit: CarKit,
    materials: Vec<MatRec>,
    textures: Vec<TexRec>,
    parts: Vec<GeoRec>,
    wheels: HashMap<String, WheelRec>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartRole {
    Paint,
    Head,
    Tail,
    Interior,
    Other,
}

pub struct CarMaterial {
    pub name: String,
    pub desc: MaterialDesc,
    /// dokunun `textures` içindeki sırası
    pub tex: Option<usize>,
}

pub struct CarPart {
    pub role: PartRole,
    pub mat: usize,
    pub mesh: MeshData,
    /// tekerlekte: dönmeyen parça (kaliper)
    pub fixed: bool,
}

pub struct WheelAsset {
    pub center: [f32; 3],
    pub parts: Vec<CarPart>,
}

pub struct CarAsset {
    pub kit: CarKit,
    pub materials: Vec<CarMaterial>,
    pub textures: Vec<TextureData>,
    pub parts: Vec<CarPart>,
    /// sıra: ön sol, ön sağ, arka sol, arka sağ
    pub wheels: [WheelAsset; 4],
}

fn read_geo(blob: &[u8], g: &GeoRec) -> MeshData {
    let vf: &[f32] = bytemuck::cast_slice(&blob[g.v_off..g.v_off + g.v_count * 32]);
    let ix: &[u32] = bytemuck::cast_slice(&blob[g.i_off..g.i_off + g.i_count * 4]);
    let vertices = vf
        .chunks_exact(8)
        .map(|c| Vertex { pos: [c[0], c[1], c[2]], nor: [c[3], c[4], c[5]], uv: [c[6], c[7]], col: [255; 4] })
        .collect();
    MeshData { vertices, indices: ix.to_vec() }
}

pub fn load_car(bytes: &[u8]) -> Result<CarAsset, String> {
    if bytes.len() < 12 || &bytes[0..4] != b"APXC" {
        return Err("geçersiz araç dosyası".into());
    }
    let jlen = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    let hdr: Header = serde_json::from_slice(&bytes[12..12 + jlen]).map_err(|e| format!("araç başlığı okunamadı: {e}"))?;
    let start = 12 + jlen + (4 - (12 + jlen) % 4) % 4;
    // ikili blok ofsetleri 4 bayt hizalı → f32/u32 olarak doğrudan okunabilsin diye hizalı kopya
    let mut blob_v: Vec<u32> = vec![0; (bytes.len() - start + 3) / 4];
    bytemuck::cast_slice_mut::<u32, u8>(&mut blob_v)[..bytes.len() - start].copy_from_slice(&bytes[start..]);
    let blob: &[u8] = bytemuck::cast_slice(&blob_v);

    // dokuları paralel çöz
    let textures: Vec<TextureData> = std::thread::scope(|s| {
        let hs: Vec<_> = hdr.textures.iter().map(|t| s.spawn(move || TextureData::from_png(&blob[t.off..t.off + t.len]).unwrap_or_else(|_| TextureData::solid([200, 200, 200, 255])))).collect();
        hs.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let materials = hdr
        .materials
        .iter()
        .map(|m| {
            let blend = match m.alpha.as_str() {
                "BLEND" => Blend::Alpha,
                "MASK" => Blend::Mask(m.cutoff.max(0.05)),
                _ => Blend::Opaque,
            };
            let glass = m.glass || (blend == Blend::Alpha && m.base[3] < 0.7);
            CarMaterial {
                name: m.name.clone(),
                tex: if m.tex >= 0 { Some(m.tex as usize) } else { None },
                desc: MaterialDesc {
                    base: if glass { [m.base[0] * 0.3, m.base[1] * 0.3, m.base[2] * 0.32, m.base[3].min(0.35)] } else { m.base },
                    emissive: m.emissive,
                    rough: if glass { 0.05 } else { m.rough },
                    metal: m.metal,
                    clearcoat: m.clearcoat,
                    texture: None,
                    blend: if glass { Blend::Alpha } else { blend },
                    double_sided: m.double,
                    unlit: false,
                    glass,
                    paint: false,
                    cast_shadow: true,
                },
            }
        })
        .collect();
    let role = |s: &str| match s {
        "paint" => PartRole::Paint,
        "head" => PartRole::Head,
        "tail" => PartRole::Tail,
        "interior" => PartRole::Interior,
        _ => PartRole::Other,
    };
    let parts = hdr.parts.iter().map(|p| CarPart { role: role(&p.role), mat: p.mat, mesh: read_geo(blob, p), fixed: false }).collect();
    let wheel = |k: &str| -> WheelAsset {
        match hdr.wheels.get(k) {
            Some(w) => WheelAsset { center: w.center, parts: w.parts.iter().map(|p| CarPart { role: PartRole::Other, mat: p.mat, mesh: read_geo(blob, p), fixed: p.fixed }).collect() },
            None => WheelAsset { center: [0.0; 3], parts: Vec::new() },
        }
    };
    let wheels = [wheel("FL"), wheel("FR"), wheel("RL"), wheel("RR")];
    Ok(CarAsset { kit: hdr.kit, materials, textures, parts, wheels })
}
