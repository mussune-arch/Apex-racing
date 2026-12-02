// ============================================================
//  APEX RACING — sürüş çizgisi: yolda ideal çizgiyi gösteren oklar.
//  Renk oyuncunun o anki hızına göre değişir:
//  yeşil = gaz, sarı = dikkat / gazı bırak, kırmızı = fren.
// ============================================================
import * as THREE from 'three';

const GREEN = [0.15, 1.0, 0.45], YELLOW = [1.0, 0.82, 0.1], RED = [1.0, 0.12, 0.12];
const SPACING = 2;      // her kaç pist noktasında bir ok (≈ 4 m)
const AHEAD = 125;      // kaç ok ileriye kadar görünür (≈ 250 m)

export class DrivingLine {
  constructor(track, spec, wet) {
    this.track = track;
    const N = track.N;
    // hız profili: viraj sınır hızı + geriye doğru frenleme kısıtı (iki tur)
    const muG = 9.81 * 1.3 * (spec.mu || 1) * (wet ? 0.8 : 1);
    const decel = 9.0 * (wet ? 0.8 : 1);
    const v = new Float32Array(N);
    for (let i = 0; i < N; i++) v[i] = Math.min(95, Math.sqrt(muG / (Math.abs(track.curv[i]) + 1e-5)));
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        const nx = v[(i + 1) % N];
        const lim = Math.sqrt(nx * nx + 2 * decel * track.step);
        if (lim < v[i]) v[i] = lim;
      }
    }
    this.vprof = v;

    // ok geometrisi (her ok 2 paralelkenardan oluşan bir "V")
    this.count = Math.floor(N / SPACING);
    const pos = new Float32Array(this.count * 12 * 3);
    const col = new Float32Array(this.count * 12 * 4);
    const w = 0.8, len = 1.5, th = 0.5, y = 0.035;
    for (let c = 0; c < this.count; c++) {
      const i = c * SPACING;
      const lat = track.line[i] * 0.85;
      const tx = track.tx[i], tz = track.tz[i];
      const rx = -tz, rz = tx; // yanal yön (pointAt ile aynı işaret)
      const cx = track.x[i] + rx * lat, cz = track.z[i] + rz * lat;
      const P = (f, s) => [cx + tx * f + rx * s, y, cz + tz * f + rz * s];
      // sol kol: uç (0,0) → arka sol (-len, -w); sağ kol simetrik
      const tip = P(len * 0.5, 0), tipB = P(len * 0.5 - th, 0);
      const L = P(-len * 0.5, -w), LB = P(-len * 0.5 - th, -w);
      const R = P(-len * 0.5, w), RB = P(-len * 0.5 - th, w);
      const tris = [L, tip, tipB, L, tipB, LB, tip, R, RB, tip, RB, tipB];
      for (let k = 0; k < 12; k++) pos.set(tris[k], (c * 12 + k) * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.colAttr = new THREE.BufferAttribute(col, 4);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('color', this.colAttr);
    g.computeBoundingSphere();
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.prev = null;
  }

  // mode: 'full' | 'brake' ; idx = oyuncunun pist indeksi; speed m/s
  update(idx, speed, mode, visible) {
    this.mesh.visible = !!visible && mode !== 'off';
    if (!this.mesh.visible || idx == null) return;
    const col = this.colAttr.array, n = this.count;
    const first = Math.floor(idx / SPACING);
    // önceki pencereyi sil
    if (this.prev != null) for (let k = -2; k <= AHEAD; k++) this.setCol(col, (this.prev + k + n) % n, 0, 0, 0, 0);
    for (let k = -1; k <= AHEAD; k++) {
      const c = (first + k + n) % n;
      const vp = this.vprof[(c * SPACING) % this.track.N];
      const r = speed / Math.max(1, vp);
      let rgb, a;
      if (r > 1.03) { rgb = RED; a = 0.95; }
      else if (r > 0.9) { const t = (r - 0.9) / 0.13; rgb = [YELLOW[0], YELLOW[1] * (1 - t * 0.5), YELLOW[2]]; a = 0.85; }
      else { if (mode === 'brake') continue; rgb = GREEN; a = 0.55; }
      // yakında ve uzakta yumuşak geçiş
      const fade = Math.min(1, (k + 2) / 4) * Math.min(1, (AHEAD - k) / 30);
      this.setCol(col, c, rgb[0], rgb[1], rgb[2], a * fade);
    }
    this.prev = first;
    this.colAttr.needsUpdate = true;
  }

  setCol(col, c, r, g, b, a) {
    const o = c * 12 * 4;
    for (let k = 0; k < 12; k++) { const j = o + k * 4; col[j] = r; col[j + 1] = g; col[j + 2] = b; col[j + 3] = a; }
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
