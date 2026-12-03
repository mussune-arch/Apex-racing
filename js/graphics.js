// ============================================================
//  APEX DRIFT — grafik: renderer, post-process, RTX modu
// ============================================================
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import * as TX from './textures.js';

export const QUALITY = {
  // mp: en fazla işlenecek piksel (milyon) — yüksek DPI ekranlarda GPU'yu boğmasın
  low: { name: 'Düşük', pr: 0.7, shadow: 0, post: false, samples: 0, bloom: false, mp: 0.75, thin: 0.35 },
  // telefonlar: efekt zinciri (tam ekran geçişler) yok, gölgeyi yalnız oyuncu aracı ve binalar atar, ağaç/seyirci seyreltilir
  mobile: { name: 'Mobil', pr: 0.85, shadow: 1024, post: false, samples: 0, bloom: false, mp: 0.85, thin: 0.5, lean: true },
  medium: { name: 'Orta', pr: 0.9, shadow: 1024, post: true, samples: 0, bloom: true, mp: 1.3 },
  high: { name: 'Yüksek', pr: 1.0, shadow: 2048, post: true, samples: 4, bloom: true, mp: 2.3 },
  ultra: { name: 'Ultra', pr: 1.25, shadow: 4096, post: true, samples: 4, bloom: true, mp: 4.2 },
};

// ------------------------------------------------------------
//  Son efekt shader'ı: hız bulanıklığı, kromatik sapma, vinyet, grenler
// ------------------------------------------------------------
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, uSpeed: { value: 0 }, uNitro: { value: 0 }, uTime: { value: 0 },
    uVignette: { value: 0.35 }, uSat: { value: 1.08 }, uContrast: { value: 1.04 }, uRain: { value: 0 }, uHit: { value: 0 },
    uSunPos: { value: new THREE.Vector2(0.5, 0.5) }, uFlare: { value: 0 }, uRays: { value: 0 }, uSunCol: { value: new THREE.Vector3(1, 0.9, 0.75) }, uAspect: { value: 1.7 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uSpeed, uNitro, uTime, uVignette, uSat, uContrast, uRain, uHit, uFlare, uRays, uAspect;
    uniform vec2 uSunPos; uniform vec3 uSunCol;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    float lum(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    // ekrandaki yağmur damlaları: yaşam döngülü, hızda yukarı savrulan
    vec3 drops(vec2 uv, float sc, float t, float spd, float seed){
      vec2 g = uv * vec2(sc * uAspect, sc) + seed;
      vec2 id = floor(g); vec2 f = fract(g) - 0.5;
      float h = hash(id), h2 = hash(id + 7.31), h3 = hash(id + 3.7);
      float cyc = fract(t * (0.12 + h * 0.18) + h2);
      vec2 c = vec2(h - 0.5, h2 - 0.5) * 0.55;
      c.y += cyc * spd * 0.7 - spd * 0.3;
      vec2 d = (f - c) * vec2(1.0, 1.0 / (1.0 + spd * 1.6));
      float size = 0.1 + h3 * 0.14;
      float r = length(d);
      float m = smoothstep(size, size * 0.55, r) * smoothstep(0.0, 0.08, cyc) * smoothstep(1.0, 0.75, cyc) * step(0.62, h3);
      // iz (damla arkasında ince su çizgisi)
      float tr = smoothstep(size * 0.35, 0.0, abs(f.x - c.x)) * step(f.y, c.y) * step(c.y - 0.45, f.y) * spd * 0.35 * step(0.62, h3);
      return vec3(d / size, max(m, tr * smoothstep(1.0, 0.6, cyc)));
    }
    void main(){
      vec2 c = vUv - 0.5;
      float d = length(c);
      float blur = clamp(max(0.0, uSpeed - 2.5) * 0.005 + uNitro * 0.018, 0.0, 0.035) * smoothstep(0.25, 0.75, d);
      vec3 col = vec3(0.0);
      float ca = 0.0015 + uNitro * 0.004 + uHit * 0.01;
      const int S = 8;
      for (int i = 0; i < S; i++) {
        float t = float(i) / float(S - 1);
        vec2 uv = vUv - c * blur * t;
        col.r += texture2D(tDiffuse, uv + c * ca).r;
        col.g += texture2D(tDiffuse, uv).g;
        col.b += texture2D(tDiffuse, uv - c * ca).b;
      }
      col /= float(S);
      vec2 asp = vec2(uAspect, 1.0);
      // ışık huzmeleri (ağaç / bina arasından güneş)
      if (uRays > 0.0) {
        vec2 dl = (vUv - uSunPos) * (0.55 / 22.0);
        vec2 tc = vUv; float ill = 0.0, dec = 1.0;
        for (int i = 0; i < 22; i++) { tc -= dl; vec3 sm = texture2D(tDiffuse, tc).rgb; ill += clamp(lum(sm) - 0.9, 0.0, 3.0) * dec; dec *= 0.95; }
        float fall = exp(-length((vUv - uSunPos) * asp) * 2.2);
        col += uSunCol * ill / 22.0 * uRays * fall * 0.55;
      }
      // lens parlaması: güneş görünürse hayaletler + yıldız
      if (uFlare > 0.0) {
        float vis = 0.0;
        for (int i = 0; i < 6; i++) { float a = float(i) * 1.047; vec2 o = i == 0 ? vec2(0.0) : vec2(cos(a), sin(a)) * vec2(0.004 / uAspect, 0.004); vis += smoothstep(1.4, 3.2, lum(texture2D(tDiffuse, uSunPos + o).rgb)); }
        vis /= 6.0;
        vis *= smoothstep(-0.05, 0.08, uSunPos.x) * smoothstep(1.05, 0.92, uSunPos.x) * smoothstep(-0.05, 0.08, uSunPos.y) * smoothstep(1.05, 0.92, uSunPos.y);
        if (vis > 0.001) {
          vec2 d0 = (vUv - uSunPos) * asp; float r0 = length(d0);
          vec3 fl = uSunCol * (exp(-r0 * 9.0) * 0.35 + exp(-r0 * 45.0) * 0.8);
          float an = atan(d0.y, d0.x);
          fl += uSunCol * pow(abs(cos(an * 3.0 + 0.3)), 80.0) * exp(-r0 * 5.0) * 0.5;
          vec2 toC = vec2(0.5) - uSunPos;
          for (int i = 0; i < 6; i++) {
            float k = float(i);
            float f = 0.55 + k * 0.42 + (i == 3 ? 0.3 : 0.0);
            float sz = 0.025 + mod(k * 0.037, 0.1);
            vec2 gp = uSunPos + toC * f;
            float rr = length((vUv - gp) * asp);
            float m = smoothstep(sz, sz * 0.75, rr) * (0.6 + 0.4 * smoothstep(0.0, sz, rr));
            vec3 gc = mod(k, 2.0) < 1.0 ? vec3(0.55, 0.85, 1.0) : vec3(1.0, 0.7, 0.4);
            if (i == 5) gc = vec3(0.6, 1.0, 0.7);
            fl += gc * m * 0.06;
          }
          // büyük hale halkası
          float hr = length((vUv - (uSunPos + toC * 2.0)) * asp);
          fl += vec3(0.8, 0.6, 1.0) * smoothstep(0.03, 0.0, abs(hr - 0.32)) * 0.05;
          col += fl * vis * uFlare;
        }
      }
      // yağmur damlaları
      if (uRain > 0.0) {
        float spd = clamp((uSpeed - 1.0) / 4.0, 0.0, 1.0);
        vec3 r1 = drops(vUv, 7.0, uTime, spd, 0.0);
        vec3 r2 = drops(vUv, 12.0, uTime * 1.2, spd, 4.7);
        vec3 r = r1.z > r2.z ? r1 : r2;
        if (r.z > 0.0) {
          vec3 refr = texture2D(tDiffuse, vUv - r.xy * 0.018 + vec2(0.0, 0.01)).rgb;
          col = mix(col, refr * 1.08 + 0.015, clamp(r.z, 0.0, 1.0) * uRain * 0.85);
        }
      }
      float l = lum(col);
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      col *= 1.0 - uVignette * smoothstep(0.35, 0.85, d);
      col += (hash(vUv * 999.0 + uTime) - 0.5) * 0.018;
      col = mix(col, vec3(1.0, 0.2, 0.1), uHit * 0.12 * smoothstep(0.3, 0.8, d));
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// ------------------------------------------------------------
//  Düzlemsel yansıma (y=0 düzlemi) — RTX modu
// ------------------------------------------------------------
export class PlanarReflection {
  constructor(renderer, scale = 0.5) {
    this.renderer = renderer;
    this.scale = scale;
    this.rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.cam = new THREE.PerspectiveCamera();
    this.matrix = new THREE.Matrix4();
    this.uniforms = { tReflect: { value: this.rt.texture }, uReflMatrix: { value: this.matrix }, uReflOn: { value: 0 }, uWet: { value: 0 }, uTime: { value: 0 } };
    this.hidden = [];
    this.enabled = false;
    this.dummy = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.dummy.needsUpdate = true;
  }
  setSize(w, h) { this.rt.setSize(Math.max(16, Math.floor(w * this.scale)), Math.max(16, Math.floor(h * this.scale))); }
  update(scene, camera) {
    if (!this.enabled) { this.uniforms.uReflOn.value = 0; return; }
    this.uniforms.uReflOn.value = 1;
    const cam = this.cam, r = this.renderer;
    cam.fov = camera.fov; cam.aspect = camera.aspect; cam.near = camera.near; cam.far = camera.far;
    const p = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
    cam.position.set(p.x, -p.y, p.z);
    cam.up.set(up.x, -up.y, up.z);
    cam.lookAt(p.x + dir.x, -p.y - dir.y, p.z + dir.z);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // eğik kırpma düzlemi (y=0 altını kes)
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.08);
    plane.applyMatrix4(cam.matrixWorldInverse);
    const cp = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = cam.projectionMatrix, q = new THREE.Vector4();
    q.x = (Math.sign(cp.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(cp.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1; q.w = (1 + pm.elements[10]) / pm.elements[14];
    cp.multiplyScalar(2 / cp.dot(q));
    pm.elements[2] = cp.x; pm.elements[6] = cp.y; pm.elements[10] = cp.z + 1; pm.elements[14] = cp.w;
    for (const o of this.hidden) o.visible = false;
    const prevRT = r.getRenderTarget(), prevShadow = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    this.uniforms.uReflOn.value = 0;
    this.uniforms.tReflect.value = this.dummy;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(prevRT);
    r.shadowMap.autoUpdate = prevShadow;
    this.uniforms.tReflect.value = this.rt.texture;
    this.uniforms.uReflOn.value = 1;
    for (const o of this.hidden) o.visible = true;
  }
}

// Yüzey yaması: düzlemsel yansıma, ıslak zemin + su birikintileri, geniş ölçekli renk kırılımı
export function makeReflective(material, refl, strength = 1, opts = {}) { return surfacePatch(material, Object.assign({ refl, strength }, opts)); }
export function surfacePatch(material, o = {}) {
  const refl = o.refl || null, macro = o.macro != null ? o.macro : 0.18, puddles = o.puddles != null ? o.puddles : 1;
  material.onBeforeCompile = (sh) => {
    if (refl) Object.assign(sh.uniforms, refl.uniforms);
    sh.uniforms.uReflStrength = { value: o.strength != null ? o.strength : 1 };
    sh.uniforms.uMacro = { value: macro };
    sh.uniforms.uPuddle = { value: puddles };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    let fs = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos; uniform float uMacro; uniform float uPuddle; uniform float uReflStrength;
        ${refl ? 'uniform sampler2D tReflect; uniform mat4 uReflMatrix; uniform float uReflOn; uniform float uWet; uniform float uTime;' : ''}
        float mhash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float mnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(mhash(i), mhash(i+vec2(1,0)), f.x), mix(mhash(i+vec2(0,1)), mhash(i+vec2(1,1)), f.x), f.y); }
        float mfbm(vec2 p){ return mnoise(p) * 0.55 + mnoise(p * 2.13 + 7.1) * 0.3 + mnoise(p * 4.7 + 3.3) * 0.15; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float macroN = mfbm(vWPos.xz * 0.035);
        float macroM = mfbm(vWPos.xz * 0.21 + 11.0);
        diffuseColor.rgb *= 1.0 + ((macroN - 0.5) * 1.4 + (macroM - 0.5) * 0.6) * uMacro;
        ${refl ? `float puddle = smoothstep(0.58, 0.7, mfbm(vWPos.xz * 0.11 + 3.0)) * uWet * uPuddle;
        float wetOn = uWet * step(0.01, uPuddle); diffuseColor.rgb *= 1.0 - wetOn * 0.28 - puddle * 0.15;` : ''}`);
    if (refl) {
      fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.32, wetOn);
        roughnessFactor = mix(roughnessFactor, 0.04, puddle);`)
      .replace('#include <opaque_fragment>', `
        if (uReflOn > 0.5) {
          vec4 rp = uReflMatrix * vec4(vWPos, 1.0);
          vec2 rip = vec2(sin(vWPos.x * 9.0 + uTime * 7.0 + sin(vWPos.z * 5.0)), cos(vWPos.z * 8.0 - uTime * 6.0 + sin(vWPos.x * 4.0))) * 0.004 * puddle;
          vec2 ruv = rp.xy / rp.w + normal.xz * 0.015 + rip;
          float lod = clamp(roughnessFactor * 7.0, 0.0, 7.0);
          vec3 refl = textureLod(tReflect, ruv, lod).rgb;
          vec3 V = normalize(vViewPosition);
          float ndv = clamp(dot(normalize(normal), V), 0.0, 1.0);
          float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
          float edge = smoothstep(0.0, 0.06, ruv.x) * smoothstep(1.0, 0.94, ruv.x) * smoothstep(0.0, 0.06, ruv.y) * smoothstep(1.0, 0.94, ruv.y);
          float glo = 1.0 - roughnessFactor; float k = (fres + puddle * 0.35) * glo * glo * uReflStrength * edge;
          outgoingLight = mix(outgoingLight, refl, clamp(k, 0.0, 0.92));
        }
        #include <opaque_fragment>`);
    }
    sh.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => 'surf' + (refl ? 'R' : '') + (macro ? 'M' : '');
  material.needsUpdate = true;
  return material;
}

// ------------------------------------------------------------
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0, 0.0, 0.0, 1.0);
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 64.0), c.a);
    }`,
};

// Gölge haritası: three.js, alfa testi olmayan malzemelerde bile dokuyu gölge derinlik malzemesine kopyalıyor;
// çizim sırasına göre aynı malzeme dokulu / dokusuz iki farklı program istiyor ve yarış ortasında yeni shader
// derlenip takılma oluyordu. Alfa testi yoksa doku gölgede işe yaramaz → kaldır (tek program, biraz da hız).
THREE.Object3D.prototype.onBeforeShadow = function (renderer, object, camera, shadowCamera, geometry, depthMaterial) {
  if (depthMaterial && !(depthMaterial.alphaTest > 0)) { depthMaterial.map = null; depthMaterial.alphaMap = null; }
};

export class Graphics {
  constructor(canvas) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pmrem = new THREE.PMREMGenerator(r);
    this.reflection = new PlanarReflection(r, 0.5);
    this.final = new ShaderPass(FinalShader);
    this.settings = null;
    this.composer = null;
    this.scene = null; this.camera = null;
    this.cube = null;
    window.addEventListener('resize', () => this.resize());
  }

  apply(settings) {
    this.settings = settings;
    TX.setTexQuality(settings.quality);
    const q = QUALITY[settings.quality] || QUALITY.high;
    this.q = q;
    this.dyn = this.dyn || 1;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.shadowMap.enabled = settings.shadows && q.shadow > 0;
    this.shadowSize = settings.rtx ? Math.max(q.shadow, 2048) : q.shadow;
    this.reflection.enabled = settings.rtx && settings.rtxReflections;
    this.reflection.scale = settings.quality === 'ultra' ? 0.6 : 0.45;
    this.dropComposer();
    this.resize();
  }

  // piksel oranı: kalite × çözünürlük ölçeği × dinamik oran, kalite başına piksel bütçesiyle sınırlı
  pixelRatio() {
    const S = this.settings, q = this.q || QUALITY.high;
    let pr = Math.min(2, Math.min(window.devicePixelRatio || 1, 2) * q.pr * (S ? S.resScale : 1));
    const css = Math.max(1, window.innerWidth * window.innerHeight);
    const cap = Math.sqrt((q.mp || 2.3) * 1e6 / css);
    pr = Math.min(pr, cap);
    return Math.max(0.35, pr * (this.dyn || 1));
  }

  // eski efekt zincirini GPU'dan temizle (önceden sızıyordu)
  dropComposer() {
    const c = this.composer; this.composer = null;
    if (!c) return;
    try { for (const p of c.passes) if (p !== this.final && p.dispose) p.dispose(); c.dispose && c.dispose(); } catch (e) { /* */ }
    this.bloom = null; this.ao = null;
  }

  // dinamik çözünürlük: zinciri yeniden kurmadan yerinde boyutlandır (shader derlemesi yok → donma yok)
  setDyn(nd) {
    this.dyn = nd;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.resize();
  }

  // dinamik çözünürlük: FPS'e göre piksel oranını ayarla
  adapt(dt) {
    if (!this.settings || !this.settings.autoRes) { if (this.dyn !== 1) this.setDyn(1); return; }
    this.ft = this.ft == null ? dt : this.ft * 0.95 + dt * 0.05;
    this.adT = (this.adT || 0) + dt;
    if (this.adT < 3) return;
    const fps = 1 / this.ft;
    let nd = this.dyn;
    // histerezis: düşürmek hızlı, artırmak yavaş (sürekli inip çıkmasın)
    if (fps < 40 && this.dyn > 0.5) nd = Math.max(0.5, this.dyn - (fps < 25 ? 0.2 : 0.1));
    else if (fps > 57 && this.dyn < 1 && this.adT > 10) nd = Math.min(1, this.dyn + 0.1);
    if (nd !== this.dyn) { this.adT = 0; this.setDyn(nd); }
    // çözünürlük en altta olduğu hâlde hâlâ çok yavaşsa kaliteyi bir kademe düşür (bir kez, uygulama karar verir)
    if (this.dyn <= 0.5 && fps < 24) { this.slowT = (this.slowT || 0) + dt; if (this.slowT > 6 && this.onTooSlow) { this.slowT = 0; this.onTooSlow(); } }
    else this.slowT = 0;
  }

  buildComposer() {
    const r = this.renderer, s = this.settings, q = this.q;
    if (!this.scene || !this.camera) return;
    const usePost = q.post || s.rtx;
    if (!usePost) { this.composer = null; return; }
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q.samples || (s.rtx ? 4 : 0) });
    const c = new EffectComposer(r, rt);
    c.setPixelRatio(1);
    c.setSize(size.x, size.y);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (s.rtx && s.rtxAO) {
      try {
        const ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
        ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.5, scale: 1.2, samples: 12 });
        ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
        ao.blendIntensity = 1.0;
        c.addPass(ao);
        this.ao = ao;
      } catch (e) { console.warn('GTAO kullanılamadı', e); }
    }
    // NaN/Inf temizliği: tek bir bozuk piksel (ör. sıfır normal) bloom'la ekranı kaplayan siyah kareye dönüşmesin
    c.addPass(new ShaderPass(SanitizeShader));
    if (s.bloom && q.bloom !== false) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), s.rtx ? 0.5 : 0.42, 0.55, 1.6);
      c.addPass(this.bloom);
    }
    c.addPass(this.final);
    c.addPass(new OutputPass());
    this.composer = c;
  }

  setView(scene, camera) {
    if (this.scene !== scene || this.camera !== camera) {
      this.scene = scene; this.camera = camera;
      this.dropComposer();
    }
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    if (this.settings) { const pr = this.pixelRatio(); if (Math.abs(pr - this.renderer.getPixelRatio()) > 0.001) this.renderer.setPixelRatio(pr); }
    this.renderer.setSize(w, h, false);
    if (this.camera) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.reflection.setSize(size.x, size.y);
    if (this.composer) { try { this.composer.setSize(size.x, size.y); } catch (e) { this.dropComposer(); } }
  }

  // dinamik küp yansıması (RTX)
  ensureCube() {
    if (this.cube) return this.cube;
    const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cam = new THREE.CubeCamera(0.5, 800, rt);
    this.cube = { rt, cam, frame: 0 };
    return this.cube;
  }

  updateCube(scene, target, hideObj) {
    const c = this.ensureCube();
    c.frame++;
    if (c.frame % 3 !== 0) return c.rt.texture;
    c.cam.position.copy(target).add(new THREE.Vector3(0, 0.6, 0));
    const prev = hideObj.visible;
    hideObj.visible = false;
    const prevShadow = this.renderer.shadowMap.autoUpdate;
    this.renderer.shadowMap.autoUpdate = false;
    const refOn = this.reflection.uniforms.uReflOn.value;
    this.reflection.uniforms.uReflOn.value = 0;
    c.cam.update(this.renderer, scene);
    this.reflection.uniforms.uReflOn.value = refOn;
    this.renderer.shadowMap.autoUpdate = prevShadow;
    hideObj.visible = prev;
    c.rt.texture.needsPMREMUpdate = true;
    return c.rt.texture;
  }

  render(dt, fx = {}) {
    if (!this.scene || !this.camera) return;
    // gerçek kare süresi (oyunun dt'si 0.05'e kırpıldığı için düşük FPS'i göremiyordu)
    const nowT = performance.now(), realDt = this._lastT ? Math.min(0.5, (nowT - this._lastT) / 1000) : dt; this._lastT = nowT;
    if (fx.adapt) this.adapt(realDt);
    const u = this.final.uniforms;
    u.uTime.value += dt;
    this.reflection.uniforms.uTime.value = u.uTime.value;
    u.uSpeed.value += ((fx.speed || 0) - u.uSpeed.value) * Math.min(1, dt * 4);
    u.uNitro.value += ((fx.nitro ? 1 : 0) - u.uNitro.value) * Math.min(1, dt * 5);
    u.uRain.value = fx.rain || 0;
    const sun = fx.sun;
    const fk = sun && sun.on ? 1 : 0;
    u.uFlare.value += (fk * (this.settings.flare === false ? 0 : 1) - u.uFlare.value) * Math.min(1, dt * 6);
    u.uRays.value = sun && sun.on && sun.rays && (this.settings.quality === 'high' || this.settings.quality === 'ultra') ? sun.rays : 0;
    if (sun) { u.uSunPos.value.set(sun.x, sun.y); if (sun.col) u.uSunCol.value.set(sun.col.r, sun.col.g, sun.col.b); }
    if (this.camera) u.uAspect.value = this.camera.aspect;
    u.uHit.value = Math.max(0, u.uHit.value - dt * 3);
    if (fx.hit) u.uHit.value = Math.min(1, u.uHit.value + fx.hit);
    if (this.reflection.enabled && fx.reflect !== false) this.reflection.update(this.scene, this.camera);
    else this.reflection.uniforms.uReflOn.value = 0;
    if (!this.composer && (this.q.post || this.settings.rtx)) this.buildComposer();
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}

// ------------------------------------------------------------
//  Özel gökyüzü: kontrollü güneş, hale, bulutlar, yıldızlar
// ------------------------------------------------------------
const SKY_PRESETS = {
  day: { zenith: [0.16, 0.34, 0.72], horizon: [0.58, 0.70, 0.86], ground: [0.30, 0.30, 0.29], sun: [1.0, 0.94, 0.82], elev: 52, az: 140, disk: 7, glow: 0.22, clouds: 0.38, stars: 0 },
  sunset: { zenith: [0.10, 0.15, 0.36], horizon: [0.95, 0.50, 0.28], ground: [0.22, 0.16, 0.15], sun: [1.0, 0.62, 0.32], elev: 13, az: 250, disk: 5, glow: 0.45, clouds: 0.45, stars: 0 },
  night: { zenith: [0.004, 0.007, 0.02], horizon: [0.035, 0.045, 0.085], ground: [0.01, 0.01, 0.015], sun: [0.75, 0.82, 1.0], elev: 38, az: 60, disk: 3.5, glow: 0.03, clouds: 0.25, stars: 1 },
};

export function makeSky(tod, weather, theme) {
  const P = JSON.parse(JSON.stringify(SKY_PRESETS[tod] || SKY_PRESETS.day));
  const rain = weather === 'rain';
  if (theme === 'desert' && tod === 'day') { P.horizon = [0.80, 0.70, 0.58]; P.zenith = [0.20, 0.38, 0.70]; P.clouds = 0.12; }
  if (theme === 'monaco' && tod === 'day') { P.horizon = [0.62, 0.76, 0.90]; P.zenith = [0.12, 0.32, 0.74]; P.clouds = 0.2; }
  if (rain) {
    const g = (c, k) => { const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11; return c.map(v => (v * 0.35 + l * 0.65) * k); };
    P.zenith = g(P.zenith, 0.75); P.horizon = g(P.horizon, 0.8); P.disk = 0; P.glow *= 0.25; P.clouds = 0.92; P.stars = 0;
  }
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - P.elev), THREE.MathUtils.degToRad(P.az));
  const uniforms = {
    uZenith: { value: new THREE.Vector3(...P.zenith) }, uHorizon: { value: new THREE.Vector3(...P.horizon) }, uGround: { value: new THREE.Vector3(...P.ground) },
    uSunCol: { value: new THREE.Vector3(...P.sun) }, uSunDir: { value: sunDir }, uDisk: { value: P.disk }, uGlow: { value: P.glow },
    uClouds: { value: P.clouds }, uStars: { value: P.stars }, uTime: { value: 0 }, uNight: { value: tod === 'night' ? 1 : 0 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms,
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uZenith, uHorizon, uGround, uSunCol, uSunDir; uniform float uDisk, uGlow, uClouds, uStars, uTime, uNight;
      varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return v; }
      void main(){
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
        col = mix(col, uGround, smoothstep(0.0, -0.08, h));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        // hale ve ufuk ışıması (sınırlı)
        col += uSunCol * (pow(sd, 6.0) * uGlow * 0.6 + pow(sd, 48.0) * uGlow);
        col += uSunCol * pow(1.0 - abs(h), 10.0) * uGlow * 0.25 * pow(sd, 2.0);
        // bulutlar
        if (h > 0.0 && uClouds > 0.0) {
          vec2 uv = d.xz / (h + 0.12) * 1.6 + vec2(uTime * 0.004, uTime * 0.002);
          float n = fbm(uv);
          float cov = smoothstep(1.0 - uClouds, 1.0 - uClouds + 0.35, n);
          float lit = 0.55 + 0.45 * pow(sd, 3.0);
          vec3 cc = mix(uHorizon * 0.55 + vec3(0.12), mix(vec3(0.95), uSunCol, 0.35) * lit, 0.6) * (uNight > 0.5 ? 0.06 : 1.0);
          col = mix(col, cc, cov * smoothstep(0.0, 0.15, h) * 0.9);
        }
        // güneş / ay diski (küçük, sınırlı parlaklık)
        float disk = smoothstep(0.99985, 0.99993, sd);
        col += uSunCol * disk * uDisk;
        // yıldızlar
        if (uStars > 0.0 && h > 0.02) {
          vec2 g = floor(d.xz / (h + 0.3) * 260.0);
          float s = hash(g);
          col += vec3(0.9, 0.95, 1.0) * step(0.9975, s) * (0.4 + 0.6 * hash(g + 3.1)) * smoothstep(0.02, 0.3, h) * uStars * 1.6;
        }
        // şehir ışık kirliliği
        col += vec3(0.09, 0.05, 0.025) * uNight * pow(1.0 - clamp(h, 0.0, 1.0), 14.0);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 24), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  const fog = new THREE.Color().setRGB(...P.horizon.map((v, i) => v * 0.92 + P.ground[i] * 0.08));
  return { mesh, uniforms, sunDir, fog, preset: P };
}

// ------------------------------------------------------------
//  Gökyüzü + ışık + sis (günün saati, hava durumu)
// ------------------------------------------------------------
export function buildAtmosphere(gfx, scene, tod, weather, theme) {
  const group = new THREE.Group();
  group.name = 'atmosphere';
  scene.add(group);
  const rain = weather === 'rain';
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = gfx.renderer.shadowMap.enabled;
  const ss = gfx.shadowSize || 2048;
  sun.shadow.mapSize.set(ss, ss);
  const sc = sun.shadow.camera;
  sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 4;
  group.add(sun); group.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x403830, 0.6);
  group.add(hemi);

  const sky = makeSky(tod, weather, theme);
  const P = sky.preset;
  const sunDir = sky.sunDir;
  sun.color.setRGB(...P.sun);
  hemi.color.setRGB(...P.zenith.map((v, i) => Math.min(1, v * 0.6 + P.horizon[i] * 0.6)));
  hemi.groundColor.setRGB(...P.ground);
  let exposure;
  if (tod === 'day') { sun.intensity = rain ? 0.9 : 3.0; hemi.intensity = rain ? 2.2 : 1.35; exposure = (rain ? 1.0 : 0.85) * (theme === 'snow' ? 0.72 : 1); }
  else if (tod === 'sunset') { sun.intensity = rain ? 0.6 : 2.4; hemi.intensity = rain ? 1.8 : 1.4; exposure = 0.95; }
  else { sun.intensity = rain ? 0.45 : 0.7; hemi.intensity = rain ? 1.0 : 0.85; exposure = 1.3; hemi.color.setRGB(0.3, 0.38, 0.62); hemi.groundColor.setRGB(0.07, 0.07, 0.09); }
  gfx.renderer.toneMappingExposure = exposure;
  group.add(sky.mesh);

  // çevre haritası (PMREM) — aynı gökyüzünden
  const envScene = new THREE.Scene();
  const envSky = makeSky(tod, weather, theme);
  envSky.uniforms.uDisk.value = Math.min(envSky.uniforms.uDisk.value, 2.5);
  envScene.add(envSky.mesh);
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(2000, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...P.ground) }));
  gnd.rotation.x = -Math.PI / 2; gnd.position.y = -3;
  envScene.add(gnd);
  if (tod === 'night') {
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(24, 8, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(0.07 + Math.random() * 0.1, 0.8, 0.5 + Math.random() * 0.3) }));
      const a = Math.random() * Math.PI * 2;
      m.position.set(Math.cos(a) * 900, 10 + Math.random() * 140, Math.sin(a) * 900);
      envScene.add(m);
    }
  }
  const env = gfx.pmrem.fromScene(envScene, 0.02, 1, 4000).texture;
  envSky.mesh.geometry.dispose(); envSky.mesh.material.dispose();
  scene.environment = env;
  scene.background = null;
  scene.fog = new THREE.FogExp2(sky.fog, rain ? 0.0026 : (tod === 'night' ? 0.0012 : theme === 'forest' ? 0.0024 : 0.0005));
  if (theme === 'forest' && tod !== 'night') scene.fog.color.lerp(new THREE.Color(0xc8d2cc), 0.5);

  // yağmur parçacıkları
  let rainObj = null;
  let snowObj = null;
  const weatherTime = { value: 0 };
  if (rain && theme === 'snow') {
    const N = 4000, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) pos.set([(Math.random() - 0.5) * 90, Math.random() * 40, (Math.random() - 0.5) * 90], i * 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const sm = new THREE.PointsMaterial({ color: 0xffffff, size: 0.12, transparent: true, opacity: 0.85, depthWrite: false });
    // hareket GPU'da: düşüş + salınım vertex shader'da (CPU her karede 4000 noktayı dolaşmaz)
    sm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = weatherTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position; transformed.y = mod(position.y - uTime * 2.2, 40.0); transformed.x += sin(uTime * 0.9 + position.z * 3.1) * 0.5; transformed.z += cos(uTime * 0.7 + position.x * 2.3) * 0.4;');
    };
    sm.customProgramCacheKey = () => 'snowgpu';
    snowObj = new THREE.Points(g, sm);
    snowObj.frustumCulled = false;
    group.add(snowObj);
  } else if (rain) {
    const N = 7000;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 6);
    const endA = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * 90, y = Math.random() * 45, z = (Math.random() - 0.5) * 90;
      pos.set([x, y, z, x, y, z], i * 6); endA[i * 2 + 1] = 1;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('rEnd', new THREE.BufferAttribute(endA, 1));
    const mat = new THREE.LineBasicMaterial({ color: tod === 'night' ? 0x8a98b0 : 0xc8d2e0, transparent: true, opacity: tod === 'night' ? 0.3 : 0.38, depthWrite: false });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = weatherTime;
      sh.vertexShader = 'uniform float uTime; attribute float rEnd;\n' + sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position; transformed.y = mod(position.y - uTime * 34.0, 45.0) - rEnd * 0.8; transformed.x += (1.0 - rEnd) * 0.04;');
    };
    mat.customProgramCacheKey = () => 'raingpu';
    rainObj = new THREE.LineSegments(geo, mat);
    rainObj.frustumCulled = false;
    group.add(rainObj);
  }

  return {
    group, sun, hemi, sunDir, env, rain: rainObj, tod, weather, sky,
    update(target, dt, camera) {
      sun.position.copy(target).addScaledVector(sunDir, 200);
      sun.target.position.copy(target);
      sky.uniforms.uTime.value += dt;
      if (camera) sky.mesh.position.copy(camera.position);
      weatherTime.value = sky.uniforms.uTime.value;
      if (snowObj) snowObj.position.set(target.x, 0, target.z);
      if (rainObj) rainObj.position.set(target.x, 0, target.z);
    },
    dispose() { env.dispose(); sky.mesh.geometry.dispose(); sky.mesh.material.dispose(); scene.remove(group); },
  };
}
