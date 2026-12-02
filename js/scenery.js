// ============================================================
//  APEX DRIFT — pist sahnesi ve çevre
// ============================================================
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';
import { makeReflective, surfacePatch } from './graphics.js';

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function ribbon(track, offA, offB, y, vScale, opts = {}) {
  const N = track.N, pos = [], uv = [], idx = [];
  const reps = Math.max(1, Math.round(track.length / vScale));
  const a0 = typeof offA === 'function' ? offA(0) : offA, b0 = typeof offB === 'function' ? offB(0) : offB;
  const flip = b0 < a0;
  for (let i = 0; i <= N; i++) {
    const k = i % N;
    const x = track.x[k], z = track.z[k], rx = -track.tz[k], rz = track.tx[k];
    const a = typeof offA === 'function' ? offA(k) : offA, b = typeof offB === 'function' ? offB(k) : offB;
    pos.push(x + rx * a, y, z + rz * a, x + rx * b, y, z + rz * b);
    const v = i / N * reps;
    uv.push(0, v, 1, v);
    if (i < N) { const j = i * 2; if (flip) idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); else idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // normaller yukarı
  const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

function wallGeo(track, off, h, vScale, y0 = 0) {
  const N = track.N, pos = [], uv = [], idx = [];
  let acc = 0;
  for (let i = 0; i <= N; i++) {
    const k = i % N;
    const x = track.x[k] - track.tz[k] * off, z = track.z[k] + track.tx[k] * off;
    if (i > 0) { const p = pos.length - 6; acc += Math.hypot(x - pos[p], z - pos[p + 2]); }
    pos.push(x, y0, z, x, y0 + h, z);
    uv.push(acc / vScale, 0, acc / vScale, 1);
    if (i < N) { const j = i * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function instanced(geo, mat, list, shadow = true) {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const d = new THREE.Object3D();
  list.forEach((t, i) => {
    d.position.set(t.x, t.y || 0, t.z); d.rotation.set(0, t.r || 0, 0); d.scale.set(t.sx || t.s || 1, t.sy || t.s || 1, t.sz || t.s || 1);
    d.updateMatrix(); m.setMatrixAt(i, d.matrix);
    if (t.c && m.setColorAt) m.setColorAt(i, t.c);
  });
  m.count = list.length;
  m.castShadow = shadow; m.receiveShadow = true;
  if (m.instanceColor) m.instanceColor.needsUpdate = true;
  return m;
}

// ------------------------------------------------------------
//  Animasyon yamaları: rüzgârda sallanma, seyirci hareketi, bayrak dalgası
// ------------------------------------------------------------
const WIND = { value: 0 };
const CHEER = { value: 0.3 };
function windSway(mat, amp = 0.2, H = 8, h0 = 1, flutter = 0.02) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = WIND;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          #else
          vec3 ip = modelMatrix[3].xyz;
          #endif
          float ph = dot(ip.xz, vec2(0.13, 0.17));
          float hh = max(0.0, transformed.y - ${h0.toFixed(2)}) / ${H.toFixed(2)};
          float gust = 0.65 + 0.35 * sin(uWind * 0.37 + ph * 0.2);
          float w = sin(uWind * 1.25 + ph) * 0.6 + sin(uWind * 2.7 + ph * 1.7) * 0.3;
          transformed.xz += vec2(0.8, 0.6) * w * gust * ${amp.toFixed(3)} * hh * hh;
          transformed += objectNormal * sin(uWind * 8.0 + dot(position, vec3(3.1, 2.7, 1.9)) + ph) * ${flutter.toFixed(3)} * min(1.0, hh * 2.0);
        }`);
  };
  mat.customProgramCacheKey = () => 'wind' + amp + H + h0 + flutter;
  return mat;
}
// seyirci: kişiye özgü fazla zıplama + sallanma; heyecan CHEER ile artar
function crowdAnim(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = WIND; sh.uniforms.uCheer = CHEER;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind; uniform float uCheer;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 ip = instanceMatrix[3].xyz;
          float ph = fract(sin(dot(ip.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.283;
          float f = 5.0 + fract(ph * 3.7) * 4.0;
          float jump = max(0.0, sin(uWind * f + ph)) * 0.22 * smoothstep(0.35, 1.0, uCheer) * step(0.3, fract(ph * 7.1));
          float sway = sin(uWind * 1.8 + ph) * 0.05 * (0.4 + uCheer);
          transformed.y += jump;
          transformed.x += sway * transformed.y;
        }`);
  };
  mat.customProgramCacheKey = () => 'crowd';
  return mat;
}
// insan silueti: gövde (giysi rengi) + baş/kollar ayrı ten rengi instanced
function personGeos() {
  const body = mergeGeometries([new THREE.BoxGeometry(0.42, 0.5, 0.26).translate(0, -0.1, 0), new THREE.BoxGeometry(0.36, 0.3, 0.3).translate(0, -0.45, 0.03)]);
  const head = mergeGeometries([new THREE.SphereGeometry(0.12, 8, 6).translate(0, 0.3, 0), new THREE.BoxGeometry(0.09, 0.32, 0.09).translate(-0.26, 0.02, 0.02), new THREE.BoxGeometry(0.09, 0.32, 0.09).translate(0.26, 0.02, 0.02)]);
  return { body, head };
}
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xd9a066];
function crowdMeshes(n, setMatrix) {
  const { body, head } = personGeos();
  const bm = new THREE.InstancedMesh(body, crowdAnim(new THREE.MeshStandardMaterial({ roughness: 0.9 })), n);
  const hm = new THREE.InstancedMesh(head, crowdAnim(new THREE.MeshStandardMaterial({ roughness: 0.7 })), n);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  for (let k = 0; k < n; k++) {
    const col = setMatrix(k, m);
    bm.setMatrixAt(k, m); hm.setMatrixAt(k, m);
    bm.setColorAt(k, col); hm.setColorAt(k, c.setHex(SKIN[k % SKIN.length]));
  }
  for (const im of [bm, hm]) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.castShadow = false; im.receiveShadow = true; }
  return [bm, hm];
}
// dalgalanan bayrak: direğe bağlı kenar sabit, serbest uç dalgalanır
function flagTexture(kind) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 160; const g = c.getContext('2d');
  if (kind === 0) { for (let x = 0; x < 8; x++) for (let y = 0; y < 5; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * 32, y * 32, 32, 32); } }
  else if (kind === 1) { g.fillStyle = '#d0161b'; g.fillRect(0, 0, 256, 160); g.fillStyle = '#fff'; g.font = '900 54px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('APEX', 128, 82); }
  else if (kind === 2) { g.fillStyle = '#0d1b3d'; g.fillRect(0, 0, 256, 160); g.fillStyle = '#ffc94a'; g.fillRect(0, 60, 256, 40); g.fillStyle = '#fff'; g.font = '900 30px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('RACING', 128, 81); }
  else { const cols = ['#00a3e0', '#ffffff', '#ff3b5c']; cols.forEach((cc, i) => { g.fillStyle = cc; g.fillRect(0, i * 160 / 3, 256, 160 / 3 + 1); }); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function flagMaterial(kind) {
  const mat = new THREE.MeshStandardMaterial({ map: flagTexture(kind), roughness: 0.8, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = WIND;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float fx = uv.x;
        float ph = modelMatrix[3].x * 0.3 + modelMatrix[3].z * 0.2;
        transformed.z += (sin(fx * 7.0 - uWind * 7.5 + ph) * 0.16 + sin(fx * 13.0 - uWind * 11.0 + uv.y * 2.0) * 0.05) * fx;
        transformed.y -= fx * fx * 0.12 * (0.6 + 0.4 * sin(uWind * 0.8 + ph));`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { float fx0 = uv.x; float ph0 = modelMatrix[3].x * 0.3 + modelMatrix[3].z * 0.2;
          float dz = (cos(fx0 * 7.0 - uWind * 7.5 + ph0) * 7.0 * 0.16) * fx0 + sin(fx0 * 7.0 - uWind * 7.5 + ph0) * 0.16;
          objectNormal = normalize(vec3(-dz * 0.6, 0.0, 1.0)); }`);
  };
  mat.customProgramCacheKey = () => 'flag';
  return mat;
}
function addFlags(track, root, rand) {
  const wd = track.wallDist;
  const mats = [0, 1, 2, 3].map(flagMaterial);
  const geo = new THREE.PlaneGeometry(1.6, 1.0, 16, 6); geo.translate(0.8, 0, 0);
  const poleG = new THREE.CylinderGeometry(0.035, 0.045, 6, 6); poleG.translate(0, 3, 0);
  const poleM = new THREE.MeshStandardMaterial({ color: 0xd8dce0, metalness: 0.7, roughness: 0.35 });
  const step = Math.max(1, Math.round(9 / track.step));
  let k = 0;
  for (let i = -step * 5; i <= step * 7; i += step) for (const sd of [-1, 1]) {
    const p = track.pointAt(i, sd * (wd + 1.6));
    const pole = new THREE.Mesh(poleG, poleM); pole.position.set(p.x, 0, p.z); root.add(pole);
    const f = new THREE.Mesh(geo, mats[k++ % 4]); f.position.set(p.x, 5.3, p.z); f.rotation.y = p.heading + Math.PI / 2 + (rand() - 0.5) * 0.6; f.castShadow = true;
    root.add(f);
  }
}

function colored(geo, color) {
  const c = new THREE.Color(color), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

export function buildTrackScene(track, gfx, opts) {
  const { tod, weather } = opts;
  const def = track.def, th = def.theme;
  const night = tod === 'night', wet = weather === 'rain';
  const root = new THREE.Group(); root.name = 'track';
  const R = gfx.reflection;
  const rand = rng(def.R * 13 + 7);
  const lamps = [];
  const out = { root, startLights: [], lampPositions: lamps };

  // ---------- zemin
  const gt = TX.ground(th).clone(); gt.needsUpdate = true; gt.repeat.set(500, 500);
  const gn = TX.groundNormal(th).clone(); gn.needsUpdate = true; gn.repeat.set(500, 500);
  const groundMat = new THREE.MeshStandardMaterial({ map: gt, normalMap: gn, normalScale: new THREE.Vector2(0.8, 0.8), roughness: th === 'city' || th === 'industrial' ? 0.8 : 0.95, metalness: 0 });
  if (th === 'city' || th === 'industrial' || th === 'tokyo' || th === 'monaco') makeReflective(groundMat, R, wet ? 0.6 : 0.2, { macro: 0.22 });
  else surfacePatch(groundMat, { macro: th === 'snow' ? 0.08 : 0.3 });
  if (th === 'monaco') {
    gt.repeat.set(0.1, 0.1); gn.repeat.set(0.1, 0.1);
    const ground = new THREE.Mesh(monacoLand(), groundMat); ground.receiveShadow = true; root.add(ground);
  } else {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), groundMat);
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    root.add(ground);
  }
  const tunRange = th === 'monaco' ? monacoTunnelRange(track) : null;
  const inTun = (i) => tunRange && i >= tunRange[0] - 4 && i <= tunRange[1] + 4;

  // ---------- asfalt
  const as = TX.asphalt(th);
  const roadMat = new THREE.MeshStandardMaterial({ map: as.map, roughnessMap: as.rough, normalMap: as.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 1.0, metalness: 0.0 });
  makeReflective(roadMat, R, 1.0, { macro: 0.16 });
  R.uniforms.uWet.value = wet ? 1 : 0;
  const road = new THREE.Mesh(ribbon(track, -track.half - 0.4, track.half + 0.4, 0.012, (track.width + 0.8) * 2), roadMat);
  road.receiveShadow = true;
  root.add(road);
  out.road = road; out.roadMat = roadMat;

  // kaçış alanı (beton/asfalt)
  if (th === 'city' || th === 'industrial' || th === 'desert' || th === 'tokyo' || th === 'monaco') {
    const ro = TX.asphalt(th === 'desert' ? 'desert' : 'industrial', false);
    const rmat = new THREE.MeshStandardMaterial({ map: ro.map, normalMap: ro.normal, roughnessMap: ro.rough, color: th === 'desert' ? 0xb09080 : 0xbbbbbb, roughness: 1.0 });
    makeReflective(rmat, R, 0.7, { macro: 0.25 });
    for (const s of [-1, 1]) {
      const g = ribbon(track, s * (track.half + 0.4), s * (track.wallDist + 0.5), 0.008, Math.max(4, (track.wallDist + 0.1 - track.half) * 2));
      const m = new THREE.Mesh(g, rmat); m.receiveShadow = true; root.add(m);
    }
  }

  // ---------- kerbler
  const curbMat = new THREE.MeshStandardMaterial({ map: TX.curb(), normalMap: TX.curbNormal(), roughness: 0.55 });
  makeReflective(curbMat, R, 0.6, { macro: 0.08, puddles: 0.2 });
  const segs = [];
  let start = -1;
  for (let i = 0; i <= track.N; i++) {
    const on = i < track.N && track.curbMask[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) { segs.push([start, i]); start = -1; }
  }
  for (const [a, b] of segs) {
    for (const s of [-1, 1]) {
      const pos = [], uv = [], idx = [];
      for (let i = a; i <= b; i++) {
        const k = i % track.N;
        const x = track.x[k], z = track.z[k], rx = -track.tz[k], rz = track.tx[k];
        const o1 = s * (track.half - 0.2), o2 = s * (track.half + 1.3);
        pos.push(x + rx * o1, 0.02, z + rz * o1, x + rx * o2, 0.06, z + rz * o2);
        const v = (i - a) * track.step / 4;
        uv.push(0, v, 1, v);
        if (i < b) { const j = (i - a) * 2; if (s < 0) idx.push(j, j + 2, j + 1, j + 1, j + 2, j + 3); else idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, curbMat); m.receiveShadow = true; root.add(m);
    }
  }

  // ---------- bariyerler
  const wd = track.wallDist + 0.3;
  if (th === 'city' || th === 'tokyo') {
    const wt = TX.concreteWall(th);
    const wm = new THREE.MeshStandardMaterial({ map: wt, normalMap: TX.concreteWallNormal(th), roughness: 0.85, side: THREE.DoubleSide });
    for (const s of [-1, 1]) { const m = new THREE.Mesh(wallGeo(track, s * wd, 1.15, 10), wm); m.castShadow = true; m.receiveShadow = true; root.add(m); }
    // üst tel çit
    const fm = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
    for (const s of [-1, 1]) root.add(new THREE.Mesh(wallGeo(track, s * (wd + 0.05), 2.2, 4, 1.15), fm));
  } else if (th === 'industrial') {
    const tm = new THREE.MeshStandardMaterial({ map: TX.tireWall(), roughness: 0.9, side: THREE.DoubleSide });
    for (const s of [-1, 1]) { const m = new THREE.Mesh(wallGeo(track, s * wd, 0.9, 2.4), tm); m.castShadow = true; root.add(m); }
  } else if (th === 'forest') {
    // forestScenery: taş duvar / beton blok / şeritli bariyer
  } else {
    const am = new THREE.MeshStandardMaterial({ map: TX.armco(), normalMap: TX.armcoNormal(), metalness: 0.75, roughness: 0.38, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(wallGeo(track, s * wd, 0.36, 4, 0.45), am); m.castShadow = true; root.add(m);
      const m2 = new THREE.Mesh(wallGeo(track, s * wd, 0.36, 4, 0.95), am); m2.castShadow = true; root.add(m2);
    }
    // direkler
    const posts = [];
    for (let i = 0; i < track.N; i += 2) for (const s of [-1, 1]) {
      const p = track.pointAt(i, s * (wd + 0.12)); posts.push({ x: p.x, z: p.z, y: 0.65, r: p.heading });
    }
    root.add(instanced(new THREE.BoxGeometry(0.1, 1.3, 0.1), new THREE.MeshStandardMaterial({ color: 0x777c82, metalness: 0.6, roughness: 0.5 }), posts, false));
    if (th === 'monaco') {
      // sokak pisti: bariyer üstü yüksek tel çit + kırmızı-beyaz alt şerit
      const fm = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
      for (const s of [-1, 1]) root.add(new THREE.Mesh(wallGeo(track, s * (wd + 0.08), 2.4, 4, 1.3), fm));
      const rw = new THREE.MeshStandardMaterial({ map: TX.curb(), roughness: 0.6, side: THREE.DoubleSide });
      rw.map = rw.map.clone(); rw.map.needsUpdate = true; rw.map.rotation = Math.PI / 2; rw.map.repeat.set(1, 0.5);
      for (const s of [-1, 1]) root.add(new THREE.Mesh(wallGeo(track, s * (wd - 0.02), 0.3, 2), rw));
      const fp = [];
      for (let i = 0; i < track.N; i += 3) for (const s of [-1, 1]) { const p = track.pointAt(i, s * (wd + 0.1)); fp.push({ x: p.x, z: p.z, y: 1.3 + 1.2, r: p.heading }); }
      root.add(instanced(new THREE.BoxGeometry(0.08, 2.4, 0.08), new THREE.MeshStandardMaterial({ color: 0x5d636a, metalness: 0.6, roughness: 0.5 }), fp, false));
    }
  }

  // ---------- bayraklar (start düzlüğü)
  if (th !== 'forest') addFlags(track, root, rand);

  // ---------- start/finish
  const sp = track.pointAt(0);
  const chk = new THREE.Mesh(new THREE.PlaneGeometry(track.width + 0.8, 2.4), new THREE.MeshStandardMaterial({ map: TX.checker(), roughness: 0.6 }));
  chk.rotation.x = -Math.PI / 2; chk.rotation.z = sp.heading;
  chk.position.set(sp.x, 0.018, sp.z);
  root.add(chk);
  // ızgara kutuları
  const gridMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 });
  for (let k = 0; k < 8; k++) {
    const gp = gridSlot(track, k);
    const box = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.18), gridMat);
    box.rotation.x = -Math.PI / 2; box.rotation.z = gp.heading;
    box.position.set(gp.x + Math.sin(gp.heading) * 2.6, 0.02, gp.z + Math.cos(gp.heading) * 2.6);
    root.add(box);
  }
  // kemer (gantry)
  const gantry = new THREE.Group();
  const gw = track.width + 4;
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2e35, metalness: 0.7, roughness: 0.35 });
  for (const s of [-1, 1]) {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.8, 8, 0.8), steel); pil.position.set(s * gw / 2, 4, 0); pil.castShadow = true; gantry.add(pil);
  }
  const beamM = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.8, 1.6, 1.0), steel); beamM.position.y = 7.6; beamM.castShadow = true; gantry.add(beamM);
  const sign = document.createElement('canvas'); sign.width = 1024; sign.height = 128;
  const sg = sign.getContext('2d');
  const grd = sg.createLinearGradient(0, 0, 1024, 0); grd.addColorStop(0, '#ff2e88'); grd.addColorStop(1, '#00c2ff');
  sg.fillStyle = '#07080c'; sg.fillRect(0, 0, 1024, 128);
  sg.fillStyle = grd; sg.font = 'bold italic 88px Arial'; sg.textAlign = 'center'; sg.fillText('APEX RACING', 512, 98);
  const st = new THREE.CanvasTexture(sign); st.colorSpace = THREE.SRGBColorSpace;
  const signMat = new THREE.MeshStandardMaterial({ map: st, emissive: 0xffffff, emissiveMap: st, emissiveIntensity: night ? 2.2 : 0.9 });
  for (const s of [1, -1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(gw * 0.7, gw * 0.7 / 8), signMat); p.position.set(0, 7.6, s * 0.51); if (s < 0) p.rotation.y = Math.PI; gantry.add(p); }
  // start ışıkları
  for (let k = 0; k < 5; k++) {
    const lm = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff0000, emissiveIntensity: 0 });
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 10), lm);
    l.position.set((k - 2) * 0.8, 6.4, -0.52);
    gantry.add(l);
    out.startLights.push(lm);
  }
  const lb = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.9, 0.3), steel); lb.position.set(0, 6.4, -0.35); gantry.add(lb);
  gantry.position.set(sp.x, 0, sp.z); gantry.rotation.y = sp.heading;
  root.add(gantry);

  // tribün
  const standSide = 1;
  const stand = new THREE.Group();
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.8 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2050c0, roughness: 0.6 });
  const crowd = [];
  for (let row = 0; row < 8; row++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(60, 0.6, 1.4), row % 2 ? standMat : seatMat);
    step.position.set(0, 0.3 + row * 0.6, row * 1.4); step.castShadow = true; step.receiveShadow = true; stand.add(step);
    for (let c = 0; c < 70; c++) if (rand() < 0.75) crowd.push({ x: -29 + c * 0.84 + rand() * 0.2, y: 0.95 + row * 0.6, z: row * 1.4, s: 1, c: new THREE.Color().setHSL(rand(), 0.6, 0.35 + rand() * 0.3) });
  }
  const roofS = new THREE.Mesh(new THREE.BoxGeometry(62, 0.3, 14), steel); roofS.position.set(0, 9, 5); roofS.castShadow = true; stand.add(roofS);
  for (const x of [-30, -10, 10, 30]) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.4, 9, 0.4), steel); c.position.set(x, 4.5, 11); stand.add(c); }
  const _d = new THREE.Object3D();
  const crowdMs = crowdMeshes(crowd.length, (k, m) => { const c = crowd[k]; _d.position.set(c.x, c.y + 0.12, c.z); _d.rotation.set(0, Math.PI + (rand() - 0.5) * 0.4, 0); _d.scale.setScalar(0.92 + rand() * 0.18); _d.updateMatrix(); m.copy(_d.matrix); return c.c; });
  stand.add(...crowdMs);
  out.crowd = crowdMs[0];
  const stp = track.pointAt(-20, standSide * (track.wallDist + 6));
  stand.position.set(stp.x, 0, stp.z);
  out.standPos = new THREE.Vector3(stp.x, 2, stp.z);
  stand.rotation.y = stp.heading - Math.PI / 2 * standSide;
  root.add(stand);

  // ---------- tema
  const clearance = track.wallDist + (th === 'forest' ? 6 : 8);
  const free = (x, z, extra = 0) => Math.abs(track.nearest(x, z, null).lat) > clearance + extra;
  const B = track.bounds, pad = 300;
  const sample = (n, extra, fn) => {
    let tries = 0, got = 0;
    while (got < n && tries < n * 6) {
      tries++;
      const x = B.minX - pad + rand() * (B.maxX - B.minX + pad * 2);
      const z = B.minZ - pad + rand() * (B.maxZ - B.minZ + pad * 2);
      if (free(x, z, extra)) { fn(x, z); got++; }
    }
  };

  if (th === 'snow') {
    const tg = [colored(new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(0, 1.5, 0), 0x3a2a20)];
    for (let k = 0; k < 3; k++) {
      tg.push(colored(new THREE.ConeGeometry(2.6 - k * 0.6, 3.4, 8).translate(0, 3.2 + k * 1.9, 0), [0x1d3b2a, 0x24452f, 0x2a5035][k]));
      tg.push(colored(new THREE.ConeGeometry(2.0 - k * 0.55, 1.2, 8).translate(0, 4.3 + k * 1.9, 0), 0xf4f7fb));
    }
    const treeGeo = mergeGeometries(tg);
    const trees = [];
    sample(1500, 0, (x, z) => trees.push({ x, z, s: 0.8 + rand() * 1.3, r: rand() * 6 }));
    root.add(instanced(treeGeo, windSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 0.25, 9, 1.5, 0.01), trees));
    const piles = [];
    for (let i = 0; i < track.N; i += 3) for (const sd of [-1, 1]) { const p = track.pointAt(i, sd * (track.wallDist + 1.6 + rand())); piles.push({ x: p.x, z: p.z, y: -0.3, s: 1 + rand() * 0.8, r: rand() * 6 }); }
    root.add(instanced(new THREE.SphereGeometry(1.2, 8, 5), new THREE.MeshStandardMaterial({ color: 0xf2f6fa, roughness: 0.9 }), piles, false));
    mountains(root, track, rand, 0x7d8898, true);
  } else if (th === 'forest') {
    forestScenery(track, root, out, { night, rand, free, sample, wet });
  } else if (th === 'desert') {
    const mesas = [];
    sample(70, 60, (x, z) => mesas.push({ x, z, sx: 20 + rand() * 50, sy: 15 + rand() * 50, sz: 20 + rand() * 50, r: rand() * 6 }));
    const mg = new THREE.CylinderGeometry(0.8, 1, 1, 7, 3); mg.translate(0, 0.5, 0);
    jitter(mg, 0.12, rand);
    root.add(instanced(mg, new THREE.MeshStandardMaterial({ color: 0xb0603a, roughness: 0.95, flatShading: true }), mesas));
    const cg = mergeGeometries([
      new THREE.CylinderGeometry(0.3, 0.35, 4, 8).translate(0, 2, 0),
      new THREE.CylinderGeometry(0.2, 0.2, 1.6, 6).rotateZ(Math.PI / 2).translate(0.7, 2.2, 0),
      new THREE.CylinderGeometry(0.2, 0.2, 1.4, 6).translate(1.4, 2.9, 0),
    ]);
    const cacti = [];
    sample(400, 0, (x, z) => cacti.push({ x, z, s: 0.7 + rand() * 0.8, r: rand() * 6 }));
    root.add(instanced(cg, new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.8 }), cacti));
    const rocks = [];
    sample(300, 0, (x, z) => rocks.push({ x, z, s: 0.5 + rand() * 3, r: rand() * 6 }));
    root.add(instanced(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x9a5a3a, roughness: 0.95, flatShading: true }), rocks));
    mountains(root, track, rand, 0xa05a3a, false);
  } else if (th === 'city') {
    const blds = [];
    sample(260, 20, (x, z) => {
      if (z > B.maxZ + 100) return;
      const tall = rand() < 0.25;
      blds.push({ x, z, sx: 16 + rand() * 26, sy: tall ? 60 + rand() * 140 : 12 + rand() * 40, sz: 16 + rand() * 26, r: Math.round(rand() * 4) * Math.PI / 2 + (rand() - 0.5) * 0.2 });
    });
    const bg = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    // pencere UV ölçeği: yükseklik boyunca tekrar
    for (let v = 0; v < 3; v++) {
      const wt = TX.windows(31 + v, night).clone(); wt.needsUpdate = true; wt.repeat.set(3, 6);
      const mat = new THREE.MeshStandardMaterial({ map: wt, roughness: 0.4, metalness: 0.5, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? wt : null, emissiveIntensity: night ? 1.4 : 0 });
      root.add(instanced(bg, mat, blds.filter((_, i) => i % 3 === v)));
    }
    // konteyner yığınları
    const cont = [];
    sample(240, 4, (x, z) => {
      if (z > B.maxZ + 110) return;
      const h = 1 + Math.floor(rand() * 3), r = Math.round(rand() * 2) * Math.PI / 2;
      for (let k = 0; k < h; k++) cont.push({ x, z, y: 1.3 + k * 2.6, sx: 6, sy: 2.6, sz: 2.45, r, c: new THREE.Color().setHSL([0, 0.08, 0.55, 0.6, 0.33][Math.floor(rand() * 5)], 0.6, 0.35) });
    });
    root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.4 }), cont));
    // vinçler
    const crane = new THREE.MeshStandardMaterial({ color: 0xd8a018, roughness: 0.5, metalness: 0.6 });
    for (let k = 0; k < 6; k++) {
      let x, z, t = 0; do { x = B.minX - 100 + rand() * (B.maxX - B.minX + 200); z = B.minZ - 100 + rand() * (B.maxZ - B.minZ + 200); t++; } while (!free(x, z, 25) && t < 50);
      const c = new THREE.Group();
      for (const dx of [-5, 5]) for (const dz of [-5, 5]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.8, 36, 0.8), crane); l.position.set(dx, 18, dz); c.add(l); }
      const bm = new THREE.Mesh(new THREE.BoxGeometry(60, 3, 3), crane); bm.position.set(10, 36, 0); c.add(bm);
      const lt = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2020 })); lt.position.set(40, 38, 0); c.add(lt);
      c.position.set(x, 0, z); c.rotation.y = rand() * 6; c.traverse(o => { if (o.isMesh) o.castShadow = true; });
      root.add(c);
    }
    // su
    const wtex = TX.water().clone(); wtex.needsUpdate = true; wtex.repeat.set(40, 40);
    const wn = TX.waterNormal().clone(); wn.needsUpdate = true; wn.repeat.set(500, 240); out.waterN = wn;
    const wmat = new THREE.MeshStandardMaterial({ map: wtex, normalMap: wn, normalScale: new THREE.Vector2(0.35, 0.35), color: 0x557788, roughness: 0.08, metalness: 0.3 });
    makeReflective(wmat, R, 1.0, { macro: 0, puddles: 0 });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 1400), wmat);
    water.rotation.x = -Math.PI / 2; water.position.set(0, 0.03, B.maxZ + 820);
    root.add(water);
    out.water = wtex;
  } else if (th === 'industrial') {
    const wh = [];
    sample(60, 25, (x, z) => wh.push({ x, z, sx: 30 + rand() * 40, sy: 10 + rand() * 10, sz: 20 + rand() * 30, r: Math.round(rand() * 4) * Math.PI / 2 }));
    const corr = document.createElement('canvas'); corr.width = 64; corr.height = 64;
    const cg2 = corr.getContext('2d'); for (let x = 0; x < 64; x += 8) { cg2.fillStyle = x % 16 ? '#8c939a' : '#6f767d'; cg2.fillRect(x, 0, 8, 64); }
    const ct = new THREE.CanvasTexture(corr); ct.wrapS = ct.wrapT = THREE.RepeatWrapping; ct.repeat.set(10, 2); ct.colorSpace = THREE.SRGBColorSpace;
    root.add(instanced(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ map: ct, roughness: 0.6, metalness: 0.5 }), wh));
    const cont = [];
    sample(200, 4, (x, z) => { const h = 1 + Math.floor(rand() * 2), r = rand() * 6; for (let k = 0; k < h; k++) cont.push({ x, z, y: 1.3 + k * 2.6, sx: 6, sy: 2.6, sz: 2.45, r, c: new THREE.Color().setHSL(rand(), 0.55, 0.38) }); });
    root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.4 }), cont));
  }

  // ---------- koniler (drift arenası) ve sokak lambaları
  if (th === 'industrial') {
    const cones = [];
    for (let i = 0; i < track.N; i += 6) for (const s of [-1, 1]) {
      if (!track.curbMask[i]) continue;
      const p = track.pointAt(i, s * (track.half + 2.2)); cones.push({ x: p.x, z: p.z, s: 1 });
    }
    const cgeo = mergeGeometries([colored(new THREE.ConeGeometry(0.22, 0.7, 10).translate(0, 0.35, 0), 0xff5a00), colored(new THREE.BoxGeometry(0.5, 0.04, 0.5).translate(0, 0.02, 0), 0x111111)]);
    root.add(instanced(cgeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), cones));
  }
  const lampEvery = th === 'city' ? 18 : th === 'tokyo' ? 16 : th === 'monaco' ? 18 : th === 'industrial' ? 22 : 30;
  if (th !== 'forest' || night) {
    const posts = [], heads = [];
    for (let i = 0; i < track.N; i += lampEvery) {
      if (inTun(i)) continue;
      const s = (i / lampEvery) % 2 ? 1 : -1;
      const p = track.pointAt(i, s * (track.wallDist + 1.6));
      const h = track.pointAt(i, s * (track.wallDist - 1.2));
      const a = track.pointAt(i, s * (track.wallDist + 0.2));
      posts.push({ x: p.x, z: p.z, y: 5, r: p.heading });
      heads.push({ x: h.x, z: h.z, y: 9.6, r: p.heading, ax: a.x, az: a.z });
      lamps.push(track.pointAt(i, s * (track.half - 2)));
    }
    const pm = new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.4 });
    root.add(instanced(new THREE.CylinderGeometry(0.12, 0.18, 10, 8), pm, posts));
    root.add(instanced(new THREE.BoxGeometry(0.25, 0.2, 3.2), pm, heads.map(h => ({ x: h.ax, z: h.az, y: 10, r: h.r + Math.PI / 2 }))));
    const hm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd9a0, emissiveIntensity: night ? 6 : 0.2 });
    root.add(instanced(new THREE.BoxGeometry(1.2, 0.06, 0.45), hm, heads.map(h => ({ ...h, y: 9.88 })), false));
    if (night) {
      // ışık havuzları (gerçek ışık yerine yüzey dekalı)
      const pool = new THREE.MeshBasicMaterial({ map: TX.radial('#ffcf8a', 'pool'), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
      const pools = lamps.map(l => ({ x: l.x, z: l.z, y: 0.025, s: 1 }));
      const pg = new THREE.PlaneGeometry(22, 22).rotateX(-Math.PI / 2);
      const pmesh = instanced(pg, pool, pools, false); pmesh.receiveShadow = false; pmesh.renderOrder = 1;
      root.add(pmesh);
      // birkaç gerçek nokta ışık (başlangıç bölgesi)
      for (let k = 0; k < 4; k++) {
        const L = lamps[(k * 3) % lamps.length];
        const pl = new THREE.PointLight(0xffd29a, 60, 40, 2);
        pl.position.set(L.x, 8, L.z);
        root.add(pl);
      }
    }
  }


  // ---------- yarış pisti detayları
  const landOk = th === 'monaco' ? (x, z) => !monacoWater(x, z, 4) : null;
  trackside(track, root, out, { th, night, rand, R, tunRange, landOk });
  if (tunRange) buildTunnel(track, root, out, tunRange[0], tunRange[1] - tunRange[0], night);

  root.traverse(o => { if (o.isMesh && o.geometry && !o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); });
  out.reflectHidden = [];
  if (th === 'tokyo') tokyoScenery(track, root, out, { night, rand, free, sample, B });
  if (th === 'monaco') monacoScenery(track, root, out, { night, rand, free, R, wet });
  out.cheer = CHEER;
  out.update = (dt, t, pos) => {
    WIND.value = t;
    if (out.water) out.water.offset.set(t * 0.01, t * 0.006);
    if (out.waterN) out.waterN.offset.set(-t * 0.05, t * 0.08);
    if (out.petals && pos) out.petals.update(dt, t, pos);
    if (out.anim) out.anim(dt, t);
  };
  return out;
}

export function gridSlot(track, k) {
  const row = Math.floor(k / 2), col = k % 2;
  const i = track.wrap(-6 - row * 4 - col * 2);
  const lat = (col ? 1 : -1) * Math.min(3.2, track.half - 2);
  const p = track.pointAt(i, lat);
  return { ...p, i };
}

function jitter(g, amt, rand) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { if (p.getY(i) > 0.05) { p.setX(i, p.getX(i) * (1 + (rand() - 0.5) * amt)); p.setZ(i, p.getZ(i) * (1 + (rand() - 0.5) * amt)); } }
  g.computeVertexNormals();
}

function mountains(root, track, rand, color, snow, keep) {
  const B = track.bounds;
  const cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2;
  const rad = Math.max(B.maxX - B.minX, B.maxZ - B.minZ) / 2 + 700;
  const geos = [];
  for (let k = 0; k < 26; k++) {
    const a = k / 26 * Math.PI * 2 + rand() * 0.2;
    const h = 180 + rand() * 320, r = 200 + rand() * 260;
    const g = new THREE.ConeGeometry(r, h, 9, 5);
    g.translate(0, h / 2 - 5, 0);
    const p = g.attributes.position;
    const col = new Float32Array(p.count * 3);
    const base = new THREE.Color(color), sn = new THREE.Color(0xf2f5f8);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y > 1 && y < h - 2) { p.setX(i, p.getX(i) * (0.8 + rand() * 0.4)); p.setZ(i, p.getZ(i) * (0.8 + rand() * 0.4)); p.setY(i, y + (rand() - 0.5) * 20); }
      const t = y / h;
      const c = snow && t > 0.68 ? sn : base.clone().multiplyScalar(0.7 + t * 0.5);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mx = cx + Math.cos(a) * rad * (1 + rand() * 0.3), mz = cz + Math.sin(a) * rad * (1 + rand() * 0.3);
    if (keep && !keep(mx, mz)) continue;
    g.translate(mx, 0, mz);
    geos.push(g);
  }
  const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
  m.geometry.computeVertexNormals();
  root.add(m);
}

// ------------------------------------------------------------
//  Pist kenarı: fren tabelaları, reklam panoları, köprüler, tünel
// ------------------------------------------------------------
const BRANDS = [
  ['NITRO-X', '#0b1a3a', '#4aa8ff'], ['TURBOMAX', '#1a0b0b', '#ff4d2e'], ['VOLTA OIL', '#0b2a1a', '#3ddc84'], ['KESTREL TYRES', '#151515', '#ffc94a'],
  ['APEX RACING', '#05060a', '#ff2e88'], ['HYPERDRIVE', '#120a2a', '#b28bff'], ['GRIP+', '#f2f2f2', '#d0161b'], ['SPECTRE ENERGY', '#0a0a0a', '#00d4ff'],
];
const brandTex = {};
function brandTexture(i) {
  if (brandTex[i]) return brandTex[i];
  const [name, bg, fg] = BRANDS[i % BRANDS.length];
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 1024, 256);
  const gr = g.createLinearGradient(0, 0, 1024, 0); gr.addColorStop(0, fg); gr.addColorStop(1, '#ffffff');
  g.fillStyle = fg; g.fillRect(0, 0, 1024, 18); g.fillRect(0, 238, 1024, 18);
  g.save(); g.transform(1, 0, -0.25, 1, 60, 0);
  g.fillStyle = gr; g.font = 'italic 900 150px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(name, 512, 132);
  g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  brandTex[i] = t; return t;
}
function boardTex(txt) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#d0161b'; g.lineWidth = 12; g.strokeRect(6, 6, 116, 116);
  g.fillStyle = '#111'; g.font = 'bold 60px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function trackside(track, root, out, { th, night, rand, tunRange, landOk }) {
  const N = track.N, step = track.step;
  const absC = new Float32Array(N);
  for (let i = 0; i < N; i++) { let m = 0; for (let k = -4; k <= 4; k++) m += Math.abs(track.curv[(i + k + N) % N]); absC[i] = m / 9; }
  const isCorner = (i) => absC[(i + N) % N] > 1 / 150;
  const steel = new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.4 });
  const emis = night ? 0.9 : 0.12;

  // köşeleri bul (önünde en az 120 m düzlük olan viraj başları)
  const corners = [];
  for (let i = 0; i < N; i++) {
    if (!isCorner(i) || isCorner(i - 1)) continue;
    let straight = true;
    for (let k = 2; k < Math.round(120 / step); k += 2) if (isCorner(i - k)) { straight = false; break; }
    if (straight) corners.push(i);
  }
  // fren tabelaları
  const bt = { 150: boardTex('150'), 100: boardTex('100'), 50: boardTex('50') };
  const bm = {}; for (const k in bt) bm[k] = new THREE.MeshStandardMaterial({ map: bt[k], roughness: 0.6, emissive: 0xffffff, emissiveMap: bt[k], emissiveIntensity: night ? 0.35 : 0 });
  const postGeo = new THREE.BoxGeometry(0.1, 1.4, 0.1);
  for (const ci of corners) {
    const dir = Math.sign(track.curv[ci]) || 1;
    const side = -dir; // dış taraf
    for (const d of [150, 100, 50]) {
      const i = track.wrap(ci - Math.round(d / step));
      const p = track.pointAt(i, side * (track.wallDist + 1.0));
      const g = new THREE.Group();
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), bm[d]);
      pl.position.y = 1.6; g.add(pl);
      const post = new THREE.Mesh(postGeo, steel); post.position.y = 0.7; g.add(post);
      g.position.set(p.x, 0, p.z); g.rotation.y = p.heading + Math.PI;
      root.add(g);
    }
  }

  // reklam panoları (düzlüklerde)
  let last = -999;
  const panelGeo = new THREE.PlaneGeometry(9, 2.4);
  for (let i = 10; i < N; i += 3) {
    if (th === 'forest') break;
    if (isCorner(i) || i - last < Math.round(70 / step)) continue;
    if (Math.abs(i - 0) < 30 || N - i < 30) continue;
    last = i;
    const side = (Math.floor(i / 7) % 2) ? 1 : -1;
    const p = track.pointAt(i, side * (track.wallDist + 2.4));
    const k = Math.floor(rand() * BRANDS.length);
    const tex = brandTexture(k);
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: emis, roughness: 0.5 });
    const g = new THREE.Group();
    const pan = new THREE.Mesh(panelGeo, mat); pan.position.y = 2.6; g.add(pan);
    const back = new THREE.Mesh(new THREE.BoxGeometry(9.2, 2.6, 0.15), steel); back.position.set(0, 2.6, -0.1); back.castShadow = true; g.add(back);
    for (const x of [-3.6, 3.6]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.5, 0.18), steel); l.position.set(x, 0.75, -0.1); g.add(l); }
    g.position.set(p.x, 0, p.z);
    // yaklaşan sürücüye dönük (açılı)
    g.rotation.y = p.heading + Math.PI - side * 0.55;
    root.add(g);
  }

  // köprüler (sponsor kemerleri)
  const bridgeAt = [0.22, 0.47, 0.73].map(f => Math.round(f * N)).filter(b => !tunRange || b < tunRange[0] - 30 || b > tunRange[1] + 30);
  for (const bi of bridgeAt) {
    const i = track.wrap(bi);
    const p = track.pointAt(i, 0);
    const span = track.wallDist * 2 + 4;
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.2, 8.5, 1.6), steel); pil.position.set(s * span / 2, 4.25, 0); pil.castShadow = true; g.add(pil);
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 1.4, 3.2), new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.6, roughness: 0.5 }));
    deck.position.y = 8.2; deck.castShadow = true; g.add(deck);
    // korkuluk
    for (const z of [-1.5, 1.5]) { const r = new THREE.Mesh(new THREE.BoxGeometry(span + 1.2, 0.6, 0.06), steel); r.position.set(0, 9.2, z); g.add(r); }
    const k = Math.floor(rand() * BRANDS.length);
    const tex = brandTexture(k);
    const bmat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: emis + 0.1 });
    for (const z of [1.62, -1.62]) { const ban = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(span * 0.8, 22), 1.3), bmat); ban.position.set(0, 8.2, z); if (z < 0) ban.rotation.y = Math.PI; g.add(ban); }
    // köprü altı ışıklar
    if (night) for (let x = -span / 2 + 3; x < span / 2 - 2; x += 4) { const l = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.3), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d0, emissiveIntensity: 5 })); l.position.set(x, 7.45, 0); g.add(l); }
    g.position.set(p.x, 0, p.z); g.rotation.y = p.heading;
    root.add(g);
  }

  // ek tribünler (virajlarda)
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.8 });
  const crowdList = [];
  const picks = th === 'forest' ? [] : corners.slice(0, 3);
  for (const ci of picks) {
    const dir = Math.sign(track.curv[ci]) || 1;
    const side = -dir;
    const i = track.wrap(ci + Math.round(20 / step));
    const p = track.pointAt(i, side * (track.wallDist + 7));
    if (landOk) {
      const q = track.pointAt(i, side * (track.wallDist + 16));
      if (!landOk(p.x, p.z) || !landOk(q.x, q.z) || (tunRange && i > tunRange[0] - 20 && i < tunRange[1] + 20)) continue;
      (out.reserved || (out.reserved = [])).push([(p.x + q.x) / 2, (p.z + q.z) / 2, 20]);
    }
    const g = new THREE.Group();
    for (let row = 0; row < 6; row++) {
      const stp = new THREE.Mesh(new THREE.BoxGeometry(34, 0.6, 1.4), standMat);
      stp.position.set(0, 0.3 + row * 0.6, row * 1.4); stp.receiveShadow = true; stp.castShadow = true; g.add(stp);
      for (let c = 0; c < 40; c++) if (rand() < 0.7) crowdList.push({ g, x: -16.5 + c * 0.84, y: 0.95 + row * 0.6, z: row * 1.4 });
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(35, 0.25, 9), steel); roof.position.set(0, 7, 3.5); roof.castShadow = true; g.add(roof);
    for (const x of [-17, 0, 17]) { const col = new THREE.Mesh(new THREE.BoxGeometry(0.3, 7, 0.3), steel); col.position.set(x, 3.5, 8); g.add(col); }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = side > 0 ? p.heading - Math.PI / 2 : p.heading + Math.PI / 2;
    root.add(g);
    g.userData.crowd = true;
  }
  // seyirciler (tüm ek tribünler için tek instanced mesh, dünya koordinatında)
  if (crowdList.length) {
    const d = new THREE.Object3D(), col = new THREE.Color();
    const ms = crowdMeshes(crowdList.length, (k, m) => {
      const c = crowdList[k];
      c.g.updateMatrixWorld(true);
      d.position.set(c.x + (rand() - 0.5) * 0.2, c.y + 0.12, c.z); d.rotation.set(0, Math.PI + (rand() - 0.5) * 0.4, 0); d.scale.setScalar(0.9 + rand() * 0.2); d.updateMatrix();
      m.copy(d.matrix).premultiply(c.g.matrixWorld);
      return col.setHSL(rand(), 0.6, 0.35 + rand() * 0.3);
    });
    root.add(...ms);
  }

  // tünel (şehir pisti)
  if (th === 'city') {
    let best = -1, bestScore = Infinity;
    const len = Math.round(170 / step);
    for (let i = 0; i < N; i += 4) {
      if (i < 120 || i > N - 120 - len) continue;
      if (bridgeAt.some(b => Math.abs(b - i - len / 2) < len)) continue;
      let sc = 0; for (let k = 0; k < len; k += 2) sc += absC[(i + k) % N];
      if (sc < bestScore) { bestScore = sc; best = i; }
    }
    if (best >= 0) buildTunnel(track, root, out, best, len, night);
  }
}

function buildTunnel(track, root, out, a, len, night) {
  const N = track.N, bEnd = a + len;
  const wd = track.wallDist + 0.6, H = 6.4;
  const concrete = new THREE.MeshStandardMaterial({ color: 0x6a6e74, roughness: 0.9, side: THREE.DoubleSide });
  const mk = (fn) => {
    const pos = [], idx = [];
    for (let i = a; i <= bEnd; i++) {
      const k = i % N, x = track.x[k], z = track.z[k], rx = -track.tz[k], rz = track.tx[k];
      for (const [lat, y] of fn) pos.push(x + rx * lat, y, z + rz * lat);
      if (i < bEnd) { const j = (i - a) * fn.length; for (let q = 0; q < fn.length - 1; q++) idx.push(j + q, j + q + fn.length, j + q + 1, j + q + 1, j + q + fn.length, j + q + 1 + fn.length); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const shell = new THREE.Mesh(mk([[-wd, 0], [-wd, H * 0.8], [-wd * 0.7, H], [wd * 0.7, H], [wd, H * 0.8], [wd, 0]]), concrete);
  shell.castShadow = true; shell.receiveShadow = true;
  root.add(shell);
  const outer = new THREE.Mesh(mk([[-wd - 0.8, 0], [-wd - 0.8, H + 1], [wd + 0.8, H + 1], [wd + 0.8, 0]]), new THREE.MeshStandardMaterial({ color: 0x8c877c, roughness: 0.95, side: THREE.DoubleSide }));
  outer.castShadow = true;
  root.add(outer);
  // ağız çerçeveleri
  const frameM = new THREE.MeshStandardMaterial({ color: 0x8a8d90, roughness: 0.85 });
  for (const i of [a, bEnd]) {
    const p = track.pointAt(i, 0);
    const fr = new THREE.Mesh(new THREE.BoxGeometry(wd * 2 + 3, 1.6, 1.2), frameM);
    fr.position.set(p.x, H + 0.4, p.z); fr.rotation.y = p.heading; fr.castShadow = true; root.add(fr);
  }
  // tavan ışık şeritleri
  const lm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe2b0, emissiveIntensity: 6 });
  const lg = new THREE.BoxGeometry(0.25, 0.06, 3);
  const lights = [];
  for (let i = a + 2; i < bEnd; i += 4) for (const s of [-1, 1]) { const p = track.pointAt(i, s * wd * 0.62); lights.push({ x: p.x, z: p.z, y: H - 0.05, r: p.heading }); }
  root.add(instanced(lg, lm, lights, false));
  // birkaç gerçek ışık
  for (let i = a + 10; i < bEnd; i += 28) { const p = track.pointAt(i, 0); const pl = new THREE.PointLight(0xffd9a0, 90, 30, 2); pl.position.set(p.x, H - 0.6, p.z); root.add(pl); }
  out.tunnel = { a, b: bEnd };
}

// ============================================================
//  TOKYO: sakura, düşen yapraklar, neon tabelalar, torii, pagoda, kule
// ============================================================
const JP_SIGNS = [['ラーメン', '#ff2e55'], ['カラオケ', '#ff8a00'], ['寿司', '#00d4ff'], ['居酒屋', '#ffcf3a'], ['ホテル', '#b28bff'], ['ゲーム', '#3ddc84'], ['東京', '#ff2e88'], ['薬', '#4aa8ff'], ['焼肉', '#ff5533'], ['喫茶', '#ffd9a0'], ['本屋', '#7ee0ff'], ['駐車場', '#ffffff']];
function signTexture(i, vertical) {
  const [txt, col] = JP_SIGNS[i % JP_SIGNS.length];
  const c = document.createElement('canvas');
  c.width = vertical ? 128 : 512; c.height = vertical ? 512 : 128;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0a10'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = col; g.lineWidth = 8; g.strokeRect(6, 6, c.width - 12, c.height - 12);
  g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 18;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `bold ${vertical ? 86 : 78}px "Hiragino Sans", "Yu Gothic", "Noto Sans JP", "MS Gothic", sans-serif`;
  if (vertical) { const ch = [...txt]; const step = 440 / Math.max(ch.length, 1); ch.forEach((k, n) => g.fillText(k, 64, 40 + step * (n + 0.5))); }
  else g.fillText(txt, 256, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function sakuraGeometry(rand) {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.16, 0.3, 3.2, 7); trunk.translate(0, 1.6, 0);
  parts.push(colored(trunk, 0x3b2a24));
  for (let k = 0; k < 3; k++) {
    const br = new THREE.CylinderGeometry(0.06, 0.12, 2.2, 5); br.translate(0, 1.1, 0);
    br.rotateZ(0.7 + k * 0.15); br.rotateY(k * 2.1); br.translate(0, 2.8, 0);
    parts.push(colored(br, 0x3b2a24));
  }
  const pinks = [0xf7c6d9, 0xf4a7c3, 0xfbd9e6, 0xf9b4cc, 0xfde8ef];
  for (let k = 0; k < 8; k++) {
    let blob = new THREE.IcosahedronGeometry(1, 2);
    const a = k / 8 * Math.PI * 2, rr = k === 0 ? 0 : 1.5 + rand() * 0.6;
    const sc = 1.1 + rand() * 0.7;
    blob.scale(sc, sc * 0.75, sc);
    blob.translate(Math.cos(a) * rr, 3.9 + rand() * 1.1 + (k === 0 ? 0.8 : 0), Math.sin(a) * rr);
    // köşeleri hafif dağıt (organik)
    const p = blob.attributes.position;
    for (let i = 0; i < p.count; i++) { p.setX(i, p.getX(i) + (rand() - 0.5) * 0.25); p.setY(i, p.getY(i) + (rand() - 0.5) * 0.2); p.setZ(i, p.getZ(i) + (rand() - 0.5) * 0.25); }
    blob.deleteAttribute('normal'); blob.deleteAttribute('uv');
    blob = mergeVertices(blob); blob.computeVertexNormals();
    // çiçek kümeleri: tepe noktası başına ton farkı
    const base = new THREE.Color(pinks[k % pinks.length]), cc = new THREE.Color();
    const col = new Float32Array(blob.attributes.position.count * 3);
    for (let i = 0; i < blob.attributes.position.count; i++) { cc.copy(base).offsetHSL((rand() - 0.5) * 0.02, (rand() - 0.5) * 0.1, (rand() - 0.5) * 0.12); col.set([cc.r, cc.g, cc.b], i * 3); }
    blob.setAttribute('color', new THREE.BufferAttribute(col, 3));
    blob.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(blob.attributes.position.count * 2), 2));
    parts.push(blob);
  }
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}

class Petals {
  constructor(root, count = 2600) {
    const pos = new Float32Array(count * 3), data = new Float32Array(count * 2);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) { pos.set([(Math.random() - 0.5) * 110, Math.random() * 22, (Math.random() - 0.5) * 110], i * 3); data.set([Math.random() * 6.28, 0.6 + Math.random() * 0.8], i * 2); seed[i] = i; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('pdata', new THREE.BufferAttribute(data, 2));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uCenter: { value: new THREE.Vector2() } },
      // hareket tamamen GPU'da: süzülme, salınım ve oyuncu çevresinde sarmalama
      vertexShader: `attribute vec2 pdata; attribute float seed; varying float vRot; varying float vShade; uniform float uTime; uniform float uScale; uniform vec2 uCenter;
        void main(){
          vec3 p = position;
          p.y = mod(p.y - uTime * 0.7 * pdata.y, 22.0);
          p.x += uTime * 1.2 - cos(uTime * 0.8 + seed);
          p.z += sin(uTime * 0.6 + seed * 0.3);
          p.x = uCenter.x + mod(p.x - uCenter.x + 55.0, 110.0) - 55.0;
          p.z = uCenter.y + mod(p.z - uCenter.y + 55.0, 110.0) - 55.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = 0.16 * pdata.y * uScale / max(1.0, -mv.z); vRot = pdata.x + uTime * (1.5 + pdata.y); vShade = pdata.y; }`,
      fragmentShader: `varying float vRot; varying float vShade;
        void main(){ vec2 c = gl_PointCoord - 0.5; float s = sin(vRot), co = cos(vRot); vec2 r = vec2(c.x * co - c.y * s, c.x * s + c.y * co);
          r.x *= 1.0 + 0.6 * abs(sin(vRot * 0.7)); float d = length(r * vec2(1.0, 1.9)); if (d > 0.45) discard;
          vec3 col = mix(vec3(0.98, 0.62, 0.76), vec3(0.93, 0.45, 0.64), vShade - 0.6);
          gl_FragColor = vec4(col, smoothstep(0.45, 0.3, d)); }`,
    });
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 6;
    root.add(this.pts);
    this.count = count; this.center = new THREE.Vector3();
  }
  update(dt, t, p) {
    this.mat.uniforms.uTime.value = t;
    this.mat.uniforms.uCenter.value.set(p.x, p.z);
  }
}

function tokyoScenery(track, root, out, { night, rand, free }) {
  const N = track.N, wd = track.wallDist;
  // ---- sakura ağaçları (kaldırım boyunca)
  const sGeo = sakuraGeometry(rand);
  const sMat = windSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: night ? 0x220a12 : 0x000000 }), 0.22, 6, 1.2, 0.03);
  const trees = [];
  for (let i = 0; i < N; i += 6) for (const sd of [-1, 1]) {
    const p = track.pointAt(i, sd * (wd + 3.4 + rand() * 0.8));
    if (Math.abs(track.nearest(p.x, p.z, i).lat) < wd + 2.2) continue;
    trees.push({ x: p.x, z: p.z, s: 0.85 + rand() * 0.45, r: rand() * 6 });
  }
  // park (pistin içinde açık alanlar)
  const B = track.bounds;
  let parkC = null, parkBest = 0;
  for (let k = 0; k < 400; k++) {
    const x = B.minX + rand() * (B.maxX - B.minX), z = B.minZ + rand() * (B.maxZ - B.minZ);
    const d = Math.abs(track.nearest(x, z, null).lat);
    if (d > parkBest) { parkBest = d; parkC = [x, z]; }
  }
  for (let k = 0; k < 220; k++) {
    const x = (parkC ? parkC[0] : 0) + (rand() - 0.5) * parkBest * 1.6, z = (parkC ? parkC[1] : 0) + (rand() - 0.5) * parkBest * 1.6;
    if (Math.abs(track.nearest(x, z, null).lat) < wd + 7) continue;
    trees.push({ x, z, s: 0.9 + rand() * 0.7, r: rand() * 6 });
  }
  root.add(instanced(sGeo, sMat, trees));
  // yerdeki taçyaprakları
  const fall = [];
  for (let k = 0; k < 5000; k++) {
    const i = Math.floor(rand() * N), sd = rand() < 0.5 ? -1 : 1;
    const lat = sd * (track.half - 0.5 + rand() * (wd - track.half + 4));
    const p = track.pointAt(i, lat);
    fall.push({ x: p.x + (rand() - 0.5) * 2, z: p.z + (rand() - 0.5) * 2, y: 0.03, r: rand() * 6, s: 0.6 + rand() * 0.8 });
  }
  const pg = new THREE.PlaneGeometry(0.14, 0.09).rotateX(-Math.PI / 2);
  const pm = new THREE.MeshStandardMaterial({ color: 0xf6b8cc, roughness: 0.8, side: THREE.DoubleSide });
  root.add(instanced(pg, pm, fall, false));
  // havada düşen taçyaprakları
  out.petals = new Petals(root);

  // ---- bina blokları + neon tabelalar
  const blds = [], signsV = [], signsH = [];
  for (let i = 0; i < N; i += 5) for (const sd of [-1, 1]) {
    const depth = 12 + rand() * 10, wdt = 9 + rand() * 7, h = 10 + rand() * (rand() < 0.2 ? 70 : 32);
    const lat = sd * (wd + 7.5 + depth / 2);
    const p = track.pointAt(i, lat);
    // köşelerde çakışmayı engelle
    const ok = [[0, 0], [wdt / 2, depth / 2], [-wdt / 2, depth / 2], [wdt / 2, -depth / 2], [-wdt / 2, -depth / 2]].every(([a, b]) => {
      const x = p.x + Math.sin(p.heading) * a - Math.cos(p.heading) * b, z = p.z + Math.cos(p.heading) * a + Math.sin(p.heading) * b;
      return Math.abs(track.nearest(x, z, null).lat) > wd + 5.5;
    });
    if (!ok || rand() < 0.15) continue;
    blds.push({ x: p.x, z: p.z, sx: wdt, sy: h, sz: depth, r: p.heading + Math.PI / 2 });
    // cepheye neon tabela
    if (rand() < 0.88) {
      const fp = track.pointAt(i, sd * (wd + 7.2));
      const vertical = rand() < 0.6;
      (vertical ? signsV : signsH).push({ x: fp.x, z: fp.z, y: vertical ? 5 + rand() * Math.min(10, h - 8) : 4 + rand() * 3, r: fp.heading + (sd > 0 ? Math.PI / 2 : -Math.PI / 2), k: Math.floor(rand() * JP_SIGNS.length) });
    }
  }
  // zemin kat dükkân vitrinleri
  const shops = blds.map(b => ({ x: b.x, z: b.z, y: 1.6, sx: b.sx * 0.96, sy: 3.2, sz: b.sz + 0.3, r: b.r }));
  const shopC = document.createElement('canvas'); shopC.width = 256; shopC.height = 64; const shg = shopC.getContext('2d');
  shg.fillStyle = '#1a1612'; shg.fillRect(0, 0, 256, 64);
  for (let x = 6; x < 256; x += 42) { shg.fillStyle = ['#ffd9a0', '#fff2cf', '#a0e0ff', '#ffb0c8'][(x / 42 | 0) % 4]; shg.fillRect(x, 14, 34, 40); shg.fillStyle = '#2a2420'; shg.fillRect(x + 16, 14, 2, 40); }
  shg.fillStyle = '#c81e1e'; shg.fillRect(0, 0, 256, 10);
  const shopT = new THREE.CanvasTexture(shopC); shopT.colorSpace = THREE.SRGBColorSpace; shopT.wrapS = THREE.RepeatWrapping; shopT.repeat.set(2, 1);
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: shopT, emissive: 0xffffff, emissiveMap: shopT, emissiveIntensity: night ? 1.5 : 0.35, roughness: 0.5 }), shops, false));
  // çatı üniteleri
  const roofU = [];
  blds.forEach(b => { if (rand() < 0.7) roofU.push({ x: b.x + (rand() - 0.5) * b.sx * 0.5, z: b.z + (rand() - 0.5) * b.sz * 0.5, y: b.sy + 1, sx: 2 + rand() * 3, sy: 2, sz: 2 + rand() * 3, r: b.r }); });
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.7, metalness: 0.4 }), roofU));
  const bg = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  for (let v = 0; v < 3; v++) {
    const wt = TX.windows(51 + v, night).clone(); wt.needsUpdate = true; wt.repeat.set(3, 5);
    const mat = new THREE.MeshStandardMaterial({ map: wt, color: [0xd8d2cc, 0xc4ccd6, 0xe0d8d0][v], roughness: 0.6, metalness: 0.3, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? wt : null, emissiveIntensity: night ? 1.3 : 0 });
    root.add(instanced(bg, mat, blds.filter((_, i) => i % 3 === v)));
  }
  const signMats = JP_SIGNS.map((_, k) => [signTexture(k, true), signTexture(k, false)]);
  const sv = new THREE.PlaneGeometry(2.0, 8.0), sh = new THREE.PlaneGeometry(8, 2.0);
  for (let k = 0; k < JP_SIGNS.length; k++) {
    const mv = new THREE.MeshStandardMaterial({ map: signMats[k][0], emissive: 0xffffff, emissiveMap: signMats[k][0], emissiveIntensity: night ? 2.4 : 0.9, side: THREE.DoubleSide });
    const mh = new THREE.MeshStandardMaterial({ map: signMats[k][1], emissive: 0xffffff, emissiveMap: signMats[k][1], emissiveIntensity: night ? 2.4 : 0.9, side: THREE.DoubleSide });
    const lv = signsV.filter(q => q.k === k), lh = signsH.filter(q => q.k === k);
    if (lv.length) root.add(instanced(sv, mv, lv, false));
    if (lh.length) root.add(instanced(sh, mh, lh, false));
  }

  // ---- torii kapısı (caddeyi kesen)
  const red = new THREE.MeshStandardMaterial({ color: 0xc81e1e, roughness: 0.45 });
  const blackW = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.5 });
  const placeGate = (fi) => {
    const i = track.wrap(Math.round(fi * N));
    if (track.curbMask[i]) return;
    const p = track.pointAt(i, 0), span = wd * 2 + 3;
    const g = new THREE.Group();
    for (const sd of [-1, 1]) {
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 10, 16), red); pil.position.set(sd * span / 2, 5, 0); pil.castShadow = true; g.add(pil);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.8, 16), blackW); base.position.set(sd * span / 2, 0.4, 0); g.add(base);
    }
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(span + 2, 0.7, 0.6), red); nuki.position.y = 8.2; nuki.castShadow = true; g.add(nuki);
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(span + 5, 0.9, 1.2), red); kasagi.position.y = 10.1; kasagi.castShadow = true; g.add(kasagi);
    const top = new THREE.Mesh(new THREE.BoxGeometry(span + 6.2, 0.5, 1.5), blackW); top.position.y = 10.7; g.add(top);
    for (const sd of [-1, 1]) { const tip = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 1.5), blackW); tip.position.set(sd * (span / 2 + 3.2), 10.95, 0); tip.rotation.z = sd * -0.18; g.add(tip); }
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 0.2), blackW); plaque.position.y = 9.15; g.add(plaque);
    g.position.set(p.x, 0, p.z); g.rotation.y = p.heading;
    root.add(g);
  };
  placeGate(0.36); placeGate(0.83);

  // ---- pagoda (park içinde)
  if (parkC) {
    const pg2 = new THREE.Group();
    const wallM = new THREE.MeshStandardMaterial({ color: 0xa8241e, roughness: 0.6 });
    const roofM = new THREE.MeshStandardMaterial({ color: 0x2b2d33, roughness: 0.55, metalness: 0.3 });
    let y = 0;
    for (let k = 0; k < 5; k++) {
      const w = 9 - k * 1.2, h = 4 - k * 0.3;
      const body2 = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), wallM); body2.position.y = y + h / 2; body2.castShadow = true; pg2.add(body2);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.95, 1.6, 4, 1), roofM); roof.rotation.y = Math.PI / 4; roof.position.y = y + h + 0.6; roof.castShadow = true; pg2.add(roof);
      const eave = new THREE.Mesh(new THREE.BoxGeometry(w * 1.38, 0.25, w * 1.38), roofM); eave.position.y = y + h + 0.05; pg2.add(eave);
      y += h + 1.2;
    }
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 6, 8), new THREE.MeshStandardMaterial({ color: 0xc9a04a, metalness: 0.9, roughness: 0.3 })); spire.position.y = y + 3; pg2.add(spire);
    pg2.position.set(parkC[0], 0, parkC[1]);
    root.add(pg2);
    // park çimi
    const grass = new THREE.Mesh(new THREE.CircleGeometry(Math.max(10, parkBest - wd - 6), 40), new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.95 }));
    grass.rotation.x = -Math.PI / 2; grass.position.set(parkC[0], 0.02, parkC[1]); grass.receiveShadow = true;
    root.add(grass);
  }

  // ---- kafes kule (uzakta)
  {
    const cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2;
    const tw = new THREE.Group();
    const H = 160, segs = 16;
    const geos = [];
    for (let k = 0; k < segs; k++) {
      const y0 = k * H / segs, y1 = (k + 1) * H / segs;
      const w0 = 22 * Math.pow(1 - y0 / H, 1.6) + 1.2, w1 = 22 * Math.pow(1 - y1 / H, 1.6) + 1.2;
      const col = k % 2 ? 0xf2f2f2 : 0xe2401e;
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const a = new THREE.Vector3(sx * w0 / 2, y0, sz * w0 / 2), b2 = new THREE.Vector3(sx * w1 / 2, y1, sz * w1 / 2);
        const len = a.distanceTo(b2);
        const cyl = new THREE.CylinderGeometry(0.35, 0.45, len, 6); cyl.translate(0, len / 2, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b2.clone().sub(a).normalize());
        cyl.applyQuaternion(q); cyl.translate(a.x, a.y, a.z);
        geos.push(colored(cyl, col));
      }
      const ring = new THREE.BoxGeometry(w1, 0.5, w1); ring.translate(0, y1, 0);
      geos.push(colored(new THREE.EdgesGeometry(ring).isBufferGeometry ? new THREE.BoxGeometry(w1, 0.5, 0.4).translate(0, y1, w1 / 2) : ring, col));
      geos.push(colored(new THREE.BoxGeometry(w1, 0.5, 0.4).translate(0, y1, -w1 / 2), col));
      geos.push(colored(new THREE.BoxGeometry(0.4, 0.5, w1).translate(w1 / 2, y1, 0), col));
      geos.push(colored(new THREE.BoxGeometry(0.4, 0.5, w1).translate(-w1 / 2, y1, 0), col));
    }
    geos.push(colored(new THREE.BoxGeometry(11, 5, 11).translate(0, H * 0.4, 0), 0xe2401e));
    geos.push(colored(new THREE.BoxGeometry(6, 3, 6).translate(0, H * 0.7, 0), 0xf2f2f2));
    geos.push(colored(new THREE.CylinderGeometry(0.3, 0.6, 30, 6).translate(0, H + 15, 0), 0xf2f2f2));
    const tm = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4, emissive: night ? 0x331008 : 0 }));
    tw.add(tm);
    if (night) for (let k = 2; k < segs; k += 3) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffb070 })); l.position.y = k * H / segs; tw.add(l); }
    tw.position.set(cx + (B.maxX - B.minX) * 0.9, 0, cz - (B.maxZ - B.minZ) * 0.6);
    root.add(tw);
  }

  // ---- fener dizileri (festival caddesi) + otomatlar
  const lanterns = [], wires = [];
  let li = -1, best = 0;
  for (let i = 0; i < N; i += 4) { let k = 0; while (k < 120 && !track.curbMask[(i + k) % N]) k++; if (k > best) { best = k; li = i; } }
  if (li >= 0) {
    for (let i = li + 10; i < li + best - 10; i += 10) {
      for (let k = -4; k <= 4; k++) {
        const p = track.pointAt(i, k * (wd * 0.22));
        lanterns.push({ x: p.x, z: p.z, y: 7.2 - Math.cos(k / 4 * Math.PI / 2) * 0.9, s: 1 });
      }
      const pa = track.pointAt(i, -wd - 0.8), pb = track.pointAt(i, wd + 0.8);
      wires.push(pa, pb);
    }
    const lg = new THREE.SphereGeometry(0.32, 10, 8).scale(1, 1.35, 1);
    const lmat = new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff4a1a, emissiveIntensity: night ? 3.2 : 0.6, roughness: 0.7 });
    root.add(instanced(lg, lmat, lanterns, false));
    const wp = [];
    for (let k = 0; k < wires.length; k += 2) { const a = wires[k], b2 = wires[k + 1]; wp.push(a.x, 7.6, a.z, b2.x, 7.6, b2.z); }
    const wgeo = new THREE.BufferGeometry(); wgeo.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
    root.add(new THREE.LineSegments(wgeo, new THREE.LineBasicMaterial({ color: 0x222222 })));
  }
  const vend = [];
  for (let i = 3; i < N; i += 23) { const sd = (i % 2) ? 1 : -1; const p = track.pointAt(i, sd * (wd + 5.6)); vend.push({ x: p.x, z: p.z, y: 0.9, r: p.heading + (sd > 0 ? Math.PI / 2 : -Math.PI / 2) }); }
  const vc = document.createElement('canvas'); vc.width = 64; vc.height = 128; const vg = vc.getContext('2d');
  vg.fillStyle = '#e8eef4'; vg.fillRect(0, 0, 64, 128); vg.fillStyle = '#1a6fd0'; vg.fillRect(0, 0, 64, 18);
  for (let y = 24; y < 80; y += 14) for (let x = 6; x < 60; x += 10) { vg.fillStyle = ['#ff3b3b', '#3ddc84', '#ffc94a', '#4aa8ff'][(x + y) % 4]; vg.fillRect(x, y, 7, 10); }
  vg.fillStyle = '#222'; vg.fillRect(8, 96, 48, 20);
  const vt = new THREE.CanvasTexture(vc); vt.colorSpace = THREE.SRGBColorSpace;
  const vmats = [new THREE.MeshStandardMaterial({ color: 0x1a6fd0 }), new THREE.MeshStandardMaterial({ color: 0x1a6fd0 }), new THREE.MeshStandardMaterial({ color: 0x1a6fd0 }), new THREE.MeshStandardMaterial({ color: 0x1a6fd0 }), new THREE.MeshStandardMaterial({ map: vt, emissive: 0xffffff, emissiveMap: vt, emissiveIntensity: night ? 1.6 : 0.4 }), new THREE.MeshStandardMaterial({ color: 0x1a6fd0 })];
  const vm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1.8, 0.75), vmats, vend.length);
  const dd = new THREE.Object3D();
  vend.forEach((v, k) => { dd.position.set(v.x, v.y, v.z); dd.rotation.set(0, v.r, 0); dd.updateMatrix(); vm.setMatrixAt(k, dd.matrix); });
  vm.castShadow = true; root.add(vm);

  // ---- yaya geçitleri (köşe girişlerinde)
  const zebra = [];
  for (let i = 0; i < N; i++) {
    if (track.curbMask[i] && !track.curbMask[(i - 1 + N) % N]) {
      const j = track.wrap(i - 12);
      for (let k = -6; k <= 6; k++) { const p = track.pointAt(j, k * track.half / 6.5); zebra.push({ x: p.x, z: p.z, y: 0.018, r: p.heading }); }
    }
  }
  const zg = new THREE.PlaneGeometry(0.55, 3.2).rotateX(-Math.PI / 2);
  root.add(instanced(zg, new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.6, transparent: true, opacity: 0.9 }), zebra, false));
}

// ============================================================
//  MONACO RIVIERA: liman, yatlar, palmiyeler, kumarhane, havuz, yamaç şehir
// ============================================================
const MON = {
  seaX: 470, seaZ: -108,
  harbor: [[26, -12], [26, 128], [250, 128], [332, 72], [352, 0], [312, -24], [250, -20], [222, -10]],
  pool: [70, 165, -41, -23],
  casino: [200, 410, 70, 26],
  plaza: [195, 318, 24],
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
function inPoly(x, z, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function polyDist(x, z, poly) {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i];
    const dx = bx - ax, dz = bz - az, t = clamp01(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz));
    d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return d;
}
function monacoWater(x, z, m = 0) {
  if (x > MON.seaX - m || z < MON.seaZ + m) return true;
  return inPoly(x, z, MON.harbor) || polyDist(x, z, MON.harbor) < m;
}
function monacoHill(x, z) {
  const dn = z - 470, dw = -90 - x;
  let t = Math.max(dn, dw);
  if (dn > 0 && dw > 0) t += Math.min(dn, dw) * 0.4;
  if (t <= 0) return 0;
  let h = Math.min(230, t * 0.42) + Math.sin(x * 0.013 + 1.3) * Math.cos(z * 0.011) * Math.min(22, t * 0.12) + Math.sin(x * 0.043 + z * 0.031) * Math.min(6, t * 0.05);
  h *= clamp01((MON.seaX - 30 - x) / 140) * clamp01((z - MON.seaZ - 30) / 140);
  return Math.max(0, h);
}
function monacoLand() {
  const S = (pts) => pts.map(([x, z]) => new THREE.Vector2(x, -z));
  const shape = new THREE.Shape(S([[-2600, MON.seaZ], [MON.seaX, MON.seaZ], [MON.seaX, 2600], [-2600, 2600]]));
  shape.holes.push(new THREE.Path(S(MON.harbor)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  return g;
}
export function monacoTunnelRange(track) {
  const a = track.nearest(428, 108, null).i, b = track.nearest(412, -38, null).i;
  return a < b ? [a, b] : [b, a];
}

function polyline(pts, closed, fn) {
  // fn(ax,az,bx,bz,len) her kenar için
  const n = pts.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) { const a = pts[i], b = pts[(i + 1) % n]; fn(a[0], a[1], b[0], b[1], Math.hypot(b[0] - a[0], b[1] - a[1])); }
}
function stripGeo(pts, closed, y0, y1, out0 = 0, out1 = 0) {
  // dikey şerit (rıhtım duvarı / korkuluk)
  const pos = [], idx = [];
  polyline(pts, closed, (ax, az, bx, bz) => {
    const j = pos.length / 3;
    pos.push(ax, y0, az, bx, y0, bz, ax, y1, az, bx, y1, bz);
    idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function facadeTexture(seed, night) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const g = c.getContext('2d');
  const r = rng(seed);
  g.scale(2, 2);
  g.fillStyle = '#f2efe8'; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < 0.3 ? '90,70,40' : '0,0,0'},${r() * 0.05})`; g.fillRect(r() * 256, r() * 512, 1 + r() * 3, 1 + r() * 3); }
  // yağmur lekeleri (pencere altlarından)
  for (let i = 0; i < 40; i++) { const x = r() * 256, y = r() * 512, gr = g.createLinearGradient(0, y, 0, y + 40); gr.addColorStop(0, 'rgba(60,50,40,0.08)'); gr.addColorStop(1, 'rgba(60,50,40,0)'); g.fillStyle = gr; g.fillRect(x, y, 3 + r() * 6, 40); }
  const shutter = ['#4f6e4a', '#6b5a44', '#5d7f8c', '#8a8f6a'][Math.floor(r() * 4)];
  for (let fl = 0; fl < 6; fl++) {
    const y = 18 + fl * 82;
    g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, y + 70, 256, 6); // kat silmesi
    for (let k = 0; k < 3; k++) {
      const x = 20 + k * 80;
      const lit = night && r() < 0.55;
      if (lit) g.fillStyle = ['#ffd79a', '#ffe9c4', '#ffc77a'][Math.floor(r() * 3)];
      else { const gl = g.createLinearGradient(x + 12, y + 8, x + 44, y + 60); gl.addColorStop(0, night ? '#1a222c' : '#8fa6ba'); gl.addColorStop(0.45, night ? '#10161c' : '#3c4a56'); gl.addColorStop(1, night ? '#0a0e12' : '#1e262e'); g.fillStyle = gl; }
      g.fillRect(x + 12, y + 8, 32, 52);
      if (!lit && r() < 0.35) { g.fillStyle = `rgba(${200 + r() * 40},${190 + r() * 30},${170 + r() * 30},0.85)`; g.fillRect(x + 13, y + 9, 30 * (0.3 + r() * 0.5), 50); } // perde
      g.strokeStyle = 'rgba(240,236,228,0.9)'; g.lineWidth = 1.2; g.strokeRect(x + 12, y + 8, 32, 52); g.beginPath(); g.moveTo(x + 12, y + 30); g.lineTo(x + 44, y + 30); g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x + 27, y + 8, 2, 52);
      if (r() < 0.7) { g.fillStyle = shutter; g.fillRect(x, y + 8, 11, 52); g.fillRect(x + 45, y + 8, 11, 52);
        g.fillStyle = 'rgba(0,0,0,0.25)'; for (let s = 0; s < 52; s += 5) { g.fillRect(x, y + 8 + s, 11, 1); g.fillRect(x + 45, y + 8 + s, 11, 1); } }
      if (fl > 0 && r() < 0.45) { g.fillStyle = '#3a3a3a'; g.fillRect(x - 2, y + 56, 60, 3); for (let s = 0; s < 60; s += 6) g.fillRect(x - 2 + s, y + 44, 1.5, 14); g.fillRect(x - 2, y + 44, 60, 2); }
      g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x + 10, y + 4, 36, 4);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
}
function casinoTexture(night) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#efe2c4'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#d9c9a4'; g.fillRect(0, 120, 512, 10); g.fillRect(0, 0, 512, 14); g.fillRect(0, 242, 512, 14);
  for (let k = 0; k < 8; k++) {
    const x = 18 + k * 62;
    for (const [y, h] of [[30, 80], [140, 90]]) {
      g.fillStyle = night ? '#ffd38a' : '#38424a';
      g.beginPath(); g.moveTo(x + 8, y + h); g.lineTo(x + 8, y + 18); g.arc(x + 24, y + 18, 16, Math.PI, 0); g.lineTo(x + 40, y + h); g.closePath(); g.fill();
      g.strokeStyle = '#fbf4e2'; g.lineWidth = 3; g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 23, y + 4, 2, h - 4);
    }
    g.fillStyle = '#e4d3ac'; g.fillRect(x + 46, 14, 10, 230); // pilastr
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
}
// örnek ölçeğine göre UV: pencereler her binada aynı boyutta kalır
function worldScaleUV(mat, tw, th, glowOnlyWarm) {
  mat.onBeforeCompile = (sh) => {
    const fix = `#ifdef USE_INSTANCING
      vec3 isc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vec2 fsz = abs(normal.x) > 0.5 ? vec2(isc.z, isc.y) : (abs(normal.z) > 0.5 ? vec2(isc.x, isc.y) : vec2(isc.x, isc.z));
      vec2 wuv = uv * fsz / vec2(${tw.toFixed(1)}, ${th.toFixed(1)});
      #ifdef USE_MAP
      vMapUv = wuv;
      #endif
      #ifdef USE_EMISSIVEMAP
      vEmissiveMapUv = wuv;
      #endif
    #endif`;
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n' + fix);
    if (glowOnlyWarm) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= step(totalEmissiveRadiance.b * 1.6, totalEmissiveRadiance.r);');
  };
  mat.customProgramCacheKey = () => 'wsuv' + tw + th + (glowOnlyWarm ? 1 : 0);
}
function textTexture(txt, w, h, bg, fg, font) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
}

function palmGeometry(rand) {
  const parts = [];
  // hafif kavisli gövde
  const segs = 7, H = 8.5, bend = 0.9 + rand() * 0.8;
  let px = 0;
  for (let k = 0; k < segs; k++) {
    const y0 = k * H / segs, y1 = (k + 1) * H / segs;
    const x0 = bend * Math.pow(y0 / H, 2), x1 = bend * Math.pow(y1 / H, 2);
    const len = Math.hypot(x1 - x0, y1 - y0);
    const cyl = new THREE.CylinderGeometry(0.21 - k * 0.012, 0.25 - k * 0.012, len * 1.04, 7);
    cyl.rotateZ(-Math.atan2(x1 - x0, y1 - y0)); cyl.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
    parts.push(colored(cyl, k % 2 ? 0x7a6448 : 0x6b573f));
    px = x1;
  }
  const top = new THREE.Vector3(px, H, 0);
  // yapraklar (aşağı sarkan şeritler)
  const greens = [0x3f6b2a, 0x4a7a30, 0x35602a, 0x557f34];
  for (let f = 0; f < 11; f++) {
    const a = f / 11 * Math.PI * 2 + rand() * 0.3, L = 3.6 + rand() * 1.2, droop = 0.55 + rand() * 0.35, up = 0.5 + rand() * 0.4;
    const pos = [], idx = [], n = 8;
    for (let s = 0; s <= n; s++) {
      const t = s / n, w = Math.sin(Math.PI * Math.min(1, t * 1.15)) * 0.55 + 0.05;
      const d = t * L, y = up * d * (1 - t) * 1.2 - droop * d * t;
      const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
      const nx = -Math.sin(a) * w, nz = Math.cos(a) * w;
      pos.push(top.x + cx + nx, top.y + y - w * 0.25, top.z + cz + nz, top.x + cx, top.y + y + 0.06, top.z + cz, top.x + cx - nx, top.y + y - w * 0.25, top.z + cz - nz);
      if (s < n) { const j = s * 3; idx.push(j, j + 3, j + 1, j + 1, j + 3, j + 4, j + 1, j + 4, j + 2, j + 2, j + 4, j + 5); }
    }
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    g = g.toNonIndexed(); g.computeVertexNormals();
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    parts.push(colored(g, greens[f % 4]));
  }
  const coco = new THREE.IcosahedronGeometry(0.45, 1); coco.translate(top.x, top.y - 0.2, 0);
  parts.push(colored(coco, 0x5a4a2a));
  return mergeGeometries(parts.map(g => { g = g.index ? g.toNonIndexed() : g; if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; }));
}
function cypressGeometry() {
  const t = colored(new THREE.CylinderGeometry(0.15, 0.2, 1.2, 6).translate(0, 0.6, 0), 0x4a3a2a);
  const c = new THREE.SphereGeometry(1, 10, 8); c.scale(1.1, 4.2, 1.1); c.translate(0, 4.6, 0);
  return mergeGeometries([t, colored(c, 0x2f4a2a)].map(g => g.index ? g.toNonIndexed() : g));
}

// yat geometrileri: yerel +x pruva, y=0 su hattı
function hullGeo(L, B, h0, h1, sheer) {
  const sh = new THREE.Shape();
  const hl = L / 2, hb = B / 2;
  sh.moveTo(-hl, -hb * 0.92); sh.lineTo(hl * 0.3, -hb); sh.quadraticCurveTo(hl * 0.85, -hb * 0.85, hl, 0);
  sh.quadraticCurveTo(hl * 0.85, hb * 0.85, hl * 0.3, hb); sh.lineTo(-hl, hb * 0.92); sh.lineTo(-hl, -hb * 0.92);
  const g = new THREE.ExtrudeGeometry(sh, { depth: h1 - h0, bevelEnabled: false, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); g.translate(0, h0, 0);
  if (sheer) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > h1 - 0.01) p.setY(i, p.getY(i) + Math.max(0, p.getX(i) - hl * 0.1) / hl * sheer); g.computeVertexNormals(); }
  return g;
}
function boxC(w, h, d, x, y, z, col, rz = 0) { const g = new THREE.BoxGeometry(w, h, d); if (rz) g.rotateZ(rz); g.translate(x, y, z); return colored(g, col); }
const WHITE = 0xf4f5f6, GLASS = 0x18222c, TEAK = 0xa8845a, NAVY = 0x1c2a44;
function motorYachtGeo() {
  const p = [];
  p.push(colored(hullGeo(20, 5.2, -0.8, 0.35, 0), NAVY));
  p.push(colored(hullGeo(20, 5.2, 0.35, 1.9, 0.9), WHITE));
  p.push(colored(hullGeo(18.6, 4.7, 1.9, 2.0, 0), TEAK));
  p.push(boxC(9, 1.7, 4.0, -2.5, 2.85, 0, WHITE), boxC(8.4, 0.65, 4.08, -2.2, 3.0, 0, GLASS));
  p.push(boxC(2.2, 1.3, 3.7, 2.5, 2.5, 0, GLASS, 0.75));
  p.push(boxC(5.6, 1.3, 3.4, -3.6, 4.35, 0, WHITE), boxC(5.0, 0.5, 3.46, -3.3, 4.45, 0, GLASS));
  p.push(boxC(0.5, 1.6, 3.0, -3.2, 5.8, 0, WHITE), boxC(1.2, 0.25, 1.2, -3.2, 6.7, 0, 0xdddddd));
  p.push(boxC(1.6, 0.2, 4.6, -10.7, 0.55, 0, TEAK));
  return mergeGeometries(p.map(g => g.index ? g.toNonIndexed() : g));
}
function sailYachtGeo() {
  const p = [];
  p.push(colored(hullGeo(12, 3.8, -0.6, 0.25, 0), NAVY));
  p.push(colored(hullGeo(12, 3.8, 0.25, 1.15, 0.4), WHITE));
  p.push(colored(hullGeo(11, 3.4, 1.15, 1.22, 0), TEAK));
  p.push(boxC(4.2, 0.7, 2.4, -0.4, 1.55, 0, WHITE), boxC(3.6, 0.25, 2.46, -0.3, 1.6, 0, GLASS));
  const mast = new THREE.CylinderGeometry(0.07, 0.1, 15, 6); mast.translate(1.4, 8.6, 0); p.push(colored(mast, 0xc8ccd0));
  p.push(boxC(5.2, 0.12, 0.12, -1.2, 3.1, 0, 0xc8ccd0), boxC(4.6, 0.35, 0.35, -1.2, 3.35, 0, 0x1f3a6a));
  // stay telleri (ince kutular)
  const s1 = new THREE.BoxGeometry(0.03, 15.8, 0.03); s1.rotateZ(-0.33); s1.translate(3.9, 8.4, 0); p.push(colored(s1, 0x9aa0a6));
  return mergeGeometries(p.map(g => g.index ? g.toNonIndexed() : g));
}
function superYachtGeo() {
  const p = [];
  p.push(colored(hullGeo(60, 11, -2.0, 0.6, 0), NAVY));
  p.push(colored(hullGeo(60, 11, 0.6, 4.2, 1.6), WHITE));
  p.push(colored(hullGeo(57, 10.2, 4.2, 4.35, 0), TEAK));
  p.push(colored(hullGeo(60.2, 11.1, 2.2, 2.9, 0), GLASS));
  p.push(boxC(34, 3.0, 9.4, -6, 5.85, 0, WHITE), boxC(33, 1.4, 9.5, -5.6, 6.0, 0, GLASS));
  p.push(boxC(26, 2.8, 8.4, -8, 8.75, 0, WHITE), boxC(25, 1.3, 8.5, -7.6, 8.9, 0, GLASS));
  p.push(boxC(16, 2.4, 7.0, -9, 11.35, 0, WHITE), boxC(15, 1.1, 7.1, -8.6, 11.5, 0, GLASS));
  p.push(boxC(4.5, 3.0, 6.0, 10.5, 6.2, 0, GLASS, 0.6));
  p.push(boxC(1.2, 6, 1.2, -6, 15.5, 0, WHITE), boxC(5, 0.4, 0.6, -6, 17.8, 0, WHITE));
  const dome = new THREE.SphereGeometry(1.0, 12, 8); dome.translate(-6, 19, 0); p.push(colored(dome, 0xffffff));
  p.push(boxC(3, 0.3, 10, -30.8, 1.2, 0, TEAK));
  return mergeGeometries(p.map(g => g.index ? g.toNonIndexed() : g));
}

function monacoScenery(track, root, out, { night, rand, free, R, wet }) {
  const N = track.N, wd = track.wallDist;
  const occ = (out.reserved || []).slice();
  const [cx0, cz0, cw, cd] = MON.casino, [px0, pz0, pr] = MON.plaza, [pl0, pl1, pq0, pq1] = MON.pool;
  occ.push([cx0, cz0, Math.hypot(cw, cd) / 2 + 4], [px0, pz0, pr + 6], [(pl0 + pl1) / 2, (pq0 + pq1) / 2, 52]);
  const isFree = (x, z, r) => { for (const o of occ) if (Math.hypot(x - o[0], z - o[1]) < r + o[2]) return false; return true; };
  const trackClear = (x, z, m) => Math.abs(track.nearest(x, z, null).lat) > wd + m;

  // ---- deniz + liman suyu
  const wtex = TX.water().clone(); wtex.needsUpdate = true; wtex.repeat.set(400, 400);
  const wn = TX.waterNormal().clone(); wn.needsUpdate = true; wn.repeat.set(1200, 1200); out.waterN = wn;
  const wmat = new THREE.MeshStandardMaterial({ map: wtex, normalMap: wn, normalScale: new THREE.Vector2(0.3, 0.3), color: night ? 0x284a60 : 0x4fa6c4, roughness: 0.05, metalness: 0.25 });
  makeReflective(wmat, R, 1.0, { macro: 0, puddles: 0 });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000), wmat);
  water.rotation.x = -Math.PI / 2; water.position.set(200, -0.7, 200); water.receiveShadow = true;
  root.add(water); out.water = wtex;
  // rıhtım duvarları + kenar taşları + korkuluk
  const stone = new THREE.MeshStandardMaterial({ color: 0xb8ad98, roughness: 0.9, side: THREE.DoubleSide });
  const coast = [[-2600, MON.seaZ], [MON.seaX, MON.seaZ], [MON.seaX, 2600]];
  root.add(new THREE.Mesh(stripGeo(coast, false, -3, 0.05), stone));
  root.add(new THREE.Mesh(stripGeo(MON.harbor, true, -3, 0.05), stone));
  const cope = new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.7 });
  const copes = [];
  const addCope = (pts, closed) => polyline(pts, closed, (ax, az, bx, bz, L) => { if (L > 1500) return; copes.push({ x: (ax + bx) / 2, z: (az + bz) / 2, y: 0.08, sx: L + 0.8, sy: 0.16, sz: 0.9, r: -Math.atan2(bz - az, bx - ax) }); });
  addCope(MON.harbor, true);
  addCope([[-900, MON.seaZ], [MON.seaX, MON.seaZ], [MON.seaX, 1200]], false);
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), cope, copes, false));
  // sahil korkuluğu
  const rails = [], rposts = [];
  polyline([[-700, MON.seaZ + 0.6], [MON.seaX - 0.6, MON.seaZ + 0.6], [MON.seaX - 0.6, 900]], false, (ax, az, bx, bz, L) => {
    rails.push({ x: (ax + bx) / 2, z: (az + bz) / 2, y: 1.05, sx: L, sy: 0.07, sz: 0.07, r: -Math.atan2(bz - az, bx - ax) });
    rails.push({ x: (ax + bx) / 2, z: (az + bz) / 2, y: 0.55, sx: L, sy: 0.05, sz: 0.05, r: -Math.atan2(bz - az, bx - ax) });
    for (let d = 0; d < L; d += 2.5) rposts.push({ x: ax + (bx - ax) * d / L, z: az + (bz - az) * d / L, y: 0.55, sx: 0.06, sy: 1.1, sz: 0.06 });
  });
  const railM = new THREE.MeshStandardMaterial({ color: 0x2c3a3a, metalness: 0.6, roughness: 0.4 });
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), railM, rails.concat(rposts), false));

  // ---- iskeleler + yatlar (limanda)
  const pierM = new THREE.MeshStandardMaterial({ color: 0x8c7a62, roughness: 0.9 });
  const piers = [], motor = [], sail = [], sup = [];
  const tint = () => new THREE.Color().setHSL(0.6, rand() < 0.15 ? 0.25 : 0.03, rand() < 0.12 ? 0.35 : 0.97);
  const inHarbor = (x, z, m) => inPoly(x, z, MON.harbor) && polyDist(x, z, MON.harbor) > m;
  for (const pz of [6, 40, 74, 108]) {
    const x0 = 26, x1 = 196;
    piers.push({ x: (x0 + x1) / 2, z: pz, y: -0.35, sx: x1 - x0, sy: 0.4, sz: 2.4 });
    for (let x = 34; x < x1 - 3; ) {
      for (const sd of [-1, 1]) {
        if (rand() < 0.12) continue;
        const sailB = rand() < 0.4, len = sailB ? 9 + rand() * 4 : 10 + rand() * 4;
        const cz = pz + sd * (1.2 + 0.8 + len / 2);
        if (!inHarbor(x, cz + sd * len / 2, 1.5)) continue;
        const it = { x, z: cz, y: -0.7, s: len / (sailB ? 12 : 20), r: sd > 0 ? -Math.PI / 2 : Math.PI / 2, c: tint() };
        (sailB ? sail : motor).push(it);
      }
      x += 5.5 + rand() * 2;
    }
  }
  // limanın açık doğu kısmında büyük yatlar
  for (let k = 0, t = 0; k < 5 && t < 300; t++) {
    const x = 210 + rand() * 130, z = -10 + rand() * 120, r = rand() * Math.PI * 2, len = 38 + rand() * 22;
    const ok = [-0.5, 0, 0.5].every(f => inHarbor(x + Math.cos(r) * len * f, z - Math.sin(r) * len * f, 7)) && sup.every(o => Math.hypot(o.x - x, o.z - z) > 45) && x > 200;
    if (!ok) continue;
    sup.push({ x, z, y: -0.7, s: len / 60, r, c: tint() }); k++;
  }
  // açık denizde demirli yatlar
  for (let k = 0; k < 26; k++) {
    let x, z;
    if (rand() < 0.5) { x = MON.seaX + 60 + rand() * 600; z = -500 + rand() * 1100; } else { x = -600 + rand() * 1000; z = MON.seaZ - 60 - rand() * 600; }
    const r = rand() * 6.28;
    if (rand() < 0.45) sup.push({ x, z, y: -0.7, s: (40 + rand() * 40) / 60, r, c: tint() });
    else if (rand() < 0.5) sail.push({ x, z, y: -0.7, s: 1 + rand() * 0.5, r, c: tint() });
    else motor.push({ x, z, y: -0.7, s: 1 + rand() * 0.6, r, c: tint() });
  }
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), pierM, piers));
  const yMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.1, emissive: night ? 0x1a1408 : 0 });
  root.add(instanced(motorYachtGeo(), yMat, motor));
  root.add(instanced(sailYachtGeo(), yMat, sail));
  root.add(instanced(superYachtGeo(), yMat, sup));
  // hareketli sürat tekneleri
  const boats = [];
  const bGeo = motorYachtGeo(); bGeo.scale(0.5, 0.5, 0.5);
  const wakeMat = new THREE.MeshBasicMaterial({ map: TX.radial('#ffffff', 'wake'), transparent: true, opacity: 0.55, depthWrite: false });
  for (let k = 0; k < 5; k++) {
    const m = new THREE.Mesh(bGeo, yMat); m.castShadow = true;
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(26, 6).rotateX(-Math.PI / 2).translate(-14, 0, 0), wakeMat);
    wake.position.y = 0.05; m.add(wake);
    root.add(m);
    boats.push({ m, cx: k < 3 ? MON.seaX + 220 + k * 140 : -200 + k * 160, cz: k < 3 ? -100 + k * 220 : MON.seaZ - 220 - k * 60, rx: 120 + rand() * 120, rz: 80 + rand() * 120, w: (0.05 + rand() * 0.05) * (rand() < 0.5 ? 1 : -1), ph: rand() * 6.28 });
  }
  out.anim = (dt, t) => {
    for (const b of boats) {
      const a = b.ph + t * b.w;
      const x = b.cx + Math.cos(a) * b.rx, z = b.cz + Math.sin(a) * b.rz;
      const dx = -Math.sin(a) * b.rx * b.w, dz = Math.cos(a) * b.rz * b.w;
      b.m.position.set(x, -0.7 + Math.sin(t * 2 + b.ph) * 0.06, z);
      b.m.rotation.set(0, Math.atan2(-dz, dx), Math.sin(t * 1.7 + b.ph) * 0.03);
    }
  };

  // ---- fener (liman ağzı)
  {
    const g = new THREE.Group();
    for (let k = 0; k < 5; k++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(1.5 - k * 0.12, 1.6 - k * 0.12, 3, 14), new THREE.MeshStandardMaterial({ color: k % 2 ? 0xd8262a : 0xf2f2f2, roughness: 0.6 })); c.position.y = 1.5 + k * 3; c.castShadow = true; g.add(c); }
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 1.6, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2c0, emissiveIntensity: night ? 6 : 0.6 })); lamp.position.y = 16.2; g.add(lamp);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.4, 12), new THREE.MeshStandardMaterial({ color: 0x2a2a2a })); cap.position.y = 17.7; g.add(cap);
    const pierL = new THREE.Mesh(new THREE.BoxGeometry(8, 1.2, 140), stone); pierL.position.set(0, -0.1, -70); g.add(pierL);
    g.position.set(MON.seaX + 4, 0, MON.seaZ - 4); g.rotation.y = -0.4;
    root.add(g);
  }

  // ---- yüzme havuzu
  {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(pl1 - pl0 + 10, 0.14, pq1 - pq0 + 8), new THREE.MeshStandardMaterial({ color: 0xece6da, roughness: 0.75 }));
    deck.position.set((pl0 + pl1) / 2, 0.07, (pq0 + pq1) / 2); deck.receiveShadow = true; root.add(deck);
    const pc = document.createElement('canvas'); pc.width = 512; pc.height = 128; const pg = pc.getContext('2d');
    const grd = pg.createLinearGradient(0, 0, 0, 128); grd.addColorStop(0, '#3cc6e6'); grd.addColorStop(1, '#1d9cc8'); pg.fillStyle = grd; pg.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 160; i++) { pg.strokeStyle = 'rgba(255,255,255,0.18)'; pg.lineWidth = 1.5; pg.beginPath(); const x = Math.random() * 512, y = Math.random() * 128; pg.arc(x, y, 6 + Math.random() * 10, 0, Math.PI * 0.8); pg.stroke(); }
    pg.fillStyle = '#0d4f88'; for (let l = 1; l < 6; l++) pg.fillRect(0, l * 128 / 6 - 2, 512, 4);
    const ptex = new THREE.CanvasTexture(pc); ptex.colorSpace = THREE.SRGBColorSpace;
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(pl1 - pl0, pq1 - pq0).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: ptex, roughness: 0.08, metalness: 0.1, emissive: 0x0a3a50, emissiveIntensity: night ? 1.5 : 0.2 }));
    pool.position.set((pl0 + pl1) / 2, 0.15, (pq0 + pq1) / 2); root.add(pool);
    const lounge = [], umb = [];
    for (let x = pl0 + 2; x < pl1 - 1; x += 3.2) { lounge.push({ x, z: pq1 + 2.4, y: 0.4, sx: 0.8, sy: 0.3, sz: 1.9 }); if ((x | 0) % 2) umb.push({ x: x + 1.6, z: pq1 + 3, y: 0 }); }
    root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), lounge));
    const ug = mergeGeometries([colored(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5).translate(0, 1.2, 0), 0xdddddd), colored(new THREE.ConeGeometry(1.5, 0.6, 10).translate(0, 2.5, 0), 0xe24a3a)].map(g => g.toNonIndexed()));
    root.add(instanced(ug, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), umb));
  }

  // ---- kumarhane (özgün tasarım)
  {
    const g = new THREE.Group();
    const cream = new THREE.MeshStandardMaterial({ map: casinoTexture(night), roughness: 0.7, emissive: night ? 0xffffff : 0, emissiveMap: night ? casinoTexture(true) : null, emissiveIntensity: night ? 0.6 : 0 });
    cream.map.repeat.set(3, 1);
    const plain = new THREE.MeshStandardMaterial({ color: 0xefe2c4, roughness: 0.75 });
    const slate = new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.5, metalness: 0.3 });
    const copper = new THREE.MeshStandardMaterial({ color: 0x5f9a86, roughness: 0.45, metalness: 0.4 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd4a94a, roughness: 0.3, metalness: 0.9, emissive: night ? 0x664410 : 0 });
    const main = new THREE.Mesh(new THREE.BoxGeometry(cw, 16, cd), [plain, plain, plain, plain, cream, cream]); main.position.y = 8; g.add(main);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 4, 4, 1).rotateY(Math.PI / 4), slate); roof.scale.set(cw * 0.98, 1, cd * 0.98); roof.position.y = 18; g.add(roof);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(cw + 1.2, 0.8, cd + 1.2), plain); cornice.position.y = 16.2; g.add(cornice);
    // orta pavyon + alınlık + saat
    const pav = new THREE.Mesh(new THREE.BoxGeometry(18, 21, cd + 4), plain); pav.position.set(0, 10.5, 2); g.add(pav);
    const pedTri = new THREE.Mesh(new THREE.ConeGeometry(10.5, 5, 4, 1).rotateY(Math.PI / 4), plain); pedTri.scale.set(1, 1, 0.25 * (cd + 4) / 10.5); pedTri.position.set(0, 23.5, 2); g.add(pedTri);
    const clockT = (() => { const c = document.createElement('canvas'); c.width = 128; c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#f8f1dc'; x.beginPath(); x.arc(64, 64, 60, 0, 7); x.fill(); x.strokeStyle = '#7a5a20'; x.lineWidth = 6; x.stroke(); x.fillStyle = '#222'; for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; x.fillRect(64 + Math.sin(a) * 48 - 2, 64 - Math.cos(a) * 48 - 2, 4, 4); } x.lineWidth = 5; x.strokeStyle = '#222'; x.beginPath(); x.moveTo(64, 64); x.lineTo(64, 24); x.moveTo(64, 64); x.lineTo(92, 74); x.stroke(); const t = new THREE.CanvasTexture(x.canvas); t.colorSpace = THREE.SRGBColorSpace; return t; })();
    const clock = new THREE.Mesh(new THREE.CircleGeometry(2.2, 28), new THREE.MeshStandardMaterial({ map: clockT, roughness: 0.5 })); clock.position.set(0, 22.4, -(cd / 2 + 2.6)); clock.rotation.y = Math.PI; g.add(clock);
    const nameT = textTexture('GRAND CASINO', 1024, 128, '#efe2c4', '#9a7420', 'bold 84px Georgia, serif');
    const nm = new THREE.Mesh(new THREE.PlaneGeometry(16, 2), new THREE.MeshStandardMaterial({ map: nameT, roughness: 0.6, emissive: night ? 0xffd890 : 0, emissiveMap: night ? nameT : null, emissiveIntensity: night ? 0.8 : 0 }));
    nm.position.set(0, 18.6, -(cd / 2 + 2.05)); nm.rotation.y = Math.PI; g.add(nm);
    // kuleler + bakır kubbeler
    for (const sx of [-1, 1]) {
      const tw = new THREE.Mesh(new THREE.BoxGeometry(9, 26, 9), [plain, plain, plain, plain, cream, cream]); tw.position.set(sx * (cw / 2 - 4), 13, -cd / 2 + 4); g.add(tw);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.2, 3, 16), plain); drum.position.set(sx * (cw / 2 - 4), 27.5, -cd / 2 + 4); g.add(drum);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(3.9, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), copper); dome.scale.y = 1.35; dome.position.set(sx * (cw / 2 - 4), 29, -cd / 2 + 4); g.add(dome);
      const lan = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.9, 2.5, 8), plain); lan.position.set(sx * (cw / 2 - 4), 35.5, -cd / 2 + 4); g.add(lan);
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.5, 3, 8), gold); sp.position.set(sx * (cw / 2 - 4), 38.2, -cd / 2 + 4); g.add(sp);
    }
    // giriş sütunları + merdiven + saçak
    for (let k = 0; k < 8; k++) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 9, 12), plain); c.position.set(-7 + k * 2, 5.3, -(cd / 2 + 5.4)); g.add(c); }
    const mq = new THREE.Mesh(new THREE.BoxGeometry(18, 0.8, 5), plain); mq.position.set(0, 10.2, -(cd / 2 + 4.6)); g.add(mq);
    for (let k = 0; k < 4; k++) { const st = new THREE.Mesh(new THREE.BoxGeometry(20 - k, 0.25, 4 - k * 0.8), plain); st.position.set(0, 0.125 + k * 0.25, -(cd / 2 + 7.5) + k * 0.4); g.add(st); }
    // kırmızı halı
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(3, 10).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xa8141c, roughness: 0.9 })); rug.position.set(0, 1.03, -(cd / 2 + 9)); g.add(rug);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.position.set(cx0, 0, cz0); // cephe -z (pist) yönüne bakıyor
    root.add(g);
    if (night) { const pl = new THREE.PointLight(0xffd090, 120, 60, 2); pl.position.set(cx0, 8, cz0 - cd / 2 - 14); root.add(pl); }
  }

  // ---- meydan bahçesi + fıskiye
  {
    const lawn = new THREE.Mesh(new THREE.CircleGeometry(pr, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5c8c3c, roughness: 0.95 }));
    lawn.position.set(px0, 0.05, pz0); lawn.receiveShadow = true; root.add(lawn);
    const ring = new THREE.Mesh(new THREE.RingGeometry(pr, pr + 1.2, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.7 })); ring.position.set(px0, 0.07, pz0); root.add(ring);
    const flowers = [];
    const fc = [0xd8262a, 0xf2c230, 0xf06aa0, 0xffffff, 0x9a4ad8];
    for (let k = 0; k < 900; k++) { const a = rand() * 6.28, rr = pr * (0.62 + rand() * 0.14); flowers.push({ x: px0 + Math.cos(a) * rr, z: pz0 + Math.sin(a) * rr, y: 0.2, s: 0.35 + rand() * 0.25, c: new THREE.Color(fc[Math.floor(rand() * fc.length)]) }); }
    root.add(instanced(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial({ roughness: 0.8 }), flowers, false));
    const ft = new THREE.Group();
    const marble = new THREE.MeshStandardMaterial({ color: 0xeae6de, roughness: 0.4 });
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.3, 0.9, 32), marble); basin.position.y = 0.45; ft.add(basin);
    const fw = new THREE.Mesh(new THREE.CircleGeometry(5.6, 32).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5ab8d0, roughness: 0.05, metalness: 0.3 })); fw.position.y = 0.85; ft.add(fw);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 3, 12), marble); col.position.y = 2; ft.add(col);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 0.6, 0.7, 20), marble); bowl.position.y = 3.6; ft.add(bowl);
    const jet = new THREE.Mesh(new THREE.ConeGeometry(1.8, 2.6, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.45, roughness: 0.1, depthWrite: false }));
    jet.position.y = 2.6; jet.rotation.x = Math.PI; ft.add(jet);
    ft.position.set(px0, 0, pz0); ft.traverse(o => { if (o.isMesh) o.castShadow = true; }); root.add(ft);
  }

  // ---- palmiyeler + serviler
  const palms = [], cyp = [];
  const tryPalm = (x, z, s) => { if (monacoWater(x, z, 2) || !isFree(x, z, 1.5) || !trackClear(x, z, 1.8)) return; palms.push({ x, z, s: s || 0.9 + rand() * 0.35, r: rand() * 6.28 }); occ.push([x, z, 1.6]); };
  for (let i = 0; i < N; i += 7) for (const sd of [-1, 1]) { const p = track.pointAt(i, sd * (wd + 3.3 + rand() * 0.6)); tryPalm(p.x, p.z); }
  for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; palms.push({ x: px0 + Math.cos(a) * (pr - 2.5), z: pz0 + Math.sin(a) * (pr - 2.5), s: 1.1, r: rand() * 6 }); }
  polyline(MON.harbor, true, (ax, az, bx, bz, L) => {
    const nx = -(bz - az) / L, nz = (bx - ax) / L; // dış normal (tahmini)
    for (let d = 6; d < L - 4; d += 15) { const x = ax + (bx - ax) * d / L, z = az + (bz - az) * d / L; for (const s of [5, -5]) { const qx = x + nx * s, qz = z + nz * s; if (!inPoly(qx, qz, MON.harbor)) tryPalm(qx, qz); } }
  });
  for (let x = -600; x < MON.seaX - 10; x += 16) tryPalm(x, MON.seaZ + 5);
  for (let z = MON.seaZ + 10; z < 700; z += 16) tryPalm(MON.seaX - 5, z);
  for (let k = 0; k < 3; k++) {
    const pGeo = palmGeometry(rand);
    root.add(instanced(pGeo, windSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), 0.45, 8, 2, 0.05), palms.filter((_, i) => i % 3 === k)));
  }

  // ---- binalar (pist kenarı iki sıra + iç bölge doldurma)
  const blds = [], roofs = [], pitched = [], awnings = [];
  const pastel = [0xf1e3c6, 0xe8c48a, 0xe8a48c, 0xf3df9b, 0xe9b8b0, 0xf3efe6, 0xd99a72, 0xe6d2b5, 0xc8d6c0, 0xf0c9a0];
  const addB = (x, z, w, d, h, r, y0 = 0) => {
    const rad = Math.hypot(w, d) / 2 * 0.92;
    if (!isFree(x, z, rad)) return false;
    // ayak izi: köşeler pistten ve sudan uzak
    const cs = Math.cos(r), sn = Math.sin(r);
    for (const [a, b] of [[0, 0], [w / 2, d / 2], [-w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]]) {
      const qx = x + a * cs + b * sn, qz = z - a * sn + b * cs;
      if (monacoWater(qx, qz, 3) || !trackClear(qx, qz, 5)) return false;
    }
    occ.push([x, z, rad]);
    const c = new THREE.Color(pastel[Math.floor(rand() * pastel.length)]).offsetHSL(0, 0, (rand() - 0.5) * 0.05);
    blds.push({ x, z, y: y0, sx: w, sy: h, sz: d, r, c });
    if (rand() < 0.4 && h < 30) pitched.push({ x, z, y: y0 + h, sx: w * 1.04, sy: 2 + rand() * 2, sz: d * 1.04, r, c: new THREE.Color(0xb8603e).offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.08) });
    else roofs.push({ x, z, y: y0 + h + 0.25, sx: w + 0.6, sy: 0.5, sz: d + 0.6, r });
    return true;
  };
  for (let row = 0; row < 2; row++) for (let i = 0; i < N; i += 5) for (const sd of [-1, 1]) {
    const depth = 12 + rand() * 10, w = 10 + rand() * 9, h = 12 + rand() * (rand() < 0.2 ? 45 : 22);
    const lat = sd * (wd + 7.5 + depth / 2 + row * 26);
    const p = track.pointAt(i, lat);
    if (addB(p.x, p.z, w, depth, h, p.heading + Math.PI / 2) && row === 0 && rand() < 0.5) {
      const f = track.pointAt(i, sd * (wd + 7.2));
      awnings.push({ x: f.x, z: f.z, y: 3.2, sx: w * 0.8, sy: 0.15, sz: 2.2, r: p.heading + Math.PI / 2, c: new THREE.Color([0xb82830, 0x2a5a9a, 0x2f7a4a, 0xe8e2d4][Math.floor(rand() * 4)]) });
    }
  }
  const TB = track.bounds;
  for (let k = 0; k < 1400; k++) {
    const x = TB.minX - 250 + rand() * (TB.maxX - TB.minX + 500), z = TB.minZ - 150 + rand() * (TB.maxZ - TB.minZ + 400);
    if (monacoHill(x, z) > 0.5) continue;
    addB(x, z, 12 + rand() * 14, 12 + rand() * 14, 12 + rand() * (rand() < 0.25 ? 55 : 24), Math.round(rand() * 4) * Math.PI / 2 + (rand() - 0.5) * 0.3);
  }
  // ---- yamaç: arazi + teraslı evler
  {
    const S = 3200, n = 128;
    const hg = new THREE.PlaneGeometry(S, S, n, n); hg.rotateX(-Math.PI / 2); hg.translate(200, 0, 200);
    const p = hg.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      let h = monacoHill(x, z);
      if (monacoWater(x, z, 26)) h = -6; else if (h <= 0) h = -0.4;
      p.setY(i, h);
      const t = clamp01(h / 200);
      c.setHex(0x7c8a4c).lerp(new THREE.Color(0x3f5f31), clamp01(t * 2.2)).lerp(new THREE.Color(0x8f8a7e), clamp01((t - 0.55) * 2)).offsetHSL(0, 0, (Math.sin(x * 0.07) * Math.cos(z * 0.05)) * 0.04);
      col.set([c.r, c.g, c.b], i * 3);
    }
    hg.setAttribute('color', new THREE.BufferAttribute(col, 3)); hg.computeVertexNormals();
    const hill = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); hill.receiveShadow = true;
    root.add(hill);
    for (let k = 0; k < 2600; k++) {
      const x = -900 + rand() * (MON.seaX + 800), z = 300 + rand() * 1200;
      const x2 = rand() < 0.4 ? -1100 + rand() * 1000 : x, z2 = rand() < 0.4 ? MON.seaZ + 40 + rand() * 500 : z;
      const h = monacoHill(x2, z2);
      if (h < 3 || h > 180) continue;
      const tall = h < 50 && rand() < 0.35;
      addB(x2, z2, 9 + rand() * 12, 9 + rand() * 12, tall ? 30 + rand() * 50 : 7 + rand() * 14, rand() * 6.28, h - 3);
    }
    const cyps = [];
    for (let k = 0; k < 900; k++) { const x = -1000 + rand() * 1400, z = 200 + rand() * 1200, h = monacoHill(x, z); if (h > 2 && isFree(x, z, 2)) cyps.push({ x, z, y: h - 0.5, s: 0.8 + rand() * 0.8, r: rand() * 6 }); }
    cyp.push(...cyps);
  }
  root.add(instanced(cypressGeometry(), windSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 0.18, 8, 1, 0.01), cyp));
  const bg = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  for (let v = 0; v < 3; v++) {
    const ft = facadeTexture(71 + v, night);
    const mat = new THREE.MeshStandardMaterial({ map: ft, roughness: 0.75, emissive: night ? 0xffffff : 0, emissiveMap: night ? ft : null, emissiveIntensity: night ? 0.9 : 0 });
    worldScaleUV(mat, 9, 18, night);
    root.add(instanced(bg, mat, blds.filter((_, i) => i % 3 === v)));
  }
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x9a9690, roughness: 0.8 }), roofs));
  root.add(instanced(new THREE.ConeGeometry(0.71, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }), pitched));
  root.add(instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.8 }), awnings, false));

  // ---- uzak dağlar (yalnızca kara tarafı)
  mountains(root, track, rand, 0x6c7866, false, (x, z) => x < MON.seaX - 300 && z > MON.seaZ + 200);
}

// ============================================================
//  ORMAN YARIŞ YOLU: taş istinat duvarı, beton bloklar, yamaçlar, sık orman
// ============================================================
function rangeWall(track, off, h, vScale, y0, i0, i1) {
  const N = track.N, pos = [], uv = [], idx = [];
  let acc = 0;
  for (let i = i0; i <= i1; i++) {
    const k = ((i % N) + N) % N;
    const x = track.x[k] - track.tz[k] * off, z = track.z[k] + track.tx[k] * off;
    if (i > i0) { const p = pos.length - 6; acc += Math.hypot(x - pos[p], z - pos[p + 2]); }
    pos.push(x, y0, z, x, y0 + h, z);
    uv.push(acc / vScale, 0, acc / vScale, h / vScale * 2);
    if (i < i1) { const j = (i - i0) * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function broadleafGeometry(rand, variant) {
  const parts = [];
  const H = 5 + variant * 1.5;
  parts.push(colored(new THREE.CylinderGeometry(0.18, 0.32, H, 7).translate(0, H / 2, 0), 0x3a2e24));
  const greens = [[0x3d5e2a, 0x4b6e30, 0x31502a, 0x56783a], [0x4a6a2c, 0x5c7c34, 0x3e5a26, 0x6a8a3e], [0x2f4f2a, 0x3a5c30, 0x284524, 0x46683a]][variant % 3];
  for (let k = 0; k < 6; k++) {
    let blob = new THREE.IcosahedronGeometry(1, 1);
    const a = k / 6 * Math.PI * 2 + rand(), rr = k === 0 ? 0 : 1.2 + rand() * 1.0, sc = 1.5 + rand() * 1.0;
    blob.scale(sc, sc * (0.9 + rand() * 0.4), sc);
    const bc = new THREE.Vector3(Math.cos(a) * rr, H + rand() * 2.2 - (k === 0 ? -1.2 : 0.4), Math.sin(a) * rr);
    blob.translate(bc.x, bc.y, bc.z);
    blob.deleteAttribute('normal'); blob.deleteAttribute('uv'); blob = mergeVertices(blob);
    const p = blob.attributes.position;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + (rand() - 0.5) * 0.35, p.getY(i) + (rand() - 0.5) * 0.3, p.getZ(i) + (rand() - 0.5) * 0.35);
    // küresel normaller: yumuşak, dolgun taç görünümü
    const nrm = new Float32Array(p.count * 3), tv = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { tv.set(p.getX(i) - bc.x, (p.getY(i) - bc.y) * 0.8 + 0.25, p.getZ(i) - bc.z).normalize(); nrm.set([tv.x, tv.y, tv.z], i * 3); }
    blob.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    const col = new Float32Array(blob.attributes.position.count * 3), cc = new THREE.Color();
    for (let i = 0; i < blob.attributes.position.count; i++) { cc.setHex(greens[Math.floor(rand() * 4)]).offsetHSL((rand() - 0.5) * 0.03, 0, (blob.attributes.position.getY(i) - H) * 0.025 + (rand() - 0.5) * 0.06); col.set([cc.r, cc.g, cc.b], i * 3); }
    blob.setAttribute('color', new THREE.BufferAttribute(col, 3));
    blob.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(blob.attributes.position.count * 2), 2));
    parts.push(blob);
  }
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}
function pineGeometry() {
  const tg = [colored(new THREE.CylinderGeometry(0.22, 0.34, 4, 6).translate(0, 2, 0), 0x3e2f22)];
  for (let k = 0; k < 4; k++) tg.push(colored(new THREE.ConeGeometry(2.6 - k * 0.55, 3.2, 8).translate(0, 3.6 + k * 1.8, 0), [0x1c3a24, 0x22452a, 0x284e30, 0x2e5634][k]));
  return mergeGeometries(tg.map(g => g.index ? g.toNonIndexed() : g));
}

function forestScenery(track, root, out, { night, rand, free, sample, wet }) {
  const N = track.N, wd = track.wallDist, step = track.step;
  const SEC = 130;
  const openF = (i) => clamp01((Math.min(i, N - i) - 45) / 45); // start bölgesi açık alan
  const typeAt = (i, s) => (openF(i) < 1 ? 'kerb' : (((Math.floor(i / SEC) + (s > 0 ? 1 : 0)) % 2) ? 'stone' : 'kerb'));
  // her iki yan için serbest genişlik (diğer pist bölümlerine çarpmadan)
  const ext = { '-1': new Float32Array(N), '1': new Float32Array(N) };
  for (const s of [-1, 1]) {
    for (let i = 0; i < N; i += 4) {
      let e = 70;
      for (let d = wd + 4; d < 140; d += 6) {
        const p = track.pointAt(i, s * d), r = track.nearest(p.x, p.z, null);
        let di = Math.abs(r.i - i); di = Math.min(di, N - di);
        if (di > 12 && Math.abs(r.lat) < wd + 16) { e = (d - wd) * 0.5; break; }
        if (di > 12) { e = Math.min(e, (d - wd) * 0.5 + 10); }
      }
      for (let k = 0; k < 4 && i + k < N; k++) ext[s][i + k] = Math.max(6, Math.min(70, e));
    }
    // yumuşat (min filtre + ortalama)
    const a = ext[s], b = new Float32Array(N);
    for (let i = 0; i < N; i++) { let m = 999; for (let k = -10; k <= 10; k++) m = Math.min(m, a[(i + k + N) % N]); b[i] = m; }
    for (let i = 0; i < N; i++) { let t = 0; for (let k = -6; k <= 6; k++) t += b[(i + k + N) % N]; a[i] = t / 13; }
  }
  const noise = (i, s) => 0.5 + 0.5 * Math.sin(i * 0.031 + s * 2.1) * Math.cos(i * 0.017 + s);
  const peak = (i, s) => (9 + 14 * noise(i, s)) * openF(i);
  const STONE_H = 4.6;
  // yamaç profili: t∈[0,1] (duvar/blok arkasından ext sonuna)
  const slopeH = (i, s, t) => {
    const base = typeAt(i, s) === 'stone' ? STONE_H : 0;
    const P = peak(i, s) + base;
    const rise = t < 0.6 ? Math.pow(Math.sin(t / 0.6 * Math.PI / 2), 1.3) : Math.cos((t - 0.6) / 0.4 * Math.PI / 2);
    const lo = t < 0.6 ? base : 0;
    return lo + (P - lo) * rise;
  };
  // ---- yamaç ağı
  const grassT = TX.ground('forest').clone(); grassT.needsUpdate = true; grassT.repeat.set(1, 1);
  const slopeMat = new THREE.MeshStandardMaterial({ map: grassT, normalMap: TX.groundNormal('forest'), vertexColors: true, roughness: 0.95 });
  surfacePatch(slopeMat, { macro: 0.3 });
  const M = 12;
  for (const s of [-1, 1]) {
    const pos = [], col = [], uv = [], idx = [];
    const c = new THREE.Color();
    for (let ii = 0; ii <= N; ii++) {
      const i = ii % N;
      const kerb = typeAt(i, s) === 'kerb';
      const d0 = wd + (kerb ? 0.9 : 0.95);
      for (let j = 0; j < M; j++) {
        const t = j / (M - 1);
        const lat = d0 + ext[s][i] * Math.pow(t, 1.15);
        let h = slopeH(i, s, t);
        if (kerb && j === 0) h = 0.02;
        if (typeAt(i, s) === 'stone' && j === 0) h = STONE_H;
        if (j > 0 && j < M - 1) h += (Math.sin(i * 0.7 + j * 1.3) + Math.sin(i * 0.23 - j)) * 0.25;
        const p = track.pointAt(i, s * lat);
        pos.push(p.x, h, p.z);
        uv.push(ii * step / 10, lat / 10);
        c.setHex(0x55703a).lerp(new THREE.Color(0x3c5530), clamp01(h / 20)).offsetHSL(0, 0, Math.sin(i * 0.37 + j * 2.1) * 0.03);
        col.push(c.r, c.g, c.b);
        if (ii < N && j < M - 1) { const q = ii * M + j; if (s > 0) idx.push(q, q + M, q + 1, q + 1, q + M, q + M + 1); else idx.push(q, q + 1, q + M, q + 1, q + M + 1, q + M); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, slopeMat); m.receiveShadow = true; m.material.side = THREE.DoubleSide; root.add(m);
  }
  // ---- taş duvar bölümleri + önünde sarı-siyah bariyer
  const stoneMat = new THREE.MeshStandardMaterial({ map: TX.stoneWall(), normalMap: TX.stoneWallNormal(), normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.92, side: THREE.DoubleSide });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x5d5850, roughness: 0.9 });
  const railMat = new THREE.MeshStandardMaterial({ map: TX.hazardRail(), metalness: 0.4, roughness: 0.45, side: THREE.DoubleSide });
  const kerbs = [], posts = [];
  for (const s of [-1, 1]) {
    let i0 = 0;
    for (let i = 1; i <= N; i++) {
      const cur = typeAt(i0, s), nxt = i < N ? typeAt(i, s) : null;
      if (nxt === cur) continue;
      const i1 = i;
      if (cur === 'stone') {
        const w = new THREE.Mesh(rangeWall(track, s * (wd + 0.95), STONE_H, 5, 0, i0, i1), stoneMat); w.castShadow = true; w.receiveShadow = true; root.add(w);
        const r1 = new THREE.Mesh(rangeWall(track, s * (wd + 0.3), 0.34, 4, 0.42, i0, i1), railMat); r1.castShadow = true; root.add(r1);
        for (let k = i0; k < i1; k += 2) { const p = track.pointAt(k, s * (wd + 0.42)); posts.push({ x: p.x, z: p.z, y: 0.4, r: p.heading }); }
        // duvar uçlarında kapak
        for (const k of [i0, i1]) { const p = track.pointAt(k, s * (wd + 0.95)); const cm = new THREE.Mesh(new THREE.BoxGeometry(0.7, STONE_H + 0.2, 0.7), capMat); cm.position.set(p.x, STONE_H / 2, p.z); root.add(cm); }
      } else {
        for (let k = i0; k < i1; k++) {
          const p = track.pointAt(k, s * (wd + 0.45));
          kerbs.push({ x: p.x, z: p.z, y: 0.25, sx: 0.55, sy: 0.5, sz: step * 0.96, r: p.heading, c: new THREE.Color(Math.floor(k / 1) % 2 ? 0xd8262a : 0xf0f0ee) });
        }
      }
      i0 = i;
    }
  }
  const kGeo = new THREE.BoxGeometry(1, 1, 1);
  const kMat = new THREE.MeshStandardMaterial({ roughness: 0.75, map: TX.ground('industrial'), normalMap: TX.groundNormal('industrial') });
  root.add(instanced(kGeo, kMat, kerbs));
  root.add(instanced(new THREE.BoxGeometry(0.12, 0.8, 0.12), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, metalness: 0.5, roughness: 0.5 }), posts, false));
  // ---- viraj ok levhaları
  const chev = [];
  for (let i = 0; i < N; i += 6) {
    if (!track.curbMask[i]) continue;
    const dir = Math.sign(track.curv[i]) || 1, side = -dir;
    const p = track.pointAt(i, side * (wd + (typeAt(i, side) === 'stone' ? 0.85 : 1.4)));
    chev.push({ x: p.x, z: p.z, y: typeAt(i, side) === 'stone' ? 1.6 : 1.0, r: p.heading + Math.PI, dir });
  }
  for (const d of [-1, 1]) {
    const L = chev.filter(c => c.dir === d); if (!L.length) continue;
    const t = TX.chevron(d);
    root.add(instanced(new THREE.PlaneGeometry(0.75, 0.75), new THREE.MeshStandardMaterial({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: night ? 0.6 : 0.08, roughness: 0.5, side: THREE.DoubleSide }), L, false));
  }
  // ---- ağaçlar (yamaçta yükseklik takipli)
  const leafMat = windSway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 0.3, 9, 1.5, 0.035);
  const bl = [[], [], []], pines = [];
  for (let k = 0; k < 2100; k++) {
    const i = Math.floor(rand() * N), s = rand() < 0.5 ? -1 : 1, t = 0.1 + rand() * 0.88;
    const kerb = typeAt(i, s) === 'kerb';
    const lat = wd + (kerb ? 0.9 : 0.95) + ext[s][i] * Math.pow(t, 1.15);
    if (lat < wd + 4.5) continue;
    const p = track.pointAt(i, s * lat);
    if (Math.abs(track.nearest(p.x, p.z, null).lat) < wd + 4) continue;
    const y = slopeH(i, s, t) - 0.4;
    if (rand() < 0.72) bl[k % 3].push({ x: p.x, z: p.z, y, s: 0.9 + rand() * 0.6, r: rand() * 6 });
    else pines.push({ x: p.x, z: p.z, y, s: 1 + rand() * 0.7, r: rand() * 6 });
  }
  sample(1000, 70, (x, z) => pines.push({ x, z, s: 1 + rand() * 0.9, r: rand() * 6 }));
  sample(500, 70, (x, z) => bl[Math.floor(rand() * 3)].push({ x, z, s: 1 + rand() * 0.7, r: rand() * 6 }));
  bl.forEach((L, v) => root.add(instanced(broadleafGeometry(rand, v), leafMat, L)));
  root.add(instanced(pineGeometry(), leafMat, pines));
  // kayalar + çalılar yamaç eteğinde
  const bushes = [];
  for (let i = 0; i < N; i += 2) for (const s of [-1, 1]) {
    if (typeAt(i, s) !== 'kerb' || rand() < 0.5) continue;
    const p = track.pointAt(i, s * (wd + 2 + rand() * 2.5));
    bushes.push({ x: p.x, z: p.z, y: 0.2, s: 0.6 + rand() * 0.7, r: rand() * 6, c: new THREE.Color().setHSL(0.25 + rand() * 0.06, 0.45, 0.22 + rand() * 0.1) });
  }
  root.add(instanced(new THREE.IcosahedronGeometry(1, 1), windSway(new THREE.MeshStandardMaterial({ roughness: 0.9 }), 0.06, 1.5, -0.5, 0.03), bushes));
  mountains(root, track, rand, 0x4c5a52, false);
}
