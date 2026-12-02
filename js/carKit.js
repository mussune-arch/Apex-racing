// ============================================================
//  APEX — gerçek 3D araç modelleri (glTF) yükleyici ve normalleştirici
//  Herhangi bir araç modelini oyunun koordinatına çevirir:
//  z ileri, x sol, y yukarı, zemin y=0, aks ortası orijin.
//  Tekerlekleri (lastik/jant/disk/kaliper) dört köşeye ayırır.
// ============================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const KITS = {};
export function carKit(id) { return id ? KITS[id] || null : (Object.values(KITS)[0] || null); }
export function hasKits() { return Object.keys(KITS).length > 0; }

export function loadCarKits(list, onProgress) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const prog = {};
  const report = () => { if (!onProgress) return; let s = 0; for (const k of list) s += prog[k.id] || 0; onProgress(s / list.length); };
  const done = (item, resolve) => (gltf) => {
    try { KITS[item.id] = buildKit(gltf, item); } catch (e) { console.warn('Araç modeli işlenemedi:', item.id, e); }
    prog[item.id] = 1; report(); resolve();
  };
  const fail = (item, resolve) => (err) => { console.warn('Araç modeli yüklenemedi:', item.id, err); prog[item.id] = 1; report(); resolve(); };
  // yedek: base64 metin olarak yayınlanmış model (.glb.txt)
  const loadB64 = (item, resolve) => {
    fetch(item.url + '.txt').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(txt => {
      const bin = atob(txt.trim()), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      prog[item.id] = 0.9; report();
      loader.parse(bytes.buffer, '', done(item, resolve), fail(item, resolve));
    }).catch(fail(item, resolve));
  };
  return Promise.all(list.map(item => new Promise((resolve) => {
    fetch(item.url, { method: 'HEAD' }).then(r => {
      if (!r.ok) throw new Error('yok');
      loader.load(item.url, done(item, resolve), (ev) => { if (ev.total) { prog[item.id] = ev.loaded / ev.total; report(); } }, () => loadB64(item, resolve));
    }).catch(() => loadB64(item, resolve));
  })));
}

// nicemlenmiş (quantized) öznitelikleri float'a çevir
function toFloat(attr, size) {
  if (attr.array instanceof Float32Array && !attr.normalized && !attr.isInterleavedBufferAttribute) return attr;
  const n = attr.count, out = new Float32Array(n * size);
  for (let i = 0; i < n; i++) { out[i * size] = attr.getX(i); if (size > 1) out[i * size + 1] = attr.getY(i); if (size > 2) out[i * size + 2] = attr.getZ(i); }
  return new THREE.BufferAttribute(out, size);
}
function cleanGeo(g) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', toFloat(g.attributes.position, 3));
  if (g.attributes.normal) out.setAttribute('normal', toFloat(g.attributes.normal, 3));
  if (g.attributes.uv) out.setAttribute('uv', toFloat(g.attributes.uv, 2));
  else out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  out.setAttribute('uv1', g.attributes.uv1 ? toFloat(g.attributes.uv1, 2) : out.attributes.uv.clone());
  if (g.index) out.setIndex(Array.from(g.index.array)); else { const idx = []; for (let i = 0; i < g.attributes.position.count; i++) idx.push(i); out.setIndex(idx); }
  if (!out.attributes.normal) out.computeVertexNormals();
  return out;
}

// bir geometrinin üçgen alt kümesini kompakt yeni geometriye çıkar
function subset(g, tris) {
  const idx = g.index.array, map = new Map(), pos = [], nor = [], uv = [], uv1 = [], ni = [];
  const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array, U1 = g.attributes.uv1.array;
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const v = idx[t * 3 + k];
    let m = map.get(v);
    if (m === undefined) { m = map.size; map.set(v, m); pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); nor.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]); uv.push(U[v * 2], U[v * 2 + 1]); uv1.push(U1[v * 2], U1[v * 2 + 1]); }
    ni.push(m);
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  o.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  o.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  o.setIndex(ni);
  return o;
}

const RX = {
  wheelName: /tyre|tire|rim|rotor|disc|caliper|brembo|alpina|felg|feli|wheel|brakes?\b|brakes\./i,
  tire: /tyre|tire/i,
  fixed: /caliper|brembo|brakes?\b|brakes\./i,
  head: /head|_hl|light_hl|frontlight|front_light|lampen|glasslamp|hlglass/i,
  tail: /tail|rearlight|rear_light|light_rear/i,
  paint: /^body|body[_.\d]|_body|carpaint|paint|body1_pa/i,
  glass: /glass|window|windscreen|wind_screen/i,
  interior: /^int_|interior|seat|cloth|stitch|dashboard|gauge|steer|sw_|cpit|motec|radio|headliner|alcant/i,
};

function buildKit(gltf, item) {
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const raw = [];
  scene.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    const g = cleanGeo(o.geometry);
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'alphaMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'specularIntensityMap', 'specularColorMap']) {
      const t = o.material && o.material[k]; if (t && t.channel > 1) t.channel = 1; if (t) t.anisotropy = 16;
    }
    g.applyMatrix4(o.matrixWorld);
    g.computeBoundingBox();
    raw.push({ geo: g, mat: o.material, name: (o.material && o.material.name) || '', obj: o.name || '' });
  });
  const all = new THREE.Box3(); for (const r of raw) all.union(r.geo.boundingBox);
  const size = all.getSize(new THREE.Vector3()), mid = all.getCenter(new THREE.Vector3());
  // uzunluk ekseni X ise Z'ye döndür
  if (size.x > size.z * 1.15) {
    const rot = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    for (const r of raw) { r.geo.applyMatrix4(rot); r.geo.computeBoundingBox(); }
    all.makeEmpty(); for (const r of raw) all.union(r.geo.boundingBox);
    all.getSize(size); all.getCenter(mid);
  }
  const groundY = all.min.y;
  // ---- tekerlek parçalarını bul
  const halfW = size.x / 2, halfL = size.z / 2;
  const isWheelShape = (r) => {
    const b = r.geo.boundingBox;
    if (b.max.y - groundY > size.y * 0.62) return false;
    if (b.max.x - b.min.x < size.x * 0.6 || b.max.z - b.min.z < size.z * 0.35) return false;
    const P = r.geo.attributes.position.array, I = r.geo.index.array;
    let center = 0, n = 0;
    for (let t = 0; t < I.length; t += 3 * 7) { // örnekle
      const a = I[t] * 3; const x = P[a], z = P[a + 2];
      n++; if (Math.abs(x - mid.x) < halfW * 0.35 || Math.abs(z - mid.z) < halfL * 0.12) center++;
    }
    return n > 0 && center / n < 0.06;
  };
  let wheelParts = raw.filter(r => RX.wheelName.test(r.name) && !/light/i.test(r.name) && isWheelShape(r));
  if (!wheelParts.some(r => RX.tire.test(r.name))) {
    // isimden bulunamadı: şekil sezgisi
    const cands = raw.filter(r => isWheelShape(r) && r.geo.boundingBox.min.y < groundY + size.y * 0.06);
    wheelParts = wheelParts.concat(cands.filter(c => !wheelParts.includes(c)));
    const more = raw.filter(r => !wheelParts.includes(r) && isWheelShape(r) && r.geo.boundingBox.min.y < groundY + size.y * 0.2);
    wheelParts = wheelParts.concat(more);
  }
  // lastik = zemine en çok değen tekerlek parçası
  let tireRef = wheelParts.filter(r => RX.tire.test(r.name));
  if (!tireRef.length && wheelParts.length) { const minY = Math.min(...wheelParts.map(r => r.geo.boundingBox.min.y)); tireRef = wheelParts.filter(r => r.geo.boundingBox.min.y < minY + 0.02); }
  // her parçayı dört köşeye böl
  const wz = new THREE.Box3(); for (const r of tireRef) wz.union(r.geo.boundingBox);
  const cz = wz.isEmpty() ? mid.z : (wz.min.z + wz.max.z) / 2, cx = mid.x;
  const quad = (x, z) => (z > cz ? 'F' : 'R') + (x > cx ? 'P' : 'N');
  const pieces = { FP: [], FN: [], RP: [], RN: [] };
  for (const r of wheelParts) {
    const P = r.geo.attributes.position.array, I = r.geo.index.array;
    const lists = { FP: [], FN: [], RP: [], RN: [] };
    for (let t = 0; t < I.length / 3; t++) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      lists[quad((P[a] + P[b] + P[c]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3)].push(t);
    }
    for (const q in lists) if (lists[q].length) {
      const g = subset(r.geo, lists[q]); g.computeBoundingBox();
      pieces[q].push({ geo: g, mat: r.mat, name: r.name, tire: tireRef.includes(r), fixed: RX.fixed.test(r.name) });
    }
  }
  const centers = {}, radii = {};
  for (const q in pieces) {
    const box = new THREE.Box3();
    for (const p of pieces[q]) if (p.tire) box.union(p.geo.boundingBox);
    if (box.isEmpty()) for (const p of pieces[q]) box.union(p.geo.boundingBox);
    centers[q] = box.getCenter(new THREE.Vector3());
    radii[q] = (box.max.y - box.min.y) / 2;
  }
  // ---- ön yönü belirle
  const avgZ = (rx) => { const b = new THREE.Box3(); for (const r of raw) if (rx.test(r.name) && !wheelParts.includes(r)) b.union(r.geo.boundingBox); return b.isEmpty() ? null : b.getCenter(new THREE.Vector3()).z; };
  const fz = (centers.FP.z + centers.FN.z) / 2, rz = (centers.RP.z + centers.RN.z) / 2;
  const axMid = (fz + rz) / 2;
  let forward = 1;
  const hz = avgZ(RX.head), tz = avgZ(RX.tail);
  if (hz != null && tz != null) forward = hz > tz ? 1 : -1;
  else if (hz != null) forward = hz > axMid ? 1 : -1;
  else if (tz != null) forward = tz < axMid ? 1 : -1;
  else {
    let gb = new THREE.Box3(); for (const r of raw) if (r.mat && r.mat.transparent && !wheelParts.includes(r)) gb.union(r.geo.boundingBox);
    if (!gb.isEmpty()) forward = gb.getCenter(new THREE.Vector3()).z > axMid ? 1 : -1;
  }
  if (item.flip) forward *= -1;
  // ---- normalleştirme: aks ortası orijin, zemin 0, ileri +z
  const ox = (centers.FP.x + centers.FN.x + centers.RP.x + centers.RN.x) / 4;
  const N = new THREE.Matrix4();
  if (forward < 0) N.makeRotationY(Math.PI);
  N.multiply(new THREE.Matrix4().makeTranslation(-ox, -groundY, -axMid));
  const bodyRaw = raw.filter(r => !wheelParts.includes(r));
  for (const r of bodyRaw) { r.geo.applyMatrix4(N); r.geo.computeBoundingBox(); }
  const wheels = { FL: [], FR: [], RL: [], RR: [] };
  let tireW = 0.25;
  for (const q in pieces) {
    const c = centers[q].clone().applyMatrix4(N);
    const pos = (c.z > 0 ? 'F' : 'R') + (c.x > 0 ? 'L' : 'R');
    for (const p of pieces[q]) {
      p.geo.applyMatrix4(N); p.geo.translate(-c.x, -c.y, -c.z); p.geo.computeBoundingBox();
      if (p.tire) tireW = Math.max(0.12, p.geo.boundingBox.max.x - p.geo.boundingBox.min.x);
      wheels[pos].push({ geo: p.geo, mat: p.mat, name: p.name, fixed: p.fixed, center: c });
    }
  }
  const wc = (k) => wheels[k][0] ? wheels[k][0].center : new THREE.Vector3();
  // ---- gövde parçalarını malzemeye göre birleştir ve rol ata
  const groups = new Map();
  for (const r of bodyRaw) {
    const role = RX.head.test(r.name) ? 'head' : RX.tail.test(r.name) ? 'tail' : RX.interior.test(r.name) ? 'interior' : RX.paint.test(r.name) ? 'paint' : 'other';
    const key = r.mat.uuid + '|' + role;
    if (!groups.has(key)) groups.set(key, { mat: r.mat, role, list: [] });
    groups.get(key).list.push(r.geo);
  }
  const parts = [];
  for (const g of groups.values()) {
    const geo = g.list.length > 1 ? mergeGeometries(g.list, false) : g.list[0];
    if (!geo) continue;
    geo.computeBoundingBox(); geo.computeBoundingSphere();
    parts.push({ geo, mat: g.mat, matName: g.mat.name || '', role: g.role, interior: g.role === 'interior', paint: g.role === 'paint' });
  }
  const box = new THREE.Box3(); for (const p of parts) box.union(p.geo.boundingBox);
  let deckY = 0;
  for (const p of parts) { const P = p.geo.attributes.position.array; for (let i = 0; i < P.length; i += 3) if (P[i + 2] < box.min.z + 0.45 * (box.max.z - box.min.z) / 4.4 && Math.abs(P[i]) < 0.4) deckY = Math.max(deckY, P[i + 1]); }
  const headC = (side) => { const b = new THREE.Box3(); for (const p of parts) if (p.role === 'head') { const P = p.geo.attributes.position.array; for (let i = 0; i < P.length; i += 3) if (Math.sign(P[i]) === side) b.expandByPoint(new THREE.Vector3(P[i], P[i + 1], P[i + 2])); } return b.isEmpty() ? null : b.getCenter(new THREE.Vector3()); };
  const fl = wc('FL'), fr = wc('FR'), rl = wc('RL');
  const wr = Object.values(radii).reduce((a, b) => a + b, 0) / 4;
  const kit = {
    id: item.id, parts, wheels, wheelR: wr, tireW,
    wheelbase: fl.z - rl.z, track: Math.abs(fl.x - fr.x),
    length: box.max.z - box.min.z, width: box.max.x - box.min.x, height: box.max.y,
    zF: box.max.z, zR: box.min.z, deckY: deckY || box.max.y * 0.7,
    headL: headC(1) || new THREE.Vector3(box.max.x * 0.65, box.max.y * 0.45, box.max.z - 0.2),
    headR: headC(-1) || new THREE.Vector3(-box.max.x * 0.65, box.max.y * 0.45, box.max.z - 0.2),
    generic: true, credit: item.credit,
  };
  return kit;
}
