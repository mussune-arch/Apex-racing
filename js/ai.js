// ============================================================
//  APEX DRIFT — yapay zekâ sürücü
// ============================================================
import * as THREE from 'three';

const _f = new THREE.Vector3(), _r = new THREE.Vector3();

export const AI_NAMES = ['Kaan "Volt" Er', 'Mira Sato', 'Deniz Kaya', 'Lukas Brandt', 'Ece Yıldız', 'Rafael Costa', 'Aras Demir', 'Nora Lind', 'Selin Ak', 'Jax Moreno'];

// ------------------------------------------------------------
//  Öğrenen beyin: pist bölüm bölüm (SEG nokta) viraj cesareti katsayısı.
//  Temiz geçilen bölümde katsayı yavaşça artar (daha hızlı girer), duvara vurup
//  pistten çıkınca düşer; oyuncu bir virajı botlardan hızlı geçerse botlar
//  onu örnek alır. Kayıtta saklanır → her yarışta kaldığı yerden gelişir.
// ------------------------------------------------------------
const SEG = 24;
export class AIBrain {
  constructor(track, data) {
    this.track = track; this.n = Math.ceil(track.N / SEG);
    this.k = new Float32Array(this.n).fill(1);
    this.exp = 0;
    if (data && Array.isArray(data.k) && data.k.length === this.n) { this.k.set(data.k.map(x => Math.max(0.86, Math.min(1.14, +x || 1)))); this.exp = Math.max(0, +data.exp || 0); }
    this.obs = { seg: -1, need: 0, bad: false };
  }
  seg(i) { return Math.floor(i / SEG) % this.n; }
  kAt(i) { return this.k[this.seg(i)]; }
  bump(seg, d) { this.k[seg] = Math.max(0.86, Math.min(1.14, this.k[seg] + d)); }
  // oyuncuyu izle: virajı ne kadar hızlı ve temiz geçti?
  observe(v) {
    const info = v.trackInfo; if (!info) return;
    const tr = this.track, sg = this.seg(info.i), o = this.obs;
    if (sg !== o.seg) {
      if (o.seg >= 0 && !o.bad && o.need > this.k[o.seg] + 0.015) this.bump(o.seg, Math.min(0.03, (Math.min(1.14, o.need) - this.k[o.seg]) * 0.3));
      o.seg = sg; o.need = 0; o.bad = false;
    }
    const k = Math.abs(tr.curv[info.i]);
    if (Math.abs(info.lat) > tr.half + 0.4 || Math.abs(v.driftAngle) > 0.3 || (v.wallHitCooldown || 0) > 0) o.bad = true;
    if (k > 1 / 220 && v.speed > 8) o.need = Math.max(o.need, v.speed * v.speed * k / (9.81 * 1.36 * 1.22 * 0.99 * 1.1));
  }
  toJSON() { return { k: Array.from(this.k, x => Math.round(x * 1000) / 1000), exp: Math.round(this.exp * 100) / 100 }; }
}

export class AIDriver {
  constructor(veh, track, skill = 0.9, lane = 0, brain = null, seed = 0) {
    this.v = veh; this.track = track; this.skill = skill; this.baseSkill = skill;
    this.lane = lane; this.laneTarget = lane; this.brain = brain;
    this.stuckT = 0; this.reverseT = 0;
    // sabit karakter: rastgele değil, ızgara sırasından türetilir → her pistte aynı davranış
    this.seed = seed; this.wobble = seed * 2.399;
    this.segNow = -1; this.segBad = false;
    this.player = null;
  }

  targetSpeed(idx, speed) {
    const tr = this.track, N = tr.N;
    const s = this.v.spec;
    const muG = 9.81 * (this.v.assist.model === 'arcade' ? 1.36 : 1) * s.mu * (0.86 + 0.14 * this.skill) * (this.v.wet ? 0.8 : 1);
    const decel = 7.6 * this.skill * (this.v.wet ? 0.78 : 1) * (1 + (this.brain ? Math.min(0.06, this.brain.exp * 0.004) : 0));
    const look = Math.min(260, speed * speed / (2 * decel) + 40);
    let tgt = s.unlimited ? 200 : 120;
    for (let d = 0; d < look; d += tr.step * 3) {
      const i = (idx + Math.round(d / tr.step)) % N;
      const k = Math.abs(tr.curv[i]) + 1e-5;
      const down = 1 + s.clA * 0.05 * Math.min(1, speed / 50) * 4;
      const vmax = Math.sqrt(muG * (this.brain ? this.brain.kAt(i) : 1) * down / k);
      const allowed = Math.sqrt(vmax * vmax + 2 * decel * d);
      if (allowed < tgt) tgt = allowed;
    }
    return tgt * (0.92 + 0.1 * this.skill);
  }

  update(dt, cars, raceStarted) {
    const v = this.v, tr = this.track, c = v.controls;
    if (!raceStarted) { c.throttle = 0; c.brake = 1; c.steer = 0; return; }
    const info = v.trackInfo || tr.nearest(v.pos.x, v.pos.z, v.trackIdx);
    const idx = info.i;
    const speed = v.speed;
    _f.set(0, 0, 1).applyQuaternion(v.quat); _f.y = 0; _f.normalize();
    _r.set(-_f.z, 0, _f.x); // sağ = (-fz, fx)?  sağ = fwd x up = (-fz, 0, fx)

    // ---- trafik: sollama / savunma
    const tr2 = this.track;
    const myLat = info.lat;
    let ahead = null, aheadF = 99, behind = null, behindF = -99;
    for (const o of cars) {
      if (o === v) continue;
      const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
      const fwd = dx * _f.x + dz * _f.z;
      const lat = dx * _r.x + dz * _r.z;
      if (fwd > 0 && fwd < 32 && Math.abs(lat) < 2.6 && fwd < aheadF) { ahead = o; aheadF = fwd; }
      if (fwd < 0 && fwd > -16 && Math.abs(lat) < 3.5 && fwd > behindF) { behind = o; behindF = fwd; }
      if (Math.abs(fwd) < 5.5 && Math.abs(lat) < 2.7) this.sideAvoid = (this.sideAvoid || 0) - Math.sign(lat || 1) * (2.7 - Math.abs(lat)) * 0.9;
    }
    this.t = (this.t || 0) + dt;
    const half = tr2.half - 1.6;
    let desired = tr2.line[(idx + Math.round((6 + speed * 0.42) / tr2.step)) % tr2.N] * 0.85 + this.lane * 1.2;
    let slow = 1;
    const myTgtNow = this.targetSpeed(idx, speed);
    if (ahead) {
      const oSpeed = ahead.vel.dot(_f);
      const closing = speed - oSpeed;
      const oInfo = ahead.trackInfo || tr2.nearest(ahead.pos.x, ahead.pos.z, idx);
      if ((myTgtNow > oSpeed + 1.5 || closing > 1.5) && aheadF < 26) {
        if (!this.pass || this.t - this.pass.t > 4) {
          const roomR = tr2.half - oInfo.lat, roomL = tr2.half + oInfo.lat;
          const upcoming = tr2.line[(idx + 40) % tr2.N];
          let side = roomR > roomL ? 1 : -1;
          if (Math.abs(upcoming) > 2 && Math.abs(roomR - roomL) < 4) side = Math.sign(upcoming); // iç taraftan
          this.pass = { side, t: this.t };
        }
        desired = oInfo.lat + this.pass.side * 3.3;
        if (aheadF < 9 && Math.abs(myLat - oInfo.lat) < 2.2 && closing > 0.5) slow = Math.min(slow, 0.9);
      }
    } else if (this.pass && this.t - this.pass.t > 2.5) this.pass = null;
    // ---- savunma: arkadan geleni (özellikle oyuncuyu) görüp geldiği çizgiyi kapat
    this.defending = false;
    if (!ahead && speed > 12 && !this.pilot) {
      let th = null, thF = -99;
      for (const o of cars) {
        if (o === v) continue;
        const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
        const fwd = dx * _f.x + dz * _f.z, lat = dx * _r.x + dz * _r.z;
        if (fwd < -1 && fwd > -30 && Math.abs(lat) < 8 && fwd > thF) {
          const closing = o.vel.dot(_f) - speed;
          if (closing > 0.3 || fwd > -12) { th = o; thF = fwd; }
        }
      }
      if (th) {
        const isP = th === this.player;
        const agg = (isP ? 0.55 + Math.max(0, this.skill - 0.78) * 2.2 : 0.3) * Math.min(1, 0.85 + (this.brain ? this.brain.exp * 0.01 : 0));
        const ti = th.trackInfo || tr2.nearest(th.pos.x, th.pos.z, idx);
        // yan yana ise sıkıştırma yok: çizgini koru
        const dxs = th.pos.x - v.pos.x, dzs = th.pos.z - v.pos.z;
        const sideLat = dxs * _r.x + dzs * _r.z;
        if (thF > -4.8 && Math.abs(sideLat) < 3.2) desired = myLat;
        else {
          // saldıranın yanal hızından nereye gideceğini tahmin et
          const i0 = ti.i, ltx = -tr2.tz[i0], ltz = tr2.tx[i0];
          const latVel = th.vel.x * ltx + th.vel.z * ltz;
          const closing = Math.max(0.5, th.vel.dot(_f) - speed);
          const tReach = Math.min(0.9, Math.max(0.25, -thF / closing));
          let cover = ti.lat + latVel * tReach;
          // fren bölgesinde iç çizgiyi kapat
          const upc = tr2.line[(idx + Math.round(45 / tr2.step)) % tr2.N];
          if (tr2.curbMask[(idx + Math.round(40 / tr2.step)) % tr2.N] && Math.abs(upc) > 1.5 && thF > -20) cover = Math.sign(upc) * (tr2.half - 1.8);
          const w = Math.min(1, (30 + thF) / 16) * Math.min(1, agg);
          desired = desired + (cover - desired) * w;
          this.defending = w > 0.3;
        }
      }
    }
    if (this.sideAvoid) { desired = myLat + this.sideAvoid; this.sideAvoid *= 0.5; if (Math.abs(this.sideAvoid) < 0.05) this.sideAvoid = 0; }
    desired = Math.max(-half, Math.min(half, desired));
    // pist dışı: geri dön ve yavaşla
    const off = Math.abs(myLat) - tr2.half;
    if (off > 0.5) { desired = Math.sign(myLat) * (tr2.half - 2.5); slow = Math.min(slow, 1 - Math.min(0.35, off * 0.08)); }
    this.latCur = this.latCur == null ? myLat : this.latCur;
    this.latCur += (desired - this.latCur) * Math.min(1, dt * (this.pass ? 1.6 : this.defending ? 2.1 : 0.9));

    // ---- hata (geç fren / geniş çıkış)
    const cornerNow = tr2.curbMask[(idx + 20) % tr2.N];
    if (cornerNow && !this.inCorner) {
      this.inCorner = true;
      const pm = Math.max(0, 0.95 - this.skill) * 0.6 * (this.brain ? Math.max(0.4, 1 - this.brain.exp * 0.03) : 1);
      if (Math.random() < pm) { this.mistake = 2.5 + Math.random() * 2; this.mistakeK = 1.05 + Math.random() * 0.05; }
    } else if (!cornerNow) this.inCorner = false;
    if (this.mistake > 0) this.mistake -= dt; else this.mistakeK = 1;

    // hedef nokta (pure pursuit)
    const Ld = 6 + speed * 0.42;
    const ti = (idx + Math.round(Ld / tr.step)) % tr.N;
    const lat = this.latCur;
    const p = tr.pointAt(ti, lat);
    const dx = p.x - v.pos.x, dz = p.z - v.pos.z;
    const fw = dx * _f.x + dz * _f.z;
    const rt = dx * (-_f.z) + dz * (_f.x);
    const alpha = Math.atan2(-rt, Math.max(0.1, fw));
    const delta = Math.atan(2 * v.spec.wheelbase * Math.sin(alpha) / Ld);
    const maxSteer = v.spec.steer * Math.PI / 180;
    let steer = -delta / maxSteer;
    if (this.mistake > 0) steer += Math.sin(this.t * 7) * 0.04;
    // hız kontrolü
    let tgt = myTgtNow * slow * (this.mistake > 0 ? this.mistakeK : 1);
    tgt *= 0.985 + Math.sin((this.t || 0) * 0.3 + this.wobble) * 0.01;
    const err = tgt - speed;
    let thr = 0, brk = 0;
    if (err > 0) thr = Math.min(1, 0.35 + err * 0.25);
    else if (err < -0.8) brk = Math.min(1, 0.15 - err * 0.3);
    else thr = 0.25;
    // aşırı kaymada gazı kes
    if (Math.abs(v.driftAngle) > 0.35) thr *= 0.5;

    // sıkışma kurtarma
    if (speed < 1.5 && this.reverseT <= 0) { this.stuckT += dt; if (this.stuckT > 2.2) { this.reverseT = 1.4; this.stuckT = 0; } }
    else if (speed > 3) this.stuckT = 0;
    if (this.reverseT > 0) {
      this.reverseT -= dt;
      c.throttle = 0; c.brake = 1; c.steer = -Math.sign(steer || 1); c.handbrake = 0; c.nitro = false;
      this.stuckCount = (this.stuckCount || 0) + dt;
      return;
    }
    c.steer = Math.max(-1, Math.min(1, steer));
    c.analog = true;
    c.throttle = thr; c.brake = brk; c.handbrake = 0;
    const straight = Math.abs(tr.curv[(idx + 20) % tr.N]) < 0.002 && Math.abs(tr.curv[(idx + 40) % tr.N]) < 0.002;
    c.nitro = straight && err > 12 && this.skill > 0.85 && speed > 20;
    if (v.gear < 0 && speed < 2) v.gear = 1;
    this.learn(dt);
  }

  onWall(v) { if (v > 4 && this.brain) { this.segBad = true; if (this.segNow >= 0) this.brain.bump(this.segNow, -0.03); } }
  // bölüm sonunda: temizse cesaret artar, hata varsa azalır
  learn(dt) {
    const b = this.brain; if (!b || this.pilot) return;
    const v = this.v, info = v.trackInfo; if (!info) return;
    const sg = b.seg(info.i);
    if (Math.abs(info.lat) > this.track.half + 0.8 || Math.abs(v.driftAngle) > 0.45) this.segBad = true;
    if (sg !== this.segNow) {
      if (this.segNow >= 0 && v.speed > 10) b.bump(this.segNow, this.segBad ? -0.025 : 0.004);
      this.segNow = sg; this.segBad = false;
    }
  }

  needsRespawn() {
    const v = this.v;
    if ((this.stuckCount || 0) > 5) { this.stuckCount = 0; return true; }
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
    return up.y < 0.2 && v.speed < 2;
  }
}
