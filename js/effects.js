// ============================================================
//  APEX DRIFT — parçacıklar: duman, kıvılcım, fren izleri
// ============================================================
import * as THREE from 'three';
import * as TX from './textures.js';
import { TireSmoke } from './smoke.js';

// ------------------------------------------------------------
//  GPU parçacıkları: hareket tamamen vertex shader'da analitik hesaplanır.
//  CPU her karede binlerce parçacığı dolaşmaz; sadece yeni doğanları yazar
//  ve yalnızca değişen aralığı GPU'ya yükler.
// ------------------------------------------------------------
class DirtyRange {
  constructor() { this.lo = Infinity; this.hi = -1; }
  mark(i) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  flush(attrs, itemSizes) {
    if (this.hi < 0) return;
    for (let k = 0; k < attrs.length; k++) { const a = attrs[k], n = itemSizes[k]; a.clearUpdateRanges(); a.addUpdateRange(this.lo * n, (this.hi - this.lo + 1) * n); a.needsUpdate = true; }
    this.lo = Infinity; this.hi = -1;
  }
}

export class Particles {
  constructor(max, opts) {
    this.max = max;
    this.opts = opts;
    const g = new THREE.BufferGeometry();
    this.a0 = new Float32Array(max * 4); // x y z doğumZamanı
    this.a1 = new Float32Array(max * 4); // vx vy vz ömür
    this.a2 = new Float32Array(max * 4); // boyut büyüme dönüş renkKatsayı
    for (let i = 0; i < max; i++) { this.a0[i * 4 + 3] = -1e6; this.a1[i * 4 + 3] = 0.001; }
    this.A0 = new THREE.BufferAttribute(this.a0, 4); this.A1 = new THREE.BufferAttribute(this.a1, 4); this.A2 = new THREE.BufferAttribute(this.a2, 4);
    for (const a of [this.A0, this.A1, this.A2]) a.setUsage(THREE.DynamicDrawUsage);
    // konum özniteliği three'nin sınır kutusu/çizim sayısı için (sabit)
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('a0', this.A0); g.setAttribute('a1', this.A1); g.setAttribute('a2', this.A2);
    this.geo = g;
    this.dirty = new DirtyRange();
    this.time = 0;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        map: { value: opts.map }, uColor: { value: new THREE.Color(opts.color || 0xffffff) },
        uScale: { value: 600 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 },
        uTime: { value: 0 }, uDrag: { value: opts.drag || 0 }, uGrav: { value: opts.gravity || 0 }, uAlpha: { value: opts.alpha || 1 }, uFadeIn: { value: opts.fadeIn ? 1 : 0 },
      },
      vertexShader: `
        attribute vec4 a0; attribute vec4 a1; attribute vec4 a2;
        varying float vA; varying float vRot; varying float vK; varying float vFog;
        uniform float uScale, fogDensity, uTime, uDrag, uGrav, uAlpha, uFadeIn;
        void main(){
          float age = uTime - a0.w, life = a1.w;
          if (age < 0.0 || age >= life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; vRot = 0.0; vK = 0.0; vFog = 0.0; return; }
          float u = age / life;
          float e = uDrag > 0.0 ? (1.0 - exp(-uDrag * age)) / uDrag : age;
          vec3 p = a0.xyz + a1.xyz * e;
          p.y += uDrag > 0.0 ? uGrav / uDrag * (age - e) : 0.5 * uGrav * age * age;
          if (uGrav < 0.0) p.y = max(p.y, 0.05);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (a2.x + a2.y * age) * uScale / max(0.5, -mv.z);
          vA = (uFadeIn > 0.5 ? min(1.0, u * 8.0) : 1.0) * (1.0 - u) * uAlpha;
          vRot = a2.z + age * 0.5; vK = a2.w;
          float d = -mv.z; vFog = 1.0 - exp(-fogDensity * fogDensity * d * d);
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec3 uColor; uniform vec3 fogColor;
        varying float vA; varying float vRot; varying float vK; varying float vFog;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float s = sin(vRot), co = cos(vRot);
          vec2 uv = vec2(c.x * co - c.y * s, c.x * s + c.y * co) + 0.5;
          vec4 t = texture2D(map, uv);
          vec3 col = uColor * vK;
          col = mix(col, fogColor, vFog);
          gl_FragColor = vec4(col * t.rgb, t.a * vA);
          if (gl_FragColor.a < 0.003) discard;
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.cursor = 0;
  }
  spawn(x, y, z, vx, vy, vz, size, life, grow = 1, k = 1) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    const j = i * 4;
    this.a0[j] = x; this.a0[j + 1] = y; this.a0[j + 2] = z; this.a0[j + 3] = this.time;
    this.a1[j] = vx; this.a1[j + 1] = vy; this.a1[j + 2] = vz; this.a1[j + 3] = Math.max(0.001, life);
    this.a2[j] = size; this.a2[j + 1] = grow; this.a2[j + 2] = Math.random() * 6.28; this.a2[j + 3] = k;
    this.dirty.mark(i);
  }
  clear() { for (let i = 0; i < this.max; i++) this.a0[i * 4 + 3] = -1e6; this.dirty.mark(0); this.dirty.mark(this.max - 1); }
  update(dt, scene) {
    this.time += dt;
    const u = this.mat.uniforms;
    u.uTime.value = this.time;
    if (scene && scene.fog) { u.fogColor.value.copy(scene.fog.color); u.fogDensity.value = scene.fog.density || 0; }
    this.dirty.flush([this.A0, this.A1, this.A2], [4, 4, 4]);
  }
}

// Fren / drift izleri: halka tamponlu şerit
export class Skidmarks {
  constructor(max = 4000) {
    this.max = max;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 4 * 3);
    this.alpha = new Float32Array(max * 4);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) { const v = i * 4; idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6); }
    for (let i = 0; i < this.pos.length; i += 3) this.pos[i + 1] = -100;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `attribute float alpha; varying float vA; varying vec3 vW; void main(){ vA = alpha; vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying float vA; varying vec3 vW; float h(vec2 p){ return fract(sin(dot(floor(p), vec2(12.9898,78.233))) * 43758.5453); } void main(){ float n = 0.75 + 0.25 * h(vW.xz * 14.0); gl_FragColor = vec4(0.02,0.02,0.022, vA * 0.72 * n); }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.cursor = 0;
    this.last = new Map();
    this.range = new DirtyRange();
    for (const a of [g.attributes.position, g.attributes.alpha]) a.setUsage(THREE.DynamicDrawUsage);
  }
  add(id, x, z, dirx, dirz, width, a) {
    const prev = this.last.get(id);
    const rx = -dirz * width / 2, rz = dirx * width / 2;
    const L = [x - rx, z - rz], Rr = [x + rx, z + rz];
    if (prev && a > 0.02) {
      const dx = x - prev.x, dz = z - prev.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < 0.09) return; // en az ~0.3 m
      if (d2 < 9) {
        const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
        const p = this.pos, v = i * 12, y = 0.022;
        p[v] = prev.L[0]; p[v + 1] = y; p[v + 2] = prev.L[1];
        p[v + 3] = prev.R[0]; p[v + 4] = y; p[v + 5] = prev.R[1];
        p[v + 6] = L[0]; p[v + 7] = y; p[v + 8] = L[1];
        p[v + 9] = Rr[0]; p[v + 10] = y; p[v + 11] = Rr[1];
        const al = this.alpha; al[i * 4] = prev.a; al[i * 4 + 1] = prev.a; al[i * 4 + 2] = a; al[i * 4 + 3] = a;
        this.range.mark(i);
      }
    }
    if (a <= 0.02) { this.last.delete(id); return; }
    this.last.set(id, { x, z, L, R: Rr, a });
  }
  break(id) { this.last.delete(id); }
  update() {
    const ga = this.mesh.geometry.attributes;
    this.range.flush([ga.position, ga.alpha], [12, 4]);
  }
  clear() { for (let i = 0; i < this.pos.length; i += 3) this.pos[i + 1] = -100; this.range.mark(0); this.range.mark(this.max - 1); this.last.clear(); }
}

// ------------------------------------------------------------
//  Hıza hizalı ışık çizgileri (kıvılcım, havai fişek): örneklenmiş dörtgenler
// ------------------------------------------------------------
export class Streaks {
  constructor(max, opts = {}) {
    this.max = max; this.opts = opts;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('corner', new THREE.Float32BufferAttribute([-1, 0, 1, 0, -1, 1, 1, 1], 2));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.p = new Float32Array(max * 4); // x y z doğum
    this.v = new Float32Array(max * 4); // vx vy vz ömür
    this.d = new Float32Array(max * 4); // boyut yerçekimi sürtünme -
    this.c = new Float32Array(max * 3);
    for (let i = 0; i < max; i++) { this.p[i * 4 + 3] = -1e6; this.v[i * 4 + 3] = 0.001; }
    this.aP = new THREE.InstancedBufferAttribute(this.p, 4); this.aV = new THREE.InstancedBufferAttribute(this.v, 4);
    this.aD = new THREE.InstancedBufferAttribute(this.d, 4); this.aC = new THREE.InstancedBufferAttribute(this.c, 3);
    for (const a of [this.aP, this.aV, this.aD, this.aC]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aP); g.setAttribute('iVel', this.aV); g.setAttribute('iData', this.aD); g.setAttribute('iCol', this.aC);
    g.instanceCount = max;
    this.geo = g;
    this.range = new DirtyRange();
    this.time = 0;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uStretch: { value: opts.stretch || 0.05 }, uRes: { value: new THREE.Vector2(1920, 1080) }, uScale: { value: 600 }, uBoost: { value: opts.boost || 2.5 }, uTime: { value: 0 } },
      vertexShader: `
        attribute vec2 corner; attribute vec4 iPos; attribute vec4 iVel; attribute vec4 iData; attribute vec3 iCol;
        uniform float uStretch, uScale, uTime; uniform vec2 uRes;
        varying float vA; varying vec2 vUv; varying vec3 vCol;
        void main(){
          float age = uTime - iPos.w, life = iVel.w;
          if (age < 0.0 || age >= life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vUv = vec2(0.0); vCol = vec3(0.0); return; }
          float g = iData.y, k = max(0.001, iData.z);
          float ek = exp(-k * age), e = (1.0 - ek) / k;
          vec3 pos = iPos.xyz + iVel.xyz * e; pos.y += g / k * (age - e);
          vec3 vel = iVel.xyz * ek; vel.y += g / k * (1.0 - ek);
          if (pos.y < 0.03) { pos.y = 0.03; vel.y = 0.0; vel.xz *= 0.6; }
          float t = 1.0 - age / life;
          float alpha = t < 0.3 ? t / 0.3 : 1.0;
          float size = iData.x * (0.5 + 0.5 * t);
          vec4 h = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          vec4 tl = projectionMatrix * modelViewMatrix * vec4(pos - vel * uStretch, 1.0);
          if (h.w < 0.05 || tl.w < 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vUv = vec2(0.0); vCol = vec3(0.0); return; }
          vec2 hs = h.xy / h.w, ts = tl.xy / tl.w;
          vec2 dd = (hs - ts) * uRes; float L = length(dd);
          vec2 dir = L > 0.001 ? dd / L : vec2(0.0, 1.0); vec2 n = vec2(-dir.y, dir.x);
          vec4 p = mix(tl, h, corner.y);
          float wpx = max(1.2, size * uScale / p.w);
          p.xy += (n * corner.x + dir * (corner.y * 2.0 - 1.0)) * wpx * 2.0 / uRes * p.w;
          gl_Position = p;
          vA = alpha; vUv = vec2(corner.x * 0.5 + 0.5, corner.y); vCol = iCol;
        }`,
      fragmentShader: `
        uniform float uBoost; varying float vA; varying vec2 vUv; varying vec3 vCol;
        void main(){
          float cx = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float a = pow(cx, 1.6) * vA * (0.35 + 0.65 * vUv.y);
          vec3 col = mix(vCol, vec3(1.0, 0.97, 0.88), pow(cx, 5.0) * 0.8);
          gl_FragColor = vec4(col * a * uBoost, a);
          if (a < 0.003) discard;
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    this.cursor = 0;
  }
  spawn(x, y, z, vx, vy, vz, size, life, color, grav = -12, drag = 0.4) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    const j = i * 4;
    this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z; this.p[j + 3] = this.time;
    this.v[j] = vx; this.v[j + 1] = vy; this.v[j + 2] = vz; this.v[j + 3] = Math.max(0.001, life);
    this.d[j] = size; this.d[j + 1] = grav; this.d[j + 2] = drag;
    this.c[i * 3] = color.r; this.c[i * 3 + 1] = color.g; this.c[i * 3 + 2] = color.b;
    this.range.mark(i);
  }
  clear() { for (let i = 0; i < this.max; i++) this.p[i * 4 + 3] = -1e6; this.range.mark(0); this.range.mark(this.max - 1); }
  update(dt) {
    this.time += dt; this.mat.uniforms.uTime.value = this.time;
    this.range.flush([this.aP, this.aV, this.aD, this.aC], [4, 4, 4, 3]);
  }
}

// ------------------------------------------------------------
//  Enkaz parçaları: dönerek seken küçük kutular (boya, plastik, cam, çim, çakıl)
// ------------------------------------------------------------
export class Debris {
  constructor(max = 260) {
    this.max = max;
    const geo = new THREE.BoxGeometry(1, 0.25, 0.7);
    this.mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.castShadow = false;
    this.items = Array.from({ length: max }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: 0.1, rest: false }));
    this.cursor = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3();
    const c = new THREE.Color(0x000000);
    for (let i = 0; i < max; i++) { this._m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this._m); this.mesh.setColorAt(i, c); }
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  spawn(p, v, size, color, life = 3) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    const it = this.items[i];
    it.life = life; it.max = life; it.p.copy(p); it.v.copy(v); it.s = size; it.rest = false;
    it.q.setFromEuler(this._e.set(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    it.w.set((Math.random() - 0.5) * 22, (Math.random() - 0.5) * 22, (Math.random() - 0.5) * 22);
    this.mesh.setColorAt(i, color);
    this.mesh.instanceColor.needsUpdate = true;
    this.active = true;
  }
  update(dt) {
    if (!this.active) return;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (it.life <= 0) continue;
      any = true;
      it.life -= dt;
      if (!it.rest) {
        it.v.y -= 9.81 * dt;
        it.v.multiplyScalar(1 - 0.25 * dt);
        it.p.addScaledVector(it.v, dt);
        const half = it.s * 0.13;
        if (it.p.y < half) {
          it.p.y = half;
          if (it.v.y < -1) { it.v.y *= -0.32; it.v.x *= 0.55; it.v.z *= 0.55; it.w.multiplyScalar(0.5); }
          else { it.v.set(it.v.x * 0.9, 0, it.v.z * 0.9); if (it.v.lengthSq() < 0.05) it.rest = true; }
        }
        this._q.setFromEuler(this._e.set(it.w.x * dt, it.w.y * dt, it.w.z * dt));
        it.q.multiply(this._q);
      }
      const k = Math.min(1, it.life / 0.6) * it.s;
      this._m.compose(it.p, it.q, this._s.set(k, k, k));
      this.mesh.setMatrixAt(i, this._m);
      if (it.life <= 0) { this._m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this._m); }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!any) this.active = false;
  }
}

// ------------------------------------------------------------
//  Konfeti: bitiş çizgisinde dönen kâğıt parçaları
// ------------------------------------------------------------
export class Confetti {
  constructor(max = 900) {
    this.max = max;
    const geo = new THREE.PlaneGeometry(0.09, 0.05);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3, emissive: 0x222222 }), max);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.items = Array.from({ length: max }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), a: 0, b: 0, wa: 0, wb: 0, ph: 0 }));
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(1, 1, 1);
    const pal = [0xff3b5c, 0xffd23f, 0x3bceac, 0x4d7cff, 0xffffff, 0xff8c42, 0xb46cff];
    const c = new THREE.Color();
    for (let i = 0; i < max; i++) { this._m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this._m); this.mesh.setColorAt(i, c.setHex(pal[i % pal.length])); }
    this.cursor = 0; this.active = false;
  }
  burst(center, n = 400, spread = 8, height = 7) {
    for (let k = 0; k < n; k++) {
      const it = this.items[this.cursor]; this.cursor = (this.cursor + 1) % this.max;
      it.life = 5 + Math.random() * 4;
      it.p.set(center.x + (Math.random() - 0.5) * spread, center.y + height * (0.6 + Math.random() * 0.6), center.z + (Math.random() - 0.5) * spread);
      it.v.set((Math.random() - 0.5) * 5, 2 + Math.random() * 5, (Math.random() - 0.5) * 5);
      it.a = Math.random() * 6; it.b = Math.random() * 6; it.wa = 4 + Math.random() * 10; it.wb = 3 + Math.random() * 8; it.ph = Math.random() * 6;
    }
    this.active = true;
  }
  update(dt, t) {
    if (!this.active) return;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      const it = this.items[i];
      if (it.life <= 0) continue;
      any = true; it.life -= dt;
      it.v.y = Math.max(-1.1, it.v.y - 6 * dt);
      it.v.x *= 1 - dt * 1.5; it.v.z *= 1 - dt * 1.5;
      it.p.x += (it.v.x + Math.sin(t * 2 + it.ph) * 0.6) * dt; it.p.y += it.v.y * dt; it.p.z += (it.v.z + Math.cos(t * 1.7 + it.ph) * 0.6) * dt;
      if (it.p.y < 0.02) { it.p.y = 0.02; it.v.set(0, 0, 0); it.wa = 0; it.wb = 0; }
      it.a += it.wa * dt; it.b += it.wb * dt;
      this._q.setFromEuler(this._e.set(it.a, it.b, it.a * 0.5));
      const k = Math.min(1, it.life / 1.0);
      this._m.compose(it.p, this._q, this._s.set(k, k, k));
      this.mesh.setMatrixAt(i, this._m);
      if (it.life <= 0) { this._m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this._m); }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!any) this.active = false;
  }
}

const _c = new THREE.Color(), _p = new THREE.Vector3(), _pv = new THREE.Vector3();
const SPARK = new THREE.Color(1.0, 0.55, 0.16), HOT = new THREE.Color(1.0, 0.78, 0.4);

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.smoke = new Particles(1600, { map: TX.smoke(), color: 0xdddddd, drag: 1.1, gravity: 0.5, alpha: 0.55, fadeIn: true });
    this.sparks = new Particles(400, { map: TX.stars(), color: 0xffb040, additive: true, drag: 0.5, gravity: -14, alpha: 1 });
    this.dust = new Particles(700, { map: TX.smoke(), color: 0x9a8060, drag: 1.5, gravity: 0.3, alpha: 0.6, fadeIn: true });
    this.spray = new Particles(1200, { map: TX.smoke(), color: 0xc8d0da, drag: 2.2, gravity: -1.5, alpha: 0.32, fadeIn: true });
    this.esmoke = new Particles(400, { map: TX.smoke(), color: 0x2a2a2a, drag: 0.8, gravity: 1.4, alpha: 0.55, fadeIn: true });
    this.fire = new Particles(300, { map: TX.smoke(), color: 0xff7a22, additive: true, drag: 3, gravity: 1.2, alpha: 1 });
    this.nfire = new Particles(300, { map: TX.smoke(), color: 0x4f8dff, additive: true, drag: 3, gravity: 0.4, alpha: 0.9 });
    this.splash = new Particles(500, { map: TX.stars(), color: 0xdfe8f2, drag: 1, gravity: -9, alpha: 0.55 });
    this.streaks = new Streaks(900);
    this.debris = new Debris(260);
    this.confetti = new Confetti(900);
    this.skids = new Skidmarks(5000);
    this.tsmoke = new TireSmoke(900);
    this.pointSystems = [this.smoke, this.sparks, this.dust, this.spray, this.esmoke, this.fire, this.nfire, this.splash];
    scene.add(...this.pointSystems.map(p => p.points), this.streaks.mesh, this.debris.mesh, this.confetti.mesh, this.skids.mesh, this.tsmoke.mesh);
    this.smokeTint = 1;
    this.time = 0;
  }
  setTheme(th) {
    this.theme = th;
    if (th === 'snow') this.dustBase = 0xf0f4f8;
    else if (th === 'desert') this.dustBase = 0xc49066;
    else if (th === 'forest') this.dustBase = 0x7d6a4c;
  }
  setTint(tod) {
    this.smokeTint = tod === 'night' ? 0.35 : tod === 'sunset' ? 0.8 : 1;
    this.night = tod === 'night';
    this.smoke.mat.uniforms.uColor.value.setScalar(0.85 * this.smokeTint);
    this.dust.mat.uniforms.uColor.value.set(this.dustBase || 0x9a8060).multiplyScalar(this.theme === 'snow' ? 1 : this.smokeTint);
    this.splash.mat.uniforms.uColor.value.set(0xdfe8f2).multiplyScalar(this.night ? 0.4 : 1);
  }
  setScale(scale, w, h) {
    for (const p of this.pointSystems) p.mat.uniforms.uScale.value = scale;
    this.streaks.mat.uniforms.uScale.value = scale;
    this.streaks.mat.uniforms.uRes.value.set(w, h);
  }
  // her araç için tekerlek efektleri
  vehicle(id, veh, dt, quality, wet) {
    const s = veh.spec;
    const lo = quality === 'low';
    for (let i = 0; i < 4; i++) {
      const w = veh.wheels[i];
      const key = id * 4 + i;
      const wp = w.worldPos;
      if (!w.contact || w.Fz < 300) { this.skids.break(key); continue; }
      const slip = w.slipVel;
      const onRoad = w.surface === 'asphalt' || w.surface === 'curb' || w.surface === 'concrete';
      // fren izi
      const a = onRoad ? Math.min(1, Math.max(0, (slip - 3.5) / 8)) : (veh.speed > 3 && !wet ? 0.25 : 0);
      const vx = veh.vel.x, vz = veh.vel.z, vl = Math.hypot(vx, vz) || 1;
      this.skids.add(key, wp.x, wp.z, vx / vl, vz / vl, s.tireW * 0.9, a);
      // duman
      if (onRoad && slip > 5.5 && !(wet && slip < 12)) {
        const k = Math.min(1, (slip - 5.5) / 13) * (wet ? 0.5 : 1);
        this.tsmoke.emit(key, wp, veh.vel, k, dt, quality);
      } else this.tsmoke.acc.delete(key);
      if (wet && onRoad && veh.speed > 7 && Math.random() < Math.min(0.9, veh.speed / 40) * (lo ? 0.3 : 1) * (w.front ? 0.35 : 1)) {
        this.spray.spawn(wp.x + (Math.random() - 0.5) * 0.3, 0.15, wp.z + (Math.random() - 0.5) * 0.3,
          vx * 0.55 + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.5, vz * 0.55 + (Math.random() - 0.5) * 2, 0.5, 0.6 + Math.random() * 0.4, 2.5 + veh.speed * 0.06, 1);
        // tekerlekten kopan damlacık çizgileri
        if (!lo && !w.front && Math.random() < 0.3) this.streaks.spawn(wp.x, 0.25, wp.z, vx * 0.6 + (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2.5, vz * 0.6 + (Math.random() - 0.5) * 3, 0.018, 0.45, _c.setRGB(0.25, 0.28, 0.32), -9.8, 0.8);
      }
      if (!onRoad && veh.speed > 4 && Math.random() < 0.5) {
        this.dust.spawn(wp.x, 0.2, wp.z, vx * 0.2 + (Math.random() - 0.5) * 2, 0.8 + Math.random(), vz * 0.2 + (Math.random() - 0.5) * 2, 0.8, 1.6, 2.2);
        // çim/çakıl parçaları savrulur
        if (!lo && veh.speed > 8 && Math.random() < 0.25) {
          const grass = w.surface === 'grass';
          const col = grass ? _c.setHSL(0.26 + Math.random() * 0.05, 0.45, 0.22 + Math.random() * 0.1) : this.theme === 'snow' ? _c.setHex(0xf4f8fc) : _c.setHSL(0.08, 0.25, 0.3 + Math.random() * 0.2);
          this.debris.spawn(_p.set(wp.x, 0.15, wp.z), _pv.set(-vx * 0.15 + (Math.random() - 0.5) * 3, 2 + Math.random() * 3, -vz * 0.15 + (Math.random() - 0.5) * 3).addScaledVector(veh.vel, 0.35), 0.06 + Math.random() * 0.06, col, 1.4);
        }
      }
    }
  }
  engineSmoke(root, veh) {
    const p = new THREE.Vector3(0, 0.3, veh.spec.L * 0.32).applyQuaternion(veh.quat).add(veh.pos);
    this.esmoke.spawn(p.x, p.y, p.z, veh.vel.x * 0.3 + (Math.random() - 0.5), 1 + Math.random(), veh.vel.z * 0.3 + (Math.random() - 0.5), 0.5, 2 + Math.random(), 1.5, 1);
  }
  // metal sürtünmesi / çarpma: hıza hizalı kıvılcımlar
  sparkBurst(p, n = 20, speed = 8, vel) {
    const bx = vel ? vel.x * 0.5 : 0, bz = vel ? vel.z * 0.5 : 0;
    for (let i = 0; i < n; i++) {
      const c = Math.random() < 0.3 ? HOT : SPARK;
      this.streaks.spawn(p.x, p.y + 0.15, p.z, bx + (Math.random() - 0.5) * speed, Math.random() * speed * 0.55, bz + (Math.random() - 0.5) * speed, 0.03 + Math.random() * 0.03, 0.3 + Math.random() * 0.6, c, -11, 0.6);
    }
    for (let i = 0; i < Math.min(6, n / 4); i++) this.sparks.spawn(p.x, p.y + 0.2, p.z, (Math.random() - 0.5) * 2, Math.random() * 2, (Math.random() - 0.5) * 2, 0.35, 0.12, 2);
  }
  // çarpışma enkazı (boya rengi + siyah plastik + cam)
  impactDebris(p, strength, paint, vel) {
    const n = Math.min(14, Math.floor(strength * 0.9));
    const pc = new THREE.Color(paint || '#888');
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      const col = r < 0.55 ? pc : r < 0.85 ? _c.setHex(0x151515) : _c.setHex(0xaad4ee);
      this.debris.spawn(_p.set(p.x + (Math.random() - 0.5) * 0.6, p.y + 0.3, p.z + (Math.random() - 0.5) * 0.6),
        _pv.set((Math.random() - 0.5) * 6, 2 + Math.random() * 4, (Math.random() - 0.5) * 6).addScaledVector(vel || _pv.set(0, 0, 0), 0.4), 0.08 + Math.random() * 0.14, col, 4 + Math.random() * 3);
    }
    // toz bulutu
    this.tsmoke.puff(p, Math.min(6, 2 + Math.floor(strength * 0.3)), 0.7);
  }
  // egzoz patlaması: ateş topu + kıvılcım
  backfire(p, dir, big = 1) {
    const dx = dir ? dir.x : 0, dz = dir ? dir.z : 0;
    for (let i = 0; i < 3 + big * 2; i++) this.fire.spawn(p.x, p.y, p.z, dx * (2 + Math.random() * 3) + (Math.random() - 0.5), Math.random() * 0.6, dz * (2 + Math.random() * 3) + (Math.random() - 0.5), 0.22 + Math.random() * 0.18 * big, 0.08 + Math.random() * 0.08, 2.5, 1);
    for (let i = 0; i < 3 * big; i++) this.streaks.spawn(p.x, p.y, p.z, dx * 6 + (Math.random() - 0.5) * 3, Math.random() * 1.5, dz * 6 + (Math.random() - 0.5) * 3, 0.012, 0.15 + Math.random() * 0.2, HOT, -6, 1);
  }
  nitroTrail(p, dir, vel) {
    for (let i = 0; i < 2; i++) this.nfire.spawn(p.x, p.y, p.z, vel.x * 0.85 + dir.x * 4 + (Math.random() - 0.5), (Math.random() - 0.5) * 0.4, vel.z * 0.85 + dir.z * 4 + (Math.random() - 0.5), 0.2 + Math.random() * 0.1, 0.12 + Math.random() * 0.06, 1.5, 1);
  }
  // yağmur damlası sıçramaları (kamera çevresinde)
  rainSplash(center, dt, rate) {
    const n = Math.floor(rate * dt + Math.random());
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = 1 + Math.pow(Math.random(), 0.7) * 22;
      const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
      for (let k = 0; k < 2; k++) this.splash.spawn(x, 0.03, z, (Math.random() - 0.5) * 1.2, 0.8 + Math.random() * 0.9, (Math.random() - 0.5) * 1.2, 0.045, 0.22, 0, 1);
    }
  }
  // bitiş kutlaması: konfeti + (gece) havai fişek
  celebrate(pos, night) {
    this.confetti.burst(pos, 500, 10, 8);
    this.fireworks = { pos: pos.clone(), t: 0, n: night ? 12 : 5, next: 0.2 };
  }
  firework(c) {
    const col = _c.setHSL(Math.random(), 0.9, 0.6);
    const n = 70;
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.283, s = Math.sqrt(1 - u * u), sp = 9 + Math.random() * 3;
      this.streaks.spawn(c.x, c.y, c.z, Math.cos(a) * s * sp, u * sp, Math.sin(a) * s * sp, 0.05, 1.4 + Math.random() * 0.6, col, -3, 1.4);
    }
    this.sparks.spawn(c.x, c.y, c.z, 0, 0, 0, 6, 0.25, 0);
  }
  // yükleme sırasında her efekt türünden birer tane üret (shader'lar derlensin)
  warmup(pos) {
    const p = _p.set(pos.x, pos.y + 0.5, pos.z), v = _pv.set(0, 0, 0);
    for (const ps of this.pointSystems) ps.spawn(p.x, p.y, p.z, 0, 0, 0, 0.3, 1, 0, 1);
    this.streaks.spawn(p.x, p.y, p.z, 1, 1, 1, 0.03, 1, HOT);
    this.debris.spawn(p, v, 0.1, HOT, 1);
    this.confetti.burst(p, 4, 1, 1);
    this.tsmoke.puff(p, 2, 0.5);
    this.debris.update(0.001); this.confetti.update(0.001, 0); this.tsmoke.update(0.001, this.camera, this.scene);
  }
  clearAll() {
    for (const ps of this.pointSystems) ps.clear();
    this.streaks.clear();
    for (const it of this.debris.items) it.life = Math.min(it.life, 0.0001);
    for (const it of this.confetti.items) it.life = Math.min(it.life, 0.0001);
    this.debris.active = true; this.confetti.active = true;
    this.debris.update(0.001); this.confetti.update(0.001, 0);
    this.tsmoke.clear();
  }
  update(dt) {
    this.time += dt;
    for (const p of this.pointSystems) p.update(dt, this.scene);
    this.tsmoke.update(dt, this.camera, this.scene);
    this.streaks.update(dt); this.debris.update(dt); this.confetti.update(dt, this.time); this.skids.update();
    const F = this.fireworks;
    if (F && F.n > 0) {
      F.t += dt;
      if (F.t >= F.next) {
        F.next = F.t + 0.35 + Math.random() * 0.6; F.n--;
        this.firework(_p.set(F.pos.x + (Math.random() - 0.5) * 50, 28 + Math.random() * 22, F.pos.z + (Math.random() - 0.5) * 50));
        this.onFirework && this.onFirework();
      }
    }
  }
  dispose() {
    this.scene.remove(...this.pointSystems.map(p => p.points), this.streaks.mesh, this.debris.mesh, this.confetti.mesh, this.skids.mesh, this.tsmoke.mesh);
    this.tsmoke.dispose();
  }
}
