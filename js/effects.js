// ============================================================
//  APEX DRIFT — parçacıklar: duman, kıvılcım, fren izleri
// ============================================================
import * as THREE from 'three';
import * as TX from './textures.js';

export class Particles {
  constructor(max, opts) {
    this.max = max;
    this.opts = opts;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.data = new Float32Array(max * 4); // boyut, alfa, dönüş, renkKatsayı
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grow = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('pdata', new THREE.BufferAttribute(this.data, 4));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        map: { value: opts.map }, uColor: { value: new THREE.Color(opts.color || 0xffffff) },
        uScale: { value: 600 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 },
      },
      vertexShader: `
        attribute vec4 pdata; varying float vA; varying float vRot; varying float vK; varying float vFog;
        uniform float uScale; uniform float fogDensity;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = pdata.x * uScale / max(0.5, -mv.z);
          vA = pdata.y; vRot = pdata.z; vK = pdata.w;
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
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -1000;
  }
  spawn(x, y, z, vx, vy, vz, size, life, grow = 1, k = 1) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.grow[i] = grow;
    this.data[i * 4] = size; this.data[i * 4 + 1] = 0; this.data[i * 4 + 2] = Math.random() * 6.28; this.data[i * 4 + 3] = k;
  }
  update(dt, scene) {
    const o = this.opts;
    if (scene && scene.fog) { this.mat.uniforms.fogColor.value.copy(scene.fog.color); this.mat.uniforms.fogDensity.value = scene.fog.density || 0; }
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.data[i * 4 + 1] !== 0) { this.data[i * 4 + 1] = 0; this.pos[i * 3 + 1] = -1000; } continue; }
      this.life[i] -= dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      const j = i * 3;
      this.vel[j + 1] += (o.gravity || 0) * dt;
      const drag = 1 - (o.drag || 0) * dt;
      this.vel[j] *= drag; this.vel[j + 1] *= drag; this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 0.05 && o.gravity < 0) { this.pos[j + 1] = 0.05; this.vel[j + 1] *= -0.3; }
      this.data[i * 4] += this.grow[i] * dt;
      this.data[i * 4 + 1] = (o.fadeIn ? Math.min(1, t * 8) : 1) * (1 - t) * (o.alpha || 1);
      this.data[i * 4 + 2] += dt * 0.5;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.pdata.needsUpdate = true;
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
        this.dirty = true;
      }
    }
    if (a <= 0.02) { this.last.delete(id); return; }
    this.last.set(id, { x, z, L, R: Rr, a });
  }
  break(id) { this.last.delete(id); }
  update() {
    if (!this.dirty) return;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.alpha.needsUpdate = true;
    this.dirty = false;
  }
  clear() { for (let i = 0; i < this.pos.length; i += 3) this.pos[i + 1] = -100; this.dirty = true; this.last.clear(); }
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
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3); this.d = new Float32Array(max * 2); this.c = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max); this.size = new Float32Array(max); this.grav = new Float32Array(max); this.drag = new Float32Array(max);
    for (let i = 0; i < max; i++) this.p[i * 3 + 1] = -1000;
    this.aP = new THREE.InstancedBufferAttribute(this.p, 3); this.aV = new THREE.InstancedBufferAttribute(this.v, 3);
    this.aD = new THREE.InstancedBufferAttribute(this.d, 2); this.aC = new THREE.InstancedBufferAttribute(this.c, 3);
    for (const a of [this.aP, this.aV, this.aD, this.aC]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aP); g.setAttribute('iVel', this.aV); g.setAttribute('iData', this.aD); g.setAttribute('iCol', this.aC);
    g.instanceCount = max;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uStretch: { value: opts.stretch || 0.05 }, uRes: { value: new THREE.Vector2(1920, 1080) }, uScale: { value: 600 }, uBoost: { value: opts.boost || 2.5 } },
      vertexShader: `
        attribute vec2 corner; attribute vec3 iPos; attribute vec3 iVel; attribute vec2 iData; attribute vec3 iCol;
        uniform float uStretch, uScale; uniform vec2 uRes;
        varying float vA; varying vec2 vUv; varying vec3 vCol;
        void main(){
          vec4 h = projectionMatrix * modelViewMatrix * vec4(iPos, 1.0);
          vec4 t = projectionMatrix * modelViewMatrix * vec4(iPos - iVel * uStretch, 1.0);
          if (h.w < 0.05 || t.w < 0.05 || iData.y <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; return; }
          vec2 hs = h.xy / h.w, ts = t.xy / t.w;
          vec2 dd = (hs - ts) * uRes; float L = length(dd);
          vec2 dir = L > 0.001 ? dd / L : vec2(0.0, 1.0); vec2 n = vec2(-dir.y, dir.x);
          vec4 p = mix(t, h, corner.y);
          float wpx = max(1.2, iData.x * uScale / p.w);
          p.xy += (n * corner.x + dir * (corner.y * 2.0 - 1.0)) * wpx * 2.0 / uRes * p.w;
          gl_Position = p;
          vA = iData.y; vUv = vec2(corner.x * 0.5 + 0.5, corner.y); vCol = iCol;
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
    this.cursor = 0; this.alive = 0;
  }
  spawn(x, y, z, vx, vy, vz, size, life, color, grav = -12, drag = 0.4) {
    const i = this.cursor; this.cursor = (this.cursor + 1) % this.max;
    const j = i * 3;
    this.p[j] = x; this.p[j + 1] = y; this.p[j + 2] = z; this.v[j] = vx; this.v[j + 1] = vy; this.v[j + 2] = vz;
    this.c[j] = color.r; this.c[j + 1] = color.g; this.c[j + 2] = color.b;
    this.life[i] = life; this.maxLife[i] = life; this.size[i] = size; this.grav[i] = grav; this.drag[i] = drag;
    this.d[i * 2] = size; this.d[i * 2 + 1] = 1;
    this.dirty = true;
  }
  update(dt) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.d[i * 2 + 1] !== 0) { this.d[i * 2 + 1] = 0; any = true; } continue; }
      any = true;
      this.life[i] -= dt;
      const j = i * 3, k = 1 - this.drag[i] * dt;
      this.v[j + 1] += this.grav[i] * dt;
      this.v[j] *= k; this.v[j + 1] *= k; this.v[j + 2] *= k;
      this.p[j] += this.v[j] * dt; this.p[j + 1] += this.v[j + 1] * dt; this.p[j + 2] += this.v[j + 2] * dt;
      if (this.p[j + 1] < 0.03 && this.v[j + 1] < 0) { this.p[j + 1] = 0.03; this.v[j + 1] *= -0.35; this.v[j] *= 0.6; this.v[j + 2] *= 0.6; }
      const t = this.life[i] / this.maxLife[i];
      this.d[i * 2 + 1] = t < 0.3 ? t / 0.3 : 1;
      this.d[i * 2] = this.size[i] * (0.5 + 0.5 * t);
    }
    if (any || this.dirty) { this.aP.needsUpdate = true; this.aV.needsUpdate = true; this.aD.needsUpdate = true; this.aC.needsUpdate = true; this.dirty = false; }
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
    this.pointSystems = [this.smoke, this.sparks, this.dust, this.spray, this.esmoke, this.fire, this.nfire, this.splash];
    scene.add(...this.pointSystems.map(p => p.points), this.streaks.mesh, this.debris.mesh, this.confetti.mesh, this.skids.mesh);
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
      if (onRoad && slip > 6.5 && Math.random() < (lo ? 0.2 : 0.6)) {
        const k = Math.min(1, (slip - 6.5) / 12);
        this.smoke.spawn(wp.x + (Math.random() - 0.5) * 0.3, 0.25, wp.z + (Math.random() - 0.5) * 0.3,
          vx * 0.15 + (Math.random() - 0.5) * 1.5, 0.6 + Math.random() * 0.8, vz * 0.15 + (Math.random() - 0.5) * 1.5,
          0.6 + k * 0.9, 1.8 + k * 2.6, 1.8 + k * 2.8, 0.9 + Math.random() * 0.2);
      }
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
    for (let i = 0; i < 4; i++) this.smoke.spawn(p.x, p.y + 0.3, p.z, (Math.random() - 0.5) * 2, 0.5 + Math.random(), (Math.random() - 0.5) * 2, 0.8, 1.2, 2.5, 0.7);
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
  update(dt) {
    this.time += dt;
    for (const p of this.pointSystems) p.update(dt, this.scene);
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
    this.scene.remove(...this.pointSystems.map(p => p.points), this.streaks.mesh, this.debris.mesh, this.confetti.mesh, this.skids.mesh);
  }
}
