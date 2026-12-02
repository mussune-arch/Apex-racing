// ============================================================
//  APEX DRIFT — HUD: hız göstergesi, mini harita, sıralama
// ============================================================
const $ = (id) => document.getElementById(id);

export function fmtTime(t) {
  if (t == null || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

export class HUD {
  constructor() {
    this.el = $('hud');
    this.speedo = $('speedo'); this.sctx = this.speedo.getContext('2d');
    this.map = $('minimap'); this.mctx = this.map.getContext('2d');
    this.msgT = 0; this.lastBoard = '';
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { this._sKey = null; });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [this.speedo, this.map]) { const w = c.width, h = c.height; c.width = w * dpr; c.height = h * dpr; c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0); c._w = w; c._h = h; }
  }
  show(on) {
    this.el.classList.toggle('hidden', !on);
    const t = document.getElementById('touch');
    const tm = on && (document.body.classList.contains('m') || ('ontouchstart' in window) || navigator.maxTouchPoints > 0);
    if (t) t.classList.toggle('hidden', !tm);
    document.body.classList.toggle('touchmode', !!tm);
  }

  setTrack(track) {
    this.track = track;
    const b = track.bounds;
    const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
    this.mapScale = 170 / Math.max(w, h);
    this.mapCx = (b.minX + b.maxX) / 2; this.mapCz = (b.minZ + b.maxZ) / 2;
    // statik pist yolu
    const path = new Path2D();
    for (let i = 0; i <= track.N; i += 2) {
      const k = i % track.N;
      const x = 110 + (track.x[k] - this.mapCx) * this.mapScale, y = 110 + (track.z[k] - this.mapCz) * this.mapScale;
      if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
    }
    path.closePath();
    this.path = path;
  }

  message(text, cls = '', dur = 2) {
    const m = $('msg');
    m.textContent = text; m.className = 'msg show ' + cls;
    this.msgT = dur;
  }
  countdown(text) {
    const c = $('center');
    const go = text === 'GO!';
    c.textContent = text; c.classList.remove('pop', 'go'); void c.offsetWidth; c.classList.add(go ? 'go' : 'pop');
    const ring = document.createElement('div'); ring.className = 'center-ring' + (go ? ' go' : '');
    c.parentNode.appendChild(ring); setTimeout(() => ring.remove(), 800);
  }
  flash(best) {
    const host = $('center').parentNode, f = document.createElement('div');
    f.className = 'lap-flash' + (best ? ' best' : ''); host.appendChild(f); setTimeout(() => f.remove(), 950);
  }

  update(dt, d) {
    if (this.msgT > 0) { this.msgT -= dt; if (this.msgT <= 0) $('msg').classList.remove('show'); }
    const pe = $('hPos'), pv = String(d.pos ?? '-');
    if (pe.textContent !== pv) { pe.textContent = pv; pe.classList.remove('bump'); void pe.offsetWidth; pe.classList.add('bump'); }
    // DOM'a yalnızca değer değişince yaz (her karede stil/düzen yeniden hesaplanmasın)
    this.setText('hPosOf', d.posOf ? '/' + d.posOf : '');
    this.setText('hLap', d.lapText);
    this.tT = (this.tT || 0) + dt;
    if (this.tT >= 0.05 || !d.time) { this.tT = 0; this.setText('hTime', fmtTime(d.time)); }
    this.setText('hBest', fmtTime(d.best));
    if (d.board !== this.lastBoard) { $('hBoard').innerHTML = d.board; this.lastBoard = d.board; }
    // göstergeler ~30 Hz, harita ~15 Hz (canvas 2D çizimi pahalı)
    this.sT = (this.sT || 0) + dt; this.mT = (this.mT || 0) + dt;
    if (this.sT >= 1 / 32) { this.sT = 0; this.drawSpeedo(d); }
    if (this.mT >= 1 / 15) { this.mT = 0; this.drawMap(d); }
  }
  setText(id, v) {
    const c = this._txt || (this._txt = {});
    if (c[id] === v) return;
    c[id] = v; const el = this._els ? this._els[id] : null;
    (el || ((this._els || (this._els = {}))[id] = $(id))).textContent = v;
  }

  // gösterge: sabit kısımlar (arka plan, çentikler, rakamlar) bir kez çizilip önbelleğe alınır
  speedoStatic(W, H, cx, cy, R, redline) {
    const key = W + '|' + H + '|' + redline;
    if (this._sKey === key) return this._sCan;
    const dpr = this.speedo.width / W;
    const c = document.createElement('canvas'); c.width = this.speedo.width; c.height = this.speedo.height;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const bg = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.15);
    bg.addColorStop(0, 'rgba(10,12,20,0.75)'); bg.addColorStop(1, 'rgba(10,12,20,0.0)');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R * 1.15, 0, Math.PI * 2); g.fill();
    g.lineCap = 'butt'; g.lineWidth = 12; g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.beginPath(); g.arc(cx, cy, R, a0, a1); g.stroke();
    const redA = a0 + (a1 - a0) * 0.86;
    g.strokeStyle = 'rgba(255,60,60,0.35)'; g.beginPath(); g.arc(cx, cy, R, redA, a1); g.stroke();
    const maxK = Math.ceil(redline / 1000);
    g.fillStyle = '#cfd6e6'; g.font = '600 13px Rajdhani'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let k = 0; k <= maxK; k++) {
      const a = a0 + (a1 - a0) * (k * 1000 / redline);
      if (a > a1 + 0.01) break;
      g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 18), cy + Math.sin(a) * (R - 18)); g.lineTo(cx + Math.cos(a) * (R - 9), cy + Math.sin(a) * (R - 9)); g.stroke();
      g.fillText(k, cx + Math.cos(a) * (R - 30), cy + Math.sin(a) * (R - 30));
    }
    this._sKey = key; this._sCan = c;
    return c;
  }
  // parlayan LED: gölge bulanıklığı yerine önceden çizilmiş sprite
  glowDot(col, r) {
    const cache = this._dots || (this._dots = {}), key = col + r;
    if (cache[key]) return cache[key];
    const S = Math.ceil((r + 10) * 2), c = document.createElement('canvas'); c.width = c.height = S * 2;
    const g = c.getContext('2d'); g.scale(2, 2);
    g.shadowColor = col; g.shadowBlur = 10; g.fillStyle = col;
    g.beginPath(); g.arc(S / 2, S / 2, r, 0, Math.PI * 2); g.fill();
    cache[key] = c; return c;
  }

  drawSpeedo(d) {
    const g = this.sctx, W = this.speedo._w, H = this.speedo._h;
    g.clearRect(0, 0, W, H);
    const cx = W / 2 + 10, cy = H / 2 + 10, R = W * 0.4;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    const rn = Math.min(1.05, d.rpm / d.redline);
    g.drawImage(this.speedoStatic(W, H, cx, cy, R, d.redline), 0, 0, W, H);
    // devir yayı
    g.lineCap = 'butt'; g.lineWidth = 12;
    if (!this._grad) { this._grad = g.createLinearGradient(cx - R, cy, cx + R, cy); this._grad.addColorStop(0, '#00d4ff'); this._grad.addColorStop(0.7, '#ff2e88'); this._grad.addColorStop(1, '#ff3030'); }
    g.strokeStyle = rn > 0.86 ? (Math.floor(performance.now() / 60) % 2 ? '#ff3030' : '#ffffff') : this._grad;
    g.beginPath(); g.arc(cx, cy, R, a0, a0 + (a1 - a0) * Math.min(1, rn)); g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // ibre
    const na = a0 + (a1 - a0) * Math.min(1.02, rn);
    g.strokeStyle = '#ff2e88'; g.lineWidth = 3; g.shadowColor = '#ff2e88'; g.shadowBlur = 10;
    g.beginPath(); g.moveTo(cx + Math.cos(na) * 18, cy + Math.sin(na) * 18); g.lineTo(cx + Math.cos(na) * (R - 6), cy + Math.sin(na) * (R - 6)); g.stroke();
    g.shadowBlur = 0;
    // LED vites ışıkları
    const NL = 11, lw = 13, lsp = 4, lx0 = cx - (NL * (lw + lsp) - lsp) / 2, ly = cy - R - 30;
    const start = 0.62, flash = rn > 0.955 && Math.floor(performance.now() / 70) % 2;
    for (let k = 0; k < NL; k++) {
      const th = start + (0.95 - start) * k / (NL - 1);
      const on = rn >= th;
      const col = k < 4 ? '#3ddc84' : k < 8 ? '#ffc94a' : '#ff3b3b';
      const x = lx0 + k * (lw + lsp) + lw / 2;
      if (on) { const sp = this.glowDot(flash ? '#4aa8ff' : col, lw / 2), S = sp.width / 2; g.drawImage(sp, x - S / 2, ly - S / 2, S, S); }
      else { g.fillStyle = 'rgba(255,255,255,0.07)'; g.beginPath(); g.arc(x, ly, lw / 2, 0, Math.PI * 2); g.fill(); }
    }
    // hız ve vites
    g.fillStyle = '#fff'; g.font = 'italic 900 50px Orbitron'; g.textAlign = 'center';
    g.fillText(Math.round(d.speed), cx, cy + 4);
    g.font = '600 13px Rajdhani'; g.fillStyle = '#8a93a6';
    g.fillText(d.unit, cx, cy + 34);
    g.font = '900 26px Orbitron'; g.fillStyle = d.gear === 'R' ? '#ff4d4d' : '#00d4ff';
    g.fillText(d.gear, cx, cy - 42);
    // nitro yayı
    if (d.nitroCap > 0) {
      const na0 = Math.PI * 0.8, na1 = Math.PI * 1.2;
      g.lineWidth = 7; g.strokeStyle = 'rgba(255,255,255,0.08)';
      g.beginPath(); g.arc(cx, cy, R + 16, na1, na0, true); g.stroke();
      g.strokeStyle = d.nitroOn ? '#ffffff' : '#4aa8ff'; g.shadowColor = '#4aa8ff'; g.shadowBlur = d.nitroOn ? 16 : 6;
      g.beginPath(); g.arc(cx, cy, R + 16, na1, na1 - (na1 - na0) * d.nitro, true); g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = '#4aa8ff'; g.font = '700 11px Orbitron'; g.fillText('N₂O', cx - R - 12, cy + 2);
    }
    // turbo
    if (d.boostMax > 0) {
      const bw = 90, bx = cx - bw / 2, by = cy + 52;
      g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(bx, by, bw, 5);
      g.fillStyle = '#ffc94a'; g.fillRect(bx, by, bw * Math.min(1, d.boost / d.boostMax), 5);
      g.fillStyle = '#8a93a6'; g.font = '600 11px Rajdhani'; g.fillText('TURBO ' + (d.boost * 1.6).toFixed(1) + ' bar', cx, by + 16);
    }
    if (d.manual) { g.fillStyle = '#8a93a6'; g.font = '600 11px Rajdhani'; g.fillText('MANUEL', cx, cy - 66); }
  }

  drawMap(d) {
    if (!this.path) return;
    const g = this.mctx, W = this.map._w;
    g.clearRect(0, 0, W, W);
    g.save();
    // oyuncu merkezli döndürmeden basit harita
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 9; g.stroke(this.path);
    g.strokeStyle = 'rgba(220,225,235,0.75)'; g.lineWidth = 3; g.stroke(this.path);
    // start
    const t = this.track;
    const sx = 110 + (t.x[0] - this.mapCx) * this.mapScale, sy = 110 + (t.z[0] - this.mapCz) * this.mapScale;
    g.fillStyle = '#fff'; g.fillRect(sx - 3, sy - 3, 6, 6);
    for (const c of d.cars) {
      const x = 110 + (c.x - this.mapCx) * this.mapScale, y = 110 + (c.z - this.mapCz) * this.mapScale;
      if (c.me) {
        g.save(); g.translate(x, y); g.rotate(-c.h + Math.PI);
        g.fillStyle = '#ff2e88'; g.shadowColor = '#ff2e88'; g.shadowBlur = 10;
        g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.closePath(); g.fill();
        g.restore();
      } else {
        g.fillStyle = c.ghost ? 'rgba(160,200,255,0.6)' : (c.color || '#00d4ff');
        g.beginPath(); g.arc(x, y, 4.5, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1.5; g.stroke();
      }
    }
    g.restore();
  }
}
