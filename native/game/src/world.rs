// ============================================================
//  Apex Racing — pist dünyası: yol, bordür, şerit, bariyer, zemin, ağaçlar, start kapısı
//  Pist verisinden (track.rs) motorun mesh'lerine dönüştürülür.
// ============================================================
use crate::data::{Theme, Tod};
use crate::track::Track;
use apex_engine::gfx::mesh::{rgb, MeshData, Vertex, WHITE};
use apex_engine::gfx::texture::{hash2, TextureData};
use apex_engine::gfx::{Environment, Frame, MaterialDesc, MaterialId, MeshId, Renderer};
use glam::{Mat4, Vec2, Vec3};

pub struct World {
    draws: Vec<(MeshId, MaterialId)>,
    /// başlangıç kapısının 5 kırmızı ışığı (geri sayımda yanar)
    lights: Vec<MeshId>,
    m_off: Option<MaterialId>,
    m_red: Option<MaterialId>,
}

fn clamp8(x: f32) -> u8 {
    x.clamp(0.0, 255.0) as u8
}

fn tex_asphalt() -> TextureData {
    TextureData::noise(512, 11, |u, v, n| {
        let sp = hash2((u * 512.0) as i32, (v * 512.0) as i32, 77);
        let speck = if sp > 0.985 { 26.0 } else if sp < 0.02 { -18.0 } else { 0.0 };
        let g = 58.0 + (n - 0.5) * 34.0 + speck;
        [clamp8(g), clamp8(g + 1.0), clamp8(g + 4.0), 255]
    })
}

fn tex_ground(theme: Theme) -> TextureData {
    TextureData::noise(512, 23, move |u, v, n| {
        let d = hash2((u * 512.0) as i32, (v * 512.0) as i32, 5) - 0.5;
        let k = (n - 0.5) * 2.0;
        match theme {
            Theme::Forest => [clamp8(62.0 + k * 22.0 + d * 14.0), clamp8(96.0 + k * 30.0 + d * 18.0), clamp8(40.0 + k * 12.0), 255],
            Theme::Desert => [clamp8(196.0 + k * 22.0 + d * 10.0), clamp8(160.0 + k * 20.0 + d * 8.0), clamp8(112.0 + k * 16.0), 255],
            Theme::Snow => [clamp8(232.0 + k * 12.0 + d * 6.0), clamp8(238.0 + k * 10.0 + d * 6.0), clamp8(248.0 + k * 6.0), 255],
            _ => [clamp8(118.0 + k * 20.0 + d * 12.0), clamp8(118.0 + k * 20.0 + d * 12.0), clamp8(114.0 + k * 18.0 + d * 12.0), 255],
        }
    })
}

fn tex_runoff(theme: Theme) -> TextureData {
    match theme {
        Theme::Forest => TextureData::noise(256, 31, |u, v, n| {
            let d = hash2((u * 256.0) as i32, (v * 256.0) as i32, 9) - 0.5;
            [clamp8(70.0 + (n - 0.5) * 30.0 + d * 20.0), clamp8(112.0 + (n - 0.5) * 36.0 + d * 26.0), clamp8(44.0 + (n - 0.5) * 14.0), 255]
        }),
        _ => tex_ground(theme),
    }
}

/// yol şeridi boyunca bir halka: i noktasında lateral `a`..`b` arası, yükseklik y
fn strip(m: &mut MeshData, tr: &Track, a: f32, b: f32, y: f32, uscale: f32, vscale: f32, col: [u8; 4], keep: impl Fn(usize) -> bool) {
    let n = tr.n;
    for i in 0..n {
        if !keep(i) {
            continue;
        }
        let j = (i + 1) % n;
        let p = |k: usize, lat: f32| Vec3::new(tr.x[k] - tr.tz[k] * lat, y, tr.z[k] + tr.tx[k] * lat);
        let v0 = i as f32 * tr.step / vscale;
        let v1 = (i + 1) as f32 * tr.step / vscale;
        let (ua, ub) = (a / uscale, b / uscale);
        let base = m.vertices.len() as u32;
        for (pp, uv) in [(p(i, a), Vec2::new(ua, v0)), (p(i, b), Vec2::new(ub, v0)), (p(j, b), Vec2::new(ub, v1)), (p(j, a), Vec2::new(ua, v1))] {
            m.vertices.push(Vertex::new(pp, Vec3::Y, uv, col));
        }
        // sağ vektör (-tz, tx) → a<b iken (a,i)->(b,i)->(b,j): yukarı bakan yüz için sıra
        m.indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
}

/// dikey duvar şeridi (lat sabit), içe bakan yüz `inward` yönüne
fn wall(m: &mut MeshData, tr: &Track, lat: f32, y0: f32, y1: f32, col: impl Fn(usize) -> [u8; 4]) {
    let n = tr.n;
    for i in 0..n {
        let j = (i + 1) % n;
        let p = |k: usize, y: f32| Vec3::new(tr.x[k] - tr.tz[k] * lat, y, tr.z[k] + tr.tx[k] * lat);
        let nrm = |k: usize| Vec3::new(tr.tz[k], 0.0, -tr.tx[k]) * lat.signum();
        let c = col(i);
        let base = m.vertices.len() as u32;
        let (v0, v1) = (i as f32 * tr.step / 4.0, (i + 1) as f32 * tr.step / 4.0);
        m.vertices.push(Vertex::new(p(i, y0), nrm(i), Vec2::new(v0, 0.0), c));
        m.vertices.push(Vertex::new(p(j, y0), nrm(j), Vec2::new(v1, 0.0), c));
        m.vertices.push(Vertex::new(p(j, y1), nrm(j), Vec2::new(v1, 1.0), c));
        m.vertices.push(Vertex::new(p(i, y1), nrm(i), Vec2::new(v0, 1.0), c));
        if lat < 0.0 {
            m.indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
        } else {
            m.indices.extend_from_slice(&[base, base + 2, base + 1, base, base + 3, base + 2]);
        }
    }
}

fn add_pine(m: &mut MeshData, p: Vec3, h: f32, seed: f32) {
    let trunk = rgb(84, 60, 42);
    m.add_cylinder(p, 0.22 * h / 10.0 + 0.1, 0.12, h * 0.35, 6, trunk);
    let g = 0.85 + seed * 0.3;
    let col = rgb(clamp8(34.0 * g), clamp8(78.0 * g), clamp8(46.0 * g));
    let col2 = rgb(clamp8(44.0 * g), clamp8(96.0 * g), clamp8(54.0 * g));
    let r = h * 0.3;
    m.add_cone(p + Vec3::Y * (h * 0.22), r, h * 0.5, 9, col);
    m.add_cone(p + Vec3::Y * (h * 0.45), r * 0.78, h * 0.42, 9, col2);
    m.add_cone(p + Vec3::Y * (h * 0.66), r * 0.52, h * 0.34, 8, col2);
}

fn add_cactus_or_rock(m: &mut MeshData, p: Vec3, s: f32, theme: Theme) {
    match theme {
        Theme::Desert => {
            let c = rgb(150, 104, 70);
            m.add_box(p + Vec3::Y * s * 0.6, Vec3::new(s * 1.3, s * 0.6, s), c);
            m.add_box(p + Vec3::new(s * 0.3, s * 1.4, 0.2), Vec3::new(s * 0.8, s * 0.3, s * 0.7), rgb(168, 118, 80));
        }
        _ => {
            let c = rgb(120, 122, 126);
            m.add_box(p + Vec3::Y * s * 0.4, Vec3::new(s, s * 0.4, s * 0.8), c);
        }
    }
}

impl World {
    pub fn new(gfx: &mut Renderer, tr: &Track) -> Self {
        let mut draws = Vec::new();
        let mut start_lights = Vec::new();
        let theme = tr.theme;

        // ---- dokular
        let t_asph = gfx.create_texture(&tex_asphalt(), true);
        let t_ground = gfx.create_texture(&tex_ground(theme), true);
        let t_runoff = gfx.create_texture(&tex_runoff(theme), true);

        let m_road = gfx.create_material(&MaterialDesc { texture: Some(t_asph), rough: 0.82, ..Default::default() });
        let m_paint = gfx.create_material(&MaterialDesc { base: [0.92, 0.92, 0.9, 1.0], rough: 0.55, ..Default::default() });
        let m_curb = gfx.create_material(&MaterialDesc { rough: 0.6, ..Default::default() });
        let m_runoff = gfx.create_material(&MaterialDesc { texture: Some(t_runoff), rough: 0.95, ..Default::default() });
        let m_ground = gfx.create_material(&MaterialDesc { texture: Some(t_ground), rough: 0.97, cast_shadow: false, ..Default::default() });
        let m_wall = gfx.create_material(&MaterialDesc { rough: 0.7, ..Default::default() });
        let m_rail = gfx.create_material(&MaterialDesc { base: [0.75, 0.77, 0.8, 1.0], rough: 0.35, metal: 0.9, ..Default::default() });
        let m_veg = gfx.create_material(&MaterialDesc { rough: 0.9, ..Default::default() });
        let m_glow = gfx.create_material(&MaterialDesc { base: [1.0, 1.0, 1.0, 1.0], emissive: [2.2, 2.0, 1.6], unlit: false, ..Default::default() });

        let mut add = |gfx: &mut Renderer, m: &MeshData, mat: MaterialId, draws: &mut Vec<(MeshId, MaterialId)>| {
            if !m.is_empty() {
                draws.push((gfx.create_mesh(m), mat));
            }
        };

        // ---- yol (yüksek parçaları uzunluk boyunca bölerek: görünmeyen kısımlar kırpılır)
        let chunk = 60usize;
        let mut i0 = 0;
        while i0 < tr.n {
            let i1 = (i0 + chunk).min(tr.n);
            let r = i0..i1;
            let mut road = MeshData::new();
            strip(&mut road, tr, -tr.half - 0.5, tr.half + 0.5, 0.0, 6.0, 6.0, WHITE, |i| r.contains(&i));
            add(gfx, &road, m_road, &mut draws);

            // kenar ve orta şeritleri
            let mut lines = MeshData::new();
            let e = tr.half - 0.35;
            strip(&mut lines, tr, -e - 0.12, -e + 0.12, 0.012, 1.0, 1.0, WHITE, |i| r.contains(&i));
            strip(&mut lines, tr, e - 0.12, e + 0.12, 0.012, 1.0, 1.0, WHITE, |i| r.contains(&i));
            strip(&mut lines, tr, -0.1, 0.1, 0.012, 1.0, 1.0, WHITE, |i| r.contains(&i) && (i / 3) % 2 == 0);
            add(gfx, &lines, m_paint, &mut draws);

            // bordürler (kırmızı/beyaz, viraj bölgelerinde)
            let mut curb = MeshData::new();
            let red = rgb(196, 30, 34);
            let wht = rgb(238, 238, 236);
            for side in [-1.0f32, 1.0] {
                for col_i in 0..2 {
                    let col = if col_i == 0 { red } else { wht };
                    let (a, b) = if side > 0.0 { (tr.half, tr.half + 1.3) } else { (-tr.half - 1.3, -tr.half) };
                    strip(&mut curb, tr, a, b, 0.03, 1.0, 1.0, col, |i| r.contains(&i) && tr.curb[i] && (i % 2) == col_i);
                }
            }
            add(gfx, &curb, m_curb, &mut draws);

            // güvenlik alanı
            let mut run = MeshData::new();
            strip(&mut run, tr, tr.half + 0.5, tr.wall_dist + 0.6, -0.01, 5.0, 5.0, WHITE, |i| r.contains(&i));
            strip(&mut run, tr, -tr.wall_dist - 0.6, -tr.half - 0.5, -0.01, 5.0, 5.0, WHITE, |i| r.contains(&i));
            add(gfx, &run, m_runoff, &mut draws);

            // bariyerler: beton taban + çelik korkuluk
            let mut w = MeshData::new();
            let mut rail = MeshData::new();
            for side in [-1.0f32, 1.0] {
                let lat = side * tr.wall_dist;
                let mut part = MeshData::new();
                wall(&mut part, tr, lat, 0.0, 0.55, |i| if (i / 4) % 2 == 0 { rgb(222, 222, 218) } else { rgb(200, 36, 40) });
                // yalnızca bu parçanın quad'larını al
                let per = 4usize;
                let sel = |src: &MeshData, dst: &mut MeshData| {
                    for i in r.clone() {
                        let b = (i * per) as u32;
                        let base = dst.vertices.len() as u32;
                        for k in 0..4 {
                            dst.vertices.push(src.vertices[(b + k) as usize]);
                        }
                        let ix = &src.indices[i * 6..i * 6 + 6];
                        dst.indices.extend(ix.iter().map(|x| x - b + base));
                    }
                };
                sel(&part, &mut w);
                let mut top = MeshData::new();
                wall(&mut top, tr, lat + side * 0.02, 0.62, 0.95, |_| WHITE);
                sel(&top, &mut rail);
            }
            add(gfx, &w, m_wall, &mut draws);
            add(gfx, &rail, m_rail, &mut draws);
            i0 = i1;
        }

        // ---- start çizgisi (dama) + kapı
        {
            let mut chk = MeshData::new();
            let (x0, z0, _) = tr.point_at(0, 0.0);
            let (tx, tz) = (tr.tx[0], tr.tz[0]);
            let right = Vec3::new(-tz, 0.0, tx);
            let fwd = Vec3::new(tx, 0.0, tz);
            let c = Vec3::new(x0, 0.015, z0);
            let cells = (tr.width / 1.0) as i32;
            for a in 0..cells {
                for b in 0..2 {
                    let col = if (a + b) % 2 == 0 { rgb(20, 20, 22) } else { rgb(240, 240, 240) };
                    let l0 = -tr.half + a as f32 * tr.width / cells as f32;
                    let l1 = l0 + tr.width / cells as f32;
                    let f0 = b as f32 * 0.9 - 0.9;
                    let f1 = f0 + 0.9;
                    let p = |l: f32, f: f32| c + right * l + fwd * f;
                    let uv = [Vec2::ZERO; 4];
                    let base = chk.vertices.len() as u32;
                    for q in [p(l0, f0), p(l1, f0), p(l1, f1), p(l0, f1)] {
                        chk.vertices.push(Vertex::new(q, Vec3::Y, uv[0], col));
                    }
                    chk.indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
                }
            }
            add(gfx, &chk, m_curb, &mut draws);

            // kapı: iki direk + kiriş (yerel uzayda kurulup döndürülür)
            let mut g = MeshData::new();
            let dark = rgb(34, 36, 42);
            let w = tr.wall_dist + 0.6;
            g.add_box(Vec3::new(w, 3.6, 0.0), Vec3::new(0.35, 3.6, 0.35), dark);
            g.add_box(Vec3::new(-w, 3.6, 0.0), Vec3::new(0.35, 3.6, 0.35), dark);
            g.add_box(Vec3::new(0.0, 7.4, 0.0), Vec3::new(w + 0.35, 0.7, 0.45), dark);
            let rot = Mat4::from_translation(Vec3::new(x0, 0.0, z0)) * Mat4::from_rotation_y(tx.atan2(tz));
            for v in g.vertices.iter_mut() {
                v.pos = rot.transform_point3(Vec3::from(v.pos)).to_array();
                v.nor = rot.transform_vector3(Vec3::from(v.nor)).to_array();
            }
            add(gfx, &g, m_wall, &mut draws);
            for k in 0..5 {
                let mut l = MeshData::new();
                l.add_box(Vec3::new((k as f32 - 2.0) * 1.4, 7.4, -0.47), Vec3::new(0.35, 0.35, 0.03), WHITE);
                l.add_box(Vec3::new((k as f32 - 2.0) * 1.4, 7.4, 0.47), Vec3::new(0.35, 0.35, 0.03), WHITE);
                for v in l.vertices.iter_mut() {
                    v.pos = rot.transform_point3(Vec3::from(v.pos)).to_array();
                    v.nor = rot.transform_vector3(Vec3::from(v.nor)).to_array();
                }
                start_lights.push(gfx.create_mesh(&l));
            }
            let _ = m_glow;
        }

        // ---- zemin (pistin kapsadığı alan + pay), parçalara bölünmüş
        let (mut minx, mut maxx, mut minz, mut maxz) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
        for i in 0..tr.n {
            minx = minx.min(tr.x[i]);
            maxx = maxx.max(tr.x[i]);
            minz = minz.min(tr.z[i]);
            maxz = maxz.max(tr.z[i]);
        }
        let pad = 900.0;
        let (gx0, gx1, gz0, gz1) = (minx - pad, maxx + pad, minz - pad, maxz + pad);
        let tile = 200.0;
        let mut gx = gx0;
        while gx < gx1 {
            let mut gz = gz0;
            while gz < gz1 {
                let mut m = MeshData::new();
                let (a, b) = (gx, (gx + tile).min(gx1));
                let (c, d) = (gz, (gz + tile).min(gz1));
                let s = 14.0;
                let p = |x: f32, z: f32| Vec3::new(x, -0.04, z);
                let uv = |x: f32, z: f32| Vec2::new(x / s, z / s);
                let base = m.vertices.len() as u32;
                for (x, z) in [(a, c), (b, c), (b, d), (a, d)] {
                    m.vertices.push(Vertex::new(p(x, z), Vec3::Y, uv(x, z), WHITE));
                }
                m.indices.extend_from_slice(&[base, base + 2, base + 1, base, base + 3, base + 2]);
                add(gfx, &m, m_ground, &mut draws);
                gz += tile;
            }
            gx += tile;
        }

        // ---- bitki örtüsü / kayalar (pist dışına, ızgara parçalarında)
        let mut cells: std::collections::HashMap<(i32, i32), MeshData> = std::collections::HashMap::new();
        let count = match theme {
            Theme::Forest => 5200,
            Theme::Snow => 3600,
            Theme::Desert => 700,
            _ => 900,
        };
        let mut placed = 0;
        let mut k = 0u32;
        while placed < count && k < count * 6 {
            k += 1;
            let i = (hash2(k as i32, 1, 91) * tr.n as f32) as usize % tr.n;
            let side = if hash2(k as i32, 2, 91) > 0.5 { 1.0 } else { -1.0 };
            let off = tr.wall_dist + 3.0 + hash2(k as i32, 3, 91).powf(1.6) * 140.0;
            let (x, z, _) = tr.point_at(i as isize, side * off);
            let info = tr.nearest(x, z, None);
            if info.lat.abs() < tr.wall_dist + 2.5 {
                continue;
            }
            // start kapısının yakınını boş bırak
            let (sx, sz, _) = tr.point_at(0, 0.0);
            if (x - sx).hypot(z - sz) < 30.0 {
                continue;
            }
            let key = ((x / 160.0).floor() as i32, (z / 160.0).floor() as i32);
            let m = cells.entry(key).or_default();
            let seed = hash2(k as i32, 4, 91);
            let p = Vec3::new(x, -0.04, z);
            match theme {
                Theme::Forest | Theme::Snow => add_pine(m, p, 9.0 + seed * 11.0, hash2(k as i32, 5, 91)),
                Theme::Desert => add_cactus_or_rock(m, p, 1.5 + seed * 5.0, theme),
                _ => {
                    if seed > 0.4 {
                        add_pine(m, p, 7.0 + seed * 6.0, hash2(k as i32, 5, 91))
                    } else {
                        add_cactus_or_rock(m, p, 1.0 + seed * 2.0, theme)
                    }
                }
            }
            placed += 1;
        }
        for (_, m) in cells {
            add(gfx, &m, m_veg, &mut draws);
        }
        let m_off = gfx.create_material(&MaterialDesc { base: [0.12, 0.02, 0.02, 1.0], rough: 0.3, ..Default::default() });
        let m_red = gfx.create_material(&MaterialDesc { base: [1.0, 0.1, 0.08, 1.0], emissive: [9.0, 0.5, 0.3], ..Default::default() });
        Self { draws, lights: start_lights, m_off: Some(m_off), m_red: Some(m_red) }
    }

    /// lit: yanan başlangıç ışığı sayısı (0..5)
    pub fn draw(&self, frame: &mut Frame, lit: u32) {
        for &(mesh, mat) in &self.draws {
            frame.draw(mesh, mat, Mat4::IDENTITY);
        }
        if let (Some(off), Some(red)) = (self.m_off, self.m_red) {
            for (k, &m) in self.lights.iter().enumerate() {
                frame.draw(m, if (k as u32) < lit { red } else { off }, Mat4::IDENTITY);
            }
        }
    }
}

/// tema + gün saati → ışık ve gökyüzü
pub fn environment(theme: Theme, tod: Tod) -> Environment {
    let mut e = Environment::default();
    match tod {
        Tod::Day => {
            e.sun_dir = Vec3::new(0.45, 0.72, 0.35).normalize();
            e.sun_color = Vec3::new(3.3, 3.1, 2.8);
        }
        Tod::Sunset => {
            e.sun_dir = Vec3::new(0.7, 0.2, 0.45).normalize();
            e.sun_color = Vec3::new(3.4, 2.1, 1.2);
            e.sky_top = Vec3::new(0.2, 0.26, 0.5);
            e.sky_horizon = Vec3::new(1.0, 0.62, 0.38);
            e.fog_color = Vec3::new(0.86, 0.6, 0.45);
            e.ambient = 0.7;
            e.bloom = 0.8;
        }
        Tod::Night => {
            e.sun_dir = Vec3::new(-0.3, 0.6, 0.4).normalize();
            e.sun_color = Vec3::new(0.5, 0.58, 0.8);
            e.sky_top = Vec3::new(0.01, 0.015, 0.04);
            e.sky_horizon = Vec3::new(0.06, 0.07, 0.13);
            e.fog_color = Vec3::new(0.05, 0.06, 0.1);
            e.ground = Vec3::new(0.04, 0.04, 0.05);
            e.ambient = 0.55;
            e.exposure = 1.25;
            e.bloom = 1.1;
            e.clouds = 0.3;
        }
    }
    match theme {
        Theme::Forest => {
            e.fog_density = 0.0016;
            e.ground = Vec3::new(0.16, 0.22, 0.1);
        }
        Theme::Desert => {
            e.fog_density = 0.0009;
            e.fog_color = Vec3::new(0.9, 0.8, 0.66);
            e.ground = Vec3::new(0.5, 0.38, 0.26);
            e.saturation = 1.05;
        }
        Theme::Snow => {
            e.fog_density = 0.0022;
            e.fog_color = Vec3::new(0.82, 0.86, 0.92);
            e.ground = Vec3::new(0.7, 0.72, 0.76);
            e.exposure = 0.9;
        }
        _ => {}
    }
    e
}
