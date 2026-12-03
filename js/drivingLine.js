// ============================================================
//  APEX RACING — akıllı sürüş çizgisi.
//  Her karede arabanın o anki konumu ve burnunun baktığı yönden başlayıp
//  ideal yarış çizgisine yumuşakça bağlanan bir rota planlar; öndeki araçların
//  etrafından dolanır. Renk, fren mesafesine göre hesaplanır:
//  yeşil = gaz, sarı = gazı bırak / hazırlan, kırmızı = şimdi fren.
// ============================================================
import * as THREE from 'three';

const GREEN = [0.15, 1.0, 0.45], YELLOW = [1.0, 0.82, 0.1], RED = [1.0, 0.12, 0.12];
const GAP = 4.2;        // oklar arası mesafe (m)
const COUNT = 64;       // görünen ok sayısı (≈ 270 m)

export class DrivingLine {
  constructor(track, spec, wet) {
    this.track = track;
    const N = track.N;
    // hız profili: viraj sınır hızı + geriye doğru frenleme kısıtı (iki tur)
    const muG = 9.81 * 1.3 * (spec.mu || 1) * (wet ? 0.8 : 1);
    this.decel = 9.0 * (wet ? 0.8 : 1);
    const v = new Float32Array(N);
    for (let i = 0; i < N; i++) v[i] = Math.min(spec.unlimited ? 160 : 95, Math.sqrt(muG / (Math.abs(track.curv[i]) + 1e-5)));
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        const nx = v[(i + 1) % N];
        const lim = Math.sqrt(nx * nx + 2 * this.decel * track.step);
        if (lim < v[i]) v[i] = lim;
      }
    }
    this.vprof = v;

    const pos = new Float32Array(COUNT * 12 * 3);
    const col = new Float32Array(COUNT * 12 * 4);
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(pos, 3); this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(col, 4); this.colAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('color', this.colAttr);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.lat = new Float32Array(COUNT + 1);
    this.smoothOff = 0;
    this.advice = 0; // 0 gaz, 1 bırak, 2 fren (HUD için)
  }

  // pist boyunca s (m) noktasındaki değerler (doğrusal ara değer)
  sample(s, out) {
    const T = this.track, N = T.N;
    const f = s / T.step;
    const i0 = ((Math.floor(f) % N) + N) % N, i1 = (i0 + 1) % N, t = f - Math.floor(f);
    out.x = T.x[i0] + (T.x[i1] - T.x[i0]) * t;
    out.z = T.z[i0] + (T.z[i1] - T.z[i0]) * t;
    let tx = T.tx[i0] + (T.tx[i1] - T.tx[i0]) * t, tz = T.tz[i0] + (T.tz[i1] - T.tz[i0]) * t;
    const l = Math.hypot(tx, tz) || 1; out.tx = tx / l; out.tz = tz / l;
    out.line = (T.line[i0] + (T.line[i1] - T.line[i0]) * t) * 0.85;
    out.v = this.vprof[i0] + (this.vprof[i1] - this.vprof[i0]) * t;
    out.i = i0;
    return out;
  }

  // veh: oyuncu aracı; others: diğer araçlar; mode: 'full' | 'brake' | 'off'
  update(veh, others, mode, visible, dt = 1 / 60) {
    this.mesh.visible = !!visible && mode !== 'off';
    const info = veh && veh.trackInfo;
    if (!this.mesh.visible || !info) { this.advice = 0; return; }
    const T = this.track, half = T.half - 1.2;
    const speed = veh.speed;
    const s0 = info.i * T.step + info.along;
    const p = this._p || (this._p = {});
    this.sample(s0, p);
    // arabanın yönü → çizginin başlangıç eğimi
    const fx = 2 * (veh.quat.x * veh.quat.z + veh.quat.w * veh.quat.y), fz = 1 - 2 * (veh.quat.x * veh.quat.x + veh.quat.y * veh.quat.y);
    const fl = Math.hypot(fx, fz) || 1;
    const slope0 = Math.max(-0.45, Math.min(0.45, (fx * -p.tz + fz * p.tx) / fl));
    const e0 = Math.max(-T.half - 2, Math.min(T.half + 2, info.lat)) - p.line;
    const Lc = 22 + speed * 1.15; // ideal çizgiye bağlanma mesafesi

    // trafik: öndeki en yakın aracı bul, yanından geçecek tarafı seç
    let avoid = null;
    if (others) {
      let best = 90;
      for (const o of others) {
        if (o === veh || !o.trackInfo) continue;
        let ds = o.trackInfo.i * T.step + o.trackInfo.along - s0;
        if (ds < -T.length / 2) ds += T.length; else if (ds > T.length / 2) ds -= T.length;
        if (ds < 4 || ds > best) continue;
        const closing = speed - o.speed;
        if (closing < 1 && ds > 15) continue;
        best = ds; avoid = { ds, lat: o.trackInfo.lat };
      }
    }
    let offTgt = 0;
    if (avoid) {
      const pa = this.sample(s0 + avoid.ds, this._q || (this._q = {}));
      const t = Math.min(1, avoid.ds / Lc);
      const myLatThere = pa.line + e0 * (1 - t * t * (3 - 2 * t));
      if (Math.abs(myLatThere - avoid.lat) < 2.8) {
        const roomR = half - avoid.lat, roomL = half + avoid.lat;
        let side = myLatThere >= avoid.lat ? 1 : -1;
        if ((side > 0 ? roomR : roomL) < 2.9) side = -side;
        const want = Math.max(-half, Math.min(half, avoid.lat + side * 3.1));
        offTgt = want - myLatThere;
        this.avoidS = avoid.ds;
      }
    }
    // kaçınma ofseti yumuşak açılıp kapanır (çizgi titremez)
    this.smoothOff += (offTgt - this.smoothOff) * Math.min(1, dt * 3);

    const pos = this.posAttr.array, col = this.colAttr.array;
    const w = 0.9, len = 1.6, th = 0.55, y = 0.035;
    const decel = this.decel;
    const startS = Math.ceil((s0 + 3) / GAP) * GAP; // dünyaya sabit adımlar: oklar kaymaz
    let adv = 0;
    for (let c = 0; c < COUNT; c++) {
      const s = startS + c * GAP, d = s - s0;
      const q = this.sample(s, p);
      // Hermite: başlangıçta arabanın konumu + yönü, Lc sonra ideal çizgi
      const t = Math.min(1, d / Lc);
      const h00 = 1 - t * t * (3 - 2 * t), h10 = t * (1 - t) * (1 - t);
      let lat = q.line + e0 * h00 + slope0 * Lc * h10;
      if (this.smoothOff && this.avoidS) {
        const a = this.avoidS;
        const k = d < a ? Math.max(0, Math.min(1, (d - Math.max(2, a - 32)) / Math.min(30, a - 2))) : Math.max(0, 1 - (d - a - 6) / 18);
        lat += this.smoothOff * (k * k * (3 - 2 * k));
      }
      lat = Math.max(-half - 0.6, Math.min(half + 0.6, lat));
      const rx = -q.tz, rz = q.tx, tx = q.tx, tz = q.tz;
      const cx = q.x + rx * lat, cz = q.z + rz * lat;
      // renk: buraya kadar mevcut hızla gelince gereken yavaşlama
      const need = speed > q.v ? (speed * speed - q.v * q.v) / (2 * Math.max(1, d)) : 0;
      let rgb, al;
      if (need > decel * 0.62 || speed > q.v * 1.04 && d < 14) { rgb = RED; al = 0.95; adv = Math.max(adv, d < 60 ? 2 : 0); }
      else if (need > decel * 0.3) { const k = Math.min(1, (need / decel - 0.3) / 0.32); rgb = [YELLOW[0], YELLOW[1] * (1 - k * 0.45), YELLOW[2]]; al = 0.85; if (d < 70) adv = Math.max(adv, 1); }
      else { rgb = GREEN; al = mode === 'brake' ? 0 : 0.62; }
      const fade = Math.min(1, (d - 2) / 8) * Math.min(1, (COUNT - c) / 14);
      al *= Math.max(0, fade);
      const P = (f, sd) => [cx + tx * f + rx * sd, y, cz + tz * f + rz * sd];
      const tip = P(len * 0.5, 0), tipB = P(len * 0.5 - th, 0);
      const L = P(-len * 0.5, -w), LB = P(-len * 0.5 - th, -w);
      const R = P(-len * 0.5, w), RB = P(-len * 0.5 - th, w);
      const tris = [L, tip, tipB, L, tipB, LB, tip, R, RB, tip, RB, tipB];
      for (let k = 0; k < 12; k++) {
        const o = (c * 12 + k) * 3, v3 = tris[k];
        pos[o] = v3[0]; pos[o + 1] = v3[1]; pos[o + 2] = v3[2];
        const j = (c * 12 + k) * 4;
        col[j] = rgb[0]; col[j + 1] = rgb[1]; col[j + 2] = rgb[2]; col[j + 3] = al;
      }
    }
    this.advice = adv;
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
