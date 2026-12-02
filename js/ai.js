// ============================================================
//  APEX DRIFT — yapay zekâ sürücü
// ============================================================
import * as THREE from 'three';

const _f = new THREE.Vector3(), _r = new THREE.Vector3();

export const AI_NAMES = ['Kaan "Volt" Er', 'Mira Sato', 'Deniz Kaya', 'Lukas Brandt', 'Ece Yıldız', 'Rafael Costa', 'Aras Demir', 'Nora Lind', 'Selin Ak', 'Jax Moreno'];

export class AIDriver {
  constructor(veh, track, skill = 0.9, lane = 0) {
    this.v = veh; this.track = track; this.skill = skill; this.baseSkill = skill;
    this.lane = lane; this.laneTarget = lane;
    this.stuckT = 0; this.reverseT = 0; this.mood = Math.random();
    this.wobble = Math.random() * 10;
  }

  targetSpeed(idx, speed) {
    const tr = this.track, N = tr.N;
    const s = this.v.spec;
    const muG = 9.81 * (this.muK || 1.0) * (this.v.assist.model === 'arcade' ? 1.36 : 1) * s.mu * (0.86 + 0.14 * this.skill) * (this.v.wet ? 0.8 : 1);
    const decel = 7.6 * this.skill * (this.v.wet ? 0.78 : 1);
    const look = Math.min(260, speed * speed / (2 * decel) + 40);
    let tgt = 120;
    for (let d = 0; d < look; d += tr.step * 3) {
      const i = (idx + Math.round(d / tr.step)) % N;
      const k = Math.abs(tr.curv[i]) + 1e-5;
      const down = 1 + s.clA * 0.05 * Math.min(1, speed / 50) * 4;
      const vmax = Math.sqrt(muG * down / k);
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
    // savunma (düz yolda, yetenekli sürücüler)
    const straightNow = Math.abs(tr2.curv[idx]) < 0.004;
    if (!ahead && behind && straightNow && this.skill > 0.86 && behindF > -10) {
      const bInfo = behind.trackInfo || tr2.nearest(behind.pos.x, behind.pos.z, idx);
      desired = desired * 0.5 + Math.max(-2, Math.min(2, bInfo.lat - myLat)) * 0.6 + myLat * 0.5;
    }
    if (this.sideAvoid) { desired = myLat + this.sideAvoid; this.sideAvoid *= 0.5; if (Math.abs(this.sideAvoid) < 0.05) this.sideAvoid = 0; }
    desired = Math.max(-half, Math.min(half, desired));
    // pist dışı: geri dön ve yavaşla
    const off = Math.abs(myLat) - tr2.half;
    if (off > 0.5) { desired = Math.sign(myLat) * (tr2.half - 2.5); slow = Math.min(slow, 1 - Math.min(0.35, off * 0.08)); }
    this.latCur = this.latCur == null ? myLat : this.latCur;
    this.latCur += (desired - this.latCur) * Math.min(1, dt * (this.pass ? 1.6 : 0.9));

    // ---- hata (geç fren / geniş çıkış)
    const cornerNow = tr2.curbMask[(idx + 20) % tr2.N];
    if (cornerNow && !this.inCorner) {
      this.inCorner = true;
      if (Math.random() < (1.02 - this.skill) * 0.8) { this.mistake = 2.5 + Math.random() * 2; this.mistakeK = 1.05 + Math.random() * 0.06; }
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
    tgt *= 0.97 + Math.sin(performance.now() / 1000 * 0.3 + this.wobble) * 0.02;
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

  onWall(v) { if (v > 4) this.muK = Math.max(0.85, (this.muK || 1) - 0.02); }
  learn(dt) { this.muK = Math.min(1.07, (this.muK || 1) + dt * 0.0015); }

  needsRespawn() {
    const v = this.v;
    if ((this.stuckCount || 0) > 5) { this.stuckCount = 0; return true; }
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
    return up.y < 0.2 && v.speed < 2;
  }
}
