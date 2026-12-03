// ============================================================
//  APEX DRIFT — prosedürel (canvas) dokular
// ============================================================
import * as THREE from 'three';

const cache = new Map();
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rnd(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function tex(c, opts = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = opts.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.anisotropy = 16;
  if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function memo(key, fn) { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }





export function checker() {
  return memo('checker', () => {
    const c = canvas(256, 64), g = c.getContext('2d');
    for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f2f2f2'; g.fillRect(x * 16, y * 16, 16, 16); }
    return tex(c);
  });
}



export function tireWall() {
  return memo('tirewall', () => {
    const c = canvas(128, 64), g = c.getContext('2d');
    g.fillStyle = '#141414'; g.fillRect(0, 0, 128, 64);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#d0161b' : '#efefef';
      g.beginPath(); g.ellipse(16 + x * 32, 16 + y * 32, 14, 13, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#0a0a0a'; g.beginPath(); g.ellipse(16 + x * 32, 16 + y * 32, 7, 6, 0, 0, Math.PI * 2); g.fill();
    }
    return tex(c);
  });
}

export function windows(seed, night) {
  return memo('win' + seed + night, () => {
    const c = canvas(128, 256), g = c.getContext('2d'), r = rnd(seed);
    g.fillStyle = night ? '#05070b' : '#55606c'; g.fillRect(0, 0, 128, 256);
    for (let y = 6; y < 256; y += 16) for (let x = 6; x < 128; x += 14) {
      const lit = r() < (night ? 0.45 : 0.0);
      g.fillStyle = lit ? ['#ffd99a', '#fff2cf', '#9fd7ff', '#ffb36b'][Math.floor(r() * 4)] : (night ? '#0d1420' : `rgb(${120 + r() * 50},${140 + r() * 50},${160 + r() * 50})`);
      g.fillRect(x, y, 9, 10);
    }
    return tex(c);
  });
}

export function radial(color = '#ffffff', key = 'radial') {
  return memo(key + color, () => {
    const c = canvas(128, 128), g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, color); gr.addColorStop(0.4, color + '99'); gr.addColorStop(1, color + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return tex(c, { clamp: true });
  });
}


export function plate(text) {
  const c = canvas(512, 128), g = c.getContext('2d');
  g.scale(2, 2);
  g.fillStyle = '#f3f3ef'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#1a3d9c'; g.fillRect(0, 0, 28, 64);
  g.fillStyle = '#fff'; g.font = 'bold 16px Arial'; g.fillText('TR', 4, 40);
  g.strokeStyle = '#222'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 61);
  const t = String(text == null ? 'APEX' : text).toLocaleUpperCase('tr-TR').slice(0, 8) || 'APEX';
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 42; g.font = `bold ${fs}px Arial, sans-serif`;
  const w = g.measureText(t).width; if (w > 216) { fs = Math.floor(fs * 216 / w); g.font = `bold ${fs}px Arial, sans-serif`; }
  g.fillText(t, 142, 34);
  return tex(c, { clamp: true });
}

export function carbon() {
  return memo('carbon', () => {
    const c = canvas(64, 64), g = c.getContext('2d');
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
      const gr = g.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
      const a = (x + y) % 2;
      gr.addColorStop(0, a ? '#2a2c30' : '#141518'); gr.addColorStop(1, a ? '#141518' : '#2a2c30');
      g.fillStyle = gr; g.fillRect(x * 8, y * 8, 8, 8);
    }
    const t = tex(c); t.repeat.set(6, 6); return t;
  });
}


export function stars() {
  return memo('starsky', () => {
    const c = canvas(32, 32), g = c.getContext('2d');
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    return tex(c, { clamp: true });
  });
}

export function chevron(dir) {
  return memo('chev' + dir, () => {
    const c = canvas(128, 128), g = c.getContext('2d');
    g.fillStyle = '#f29a12'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#111'; g.beginPath();
    if (dir > 0) { g.moveTo(34, 18); g.lineTo(70, 18); g.lineTo(104, 64); g.lineTo(70, 110); g.lineTo(34, 110); g.lineTo(68, 64); }
    else { g.moveTo(94, 18); g.lineTo(58, 18); g.lineTo(24, 64); g.lineTo(58, 110); g.lineTo(94, 110); g.lineTo(60, 64); }
    g.closePath(); g.fill();
    g.strokeStyle = '#111'; g.lineWidth = 6; g.strokeRect(3, 3, 122, 122);
    return tex(c, { clamp: true });
  });
}
export function hazardRail() {
  return memo('hazrail', () => {
    const c = canvas(256, 64), g = c.getContext('2d');
    for (let x = -64; x < 256 + 64; x += 32) { g.fillStyle = (x / 32) % 2 ? '#141414' : '#f0c020'; g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 32, 64); g.lineTo(x + 64, 0); g.lineTo(x + 32, 0); g.closePath(); g.fill(); }
    const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, 'rgba(255,255,255,0.25)'); gr.addColorStop(0.45, 'rgba(0,0,0,0)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.3)'); gr.addColorStop(1, 'rgba(255,255,255,0.15)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 64);
    return tex(c);
  });
}

// ============================================================
//  Yüksek çözünürlüklü PBR dokular (renk + normal + pürüzlülük)
// ============================================================
let TQ = 2; // doku kalite katsayısı (yüksek = 2)
export function setTexQuality(q) { const v = q === 'low' ? 0.5 : (q === 'medium' || q === 'mobile') ? 1 : 2; if (v !== TQ) { TQ = v; cache.clear(); } }
export function texQuality() { return TQ; }

const LAT = {};
function lat(seed) { if (!LAT[seed]) { const r = rnd(seed), t = new Float32Array(65536); for (let i = 0; i < 65536; i++) t[i] = r(); LAT[seed] = t; } return LAT[seed]; }
// periyodik değer gürültüsü (px, py hücrede tekrar eder)
function vnoise(L, x, y, px, py) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % px) + px) % px, y0 = ((iy % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
  const r0 = (y0 & 255) << 8, r1 = (y1 & 255) << 8;
  const a = L[r0 + (x0 & 255)], b = L[r0 + (x1 & 255)], c = L[r1 + (x0 & 255)], d = L[r1 + (x1 & 255)];
  return a + (b - a) * fx + (c - a + (a - b + d - c) * fx) * fy;
}
// u,v ∈ [0,1) karo üzerinde döşenebilir fbm → 0..1
function fbm(L, u, v, px, py, oct = 4, gain = 0.5) {
  let s = 0, a = 1, n = 0, fx = px, fy = py;
  for (let o = 0; o < oct; o++) { s += a * vnoise(L, u * fx, v * fy, fx, fy); n += a; a *= gain; fx *= 2; fy *= 2; }
  return s / n;
}
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// yükseklik alanından teğet uzayı normal haritası (her iki yönde döşenir)
function normalTex(h, W, H, k) {
  const c = canvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  for (let y = 0; y < H; y++) {
    const yu = ((y - 1 + H) % H) * W, yd = ((y + 1) % H) * W, yr = y * W;
    for (let x = 0; x < W; x++) {
      const xl = x === 0 ? W - 1 : x - 1, xr = x === W - 1 ? 0 : x + 1;
      const dx = (h[yr + xr] - h[yr + xl]) * k, dy = (h[yd + x] - h[yu + x]) * k;
      const il = 1 / Math.sqrt(dx * dx + dy * dy + 1), i = (yr + x) * 4;
      d[i] = (-dx * il * 0.5 + 0.5) * 255; d[i + 1] = (dy * il * 0.5 + 0.5) * 255; d[i + 2] = (il * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return tex(c, { srgb: false });
}
function grayTex(a, W, H) {
  const c = canvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  for (let i = 0, j = 0; i < a.length; i++, j += 4) { const v = clamp01(a[i]) * 255; d[j] = d[j + 1] = d[j + 2] = v; d[j + 3] = 255; }
  g.putImageData(img, 0, 0);
  return tex(c, { srgb: false });
}
function rgbTex(col, W, H) {
  const c = canvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  for (let i = 0, j = 0; i < W * H; i++, j += 4) { d[j] = col[i * 3]; d[j + 1] = col[i * 3 + 1]; d[j + 2] = col[i * 3 + 2]; d[j + 3] = 255; }
  g.putImageData(img, 0, 0);
  return tex(c);
}
// döşenebilir maske katmanı: çizim dikey (ve istenirse yatay) olarak sarılır
function maskLayer(W, H, seed, draw, wrapX = false) {
  const c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  for (const ox of wrapX ? [-W, 0, W] : [0]) for (const oy of [-H, 0, H]) { g.save(); g.translate(ox, oy); draw(g, rnd(seed)); g.restore(); }
  return g.getImageData(0, 0, W, H).data;
}
function crackPath(g, R, x, y, len, step, wob) {
  let a = R() * Math.PI * 2;
  g.beginPath(); g.moveTo(x, y);
  for (let k = 0; k < len; k++) {
    a += (R() - 0.5) * wob; x += Math.cos(a) * step; y += Math.sin(a) * step; g.lineTo(x, y);
    if (R() < 0.06) { const bx = x, by = y, ba = a; g.moveTo(bx, by); let cx = bx, cy = by, ca = ba + (R() < 0.5 ? 1 : -1) * (0.6 + R()); for (let q = 0; q < 4 + R() * 8; q++) { ca += (R() - 0.5) * wob; cx += Math.cos(ca) * step * 0.8; cy += Math.sin(ca) * step * 0.8; g.lineTo(cx, cy); } g.moveTo(x, y); }
  }
  g.stroke();
}

// ------------------------------------------------------------
//  Asfalt: agrega, çatlak, katran dolgusu, yama, lastik izi, aşınmış boya
//  Doku 1:2 oranında; yol genişliği ≈ U, 2×genişlik ≈ V (kare teksel)
// ------------------------------------------------------------
export function asphalt(theme, lines = true) {
  return memo('asphalt' + theme + lines + TQ, () => {
    const W = Math.round(512 * TQ), H = W * 2, sc = W / 1024, ppm = W / 14;
    const L1 = lat(7), L2 = lat(19), L3 = lat(33);
    const r = rnd(7 + theme.length);
    const conc = theme === 'industrial';
    const base = theme === 'desert' ? [96, 88, 80] : conc ? [116, 116, 116] : theme === 'snow' ? [62, 64, 68] : [60, 62, 66];
    const cr = maskLayer(W, H, 11 + theme.length, (g, R) => {
      g.lineCap = 'round'; g.lineJoin = 'round';
      // açık çatlaklar (R)
      g.strokeStyle = 'rgb(255,0,0)';
      for (let i = 0; i < 18; i++) { g.lineWidth = (0.9 + R() * 1.6) * sc; crackPath(g, R, R() * W, R() * H, 12 + R() * 40, 8 * sc, 0.9); }
      // katranla doldurulmuş çatlaklar (G)
      g.strokeStyle = 'rgb(0,255,0)';
      for (let i = 0; i < 9; i++) { g.lineWidth = (4 + R() * 6) * sc; crackPath(g, R, R() * W, R() * H, 10 + R() * 30, 12 * sc, 0.7); }
      // boyuna derz
      if (!conc) { g.lineWidth = 7 * sc; const x = W * (0.28 + R() * 0.12); g.beginPath(); g.moveTo(x, -20); for (let y = 0; y <= H + 20; y += 40) g.lineTo(x + Math.sin(y * 0.013) * 3 * sc, y); g.stroke(); }
      // yamalar (B)
      g.fillStyle = 'rgb(0,0,255)';
      for (let i = 0; i < 3; i++) { const pw = (90 + R() * 260) * sc, ph = (90 + R() * 420) * sc; g.fillRect(R() * (W - pw), R() * H, pw, ph); }
      // beton: derz çizgileri
      if (conc) { g.strokeStyle = 'rgb(255,0,0)'; g.lineWidth = 3 * sc; for (let y = 0; y < H; y += H / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); } g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke(); }
    });
    // yol çizgileri (R: beyaz, G: sarı)
    const pm = lines ? maskLayer(W, H, 3, (g) => {
      const ex = 0.42 * ppm, ew = 0.17 * ppm;
      g.fillStyle = 'rgb(255,0,0)'; g.fillRect(ex, 0, ew, H); g.fillRect(W - ex - ew, 0, ew, H);
      if (theme === 'forest') { g.fillStyle = 'rgb(0,255,0)'; const w = 0.12 * ppm; g.fillRect(W / 2 - w * 1.5, 0, w, H); g.fillRect(W / 2 + w * 0.5, 0, w, H); }
      else if (!conc) { g.fillStyle = 'rgb(255,0,0)'; const w = 0.13 * ppm; for (let k = 0; k < 3; k++) g.fillRect(W / 2 - w / 2, k * H / 3, w, H / 3 * 0.34); }
    }) : null;
    const N = W * H;
    const col = new Uint8ClampedArray(N * 3), hgt = new Float32Array(N), rough = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      const v = y / H;
      for (let x = 0; x < W; x++) {
        const u = x / W, i = y * W + x, j = i * 4;
        const big = fbm(L1, u, v, 3, 6, 4), mid = fbm(L2, u, v, 24, 48, 3);
        const g0 = r(), g1 = r();
        const patch = cr[j + 2] / 255, crack = cr[j] / 255, tar = cr[j + 1] / 255;
        // agrega: açık taşlar, koyu gözenekler
        const stone = g0 < (conc ? 0.04 : patch > 0.5 ? 0.06 : 0.11) ? 0.4 + g1 * 0.6 : 0;
        const pore = g0 > (conc ? 0.985 : 0.93) ? 1 : 0;
        let k = 0.8 + big * 0.28 + mid * 0.14 + (g1 - 0.5) * 0.08;
        let cR = base[0] * k, cG = base[1] * k, cB = base[2] * k;
        if (stone) { const s = 10 + stone * 24; cR += s + 4; cG += s + 2; cB += s - 1; }
        if (pore) { cR *= 0.72; cG *= 0.72; cB *= 0.72; }
        let h = big * 0.35 + mid * 0.3 + stone * 0.55 - pore * 0.5 + g1 * 0.12;
        let ro = 0.86 + (g1 - 0.5) * 0.12 - stone * 0.08;
        // lastik izi bantları (tekerlek yolları)
        const band = Math.max(Math.exp(-Math.pow((u - 0.34) / 0.07, 2)), Math.exp(-Math.pow((u - 0.66) / 0.07, 2))) * (0.7 + big * 0.6);
        const bandK = 1 - 0.2 * band; cR *= bandK; cG *= bandK; cB *= bandK; ro -= 0.12 * band;
        // yama
        if (patch > 0) { const pk = 1 - 0.2 * patch; cR *= pk; cG *= pk; cB *= pk * 1.02; h += 0.06 * patch; }
        // yağ lekesi
        const oil = sstep(0.7, 0.8, fbm(L3, u, v, 5, 10, 3));
        if (oil > 0 && !conc) { const ok = 1 - 0.25 * oil; cR *= ok; cG *= ok; cB *= ok; ro -= 0.2 * oil; }
        // çatlaklar
        if (crack > 0) { const ck = 1 - 0.6 * crack; cR *= ck; cG *= ck; cB *= ck; h -= 0.9 * crack; ro += 0.05 * crack; }
        if (tar > 0) { const t = Math.min(1, tar * 1.4); cR += (20 - cR) * t; cG += (21 - cG) * t; cB += (24 - cB) * t; h += 0.08 * t; ro += (0.42 - ro) * t; }
        // boya (aşınmış)
        if (pm) {
          const pw = pm[j] / 255, py = pm[j + 1] / 255, p = Math.max(pw, py);
          if (p > 0) {
            const wear = clamp01((fbm(L2, u, v, 64, 128, 2) - 0.22) * 3.2) * (g0 > 0.08 ? 1 : 0.25) * (1 - pore);
            const a = p * wear * 0.94;
            const pc = py > pw ? [226, 170, 34] : [232, 232, 226];
            cR += (pc[0] * (0.9 + g1 * 0.1) - cR) * a; cG += (pc[1] * (0.9 + g1 * 0.1) - cG) * a; cB += (pc[2] * (0.9 + g1 * 0.1) - cB) * a;
            h += 0.4 * a; ro += (0.58 - ro) * a;
          }
        }
        col[i * 3] = cR; col[i * 3 + 1] = cG; col[i * 3 + 2] = cB;
        hgt[i] = h; rough[i] = ro;
      }
    }
    return { map: rgbTex(col, W, H), rough: grayTex(rough, W, H), normal: normalTex(hgt, W, H, 2.2 * sc) };
  });
}

// ------------------------------------------------------------
//  Kerb: kırmızı-beyaz, boya aşınması, lastik izleri, enine nervürler
// ------------------------------------------------------------
function curbSet() {
  return memo('curbset' + TQ, () => {
    const W = Math.round(128 * TQ), H = W * 4, L = lat(41), r = rnd(43);
    const col = new Uint8ClampedArray(W * H * 3), hgt = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const v = y / H, stripe = Math.floor(v * 4) % 2, sv = (v * 4) % 1;
      for (let x = 0; x < W; x++) {
        const u = x / W, i = y * W + x;
        const n = fbm(L, u, v, 4, 16, 4), g = r();
        let c = stripe ? [236, 236, 232] : [196, 22, 28];
        // boya aşınması: beton görünür
        const wear = sstep(0.62, 0.75, n + (1 - u) * 0.12) * 0.8;
        c = c.map((ch, q) => ch + ([128, 126, 120][q] - ch) * wear);
        // lastik izi (iç kenarda daha yoğun)
        const rub = sstep(0.4, 0.75, fbm(L, u * 0.5 + 0.3, v, 2, 24, 3)) * (1 - u) * 0.7;
        c = c.map((ch) => ch * (1 - rub * 0.75));
        // kir (dış kenar)
        const dirt = sstep(0.75, 1, u) * 0.35;
        c = [c[0] * (1 - dirt) + 90 * dirt, c[1] * (1 - dirt) + 80 * dirt, c[2] * (1 - dirt) + 64 * dirt];
        const k = 0.94 + g * 0.08;
        col[i * 3] = c[0] * k; col[i * 3 + 1] = c[1] * k; col[i * 3 + 2] = c[2] * k;
        // enine nervürler + şerit arası derz
        const rib = u > 0.35 ? Math.pow(Math.abs(Math.sin(sv * Math.PI * 6)), 0.6) * 0.6 : 0;
        const joint = sv < 0.012 || sv > 0.988 ? -1 : 0;
        hgt[i] = rib + joint + n * 0.25 + g * 0.06 - wear * 0.1;
      }
    }
    return { map: rgbTex(col, W, H), normal: normalTex(hgt, W, H, 1.6 * W / 256) };
  });
}
export function curb() { return curbSet().map; }
export function curbNormal() { return curbSet().normal; }

// ------------------------------------------------------------
//  Zemin setleri (renk + normal), 10 m karo
// ------------------------------------------------------------
function heightFromColor(col, N, extra) {
  const h = new Float32Array(N);
  for (let i = 0; i < N; i++) h[i] = (col[i * 3] * 0.3 + col[i * 3 + 1] * 0.59 + col[i * 3 + 2] * 0.11) / 255 + (extra ? extra[i] : 0);
  return h;
}
function wrapStroke(g, W, H, x, y, m, fn) {
  for (const ox of [0, x < m ? W : x > W - m ? -W : null]) for (const oy of [0, y < m ? H : y > H - m ? -H : null]) if (ox !== null && oy !== null) fn(x + ox, y + oy);
}
function grassSet(variant) {
  const S = Math.round(512 * TQ), N = S * S, L1 = lat(51), L2 = lat(52), r = rnd(53 + variant);
  // fırça darbeleriyle çim yaprakları
  const c = canvas(S, S), g = c.getContext('2d');
  const img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = (y * S + x) * 4;
    const big = fbm(L1, u, v, 3, 3, 4), mid = fbm(L2, u, v, 16, 16, 3);
    const dry = sstep(0.55, 0.78, big);
    const dirt = sstep(0.72, 0.86, fbm(L2, u + 0.37, v, 6, 6, 4));
    let R = 52 + mid * 22 + dry * 48, G = 84 + mid * 26 + dry * 22, B = 34 + mid * 10;
    R += (98 - R) * dirt; G += (80 - G) * dirt; B += (56 - B) * dirt;
    d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const n = Math.round(14000 * TQ * TQ / 4);
  g.lineCap = 'round';
  for (let k = 0; k < n; k++) {
    const x = r() * S, y = r() * S, a = r() * Math.PI * 2, len = (3 + r() * 7) * S / 1024;
    const v = r();
    g.strokeStyle = v < 0.5 ? `rgba(${70 + r() * 40},${110 + r() * 50},${40 + r() * 20},0.75)` : v < 0.85 ? `rgba(${40 + r() * 20},${66 + r() * 22},${26 + r() * 10},0.7)` : `rgba(${140 + r() * 40},${140 + r() * 30},${70 + r() * 20},0.6)`;
    g.lineWidth = (0.8 + r() * 1.2) * S / 1024;
    wrapStroke(g, S, S, x, y, 12, (px, py) => { g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len); g.stroke(); });
  }
  // küçük çiçek / yonca
  for (let k = 0; k < 120 * TQ; k++) { const x = r() * S, y = r() * S; g.fillStyle = r() < 0.5 ? 'rgba(240,236,210,0.8)' : 'rgba(230,210,70,0.75)'; g.beginPath(); g.arc(x, y, 1.2 * S / 1024, 0, 7); g.fill(); }
  const dd = g.getImageData(0, 0, S, S).data, col = new Uint8ClampedArray(N * 3);
  for (let i = 0; i < N; i++) { col[i * 3] = dd[i * 4]; col[i * 3 + 1] = dd[i * 4 + 1]; col[i * 3 + 2] = dd[i * 4 + 2]; }
  return { map: tex(c), normal: normalTex(heightFromColor(col, N), S, S, 3.5 * S / 1024) };
}
function snowSet() {
  const S = Math.round(512 * TQ), N = S * S, L1 = lat(61), r = rnd(62);
  const col = new Uint8ClampedArray(N * 3), h = new Float32Array(N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = fbm(L1, u, v, 4, 4, 6), g = r();
    const sp = g > 0.9985 ? 30 : 0;
    col[i * 3] = 218 + n * 30 + sp; col[i * 3 + 1] = 228 + n * 22 + sp; col[i * 3 + 2] = 240 + n * 14 + sp;
    h[i] = n * 1.2 + g * 0.04;
  }
  return { map: rgbTex(col, S, S), normal: normalTex(h, S, S, 6 * S / 1024) };
}
function sandSet() {
  const S = Math.round(512 * TQ), N = S * S, L1 = lat(71), L2 = lat(72), r = rnd(73);
  const col = new Uint8ClampedArray(N * 3), h = new Float32Array(N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const w = fbm(L1, u, v, 3, 3, 4);
    const rip = Math.sin(2 * Math.PI * (9 * u + 31 * v) + w * 9) * 0.5 + 0.5;
    const n = fbm(L2, u, v, 12, 12, 3), g = r();
    const peb = g > 0.992 ? 1 : 0;
    const k = 0.86 + n * 0.18 + rip * 0.06 - peb * 0.3 + (g - 0.5) * 0.06;
    col[i * 3] = 184 * k; col[i * 3 + 1] = 124 * k; col[i * 3 + 2] = 80 * k;
    h[i] = rip * 0.5 + n * 0.4 + peb * 0.6;
  }
  return { map: rgbTex(col, S, S), normal: normalTex(h, S, S, 2.5 * S / 1024) };
}
function concreteSet(theme) {
  const S = Math.round(512 * TQ), N = S * S, L1 = lat(81), L2 = lat(82), r = rnd(83);
  const base = theme === 'industrial' ? [112, 110, 106] : theme === 'tokyo' ? [104, 104, 106] : [92, 94, 96];
  const jm = maskLayer(S, S, 84, (g, R) => {
    g.strokeStyle = 'rgb(255,0,0)'; g.lineWidth = 3 * S / 1024;
    for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(0, k * S / 4); g.lineTo(S, k * S / 4); g.stroke(); g.beginPath(); g.moveTo(k * S / 4, 0); g.lineTo(k * S / 4, S); g.stroke(); }
    g.strokeStyle = 'rgb(0,255,0)'; g.lineWidth = 1.2 * S / 1024; g.lineCap = 'round';
    for (let k = 0; k < 10; k++) crackPath(g, R, R() * S, R() * S, 10 + R() * 25, 7 * S / 1024, 1.0);
  }, true);
  const col = new Uint8ClampedArray(N * 3), h = new Float32Array(N), slab = new Float32Array(16);
  for (let k = 0; k < 16; k++) slab[k] = 0.9 + r() * 0.16;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = fbm(L1, u, v, 4, 4, 5), m = fbm(L2, u, v, 32, 32, 2), g = r();
    const sk = slab[(Math.floor(v * 4) % 4) * 4 + (Math.floor(u * 4) % 4)];
    const joint = jm[i * 4] / 255, crack = jm[i * 4 + 1] / 255;
    const stain = sstep(0.62, 0.8, n);
    let k = sk * (0.86 + n * 0.2 + m * 0.08 + (g - 0.5) * 0.1) * (1 - stain * 0.22) * (1 - joint * 0.55) * (1 - crack * 0.5);
    if (g > 0.985) k *= 0.7;
    col[i * 3] = base[0] * k; col[i * 3 + 1] = base[1] * k; col[i * 3 + 2] = base[2] * k * 1.01;
    h[i] = n * 0.4 + m * 0.3 + g * 0.1 - joint - crack * 0.6;
  }
  return { map: rgbTex(col, S, S), normal: normalTex(h, S, S, 2.0 * S / 1024) };
}
function pavingSet() {
  // Monaco: kumtaşı parke taşları (≈25 cm), şaşırtmalı örgü
  const S = Math.round(512 * TQ), N = S * S, L1 = lat(91), r = rnd(5);
  const rows = 40, w = S / rows;
  const tone = new Float32Array(rows * rows * 2);
  for (let k = 0; k < tone.length; k++) tone[k] = r();
  const col = new Uint8ClampedArray(N * 3), h = new Float32Array(N);
  for (let y = 0; y < S; y++) {
    const row = Math.floor(y / w), fy = (y % w) / w;
    for (let x = 0; x < S; x++) {
      const i = y * S + x, u = x / S, v = y / S;
      const off = (row % 2) * 0.5, cx = x / w + off, cell = Math.floor(cx) % rows, fx = cx % 1;
      const t = tone[row * rows + cell], g = r();
      const ex = Math.min(fx, 1 - fx), ey = Math.min(fy, 1 - fy), e = Math.min(ex, ey);
      const joint = 1 - sstep(0.03, 0.09, e);
      const n = fbm(L1, u, v, 6, 6, 4);
      const vv = 0.78 + t * 0.26 + (g - 0.5) * 0.08;
      let R = 170 * vv, G = 156 * vv, B = 136 * vv;
      if (t > 0.8) { R *= 1.05; G *= 0.98; B *= 0.9; }
      const dirt = sstep(0.55, 0.85, n) * 0.25;
      R = R * (1 - dirt) + 80 * dirt; G = G * (1 - dirt) + 74 * dirt; B = B * (1 - dirt) + 62 * dirt;
      const jk = 1 - joint * 0.5;
      col[i * 3] = R * jk; col[i * 3 + 1] = G * jk; col[i * 3 + 2] = B * jk;
      h[i] = (1 - joint) * (0.6 + sstep(0.0, 0.2, e) * 0.4) + g * 0.08 + n * 0.2;
    }
  }
  return { map: rgbTex(col, S, S), normal: normalTex(h, S, S, 2.4 * S / 1024) };
}
export function groundSet(theme) {
  return memo('gset' + theme + TQ, () => {
    if (theme === 'monaco') return pavingSet();
    if (theme === 'snow') return snowSet();
    if (theme === 'desert') return sandSet();
    if (theme === 'city' || theme === 'industrial' || theme === 'tokyo') return concreteSet(theme);
    return grassSet(0);
  });
}
export function ground(theme) { return groundSet(theme).map; }
export function groundNormal(theme) { return groundSet(theme).normal; }

// ------------------------------------------------------------
//  Bariyerler: galvaniz W-profil, beton duvar, taş duvar
// ------------------------------------------------------------
function armcoSet() {
  return memo('armco' + TQ, () => {
    const W = Math.round(256 * TQ), H = Math.round(W / 4), L = lat(101), r = rnd(102);
    const col = new Uint8ClampedArray(W * H * 3), h = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const v = y / H;
      const prof = Math.cos((v - 0.5) * Math.PI * 2) * 0.5 + 0.5; // W profili: ortada oluk
      const shade = 0.62 + 0.38 * Math.pow(Math.sin(v * Math.PI * 2 + 0.6) * 0.5 + 0.5, 0.8);
      for (let x = 0; x < W; x++) {
        const u = x / W, i = y * W + x, g = r();
        const sp = fbm(L, u, v, 32, 8, 3); // galvaniz pulları
        const dirt = sstep(0.55, 1, v) * 0.35 * fbm(L, u + 0.5, v, 8, 2, 3) + sstep(0.65, 0.85, fbm(L, u, v, 6, 2, 4)) * 0.25;
        const scratch = g > 0.996 ? 0.25 : 0;
        let k = (0.75 + sp * 0.25 + scratch) * shade * (1 - dirt);
        col[i * 3] = 196 * k + dirt * 40; col[i * 3 + 1] = 200 * k + dirt * 30; col[i * 3 + 2] = 204 * k + dirt * 16;
        // ek yeri cıvataları
        const bx = Math.min(u, 1 - u) * W, bolt = (bx < 10 * TQ && (Math.abs(v - 0.25) < 0.06 || Math.abs(v - 0.75) < 0.06)) ? 1 : 0;
        h[i] = -prof * 1.4 + bolt * 0.6 + sp * 0.05;
        if (bx < 1.5 * TQ) h[i] -= 0.3;
      }
    }
    return { map: rgbTex(col, W, H), normal: normalTex(h, W, H, 3 * TQ / 2) };
  });
}
export function armco() { return armcoSet().map; }
export function armcoNormal() { return armcoSet().normal; }

function concreteWallSet(theme) {
  return memo('cwall' + theme + TQ, () => {
    const W = Math.round(512 * TQ), H = Math.round(W / 4), L = lat(111), r = rnd(11);
    const col = new Uint8ClampedArray(W * H * 3), h = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const v = y / H;
      for (let x = 0; x < W; x++) {
        const u = x / W, i = y * W + x, g = r();
        const n = fbm(L, u, v, 8, 2, 5);
        const streak = sstep(0.5, 0.8, fbm(L, u, v * 0.15, 48, 1, 2)) * (1 - v) * 0.3; // yağmur izleri
        const hole = g > 0.997 ? 1 : 0;
        const k = (0.82 + n * 0.22 + (g - 0.5) * 0.06) * (1 - streak) * (1 - hole * 0.4);
        col[i * 3] = 186 * k; col[i * 3 + 1] = 188 * k; col[i * 3 + 2] = 190 * k;
        h[i] = n * 0.4 - hole * 0.8 + g * 0.05;
      }
    }
    // reklam bandı ve panel derzleri (2D)
    const c = canvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { img.data[i * 4] = col[i * 3]; img.data[i * 4 + 1] = col[i * 3 + 1]; img.data[i * 4 + 2] = col[i * 3 + 2]; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0);
    const cols = theme === 'city' ? ['#ff2e88', '#00c2ff', '#f2b705', '#1e1e24'] : ['#d0161b', '#f4f4f4', '#d0161b', '#f4f4f4'];
    const P = W / 4, by = H * 0.55, bh = H * 0.24;
    for (let k = 0; k < 4; k++) {
      g.fillStyle = cols[k]; g.globalAlpha = 0.92; g.fillRect(k * P, by, P, bh);
      g.globalAlpha = 1; g.fillStyle = k % 2 && theme !== 'city' ? '#c4161b' : 'rgba(255,255,255,0.92)';
      g.font = `900 ${Math.round(bh * 0.7)}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(['APEX', 'RACING', 'TURBO', 'NITRO'][k], k * P + P / 2, by + bh / 2 + 1);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; for (let k = 0; k < 4; k++) g.fillRect(k * P, 0, 2 * TQ, H);
    for (let k = 0; k < 4; k++) for (let y = 0; y < H; y++) for (let q = 0; q < 2 * TQ; q++) h[y * W + Math.min(W - 1, k * P + q)] -= 1;
    return { map: tex(c), normal: normalTex(h, W, H, 2 * TQ / 2) };
  });
}
export function concreteWall(theme) { return concreteWallSet(theme).map; }
export function concreteWallNormal(theme) { return concreteWallSet(theme).normal; }

function stoneWallSet() {
  return memo('stonewall' + TQ, () => {
    const W = Math.round(512 * TQ), H = W / 2, s = W / 512, r = rnd(21);
    const c = canvas(W, H), g = c.getContext('2d');
    const hc = canvas(W, H), hg = hc.getContext('2d');
    g.fillStyle = '#3a342d'; g.fillRect(0, 0, W, H);
    hg.fillStyle = '#000'; hg.fillRect(0, 0, W, H);
    let y = 0;
    while (y < H - 4 * s) {
      const rh = Math.min(H - y, (22 + r() * 18) * s); let x = -r() * 30 * s;
      while (x < W) {
        const w = (26 + r() * 34) * s;
        const v = 70 + r() * 50, tone = [v + 18 + r() * 10, v + 8, v - 4];
        const pts = [[x + (2 + r() * 4) * s, y + (2 + r() * 3) * s], [x + w - (2 + r() * 4) * s, y + (2 + r() * 4) * s], [x + w - (1 + r() * 3) * s, y + rh - (3 + r() * 4) * s], [x + (3 + r() * 4) * s, y + rh - (2 + r() * 3) * s]];
        const lichen = r() < 0.25, moss = r() < 0.15;
        const path = (ctx, ox) => { ctx.beginPath(); ctx.moveTo(pts[0][0] + ox, pts[0][1]); for (const p of pts.slice(1)) ctx.lineTo(p[0] + ox, p[1]); ctx.closePath(); };
        for (const ox of [0, x + w > W ? -W : null, x < 0 ? W : null]) {
          if (ox === null) continue;
          path(g, ox); g.fillStyle = `rgb(${tone.map(Math.round)})`; g.fill();
          const gr = g.createLinearGradient(0, y, 0, y + rh); gr.addColorStop(0, 'rgba(255,240,220,0.2)'); gr.addColorStop(1, 'rgba(0,0,0,0.32)');
          g.fillStyle = gr; g.fill();
          if (lichen) { g.fillStyle = 'rgba(160,160,120,0.18)'; g.fill(); }
          if (moss) { g.fillStyle = 'rgba(60,92,38,0.32)'; g.fill(); }
          // yükseklik: kubbemsi taş
          path(hg, ox);
          const cx = x + w / 2 + ox, cy = y + rh / 2;
          const rg = hg.createRadialGradient(cx, cy - rh * 0.1, 0, cx, cy, Math.max(w, rh) * 0.62);
          rg.addColorStop(0, `rgb(${200 + r() * 55 | 0},0,0)`); rg.addColorStop(1, 'rgb(90,0,0)');
          hg.fillStyle = rg; hg.fill();
        }
        x += w;
      }
      y += rh;
    }
    const L = lat(23), img = g.getImageData(0, 0, W, H), d = img.data, hd = hg.getImageData(0, 0, W, H).data;
    const h = new Float32Array(W * H);
    for (let i = 0, p = 0; p < W * H; i += 4, p++) {
      const u = (p % W) / W, v = Math.floor(p / W) / H;
      const n = fbm(L, u, v, 16, 8, 3), k = (r() - 0.5) * 22 + (n - 0.5) * 30;
      d[i] += k; d[i + 1] += k; d[i + 2] += k;
      h[p] = hd[i] / 255 + n * 0.25;
    }
    g.putImageData(img, 0, 0);
    return { map: tex(c), normal: normalTex(h, W, H, 4 * s) };
  });
}
export function stoneWall() { return stoneWallSet().map; }
export function stoneWallNormal() { return stoneWallSet().normal; }

// ------------------------------------------------------------
//  Parçacık / efekt dokuları
// ------------------------------------------------------------
export function smoke() {
  return memo('smoke2', () => {
    const S = 256, c = canvas(S, S), g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data, L = lat(131);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S, dx = u - 0.5, dy = v - 0.5;
      const rr = Math.sqrt(dx * dx + dy * dy) * 2;
      const n = fbm(L, u, v, 4, 4, 5);
      const a = clamp01((1 - rr) * 1.6) * sstep(0.25, 0.75, n * 0.9 + (1 - rr) * 0.45);
      const shade = 0.78 + 0.22 * (1 - v) + (n - 0.5) * 0.2;
      const i = (y * S + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = clamp01(shade) * 255; d[i + 3] = a * a * 220;
    }
    g.putImageData(img, 0, 0);
    return tex(c, { clamp: true });
  });
}
// ince uzun kıvılcım / ışık çizgisi
export function streak() {
  return memo('streak', () => {
    const c = canvas(32, 128), g = c.getContext('2d');
    const gr = g.createRadialGradient(16, 64, 0, 16, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,240,200,0.9)'); gr.addColorStop(1, 'rgba(255,160,60,0)');
    g.setTransform(0.25, 0, 0, 1, 12, 0); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return tex(c, { clamp: true });
  });
}
// lens flare parçaları
export function flareGlow() {
  return memo('flareGlow', () => {
    const S = 256, c = canvas(S, S), g = c.getContext('2d');
    const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.06, 'rgba(255,248,230,0.9)'); gr.addColorStop(0.2, 'rgba(255,220,170,0.25)'); gr.addColorStop(1, 'rgba(255,200,150,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    // yıldız ışınları
    g.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 6; k++) {
      g.save(); g.translate(S / 2, S / 2); g.rotate(k * Math.PI / 6 + 0.2);
      const lg = g.createLinearGradient(-S / 2, 0, S / 2, 0); lg.addColorStop(0, 'rgba(255,240,220,0)'); lg.addColorStop(0.5, 'rgba(255,240,220,0.35)'); lg.addColorStop(1, 'rgba(255,240,220,0)');
      g.fillStyle = lg; g.fillRect(-S / 2, -1, S, 2); g.restore();
    }
    return tex(c, { clamp: true });
  });
}
export function flareRing() {
  return memo('flareRing', () => {
    const S = 128, c = canvas(S, S), g = c.getContext('2d');
    // altıgen diyafram hayaleti
    g.translate(S / 2, S / 2);
    const hex = (rr) => { g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + Math.PI / 6; g[k ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); };
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, S / 2); gr.addColorStop(0, 'rgba(255,255,255,0.12)'); gr.addColorStop(0.8, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0.05)');
    hex(S * 0.46); g.fillStyle = gr; g.fill();
    return tex(c, { clamp: true });
  });
}

export function water() {
  return memo('water2', () => {
    const S = 512, L = lat(141), N = S * S, col = new Uint8ClampedArray(N * 3);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S, i = y * S + x;
      const n = fbm(L, u, v, 8, 8, 4), m = fbm(L, u + 0.3, v * 0.5, 2, 24, 2);
      col[i * 3] = 10 + n * 16 + m * 10; col[i * 3 + 1] = 44 + n * 34 + m * 14; col[i * 3 + 2] = 58 + n * 40 + m * 14;
    }
    return rgbTex(col, S, S);
  });
}
export function waterNormal() {
  return memo('waterN', () => {
    const S = 256, L = lat(151), h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const u = x / S, v = y / S; h[y * S + x] = fbm(L, u, v, 4, 4, 5, 0.55); }
    return normalTex(h, S, S, 10);
  });
}
// genel amaçlı yüzey ayrıntı normali (bina cepheleri, beton bloklar)
export function detailNormal() {
  return memo('detailN' + TQ, () => {
    const S = Math.round(128 * TQ), L = lat(161), r = rnd(162), h = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = fbm(L, x / S, y / S, 8, 8, 3) * 0.6 + r() * 0.15;
    return normalTex(h, S, S, 2.5 * S / 256);
  });
}
