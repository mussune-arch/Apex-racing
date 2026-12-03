// ============================================================
//  APEX motoru — varlık pişirici (asset cooker)
//  GLB araç modelini motorun kendi biçimine (.apxcar) çevirir:
//   - meshopt / quantization çözülür, dokular PNG'ye çevrilir (en çok 1024 px)
//   - model oyunun eksenine getirilir: +z ileri, +x sol, +y yukarı, zemin y=0, aks ortası orijin
//   - tekerlek parçaları dört köşeye ayrılır (dönen tekerlek için)
//   - gövde parçaları malzeme + role (boya, far, stop, iç mekân, diğer) göre birleştirilir
//  Kullanım: node cook.mjs <girdi.glb> <çıktı.apxcar> [--flip]
// ============================================================
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';

const [, , inPath, outPath, ...flags] = process.argv;
if (!inPath || !outPath) { console.error('kullanım: node cook.mjs girdi.glb çıktı.apxcar [--flip]'); process.exit(1); }
const FLIP = flags.includes('--flip');
const MAXTEX = 1024;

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

// ---------- küçük matematik yardımcıları
const box = () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
const boxEmpty = (b) => b.min[0] > b.max[0];
const boxUnion = (a, b) => { for (let k = 0; k < 3; k++) { a.min[k] = Math.min(a.min[k], b.min[k]); a.max[k] = Math.max(a.max[k], b.max[k]); } return a; };
const boxPt = (a, x, y, z) => { const p = [x, y, z]; for (let k = 0; k < 3; k++) { a.min[k] = Math.min(a.min[k], p[k]); a.max[k] = Math.max(a.max[k], p[k]); } };
const boxCenter = (b) => [0, 1, 2].map(k => (b.min[k] + b.max[k]) / 2);
const geoBox = (g) => { const b = box(); const P = g.pos; for (let i = 0; i < P.length; i += 3) boxPt(b, P[i], P[i + 1], P[i + 2]); return b; };
// 4x4 sütun-öncelikli matris ile nokta / yön dönüşümü
function xformGeo(g, m) {
  const P = g.pos, N = g.nor;
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    P[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    P[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    P[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  // normal matrisi: (A^-1)^T ∝ [a1×a2 | a2×a0 | a0×a1] (A'nın sütunları a0,a1,a2)
  const a0 = [m[0], m[1], m[2]], a1 = [m[4], m[5], m[6]], a2 = [m[8], m[9], m[10]];
  const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const c0 = cr(a1, a2), c1 = cr(a2, a0), c2 = cr(a0, a1);
  const det = a0[0] * c0[0] + a0[1] * c0[1] + a0[2] * c0[2];
  for (let i = 0; i < N.length; i += 3) {
    const x = N[i], y = N[i + 1], z = N[i + 2];
    const nx = c0[0] * x + c1[0] * y + c2[0] * z, ny = c0[1] * x + c1[1] * y + c2[1] * z, nz = c0[2] * x + c1[2] * y + c2[2] * z;
    const l = Math.hypot(nx, ny, nz) || 1;
    N[i] = nx / l; N[i + 1] = ny / l; N[i + 2] = nz / l;
  }
  if (det < 0) { const I = g.idx; for (let t = 0; t < I.length; t += 3) { const s = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = s; } }
}
const rotY180 = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
const rotY90 = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1];
const translate = (g, x, y, z) => { const P = g.pos; for (let i = 0; i < P.length; i += 3) { P[i] += x; P[i + 1] += y; P[i + 2] += z; } };
function computeNormals(g) {
  const P = g.pos, I = g.idx, N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { N[o] += nx; N[o + 1] += ny; N[o + 2] += nz; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}
function subset(g, tris) {
  const map = new Map(), pos = [], nor = [], uv = [], idx = [];
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const v = g.idx[t * 3 + k];
    let m = map.get(v);
    if (m === undefined) { m = map.size; map.set(v, m); pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); nor.push(g.nor[v * 3], g.nor[v * 3 + 1], g.nor[v * 3 + 2]); uv.push(g.uv[v * 2], g.uv[v * 2 + 1]); }
    idx.push(m);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
}
function merge(list) {
  if (list.length === 1) return list[0];
  let nv = 0, ni = 0; for (const g of list) { nv += g.pos.length / 3; ni += g.idx.length; }
  const o = { pos: new Float32Array(nv * 3), nor: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), idx: new Uint32Array(ni) };
  let vo = 0, io = 0;
  for (const g of list) {
    o.pos.set(g.pos, vo * 3); o.nor.set(g.nor, vo * 3); o.uv.set(g.uv, vo * 2);
    for (let i = 0; i < g.idx.length; i++) o.idx[io + i] = g.idx[i] + vo;
    vo += g.pos.length / 3; io += g.idx.length;
  }
  return o;
}

// ---------- oku
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(inPath);
await doc.transform(dequantize());
const root = doc.getRoot();

// dokular: aynı doku bir kez pişirilir
const texIndex = new Map(), textures = [];
async function cookTexture(tex) {
  if (!tex) return -1;
  if (texIndex.has(tex)) return texIndex.get(tex);
  const img = tex.getImage();
  if (!img) { texIndex.set(tex, -1); return -1; }
  let png;
  try {
    const s = sharp(Buffer.from(img));
    const meta = await s.metadata();
    const big = Math.max(meta.width || 1, meta.height || 1);
    png = await (big > MAXTEX ? s.resize({ width: meta.width >= meta.height ? MAXTEX : null, height: meta.height > meta.width ? MAXTEX : null }) : s).png({ compressionLevel: 9 }).toBuffer();
  } catch (e) { console.warn('doku çözülemedi:', tex.getName(), e.message); texIndex.set(tex, -1); return -1; }
  const i = textures.length; textures.push(png); texIndex.set(tex, i); return i;
}

const matIndex = new Map(), materials = [];
async function cookMaterial(m) {
  if (!m) m = null;
  if (matIndex.has(m)) return matIndex.get(m);
  let rec;
  if (!m) rec = { name: '', base: [0.7, 0.7, 0.7, 1], metal: 0, rough: 0.6, emissive: [0, 0, 0], tex: -1, alpha: 'OPAQUE', cutoff: 0.5, double: false, glass: false, clearcoat: 0 };
  else {
    const tr = m.getExtension('KHR_materials_transmission');
    const cc = m.getExtension('KHR_materials_clearcoat');
    const es = m.getExtension('KHR_materials_emissive_strength');
    const ef = m.getEmissiveFactor();
    const k = es ? es.getEmissiveStrength() : 1;
    const name = m.getName() || '';
    const transmission = tr ? tr.getTransmissionFactor() : 0;
    rec = {
      name, base: m.getBaseColorFactor(), metal: m.getMetallicFactor(), rough: m.getRoughnessFactor(),
      emissive: [ef[0] * k, ef[1] * k, ef[2] * k],
      tex: await cookTexture(m.getBaseColorTexture()), alpha: m.getAlphaMode(), cutoff: m.getAlphaCutoff(), double: m.getDoubleSided(),
      glass: transmission > 0.2 || (m.getAlphaMode() === 'BLEND' && RX.glass.test(name)),
      clearcoat: cc ? cc.getClearcoatFactor() : 0,
    };
  }
  const i = materials.length; materials.push(rec); matIndex.set(m, i); return i;
}

function uvTransformOf(m) {
  if (!m) return null;
  const info = m.getBaseColorTextureInfo();
  if (!info) return null;
  const t = info.getExtension && info.getExtension('KHR_texture_transform');
  const tc = info.getTexCoord();
  if (!t) return { tc };
  return { tc, off: t.getOffset(), sc: t.getScale(), rot: t.getRotation() };
}

const raw = [];
const scene = root.getDefaultScene() || root.listScenes()[0];
const stack = [...scene.listChildren()];
while (stack.length) {
  const node = stack.pop();
  stack.push(...node.listChildren());
  const mesh = node.getMesh();
  if (!mesh) continue;
  const M = node.getWorldMatrix();
  for (const prim of mesh.listPrimitives()) {
    if (prim.getMode() !== 4) continue;
    const pa = prim.getAttribute('POSITION'); if (!pa) continue;
    const n = pa.getCount();
    const pos = new Float32Array(n * 3), tmp = [];
    for (let i = 0; i < n; i++) { pa.getElement(i, tmp); pos[i * 3] = tmp[0]; pos[i * 3 + 1] = tmp[1]; pos[i * 3 + 2] = tmp[2]; }
    const mat = prim.getMaterial();
    const uvt = uvTransformOf(mat);
    const ua = prim.getAttribute(uvt && uvt.tc === 1 ? 'TEXCOORD_1' : 'TEXCOORD_0') || prim.getAttribute('TEXCOORD_0');
    const uv = new Float32Array(n * 2);
    if (ua) for (let i = 0; i < n; i++) {
      ua.getElement(i, tmp); let u = tmp[0], v = tmp[1];
      if (uvt && uvt.sc) { // KHR_texture_transform: T * R * S
        const cs = Math.cos(uvt.rot), sn = Math.sin(uvt.rot);
        const su = u * uvt.sc[0], sv = v * uvt.sc[1];
        u = cs * su + sn * sv + uvt.off[0]; v = -sn * su + cs * sv + uvt.off[1];
      }
      uv[i * 2] = u; uv[i * 2 + 1] = v;
    }
    const ix = prim.getIndices();
    let idx;
    if (ix) { idx = new Uint32Array(ix.getCount()); for (let i = 0; i < idx.length; i++) idx[i] = ix.getScalar(i); }
    else { idx = new Uint32Array(n); for (let i = 0; i < n; i++) idx[i] = i; }
    const g = { pos, nor: null, uv, idx };
    const na = prim.getAttribute('NORMAL');
    if (na) { g.nor = new Float32Array(n * 3); for (let i = 0; i < n; i++) { na.getElement(i, tmp); g.nor[i * 3] = tmp[0]; g.nor[i * 3 + 1] = tmp[1]; g.nor[i * 3 + 2] = tmp[2]; } }
    else g.nor = computeNormals(g);
    xformGeo(g, M);
    raw.push({ geo: g, mat: await cookMaterial(mat), name: (mat && mat.getName()) || '', box: null });
  }
}
for (const r of raw) r.box = geoBox(r.geo);

// ---------- carKit.js buildKit() ile aynı normalleştirme
const all = box(); for (const r of raw) boxUnion(all, r.box);
let size = [0, 1, 2].map(k => all.max[k] - all.min[k]), mid = boxCenter(all);
if (size[0] > size[2] * 1.15) {
  for (const r of raw) { xformGeo(r.geo, rotY90); r.box = geoBox(r.geo); }
  const b = box(); for (const r of raw) boxUnion(b, r.box);
  Object.assign(all, b); size = [0, 1, 2].map(k => all.max[k] - all.min[k]); mid = boxCenter(all);
}
const groundY = all.min[1];
const halfW = size[0] / 2, halfL = size[2] / 2;
const isWheelShape = (r) => {
  const b = r.box;
  if (b.max[1] - groundY > size[1] * 0.62) return false;
  if (b.max[0] - b.min[0] < size[0] * 0.6 || b.max[2] - b.min[2] < size[2] * 0.35) return false;
  const P = r.geo.pos, I = r.geo.idx;
  let center = 0, n = 0;
  for (let t = 0; t < I.length; t += 3 * 7) { const a = I[t] * 3; const x = P[a], z = P[a + 2]; n++; if (Math.abs(x - mid[0]) < halfW * 0.35 || Math.abs(z - mid[2]) < halfL * 0.12) center++; }
  return n > 0 && center / n < 0.06;
};
let wheelParts = raw.filter(r => RX.wheelName.test(r.name) && !/light/i.test(r.name) && isWheelShape(r));
if (!wheelParts.some(r => RX.tire.test(r.name))) {
  const cands = raw.filter(r => isWheelShape(r) && r.box.min[1] < groundY + size[1] * 0.06);
  wheelParts = wheelParts.concat(cands.filter(c => !wheelParts.includes(c)));
  const more = raw.filter(r => !wheelParts.includes(r) && isWheelShape(r) && r.box.min[1] < groundY + size[1] * 0.2);
  wheelParts = wheelParts.concat(more);
}
let tireRef = wheelParts.filter(r => RX.tire.test(r.name));
if (!tireRef.length && wheelParts.length) { const minY = Math.min(...wheelParts.map(r => r.box.min[1])); tireRef = wheelParts.filter(r => r.box.min[1] < minY + 0.02); }
const wz = box(); for (const r of tireRef) boxUnion(wz, r.box);
const cz = boxEmpty(wz) ? mid[2] : (wz.min[2] + wz.max[2]) / 2, cx = mid[0];
const quad = (x, z) => (z > cz ? 'F' : 'R') + (x > cx ? 'P' : 'N');
const pieces = { FP: [], FN: [], RP: [], RN: [] };
for (const r of wheelParts) {
  const P = r.geo.pos, I = r.geo.idx, lists = { FP: [], FN: [], RP: [], RN: [] };
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    lists[quad((P[a] + P[b] + P[c]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3)].push(t);
  }
  for (const q in lists) if (lists[q].length) {
    const g = subset(r.geo, lists[q]);
    pieces[q].push({ geo: g, box: geoBox(g), mat: r.mat, name: r.name, tire: tireRef.includes(r), fixed: RX.fixed.test(r.name) });
  }
}
const centers = {}, radii = {};
for (const q in pieces) {
  let b = box();
  for (const p of pieces[q]) if (p.tire) boxUnion(b, p.box);
  if (boxEmpty(b)) for (const p of pieces[q]) boxUnion(b, p.box);
  if (boxEmpty(b)) { console.error('tekerlek bulunamadı: ' + q); process.exit(2); }
  centers[q] = boxCenter(b); radii[q] = (b.max[1] - b.min[1]) / 2;
}
const avgZ = (rx) => { const b = box(); for (const r of raw) if (rx.test(r.name) && !wheelParts.includes(r)) boxUnion(b, r.box); return boxEmpty(b) ? null : boxCenter(b)[2]; };
const fz = (centers.FP[2] + centers.FN[2]) / 2, rz = (centers.RP[2] + centers.RN[2]) / 2, axMid = (fz + rz) / 2;
let forward = 1;
const hz = avgZ(RX.head), tz = avgZ(RX.tail);
if (hz != null && tz != null) forward = hz > tz ? 1 : -1;
else if (hz != null) forward = hz > axMid ? 1 : -1;
else if (tz != null) forward = tz < axMid ? 1 : -1;
else {
  const gb = box(); for (const r of raw) if (materials[r.mat].alpha === 'BLEND' && !wheelParts.includes(r)) boxUnion(gb, r.box);
  if (!boxEmpty(gb)) forward = boxCenter(gb)[2] > axMid ? 1 : -1;
}
if (FLIP) forward *= -1;
const ox = (centers.FP[0] + centers.FN[0] + centers.RP[0] + centers.RN[0]) / 4;
const norm = (g) => { translate(g, -ox, -groundY, -axMid); if (forward < 0) xformGeo(g, rotY180); };
const normPt = (p) => { let x = p[0] - ox, y = p[1] - groundY, z = p[2] - axMid; if (forward < 0) { x = -x; z = -z; } return [x, y, z]; };

const bodyRaw = raw.filter(r => !wheelParts.includes(r));
for (const r of bodyRaw) { norm(r.geo); r.box = geoBox(r.geo); }
const wheels = { FL: [], FR: [], RL: [], RR: [] }, wheelCenter = {};
let tireW = 0.25;
for (const q in pieces) {
  const c = normPt(centers[q]);
  const key = (c[2] > 0 ? 'F' : 'R') + (c[0] > 0 ? 'L' : 'R');
  wheelCenter[key] = c;
  for (const p of pieces[q]) {
    norm(p.geo); translate(p.geo, -c[0], -c[1], -c[2]); p.box = geoBox(p.geo);
    if (p.tire) tireW = Math.max(0.12, p.box.max[0] - p.box.min[0]);
    wheels[key].push(p);
  }
}
const groups = new Map();
for (const r of bodyRaw) {
  const role = RX.head.test(r.name) ? 'head' : RX.tail.test(r.name) ? 'tail' : RX.interior.test(r.name) ? 'interior' : RX.paint.test(r.name) ? 'paint' : 'other';
  const key = r.mat + '|' + role;
  if (!groups.has(key)) groups.set(key, { mat: r.mat, role, list: [] });
  groups.get(key).list.push(r.geo);
}
const parts = [];
for (const g of groups.values()) { const geo = merge(g.list); parts.push({ geo, mat: g.mat, role: g.role, box: geoBox(geo) }); }
const bb = box(); for (const p of parts) boxUnion(bb, p.box);
const W = (k) => wheelCenter[k] || [0, 0, 0];
const wr = Object.values(radii).reduce((a, b) => a + b, 0) / 4;
const kit = {
  wheelR: wr, tireW, wheelbase: W('FL')[2] - W('RL')[2], track: Math.abs(W('FL')[0] - W('FR')[0]),
  length: bb.max[2] - bb.min[2], width: bb.max[0] - bb.min[0], height: bb.max[1], zF: bb.max[2], zR: bb.min[2],
};

// ---------- yaz: "APXC" | sürüm u32 | json uzunluğu u32 | json | 4 bayt hizalı ikili blok
const chunks = []; let off = 0;
const push = (buf) => { const pad = (4 - (off % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); off += pad; } const o = off; chunks.push(Buffer.from(buf.buffer ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : buf)); off += buf.byteLength; return o; };
const geoRec = (g) => {
  const n = g.pos.length / 3, v = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) { v.set(g.pos.subarray(i * 3, i * 3 + 3), i * 8); v.set(g.nor.subarray(i * 3, i * 3 + 3), i * 8 + 3); v[i * 8 + 6] = g.uv[i * 2]; v[i * 8 + 7] = g.uv[i * 2 + 1]; }
  return { vOff: push(v), vCount: n, iOff: push(g.idx), iCount: g.idx.length };
};
const header = {
  kit,
  materials,
  textures: textures.map(t => ({ off: push(t), len: t.length })),
  parts: parts.map(p => ({ role: p.role, mat: p.mat, ...geoRec(p.geo) })),
  wheels: Object.fromEntries(Object.entries(wheels).map(([k, list]) => [k, { center: W(k), parts: list.map(p => ({ mat: p.mat, fixed: p.fixed, tire: p.tire, ...geoRec(p.geo) })) }])),
};
const json = Buffer.from(JSON.stringify(header));
const head = Buffer.alloc(12); head.write('APXC', 0); head.writeUInt32LE(1, 4); head.writeUInt32LE(json.length, 8);
const jpad = Buffer.alloc((4 - ((12 + json.length) % 4)) % 4);
fs.writeFileSync(outPath, Buffer.concat([head, json, jpad, ...chunks]));
const tris = parts.reduce((a, p) => a + p.geo.idx.length / 3, 0);
console.log(`${outPath}: ${parts.length} gövde parçası, ${Object.values(wheels).reduce((a, l) => a + l.length, 0)} tekerlek parçası, ${materials.length} malzeme, ${textures.length} doku, ${Math.round(tris)} üçgen; aks ${kit.wheelbase.toFixed(2)} m, iz ${kit.track.toFixed(2)} m, teker r ${kit.wheelR.toFixed(3)} m, ileri=${forward}`);
