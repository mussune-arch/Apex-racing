// ============================================================
//  APEX RACING — gerçekçi lastik dumanı
//  Kameraya dönük örneklenmiş (instanced) dörtgenler: nokta boyutu sınırı yok,
//  güneşle aydınlatılan (normal haritalı) dört farklı duman bulutu dokusu,
//  yere yumuşak geçiş, büyüyüp yükselen, türbülansla savrulan, uzaktan yakına sıralanan bulutlar.
// ============================================================
import * as THREE from 'three';

// ---- doku: 2x2 atlas, her hücrede farklı bir bulut. RG = normal, A = yoğunluk
function hash(x, y, s) { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, s) { let f = 0, a = 0.5, fr = 1; for (let o = 0; o < 5; o++) { f += a * vnoise(x * fr, y * fr, s + o * 13); fr *= 2.03; a *= 0.5; } return f; }

let atlas = null;
function smokeAtlas() {
  if (atlas) return atlas;
  const S = 256, W = S * 2, c = document.createElement('canvas'); c.width = c.height = W;
  const g = c.getContext('2d'), img = g.createImageData(W, W), D = img.data;
  const dens = new Float32Array(S * S);
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * S, oy = Math.floor(cell / 2) * S, seed = cell * 7.3 + 1;
    // birkaç alt kabarcıktan oluşan bulut silueti
    const blobs = [];
    const nb = 5 + cell;
    for (let k = 0; k < nb; k++) {
      const ang = hash(k, cell, 3) * Math.PI * 2, rr = 0.08 + hash(k, cell, 5) * 0.16;
      blobs.push([0.5 + Math.cos(ang) * rr, 0.5 + Math.sin(ang) * rr * 0.85, 0.2 + hash(k, cell, 9) * 0.12]);
    }
    blobs.push([0.5, 0.5, 0.3]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const wx = u + (fbm(u * 3, v * 3, seed) - 0.5) * 0.18, wy = v + (fbm(u * 3 + 5, v * 3, seed) - 0.5) * 0.18;
      let m = 0;
      for (const b of blobs) { const dx = wx - b[0], dy = wy - b[1]; const t = 1 - Math.sqrt(dx * dx + dy * dy) / b[2]; if (t > 0) m = Math.max(m, t); }
      const n = fbm(u * 6, v * 6, seed + 40);
      let d = Math.max(0, m * 1.35 - 0.05) * (0.55 + 0.75 * n);
      const edge = Math.sqrt((u - 0.5) ** 2 + (v - 0.5) ** 2) * 2; // dokunun kenarına asla değmesin
      d *= Math.max(0, 1 - Math.pow(edge, 6));
      dens[y * S + x] = Math.min(1, d);
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const at = (xx, yy) => dens[Math.min(S - 1, Math.max(0, yy)) * S + Math.min(S - 1, Math.max(0, xx))];
      // yükseklik = yoğunluk → normal (y ekseni yukarı: canvas'ta y aşağı olduğundan işaret ters)
      const dx = (at(x + 2, y) - at(x - 2, y)) * 4.5, dy = (at(x, y - 2) - at(x, y + 2)) * 4.5;
      let nx = -dx, ny = -dy; const L = Math.hypot(nx, ny, 1); nx /= L; ny /= L;
      const d = dens[y * S + x];
      const i = ((oy + y) * W + ox + x) * 4;
      D[i] = (nx * 0.5 + 0.5) * 255; D[i + 1] = (ny * 0.5 + 0.5) * 255; D[i + 2] = 255;
      D[i + 3] = Math.pow(Math.min(1, d), 1.25) * 255;
    }
  }
  g.putImageData(img, 0, 0);
  atlas = new THREE.CanvasTexture(c);
  atlas.colorSpace = THREE.NoColorSpace;
  atlas.generateMipmaps = true; atlas.minFilter = THREE.LinearMipmapLinearFilter; atlas.magFilter = THREE.LinearFilter;
  atlas.premultiplyAlpha = false;
  return atlas;
}

const VERT = `
  attribute vec3 iPos; attribute vec4 iData; attribute float iK;
  uniform vec3 uCamRight; uniform vec3 uCamUp; uniform float fogDensity;
  varying vec2 vUv; varying float vA; varying float vK; varying vec3 vWorld; varying float vFog; varying vec2 vRot; varying float vNear;
  void main(){
    float s = iData.x, r = iData.z;
    float c = cos(r), sn = sin(r);
    vec2 p = position.xy;
    vec2 pr = vec2(p.x * c - p.y * sn, p.x * sn + p.y * c);
    vec3 wp = iPos + (uCamRight * pr.x + uCamUp * pr.y) * s;
    vWorld = wp;
    float v = iData.w;
    vec2 cell = vec2(mod(v, 2.0), floor(v / 2.0));
    vUv = (uv * 0.98 + 0.01 + cell) * 0.5;
    vRot = vec2(c, sn); vA = iData.y; vK = iK;
    vec4 mv = viewMatrix * vec4(wp, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    vFog = 1.0 - exp(-fogDensity * fogDensity * d * d);
    vNear = smoothstep(0.4, 2.2 + s * 0.4, d);
  }`;
const FRAG = `
  uniform sampler2D map; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmb; uniform vec3 uColor;
  uniform vec3 uCamRight; uniform vec3 uCamUp; uniform vec3 fogColor;
  varying vec2 vUv; varying float vA; varying float vK; varying vec3 vWorld; varying float vFog; varying vec2 vRot; varying float vNear;
  void main(){
    vec4 t = texture2D(map, vUv);
    float dens = t.a;
    vec2 nb = t.rg * 2.0 - 1.0;
    vec2 nr = vec2(nb.x * vRot.x - nb.y * vRot.y, nb.x * vRot.y + nb.y * vRot.x);
    float nz = sqrt(max(0.0, 1.0 - dot(nr, nr)));
    vec3 toCam = normalize(cameraPosition - vWorld);
    vec3 n = normalize(uCamRight * nr.x + uCamUp * nr.y + toCam * nz);
    float lam = max(0.0, dot(n, uSunDir)) * 0.95 + 0.08;
    // arkadan gelen güneşte ince kenarlar parlar (ışık saçılması)
    float back = pow(max(0.0, dot(-toCam, uSunDir)), 5.0) * (1.0 - dens) * 1.2;
    // bulutun alt kısmı biraz daha koyu (kendi gölgesi)
    float selfShadow = mix(0.6, 1.05, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
    vec3 col = uColor * vK * (uAmb * selfShadow + uSunCol * (lam * selfShadow + back));
    float a = dens * vA;
    a *= smoothstep(0.0, 0.5, vWorld.y);   // yere yumuşak temas
    a *= vNear;                             // kamera bulutun içine girince keskin kesilmesin
    col = mix(col, fogColor, vFog);
    gl_FragColor = vec4(col, a);
    if (a < 0.003) discard;
  }`;

export class TireSmoke {
  constructor(max = 900) {
    this.max = max;
    this.n = 0;
    // parçacık durumu (yapı dizisi)
    this.px = new Float32Array(max); this.py = new Float32Array(max); this.pz = new Float32Array(max);
    this.vx = new Float32Array(max); this.vy = new Float32Array(max); this.vz = new Float32Array(max);
    this.age = new Float32Array(max); this.life = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.rot = new Float32Array(max); this.rs = new Float32Array(max);
    this.var = new Float32Array(max); this.k = new Float32Array(max); this.amax = new Float32Array(max); this.seed = new Float32Array(max);
    this.order = new Uint16Array(max); this.dist = new Float32Array(max);
    this.acc = new Map();
    this.time = 0;

    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3); this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aData = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); this.aData.setUsage(THREE.DynamicDrawUsage);
    this.aK = new THREE.InstancedBufferAttribute(new Float32Array(max), 1); this.aK.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iData', this.aData); g.setAttribute('iK', this.aK);
    g.instanceCount = 0;
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        map: { value: smokeAtlas() }, uColor: { value: new THREE.Color(0.86, 0.86, 0.88) },
        uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.4).normalize() }, uSunCol: { value: new THREE.Color(0.9, 0.88, 0.82) }, uAmb: { value: new THREE.Color(0.5, 0.54, 0.6) },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) }, uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  // atmosferden ışık: güneş yönü/rengi ve ortam ışığı
  setLighting(atmo, tod) {
    const u = this.mat.uniforms;
    if (atmo && atmo.sunDir) u.uSunDir.value.copy(atmo.sunDir).normalize();
    if (atmo && atmo.sun) u.uSunCol.value.copy(atmo.sun.color).multiplyScalar(Math.min(1.1, atmo.sun.intensity * 0.32));
    if (atmo && atmo.hemi) u.uAmb.value.copy(atmo.hemi.color).multiplyScalar(Math.max(0.12, atmo.hemi.intensity * 0.42));
    if (tod === 'night') { u.uSunCol.value.multiplyScalar(0.5); u.uAmb.value.r = Math.max(u.uAmb.value.r, 0.16); u.uAmb.value.g = Math.max(u.uAmb.value.g, 0.17); u.uAmb.value.b = Math.max(u.uAmb.value.b, 0.22); }
  }

  spawn(x, y, z, vx, vy, vz, s0, s1, life, amax, k = 1) {
    let i;
    if (this.n < this.max) i = this.n++;
    else { // en yaşlıyı değiştir
      let best = 0, ba = -1; for (let j = 0; j < this.n; j += 7) { const r = this.age[j] / this.life[j]; if (r > ba) { ba = r; best = j; } } i = best;
    }
    this.px[i] = x; this.py[i] = y; this.pz[i] = z; this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1;
    this.rot[i] = Math.random() * 6.283; this.rs[i] = (Math.random() - 0.5) * 0.5;
    this.var[i] = Math.floor(Math.random() * 4); this.k[i] = k * (0.92 + Math.random() * 0.16); this.amax[i] = amax; this.seed[i] = Math.random() * 100;
  }

  // tekerlekten sürekli duman: yoğunluk (0..1) ve çerçeve süresine göre, tekerlek yolu boyunca dağıtılmış
  emit(key, wp, vel, intensity, dt, quality) {
    const rate = (quality === 'low' ? 14 : quality === 'medium' ? 26 : 38) * (0.35 + intensity);
    let a = (this.acc.get(key) || 0) + rate * dt;
    const cnt = Math.floor(a); a -= cnt; this.acc.set(key, a);
    for (let c = 0; c < cnt; c++) {
      const f = (c + Math.random()) / Math.max(1, cnt);
      const x = wp.x - vel.x * dt * f + (Math.random() - 0.5) * 0.35, z = wp.z - vel.z * dt * f + (Math.random() - 0.5) * 0.35;
      const sp = 0.6 + Math.random() * 0.9, ang = Math.random() * 6.283;
      this.spawn(x, 0.32, z,
        vel.x * 0.22 + Math.cos(ang) * sp, 0.35 + Math.random() * 0.6, vel.z * 0.22 + Math.sin(ang) * sp,
        0.55 + intensity * 0.35, 2.6 + intensity * 4.2 + Math.random() * 1.2, 2.2 + intensity * 3.2 + Math.random(), 0.28 + intensity * 0.42);
    }
  }

  puff(p, n, k = 0.75) {
    for (let i = 0; i < n; i++) this.spawn(p.x + (Math.random() - 0.5) * 0.8, Math.max(0.4, p.y + 0.2), p.z + (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 2.4, 0.4 + Math.random() * 0.8, (Math.random() - 0.5) * 2.4, 0.8, 3.2, 1.6 + Math.random(), 0.45, k);
  }

  update(dt, camera, scene) {
    this.time += dt;
    const u = this.mat.uniforms;
    if (scene && scene.fog) { u.fogColor.value.copy(scene.fog.color); u.fogDensity.value = scene.fog.density || 0; }
    if (camera) {
      const e = camera.matrixWorld.elements;
      u.uCamRight.value.set(e[0], e[1], e[2]).normalize();
      u.uCamUp.value.set(e[4], e[5], e[6]).normalize();
    }
    const T = this.time, wx = 0.35, wz = 0.15;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { // ölü: sonuncuyla yer değiştir
        n--; this.copy(n, i); i--; continue;
      }
      const s = this.seed[i];
      const drag = Math.exp(-1.7 * dt);
      this.vx[i] = (this.vx[i] - wx) * drag + wx + Math.sin(this.pz[i] * 0.6 + T * 1.3 + s) * 0.7 * dt;
      this.vz[i] = (this.vz[i] - wz) * drag + wz + Math.cos(this.px[i] * 0.6 + T * 1.1 + s) * 0.7 * dt;
      this.vy[i] += (0.45 - this.vy[i]) * Math.min(1, dt * 0.9); // yavaşça yükselir
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      this.rot[i] += this.rs[i] * dt;
    }
    this.n = n;
    const geo = this.geo;
    geo.instanceCount = n;
    if (!n) return;
    // uzaktan yakına sırala (doğru saydamlık)
    const cp = camera ? camera.position : null;
    for (let i = 0; i < n; i++) { this.order[i] = i; this.dist[i] = cp ? (this.px[i] - cp.x) ** 2 + (this.py[i] - cp.y) ** 2 + (this.pz[i] - cp.z) ** 2 : 0; }
    const ord = this.order.subarray(0, n), dist = this.dist;
    ord.sort((a, b) => dist[b] - dist[a]);
    const P = this.aPos.array, D = this.aData.array, K = this.aK.array;
    for (let j = 0; j < n; j++) {
      const i = ord[j];
      const t = this.age[i] / this.life[i];
      const size = this.s0[i] + (this.s1[i] - this.s0[i]) * (1 - Math.exp(-3.2 * t));
      const fadeIn = Math.min(1, this.age[i] / 0.14);
      const a = this.amax[i] * fadeIn * Math.pow(1 - t, 1.7);
      const y = Math.max(this.py[i], size * 0.3);
      P[j * 3] = this.px[i]; P[j * 3 + 1] = y; P[j * 3 + 2] = this.pz[i];
      D[j * 4] = size; D[j * 4 + 1] = a; D[j * 4 + 2] = this.rot[i]; D[j * 4 + 3] = this.var[i];
      K[j] = this.k[i];
    }
    this.aPos.needsUpdate = true; this.aData.needsUpdate = true; this.aK.needsUpdate = true;
  }

  copy(from, to) {
    for (const A of [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.age, this.life, this.s0, this.s1, this.rot, this.rs, this.var, this.k, this.amax, this.seed]) A[to] = A[from];
  }

  clear() { this.n = 0; this.geo.instanceCount = 0; this.acc.clear(); }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
