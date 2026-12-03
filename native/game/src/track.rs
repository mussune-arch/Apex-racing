// ============================================================
//  Apex Racing — pist geometrisi ve sorgular (js/track.js karşılığı)
//  Sağ vektör: (-tz, tx). Pozitif lateral = sağ.
// ============================================================
use crate::data::{Shape, Theme, TrackDef};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SurfKind {
    Asphalt,
    Curb,
    Concrete,
    Grass,
    Sand,
    Snow,
}

#[derive(Clone, Copy, Debug)]
pub struct Surface {
    pub kind: SurfKind,
    pub mu: f32,
    pub roll: f32,
    pub bump: f32,
}

pub const fn surf(kind: SurfKind) -> Surface {
    match kind {
        SurfKind::Asphalt => Surface { kind, mu: 1.0, roll: 0.012, bump: 0.0 },
        SurfKind::Curb => Surface { kind, mu: 0.93, roll: 0.015, bump: 0.25 },
        SurfKind::Concrete => Surface { kind, mu: 0.88, roll: 0.014, bump: 0.02 },
        SurfKind::Grass => Surface { kind, mu: 0.55, roll: 0.06, bump: 0.08 },
        SurfKind::Sand => Surface { kind, mu: 0.5, roll: 0.12, bump: 0.06 },
        SurfKind::Snow => Surface { kind, mu: 0.38, roll: 0.07, bump: 0.05 },
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct TrackInfo {
    pub i: usize,
    pub lat: f32,
    pub along: f32,
    pub d: f32,
}

pub struct WallHit {
    pub pen: f32,
    pub nx: f32,
    pub nz: f32,
}

pub struct Track {
    pub theme: Theme,
    pub width: f32,
    pub half: f32,
    pub runoff: f32,
    pub wall_dist: f32,
    pub n: usize,
    pub length: f32,
    pub step: f32,
    pub x: Vec<f32>,
    pub z: Vec<f32>,
    pub tx: Vec<f32>,
    pub tz: Vec<f32>,
    pub curv: Vec<f32>,
    pub curb: Vec<bool>,
    pub line: Vec<f32>,
}

fn fillet_path(pts: &[[f32; 2]], radius: &[f32]) -> Vec<[f32; 2]> {
    let n = pts.len();
    let mut out: Vec<[f32; 2]> = Vec::new();
    for i in 0..n {
        let a = pts[(i + n - 1) % n];
        let p = pts[i];
        let b = pts[(i + 1) % n];
        let (mut d1x, mut d1z) = (p[0] - a[0], p[1] - a[1]);
        let l1 = d1x.hypot(d1z);
        d1x /= l1;
        d1z /= l1;
        let (mut d2x, mut d2z) = (b[0] - p[0], b[1] - p[1]);
        let l2 = d2x.hypot(d2z);
        d2x /= l2;
        d2z /= l2;
        let cos_t = (d1x * d2x + d1z * d2z).clamp(-1.0, 1.0);
        let theta = cos_t.acos();
        let mut r = radius[i];
        let mut t = r * (theta / 2.0).tan();
        let t_max = l1.min(l2) * 0.45;
        if t > t_max {
            t = t_max;
            r = t / (theta / 2.0).tan();
        }
        if theta < 1e-3 {
            out.push(p);
            continue;
        }
        let s = [p[0] - d1x * t, p[1] - d1z * t];
        let e = [p[0] + d2x * t, p[1] + d2z * t];
        let cross = d1x * d2z - d1z * d2x;
        let (nx, nz) = if cross > 0.0 { (-d1z, d1x) } else { (d1z, -d1x) };
        let c = [s[0] + nx * r, s[1] + nz * r];
        let a0 = (s[1] - c[1]).atan2(s[0] - c[0]);
        let a1 = (e[1] - c[1]).atan2(e[0] - c[0]);
        let mut da = a1 - a0;
        while da > std::f32::consts::PI {
            da -= std::f32::consts::TAU;
        }
        while da < -std::f32::consts::PI {
            da += std::f32::consts::TAU;
        }
        let steps = ((da.abs() * r / 1.0).ceil() as usize).max(4);
        for k in 0..=steps {
            let an = a0 + da * k as f32 / steps as f32;
            out.push([c[0] + an.cos() * r, c[1] + an.sin() * r]);
        }
    }
    let mut dense = Vec::new();
    for i in 0..out.len() {
        let a = out[i];
        let b = out[(i + 1) % out.len()];
        let l = (b[0] - a[0]).hypot(b[1] - a[1]);
        let k = ((l / 0.5).ceil() as usize).max(1);
        for j in 0..k {
            let t = j as f32 / k as f32;
            dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    dense
}

impl Track {
    pub fn new(def: &TrackDef) -> Self {
        let raw: Vec<[f32; 2]> = match &def.shape {
            Shape::Points(p, r) => fillet_path(p, r),
            Shape::Harmonic(rr, sx, sz, h) => (0..6000)
                .map(|i| {
                    let a = -(i as f32) / 6000.0 * std::f32::consts::TAU;
                    let mut r = 1.0;
                    for hh in h.iter() {
                        r += hh[1] * (hh[0] * a + hh[2]).sin();
                    }
                    [a.cos() * r * rr * sx, a.sin() * r * rr * sz]
                })
                .collect(),
        };
        let m = raw.len();
        let mut cum = vec![0.0f32; m + 1];
        for i in 1..=m {
            let a = raw[i - 1];
            let b = raw[i % m];
            cum[i] = cum[i - 1] + (b[0] - a[0]).hypot(b[1] - a[1]);
        }
        let total = cum[m];
        let n = (total / 2.0).round() as usize;
        let step = total / n as f32;
        let mut x = vec![0.0; n];
        let mut z = vec![0.0; n];
        let mut j = 0;
        for i in 0..n {
            let d = i as f32 * step;
            while cum[j + 1] < d {
                j += 1;
            }
            let t = (d - cum[j]) / (cum[j + 1] - cum[j]);
            let a = raw[j];
            let b = raw[(j + 1) % m];
            x[i] = a[0] + (b[0] - a[0]) * t;
            z[i] = a[1] + (b[1] - a[1]) * t;
        }
        let mut tx = vec![0.0; n];
        let mut tz = vec![0.0; n];
        for i in 0..n {
            let p = (i + n - 1) % n;
            let q = (i + 1) % n;
            let (dx, dz) = (x[q] - x[p], z[q] - z[p]);
            let l = dx.hypot(dz);
            tx[i] = dx / l;
            tz[i] = dz / l;
        }
        let mut curv = vec![0.0; n];
        for i in 0..n {
            let p = (i + n - 2) % n;
            let q = (i + 2) % n;
            let c = tx[p] * tz[q] - tz[p] * tx[q];
            curv[i] = c.clamp(-1.0, 1.0).asin() / (4.0 * step);
        }
        // başlangıç: en uzun düzlüğün ortası (+60 m)
        let win = (160.0 / step).round() as isize;
        let (mut best, mut best_score) = (0usize, -1.0f32);
        let mut i = 0;
        while i < n {
            let mut sc = 0.0;
            let mut k = -win;
            while k <= win {
                sc += curv[((i as isize + k).rem_euclid(n as isize)) as usize].abs();
                k += 2;
            }
            let score = 1.0 / (sc + 1e-4);
            if score > best_score {
                best_score = score;
                best = i;
            }
            i += 2;
        }
        let shift = (best + (60.0 / step).round() as usize) % n;
        let rot = |v: &Vec<f32>| -> Vec<f32> { (0..n).map(|i| v[(i + shift) % n]).collect() };
        let (x, z, tx, tz, curv) = (rot(&x), rot(&z), rot(&tx), rot(&tz), rot(&curv));
        let mut curb = vec![false; n];
        for i in 0..n {
            let mut mm: f32 = 0.0;
            for k in -6isize..=6 {
                mm = mm.max(curv[((i as isize + k).rem_euclid(n as isize)) as usize].abs());
            }
            curb[i] = mm > 1.0 / 140.0;
        }
        let half = def.width / 2.0;
        let mut line = vec![0.0; n];
        for i in 0..n {
            let (mut s, mut w) = (0.0, 0.0);
            for k in -25isize..=25 {
                let ww = 1.0 - k.abs() as f32 / 26.0;
                s += curv[((i as isize + k).rem_euclid(n as isize)) as usize] * ww;
                w += ww;
            }
            s /= w;
            line[i] = (s * 90.0).clamp(-1.0, 1.0) * (half - 2.2);
        }
        Self { theme: def.theme, width: def.width, half, runoff: def.runoff, wall_dist: half + def.runoff + 1.2, n, length: total, step, x, z, tx, tz, curv, curb, line }
    }

    pub fn wrap(&self, i: isize) -> usize {
        i.rem_euclid(self.n as isize) as usize
    }

    pub fn nearest(&self, px: f32, pz: f32, hint: Option<usize>) -> TrackInfo {
        let n = self.n;
        let mut best: Option<usize> = None;
        let mut bd = f32::MAX;
        if let Some(h) = hint {
            for k in -14isize..=14 {
                let i = self.wrap(h as isize + k);
                let (dx, dz) = (px - self.x[i], pz - self.z[i]);
                let d = dx * dx + dz * dz;
                if d < bd {
                    bd = d;
                    best = Some(i);
                }
            }
            if bd > 60.0 * 60.0 {
                best = None;
            }
        }
        let best = match best {
            Some(b) => b,
            None => {
                let mut b = 0;
                bd = f32::MAX;
                for i in 0..n {
                    let (dx, dz) = (px - self.x[i], pz - self.z[i]);
                    let d = dx * dx + dz * dz;
                    if d < bd {
                        bd = d;
                        b = i;
                    }
                }
                b
            }
        };
        let (dx, dz) = (px - self.x[best], pz - self.z[best]);
        let along = dx * self.tx[best] + dz * self.tz[best];
        TrackInfo { i: best, lat: dx * -self.tz[best] + dz * self.tx[best], along, d: best as f32 * self.step + along }
    }

    pub fn surface_at(&self, x: f32, z: f32, info: Option<&TrackInfo>) -> Surface {
        let (lat, i) = match info {
            Some(inf) => ((x - self.x[inf.i]) * -self.tz[inf.i] + (z - self.z[inf.i]) * self.tx[inf.i], Some(inf.i)),
            None => (self.nearest(x, z, None).lat, None),
        };
        let a = lat.abs();
        if a <= self.half {
            return surf(SurfKind::Asphalt);
        }
        if a <= self.half + 1.3 && i.map(|i| self.curb[i]).unwrap_or(false) {
            return surf(SurfKind::Curb);
        }
        if a <= self.half + 0.5 {
            return surf(SurfKind::Asphalt);
        }
        match self.theme {
            Theme::Industrial | Theme::City | Theme::Tokyo | Theme::Monaco => surf(SurfKind::Concrete),
            Theme::Desert => surf(SurfKind::Sand),
            Theme::Snow => surf(SurfKind::Snow),
            Theme::Forest => surf(SurfKind::Grass),
        }
    }

    pub fn wall_hit(&self, x: f32, z: f32, hint: Option<usize>) -> Option<WallHit> {
        let r = self.nearest(x, z, hint);
        let a = r.lat.abs();
        if a < self.wall_dist {
            return None;
        }
        let s = r.lat.signum();
        Some(WallHit { pen: a - self.wall_dist, nx: self.tz[r.i] * s, nz: -self.tx[r.i] * s })
    }

    /// (x, z, yön açısı)
    pub fn point_at(&self, i: isize, lat: f32) -> (f32, f32, f32) {
        let i = self.wrap(i);
        (self.x[i] - self.tz[i] * lat, self.z[i] + self.tx[i] * lat, self.tx[i].atan2(self.tz[i]))
    }
}
