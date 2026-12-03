// ============================================================
//  APEX DRIFT — araç fiziği
//  Gövde ekseni: x = sol, y = yukarı, z = ileri. Orijin = ağırlık merkezi.
// ============================================================
import * as THREE from 'three';
import { torqueShape } from './data.js';

const G = 9.81;
const V = () => new THREE.Vector3();
const _fwd = V(), _up = V(), _left = V(), _right = V();
const _hp = V(), _wc = V(), _cp = V(), _r = V(), _vp = V(), _wf = V(), _wr = V(), _F = V(), _T = V();
const _tmp = V(), _tmp2 = V(), _tmp3 = V(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

function pacejkaC(tail) { return 2 - 2 * Math.asin(Math.min(0.97, Math.max(0.5, tail))) / Math.PI; }

export class Vehicle {
  constructor(spec) {
    this.pos = V(); this.quat = new THREE.Quaternion(); this.vel = V(); this.angVel = V();
    this.force = V(); this.torque = V();
    this.controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0, nitro: false, shiftUp: false, shiftDown: false };
    this.assist = { abs: true, tcs: false, drift: 0.4, auto: true };
    this.track = null; this.trackIdx = 0; this.trackInfo = null;
    this.wet = 0;
    this.events = {};
    this.kinematic = false;
    this.setSpec(spec);
    this.reset();
  }

  on(name, fn) { this.events[name] = fn; }
  emit(name, a, b) { const f = this.events[name]; if (f) f(a, b); }

  setSpec(spec) {
    this.spec = spec;
    const s = spec;
    this.mass = s.mass; this.invMass = 1 / s.mass;
    const k = 0.95;
    this.inertia = new THREE.Vector3(
      s.mass / 12 * (s.L * s.L + s.H * s.H) * k,   // pitch (x)
      s.mass / 12 * (s.L * s.L + s.W * s.W) * k,   // yaw (y)
      s.mass / 12 * (s.W * s.W + s.H * s.H) * k,   // roll (z)
    );
    this.invInertia = new THREE.Vector3(1 / this.inertia.x, 1 / this.inertia.y, 1 / this.inertia.z);
    const fw = s.frontWeight;
    const zf = s.wheelbase * (1 - fw), zr = -s.wheelbase * fw;
    this.axleZ = [zf, zr];
    const restLen = 0.32;
    const C = pacejkaC(s.tail);
    this.tireC = C; this.tireB = Math.tan(Math.PI / (2 * C));
    const Cx = pacejkaC(Math.min(0.95, s.tail + 0.14));
    this.tireCx = Cx; this.tireBx = Math.tan(Math.PI / (2 * Cx));
    const old = this.wheels;
    this.wheels = [];
    for (let i = 0; i < 4; i++) {
      const front = i < 2, leftSide = i % 2 === 0;
      const k = front ? s.springF : s.springR;
      const load = s.mass * G * (front ? fw : 1 - fw) / 2;
      const sag = Math.min(restLen * 0.6, load / k);
      const ride = front ? s.rideF : s.rideR;
      const hp = new THREE.Vector3((leftSide ? 1 : -1) * s.track / 2, s.wheelR - (s.cgH + ride) + restLen - sag, front ? zf : zr);
      const driven = s.drive === 'AWD' || (s.drive === 'RWD' ? !front : front);
      const press = front ? s.pressF : s.pressR;
      const camber = front ? s.camberF : s.camberR;
      const ca = Math.abs(camber);
      const camberLat = 1 + 0.035 * Math.min(ca, 3) - 0.045 * Math.max(0, ca - 3);
      const camberLong = 1 - 0.018 * ca;
      const pressGrip = 1 - 0.0018 * (press - 31) * (press - 31);
      const w = {
        i, front, left: leftSide, driven, hp, restLen, maxComp: restLen - 0.03,
        k, c: front ? s.damperF : s.damperR, arb: front ? s.arbF : s.arbR,
        R: s.wheelR, Iw: front ? 0.95 : 1.1,
        comp: sag, compVel: 0, Fz: load, staticLoad: load,
        omega: 0, rot: 0, contact: true, slipRatio: 0, slipAngle: 0, slipVel: 0, Fx: 0, Fy: 0,
        latGrip: camberLat * pressGrip * (front ? 1 : 1.06), longGrip: camberLong * pressGrip,
        peakSA: 0.13 + (31 - press) * 0.002 + (s.driftTire ? 0.04 : 0), peakSR: s.driftTire ? 0.13 : 0.1,
        toe: front ? 0 : (s.toeR || 0) * Math.PI / 180 * (leftSide ? -1 : 1),
        camber: camber * Math.PI / 180,
        surface: 'asphalt', worldPos: new THREE.Vector3(), lockT: 0, heat: 0,
      };
      if (old && old[i]) { w.omega = old[i].omega; w.rot = old[i].rot; }
      this.wheels.push(w);
    }
    this.drivenCount = this.wheels.filter(w => w.driven).length;
    if (this.nitro == null || this.nitro > s.nitroCap) this.nitro = s.nitroCap;
    this.gearCount = s.gears.length;
  }

  reset() {
    this.vel.set(0, 0, 0); this.angVel.set(0, 0, 0);
    this.gear = 1; this.rpm = this.spec.idle; this.shiftTimer = 0; this.shiftCooldown = 0;
    this.turbo = 0; this.nitro = this.spec.nitroCap; this.nitroActive = false;
    this.steerAngle = 0; this.revLimiter = false; this.reverseTimer = 0;
    this.clutchEngaged = false; this.tcsCut = 1; this.wallHitCooldown = 0;
    this.airTime = 0; this.speed = 0; this.speedLong = 0; this.driftAngle = 0;
    for (const w of this.wheels) { w.omega = 0; w.comp = w.staticLoad / w.k; w.compVel = 0; }
  }

  placeAt(x, z, heading, y) {
    this.pos.set(x, y != null ? y : this.spec.cgH + 0.02, z);
    this.quat.setFromAxisAngle(WORLD_UP, heading);
    this.reset();
  }

  get gearRatio() {
    const s = this.spec;
    if (this.gear > 0) return s.gears[this.gear - 1] * s.final * (this.gear === this.gearCount ? (this.odK || 1) : 1);
    if (this.gear < 0) return -3.1 * s.final;
    return 0;
  }

  engineTorque(rpm) {
    const s = this.spec;
    return s.peakTorque * torqueShape(rpm, s.peakRpm, s.redline, s.ev) * (1 + this.turbo) * (1 - Math.max(0, (this.damage || 0) - 0.4) * 0.25);
  }

  shift(dir) {
    const ng = this.gear + dir;
    if (ng > this.gearCount || ng < -1) return;
    if (this.shiftTimer > 0) return;
    if (dir < 0 && this.gear === 1 && this.speedLong > 2) return;
    if (dir > 0 && this.gear === -1 && this.speedLong < -2) return;
    this.gear = ng;
    this.shiftTimer = this.spec.shiftTime;
    this.shiftCooldown = 0.6;
    this.emit('shift', dir, ng);
    if (dir < 0 && this.rpm > this.spec.peakRpm * 0.7) this.emit('backfire');
  }

  // Ana fizik adımı
  step(dt) {
    if (this.kinematic) return;
    this._dt = dt;
    const s = this.spec, c = this.controls, m = this.mass;
    const q = this.quat;
    _fwd.set(0, 0, 1).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);
    _left.set(1, 0, 0).applyQuaternion(q);
    _right.copy(_left).negate();
    const speed = this.vel.length();
    this.speed = speed;
    this.speedLong = this.vel.dot(_fwd);

    // -------- yol bilgisi
    if (this.track) {
      this.trackInfo = this.track.nearest(this.pos.x, this.pos.z, this.trackIdx);
      this.trackIdx = this.trackInfo.i;
    }

    // -------- direksiyon
    const maxSteer = s.steer * Math.PI / 180;
    let target = c.steer * maxSteer;
    // hız arttıkça klavye direksiyonu azalır (direksiyon kontrolü kolaylığı)
    const arcade = this.assist.model === 'arcade';
    if (arcade) {
      // tutunma sınırına göre direksiyon açısı (ön lastik tepe kayma açısı civarında kalır)
      const vv = Math.max(4, Math.abs(this.speedLong));
      const dMax = Math.min(maxSteer, s.wheelbase * 1.75 * G * s.mu / (vv * vv) + 0.11);
      target = Math.max(-dMax, Math.min(dMax, target));
    }
    else if (!c.analog) target *= 1 / (1 + Math.max(0, this.speedLong - 8) * 0.022);
    // drift asistanı: kayma yönünde otomatik kontra
    if (this.assist.drift > 0 && speed > 4 && this.speedLong > 1) {
      const vLat = this.vel.dot(_right);
      const slide = Math.atan2(vLat, Math.abs(this.speedLong));
      const k = 0.25 + 0.75 * this.assist.drift;
      const slideAmt = Math.min(1, Math.abs(slide) / 0.25);
      // kayarken direksiyon girişi kayma yönüne göre yorumlanır
      target = target * (1 - 0.35 * slideAmt * this.assist.drift) + slide * k;
    }
    target = Math.max(-maxSteer, Math.min(maxSteer, target));
    const rate = 3.2 * s.steerSpeed * maxSteer;
    const d = target - this.steerAngle;
    this.steerAngle += Math.sign(d) * Math.min(Math.abs(d), rate * dt);

    // -------- vites kutusu & motor
    this.updateDrivetrain(dt, c);

    // -------- kuvvetler
    const F = this.force.set(0, -m * G, 0);
    const T = this.torque.set(0, 0, 0);
    let grounded = 0;

    // süspansiyon: önce sıkışmalar
    for (const w of this.wheels) {
      _hp.copy(w.hp).applyQuaternion(q).add(this.pos);
      w.hpWorld = w.hpWorld || V();
      w.hpWorld.copy(_hp);
      let len = w.restLen, contact = false;
      if (_up.y > 0.15) {
        len = (_hp.y - w.R) / _up.y;
        if (len < w.restLen) contact = true; else len = w.restLen;
      }
      let comp = w.restLen - len;
      if (comp < 0) comp = 0;
      const rawVel = (comp - w.comp) / dt;
      w.compVel = rawVel;
      w.comp = comp;
      w.contact = contact;
      w.len = Math.max(w.restLen - w.maxComp, len);
    }
    // viraj demiri (anti-roll bar)
    const arbF = (this.wheels[0].comp - this.wheels[1].comp) * this.wheels[0].arb;
    const arbR = (this.wheels[2].comp - this.wheels[3].comp) * this.wheels[2].arb;

    const surfInfo = this.trackInfo;
    let anySlip = 0;
    for (const w of this.wheels) {
      // tekerlek merkezi (dünya)
      _wc.copy(w.hpWorld).addScaledVector(_up, -w.len);
      w.worldPos.copy(_wc);
      if (!w.contact) { w.Fz = 0; w.slipVel = 0; w.Fx = 0; w.Fy = 0; this.spinFree(w, dt); continue; }
      grounded++;
      // yay + amortisör
      let fs = w.k * w.comp;
      fs += w.compVel > 0 ? w.c * w.compVel : w.c * 1.35 * w.compVel;
      if (w.comp > w.maxComp * 0.85) fs += w.k * 9 * (w.comp - w.maxComp * 0.85) + w.c * 2 * Math.max(0, w.compVel);
      const arb = w.front ? arbF : arbR;
      fs += w.left ? arb : -arb;
      if (fs < 0) fs = 0;
      w.Fz = fs;
      _F.copy(_up).multiplyScalar(fs);
      this.addForceAt(_F, _wc);

      // yüzey
      let surf = this.track ? this.track.surfaceAt(_wc.x, _wc.z, surfInfo) : { mu: 1, roll: 0.012, bump: 0, type: 'asphalt' };
      w.surface = surf.type;
      if (surf.bump && speed > 3) {
        const bump = Math.sin(this.pos.x * 7 + this.pos.z * 5 + w.i) * surf.bump * fs * 0.25;
        _F.copy(_up).multiplyScalar(bump); this.addForceAt(_F, _wc);
      }

      // lastik yönleri
      const sa = (w.front ? this.steerAngle : 0) + w.toe;
      const cs = Math.cos(sa), sn = Math.sin(sa);
      _wf.copy(_fwd).multiplyScalar(cs).addScaledVector(_right, sn);
      _wf.y = 0; _wf.normalize();
      _wr.crossVectors(_wf, WORLD_UP).normalize(); // sağ
      _cp.copy(_wc); _cp.y = 0;
      _r.subVectors(_cp, this.pos);
      _vp.crossVectors(this.angVel, _r).add(this.vel);
      const vLong = _vp.dot(_wf), vLat = _vp.dot(_wr);

      // kayma
      const denom = Math.max(Math.abs(vLong), 2.5);
      const sr = (w.omega * w.R - vLong) / denom;
      const slipA = Math.atan2(vLat, Math.max(Math.abs(vLong), 2.0));
      w.slipRatio = sr; w.slipAngle = slipA;
      const sx = sr / w.peakSR, sy = slipA / w.peakSA;
      const sN = Math.hypot(sx, sy);
      const loadRatio = fs / w.staticLoad;
      const loadSens = 1 - 0.09 * (loadRatio - 1);
      const arcadeTires = arcade;
      const onTarmac = surf.type === 'asphalt' || surf.type === 'curb' || surf.type === 'concrete';
      const mu = (arcade ? 1.55 : 1.12) * s.mu * surf.mu * loadSens * (1 - this.wet * (arcade ? 0.15 : 0.2));
      const Fmax = mu * fs;
      let Fx = 0, Fy = 0;
      if (sN > 1e-5 && arcadeTires) {
        // arcade: yan ve boyuna kuvvet büyük ölçüde ayrık; sürtünme çemberi gevşek
        const ay = Math.abs(sy), ax = Math.abs(sx);
        const fy = Math.sin(this.tireC * Math.atan(this.tireB * ay)) * (1 - 0.28 * Math.min(1, ax / 4));
        const fx = Math.sin(this.tireCx * Math.atan(this.tireBx * ax)) * (1 - 0.2 * Math.min(1, ay / 4));
        Fx = Fmax * fx * Math.sign(sx) * w.longGrip;
        Fy = -Fmax * fy * Math.sign(sy) * w.latGrip * (w.front ? 1.1 : 1.32) * (onTarmac ? 1 : 0.85);
        const cap = Fmax * 1.25, mag = Math.hypot(Fx, Fy);
        if (mag > cap) { Fx *= cap / mag; Fy *= cap / mag; }
      } else if (sN > 1e-5) {
        const f = Math.sin(this.tireC * Math.atan(this.tireB * sN));
        const fx = Math.sin(this.tireCx * Math.atan(this.tireBx * sN));
        Fx = Fmax * fx * (sx / sN) * w.longGrip;
        Fy = -Fmax * f * (sy / sN) * w.latGrip;
      }
      // aşırı düzeltmeyi önle (stabilite)
      const mShare = fs / G;
      const maxFy = Math.abs(vLat) * mShare / dt * 0.85;
      if (Math.abs(Fy) > maxFy) Fy = Math.sign(Fy) * maxFy;
      const Ieff = this.wheelInertia(w);
      const maxFx = Math.abs(w.omega * w.R - vLong) / (dt * (w.R * w.R / Ieff + 1 / Math.max(50, mShare))) * 0.9;
      if (Math.abs(Fx) > maxFx) Fx = Math.sign(Fx) * maxFx;
      // yuvarlanma direnci
      const roll = surf.roll * fs * Math.sign(vLong) * Math.min(1, Math.abs(vLong));
      w.Fx = Fx; w.Fy = Fy;

      _F.copy(_wf).multiplyScalar(Fx - roll).addScaledVector(_wr, Fy);
      _tmp.copy(_cp).addScaledVector(_up, 0.14);
      this.addForceAt(_F, _tmp);

      w.slipVel = Math.hypot(w.omega * w.R - vLong, vLat);
      anySlip = Math.max(anySlip, w.slipVel);

      // tekerlek dönüşü
      const drive = this.wheelDriveTorque(w);
      w.omega += (drive - Fx * w.R) / Ieff * dt;
      this.applyBrakes(w, dt, Ieff, vLong);
      w.rot += w.omega * dt;
    }
    this.applyDiffs();
    this.grounded = grounded;
    this.maxSlip = anySlip;

    // -------- nitro itişi
    if (this.nitroActive && grounded >= 2) {
      F.addScaledVector(_fwd, m * s.nitroPow * 3.2);
    }

    // -------- aerodinamik
    const vsq = speed * speed;
    if (speed > 0.5) {
      // sınırsız araçta sürtünme yüksek hızda doyar: güç her zaman sürtünmeyi yener, araç hızlanmaya devam eder
      const dragK = s.unlimited ? 1 / (1 + vsq / 5200) : 1;
      F.addScaledVector(this.vel, -0.5 * 1.2 * s.cdA * (1 - (this.draft || 0)) * speed * dragK);
      const down = 0.5 * 1.2 * (s.clA + 0.12) * vsq;
      _F.copy(_up).multiplyScalar(-down * s.aeroBal);
      _tmp.set(0, 0, this.axleZ[0]).applyQuaternion(q).add(this.pos);
      this.addForceAt(_F, _tmp);
      _F.copy(_up).multiplyScalar(-down * (1 - s.aeroBal));
      _tmp.set(0, 0, this.axleZ[1]).applyQuaternion(q).add(this.pos);
      this.addForceAt(_F, _tmp);
    }
    if (grounded === 0) this.airTime += dt; else this.airTime = 0;

    // -------- stabilite kontrolü (ESC) — arcade
    this.escCut = 1;
    if (arcade && speed > 4 && grounded >= 2 && c.handbrake < 0.3) {
      const yaw = this.angVel.dot(_up);
      const rMax = 1.85 * G * s.mu / Math.max(5, speed);
      const rDes = Math.max(-rMax, Math.min(rMax, -this.speedLong * Math.tan(this.steerAngle) / s.wheelbase));
      const ex = yaw - rDes;
      const lim = 0.08 + Math.abs(rDes) * 0.15;
      if (Math.abs(ex) > lim) T.addScaledVector(_up, -(ex - Math.sign(ex) * lim) * this.inertia.y * 10);
      const da = this.driftAngle;
      if (Math.abs(da) > 0.1) {
        T.addScaledVector(_up, -Math.sign(da) * (Math.abs(da) - 0.1) * this.inertia.y * 28);
        this.escCut = Math.max(0.25, 1 - (Math.abs(da) - 0.1) * 3);
      }
      T.addScaledVector(_up, -yaw * this.inertia.y * 0.25 * Math.min(1, speed / 25));
      // ön lastikler doyduğunda (viraja fazla hızlı girildi) direksiyon tutulurken araba hız kaybeder
      const W0 = this.wheels[0], W1 = this.wheels[1];
      const fSat = (Math.abs(W0.slipAngle || 0) + Math.abs(W1.slipAngle || 0)) * 0.5 / W0.peakSA;
      if (fSat > 1.1 && Math.abs(c.steer) > 0.3 && speed > 8) {
        F.addScaledVector(this.vel, -m * G * Math.min(0.5, (fSat - 1.1) * 0.6) * Math.abs(c.steer) / speed);
      }
      // yan kaymayı sönümle (araba gittiği yöne bakar)
      const vLatB = this.vel.dot(_right);
      F.addScaledVector(_right, -vLatB * m * 0.6 * Math.min(1, speed / 10));
    }

    // -------- spin önleme (drift asistanı)
    if (this.assist.drift > 0 && speed > 6 && grounded >= 2) {
      const da = this.driftAngle, lim = 0.55 + (1 - this.assist.drift) * 0.5;
      if (Math.abs(da) > lim) {
        const ex = Math.abs(da) - lim;
        T.addScaledVector(_up, -Math.sign(da) * ex * this.inertia.y * 30 * this.assist.drift);
      }
      // yalpalama sönümü
      T.addScaledVector(_up, -this.angVel.dot(_up) * this.inertia.y * 0.35 * this.assist.drift * Math.min(1, speed / 20));
    }

    // -------- entegrasyon
    this.vel.addScaledVector(F, this.invMass * dt);
    this.applyInvInertia(T, _tmp);
    this.angVel.addScaledVector(_tmp, dt);
    this.angVel.multiplyScalar(1 - 0.15 * dt);
    // çok düşük hızda dur
    if (speed < 0.3 && c.throttle < 0.05 && grounded >= 3) {
      this.vel.multiplyScalar(1 - Math.min(1, 6 * dt));
      this.angVel.y *= 1 - Math.min(1, 6 * dt);
    }
    this.pos.addScaledVector(this.vel, dt);
    const av = this.angVel;
    _q.set(av.x * dt * 0.5, av.y * dt * 0.5, av.z * dt * 0.5, 0);
    _q.multiply(q);
    q.x += _q.x; q.y += _q.y; q.z += _q.z; q.w += _q.w;
    q.normalize();

    // -------- çarpışmalar
    this.collideGround();
    if (this.track) this.collideWalls();
    if (this.wallHitCooldown > 0) this.wallHitCooldown -= dt;

    // drift açısı
    if (speed > 3) {
      _fwd.set(0, 0, 1).applyQuaternion(q); _fwd.y = 0; _fwd.normalize();
      _tmp.copy(this.vel); _tmp.y = 0; _tmp.normalize();
      const crossY = _fwd.x * _tmp.z - _fwd.z * _tmp.x;
      this.driftAngle = Math.atan2(crossY, _fwd.dot(_tmp));
    } else this.driftAngle = 0;
  }

  wheelInertia(w) {
    if (w.driven && this.clutchEngaged) {
      const r = this.gearRatio;
      return w.Iw + 0.22 * r * r / this.drivenCount;
    }
    return w.Iw;
  }

  spinFree(w, dt) {
    const Ieff = this.wheelInertia(w);
    w.omega += this.wheelDriveTorque(w) / Ieff * dt;
    this.applyBrakes(w, dt, Ieff, w.omega * w.R);
    w.omega *= 1 - 0.3 * dt;
    w.rot += w.omega * dt;
  }

  applyBrakes(w, dt, Ieff, vLong) {
    const s = this.spec, c = this.controls;
    let brakeIn = this.gear < 0 ? c.throttle : c.brake;
    if (this.gear < 0 && this.speedLong > 0.5) brakeIn = Math.max(brakeIn, c.brake);
    let Tb = 0;
    if (brakeIn > 0) {
      Tb = 2 * s.brakeTorque * (w.front ? s.brakeBias : 1 - s.brakeBias) * brakeIn * (this.assist.model === 'arcade' ? 1.3 : 1);
      if (this.assist.abs && Math.abs(vLong) > 3 && w.slipRatio < -0.16) Tb *= 0.35;
    }
    if (!w.front && c.handbrake > 0) Tb += s.hbTorque * c.handbrake;
    w.heat = Math.max(0, w.heat + (Tb * Math.abs(w.omega) * 0.0000025 - 0.25) * dt);
    if (w.heat > 1.2) w.heat = 1.2;
    if (Tb > 0) {
      const dw = Tb / Ieff * dt;
      if (Math.abs(w.omega) <= dw) w.omega = 0; else w.omega -= Math.sign(w.omega) * dw;
    }
  }

  wheelDriveTorque(w) {
    if (!w.driven || !this.driveTorque) return 0;
    const s = this.spec;
    if (!w.front && this.controls.handbrake > 0.3) return 0;
    let share;
    if (s.drive === 'AWD') share = (w.front ? 1 - s.awdRear : s.awdRear) / 2;
    else share = 0.5;
    return this.driveTorque * share;
  }

  applyDiffs() {
    const s = this.spec;
    const pairs = s.drive === 'AWD' ? [[0, 1], [2, 3]] : (s.drive === 'RWD' ? [[2, 3]] : [[0, 1]]);
    for (const [a, b] of pairs) {
      const wa = this.wheels[a], wb = this.wheels[b];
      if (!wa.front && this.controls.handbrake > 0.3) continue;
      const lock = wa.front ? Math.min(s.lock, 0.35) : s.lock;
      const avg = (wa.omega + wb.omega) / 2;
      const k = lock * 0.5;
      wa.omega += (avg - wa.omega) * k;
      wb.omega += (avg - wb.omega) * k;
    }
    if (s.drive === 'AWD') { // viskoz merkez kaplin
      const f = (this.wheels[0].omega + this.wheels[1].omega) / 2, r = (this.wheels[2].omega + this.wheels[3].omega) / 2;
      const d = (r - f) * 0.08;
      if (this.controls.handbrake < 0.3) {
        this.wheels[0].omega += d; this.wheels[1].omega += d; this.wheels[2].omega -= d; this.wheels[3].omega -= d;
      }
    }
  }

  updateDrivetrain(dt, c) {
    const s = this.spec;
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    // manuel vites istekleri
    if (c.shiftUp) { c.shiftUp = false; this.shift(1); }
    if (c.shiftDown) { c.shiftDown = false; this.shift(-1); }

    // otomatik geri vites
    if (this.assist.auto && !this.hold) {
      if (this.gear >= 1 && this.speedLong < 0.8 && c.brake > 0.5 && c.throttle < 0.1) {
        this.reverseTimer += dt;
        if (this.reverseTimer > 0.35) { this.gear = -1; this.reverseTimer = 0; this.shiftTimer = 0.1; }
      } else if (this.gear === -1 && this.speedLong > -0.8 && c.throttle > 0.5 && c.brake < 0.1) {
        this.reverseTimer += dt;
        if (this.reverseTimer > 0.2) { this.gear = 1; this.reverseTimer = 0; this.shiftTimer = 0.1; }
      } else this.reverseTimer = 0;
    }

    let throttle = this.gear < 0 ? c.brake : c.throttle;
    if (this.gear < 0 && this.assist.auto) throttle = c.brake;
    if (this.hold) { if (this.gear < 0) this.gear = 1; throttle = c.throttle; }
    let drivenOmega = 0, n = 0;
    for (const w of this.wheels) if (w.driven && !(!w.front && c.handbrake > 0.3 && s.drive !== 'AWD')) { drivenOmega += w.omega; n++; }
    drivenOmega = n ? drivenOmega / n : 0;
    // sınırsız şanzıman: son viteste oran sürekli uzar, motor güç tepesinde kalır → devir kesme / tavan hız yok
    this.odK = 1;
    if (s.unlimited && this.gear === this.gearCount) {
      const nominal = Math.abs(drivenOmega) * s.gears[this.gear - 1] * s.final * 60 / (2 * Math.PI);
      const cap = s.redline * 0.93;
      if (nominal > cap) this.odK = cap / nominal;
    }
    const ratio = this.gearRatio;
    const wheelRpm = drivenOmega * ratio * 60 / (2 * Math.PI);

    // TCS
    if (this.assist.tcs && this.speed > 1.5) {
      let sl = 0, cnt = 0;
      for (const w of this.wheels) if (w.driven && w.contact) { sl += w.slipRatio; cnt++; }
      sl = cnt ? sl / cnt : 0;
      const tgt = sl > 0.16 ? 0.25 : 1;
      this.tcsCut += (tgt - this.tcsCut) * Math.min(1, dt * 18);
      throttle *= this.tcsCut;
    }

    // turbo
    if (s.boost > 0) {
      const rf = Math.min(1, Math.max(0, (this.rpm - 2200) / 2600));
      const tgt = s.boost * throttle * rf;
      const rateUp = 1 / (0.25 + s.turboLag), rateDn = 4;
      const prev = this.turbo;
      this.turbo += (tgt - this.turbo) * Math.min(1, dt * (tgt > this.turbo ? rateUp : rateDn));
      if (prev > s.boost * 0.5 && throttle < 0.15 && !this._bov) { this._bov = true; this.emit('blowoff', prev / s.boost); }
      if (throttle > 0.5) this._bov = false;
    }

    // nitro
    this.nitroActive = false;
    if (c.nitro && this.nitro > 0 && s.nitroCap > 0 && throttle > 0.1 && this.gear > 0) {
      this.nitroActive = true;
      this.nitro = Math.max(0, this.nitro - dt);
    }

    let torque = 0;
    const idle = s.idle, red = s.redline;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      this.clutchEngaged = false;
      // vites geçişinde devir düşer
      const tg = this.gear !== 0 ? Math.max(idle, Math.abs(wheelRpm)) : idle + throttle * (red - idle);
      this.rpm += (tg - this.rpm) * Math.min(1, dt * 14);
    } else if (this.gear === 0) {
      this.clutchEngaged = false;
      const tg = idle + throttle * (red - idle);
      this.rpm += (tg - this.rpm) * Math.min(1, dt * 6);
    } else {
      const wr = Math.abs(wheelRpm);
      const launch = Math.max(idle * 1.3, s.launchRpm);
      const slipTarget = idle + (launch - idle) * throttle;
      const lowGear = this.gear === 1 || this.gear === -1;
      if ((lowGear && wr < slipTarget && wr < launch) || (!lowGear && wr < idle * 1.05)) {
        // debriyaj kaydırma (kalkış)
        this.clutchEngaged = wr > idle * 1.05 && throttle < 0.05;
        const tg = Math.max(wr, slipTarget);
        this.rpm += (tg - this.rpm) * Math.min(1, dt * 10);
        torque = throttle > 0.02 ? this.engineTorque(this.rpm) * throttle : 0;
        if (throttle <= 0.02 && wr > idle) torque = -s.peakTorque * 0.05;
      } else {
        this.clutchEngaged = true;
        this.rpm = Math.max(idle * 0.85, wr);
        torque = this.engineTorque(this.rpm) * throttle - s.peakTorque * 0.16 * (1 - throttle) * (this.rpm / red);
      }
      // devir sınırlayıcı
      this.revLimiter = this.rpm >= red;
      if (this.rpm >= red) { torque = Math.min(torque, -s.peakTorque * 0.1); this.rpm = Math.min(this.rpm, red + 80); }
      if (this.nitroActive) torque *= 1 + s.nitroPow;
      if (torque > 0 && this.escCut < 1) torque *= this.escCut;
    }
    if (this.rpm < idle * 0.8) this.rpm = idle * 0.8;
    this.throttleEff = throttle;
    this.engineLoad = torque / (s.peakTorque * (1 + s.boost));
    this.driveTorque = this.gear !== 0 && this.shiftTimer <= 0 ? torque * ratio * 0.9 : 0;

    // otomatik vites
    if (this.assist.auto && this.gear > 0 && this.shiftTimer <= 0 && this.shiftCooldown <= 0) {
      const wr = Math.abs(this.speedLong) / s.wheelR * ratio * 60 / (2 * Math.PI);
      if (this.rpm > red * 0.955 && wr > red * 0.78 && this.gear < this.gearCount && this.clutchEngaged && throttle > 0.3) {
        this.shift(1);
      } else if (this.gear > 1) {
        const lower = wr * s.gears[this.gear - 2] / s.gears[this.gear - 1];
        const kick = throttle > 0.85 && this.speedLong > 8 && lower < red * 0.86 && this.rpm < s.peakRpm * 0.8;
        const crawl = this.gear > 2 && this.speed < 3;
        if ((lower < red * 0.7 && this.rpm < Math.max(idle * 2.3, s.peakRpm * 0.55)) || kick || crawl) this.shift(-1);
      }
    }
  }

  // ------------------------------------------------------------
  addForceAt(F, point) {
    this.force.add(F);
    _tmp3.subVectors(point, this.pos);
    _tmp2.crossVectors(_tmp3, F);
    this.torque.add(_tmp2);
  }

  applyInvInertia(v, out) {
    _qi.copy(this.quat).invert();
    out.copy(v).applyQuaternion(_qi);
    out.x *= this.invInertia.x; out.y *= this.invInertia.y; out.z *= this.invInertia.z;
    out.applyQuaternion(this.quat);
    return out;
  }

  // dünya noktasında anlık impuls
  applyImpulse(J, point) {
    if (this.kinematic) return;
    this.vel.addScaledVector(J, this.invMass);
    const r = _tmp3.subVectors(point, this.pos);
    _tmp2.crossVectors(r, J);
    this.applyInvInertia(_tmp2, _tmp2);
    this.angVel.add(_tmp2);
  }

  pointVelocity(point, out) {
    _tmp3.subVectors(point, this.pos);
    return out.crossVectors(this.angVel, _tmp3).add(this.vel);
  }

  effMassInv(point, n) {
    if (this.kinematic) return 0;
    const r = _tmp3.subVectors(point, this.pos);
    const rn = _tmp2.crossVectors(r, n);
    this.applyInvInertia(rn, rn);
    const k = new THREE.Vector3().crossVectors(rn, r);
    return this.invMass + k.dot(n);
  }

  collideGround() {
    const s = this.spec;
    const hw = s.W / 2 - 0.05, hl = s.L / 2 - 0.05;
    const yTop = s.H - s.cgH - 0.1, yBot = 0.2 - s.cgH;
    const pts = [[hw, yBot, hl], [-hw, yBot, hl], [hw, yBot, -hl], [-hw, yBot, -hl], [hw, yTop, hl * 0.4], [-hw, yTop, hl * 0.4], [hw, yTop, -hl * 0.5], [-hw, yTop, -hl * 0.5], [0, yTop + 0.05, 0]];
    const n = WORLD_UP;
    for (const p of pts) {
      const wp = _cp.set(p[0], p[1], p[2]).applyQuaternion(this.quat).add(this.pos);
      if (wp.y < 0) {
        const pen = -wp.y;
        this.pos.y += pen * 0.8;
        const pv = this.pointVelocity(wp, _vp);
        const vn = pv.dot(n);
        if (vn < 0) {
          const k = this.effMassInv(wp, n);
          const j = -(1.2) * vn / k;
          _F.copy(n).multiplyScalar(j);
          // sürtünme
          _tmp.copy(pv).addScaledVector(n, -vn);
          const vt = _tmp.length();
          if (vt > 0.01) { _F.addScaledVector(_tmp, -Math.min(j * 0.6, vt / k) / vt); }
          this.applyImpulse(_F, wp);
          this.emit('scrape', Math.abs(vn) + vt * 0.2, wp);
        }
      }
    }
  }

  collideWalls() {
    const s = this.spec, tr = this.track;
    const hw = s.W / 2, hl = s.L / 2;
    const pts = [[hw, hl], [-hw, hl], [hw, -hl], [-hw, -hl], [hw, 0], [-hw, 0]];
    let touched = false;
    for (const p of pts) {
      const wp = _cp.set(p[0], 0.1, p[1]).applyQuaternion(this.quat).add(this.pos);
      const hit = tr.wallHit(wp.x, wp.z, this.trackIdx);
      if (!hit) continue;
      const n = _wr.set(hit.nx, 0, hit.nz);
      touched = true;
      this.pos.addScaledVector(n, hit.pen);
      wp.addScaledVector(n, hit.pen);
      const pv = this.pointVelocity(wp, _vp);
      const vn = pv.dot(n);
      if (vn < 0) {
        const k = this.effMassInv(wp, n);
        const j = -(1 + 0.25) * vn / k;
        _F.copy(n).multiplyScalar(j);
        _tmp.copy(pv).addScaledVector(n, -vn); _tmp.y = 0;
        const vt = _tmp.length();
        if (vt > 0.01) _F.addScaledVector(_tmp, -Math.min(j * 0.5, vt / k) / vt);
        this.applyImpulse(_F, wp);
        if (-vn > 1.5 && this.wallHitCooldown <= 0) {
          this.wallHitCooldown = 0.25;
          this.emit('wall', -vn, wp.clone());
        } else if (vt > 4) this.emit('scrape', vt * 0.3, wp.clone());
      }
    }
    // duvara sürtünerek gitmek hız kaybettirir (duvardan sekerek gitmek avantaj olmasın)
    if (touched && this.speed > 8) this.vel.multiplyScalar(1 - Math.min(0.03, 1.8 * this._dt));
  }
}

// İki araç arası çarpışma (dairelerle yaklaşık)
const _pa = V(), _pb = V(), _n = V(), _va = V(), _vb = V(), _J = V(), _f = V();
export function collideVehicles(a, b) {
  const dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z;
  if (dx * dx + dz * dz > 49) return 0;
  if (Math.abs(a.pos.y - b.pos.y) > 1.5) return 0;
  const ra = a.spec.W * 0.5, rb = b.spec.W * 0.5;
  const offA = [-a.spec.L * 0.3, 0, a.spec.L * 0.3], offB = [-b.spec.L * 0.3, 0, b.spec.L * 0.3];
  let hitMax = 0;
  for (const oa of offA) {
    _pa.set(0, 0, oa).applyQuaternion(a.quat).add(a.pos);
    for (const ob of offB) {
      _pb.set(0, 0, ob).applyQuaternion(b.quat).add(b.pos);
      _n.subVectors(_pa, _pb); _n.y = 0;
      const d = _n.length(), rs = ra + rb;
      if (d >= rs || d < 1e-4) continue;
      _n.divideScalar(d);
      const pen = rs - d;
      const ia = a.kinematic ? 0 : a.invMass, ib = b.kinematic ? 0 : b.invMass;
      const sum = ia + ib; if (sum <= 0) continue;
      a.pos.addScaledVector(_n, pen * ia / sum);
      b.pos.addScaledVector(_n, -pen * ib / sum);
      const cp = _f.copy(_pb).addScaledVector(_n, rb);
      cp.y = (a.pos.y + b.pos.y) / 2;
      a.pointVelocity(cp, _va); b.pointVelocity(cp, _vb);
      const vrel = _va.sub(_vb).dot(_n);
      if (vrel < 0) {
        const k = a.effMassInv(cp, _n) + b.effMassInv(cp, _n);
        const j = -(1 + 0.3) * vrel / k;
        _J.copy(_n).multiplyScalar(j);
        a.applyImpulse(_J, cp);
        _J.negate(); b.applyImpulse(_J, cp);
        hitMax = Math.max(hitMax, -vrel);
      }
    }
  }
  return hitMax;
}
