// ============================================================
//  APEX DRIFT — pist geometrisi ve sorgular
// ============================================================
// köşe noktalarından yuvarlatılmış kapalı yol (şehir sokakları)
export function filletPath(pts, radius) {
  const n = pts.length, out = [];
  const R = Array.isArray(radius) ? radius : pts.map(() => radius);
  for (let i = 0; i < n; i++) {
    const A = pts[(i - 1 + n) % n], P = pts[i], B = pts[(i + 1) % n];
    let d1x = P[0] - A[0], d1z = P[1] - A[1]; const l1 = Math.hypot(d1x, d1z); d1x /= l1; d1z /= l1;
    let d2x = B[0] - P[0], d2z = B[1] - P[1]; const l2 = Math.hypot(d2x, d2z); d2x /= l2; d2z /= l2;
    const cosT = Math.max(-1, Math.min(1, d1x * d2x + d1z * d2z));
    const theta = Math.acos(cosT);
    let r = R[i];
    let t = r * Math.tan(theta / 2);
    const tMax = Math.min(l1, l2) * 0.45;
    if (t > tMax) { t = tMax; r = t / Math.tan(theta / 2); }
    const S = [P[0] - d1x * t, P[1] - d1z * t], E = [P[0] + d2x * t, P[1] + d2z * t];
    // segment ortasından köşe başlangıcına doğru düz çizgi
    const prevE = out.length ? out[out.length - 1] : null;
    const cross = d1x * d2z - d1z * d2x;
    if (theta < 1e-3) { out.push(P.slice()); continue; }
    const nx = cross > 0 ? -d1z : d1z, nz = cross > 0 ? d1x : -d1x; // iç tarafa normal
    const C = [S[0] + nx * r, S[1] + nz * r];
    const a0 = Math.atan2(S[1] - C[1], S[0] - C[0]), a1 = Math.atan2(E[1] - C[1], E[0] - C[0]);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    const steps = Math.max(4, Math.ceil(Math.abs(da) * r / 1.0));
    for (let k = 0; k <= steps; k++) { const a = a0 + da * k / steps; out.push([C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]); }
  }
  // düz kısımları sık örnekle
  const dense = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i], b = out[(i + 1) % out.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.ceil(L / 0.5));
    for (let j = 0; j < k; j++) dense.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  return dense;
}

export class Track {
  constructor(def) {
    this.def = def;
    this.width = def.width;
    this.half = def.width / 2;
    this.runoff = def.runoff;
    this.wallDist = this.half + def.runoff + 1.2;
    let raw = [];
    if (def.pts) raw = filletPath(def.pts, def.fillet || 30);
    else {
      for (let i = 0; i < 6000; i++) {
        const a = -i / 6000 * Math.PI * 2; // saat yönünün tersine
        let r = 1;
        for (const [n, amp, ph] of def.h) r += amp * Math.sin(n * a + ph);
        raw.push([Math.cos(a) * r * def.R * def.sx, Math.sin(a) * r * def.R * def.sz]);
      }
    }
    const M = raw.length;
    // yay uzunluğuna göre yeniden örnekle (~2 m aralık)
    const cum = [0];
    for (let i = 1; i <= M; i++) {
      const a = raw[i - 1], b = raw[i % M];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[M];
    const N = Math.round(total / 2);
    this.N = N; this.length = total; this.step = total / N;
    this.x = new Float32Array(N); this.z = new Float32Array(N);
    this.tx = new Float32Array(N); this.tz = new Float32Array(N);
    this.curv = new Float32Array(N); this.dist = new Float32Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const d = i * this.step;
      while (cum[j + 1] < d) j++;
      const t = (d - cum[j]) / (cum[j + 1] - cum[j]);
      const a = raw[j], b = raw[(j + 1) % M];
      this.x[i] = a[0] + (b[0] - a[0]) * t;
      this.z[i] = a[1] + (b[1] - a[1]) * t;
      this.dist[i] = d;
    }
    // başlangıç noktasını en uzun düzlüğün ortasına kaydır
    for (let i = 0; i < N; i++) {
      const p = (i - 1 + N) % N, n = (i + 1) % N;
      let dx = this.x[n] - this.x[p], dz = this.z[n] - this.z[p];
      const l = Math.hypot(dx, dz); this.tx[i] = dx / l; this.tz[i] = dz / l;
    }
    for (let i = 0; i < N; i++) {
      const p = (i - 2 + N) % N, n = (i + 2) % N;
      const c = this.tx[p] * this.tz[n] - this.tz[p] * this.tx[n];
      const dt = Math.asin(Math.max(-1, Math.min(1, c)));
      this.curv[i] = dt / (4 * this.step);
    }
    let best = 0, bestScore = -1;
    const win = Math.round(160 / this.step);
    for (let i = 0; i < N; i += 2) {
      let sc = 0;
      for (let k = -win; k <= win; k += 2) sc += Math.abs(this.curv[(i + k + N) % N]);
      const score = 1 / (sc + 1e-4);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    const shift = (best + Math.round(60 / this.step)) % N;
    const rot = (arr) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = arr[(i + shift) % N]; return o; };
    this.x = rot(this.x); this.z = rot(this.z); this.tx = rot(this.tx); this.tz = rot(this.tz); this.curv = rot(this.curv);
    // sağ vektör: (-tz, tx)
    // viraj kenar taşları için mutlak eğrilik
    this.curbMask = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      let m = 0;
      for (let k = -6; k <= 6; k++) m = Math.max(m, Math.abs(this.curv[(i + k + N) % N]));
      this.curbMask[i] = m > 1 / 140 ? 1 : 0;
    }
    // AI hız profili
    this.maxSpeed = new Float32Array(N);
    this.bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < N; i++) {
      const b = this.bounds;
      b.minX = Math.min(b.minX, this.x[i]); b.maxX = Math.max(b.maxX, this.x[i]);
      b.minZ = Math.min(b.minZ, this.z[i]); b.maxZ = Math.max(b.maxZ, this.z[i]);
    }
    // yarış çizgisi ofseti (iç tarafa yanaş)
    this.line = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0, w = 0;
      for (let k = -25; k <= 25; k++) { const ww = 1 - Math.abs(k) / 26; s += this.curv[(i + k + N) % N] * ww; w += ww; }
      s /= w;
      // pozitif eğrilik = sağa dönüş → iç taraf sağ (pozitif lateral)
      this.line[i] = Math.max(-1, Math.min(1, s * 90)) * (this.half - 2.2);
    }
    this._res = { i: 0, lat: 0, along: 0, d: 0 };
  }

  wrap(i) { const N = this.N; return ((i % N) + N) % N; }

  // en yakın merkez noktası (ipucu indeksiyle hızlı arama)
  nearest(px, pz, hint, out) {
    const N = this.N;
    let best = -1, bd = Infinity;
    if (hint != null && hint >= 0) {
      for (let k = -14; k <= 14; k++) {
        const i = (hint + k + N) % N;
        const dx = px - this.x[i], dz = pz - this.z[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      if (bd > 60 * 60) best = -1;
    }
    if (best < 0) {
      bd = Infinity;
      for (let i = 0; i < N; i++) {
        const dx = px - this.x[i], dz = pz - this.z[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
    }
    const o = out || {};
    const dx = px - this.x[best], dz = pz - this.z[best];
    o.i = best;
    o.lat = dx * -this.tz[best] + dz * this.tx[best];
    o.along = dx * this.tx[best] + dz * this.tz[best];
    o.d = this.dist ? best * this.step + o.along : 0;
    return o;
  }

  surfaceAt(x, z, info) {
    let lat;
    if (info) {
      const i = info.i;
      lat = (x - this.x[i]) * -this.tz[i] + (z - this.z[i]) * this.tx[i];
    } else lat = this.nearest(x, z, null).lat;
    const a = Math.abs(lat);
    if (a <= this.half) return SURF.asphalt;
    if (a <= this.half + 1.3 && info && this.curbMask[info.i]) return SURF.curb;
    if (a <= this.half + 0.5) return SURF.asphalt;
    const th = this.def.theme;
    if (th === 'industrial' || th === 'city' || th === 'tokyo' || th === 'monaco') return SURF.concrete;
    if (th === 'desert') return SURF.sand;
    if (th === 'snow') return SURF.snow;
    return SURF.grass;
  }

  wallHit(x, z, hint) {
    const r = this.nearest(x, z, hint, this._res);
    const a = Math.abs(r.lat);
    if (a < this.wallDist) return null;
    const i = r.i, s = Math.sign(r.lat);
    // normal içeriye doğru
    return { pen: a - this.wallDist, nx: this.tz[i] * s, nz: -this.tx[i] * s };
  }

  pointAt(i, lat = 0) {
    i = this.wrap(Math.round(i));
    return { x: this.x[i] - this.tz[i] * lat, z: this.z[i] + this.tx[i] * lat, heading: Math.atan2(this.tx[i], this.tz[i]) };
  }
}

export const SURF = {
  asphalt: { type: 'asphalt', mu: 1.0, roll: 0.012, bump: 0 },
  curb: { type: 'curb', mu: 0.93, roll: 0.015, bump: 0.25 },
  concrete: { type: 'concrete', mu: 0.88, roll: 0.014, bump: 0.02 },
  grass: { type: 'grass', mu: 0.55, roll: 0.06, bump: 0.08 },
  sand: { type: 'sand', mu: 0.5, roll: 0.12, bump: 0.06 },
  snow: { type: 'snow', mu: 0.38, roll: 0.07, bump: 0.05 },
};
