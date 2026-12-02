// ============================================================
//  APEX DRIFT — prosedürel araba modeli (gövde, kabin, jantlar,
//  fren diskleri, kaliperler, spoyler, egzoz, nitro alevi, neon)
// ============================================================
import * as THREE from 'three';
import * as TX from './textures.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { carKit } from './carKit.js';

const shared = {};
function M(key, fn) { return shared[key] || (shared[key] = fn()); }

export function paintMaterial(color, finish) {
  const c = new THREE.Color(color);
  const p = { color: c, envMapIntensity: 1.25 };
  switch (finish) {
    case 'metalik': Object.assign(p, { metalness: 0.65, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.04 }); break;
    case 'mat': Object.assign(p, { metalness: 0.15, roughness: 0.72, clearcoat: 0 }); break;
    case 'inci': Object.assign(p, { metalness: 0.4, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 1, iridescenceIOR: 1.35, iridescenceThicknessRange: [180, 600], sheen: 0.4, sheenColor: new THREE.Color(0xffffff) }); break;
    case 'krom': Object.assign(p, { metalness: 1, roughness: 0.06, clearcoat: 0.5, envMapIntensity: 1.6 }); break;
    case 'karbon': Object.assign(p, { metalness: 0.3, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.25 }); break;
    default: Object.assign(p, { metalness: 0.08, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03 });
  }
  return new THREE.MeshPhysicalMaterial(p);
}

const mats = {
  black: () => M('black', () => new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.6, metalness: 0.2 })),
  plastic: () => M('plastic', () => new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: 0.75, metalness: 0.05 })),
  glass: () => M('glass', () => new THREE.MeshPhysicalMaterial({ color: 0x0a0d12, roughness: 0.04, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6 })),
  chrome: () => M('chrome', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 1 })),
  tire: () => M('tire', () => new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92, metalness: 0 })),
  disc: () => M('disc', () => new THREE.MeshStandardMaterial({ color: 0x8b8f95, roughness: 0.35, metalness: 0.9 })),
  carbon: () => M('carbon', () => new THREE.MeshPhysicalMaterial({ map: TX.carbon(), roughness: 0.35, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05 })),
  well: () => M('well', () => new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1, side: THREE.DoubleSide })),
};

function profileShape(pts) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

function arch(pts, cz, cy, r, segs = 12) {
  pts.push([cz - r, cy]);
  for (let i = 1; i < segs; i++) {
    const a = Math.PI - i / segs * Math.PI;
    pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  pts.push([cz + r, cy]);
}

// shape (z,y) düzleminde -> genişlik boyunca extrude, X eksenine oturt
function extrudeSide(shape, width, bevel, curveSeg = 6) {
  const depth = Math.max(0.01, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 4, curveSegments: curveSeg, steps: 1 });
  g.rotateY(-Math.PI / 2); // shape.x -> z, extrude -> -x
  g.translate(depth / 2, 0, 0);
  return g;
}

function taper(g, fn) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    p.setX(i, x * fn(y, z));
  }
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

function smoothY(t) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }


// ------------------------------------------------------------
//  Kaplama (livery) dokusu — loft UV: x = halka (0 alt, 0.5 üst), y = boy (0 arka, 1 ön)
// ------------------------------------------------------------
export const LIVERIES = { none: 'Yok', stripes: 'Yarış Şeritleri', side: 'Yan Şerit', race: 'Numaralı Yarış', flames: 'Alevler', split: 'İki Ton' };
function liveryTexture(paint, car, BF) {
  const S = 1024, c = document.createElement('canvas'); c.width = S; c.height = S;
  const g = c.getContext('2d');
  const L = paint.livery, lc = paint.lcolor || '#ffffff', base = paint.color, c2 = paint.color2 || '#111111';
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  const X = (u) => u * S, Y = (v) => (1 - v) * S; // v: 0 arka 1 ön
  const vOf = (z) => (z - BF.zR + 0.012) / (BF.zF - BF.zR + 0.024);
  const b = car.body;
  if (L === 'stripes' || L === 'race') {
    g.fillStyle = lc;
    for (const o of [-0.026, 0.01]) g.fillRect(X(0.5 + o), 0, X(0.016), S);
  }
  if (L === 'side') {
    g.fillStyle = lc;
    for (const u of [0.205, 0.795 - 0.03]) g.fillRect(X(u), Y(0.97), X(0.03), S * 0.93);
    g.fillStyle = c2;
    for (const u of [0.24, 0.795 - 0.045]) g.fillRect(X(u), Y(0.95), X(0.008), S * 0.89);
  }
  if (L === 'split') {
    g.fillStyle = c2;
    g.fillRect(0, 0, X(0.17), S); g.fillRect(X(0.83), 0, X(0.17), S);
    g.fillStyle = lc; g.fillRect(X(0.17), 0, X(0.006), S); g.fillRect(X(0.83 - 0.006), 0, X(0.006), S);
  }
  if (L === 'flames') {
    const grad = (x0, x1) => { const gr = g.createLinearGradient(0, Y(1), 0, Y(0.5)); gr.addColorStop(0, '#ffe14a'); gr.addColorStop(0.5, '#ff7a1a'); gr.addColorStop(1, '#d0161b'); return gr; };
    for (const side of [0, 1]) {
      g.fillStyle = grad();
      g.beginPath();
      const u0 = side ? 0.62 : 0.08, u1 = side ? 0.92 : 0.38;
      g.moveTo(X(u0), Y(1)); g.lineTo(X(u1), Y(1));
      const n = 7;
      for (let k = 0; k <= n; k++) {
        const u = u1 - (u1 - u0) * k / n;
        const tip = 0.62 - (k % 2 ? 0 : 0.12) - Math.sin(k * 1.7) * 0.05;
        g.quadraticCurveTo(X(u + (side ? 0.02 : -0.02)), Y(tip + 0.12), X(u), Y(k % 2 ? tip + 0.1 : tip));
      }
      g.closePath(); g.fill();
    }
    // kaput
    g.fillStyle = grad();
    g.beginPath(); g.moveTo(X(0.42), Y(1)); g.lineTo(X(0.58), Y(1));
    for (let k = 0; k <= 5; k++) { const u = 0.58 - 0.16 * k / 5; g.quadraticCurveTo(X(u - 0.01), Y(0.8), X(u), Y(k % 2 ? 0.84 : 0.74)); }
    g.closePath(); g.fill();
  }
  if (L === 'race') {
    const num = String(paint.number == null ? 7 : paint.number).slice(0, 2);
    const zD = (b.roofF + b.roofR) / 2 - 0.15;
    const vDoor = vOf(zD);
    const fD = BF.F(zD);
    const RU = ringU(fD, fD.bot + (fD.sh - fD.bot) * 0.55);
    const circ = RU.circ;
    const sy = (S / circ) / (S / (BF.zF - BF.zR));
    const uDoor = RU.u;
    for (const [u, rot] of [[uDoor, Math.PI / 2], [1 - uDoor, -Math.PI / 2]]) {
      g.save(); g.translate(X(u), Y(vDoor)); g.rotate(rot); g.scale(1, sy);
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(0, 0, 62, 0, Math.PI * 2); g.fill();
      g.lineWidth = 8; g.strokeStyle = lc === '#ffffff' ? '#111' : lc; g.stroke();
      g.fillStyle = '#111'; g.font = 'italic 900 78px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(num, 0, 4);
      g.restore();
      // sponsorlar
      for (const [vv, txt, col] of [[vOf(-car.wheelbase / 2 - 0.05), 'NITRO-X', '#4aa8ff'], [vOf(car.wheelbase / 2 + 0.15), 'APEX', '#ff2e88']]) {
        g.save(); g.translate(X(u + (u < 0.5 ? 0.02 : -0.02)), Y(vv)); g.rotate(rot); g.scale(1, sy);
        g.fillStyle = '#0a0a0a'; g.fillRect(-70, -18, 140, 36);
        g.fillStyle = col; g.font = 'italic 900 26px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 0, 2);
        g.restore();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return t;
}

// ------------------------------------------------------------
//  Monoton kübik interpolasyon (taşma yapmayan eğri)
// ------------------------------------------------------------
function curve(keys) {
  keys = keys.slice().sort((a, b) => a[0] - b[0]);
  const xs = [], ys = [];
  for (const k of keys) { if (xs.length && Math.abs(k[0] - xs[xs.length - 1]) < 1e-4) { ys[ys.length - 1] = k[1]; continue; } xs.push(k[0]); ys.push(k[1]); }
  const n = xs.length, d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], q = a * a + b * b;
    if (q > 9) { const t = 3 / Math.sqrt(q); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// Stile göre gövde fonksiyonu: z -> kesit parametreleri
function bodyFunction(car) {
  const b = car.body, st = car.style, wb = car.wheelbase, R = car.wheelR;
  const zF = wb / 2 + b.fOver, zR = zF - b.L, W = b.W;
  const lerp = (a, c, t) => a + (c - a) * t;
  const topK = [
    [zR, b.deckY - (st === 'hatch' ? 0.34 : 0.22)], [zR + 0.06, b.deckY - (st === 'hatch' ? 0.13 : 0.07)], [zR + (st === 'hatch' ? 0.12 : 0.26), b.deckY],
    [b.rwBase, b.deckY + 0.01], [b.wsBase, b.hoodY + 0.01],
    [b.wsBase + (st === 'muscle' ? 0.9 : 0.45), b.hoodY - (st === 'super' ? 0.06 : 0.015)],
    [zF - (st === 'super' ? 0.6 : 0.45), lerp(b.hoodY, b.noseY, st === 'super' ? 0.7 : 0.5) + 0.03],
    [zF - 0.14, b.noseY + (st === 'super' ? 0.03 : 0.07)], [zF, b.noseY - 0.05],
  ];
  if (b.rwBase > zR + 0.3 && b.rwBase - b.wsBase < -0.2) topK.push([(b.rwBase + b.wsBase) / 2, lerp(b.deckY, b.hoodY, 0.5) + 0.01]);
  const top = curve(topK);
  const shK = [
    [zR, b.deckY - (st === 'hatch' ? 0.42 : 0.3)], [zR + 0.22, b.deckY - 0.1], [b.rwBase, b.deckY - 0.08], [b.wsBase, b.hoodY - 0.1],
    [zF - 0.35, b.noseY - 0.02], [zF, b.noseY - 0.14],
  ];
  const shRaw = curve(shK);
  const baseBot = curve([[zR, b.botY + 0.09], [zR + 0.35, b.botY], [zF - 0.38, b.botY], [zF, b.botY + 0.05]]);
  const ra = R + 0.065;
  const front = { super: 0.36, coupe: 0.24, hatch: 0.2, muscle: 0.12 }[st] || 0.22;
  const rear = { super: 0.2, coupe: 0.2, hatch: 0.1, muscle: 0.14 }[st] || 0.18;
  const bulgeF = { super: 0.02, coupe: 0.022, hatch: 0.02, muscle: 0.03 }[st];
  const bulgeR = { super: 0.055, coupe: 0.03, hatch: 0.025, muscle: 0.035 }[st];
  const n1 = st === 'super' ? 2.2 : st === 'muscle' ? 3.2 : 2.6;
  const n2 = st === 'hatch' ? 4.5 : 5.5;
  const F = (z) => {
    const t = top(z);
    let sh = Math.min(shRaw(z), t - 0.03);
    const ef = Math.max(0, (z - (zF - 0.62)) / 0.62), er = Math.max(0, ((zR + 0.5) - z) / 0.5);
    let hw = W / 2 * 0.965 * (1 - front * Math.pow(ef, 2.1) - rear * Math.pow(er, 2.3));
    hw += W / 2 * (bulgeF * Math.exp(-Math.pow((z - wb / 2) / 0.55, 2)) + bulgeR * Math.exp(-Math.pow((z + wb / 2) / 0.6, 2)));
    let bot = baseBot(z);
    for (const za of [wb / 2, -wb / 2]) {
      const dz = z - za;
      if (Math.abs(dz) < ra) bot = Math.max(bot, R + 0.005 + Math.sqrt(ra * ra - dz * dz));
    }
    bot = Math.min(bot, sh - 0.05);
    const hood = z > b.wsBase ? 1 : 0;
    let crown = hood ? 0.022 : (z < b.rwBase ? 0.018 : 0.01);
    if (st === 'super' && z > b.wsBase) crown = -0.035 * Math.exp(-Math.pow((z - wb / 2) / 0.5, 2)) + 0.01;
    return { hw, top: t, sh, bot, crown, n1, n2 };
  };
  const ySurf = (z, x) => {
    const f = F(z);
    const fx = Math.min(1, Math.abs(x) / f.hw);
    const c = Math.pow(fx, f.n1 / 2), sn = Math.sqrt(Math.max(0, 1 - c * c));
    return f.sh + (f.top - f.sh) * Math.pow(sn, 2 / f.n1) + f.crown * (1 - fx * fx) * sn;
  };
  return { F, ySurf, zF, zR, W, ra };
}

function ringHalf(f, LO = 9, HI = 12) {
  const pts = [];
  for (let i = 0; i <= LO; i++) {
    const a = -Math.PI / 2 + i / LO * Math.PI / 2, c = Math.cos(a), sn = Math.sin(a);
    pts.push([f.hw * 0.975 * Math.pow(Math.abs(c), 2 / f.n2), f.sh - (f.sh - f.bot) * Math.pow(Math.abs(sn), 2 / f.n2)]);
  }
  for (let i = 1; i <= HI; i++) {
    const a = i / HI * Math.PI / 2, c = Math.cos(a), sn = Math.sin(a);
    const x = f.hw * Math.pow(c, 2 / f.n1), fx = x / f.hw;
    pts.push([x, f.sh + (f.top - f.sh) * Math.pow(sn, 2 / f.n1) + f.crown * (1 - fx * fx) * sn]);
  }
  return pts;
}
// halka üzerinde verilen yüksekliğe karşılık gelen yay-uzunluğu oranı (+x tarafı)
function ringU(f, y) {
  const h = ringHalf(f);
  let tot = 0, at = null;
  for (let i = 1; i < h.length; i++) {
    const d = Math.hypot(h[i][0] - h[i - 1][0], h[i][1] - h[i - 1][1]);
    if (at == null && h[i - 1][1] <= y && h[i][1] >= y) at = tot + d * (y - h[i - 1][1]) / Math.max(1e-6, h[i][1] - h[i - 1][1]);
    tot += d;
  }
  return { u: (at == null ? tot * 0.3 : at) / (2 * tot), circ: 2 * tot };
}

// Kesit loft'u ile gövde geometrisi (malzeme grupları: 0 boya, 1 plastik)
function loftBody(BF) {
  const { F, zF, zR } = BF;
  const zs = [];
  for (let z = zR; z < zF - 1e-6; z += 0.03) zs.push(z);
  zs.push(zF);
  const LO = 9, HI = 12;
  const half = (f) => ringHalf(f, LO, HI);
  const rings = [];
  const ringOf = (z, scale = 1) => {
    const h = half(F(z));
    const ring = h.map(p => [p[0], p[1]]);
    for (let i = h.length - 2; i >= 1; i--) ring.push([-h[i][0], h[i][1]]);
    if (scale !== 1) { let cy = 0; for (const p of ring) cy += p[1]; cy /= ring.length; for (const p of ring) { p[0] *= scale; p[1] = cy + (p[1] - cy) * scale; } }
    return ring;
  };
  rings.push({ z: zR - 0.012, pts: ringOf(zR, 0.9) });
  for (const z of zs) rings.push({ z, pts: ringOf(z) });
  rings.push({ z: zF + 0.012, pts: ringOf(zF, 0.9) });
  const RN = rings[0].pts.length;
  const pos = [], uv = [];
  const zSpan = (zF - zR) + 0.024;
  rings.forEach((r) => {
    let tot = 0; const cum = [0];
    for (let j = 1; j <= RN; j++) { const a2 = r.pts[j - 1], b2 = r.pts[j % RN]; tot += Math.hypot(b2[0] - a2[0], b2[1] - a2[1]); cum.push(tot); }
    r.pts.forEach((p, j) => { pos.push(p[0], p[1], r.z); uv.push(cum[j] / tot, (r.z - zR + 0.012) / zSpan); });
  });
  const idx = [[], []];
  const vid = (si, j) => si * RN + (j % RN);
  for (let si = 0; si < rings.length - 1; si++) {
    for (let j = 0; j < RN; j++) {
      const a = vid(si, j), bb = vid(si, j + 1), c = vid(si + 1, j), d = vid(si + 1, j + 1);
      const ym = (pos[a * 3 + 1] + pos[bb * 3 + 1] + pos[c * 3 + 1] + pos[d * 3 + 1]) / 4;
      const f = F(rings[si].z);
      // aşağı bakan yüzler ve alt bant: plastik
      const dy = pos[bb * 3 + 1] - pos[a * 3 + 1], dx = pos[bb * 3] - pos[a * 3];
      const down = Math.abs(dx) > Math.abs(dy) * 1.2 && ym < f.sh;
      const m = (ym < f.bot + 0.06 || down) ? 1 : 0;
      idx[m].push(a, bb, c, bb, d, c);
    }
  }
  // uç kapakları
  const capBase = pos.length / 3;
  for (const [si, dir] of [[0, -1], [rings.length - 1, 1]]) {
    const r = rings[si];
    let cx = 0, cy = 0; for (const p of r.pts) { cx += p[0]; cy += p[1]; } cx /= RN; cy /= RN;
    const c = pos.length / 3; pos.push(cx, cy, r.z); uv.push(0.5, 0.5);
    for (let j = 0; j < RN; j++) {
      const a = vid(si, j), bb = vid(si, j + 1);
      const ym = (pos[a * 3 + 1] + pos[bb * 3 + 1]) / 2;
      const m = ym < F(r.z).bot + 0.08 ? 1 : 0;
      if (dir > 0) idx[m].push(c, a, bb); else idx[m].push(c, bb, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([...idx[0], ...idx[1]]);
  g.addGroup(0, idx[0].length, 0);
  g.addGroup(idx[0].length, idx[1].length, 1);
  safeNormals(g);
  return g;
}

// Kabin loft'u: 0 boya (tavan/sütun), 1 cam, 2 siyah çıta
function loftCabin(car, BF) {
  const b = car.body, st = car.style, W = b.W;
  const { F, ySurf } = BF;
  const z0 = b.rwBase, z1 = b.wsBase;
  const beltF = ySurf(z1, 0), beltR = ySurf(z0, 0);
  const roofW = { super: 0.31, coupe: 0.335, hatch: 0.37, muscle: 0.35 }[st] * W;
  const yRoof = (z) => {
    if (z >= b.roofF) { const t = Math.min(1, (z1 - z) / (z1 - b.roofF)); return ySurf(z, 0) + (b.roofH - ySurf(z, 0)) * (1 - Math.pow(1 - t, st === 'super' ? 1.25 : 1.45)); }
    if (z >= b.roofR) return b.roofH + 0.012 * Math.sin(Math.PI * (z - b.roofR) / (b.roofF - b.roofR));
    const t = Math.min(1, (b.roofR - z) / (b.roofR - z0));
    return b.roofH - (b.roofH - ySurf(z, 0)) * Math.pow(t, st === 'hatch' ? 1.9 : 1.25);
  };
  const K = 6, RR = 7;
  const zs = [];
  const N = 70;
  for (let i = 0; i <= N; i++) zs.push(z0 + (z1 - z0) * i / N);
  const zB = b.roofR + (b.roofF - b.roofR) * 0.42;
  const pos = [], idx = [[], [], []];
  const rings = zs.map(z => {
    const f = F(z);
    const hwBelt = f.hw * 0.885;
    const base = ySurf(z, hwBelt) - 0.025;
    const yr = Math.max(base + 0.002, yRoof(z));
    const hfrac = Math.min(1, Math.max(0, (yr - base) / Math.max(0.05, b.roofH - beltF)));
    const hwR = hwBelt * 0.97 + (roofW - hwBelt * 0.97) * Math.sqrt(hfrac);
    const edgeDrop = 0.045 * hfrac;
    const pts = [];
    for (let k = 0; k <= K; k++) {
      const q = k / K;
      const x = hwBelt + (hwR - hwBelt) * Math.pow(q, 1.15) + 0.022 * Math.sin(Math.PI * q) * hfrac;
      pts.push([x, base + (yr - edgeDrop - base) * q]);
    }
    for (let k = 1; k <= RR; k++) {
      const q = k / RR;
      pts.push([hwR * (1 - q), yr - edgeDrop * Math.pow(1 - q, 2.2)]);
    }
    const n = pts.length;
    for (let k = n - 2; k >= 0; k--) pts.push([-pts[k][0], pts[k][1]]);
    return { z, pts };
  });
  const RN = rings[0].pts.length;
  rings.forEach(r => r.pts.forEach(p => pos.push(p[0], p[1], r.z)));
  const roofA = K, roofB = RN - 1 - K; // tavan bölgesi indeks aralığı
  for (let si = 0; si < rings.length - 1; si++) {
    const z = (rings[si].z + rings[si + 1].z) / 2;
    for (let j = 0; j < RN - 1; j++) {
      const a = si * RN + j, bb = a + 1, c = a + RN, d = c + 1;
      const side = j < roofA || j >= roofB;
      const corner = j === roofA - 1 || j === roofB;
      const sill = j === 0 || j === RN - 2;
      let m;
      if (z > b.roofF) m = side ? (corner ? 0 : 1) : 1; // ön cam + A sütunu
      else if (z >= b.roofR) {
        if (!side) m = 0; // tavan
        else if (Math.abs(z - zB) < 0.05) m = 2; // B sütunu
        else m = corner ? 0 : 1;
      } else {
        const cp = st === 'hatch' ? z < z0 + 0.16 : z < b.roofR - 0.14;
        m = side ? (cp || corner ? 0 : 1) : 1;
      }
      if (side && sill && m === 1) m = 2;
      idx[m].push(a, bb, c, bb, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([...idx[0], ...idx[1], ...idx[2]]);
  let o = 0;
  for (let m = 0; m < 3; m++) { g.addGroup(o, idx[m].length, m); o += idx[m].length; }
  safeNormals(g);
  return { geo: g, beltF, beltR, yRoof, roofW };
}

function honeycomb() {
  return M('honey', () => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d');
    g.fillStyle = '#050505'; g.fillRect(0, 0, 128, 64);
    g.strokeStyle = '#2a2c30'; g.lineWidth = 2;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 12; x++) {
      const cx = x * 11 + (y % 2) * 5.5, cy = y * 9;
      g.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; g.lineTo(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5); } g.closePath(); g.stroke();
    }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(3, 1);
    return t;
  });
}


// Aynı malzemeyi paylaşan statik alt parçaları tek mesh'te birleştir (draw call azaltma)
const _inv = new THREE.Matrix4(), _mm = new THREE.Matrix4();
function mergeByMaterial(group) {
  group.updateMatrixWorld(true);
  _inv.copy(group.matrixWorld).invert();
  const buckets = new Map(), victims = [];
  group.traverse(o => {
    if (!o.isMesh || Array.isArray(o.material) || o.userData.keep) return;
    let a = o.parent, dyn = false;
    while (a && a !== group) { if (a.userData.keep) dyn = true; a = a.parent; }
    if (dyn) return;
    const g = o.geometry.index ? o.geometry.clone() : null;
    if (!g || !g.attributes.normal || !g.attributes.uv) return;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
    _mm.multiplyMatrices(_inv, o.matrixWorld);
    g.applyMatrix4(_mm);
    if (_mm.determinant() < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
    const key = o.material.uuid + (o.castShadow ? '|s' : '') + '|' + o.renderOrder;
    if (!buckets.has(key)) buckets.set(key, { mat: o.material, list: [], cast: o.castShadow, ro: o.renderOrder });
    buckets.get(key).list.push(g); victims.push(o);
  });
  for (const o of victims) { o.parent.remove(o); o.geometry.dispose(); }
  for (const b of buckets.values()) {
    const geo = b.list.length === 1 ? b.list[0] : mergeGeometries(b.list, false);
    if (!geo) continue;
    const m = new THREE.Mesh(geo, b.mat);
    m.castShadow = b.cast; m.receiveShadow = true; m.renderOrder = b.ro;
    group.add(m);
    if (b.list.length > 1) for (const g of b.list) g.dispose();
  }
  // boş kalan grupları temizle
  const empties = [];
  group.traverse(o => { if (o !== group && o.isGroup && o.children.length === 0) empties.push(o); });
  for (const e of empties) e.parent && e.parent.remove(e);
}

// ------------------------------------------------------------
export function buildCar(car, cs, opts = {}) {
  const kit0 = car.model ? carKit(car.model) : null;
  if (kit0 && !opts.procedural) return buildCarGLB(car, cs, opts, kit0);
  const b = car.body, P = cs.parts, paint = cs.paint;
  const wb = car.wheelbase, R = car.wheelR;
  const BF = bodyFunction(car);
  const { zF, zR, F, ySurf } = BF;
  const W = b.W;
  const st = car.style;
  const root = new THREE.Group();
  root.name = 'car-' + car.id;
  const body = new THREE.Group();
  root.add(body);
  const comZ = wb * (car.frontWeight - 0.5);
  body.position.set(0, -car.cgH, -comZ);

  const paintMat = paintMaterial(paint.color, paint.finish);
  const paint2 = paintMaterial(paint.color2 || '#111111', paint.finish === 'krom' ? 'metalik' : paint.finish);
  const lowered = (P.suspension >= 2 ? (cs.tune.rideF + cs.tune.rideR) / 2 : (P.suspension === 1 ? -20 : 0)) / 1000;
  const bot = b.botY;

  // ---------- gövde
  let bodyPaint = paintMat;
  if (paint.livery && paint.livery !== 'none') {
    bodyPaint = paintMat.clone();
    bodyPaint.map = liveryTexture(paint, car, BF);
    bodyPaint.color.set(0xffffff);
  }
  const bodyMesh = new THREE.Mesh(loftBody(BF), [bodyPaint, mats.plastic()]);
  bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
  body.add(bodyMesh);

  // tekerlek davlumbazı içleri
  const ra = BF.ra;
  for (const az of [wb / 2, -wb / 2]) {
    const wg = new THREE.CylinderGeometry(ra - 0.012, ra - 0.012, W - 0.25, 22, 1, true, 0, Math.PI);
    wg.rotateZ(Math.PI / 2);
    const well = new THREE.Mesh(wg, mats.well());
    well.position.set(0, R + 0.005, az);
    body.add(well);
  }

  // ---------- kabin
  const cab = loftCabin(car, BF);
  const glass = mats.glass();
  const cabin = new THREE.Mesh(cab.geo, [paint.roof2 ? paint2 : paintMat, glass, mats.black()]);
  cabin.castShadow = true;
  body.add(cabin);
  const beltF = cab.beltF;
  // iç mekan (camdan görünen)
  const intMat = M('interior', () => new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.85 }));
  const dash = new THREE.Mesh(new THREE.BoxGeometry(W * 0.78, 0.16, 0.36), intMat);
  dash.position.set(0, beltF - 0.02, b.wsBase - 0.22);
  body.add(dash);
  for (const sx of [1, -1]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.62, 0.14), intMat);
    seat.position.set(sx * 0.38, beltF - 0.05, b.roofF - 0.62); seat.rotation.x = -0.25;
    body.add(seat);
  }
  const wheelS = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.022, 8, 24), mats.black());
  wheelS.position.set(0.37, beltF + 0.08, b.wsBase - 0.45); wheelS.rotation.x = -0.4;
  body.add(wheelS);

  // ---------- farlar
  const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeaf4ff, emissiveIntensity: 1.2, roughness: 0.1, metalness: 0.3 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x500000, emissive: 0xff1010, emissiveIntensity: 0.9, roughness: 0.25 });
  const rev = new THREE.MeshStandardMaterial({ color: 0x777777, emissive: 0xffffff, emissiveIntensity: 0 });
  const lens = M('lens', () => new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, metalness: 0, transmission: 0, transparent: true, opacity: 0.12, clearcoat: 1, envMapIntensity: 1.5, depthWrite: false }));
  const hz = zF - 0.16;
  const fH = F(hz);
  const hx = fH.hw * (st === 'super' ? 0.66 : 0.64);
  const hy = ySurf(hz, hx) - (st === 'muscle' ? 0.07 : 0.04);
  const slope = Math.atan2(F(zF - 0.05).top - F(zF - 0.3).top, 0.25);
  for (const sx of [1, -1]) {
    const hl = new THREE.Group();
    hl.position.set(sx * hx, hy, hz);
    hl.rotation.set(-slope * 0.7, sx * -0.42, 0);
    const housing = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10), mats.black());
    housing.scale.set(st === 'muscle' ? 0.15 : 0.24, st === 'super' ? 0.045 : 0.065, 0.06);
    hl.add(housing);
    if (st === 'muscle') {
      for (const ox of [-0.1, 0.1]) { const pr = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), head); pr.position.set(ox * 0.6, 0, 0.058); hl.add(pr); }
    } else {
      for (const ox of [-0.09, 0.06]) { const pr = new THREE.Mesh(new THREE.CircleGeometry(0.03, 16), head); pr.position.set(sx * ox, 0.005, 0.057); hl.add(pr); }
      const drl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.012, 0.02), head);
      drl.position.set(0, st === 'super' ? -0.028 : -0.045, 0.045); drl.rotation.z = sx * 0.06;
      hl.add(drl);
    }
    const lensM = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10), lens);
    lensM.scale.copy(housing.scale).multiplyScalar(1.03);
    lensM.position.z = 0.004;
    hl.add(lensM);
    body.add(hl);
  }
  // ızgara ve hava girişleri
  const honey = new THREE.MeshStandardMaterial({ map: honeycomb(), roughness: 0.6, metalness: 0.3 });
  const gy = bot + (b.noseY - bot) * (st === 'super' ? 0.35 : 0.48);
  const grille = new THREE.Mesh(new THREE.PlaneGeometry(W * (st === 'muscle' ? 0.66 : st === 'super' ? 0.55 : 0.46), st === 'muscle' ? 0.2 : 0.14), honey);
  grille.position.set(0, gy, zF + 0.013);
  body.add(grille);
  const intake = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.7, 0.07), honey);
  intake.position.set(0, bot + 0.07, zF + 0.006);
  body.add(intake);
  for (const sx of [1, -1]) {
    const si = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.1), honey);
    si.position.set(sx * W * 0.33, bot + 0.12, zF - 0.02); si.rotation.y = sx * 0.5;
    body.add(si);
  }
  // stop lambaları
  const tz = zR + 0.045;
  const fT = F(tz + 0.05);
  const ty = (st === 'hatch' ? fT.sh + 0.06 : fT.top - 0.11);
  for (const sx of [1, -1]) {
    const tl = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), tail);
    tl.scale.set(st === 'muscle' ? 0.3 : 0.22, st === 'hatch' ? 0.07 : 0.045, 0.06);
    tl.position.set(sx * fT.hw * (st === 'hatch' ? 0.82 : 0.68), ty, tz);
    tl.rotation.y = sx * 0.3;
    body.add(tl);
    const rl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.035, 0.03), rev);
    rl.position.set(sx * fT.hw * 0.4, bot + 0.16, zR - 0.005);
    body.add(rl);
  }
  if (st === 'super' || st === 'coupe') {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(fT.hw * 1.05, 0.016, 0.03), tail);
    strip.position.set(0, ty + 0.01, tz - 0.035);
    body.add(strip);
  }
  // aynalar
  const mz = b.wsBase - 0.12;
  const fM = F(mz);
  for (const sx of [1, -1]) {
    const my = ySurf(mz, fM.hw * 0.86) + 0.09;
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.025, 0.05), mats.black());
    stalk.position.set(sx * (fM.hw * 0.9 + 0.04), my - 0.03, mz);
    body.add(stalk);
    const mir = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), paintMat);
    mir.scale.set(0.085, 0.055, 0.1);
    mir.position.set(sx * (fM.hw * 0.9 + 0.11), my, mz);
    body.add(mir);
    const mg = new THREE.Mesh(new THREE.CircleGeometry(1, 16), mats.chrome());
    mg.scale.set(0.07, 0.045, 1); mg.position.set(sx * (fM.hw * 0.9 + 0.11), my, mz - 0.092); mg.rotation.y = Math.PI;
    body.add(mg);
    // kapı kolu
    const hzp = (b.roofF + b.roofR) / 2 - 0.25;
    const fh = F(hzp);
    const hdl = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.022, 0.13), mats.black());
    hdl.position.set(sx * fh.hw * 0.985, fh.sh - 0.04, hzp);
    body.add(hdl);
  }
  // plakalar
  const plMat = new THREE.MeshStandardMaterial({ map: TX.plate(paint.plate), roughness: 0.5 });
  const plR = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.105), plMat);
  plR.position.set(0, (st === 'hatch' ? bot + 0.28 : bot + 0.25), zR - 0.014); plR.rotation.y = Math.PI;
  body.add(plR);
  const plF = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.105), plMat);
  plF.position.set(0, bot + 0.14, zF + 0.016);
  body.add(plF);
  // difüzör kanatçıkları
  const diff = new THREE.Group();
  const dm = P.aero >= 2 ? mats.carbon() : mats.plastic();
  const dbase = new THREE.Mesh(new THREE.BoxGeometry(W * 0.74, 0.03, 0.34), dm); diff.add(dbase);
  for (let k = -2; k <= 2; k++) { const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.09, 0.32), dm); fin.position.set(k * 0.16, -0.04, 0); diff.add(fin); }
  diff.position.set(0, bot + 0.06, zR + 0.17); diff.rotation.x = -0.12;
  body.add(diff);
  // kaput çizgisi efekti için ince yarık (kapı)
  const seamMat = M('seam', () => new THREE.MeshBasicMaterial({ color: 0x050505 }));
  for (const sx of [1, -1]) for (const sz of [b.wsBase - 0.08, (b.roofR + b.roofF) / 2 - 0.55]) {
    const f = F(sz);
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.004, Math.max(0.05, f.sh - f.bot - 0.08), 0.006), seamMat);
    seam.position.set(sx * f.hw * 0.978, (f.sh + f.bot) / 2 + 0.01, sz);
    body.add(seam);
  }
  b.hoodYEff = ySurf(b.wsBase + 0.55, 0);

  // ---------- aero parçaları
  if (P.aero >= 1) {
    const lip = new THREE.Mesh(new THREE.BoxGeometry(W * 0.92, 0.025, 0.14), mats.carbon());
    lip.position.set(0, bot + 0.0, zF - 0.02);
    body.add(lip);
  }
  if (P.aero >= 2) {
    for (const sx of [1, -1]) {
      const sk = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, wb - 0.75), mats.carbon());
      sk.position.set(sx * (W / 2 - 0.04), bot + 0.02, 0);
      body.add(sk);
    }
  }
  const wingLevel = P.aero;
  if (wingLevel === 1) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(W * 0.8, 0.03, 0.12), paint2);
    s.position.set(0, ySurf(zR + 0.12, 0) + 0.02, zR + 0.12); s.rotation.x = 0.2;
    body.add(s);
  } else if (wingLevel === 2) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(W * 0.86, 0.09, 0.2), paint2);
    s.position.set(0, ySurf(zR + 0.14, 0) + 0.03, zR + 0.14); s.rotation.x = 0.35;
    body.add(s);
  } else if (wingLevel === 3) {
    const wing = new THREE.Group();
    const wangle = 0.08 + (cs.tune.wing || 50) / 100 * 0.25;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(W * 0.96, 0.025, 0.3), mats.carbon());
    blade.rotation.x = wangle;
    blade.position.y = 0.3;
    wing.add(blade);
    const flap = new THREE.Mesh(new THREE.BoxGeometry(W * 0.96, 0.015, 0.1), paint2);
    flap.position.set(0, 0.35, -0.17); flap.rotation.x = wangle + 0.5;
    wing.add(flap);
    for (const sx of [1, -1]) {
      const ep = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.2, 0.42), paint2);
      ep.position.set(sx * W * 0.48, 0.3, -0.03);
      wing.add(ep);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.12), mats.black());
      stand.position.set(sx * W * 0.28, 0.15, 0.02); stand.rotation.x = -0.25;
      wing.add(stand);
    }
    wing.position.set(0, ySurf(zR + 0.32, 0) - 0.01, zR + 0.32);
    wing.traverse(o => { if (o.isMesh) o.castShadow = true; });
    body.add(wing);
    const split = new THREE.Mesh(new THREE.BoxGeometry(W * 0.98, 0.02, 0.26), mats.carbon());
    split.position.set(0, bot - 0.01, zF - 0.02);
    body.add(split);
  }
  // kaput havalandırma (motor seviyesi / muscle)
  if (P.engine >= 2 || st === 'muscle') {
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.07, 0.6), st === 'muscle' ? mats.black() : mats.carbon());
    scoop.position.set(0, b.hoodYEff - 0.015, b.wsBase + 0.55);
    scoop.rotation.x = -0.06;
    body.add(scoop);
  }
  // kafes (hafifletme 3)
  if (P.weight >= 3) {
    const cageMat = M('cage', () => new THREE.MeshStandardMaterial({ color: 0xd0d4d8, metalness: 0.8, roughness: 0.3 }));
    const zc2 = (b.roofF + b.roofR) / 2;
    for (const sx of [1, -1]) body.add(beam(new THREE.Vector3(sx * W * 0.3, beltF - 0.1, zc2), new THREE.Vector3(sx * W * 0.27, b.roofH - 0.07, zc2), 0.03, cageMat));
    body.add(beam(new THREE.Vector3(W * 0.27, b.roofH - 0.07, zc2), new THREE.Vector3(-W * 0.27, b.roofH - 0.07, zc2), 0.03, cageMat));
  }

  // ---------- egzoz
  const exhausts = [];
  const tipR = 0.04 + P.exhaust * 0.012;
  const exPos = car.ev ? [] : st === 'muscle' ? [0.55, -0.55] : st === 'super' ? [0.12, -0.12] : st === 'hatch' ? [0.0] : [0.42, -0.42];
  for (const ex of exPos) {
    const g = new THREE.CylinderGeometry(tipR, tipR * 0.9, 0.22, 16, 1, true);
    g.rotateX(Math.PI / 2);
    const tip = new THREE.Mesh(g, mats.chrome());
    const ey = st === 'super' ? F(zR + 0.05).sh - 0.12 : F(zR + 0.05).bot + 0.05;
    tip.position.set(ex, ey, zR + 0.02);
    body.add(tip);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(tipR * 0.85, 16), mats.black());
    inner.position.set(ex, ey, zR + 0.0); inner.rotation.y = Math.PI;
    body.add(inner);
    exhausts.push(new THREE.Vector3(ex, ey, zR - 0.1));
  }
  // nitro / geri tepme alevleri
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x66aaff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const flameCore = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const flames = [];
  for (const e of exhausts) {
    const fg = new THREE.ConeGeometry(tipR * 1.3, 0.9, 12, 1, true); fg.rotateX(-Math.PI / 2); fg.translate(0, 0, -0.45);
    const f = new THREE.Mesh(fg, flameMat);
    const cg = new THREE.ConeGeometry(tipR * 0.6, 0.45, 10, 1, true); cg.rotateX(-Math.PI / 2); cg.translate(0, 0, -0.22);
    f.add(new THREE.Mesh(cg, flameCore));
    f.position.copy(e).add(new THREE.Vector3(0, 0, 0.08));
    f.visible = false;
    f.userData.keep = true;
    body.add(f);
    flames.push(f);
  }

  // ---------- neon (alt aydınlatma)
  let neon = null;
  if (paint.neon && paint.neon !== 'none') {
    const nm = new THREE.MeshBasicMaterial({ map: TX.radial(paint.neon, 'neon'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 });
    neon = new THREE.Mesh(new THREE.PlaneGeometry(W * 2.2, b.L * 1.5), nm);
    neon.rotation.x = -Math.PI / 2;
    neon.position.set(0, 0.03, (zF + zR) / 2);
    neon.renderOrder = 2;
    neon.userData.keep = true;
    body.add(neon);
    const tube = new THREE.Mesh(new THREE.BoxGeometry(W * 0.8, 0.02, b.L * 0.7), new THREE.MeshBasicMaterial({ color: paint.neon }));
    tube.position.set(0, bot + 0.0, (zF + zR) / 2);
    body.add(tube);
  }


  // ---------- far huzmeleri (hacimsel, gece)
  const beamMat = M('beam', () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uCol: { value: new THREE.Color(0xdfe9ff) } },
    vertexShader: `varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ vZ = position.z; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uCol; varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ float t = clamp(vZ / 16.0, 0.0, 1.0); float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.4); float a = (1.0 - t) * (1.0 - t) * 0.075 * edge; gl_FragColor = vec4(uCol * a, a); }`,
  }));
  const beams = new THREE.Group(); beams.visible = false; beams.userData.keep = true;
  for (const sx of [1, -1]) {
    const cg = new THREE.ConeGeometry(2.4, 16, 18, 1, true);
    cg.rotateX(-Math.PI / 2); cg.translate(0, 0, 8);
    const cm = new THREE.Mesh(cg, beamMat);
    cm.position.set(sx * hx, hy, hz + 0.05); cm.rotation.x = 0.07;
    cm.renderOrder = 4; cm.userData.keep = true;
    beams.add(cm);
  }
  body.add(beams);
  mergeByMaterial(body);

  // ---------- tekerlekler
  const wheels = [];
  const fwz = wb / 2, rwz = -wb / 2;
  const camF = (P.suspension >= 2 ? cs.tune.camberF : -0.8) * Math.PI / 180;
  const camR = (P.suspension >= 2 ? cs.tune.camberR : -0.5) * Math.PI / 180;
  for (let i = 0; i < 4; i++) {
    const front = i < 2, left = i % 2 === 0;
    const wroot = new THREE.Group();
    const camberG = new THREE.Group();
    camberG.rotation.z = (left ? -1 : 1) * (front ? camF : camR);
    wroot.add(camberG);
    const spin = new THREE.Group();
    camberG.add(spin);
    const w = buildWheel(car, paint, left, P);
    spin.add(w.rotating);
    camberG.add(w.fixed);
    // gövde-yerel varsayılan konum (CoM çerçevesi)
    wroot.position.set((left ? 1 : -1) * car.track / 2, R - car.cgH - lowered, (front ? fwz : rwz) - comZ);
    root.add(wroot);
    wheels.push({ root: wroot, spin, camber: camberG, disc: w.disc, front, left });
  }

  bodyMesh.castShadow = true;

  const api = {
    root, body, wheels, paintMat, bodyPaint, exhausts, flames, neon,
    head, tail, rev, comZ, lowered,
    lightsOn: false,
    setLights(on, beamsOn) { this.lightsOn = on; head.emissiveIntensity = on ? 3.5 : 1.0; tail.emissiveIntensity = on ? 1.6 : 0.6; beams.visible = !!(on && beamsOn); },
    bodyMesh, damageLevel: 0,
    // çarpışma göçüğü: dünya noktasında gövdeyi içeri bük
    damage(worldPoint, strength) {
      if (strength < 4) return;
      const g = bodyMesh.geometry, pos = g.attributes.position;
      bodyMesh.updateMatrixWorld(true);
      const lp = worldPoint.clone().applyMatrix4(new THREE.Matrix4().copy(bodyMesh.matrixWorld).invert());
      const r = 0.6, amt = Math.min(0.1, (strength - 3) * 0.008) * (1 - this.damageLevel * 0.5);
      const zc = (zF + zR) / 2;
      let moved = 0;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const dx = x - lp.x, dy = (y - lp.y) * 1.4, dz = z - lp.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > r) continue;
        const k = Math.pow(1 - d / r, 2) * amt * (0.8 + Math.random() * 0.4);
        let ix = -x, iz = (zc - z) * 0.35, iy = 0;
        const il = Math.hypot(ix, iz) || 1;
        pos.setXYZ(i, x + ix / il * k, y - k * 0.25 + iy, z + iz / il * k);
        moved++;
      }
      if (moved) { pos.needsUpdate = true; safeNormals(g); }
      this.damageLevel = Math.min(1, this.damageLevel + (strength - 3.5) * 0.007);
    },
    setBrake(b) { tail.emissiveIntensity = b > 0.1 ? 4.5 : (this.lightsOn ? 1.6 : 0.6); },
    setReverse(r) { rev.emissiveIntensity = r ? 3 : 0; },
    setFlames(mode, t) {
      for (const f of flames) {
        f.visible = mode !== 0;
        if (!f.visible) continue;
        const s = 0.75 + Math.sin(t * 90 + f.id) * 0.18 + Math.random() * 0.2;
        f.scale.set(1, 1, mode === 1 ? s * 1.3 : s * 0.6);
        f.material.color.setHex(mode === 1 ? 0x5aa0ff : 0xff8a2a);
      }
    },
    // alt neon her zaman yere yapışık kalsın (araç alçaltılınca yolun altına girmesin)
    groundNeon() { if (!neon) return; const h = root.position.y - car.cgH; neon.position.y = 0.035 - h; const air = Math.max(0, h - 0.2); neon.material.opacity = 0.9 * Math.max(0, 1 - air / 1.2); },
    // fizikten görsel güncelleme
    sync(veh, dt) {
      root.position.copy(veh.pos);
      root.quaternion.copy(veh.quat);
      this.groundNeon();
      for (let i = 0; i < 4; i++) {
        const pw = veh.wheels[i], vw = wheels[i];
        vw.root.position.set(pw.hp.x, pw.hp.y - pw.len, pw.hp.z);
        vw.root.rotation.y = pw.front ? -veh.steerAngle : 0;
        vw.spin.rotation.x = pw.rot;
        if (vw.disc) vw.disc.material.emissiveIntensity = Math.max(0, pw.heat - 0.3) * 2.5;
      }
      this.setBrake(veh.controls.brake * (veh.gear >= 0 ? 1 : 0) + (veh.gear < 0 ? 0 : 0));
      this.setReverse(veh.gear < 0);
    },
    // ağ / önizleme için fiziksiz güncelleme
    syncSimple(steer, speed, dt) {
      this.groundNeon();
      for (let i = 0; i < 4; i++) {
        const vw = wheels[i];
        vw.root.rotation.y = vw.front ? -steer : 0;
        vw.spin.rotation.x += speed / R * dt;
      }
    },
    dispose() {
      root.traverse(o => {
        if (o.isMesh) {
          o.geometry.dispose();
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of ms) if (!Object.values(shared).includes(m)) m.dispose();
        }
      });
    },
  };
  return api;
}

function beam(a, b, r, mat) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.BoxGeometry(r, r, d.length());
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().normalize());
  return m;
}

// ------------------------------------------------------------
function buildWheel(car, paint, left, P) {
  const R = car.wheelR, Wt = car.tireW;
  const rimR = R * 0.7;
  const rotating = new THREE.Group();
  const fixed = new THREE.Group();
  const side = new THREE.Group(); // dış yüz +x'e bakar; sağ tekerlekte aynalanır
  rotating.add(side);
  if (!left) side.scale.x = -1;

  // lastik (lathe profili)
  const prof = [];
  const hw = Wt / 2;
  const sw = R - rimR;
  prof.push(new THREE.Vector2(rimR + 0.005, -hw * 0.92));
  prof.push(new THREE.Vector2(rimR + sw * 0.45, -hw));
  prof.push(new THREE.Vector2(R - 0.035, -hw * 0.98));
  prof.push(new THREE.Vector2(R - 0.008, -hw * 0.85));
  prof.push(new THREE.Vector2(R, -hw * 0.5));
  prof.push(new THREE.Vector2(R, hw * 0.5));
  prof.push(new THREE.Vector2(R - 0.008, hw * 0.85));
  prof.push(new THREE.Vector2(R - 0.035, hw * 0.98));
  prof.push(new THREE.Vector2(rimR + sw * 0.45, hw));
  prof.push(new THREE.Vector2(rimR + 0.005, hw * 0.92));
  const tg = new THREE.LatheGeometry(prof, 36);
  tg.rotateZ(-Math.PI / 2);
  const tire = new THREE.Mesh(tg, mats.tire());
  tire.castShadow = true;
  side.add(tire);
  // diş çizgileri (dönüşü göstermek için)
  const tread = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.001, R + 0.001, Wt * 0.6, 36, 1, true), M('tread', () => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 16; const g = c.getContext('2d');
    g.fillStyle = '#151515'; g.fillRect(0, 0, 256, 16);
    g.fillStyle = '#0a0a0a'; for (let x = 0; x < 256; x += 8) g.fillRect(x, 0, 3, 16);
    const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
  }));
  tread.rotation.z = Math.PI / 2;
  side.add(tread);

  // jant
  const rimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(paint.rimColor || '#c9ced6'), metalness: 0.9, roughness: 0.22, envMapIntensity: 1.3 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, Wt * 0.86, 28, 1, true), rimMat);
  barrel.rotation.z = Math.PI / 2;
  side.add(barrel);
  const lipW = paint.rim === 3 ? 0.03 : 0.012;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR - 0.004, lipW, 8, 36), paint.rim === 3 ? mats.chrome() : rimMat);
  lip.rotation.y = Math.PI / 2;
  lip.position.x = Wt * 0.43;
  side.add(lip);
  const faceX = paint.rim === 3 ? Wt * 0.1 : Wt * 0.36;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.22, rimR * 0.26, 0.05, 20), rimMat);
  hub.rotation.z = Math.PI / 2; hub.position.x = faceX;
  side.add(hub);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.12, rimR * 0.12, 0.055, 16), mats.black());
  cap.rotation.z = Math.PI / 2; cap.position.x = faceX + 0.005;
  side.add(cap);
  // bijonlar
  for (let i = 0; i < 5; i++) {
    const a = i / 5 * Math.PI * 2;
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.06, 6), mats.chrome());
    nut.rotation.z = Math.PI / 2;
    nut.position.set(faceX + 0.004, Math.cos(a) * rimR * 0.17, Math.sin(a) * rimR * 0.17);
    side.add(nut);
  }
  const style = paint.rim || 0;
  const spokeCount = [5, 10, 12, 5, 10, 10][style];
  for (let i = 0; i < spokeCount; i++) {
    const a = i / spokeCount * Math.PI * 2;
    const g = new THREE.Group();
    g.rotation.x = a;
    let len = rimR * 0.78, wid = [0.075, 0.022, 0.05, 0.08, 0.028, 0.035][style], thick = [0.04, 0.03, 0.012, 0.05, 0.035, 0.03][style];
    if (style === 4) {
      for (const off of [-0.18, 0.18]) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(thick, len * 0.6, wid), rimMat);
        s.position.set(faceX - 0.01, rimR * 0.5, 0); s.rotation.x = off; s.position.z = off * rimR * 0.4;
        g.add(s);
      }
      const s0 = new THREE.Mesh(new THREE.BoxGeometry(thick, len * 0.45, wid * 1.3), rimMat);
      s0.position.set(faceX - 0.01, rimR * 0.3, 0);
      g.add(s0);
    } else {
      const s = new THREE.Mesh(new THREE.BoxGeometry(thick, len, wid), rimMat);
      s.position.set(faceX - 0.01 - (style === 3 ? -0.0 : 0), rimR * 0.2 + len / 2 - 0.02, 0);
      if (style === 2) s.rotation.y = 0.6;
      if (style === 1) { s.rotation.x = (i % 2 ? 0.3 : -0.3); }
      g.add(s);
    }
    side.add(g);
  }
  if (style === 1) { // mesh halka
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rimR * 0.62, 0.01, 6, 30), rimMat);
    ring.rotation.y = Math.PI / 2; ring.position.x = faceX;
    side.add(ring);
  }
  if (style === 3) { // derin çanak iç yüzey
    const dish = new THREE.Mesh(new THREE.CylinderGeometry(rimR - 0.005, rimR * 0.7, Wt * 0.33, 28, 1, true), mats.chrome());
    dish.rotation.z = Math.PI / 2; dish.position.x = Wt * 0.27;
    side.add(dish);
  }

  // fren diski + kaliper (dönmeyen)
  const fside = new THREE.Group();
  if (!left) fside.scale.x = -1;
  fixed.add(fside);
  const discMat = new THREE.MeshStandardMaterial({ color: 0x8b8f95, roughness: 0.35, metalness: 0.9, emissive: 0xff4400, emissiveIntensity: 0 });
  const discR = rimR * (0.82 + P.brakes * 0.04);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(discR, discR, 0.028, 32), discMat);
  disc.rotation.z = Math.PI / 2; disc.position.x = -0.0;
  fside.add(disc);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(discR * 0.45, discR * 0.45, 0.04, 20), mats.disc());
  hat.rotation.z = Math.PI / 2; hat.position.x = 0.01;
  fside.add(hat);
  const calMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(paint.caliper || '#d71920'), roughness: 0.35, metalness: 0.3 });
  const calLen = 0.14 + P.brakes * 0.03;
  const cal = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, calLen), calMat);
  cal.position.set(0.02, discR * 0.72, -discR * 0.5);
  cal.rotation.x = -0.6;
  fside.add(cal);
  mergeByMaterial(side);
  mergeByMaterial(fside);
  return { rotating, fixed, disc: { material: discMat } };
}


// ============================================================
//  glTF tabanlı araç (gerçek model)
// ============================================================
const kitMatCache = new Map();
function kitMaterial(m) {
  // boya/jant/far gibi araca özel olmayan malzemeleri paylaş
  if (kitMatCache.has(m.uuid)) return kitMatCache.get(m.uuid);
  let out = m;
  if ((m.name || '') === 'Glass') out = new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: 0.1, roughness: 0.03, transparent: true, opacity: 0.62, clearcoat: 1, envMapIntensity: 1.5, side: THREE.DoubleSide, depthWrite: false });
  else if ((m.name || '') === 'Mirror') out = mats.chrome();
  else if (m.isMeshPhysicalMaterial && m.transmission > 0) { out = m.clone(); out.transmission = 0; out.transparent = true; out.opacity = 0.6; }
  kitMatCache.set(m.uuid, out);
  return out;
}

function decalTexture(kind, paint, flip) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (kind === 'stripes') {
    c.width = 256; c.height = 512;
    g.fillStyle = paint.lcolor || '#ffffff';
    g.fillRect(40, 0, 70, 512); g.fillRect(146, 0, 70, 512);
  } else if (kind === 'number') {
    c.width = 256; c.height = 256;
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.fill();
    g.lineWidth = 14; g.strokeStyle = paint.lcolor && paint.lcolor !== '#ffffff' ? paint.lcolor : '#111'; g.stroke();
    g.fillStyle = '#111'; g.font = 'italic 900 140px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(paint.number == null ? 7 : paint.number).slice(0, 2), 128, 136);
  } else if (kind === 'sponsor') {
    c.width = 512; c.height = 128;
    g.fillStyle = '#0a0a0a'; g.fillRect(0, 0, 512, 128);
    g.fillStyle = flip ? '#4aa8ff' : '#ff2e88'; g.font = 'italic 900 84px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(flip ? 'NITRO-X' : 'APEX', 256, 70);
  } else if (kind === 'flames') {
    c.width = 512; c.height = 256;
    const gr = g.createLinearGradient(0, 0, 512, 0); gr.addColorStop(0, '#d0161b'); gr.addColorStop(0.5, '#ff7a1a'); gr.addColorStop(1, '#ffe14a');
    g.fillStyle = gr;
    // alev dilleri: önden (sol) arkaya (sağ) uzanır
    for (let k = 0; k < 7; k++) {
      const y0 = 50 + k * 26, len = 260 + ((k * 73) % 5) * 45, w = 22 + (k % 3) * 8;
      g.beginPath();
      g.moveTo(0, y0 - w);
      g.bezierCurveTo(len * 0.4, y0 - w * 1.4, len * 0.7, y0 - w * 0.2 - 18, len, y0 - 10 - (k % 2) * 16);
      g.bezierCurveTo(len * 0.7, y0 + w * 0.3, len * 0.4, y0 + w * 1.2, 0, y0 + w);
      g.closePath(); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  if (flip) { t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; }
  return t;
}

// glTF gövdede plakanın oturacağı düz yüzeyi bul (kit başına önbellekli)
const _plRay = new THREE.Raycaster();
function kitPlateSpots(kit, sx, sy) {
  const key = sx.toFixed(3) + '|' + sy.toFixed(3);
  kit._plates = kit._plates || {};
  if (kit._plates[key]) return kit._plates[key];
  const meshes = kit.parts.filter(p => !p.interior && p.role !== 'head' && p.role !== 'tail' && !(p.mat && p.mat.transparent)).map(p => { const m = new THREE.Mesh(p.geo); m.updateMatrixWorld(true); return m; });
  const halfW = 0.24 / sx; // plaka yarı genişliği + pay (kit ölçeğinde)
  const o = new THREE.Vector3(), d = new THREE.Vector3();
  const cast = (x, y, rear) => {
    o.set(x, y, rear ? kit.zR - 1 : kit.zF + 1); d.set(0, 0, rear ? 1 : -1);
    _plRay.set(o, d); _plRay.far = kit.length * 0.45;
    const h = _plRay.intersectObjects(meshes, false)[0];
    return h ? { z: h.point.z, n: h.face ? h.face.normal : null } : null;
  };
  const find = (rear) => {
    const H = kit.height, best = { s: 1e9, r: null };
    const pref = (rear ? 0.42 : 0.24) / sy;
    for (let y = 0.12 / sy; y < H * 0.72; y += 0.02 / sy) {
      const c = cast(0, y, rear); if (!c || !c.n) continue;
      const nz = Math.abs(c.n.z); if (nz < 0.7) continue;
      const a = cast(-halfW, y, rear), b = cast(halfW, y, rear);
      const up = cast(0, y + 0.06 / sy, rear), dn = cast(0, y - 0.06 / sy, rear);
      if (!a || !b || !up || !dn) continue;
      const zs = [c.z, a.z, b.z, up.z, dn.z];
      const spread = Math.max(...zs) - Math.min(...zs);
      if (spread > 0.12) continue;
      // tercih: istenen yüksekliğe yakın, düz ve dik
      const sc = Math.abs(y - pref) * 2 + spread * 6 + (1 - nz) * 2;
      if (sc < best.s) {
        const zOut = rear ? Math.min(...zs) - 0.006 : Math.max(...zs) + 0.006;
        const pitch = Math.atan2((up.z - dn.z) * (rear ? -1 : 1), 0.12 / sy) * 0.8;
        best.s = sc; best.r = { pos: new THREE.Vector3(0, y, zOut), pitch: Math.max(-0.5, Math.min(0.5, pitch)), rear };
      }
    }
    return best.r;
  };
  const out = [];
  for (const rear of [true, false]) { const r = find(rear); if (r) out.push(r); }
  kit._plates[key] = out;
  return out;
}

function buildCarGLB(car, cs, opts = {}, kit) {
  const P = cs.parts, paint = cs.paint;
  const wb = car.wheelbase, R = car.wheelR, b = car.body;
  const root = new THREE.Group(); root.name = 'car-' + car.id;
  const body = new THREE.Group(); root.add(body);
  const comZ = wb * (car.frontWeight - 0.5);
  body.position.set(0, -car.cgH, -comZ);
  let ws, sx, sy, sz;
  if (kit.generic) { const sc = car.kitScale || wb / kit.wheelbase; ws = sx = sy = sz = sc; }
  else { ws = R / kit.wheelR; sz = wb / kit.wheelbase; sx = car.track / kit.track; sy = Math.max(Math.min(1.12, Math.max(0.86, b.H / kit.height)), ws * 0.96); }
  body.scale.set(sx, sy, sz);
  const factory = kit.generic && paint.factory !== false;
  const headMats = [], tailMats = [];
  const lowered = (P.suspension >= 2 ? (cs.tune.rideF + cs.tune.rideR) / 2 : (P.suspension === 1 ? -20 : 0)) / 1000;

  const paintMat = paintMaterial(paint.color, paint.finish);
  const paint2 = paintMaterial(paint.livery === 'split' || paint.roof2 ? (paint.color2 || '#111111') : paint.color, paint.finish === 'krom' ? 'metalik' : paint.finish);
  const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeaf4ff, emissiveIntensity: 1.0, roughness: 0.1, metalness: 0.3 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x500000, emissive: 0xff1010, emissiveIntensity: 0.6, roughness: 0.25 });
  const signal = new THREE.MeshStandardMaterial({ color: 0x553300, emissive: 0xff8a00, emissiveIntensity: 0.25 });
  const rev = new THREE.MeshStandardMaterial({ color: 0x777777, emissive: 0xffffff, emissiveIntensity: 0 });
  const rimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(paint.rimColor || '#c9ced6'), metalness: 0.95, roughness: 0.2, envMapIntensity: 1.3 });
  const rim2 = new THREE.MeshStandardMaterial({ color: new THREE.Color(paint.rimColor || '#c9ced6').multiplyScalar(0.35), metalness: 0.9, roughness: 0.35 });
  const calMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(paint.caliper || '#d71920'), roughness: 0.35, metalness: 0.3 });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x8b8f95, roughness: 0.35, metalness: 0.9, emissive: 0xff4400, emissiveIntensity: 0 });

  const paintMeshes = [];
  for (const part of kit.parts) {
    if (part.interior && opts.lod) continue;
    const n = part.matName;
    let m;
    if (kit.generic) {
      if (part.role === 'paint') m = factory ? kitMaterial(part.mat) : paintMat;
      else if (part.role === 'head') { m = part.mat.clone(); m.emissive = new THREE.Color(0xfff2dc); m.emissiveIntensity = 0.6; headMats.push(m); }
      else if (part.role === 'tail') { m = part.mat.clone(); m.emissive = new THREE.Color(0xff1010); m.emissiveIntensity = 0.4; tailMats.push(m); }
      else m = kitMaterial(part.mat);
      const mesh = new THREE.Mesh(part.geo, m);
      mesh.castShadow = !part.interior; mesh.receiveShadow = true;
      if (m.transparent) mesh.renderOrder = 3;
      body.add(mesh);
      if (part.role === 'paint') paintMeshes.push(mesh);
      continue;
    }
    if (/^Paint 1/.test(n)) m = paintMat;
    else if (/^Paint 2/.test(n)) m = paint2;
    else if (n === 'Headlight') m = head;
    else if (n === 'Brakelight') m = tail;
    else if (n === 'Signallight') m = signal;
    else m = kitMaterial(part.mat);
    if ((m === paintMat || m === paint2) && part.mat.aoMap && !m.aoMap) { m.aoMap = part.mat.aoMap; m.aoMapIntensity = 0.8; }
    const mesh = new THREE.Mesh(part.geo, m);
    mesh.castShadow = !part.interior; mesh.receiveShadow = true;
    if (m.transparent) mesh.renderOrder = 3;
    body.add(mesh);
    if (m === paintMat || m === paint2) paintMeshes.push(mesh);
  }

  // kaplama (decal)
  if (!factory && paint.livery && paint.livery !== 'none' && paint.livery !== 'split' && paintMeshes.length) {
    const target = paintMeshes.reduce((a, m2) => (m2.geometry.attributes.position.count > a.geometry.attributes.position.count ? m2 : a), paintMeshes[0]);
    const tmp = new THREE.Mesh(target.geometry); tmp.updateMatrixWorld(true);
    const decal = (pos, rot, size, tex) => {
      try {
        const g = new DecalGeometry(tmp, pos, rot, size);
        if (!g.attributes.position.count) return;
        const dm = new THREE.MeshPhysicalMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 });
        const d = new THREE.Mesh(g, dm); d.renderOrder = 2; body.add(d);
      } catch (e) { /* */ }
    };
    const midZ = (kit.zF + kit.zR) / 2;
    if (paint.livery === 'stripes' || paint.livery === 'race') {
      decal(new THREE.Vector3(0, kit.height, midZ), new THREE.Euler(-Math.PI / 2, 0, 0), new THREE.Vector3(0.5, kit.length + 0.2, 2.2), decalTexture('stripes', paint));
    }
    if (paint.livery === 'race') {
      const dz = midZ - 0.1, dy = kit.height * 0.42;
      decal(new THREE.Vector3(kit.width / 2, dy, dz), new THREE.Euler(0, Math.PI / 2, 0), new THREE.Vector3(0.55, 0.55, 0.7), decalTexture('number', paint));
      decal(new THREE.Vector3(-kit.width / 2, dy, dz), new THREE.Euler(0, -Math.PI / 2, 0), new THREE.Vector3(0.55, 0.55, 0.7), decalTexture('number', paint));
      for (const [zz, fl] of [[kit.zR + 0.75, true], [kit.zF - 0.75, false]]) {
        decal(new THREE.Vector3(kit.width / 2, kit.height * 0.36, zz), new THREE.Euler(0, Math.PI / 2, 0), new THREE.Vector3(0.6, 0.15, 0.7), decalTexture('sponsor', paint, fl));
        decal(new THREE.Vector3(-kit.width / 2, kit.height * 0.36, zz), new THREE.Euler(0, -Math.PI / 2, 0), new THREE.Vector3(0.6, 0.15, 0.7), decalTexture('sponsor', paint, fl));
      }
    }
    if (paint.livery === 'side') {
      for (const sgn of [1, -1]) decal(new THREE.Vector3(sgn * kit.width / 2, kit.height * 0.33, midZ), new THREE.Euler(0, sgn * Math.PI / 2, 0), new THREE.Vector3(kit.length * 0.9, 0.08, 0.7), decalTexture('stripes', { lcolor: paint.lcolor }));
    }
    if (paint.livery === 'flames') {
      for (const sgn of [1, -1]) decal(new THREE.Vector3(sgn * kit.width / 2, kit.height * 0.38, kit.zF - 0.9), new THREE.Euler(0, sgn * Math.PI / 2, 0), new THREE.Vector3(1.6, 0.55, 0.7), decalTexture('flames', paint, sgn < 0));
    }
  }

  // plakalar: gövde yüzeyine ışın atarak arka/ön tampondaki düz bölgeye yerleştir
  if (paint.plate !== '') {
    const spots = kitPlateSpots(kit, sx, sy);
    const plMat = new THREE.MeshStandardMaterial({ map: TX.plate(paint.plate), roughness: 0.45, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2 });
    const plGeo = new THREE.PlaneGeometry(0.44, 0.11);
    for (const sp of spots) {
      const pm = new THREE.Mesh(plGeo, plMat);
      pm.position.copy(sp.pos); pm.rotation.set(sp.pitch, sp.rear ? Math.PI : 0, 0, 'YXZ');
      pm.scale.set(1 / sx, 1 / sy, 1);
      pm.userData.own = true; pm.renderOrder = 2;
      body.add(pm);
    }
  }

  // aero
  const deckY = kit.deckY, zR = kit.zR, zF = kit.zF, W = kit.width;
  if (P.aero >= 1 && !kit.generic) {
    const lip = new THREE.Mesh(new THREE.BoxGeometry(W * 0.9, 0.025, 0.16), mats.carbon());
    lip.position.set(0, 0.1, zF - 0.12); body.add(lip);
  }
  if (kit.generic) { /* yarış aracı kendi aerosunu taşır */ } else if (P.aero === 2) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(W * 0.8, 0.04, 0.24), paint2);
    s.position.set(0, deckY + 0.03, zR + 0.2); s.rotation.x = 0.3; body.add(s);
  } else if (P.aero >= 3) {
    const wing = new THREE.Group();
    const wangle = 0.08 + (cs.tune.wing || 50) / 100 * 0.25;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(W * 0.95, 0.025, 0.3), mats.carbon()); blade.rotation.x = wangle; blade.position.y = 0.3; wing.add(blade);
    for (const x of [1, -1]) {
      const ep = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.2, 0.42), paint2); ep.position.set(x * W * 0.475, 0.3, -0.03); wing.add(ep);
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.3, 0.12), mats.black()); st.position.set(x * W * 0.28, 0.15, 0.02); st.rotation.x = -0.25; wing.add(st);
    }
    wing.position.set(0, deckY - 0.02, zR + 0.3);
    wing.traverse(o => { if (o.isMesh) o.castShadow = true; });
    body.add(wing);
  }

  // egzoz + alevler
  const exhausts = [], flames = [];
  if (!car.ev) {
    const tipR = 0.04 + P.exhaust * 0.012;
    const xs = car.style === 'muscle' ? [0.5, -0.5] : car.style === 'hatch' ? [0.35] : [0.38, -0.38];
    for (const ex of xs) {
      const g = new THREE.CylinderGeometry(tipR, tipR * 0.9, 0.24, 16, 1, true); g.rotateX(Math.PI / 2);
      if (!kit.generic) {
        const tip = new THREE.Mesh(g, mats.chrome()); tip.position.set(ex, 0.27, zR + 0.12); body.add(tip);
        const inner = new THREE.Mesh(new THREE.CircleGeometry(tipR * 0.85, 16), mats.black()); inner.position.set(ex, 0.27, zR + 0.005); inner.rotation.y = Math.PI; body.add(inner);
      }
      exhausts.push(new THREE.Vector3(ex, 0.27, zR - 0.1));
    }
  }
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x66aaff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const flameCore = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  for (const e of exhausts) {
    const fg = new THREE.ConeGeometry(0.06, 0.9, 12, 1, true); fg.rotateX(-Math.PI / 2); fg.translate(0, 0, -0.45);
    const f = new THREE.Mesh(fg, flameMat);
    const cg = new THREE.ConeGeometry(0.03, 0.45, 10, 1, true); cg.rotateX(-Math.PI / 2); cg.translate(0, 0, -0.22);
    f.add(new THREE.Mesh(cg, flameCore));
    f.position.copy(e).add(new THREE.Vector3(0, 0, 0.08)); f.visible = false;
    body.add(f); flames.push(f);
  }
  // neon
  let neon = null;
  if (paint.neon && paint.neon !== 'none') {
    const nm = new THREE.MeshBasicMaterial({ map: TX.radial(paint.neon, 'neon'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 });
    neon = new THREE.Mesh(new THREE.PlaneGeometry(W * 2.2, kit.length * 1.4), nm);
    neon.rotation.x = -Math.PI / 2; neon.position.set(0, 0.03, (zF + zR) / 2); neon.renderOrder = 2;
    body.add(neon);
  }
  // far huzmeleri
  const beamMat = M('beam2', () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uCol: { value: new THREE.Color(0xdfe9ff) } },
    vertexShader: `varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ vZ = position.z; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uCol; varying float vZ; varying vec3 vN; varying vec3 vV; void main(){ float t = clamp(vZ / 16.0, 0.0, 1.0); float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.4); float a = (1.0 - t) * (1.0 - t) * 0.075 * edge; gl_FragColor = vec4(uCol * a, a); }`,
  }));
  const beams = new THREE.Group(); beams.visible = false;
  for (const hc of [kit.headL, kit.headR]) {
    if (!hc) continue;
    const cg = new THREE.ConeGeometry(2.4, 16, 18, 1, true); cg.rotateX(-Math.PI / 2); cg.translate(0, 0, 8);
    const cm = new THREE.Mesh(cg, beamMat); cm.position.copy(hc); cm.position.z += 0.05; cm.rotation.x = 0.07; cm.renderOrder = 4;
    cm.scale.set(1 / sx, 1 / sy, 1 / sz);
    beams.add(cm);
  }
  body.add(beams);
  // geri vites ışığı (küçük)
  const rl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.035, 0.02), rev);
  rl.position.set(0, 0.34, zR + 0.01); body.add(rl);

  // tekerlekler
  const wheels = [];
  const camF = (P.suspension >= 2 ? cs.tune.camberF : -0.8) * Math.PI / 180;
  const camR = (P.suspension >= 2 ? cs.tune.camberR : -0.5) * Math.PI / 180;
  const wx = Math.max(0.8, Math.min(1.35, car.tireW / kit.tireW));
  const order = ['FL', 'FR', 'RL', 'RR'];
  for (let i = 0; i < 4; i++) {
    const front = i < 2, left = i % 2 === 0;
    const wroot = new THREE.Group(), camberG = new THREE.Group(), spin = new THREE.Group();
    camberG.rotation.z = (left ? -1 : 1) * (front ? camF : camR);
    wroot.add(camberG); camberG.add(spin);
    const fixedG = new THREE.Group(); camberG.add(fixedG);
    for (const wp of kit.wheels[order[i]]) {
      const n = wp.mat.name || '';
      let m = kitMaterial(wp.mat);
      if (kit.generic) {
        if (paint.rimCustom && /rim|alpina|fel|wheel/i.test(n)) { m = wp.mat.clone(); m.color = new THREE.Color(paint.rimColor); }
        else if (paint.caliperCustom && /caliper|brembo/i.test(n)) { m = wp.mat.clone(); m.color = new THREE.Color(paint.caliper); }
      } else if (n === 'Rim1') m = rimMat; else if (n === 'Rim2') m = rim2; else if (n === 'Brake') m = calMat; else if (n === 'Disc') m = discMat;
      const mesh = new THREE.Mesh(wp.geo, m);
      mesh.castShadow = true;
      mesh.scale.set(kit.generic ? ws : ws * wx, ws, ws);
      (wp.fixed ? fixedG : spin).add(mesh);
    }
    wroot.position.set((left ? 1 : -1) * car.track / 2, R - car.cgH - lowered, (front ? wb / 2 : -wb / 2) - comZ);
    root.add(wroot);
    wheels.push({ root: wroot, spin, camber: camberG, disc: { material: discMat }, front, left });
  }

  const api = {
    root, body, wheels, paintMat, bodyPaint: paintMat, exhausts, flames, neon, head, tail, rev, comZ, lowered,
    lightsOn: false, bodyMesh: paintMeshes[0], damageLevel: 0,
    setLights(on, beamsOn) { this.lightsOn = on; head.emissiveIntensity = on ? 4 : 1.0; tail.emissiveIntensity = on ? 1.6 : 0.6; for (const hm of headMats) hm.emissiveIntensity = on ? 3 : 0.5; for (const tm of tailMats) tm.emissiveIntensity = on ? 1.2 : 0.3; beams.visible = !!(on && beamsOn); },
    setBrake(v) { const on = v > 0.1; if (on === this._brk) return; this._brk = on; tail.emissiveIntensity = on ? 5 : (this.lightsOn ? 1.6 : 0.6); for (const tm of tailMats) tm.emissiveIntensity = on ? 4 : (this.lightsOn ? 1.2 : 0.3); },
    setReverse(r) { rev.emissiveIntensity = r ? 3 : 0; },
    setFlames(mode, t) {
      for (const f of flames) {
        f.visible = mode !== 0; if (!f.visible) continue;
        const sc = 0.75 + Math.sin(t * 90 + f.id) * 0.18 + Math.random() * 0.2;
        f.scale.set(1, 1, mode === 1 ? sc * 1.3 : sc * 0.6);
        f.material.color.setHex(mode === 1 ? 0x5aa0ff : 0xff8a2a);
      }
    },
    damage(worldPoint, strength) {
      if (strength < 4) return;
      for (const pm of paintMeshes) {
        if (!pm.userData.own) { pm.geometry = pm.geometry.clone(); pm.userData.own = true; }
        const g = pm.geometry, pos = g.attributes.position;
        pm.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(pm.matrixWorld).invert();
        const lp = worldPoint.clone().applyMatrix4(inv);
        const r = 0.6, amt = Math.min(0.08, (strength - 3) * 0.007) * (1 - this.damageLevel * 0.5);
        const zc = (zF + zR) / 2;
        let moved = 0;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const dx = (x - lp.x) * sx, dy = (y - lp.y) * sy * 1.4, dz = (z - lp.z) * sz;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d > r) continue;
          const k = Math.pow(1 - d / r, 2) * amt * (0.8 + Math.random() * 0.4);
          const ix = -x, iz = (zc - z) * 0.35, il = Math.hypot(ix, iz) || 1;
          pos.setXYZ(i, x + ix / il * k / sx, y - k * 0.25 / sy, z + iz / il * k / sz);
          moved++;
        }
        if (moved) { pos.needsUpdate = true; safeNormals(g); }
      }
      this.damageLevel = Math.min(1, this.damageLevel + (strength - 3.5) * 0.007);
    },
    // alt neon her zaman yere yapışık kalsın (araç alçaltılınca yolun altına girmesin)
    groundNeon() { if (!neon) return; const h = root.position.y - car.cgH; neon.position.y = 0.035 - h; const air = Math.max(0, h - 0.2); neon.material.opacity = 0.9 * Math.max(0, 1 - air / 1.2); },
    sync(veh) {
      root.position.copy(veh.pos); root.quaternion.copy(veh.quat);
      this.groundNeon();
      for (let i = 0; i < 4; i++) {
        const pw = veh.wheels[i], vw = wheels[i];
        vw.root.position.set(pw.hp.x, pw.hp.y - pw.len, pw.hp.z);
        vw.root.rotation.y = pw.front ? -veh.steerAngle : 0;
        vw.spin.rotation.x = pw.rot;
        discMat.emissiveIntensity = Math.max(0, veh.wheels[0].heat - 0.3) * 2.5;
      }
      this.setBrake(veh.controls.brake * (veh.gear >= 0 ? 1 : 0));
      this.setReverse(veh.gear < 0);
    },
    syncSimple(steer, speed, dt) {
      this.groundNeon();
      for (let i = 0; i < 4; i++) { const vw = wheels[i]; vw.root.rotation.y = vw.front ? -steer : 0; vw.spin.rotation.x += speed / R * dt; }
    },
    dispose() {
      root.traverse(o => {
        if (!o.isMesh) return;
        if (o.userData.own || !kit.parts.some(p => p.geo === o.geometry) && !Object.values(kit.wheels).some(l => l.some(w => w.geo === o.geometry))) o.geometry.dispose();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) if (m && ![...kitMatCache.values()].includes(m) && !Object.values(shared).includes(m)) m.dispose();
      });
    },
  };
  return api;
}

// hasar sonrası normaller: ezilen (dejenere) üçgenler sıfır normal üretir → GPU'da normalize(0) = NaN.
// Orijinal normali sakla, yeniden hesapla, bozuk olanları orijinaliyle değiştir.
function safeNormals(g) {
  const n0 = g.attributes.normal;
  if (n0 && !g.userData.n0) g.userData.n0 = n0.clone();
  g.computeVertexNormals();
  const n = g.attributes.normal, o = g.userData.n0;
  if (!n) return;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i), z = n.getZ(i), L = x * x + y * y + z * z;
    if (!(L > 1e-6) || !isFinite(L)) { if (o) n.setXYZ(i, o.getX(i), o.getY(i), o.getZ(i)); else n.setXYZ(i, 0, 1, 0); }
  }
  n.needsUpdate = true;
}
