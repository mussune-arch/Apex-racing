// ============================================================
//  APEX DRIFT — yarış oturumu
// ============================================================
import * as THREE from 'three';
import { Vehicle, collideVehicles } from './physics.js';
import { Track } from './track.js';
import { buildTrackScene, gridSlot } from './scenery.js';
import { buildAtmosphere } from './graphics.js';
import { buildCar } from './carModel.js';
import { Effects } from './effects.js';
import { AIDriver, AIBrain, AI_NAMES } from './ai.js';
import { CarAudio, sfx, SpatialEngine, setListener, Ambience, EnvAmbience, setReverb } from './audio.js';
import { CARS, computeSpec, carById, trackById, PARTS, PART_ORDER, defaultTune, PAINT_PRESETS } from './data.js';
import { Controller, down, hit, clearHits } from './input.js';
import { HUD, fmtTime } from './hud.js';
import { DrivingLine } from './drivingLine.js';

const DT = 1 / 300;
// giriş sineması zamanları (sn): genel görünüm, pist uçuşu, araç turu, oyun kamerasına yerleşme
const INTRO = { over: 2.6, flyEnd: 8.4, orbitEnd: 12.0, end: 13.4, blend: 1.1, blend1: 2.6 };
const smooth01 = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _fa = new THREE.Vector3();
const Y_FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const DIFF = { easy: 0.8, normal: 0.88, hard: 0.95, legend: 1.0 };
const REWARD = [6000, 4200, 3000, 2000, 1400, 1000, 700, 500];

// ağ/AI için bir "görünüm" nesnesinden araç kaydı oluştur
export function lookToCs(look) {
  const car = carById(look.carId);
  const parts = {}; for (const k of PART_ORDER) parts[k] = (look.parts && look.parts[k]) || 0;
  return { parts, tune: Object.assign(defaultTune(car), look.tune || {}), paint: Object.assign({ color: car.color, finish: car.finish, color2: '#111', rim: 0, rimColor: '#ccc', caliper: '#d71920', neon: 'none', plate: 'APEX' }, look.paint || {}) };
}

export function playerAssist(S, mode) {
  const model = mode === 'drift' ? 'drift' : (S.driveModel || 'arcade');
  if (model === 'drift') return { abs: S.abs, tcs: false, drift: Math.max(0.5, S.driftAssist), auto: S.gearbox === 'auto', model };
  if (model === 'sim') return { abs: S.abs, tcs: S.tcs, drift: 0, auto: S.gearbox === 'auto', model };
  return { abs: true, tcs: S.tcs, drift: 0, auto: S.gearbox === 'auto', model: 'arcade' };
}

export class Game {
  constructor(app, cfg) {
    this.app = app; this.cfg = cfg;
    const gfx = this.gfx = app.gfx;
    const S = app.save.settings;
    this.settings = S;
    this.mode = cfg.mode;
    this.net = cfg.mp ? cfg.mp.net : null;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.1, 6000);
    gfx.setView(this.scene, this.camera);
    gfx.resize();

    const def = trackById(cfg.trackId);
    this.def = def;
    this.track = new Track(def);
    this.wet = cfg.weather === 'rain';
    this.trackScene = buildTrackScene(this.track, gfx, { tod: cfg.tod, weather: cfg.weather });
    this.scene.add(this.trackScene.root);
    this.atmo = buildAtmosphere(gfx, this.scene, cfg.tod, cfg.weather, def.theme);
    this.fx = new Effects(this.scene);
    this.fx.setTheme(def.theme);
    this.fx.setTint(cfg.tod);
    this.fx.camera = this.camera; this.updateSpeedLines(0, 0, false);
    this.fx.tsmoke.setLighting(this.atmo, cfg.tod);
    this.night = cfg.tod === 'night';

    this.hud = new HUD();
    this.hud.setTrack(this.track);
    this.ctrl = new Controller();
    this.racers = [];
    this.remotes = new Map();
    this.time = 0; this.raceTime = 0; this.state = 'intro'; this.introT = 0; this.countT = 0; this.countStep = -1;
    this.camMode = S.camera || 0; this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3(); this.shake = 0;
    this.acc = 0; this.paused = false;
    this.drift = { active: false, pts: 0, mult: 1, total: 0, idle: 0, chain: 0, show: 0, best: 0 };
    this.driftLimit = cfg.driftTime || 150;
    this.laps = cfg.mode === 'free' ? Infinity : cfg.mode === 'drift' ? Infinity : cfg.laps;
    this.wrongT = 0; this.sendT = 0;
    this.ghost = null; this.ghostRec = []; this.ghostRecT = 0;
    this.snaps = []; this.snapT = 0; this.rewinds = 0;
    // çok oyunculu: herkes yüklenip host "go" diyene kadar bekle; bitiş sırası host'tan gelir
    this.mpWait = !!cfg.mp; this.loadInfo = null; this.mpOrder = []; this.dnfT = null;

    // ---------- oyuncu
    const save = app.save;
    const car = carById(save.selected), cs = save.cars[car.id];
    const grid = cfg.mp ? cfg.mp.grid : null;
    const mySlot = grid ? Math.max(0, grid.indexOf(this.net.myId)) : (cfg.mode === 'race' ? Math.min(cfg.opponents, 7) : 0);
    this.player = this.addRacer({ id: 'me', name: save.name, car, cs, isPlayer: true, slot: mySlot });
    this.dline = new DrivingLine(this.track, this.player.veh.spec, this.wet);
    if (this.mode === 'time') { const gs = loadGhost(cfg.trackId); if (gs) { this.ghostBest = gs.t; this.setGhost(gs.data); this.savedGhostT = gs.t; setTimeout(() => { if (this.hud && this.state !== 'replay') this.hud.message('EN İYİ TUR HAYALETİN: ' + fmtTime(gs.t), '', 3); }, 5000); } }
    this.scene.add(this.dline.mesh);
    this.player.veh.assist = playerAssist(S, cfg.mode);
    this.audio = new CarAudio(this.player.veh.spec);
    this.voices = new Map();
    this.crowd = new Ambience('crowd');
    this.env = new EnvAmbience(def.theme, cfg.tod, cfg.weather);
    this.env.onThunder = () => { this.lightning = 1; };
    if (this.audio) this.audio.crank();
    this._lisPrev = new THREE.Vector3(); this._lisVel = new THREE.Vector3();

    // ---------- rakipler
    if (cfg.mode === 'race' && !cfg.mp) {
      const skill = DIFF[cfg.difficulty] || 0.88;
      const brains = save.aiBrain || (save.aiBrain = {});
      this.brain = new AIBrain(this.track, brains[cfg.trackId]);
      const names = AI_NAMES.slice().sort(() => Math.random() - 0.5);
      for (let k = 0; k < cfg.opponents; k++) {
        const pool = CARS.filter(cc => !cc.exclusive); const c = pool[Math.floor(Math.random() * pool.length)];
        const lvl = cfg.difficulty === 'easy' ? 0 : cfg.difficulty === 'normal' ? 1 : cfg.difficulty === 'hard' ? 2 : 3;
        const parts = {}; for (const p of PART_ORDER) parts[p] = Math.max(0, Math.min(PARTS[p].levels.length - 1, lvl - (Math.random() < 0.4 ? 1 : 0)));
        if (parts.tires === 4) parts.tires = 3;
        parts.diff = Math.min(parts.diff, 2);
        const look = { carId: c.id, parts, paint: { color: PAINT_PRESETS[(k * 5 + 3) % PAINT_PRESETS.length], finish: ['metalik', 'parlak', 'inci', 'mat'][k % 4], rim: k % 6, rimColor: k % 2 ? '#222' : '#d0d4da', plate: 'AI ' + (k + 1), livery: ['race', 'stripes', 'side', 'split', 'race', 'none', 'flames'][k % 7], lcolor: ['#ffffff', '#111111', '#ffc94a', '#00d4ff'][k % 4], color2: '#151515', number: (k * 13 + 4) % 99 } };
        const r = this.addRacer({ id: 'ai' + k, name: names[k % names.length], car: c, cs: lookToCs(look), slot: k });
        // sabit karakter: beceri ve şerit ızgara sırasına göre (her pistte aynı), beyin ortak ve öğrenen
        r.ai = new AIDriver(r.veh, this.track, skill * (1.012 - (k % 4) * 0.008), ((k * 0.618) % 1 - 0.5) * 0.6, this.brain, k);
        r.ai.player = this.player.veh;
        r.veh.assist = { abs: true, tcs: true, drift: 0, auto: true, model: 'arcade' };
        r.color = look.paint.color;
      }
    }
    // ağ oyuncuları önceden yerleştir
    if (cfg.mp) {
      for (const p of cfg.mp.players) {
        if (p.id === this.net.myId) continue;
        this.addRemote(p, grid.indexOf(p.id));
      }
    }

    // farlar
    if (this.night || this.wet) {
      const spot = new THREE.SpotLight(0xeaf2ff, this.night ? 280 : 70, 110, 0.55, 0.45, 1.3);
      spot.position.set(0, 0.2, 2.0);
      spot.target.position.set(0, -1.2, 22);
      spot.castShadow = S.rtx;
      spot.shadow.mapSize.set(1024, 1024);
      this.player.model.root.add(spot, spot.target);
      this.headlight = spot; this.headlightI = spot.intensity;
      for (const r of this.racers) r.model.setLights(true, this.night);
    }
    this.applyCubeEnv();
    // egzoz ışık flaşı (ışık sayısı sabit kalsın diye baştan sahnede)
    this.exLight = new THREE.PointLight(0xff8a3a, 0, 9, 2); this.scene.add(this.exLight);

    this.placeGrid();
    this.camSnap = true;
    this.hud.show(true);
    document.getElementById('driftTotal').classList.toggle('hidden', !(cfg.mode === 'drift' || cfg.mode === 'free'));
    this.updateHUD(0);
    this.trackScene.startLights.forEach(m => m.emissiveIntensity = 0);
  }

  addRacer({ id, name, car, cs, isPlayer, slot }) {
    const spec = computeSpec(car, cs);
    const veh = new Vehicle(spec);
    veh.track = this.track;
    veh.wet = this.wet ? 1 : 0;
    const model = buildCar(car, cs, { lod: !isPlayer });
    this.scene.add(model.root);
    const r = { id, name, car, cs, veh, model, isPlayer: !!isPlayer, slot, lap: 0, half: true, lastIdx: 0, lapStart: 0, best: null, last: null, finished: false, finishTime: null, color: cs.paint.color, flame: 0 };
    if (isPlayer) {
      veh.on('shift', () => { if (!veh.spec.ev) sfx('shift'); });
      veh.on('blowoff', (a) => sfx('blowoff', a));
      veh.on('backfire', () => { sfx('backfire'); r.flame = 0.12; r.popFx = true; });
      veh.on('wall', (v, p) => { sfx('impact', v); this.fx.sparkBurst(p, Math.min(60, 8 + v * 4), 4 + v, veh.vel); if (v > 5) this.fx.impactDebris(p, v, r.color, veh.vel); this.shake = Math.min(1, this.shake + v * 0.08); if (v > 3) this.hitFlash = Math.min(1, v * 0.08); this.loseCombo(); this.applyDamage(r, p, v); this.rumble(Math.min(1, v / 12), 0.25); r.lapHits = (r.lapHits || 0) + 1; });
      veh.on('scrape', (v, p) => { if (Math.random() < 0.5) this.fx.sparkBurst(p, 4, 3, veh.vel); if (Math.random() < 0.3) sfx('scrape', v); });
    } else {
      veh.on('wall', (v, p) => { this.applyDamage(r, p, v); if (r.ai) r.ai.onWall(v); if (p.distanceToSquared(this.player.veh.pos) < 2500) { this.fx.sparkBurst(p, 14, 5, veh.vel); if (v > 6) this.fx.impactDebris(p, v * 0.7, r.color, veh.vel); if (p.distanceToSquared(this.player.veh.pos) < 400) sfx('impact', v * 0.5); } });
    }
    this.racers.push(r);
    return r;
  }

  addRemote(p, slot) {
    const look = p.look || { carId: p.carId };
    const car = carById(look.carId);
    const cs = lookToCs(look);
    const spec = computeSpec(car, cs);
    const proxy = new Vehicle(spec); proxy.kinematic = true;
    const model = buildCar(car, cs, { lod: true });
    if (this.night || this.wet) model.setLights(true, this.night);
    this.scene.add(model.root);
    const gp = gridSlot(this.track, Math.max(0, slot));
    proxy.placeAt(gp.x, gp.z, gp.heading);
    model.root.position.copy(proxy.pos); model.root.quaternion.copy(proxy.quat);
    const r = { id: p.id, name: p.name, car, cs, veh: proxy, model, remote: true, lap: 0, idx: 0, finished: false, finishTime: null, score: 0, color: cs.paint.color, steer: 0, speed: 0, prog: 0 };
    r.tag = nameTag(p.name, cs.paint.color); model.root.add(r.tag);
    this.remotes.set(p.id, r);
    return r;
  }

  placeGrid() {
    for (const r of this.racers) {
      const gp = gridSlot(this.track, r.slot);
      r.veh.placeAt(gp.x, gp.z, gp.heading);
      r.veh.trackIdx = gp.i;
      r.lastIdx = gp.i; r.lap = 0; r.half = true; r.finished = false; r.finishTime = null; r.best = null; r.last = null;
      for (let i = 0; i < 60; i++) { r.veh.controls.brake = 1; r.veh.step(DT); }
      r.model.sync(r.veh, 0);
    }
    if (this.mode !== 'race' && !this.cfg.mp) {
      // tek kişilik modlarda direkt çizgiye yakın başla
    }
  }

  // ------------------------------------------------------------
  //  Kayıt / Replay
  // ------------------------------------------------------------
  record(dt) {
    if (this.state !== 'race' && this.state !== 'finished') return;
    this.recFrames = this.recFrames || 0;
    if (this.recFrames > 30 * 600) return;
    this.recT = (this.recT || 0) + dt;
    while (this.recT >= 1 / 30) {
      this.recT -= 1 / 30;
      for (const r of this.racers) {
        const v = r.veh, a = r.rec || (r.rec = []);
        a.push(v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w, v.steerAngle, v.speedLong,
          v.wheels[0].len, v.wheels[1].len, v.wheels[2].len, v.wheels[3].len, v.controls.brake, v.nitroActive ? 1 : 0, v.rpm, v.throttleEff || 0);
      }
      this.recFrames++;
    }
  }

  startReplay() {
    if (!this.recFrames || this.recFrames < 10) return false;
    this.state = 'replay'; if (this.dline) this.dline.mesh.visible = false;
    clearHits();
    this.app.unlock('director');
    this.replay = { t: 0, speed: 1, playing: true, cam: 0, camT: 0, focus: this.player, end: (this.recFrames - 1) / 30 };
    this.hud.show(false);
    let el = document.getElementById('replayBar');
    if (!el) {
      el = document.createElement('div'); el.id = 'replayBar'; el.className = 'replay-bar';
      el.innerHTML = `<div class="rb-top"><span class="rb-rec">● REPLAY</span><span id="rbTime"></span><span id="rbName"></span></div><div class="rb-track"><i id="rbFill"></i></div><div class="rb-keys">Space: oynat/duraklat · ← →: sar · 1/2/3: hız · C: kamera · Tab: araç değiştir · Esc: çık</div>`;
      document.body.append(el);
    }
    el.classList.remove('hidden');
    for (const r of this.racers) { r.model.setFlames(0, 0); }
    for (const r of this.remotes.values()) r.model.root.visible = false;
    return true;
  }

  stopReplay() {
    const el = document.getElementById('replayBar'); if (el) el.classList.add('hidden');
    this.state = 'finished';
    for (const r of this.remotes.values()) r.model.root.visible = true;
    this.hud.show(true);
    this.app.showResults(this);
  }

  sampleRec(r, t, out) {
    const K = 17, a = r.rec; if (!a || !a.length) return null;
    const n = a.length / K;
    const f = Math.min(n - 1.001, Math.max(0, t * 30)), i = Math.floor(f), u = f - i;
    const o = i * K, o2 = Math.min(n - 1, i + 1) * K;
    for (let k = 0; k < K; k++) out[k] = a[o + k] + (a[o2 + k] - a[o + k]) * u;
    _q.set(a[o + 3], a[o + 4], a[o + 5], a[o + 6]);
    const q2 = new THREE.Quaternion(a[o2 + 3], a[o2 + 4], a[o2 + 5], a[o2 + 6]);
    _q.slerp(q2, u);
    out[3] = _q.x; out[4] = _q.y; out[5] = _q.z; out[6] = _q.w;
    return out;
  }

  updateReplay(dt) {
    const R = this.replay;
    if (this.speedLines) this.speedLines.ls.visible = false;
    if (hit('Escape') || hit('KeyP')) { this.stopReplay(); return; }
    if (hit('Space')) R.playing = !R.playing;
    if (hit('Digit1')) R.speed = 0.25; if (hit('Digit2')) R.speed = 1; if (hit('Digit3')) R.speed = 2;
    if (hit('KeyC')) { R.cam = (R.cam + 1) % 3; R.camT = 99; }
    if (hit('Tab')) { const i = this.racers.indexOf(R.focus); R.focus = this.racers[(i + 1) % this.racers.length]; R.camT = 99; }
    if (down('ArrowRight')) R.t += dt * 6; if (down('ArrowLeft')) R.t -= dt * 6;
    if (R.playing) R.t += dt * R.speed;
    if (R.t > R.end) { R.t = R.end; R.playing = false; }
    if (R.t < 0) R.t = 0;
    const buf = new Array(17);
    for (const r of this.racers) {
      const s = this.sampleRec(r, R.t, buf); if (!s) continue;
      const m = r.model;
      m.root.position.set(s[0], s[1], s[2]); m.root.quaternion.set(s[3], s[4], s[5], s[6]);
      for (let i = 0; i < 4; i++) {
        const pw = r.veh.wheels[i], vw = m.wheels[i];
        vw.root.position.set(pw.hp.x, pw.hp.y - s[9 + i], pw.hp.z);
        vw.root.rotation.y = pw.front ? -s[7] : 0;
        vw.spin.rotation.x += (R.playing ? s[8] * R.speed : 0) / r.car.wheelR * dt;
      }
      m.setBrake(s[13]);
      m.setFlames(s[14] > 0.5 ? 1 : 0, this.time);
      // ses için durum
      r.veh.pos.set(s[0], s[1], s[2]); r.veh.rpm = s[15]; r.veh.throttleEff = s[16];
      if (r.isPlayer) { r.veh.quat.set(s[3], s[4], s[5], s[6]); }
    }
    this.time += dt;
    // kamera
    const F = R.focus.model.root, cam = this.camera, tr = this.track;
    R.camT += dt;
    if (R.cam === 0) {
      if (R.camT > 5 || !R.tv || R.tv.distanceTo(F.position) > 85) {
        R.camT = 0;
        const info = tr.nearest(F.position.x, F.position.z, null);
        const i = (info.i + 22 + Math.floor(Math.random() * 10)) % tr.N;
        const side = Math.random() < 0.5 ? 1 : -1;
        const p = tr.pointAt(i, side * (tr.wallDist + 0.95 + Math.random() * 0.3));
        R.tv = new THREE.Vector3(p.x, 2.2 + Math.random() * 3.5, p.z);
      }
      cam.position.copy(R.tv);
      cam.lookAt(_v.copy(F.position).add(new THREE.Vector3(0, 0.5, 0)));
      const fov = Math.max(12, Math.min(55, 1300 / Math.max(8, cam.position.distanceTo(F.position))));
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix();
    } else if (R.cam === 1) {
      const fwd = _v.set(0, 0, 1).applyQuaternion(F.quaternion); fwd.y = 0; fwd.normalize();
      const want = _v2.copy(F.position).addScaledVector(fwd, -6); want.y += 1.8;
      if (R.camT > 50) { cam.position.copy(want); R.camT = 0; } else cam.position.lerp(want, 1 - Math.exp(-dt * 6));
      cam.lookAt(F.position.x + fwd.x * 3, F.position.y + 0.8, F.position.z + fwd.z * 3);
      cam.fov = 62; cam.updateProjectionMatrix();
    } else {
      // helikopter
      const ang = this.time * 0.25;
      cam.position.set(F.position.x + Math.cos(ang) * 22, F.position.y + 14, F.position.z + Math.sin(ang) * 22);
      cam.lookAt(F.position);
      cam.fov = 45; cam.updateProjectionMatrix();
    }
    // arayüz
    const mm = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
    const te = document.getElementById('rbTime'); if (te) te.textContent = `${mm(R.t)} / ${mm(R.end)} · ${R.speed}x${R.playing ? '' : ' · DURAKLATILDI'}`;
    const ne = document.getElementById('rbName'); if (ne) ne.textContent = R.focus.name + ' · ' + R.focus.car.name + ' · ' + ['TV', 'Takip', 'Helikopter'][R.cam];
    const fe = document.getElementById('rbFill'); if (fe) fe.style.width = (R.t / R.end * 100) + '%';
    if (this.audio) this.audio.update(this.player.veh, dt, 0);
    this.updateVoices(dt);
    this.atmo.update(F.position, dt, cam);
    this.fx.update(dt);
    this.render(dt);
  }

  // ------------------------------------------------------------
  //  Fotoğraf modu
  // ------------------------------------------------------------
  startPhoto() {
    if (this.dline) this.dline.mesh.visible = false; this.photo = { yaw: 2.6, pitch: 0.25, dist: 7, fov: 40 };
    clearHits();
    this.hud.show(false);
    let el = document.getElementById('photoBar');
    if (!el) {
      el = document.createElement('div'); el.id = 'photoBar'; el.className = 'replay-bar';
      el.innerHTML = '<div class="rb-top"><span class="rb-rec">📷 FOTOĞRAF MODU</span></div><div class="rb-keys">Sürükle / A D W S: döndür · Tekerlek / Q E: yakınlaş · Z X: odak uzaklığı · H: arayüzü gizle · Esc: çık</div>';
      document.body.append(el);
      const cv = this.gfx.renderer.domElement;
      let drag = false, lx = 0, ly = 0;
      this._pd = (e) => { if (!this.photo) return; drag = true; lx = e.clientX; ly = e.clientY; };
      this._pu = () => { drag = false; };
      this._pm = (e) => { if (!drag || !this.photo) return; this.photo.yaw -= (e.clientX - lx) * 0.006; this.photo.pitch = Math.max(-0.05, Math.min(1.3, this.photo.pitch + (e.clientY - ly) * 0.004)); lx = e.clientX; ly = e.clientY; };
      this._pw = (e) => { if (this.photo) this.photo.dist = Math.max(2.5, Math.min(30, this.photo.dist + e.deltaY * 0.01)); };
      cv.addEventListener('pointerdown', this._pd); window.addEventListener('pointerup', this._pu); window.addEventListener('pointermove', this._pm); cv.addEventListener('wheel', this._pw, { passive: true });
    }
    el.classList.remove('hidden');
  }
  stopPhoto() {
    this.photo = null;
    const el = document.getElementById('photoBar'); if (el) el.classList.add('hidden');
    this.hud.show(true);
    this.camSnap = true;
  }
  updatePhoto(dt) {
    const P = this.photo, cam = this.camera, c = this.player.model.root.position;
    if (this.speedLines) this.speedLines.ls.visible = false;
    if (hit('Escape')) { this.stopPhoto(); this.app.togglePause(true); return; }
    if (hit('KeyH')) { const el = document.getElementById('photoBar'); if (el) el.classList.toggle('hidden'); }
    if (down('KeyA')) P.yaw += dt * 1.2; if (down('KeyD')) P.yaw -= dt * 1.2;
    if (down('KeyW')) P.pitch = Math.min(1.3, P.pitch + dt * 0.8); if (down('KeyS')) P.pitch = Math.max(-0.05, P.pitch - dt * 0.8);
    if (down('KeyQ')) P.dist = Math.max(2.5, P.dist - dt * 5); if (down('KeyE')) P.dist = Math.min(30, P.dist + dt * 5);
    if (down('KeyZ')) P.fov = Math.max(12, P.fov - dt * 20); if (down('KeyX')) P.fov = Math.min(90, P.fov + dt * 20);
    cam.position.set(c.x + Math.sin(P.yaw) * Math.cos(P.pitch) * P.dist, c.y + 0.4 + Math.sin(P.pitch) * P.dist, c.z + Math.cos(P.yaw) * Math.cos(P.pitch) * P.dist);
    if (cam.position.y < 0.2) cam.position.y = 0.2;
    cam.lookAt(c.x, c.y + 0.35, c.z);
    cam.fov = P.fov; cam.updateProjectionMatrix();
    this.render(dt);
  }

  applyCubeEnv() {
    const S = this.settings;
    if (!(S.rtx && S.rtxCube)) return;
    const tex = this.gfx.ensureCube().rt.texture;
    this.player.model.root.traverse(o => {
      if (!o.isMesh) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) if (m && m.isMeshStandardMaterial && !m.transparent) { m.envMap = tex; m.needsUpdate = true; }
    });
  }

  rebuildModel(r) {
    const old = r.model;
    this.scene.remove(old.root); old.dispose();
    r.model = buildCar(r.car, r.cs, { lod: !r.isPlayer });
    if (this.night || this.wet) r.model.setLights(true, this.night);
    this.scene.add(r.model.root);
    r.veh.damage = 0;
  }

  restart() {
    this.hud.el.classList.remove('cine'); this.camBlend = null;
    for (const r of this.racers) r.rec = [];
    this.recFrames = 0; this.recT = 0;
    for (const r of this.racers) if (r.model.damageLevel > 0) this.rebuildModel(r);
    if (this.headlight && this.player.model.root !== this.headlight.parent) this.player.model.root.add(this.headlight, this.headlight.target);
    this.applyCubeEnv();
    this.time = 0; this.raceTime = 0; this.state = 'countdown'; this.finishCam = null; this.countT = 0; this.countStep = -1;
    this.showIntro(false); this.lastPos = null;
    this.drift = { active: false, pts: 0, mult: 1, total: 0, idle: 0, chain: 0, show: 0, best: 0 };
    this.fx.skids.clear();
    this.placeGrid();
    this.camSnap = true;
    this.trackScene.startLights.forEach(m => m.emissiveIntensity = 0);
    document.getElementById('results').classList.add('hidden');
  }

  // ------------------------------------------------------------
  update(dt) {
    dt = Math.min(dt, 0.08); // düşük FPS'te ağır çekime düşmesin (çok oyunculuda adaletsizlik)
    this.time += dt;
    const P = this.player, v = P.veh, S = this.settings;
    if (this.state === 'replay') { this.updateReplay(dt); return; }
    if (this.photo) { this.updatePhoto(dt); return; }
    const inp = this.ctrl.read(dt, S.steerSens);
    if (inp.pause) this.app.togglePause();
    if (this.paused && !this.cfg.mp) { this.render(dt); return; }

    // giriş sineması
    if (this.state === 'intro') {
      this.introT += dt;
      this.showIntro(true);
      const END = INTRO.end;
      if (this.introEl) this.introEl.classList.toggle('out', this.introT > INTRO.flyEnd + 0.5);
      this.hud.el.classList.toggle('cine', this.introT < INTRO.orbitEnd + 0.4);
      if (this.mpWait) {
        // herkes aynı anda başlasın: geri sayımı host belirler; sinema bitince kamera oyun konumunda bekler
        if (this.introT > END) this.introT = END;
        if (this.goAtLocal && Date.now() >= this.goAtLocal) this.startCountdownMp();
        else { const li = this.loadInfo; this.hud.message(this.goAtLocal ? 'HAZIR OL!' : 'RAKİPLER BEKLENİYOR' + (li ? ` ${li.n}/${li.of}` : '…'), '', 0.3); }
      } else if (this.introT >= END) this.endIntro(false);
      else if (this.introT > 0.6 && (inp.throttle > 0.6 || inp.brake > 0.6 || inp.handbrake)) this.endIntro(true);
    }
    // geri sayım
    if (this.state === 'countdown') {
      this.countT += dt;
      const step = Math.floor(this.countT / 0.7);
      if (step !== this.countStep && step <= 5) {
        this.countStep = step;
        const lights = this.trackScene.startLights;
        if (step >= 1 && step <= 5) { lights[step - 1].emissiveIntensity = 8; sfx('beep'); if (step >= 3) this.hud.countdown(String(6 - step)); }
        if (step === 5) { /* hazır */ }
      }
      if (this.countT >= 4.2) {
        this.state = 'race'; this.raceTime = 0;
        this.trackScene.startLights.forEach(m => m.emissiveIntensity = 0);
        this.hud.countdown('GO!'); sfx('go'); if (this.crowd) this.crowd.cheer();
        for (const r of this.racers) r.lapStart = 0;
      }
    } else if (this.state === 'race' || this.state === 'finished') {
      this.raceTime += dt;
      if (this.dnfT != null && !P.finished) {
        const prev = Math.ceil(this.dnfT);
        this.dnfT -= dt;
        if (Math.ceil(this.dnfT) !== prev && (prev <= 10 || prev % 5 === 0)) { this.hud.message(`SON ${Math.max(0, Math.ceil(this.dnfT))} SANİYE`, prev <= 10 ? 'warn' : '', 1.1); if (prev <= 5) sfx('beep'); }
        if (this.dnfT <= 0) { P.dnf = true; this.finishPlayer(); }
      }
    }

    // kontroller
    const c = v.controls;
    const racing = this.state === 'race' || this.state === 'finished';
    for (const r of this.racers) r.veh.hold = !racing;
    if (!this.paused) {
      c.throttle = inp.throttle; c.brake = racing ? inp.brake : 1; c.steer = inp.steer; c.analog = inp.analog;
      c.handbrake = racing ? inp.handbrake : 1; c.nitro = racing && inp.nitro;
      if (inp.shiftUp) c.shiftUp = true;
      if (inp.shiftDown) c.shiftDown = true;
      if (inp.camera) { this.camMode = (this.camMode + 1) % 5; S.camera = this.camMode; this.camSnap = true; }
      if (inp.reset && racing) this.respawn(P);
      if (inp.autopilot && racing && !P.finished) this.setAutopilot(!this.autopilot);
      if (inp.lights && this.player.model) { this.lightsOn = !this.player.model.lightsOn; this.player.model.setLights(this.lightsOn, this.night); if (this.headlight) this.headlight.intensity = this.lightsOn ? this.headlightI : 0; }
      this.lookBack = inp.look;
    } else { c.throttle = 0; c.brake = 0.5; c.nitro = false; }
    if (P.finished) { c.throttle = 0.25; c.brake = 0; c.nitro = false; c.steer = this.autoSteer(P); }
    else if (racing && !this.paused && this.autopilot) { this.runAutopilot(dt, inp); this.showAssist(0); }
    else if (racing && !this.paused) this.applyAssist(dt); else this.showAssist(0);
    const wasNitro = v.nitroActive;

    // yapay zekâ
    const vehs = this.racers.map(r => r.veh);
    for (const r of this.racers) if (r.ai) {
      r.ai.update(dt, vehs, racing);
      if (racing && r.ai.needsRespawn()) this.respawn(r);
    }
    if (this.brain && racing) { this.brain.exp += dt / 600; if (!P.finished && !this.autopilot) this.brain.observe(v); } // 10 dk yarış = 1 deneyim

    // uzak oyuncular
    if (this.net) this.updateRemotes(dt);
    this.updateDraft();
    if (racing) this.updatePassBy();

    // fizik
    this.acc += dt;
    let n = 0;
    const remoteVehs = [...this.remotes.values()].map(r => r.veh);
    while (this.acc >= DT && n < 26) {
      for (const r of this.racers) { r.veh.step(DT); this.nanGuard(r); }
      for (let i = 0; i < this.racers.length; i++) {
        for (let j = i + 1; j < this.racers.length; j++) {
          const A = this.racers[i], B = this.racers[j];
          const hit = collideVehicles(A.veh, B.veh);
          if (hit > 2) {
            const mp = new THREE.Vector3().addVectors(A.veh.pos, B.veh.pos).multiplyScalar(0.5); mp.y = 0.6;
            this.applyDamage(A, mp, hit * 0.8); this.applyDamage(B, mp, hit * 0.8);
            if (mp.distanceToSquared(this.player.veh.pos) < 3600) { this.fx.sparkBurst(mp, Math.min(30, hit * 3), 4, A.veh.vel); if (hit > 6) { this.fx.impactDebris(mp, hit * 0.5, A.color, A.veh.vel); this.fx.impactDebris(mp, hit * 0.5, B.color, B.veh.vel); } }
            if (A.isPlayer || B.isPlayer) { sfx('carhit', hit); this.shake = Math.min(1, this.shake + hit * 0.05); this.loseCombo(); this.rumble(Math.min(1, hit / 10), 0.2); }
          }
        }
        for (const rv of remoteVehs) { const hit = collideVehicles(this.racers[i].veh, rv); if (hit > 2 && this.racers[i].isPlayer) { sfx('carhit', hit); this.loseCombo(); } }
      }
      this.acc -= DT; n++;
    }
    if (n >= 26) this.acc = 0;
    if (v.nitroActive && !wasNitro) { sfx('nitroStart'); this.app.unlock('nitro'); this.nitroKick = 1; this.shake = Math.min(1, this.shake + 0.35); this.rumble(0.55, 0.18); }
    const kmhNow = v.speed * 3.6;
    if (kmhNow >= 250) this.app.unlock('speed_250');
    if (kmhNow >= 300) this.app.unlock('speed_300');

    // tur takibi
    for (const r of this.racers) this.trackLap(r);
    if (this.mode === 'drift' || this.mode === 'free' || this.mode === 'race' || this.mode === 'time') this.updateDrift(dt);

    // yanlış yön
    if (racing && !P.finished && this.mode !== 'free') {
      const i = v.trackIdx;
      _v.set(0, 0, 1).applyQuaternion(v.quat);
      const dot = _v.x * this.track.tx[i] + _v.z * this.track.tz[i];
      if (dot < -0.4 && v.speed > 5) { this.wrongT += dt; if (this.wrongT > 1.5) { this.hud.message('⚠ YANLIŞ YÖN', 'warn', 0.5); } } else this.wrongT = 0;
    }

    // sıkışma ipucu
    if (racing && !P.finished && v.speed < 1 && c.throttle > 0.5) { this.stuckT = (this.stuckT || 0) + dt; if (this.stuckT > 3) { this.hud.message('SIKIŞTIN MI?  R: PİSTE DÖN', 'warn', 1.5); this.stuckT = 0; } } else this.stuckT = 0;

    // drift modu süre sınırı
    if (this.mode === 'drift' && this.state === 'race' && this.raceTime >= this.driftLimit && !P.finished) {
      this.bankDrift();
      this.finishPlayer();
    }

    // hayalet (zamana karşı)
    if (this.mode === 'time' && this.state === 'race' && !P.finished) {
      this.ghostRecT += dt;
      if (this.ghostRecT >= 0.05) { this.ghostRecT = 0; this.ghostRec.push([v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w]); }
      this.updateGhost();
    }

    // görseller
    for (const r of this.racers) {
      r.model.sync(r.veh, dt);
      // düşük/mobil: 220 m'den uzaktaki rakip araçları çizme (ekranda birkaç piksel, ama ~60 çizim çağrısı)
      if (this.leanCars && !r.isPlayer && this.state !== 'replay') r.model.root.visible = r.veh.pos.distanceToSquared(this.camera.position) < 220 * 220;
      const fl = r.veh.nitroActive ? 1 : (r.flame > 0 ? 2 : 0);
      if (r.flame > 0) r.flame -= dt;
      r.model.setFlames(fl, this.time);
      this.exhaustFx(r, fl);
      this.fx.vehicle(r.isPlayer ? 0 : this.racers.indexOf(r) + 1, r.veh, dt, S.quality, this.wet);
      if (r.model.damageLevel > 0.5 && Math.random() < (r.model.damageLevel - 0.4) * 0.5) this.fx.engineSmoke(r.model.root, r.veh);
    }
    let ri = 20;
    for (const r of this.remotes.values()) { this.fx.vehicle(ri++, r.fxProxy || r.veh, dt, 'low'); }
    if (this.wet && this.def.theme !== 'snow') this.fx.rainSplash(this.camera.position, dt, S.quality === 'low' ? 60 : S.quality === 'medium' ? 140 : 260);
    this.fx.update(dt);
    if (this.exLight) this.exLight.intensity *= Math.exp(-dt * 28);
    if (this.audio) this.audio.update(v, dt, this.camMode);
    // tünel / köprü altı yankı
    const tun = this.trackScene.tunnel;
    const inTun = tun && v.trackIdx >= tun.a && v.trackIdx <= tun.b;
    const rv = inTun ? 0.55 : 0;
    if (rv !== this._rv) { setReverb(rv); this._rv = rv; }
    // gaz kesmede egzoz alevleri
    for (const r of this.racers) {
      const vv = r.veh;
      if ((vv.throttleEff || 0) < 0.05 && vv.rpm > vv.spec.redline * 0.6 && vv.spec.exhaustTone >= 1 && !vv.spec.ev && Math.random() < 0.012 * vv.spec.exhaustTone) { r.flame = 0.07; if (!r.isPlayer) r.popFx = true; }
    }
    this.updateVoices(dt);
    if (this.dline) this.dline.update(v, this.racers.map(r => r.veh), S.drivingLine || 'full', this.mode !== 'drift' && !P.finished && !this.photo && (this.state === 'race' || this.state === 'countdown' || (this.state === 'intro' && this.introT > INTRO.orbitEnd)), dt);
    if (this.env) this.env.update(dt, v.speed);
    this.atmo.update(v.pos, dt, this.camera);
    if (this.lightning > 0) {
      // şimşek: kısa titrek parlama
      if (this.hemiBase == null) this.hemiBase = this.atmo.hemi.intensity;
      this.lightning = Math.max(0, this.lightning - dt * 2.2);
      const fl = this.lightning > 0.75 || (this.lightning > 0.4 && this.lightning < 0.55) ? 1 : 0.15;
      this.atmo.hemi.intensity = this.hemiBase * (1 + this.lightning * fl * 5);
    }
    this.trackScene.update(dt, this.time, this.camera.position);

    // ağ durumu gönder
    if (this.net) {
      this.sendT += dt;
      if (this.sendT > 0.05) {
        this.sendT = 0;
        this.net.sendState({
          p: [+v.pos.x.toFixed(3), +v.pos.y.toFixed(3), +v.pos.z.toFixed(3)], q: [+v.quat.x.toFixed(4), +v.quat.y.toFixed(4), +v.quat.z.toFixed(4), +v.quat.w.toFixed(4)],
          v: [+v.vel.x.toFixed(2), +v.vel.y.toFixed(2), +v.vel.z.toFixed(2)], st: +v.steerAngle.toFixed(3), lap: P.lap, idx: v.trackIdx,
          n: v.nitroActive ? 1 : 0, b: c.brake > 0.1 ? 1 : 0, r: Math.round(v.rpm), th: +(v.throttleEff || 0).toFixed(2), sc: Math.round(this.drift.total + this.drift.pts), f: P.finished ? 1 : 0,
        });
      }
    }

    this.record(dt);
    this.snapshot(dt);
    if (inp.rewind) this.rewind(3);
    this.updateCamera(dt);
    this.updateHUD(dt);
    this.render(dt);
  }

  render(dt) {
    const S = this.settings;
    if (S.rtx && S.rtxCube) this.gfx.updateCube(this.scene, this.player.veh.pos, this.player.model.root);
    const sp = this.player.veh.speed;
    this.gfx.render(dt, { speed: sp / 10, nitro: this.player.veh.nitroActive, rain: this.wet && this.camMode <= 1 ? 1 : 0, hit: this.hitFlash || 0, adapt: true, sun: this.sunScreen() });
    this.hitFlash = 0;
    this.renderMirror();
    const h = this.gfx.renderer.getDrawingBufferSize(_v2.set(0, 0, 0));
    const scale = h.y / (2 * Math.tan(this.camera.fov * Math.PI / 360));
    this.fx.setScale(scale, h.x, h.y); if (this.trackScene.petals) this.trackScene.petals.mat.uniforms.uScale.value = scale;
  }

  // egzoz: patlama ateş topu, nitro izi, oyuncu için ışık flaşı
  exhaustFx(r, fl) {
    const m = r.model;
    if (!m.exhausts || !m.exhausts.length) { r.popFx = false; return; }
    if (!r.popFx && fl !== 1) return;
    if (!r.isPlayer && r.veh.pos.distanceToSquared(this.camera.position) > 3600) { r.popFx = false; return; }
    const back = _v2.set(0, 0, -1).applyQuaternion(r.veh.quat);
    for (const e of m.exhausts) {
      const wp = m.body.localToWorld(_v.copy(e));
      if (r.popFx) this.fx.backfire(wp, back, r.isPlayer ? 2 : 1);
      if (fl === 1 && Math.random() < 0.8) this.fx.nitroTrail(wp, back, r.veh.vel);
      if (r.isPlayer) {
        this.exLight.position.copy(wp).addScaledVector(back, 0.4);
        if (r.popFx) { this.exLight.color.setHex(0xff8a3a); this.exLight.intensity = 40; }
        else if (fl === 1) { this.exLight.color.setHex(0x5a9cff); this.exLight.intensity = Math.max(this.exLight.intensity, 14 + Math.random() * 8); }
      }
    }
    r.popFx = false;
  }

  // güneşin ekran konumu (lens parlaması + ışık huzmeleri)
  sunScreen() {
    if (!this._sun) this._sun = { x: 0.5, y: 0.5, on: false, rays: 0, col: null };
    const o = this._sun, tod = this.cfg.tod;
    if (this.night || this.wet || !this.atmo || !this.atmo.sunDir) { o.on = false; return o; }
    const cam = this.camera;
    _v.copy(cam.position).addScaledVector(this.atmo.sunDir, 1500).project(cam);
    o.on = _v.z > -1 && _v.z < 1;
    o.x = _v.x * 0.5 + 0.5; o.y = _v.y * 0.5 + 0.5;
    o.rays = this.def.theme === 'forest' ? 1.2 : tod === 'sunset' ? 1.0 : 0.6;
    o.col = this.atmo.sun.color;
    return o;
  }

  applyDamage(r, p, v) {
    if (!this.settings.damage || !r.model.damage) return;
    const t = this.time;
    if (r._dmgT && t - r._dmgT < 0.2) return;
    r._dmgT = t;
    r.model.damage(p, v);
    // ağır hasar: hafif güç kaybı
    r.veh.damage = r.model.damageLevel;
  }

  rumble(strength, dur) {
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const pd of pads) if (pd && pd.vibrationActuator && pd.vibrationActuator.playEffect) pd.vibrationActuator.playEffect('dual-rumble', { duration: dur * 1000, strongMagnitude: strength, weakMagnitude: strength * 0.6 });
    } catch (e) { /* */ }
  }

  updateDraft() {
    const all = this.racers.map(r => r.veh).concat([...this.remotes.values()].map(r => r.veh));
    for (const r of this.racers) {
      const v = r.veh; let d = 0;
      if (v.speed > 15) {
        _v.set(0, 0, 1).applyQuaternion(v.quat); _v.y = 0; _v.normalize();
        for (const o of all) {
          if (o === v) continue;
          const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
          const f = dx * _v.x + dz * _v.z; if (f < 3 || f > 28) continue;
          const lat = Math.abs(dx * -_v.z + dz * _v.x); if (lat > 2.4) continue;
          d = Math.max(d, (1 - f / 28) * 0.42 * (1 - lat / 2.4));
        }
      }
      v.draft = d;
    }
  }

  // ---- giriş sineması: harita üstü genel görünüm → pist boyunca alçalarak uçuş → araç etrafında tam tur
  //      → tam olarak oyun kamerasının yerine gelir. Fazlar arası karışım olduğu için kesme yok.
  introPose(t) {
    const C = this.cine || (this.cine = this.initCine());
    const out = this._pose || (this._pose = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 50 });
    const I = INTRO;
    const a = this._pa || (this._pa = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 0 });
    const b = this._pb || (this._pb = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 0 });
    const mix = (x, y, k, o) => { o.pos.lerpVectors(x.pos, y.pos, k); o.look.lerpVectors(x.look, y.look, k); o.fov = x.fov + (y.fov - x.fov) * k; return o; };
    if (t < I.over) return this.cinePhase(0, t, out);
    if (t < I.flyEnd) { this.cinePhase(0, t, a); this.cinePhase(1, t, b); return mix(a, b, smooth01((t - I.over) / I.blend1), out); }
    if (t < I.orbitEnd) { this.cinePhase(1, t, a); this.cinePhase(2, t, b); return mix(a, b, smooth01((t - I.flyEnd) / I.blend), out); }
    this.cinePhase(2, t, a); this.cinePhase(3, t, b);
    return mix(a, b, smooth01((t - I.orbitEnd) / (I.end - I.orbitEnd)), out);
  }

  // pist orta çizgisinde kesirli indeksteki nokta; w>0 ise ±w örnek üzerinden üçgen pencereyle yumuşatılır
  trackSmooth(fi, w, out) {
    const T = this.track; let sx = 0, sz = 0, sw = 0;
    for (let k = -w; k <= w; k++) {
      const j = fi + k, j0 = Math.floor(j), f = j - j0, wt = w + 1 - Math.abs(k);
      const a = T.wrap(j0), b = T.wrap(j0 + 1);
      sx += (T.x[a] + (T.x[b] - T.x[a]) * f) * wt; sz += (T.z[a] + (T.z[b] - T.z[a]) * f) * wt; sw += wt;
    }
    return out.set(sx / sw, 0, sz / sw);
  }

  initCine() {
    const T = this.track, B = T.bounds, v = this.player.veh;
    const cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2, E = Math.max(B.maxX - B.minX, B.maxZ - B.minZ);
    const i0 = v.trackIdx || 0;
    const flyLen = Math.min(700, T.length * 0.4);
    // genel görünüm açısı: kamera uçuşun başladığı tarafa doğru dönerken başlasın
    const s0 = T.pointAt(i0 - Math.round(flyLen / T.step));
    const a0 = Math.atan2(s0.z - cz, s0.x - cx) - 0.5;
    return { cx, cz, E, i0, flyN: Math.round(flyLen / T.step), a0 };
  }

  cinePhase(k, t, o) {
    const C = this.cine, I = INTRO, T = this.track, v = this.player.veh;
    if (k === 0) {
      // yüksekten tüm harita, yavaş dönüş
      const ang = C.a0 + t * 0.09, R = C.E * (0.5 - 0.06 * Math.min(1, t / 5)), H = C.E * (0.42 - 0.08 * Math.min(1, t / 5));
      o.pos.set(C.cx + Math.cos(ang) * R, H, C.cz + Math.sin(ang) * R);
      o.look.set(C.cx, 0, C.cz); o.fov = 50;
    } else if (k === 1) {
      // pist boyunca alçalarak uçuş, aracın arkasına doğru
      const u = smooth01((t - I.over) / (I.flyEnd - I.over + 0.7));
      const fi = C.i0 - C.flyN * (1 - u) - 6;
      // pist üzerinde kesintisiz (ara değerli + yumuşatılmış) noktalar: kamera ve bakış noktası
      // pist noktalarından noktaya atlamasın → titreme olmaz
      const h = 2.2 + 85 * Math.pow(1 - u, 1.6);
      this.trackSmooth(fi, 7, o.pos); o.pos.y = h;
      const la = this.trackSmooth(fi + (24 + 30 * (1 - u)) / T.step, 10, _fa);
      _v.set(la.x, 1.2, la.z);
      const toCar = smooth01((u - 0.55) / 0.45);
      o.look.copy(_v).lerp(_v2.copy(v.pos).setY(v.pos.y + 0.5), toCar);
      o.fov = 54 - 8 * u;
    } else if (k === 2) {
      // aracın etrafında tam tur (arkadan başla, arkada bitir)
      const u = smooth01((t - I.flyEnd) / (I.orbitEnd - I.flyEnd));
      const ang = Math.PI + u * Math.PI * 2, r = 7.4 - 1.2 * Math.sin(u * Math.PI), h = 1.5 + 0.5 * Math.sin(u * Math.PI);
      o.pos.set(Math.sin(ang) * r, h, Math.cos(ang) * r).applyQuaternion(v.quat).add(v.pos);
      o.look.copy(v.pos); o.look.y += 0.45; o.fov = 46;
    } else {
      this.chasePose(o);
    }
    return o;
  }

  // oyun kamerasının (takip) duran araçtaki konumu
  chasePose(o) {
    const v = this.player.veh, S = this.settings, mode = this.camMode;
    const fwd = _v.set(0, 0, 1).applyQuaternion(v.quat); fwd.y = 0; fwd.normalize();
    if (mode === 2 || mode === 3) {
      const off = mode === 2 ? new THREE.Vector3(0.36, v.spec.H - v.spec.cgH - 0.24, -0.15) : new THREE.Vector3(0, 0.02 - v.spec.cgH + 0.45, v.spec.L / 2 + 0.05);
      o.pos.copy(off.applyQuaternion(v.quat).add(v.pos)); o.look.copy(o.pos).addScaledVector(fwd, 20);
      o.fov = S.fov + (mode === 2 ? 4 : 8);
      return o;
    }
    const far = mode === 1;
    o.pos.copy(v.pos).addScaledVector(fwd, -(far ? 8.6 : 5.6)); o.pos.y = v.pos.y + (far ? 2.7 : 1.65);
    o.look.copy(v.pos).addScaledVector(fwd, 3); o.look.y += 0.75;
    o.fov = S.fov;
    return o;
  }

  endIntro(early) {
    const cam = this.camera;
    if (early) this.camBlend = { pos: cam.position.clone(), look: this.camLook.clone(), fov: cam.fov, t: 0, dur: 1.1 };
    else this.camBlend = null;
    this.state = 'countdown'; this.countT = 0; this.countStep = -1;
    this.showIntro(false);
    this.hud.el.classList.remove('cine');
    const P = this.chasePose({ pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 0 });
    this.camPos.copy(P.pos); this.camLook.copy(P.look);
    if (this.camMode > 1) this.camBlend = null;
  }

  showIntro(on) {
    let el = document.getElementById('intro');
    if (!el) {
      el = document.createElement('div'); el.id = 'intro'; el.className = 'intro';
      const d = this.track.def;
      const modeName = { race: 'YARIŞ', drift: 'DRIFT', time: 'ZAMANA KARŞI', free: 'SERBEST SÜRÜŞ' }[this.mode];
      const lap = this.laps === Infinity ? (this.mode === 'drift' ? this.driftLimit + ' SN' : '') : this.laps + ' TUR';
      el.innerHTML = `<div class="i-mode">${modeName}${lap ? ' · ' + lap : ''}</div><div class="i-name">${d.name.toUpperCase()}</div><div class="i-meta">${Math.round(this.track.length)} m · ${{ day: 'Gündüz', sunset: 'Gün batımı', night: 'Gece' }[this.cfg.tod]} · ${this.wet ? 'Yağmurlu' : 'Açık'}</div><div class="i-skip">Başlamak için gaza bas</div>`;
      document.getElementById('hud').append(el);
    }
    this.introEl = el;
    el.classList.toggle('hidden', !on);
  }

  // force: yükleme ekranındaki ısınmada aynayı görünmese de bir kez çiz (shader'ları önceden derlemek için)
  renderMirror(force) {
    const S = this.settings, el = document.getElementById('mirror');
    const show = force || (S.mirror && this.camMode <= 1 && !this.photo && this.state !== 'replay' && this.state !== 'intro' && !document.body.classList.contains('touchmode'));
    if (el && !force) el.classList.toggle('hidden', !show);
    if (!show || !el) return;
    const r = this.gfx.renderer;
    let rect = el.getBoundingClientRect();
    if (rect.width < 2) rect = { left: 0, bottom: 72, width: 288, height: 72 };
    const H = r.domElement.clientHeight;
    if (!this.mirrorCam) { this.mirrorCam = new THREE.PerspectiveCamera(42, 4, 0.5, 900); }
    const mc = this.mirrorCam, v = this.player.veh;
    mc.aspect = rect.width / Math.max(1, rect.height); mc.updateProjectionMatrix();
    _v.set(0, 0, 1).applyQuaternion(v.quat); _v.y = 0; _v.normalize();
    mc.position.copy(v.pos).addScaledVector(_v, 0.2); mc.position.y += v.spec.H - v.spec.cgH + 0.1;
    mc.lookAt(mc.position.x - _v.x * 30, mc.position.y - 0.6, mc.position.z - _v.z * 30);
    const refl = this.gfx.reflection.uniforms.uReflOn.value;
    this.gfx.reflection.uniforms.uReflOn.value = 0;
    const flipped = this.player.model.root.visible;
    // far ışığı arabaya bağlı: araba gizlenince ışık da kaybolur, ışık sayısı değişir ve sahnedeki TÜM
    // malzemeler yeniden derlenirdi (yarış başında büyük donma) → ışığı ayna çizimi boyunca sahneye taşı
    const hl = this.headlight && this.headlight.parent === this.player.model.root ? this.headlight : null;
    if (hl) { this.scene.attach(hl); this.scene.attach(hl.target); }
    this.player.model.root.visible = false;
    r.setScissorTest(true);
    r.setScissor(rect.left, H - rect.bottom, rect.width, rect.height);
    r.setViewport(rect.left, H - rect.bottom, rect.width, rect.height);
    r.clear(true, true, false);
    r.render(this.scene, mc);
    r.setScissorTest(false);
    r.setViewport(0, 0, r.domElement.clientWidth, H);
    this.player.model.root.visible = flipped;
    if (hl) { this.player.model.root.attach(hl); this.player.model.root.attach(hl.target); }
    this.gfx.reflection.uniforms.uReflOn.value = refl;
  }

  autoSteer(r) {
    const v = r.veh, tr = this.track;
    const ti = (v.trackIdx + 8) % tr.N;
    const p = tr.pointAt(ti, 0);
    _v.set(0, 0, 1).applyQuaternion(v.quat);
    const dx = p.x - v.pos.x, dz = p.z - v.pos.z;
    const rt = dx * -_v.z + dz * _v.x;
    return Math.max(-1, Math.min(1, rt * 0.15));
  }

  progressOf(r) { return r.lap * this.track.N + (r.veh.trackIdx ?? 0); }

  trackLap(r) {
    if (this.state === 'countdown' || this.state === 'intro') return;
    const N = this.track.N, idx = r.veh.trackIdx;
    const last = r.lastIdx;
    if (idx > N * 0.4 && idx < N * 0.6) r.half = true;
    if (last > N * 0.8 && idx < N * 0.2) {
      if (r.half) {
        r.lap++;
        r.half = false;
        if (r.isPlayer && r.lap === 1) { this.ghostRec = []; this.ghostRecT = 0; }
        if (r.lap > 1) {
          const lt = this.raceTime - r.lapStart;
          r.last = lt;
          if (r.best == null || lt < r.best) r.best = lt;
          if (r.isPlayer) this.onPlayerLap(lt);
        }
        r.lapStart = this.raceTime;
        if (r.lap > this.laps && !r.finished) {
          r.finished = true; r.finishTime = this.raceTime;
          if (r.isPlayer) this.finishPlayer();
        } else if (r.isPlayer && r.lap === this.laps && this.laps > 1 && this.laps !== Infinity) { this.hud.message('SON TUR!', 'good', 2); setTimeout(() => sfx('finalLap'), 500); }
      }
    } else if (last < N * 0.2 && idx > N * 0.8) {
      // geriye geçiş
      if (r.lap > 0) { r.lap--; r.half = true; }
    }
    r.lastIdx = idx;
  }

  onPlayerLap(lt) {
    const P = this.player;
    if (!P.lapHits) this.app.unlock('clean_lap');
    P.lapHits = 0;
    const save = this.app.save, key = this.cfg.trackId;
    const rec = save.best[key];
    let txt = 'TUR ' + fmtTime(lt);
    const ref = P.prevBest != null ? P.prevBest : rec;
    if (ref != null) { const dlt = lt - ref; txt += `  (${dlt < 0 ? '−' : '+'}${Math.abs(dlt).toFixed(3)})`; }
    P.prevBest = P.prevBest == null ? lt : Math.min(P.prevBest, lt);
    const ap = this.apLap; this.apLap = this.autopilot;
    if (ap) { txt += '  · OTOPİLOT'; sfx('lap'); this.hud.flash(false); }
    else if (rec == null || lt < rec) { save.best[key] = lt; txt += '  · REKOR!'; this.app.persist(); sfx('best'); this.hud.flash(true); } else { sfx('lap'); this.hud.flash(false); }
    this.hud.message(txt, 'good', 2.5);
    if (this.mode === 'time') {
      if (!ap && (!this.ghostBest || lt < this.ghostBest)) { this.ghostBest = lt; this.setGhost(this.ghostRec); if (!this.rewindsThisLap) saveGhost(this.cfg.trackId, lt, this.ghostRec); }
      this.rewindsThisLap = 0;
      this.ghostRec = [];
    }
    if (P.lap === 1) this.ghostRec = [];
  }

  setGhost(data) {
    if (!data.length) return;
    if (!this.ghost) {
      const save = this.app.save, car = carById(save.selected);
      const m = buildCar(car, save.cars[car.id]);
      m.root.traverse(o => { if (o.isMesh) { const mm = o.material.clone(); mm.transparent = true; mm.opacity = 0.28; mm.depthWrite = false; o.material = mm; o.castShadow = false; } });
      this.scene.add(m.root);
      this.ghost = { model: m };
    }
    this.ghost.data = data.slice();
  }

  updateGhost() {
    const g = this.ghost; if (!g || !g.data) return;
    const t = (this.raceTime - this.player.lapStart) / 0.05;
    const i = Math.floor(t), f = t - i;
    const a = g.data[Math.min(i, g.data.length - 1)], b = g.data[Math.min(i + 1, g.data.length - 1)];
    if (!a) return;
    const R = g.model.root;
    R.position.set(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
    R.quaternion.set(a[3], a[4], a[5], a[6]);
    _q.set(b[3], b[4], b[5], b[6]); R.quaternion.slerp(_q, f);
    g.model.syncSimple(0, 30, 1 / 60);
    R.visible = i < g.data.length;
  }

  // ---------- drift
  updateDrift(dt) {
    const v = this.player.veh, d = this.drift;
    if (this.state !== 'race' || this.player.finished) { this.renderDrift(dt); return; }
    const ang = Math.abs(v.driftAngle) * 180 / Math.PI;
    const drifting = v.speed > 7 && ang > 12 && ang < 115 && v.grounded >= 2 && v.speedLong > 1;
    if (drifting) {
      if (!d.active) { d.active = true; d.chain = 0; d.pts = 0; d.mult = 1; }
      d.idle = 0;
      d.chain += dt;
      const m = Math.min(5, 1 + Math.floor(d.chain / 2.5));
      if (m > d.mult) { d.mult = m; sfx('combo', m); }
      d.pts += (ang - 10) * v.speed * dt * 0.32 * d.mult;
      d.state = '';
    } else if (d.active) {
      d.idle += dt;
      if (d.idle > 1.1) this.bankDrift();
    }
    this.renderDrift(dt);
  }
  bankDrift() {
    const d = this.drift;
    if (!d.active) return;
    const pts = Math.round(d.pts);
    d.active = false;
    if (pts > 50) {
      d.total += pts; d.best = Math.max(d.best, pts);
      if (pts >= 5000) this.app.unlock('drift_5k');
      d.state = 'bank'; d.show = 1.2; d.lastPts = pts;
      if (pts > 5000) this.hud.message('EFSANE DRIFT! +' + pts, 'good', 1.6);
      else if (pts > 2000) this.hud.message('HARİKA DRIFT! +' + pts, 'good', 1.4);
    }
    d.pts = 0;
  }
  loseCombo() {
    const d = this.drift;
    if (!d.active || d.pts < 50) return;
    d.state = 'lost'; d.show = 1.2; d.lastPts = Math.round(d.pts);
    d.active = false; d.pts = 0;
    this.hud.message('KOMBO KAYBOLDU', 'warn', 1.2);
  }
  renderDrift(dt) {
    const d = this.drift, el = document.getElementById('drift');
    if (d.active) {
      el.classList.remove('hidden', 'lost', 'bank');
      document.getElementById('dPts').textContent = Math.round(d.pts).toLocaleString('tr-TR');
      document.getElementById('dMult').textContent = '×' + d.mult;
      document.getElementById('dBar').style.width = ((d.chain % 2.5) / 2.5 * 100) + '%';
      document.getElementById('dLbl').textContent = d.idle > 0.1 ? 'DEVAM ET…' : 'DRIFT';
    } else if (d.show > 0) {
      d.show -= dt;
      el.classList.remove('hidden');
      el.classList.toggle('lost', d.state === 'lost'); el.classList.toggle('bank', d.state === 'bank');
      document.getElementById('dPts').textContent = (d.state === 'bank' ? '+' : '') + (d.lastPts || 0).toLocaleString('tr-TR');
      document.getElementById('dLbl').textContent = d.state === 'lost' ? 'ÇARPIŞMA' : 'PUAN';
    } else el.classList.add('hidden');
    document.getElementById('dTotal').textContent = Math.round(d.total).toLocaleString('tr-TR');
  }

  // fizik NaN/sonsuz değer üretirse (aşırı sert çarpışma) aracı son sağlam konuma döndür
  // ---- sürüş yardımı: fren yardımı (viraja fazla hızlı gelince fren + gaz kesme)
  //      ve direksiyon yardımı (oyuncu viraja doğru çevirince yeterli açıyı garanti eder, duvardan uzak tutar)
  applyAssist(dt) {
    const lvl = this.settings.drivingAssist || 'full';
    const v = this.player.veh, c = v.controls, T = this.track;
    if (lvl === 'off' || v.assist.model === 'drift' || this.mode === 'drift') { this.showAssist(0); return; }
    const info = v.trackInfo; const speed = v.speed;
    if (!info || speed < 5 || v.gear < 0 || c.handbrake > 0.3) { this.showAssist(0); return; }
    const full = lvl === 'full';
    if (!this.assistAI) this.assistAI = new AIDriver(v, T, 1);
    const ai = this.assistAI;
    // fren yardımı
    const tgt = ai.targetSpeed(info.i, speed) * (full ? 0.98 : 1.04);
    const over = speed - tgt;
    let ab = 0;
    if (over > (full ? 0.4 : 1.2)) {
      ab = Math.min(1, 0.12 + over * (full ? 0.2 : 0.16));
      if (ab > c.brake) c.brake = ab; else ab = 0;
      c.throttle = Math.min(c.throttle, Math.max(0, 0.6 - over * 0.4));
      c.nitro = false;
    }
    // direksiyon yardımı: saf takip (pure pursuit) ile gereken direksiyon
    const half = T.half - 1.4;
    let lat = Math.max(-half, Math.min(half, info.lat));
    lat = lat * 0.7 + T.line[info.i] * 0.85 * 0.3;
    const Ld = 6 + speed * 0.42;
    const pt = T.pointAt((info.i + Math.round(Ld / T.step)) % T.N, lat);
    _fa.set(0, 0, 1).applyQuaternion(v.quat); _fa.y = 0; _fa.normalize();
    const dx = pt.x - v.pos.x, dz = pt.z - v.pos.z;
    const fw = dx * _fa.x + dz * _fa.z, rt = dx * (-_fa.z) + dz * _fa.x;
    const alpha = Math.atan2(-rt, Math.max(0.1, fw));
    const need = Math.max(-1, Math.min(1, -Math.atan(2 * v.spec.wheelbase * Math.sin(alpha) / Ld) / (v.spec.steer * Math.PI / 180)));
    const p = c.steer;
    // gidiş yönünde 0.7 sn sonra pistin dışına çıkacak mı?
    const vx = v.vel.x, vz = v.vel.z;
    const fut = T.nearest(v.pos.x + vx * 0.7, v.pos.z + vz * 0.7, info.i);
    const danger = Math.abs(fut.lat) > T.half - 0.6 && Math.sign(fut.lat) === Math.sign(fut.lat - info.lat || fut.lat);
    let out = p;
    if (Math.abs(p) > 0.05 && Math.sign(p) === Math.sign(need)) {
      // oyuncu doğru yöne çeviriyor: en az gerektiği kadar dön
      const k = full ? 1 : 0.85;
      if (Math.abs(need) * k > Math.abs(p)) out = need * k;
    } else if (Math.abs(p) <= 0.05 && danger) {
      out = need * (full ? 0.8 : 0.6);
    } else if (danger && full && Math.sign(p) !== Math.sign(need)) {
      out = p * 0.5 + need * 0.5;
    }
    c.steer = Math.max(-1, Math.min(1, out));
    this.showAssist(ab);
  }

  // ---- performans profili (düşük / mobil): yoğun ağaç-seyirci örneklerini seyrelt, gölge yükünü azalt.
  //      Seçim indekse bağlı sabit bir karma ile yapılır → aynı sayıdaki eş örnekler (gövde+baş, gövde+taç) birlikte kalır.
  perfTune() {
    const q = this.gfx.q || {}, thin = q.thin || 1;
    this.leanCars = !!q.lean || this.settings.quality === 'low';
    if (thin < 1) {
      const trackRoot = this.scene.children.find(c => c.name === 'track');
      const keep = (i) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x) < thin; };
      const _m = new THREE.Matrix4(), _c = new THREE.Color();
      if (trackRoot) trackRoot.traverse(o => {
        if (!o.isInstancedMesh || o.count < 40) return;
        const gg = o.geometry, tris = (gg.index ? gg.index.count : gg.attributes.position.count) / 3;
        if (tris * o.count < 20000) return;
        let n = 0;
        for (let i = 0; i < o.count; i++) {
          if (!keep(i)) continue;
          if (n !== i) { o.getMatrixAt(i, _m); o.setMatrixAt(n, _m); if (o.instanceColor) { o.getColorAt(i, _c); o.setColorAt(n, _c); } }
          n++;
        }
        o.count = n; o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true;
        if (q.lean && tris > 200) o.castShadow = false; // ağaç gibi detaylı örnekler gölge geçişine girmesin
      });
    }
    if (this.leanCars) for (const r of this.racers) if (!r.isPlayer) r.model.root.traverse(o => { if (o.isMesh) o.castShadow = false; });
  }

  // ---- yakın geçiş: başka bir araç oyuncunun yanından hızla geçince stereo "vınn" + hafif sarsıntı
  updatePassBy() {
    const v = this.player.veh;
    const fx = 2 * (v.quat.x * v.quat.z + v.quat.w * v.quat.y), fz = 1 - 2 * (v.quat.x * v.quat.x + v.quat.y * v.quat.y);
    for (const r of this.racers) {
      if (r.isPlayer) continue;
      const o = r.veh, dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
      const fwd = dx * fx + dz * fz, lat = dx * -fz + dz * fx;
      const prev = r._pbF; r._pbF = fwd;
      if (prev == null || Math.sign(prev) === Math.sign(fwd) || Math.abs(lat) > 4.5 || Math.abs(fwd) > 8) continue;
      const rel = Math.abs((o.vel.x - v.vel.x) * fx + (o.vel.z - v.vel.z) * fz);
      if (rel < 5) continue;
      const k = Math.min(1, rel / 25) * (1 - Math.abs(lat) / 6);
      sfx('passby', (lat > 0 ? 1 : -1) * k); // lat>0 = sağ
      this.shake = Math.min(1, this.shake + 0.12 * k);
      this.rumble(0.2 * k, 0.1);
    }
  }

  // ---- otopilot: oyuncunun aracını yapay zekâ sürer (O tuşu / dokunmatik buton)
  setAutopilot(on) {
    const v = this.player.veh;
    if (on && (this.mode === 'drift' || this.net)) { this.hud.message('OTOPİLOT BU MODDA YOK', 'warn', 1.5); return; }
    this.autopilot = on;
    if (on) {
      // otopilot botların öğrendiği viraj bilgisini (beyin) kullanır; tek başına sürüşte beyin yoksa pistten yüklenir
      if (!this.pilot) { const bd = this.app.save.aiBrain && this.app.save.aiBrain[this.cfg.trackId]; this.pilot = new AIDriver(v, this.track, 1, 0, this.brain || (bd ? new AIBrain(this.track, bd) : null), 0); this.pilot.pilot = true; }
      this.pilot.latCur = null; this.pilot.pass = null; this.pilot.stuckT = 0; this.pilot.reverseT = 0;
      this._apAuto = v.assist.auto; v.assist.auto = true; this.apLap = true; this._apOv = 0;
    } else if (this._apAuto != null) { v.assist.auto = this._apAuto; this._apAuto = null; }
    this.hud.message(on ? 'OTOPİLOT AÇIK' : 'OTOPİLOT KAPALI', on ? 'good' : '', 1.4);
    sfx('toggle');
    let b = document.getElementById('apBadge');
    if (!b) { b = document.createElement('div'); b.id = 'apBadge'; b.className = 'ap-badge'; b.innerHTML = '<i></i>OTOPİLOT <small>O / müdahale et</small>'; const hd = document.getElementById('hud'); if (hd) hd.appendChild(b); }
    b.classList.toggle('on', on);
    const tb = document.querySelector('[data-k="autopilot"]'); if (tb) tb.classList.toggle('lit', on);
  }

  runAutopilot(dt, inp) {
    const v = this.player.veh;
    this.pilot.update(dt, this.racers.map(r => r.veh), true);
    if (this.pilot.needsRespawn()) this.respawn(this.player);
    // sürücü direksiyona/frene sertçe müdahale ederse kontrolü geri ver
    const ov = Math.abs(inp.steer) > 0.55 || inp.brake > 0.5 || inp.handbrake > 0.5;
    this._apOv = ov ? this._apOv + dt : 0;
    if (this._apOv > 0.35) this.setAutopilot(false);
    if (v.controls.nitro && !(inp.nitro || v.nitro > v.spec.nitroCap * 0.3)) v.controls.nitro = false;
  }

  showAssist(ab) {
    let el = this._abEl;
    if (!el) { el = this._abEl = document.createElement('div'); el.className = 'assist-badge'; el.textContent = 'FREN'; const h = document.getElementById('hud'); if (h) h.appendChild(el); }
    const on = ab > 0.15;
    if (on !== this._abOn) { el.classList.toggle('on', on); this._abOn = on; }
  }

  // ---- geri sarma (tek oyunculu): 0.1 sn'de bir tüm araçların durumunu sakla, T ile 3 sn geri dön
  snapshot(dt) {
    if (this.net || this.state !== 'race' || this.player.finished) return;
    this.snapT += dt;
    if (this.snapT < 0.1) return;
    this.snapT = 0;
    const snap = { t: this.raceTime, recFrames: this.recFrames || 0, ghostLen: this.ghostRec.length, racers: this.racers.map(r => {
      const v = r.veh;
      return { r: { lap: r.lap, half: r.half, lastIdx: r.lastIdx, lapStart: r.lapStart, best: r.best, last: r.last, recLen: r.rec ? r.rec.length : 0 },
        v: { pos: v.pos.clone(), quat: v.quat.clone(), vel: v.vel.clone(), ang: v.angVel.clone(), gear: v.gear, rpm: v.rpm, steer: v.steerAngle, nitro: v.nitro, turbo: v.turbo, idx: v.trackIdx,
          w: v.wheels.map(w => [w.omega, w.comp, w.compVel]) } };
    }) };
    this.snaps.push(snap);
    if (this.snaps.length > 100) this.snaps.shift();
  }

  rewind(sec) {
    if (this.net || this.mode === 'drift' || this.state !== 'race' || this.player.finished || !this.snaps.length) return;
    const target = this.raceTime - sec;
    let k = this.snaps.length - 1;
    while (k > 0 && this.snaps[k].t > target) k--;
    const s = this.snaps[k];
    this.snaps.length = k; // bu andan sonrakileri at
    this.raceTime = s.t;
    this.racers.forEach((r, j) => {
      const d = s.racers[j]; if (!d) return;
      Object.assign(r, { lap: d.r.lap, half: d.r.half, lastIdx: d.r.lastIdx, lapStart: d.r.lapStart, best: d.r.best, last: d.r.last });
      if (r.rec) r.rec.length = d.r.recLen;
      const v = r.veh, q = d.v;
      v.pos.copy(q.pos); v.quat.copy(q.quat); v.vel.copy(q.vel); v.angVel.copy(q.ang);
      v.gear = q.gear; v.rpm = q.rpm; v.steerAngle = q.steer; v.nitro = q.nitro; v.turbo = q.turbo; v.trackIdx = q.idx; v.trackInfo = null;
      v.wheels.forEach((w, i) => { [w.omega, w.comp, w.compVel] = q.w[i]; });
      if (r.ai) { r.ai.stuckT = 0; r.ai.reverseT = 0; r.ai.stuckCount = 0; }
      if (r.isPlayer && this.pilot) { this.pilot.stuckT = 0; this.pilot.reverseT = 0; this.pilot.stuckCount = 0; this.pilot.latCur = null; }
    });
    this.recFrames = s.recFrames;
    this.ghostRec.length = Math.min(this.ghostRec.length, s.ghostLen);
    this.rewinds++; this.rewindsThisLap = (this.rewindsThisLap || 0) + 1;
    this.camSnap = true; this.shake = 0;
    this.loseCombo();
    this.hud.message(`⟲ ${sec} SN GERİ SARILDI`, '', 1.2);
    sfx('back');
  }

  nanGuard(r) {
    const v = r.veh, p = v.pos, q = v.quat, w = v.vel;
    const ok = Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z + q.w + w.x + w.y + w.z) && Math.abs(p.y) < 500 && w.lengthSq() < 160000;
    if (ok) { if (!r._safe) r._safe = { x: 0, z: 0, h: 0, i: 0 }; if ((this._safeN = (this._safeN || 0) + 1) % 30 === 0) { r._safe.x = p.x; r._safe.z = p.z; r._safe.i = v.trackIdx; } return; }
    const s = r._safe || { x: 0, z: 0, i: 0 };
    const pt = this.track.pointAt(s.i || 0, 0);
    v.placeAt(Number.isFinite(s.x) ? s.x : pt.x, Number.isFinite(s.z) ? s.z : pt.z, pt.heading);
    v.vel.set(0, 0, 0); if (v.angVel) v.angVel.set(0, 0, 0);
    v.trackIdx = s.i || 0;
    if (r.isPlayer) this.camSnap = true;
  }

  respawn(r) {
    const v = r.veh, tr = this.track;
    const info = tr.nearest(v.pos.x, v.pos.z, v.trackIdx);
    const p = tr.pointAt(info.i, Math.max(-tr.half + 2, Math.min(tr.half - 2, info.lat * 0.5)));
    v.placeAt(p.x, p.z, p.heading);
    v.trackIdx = info.i;
    if (r.isPlayer) { this.loseCombo(); this.camSnap = true; this.hud.message('PİSTE DÖNÜLDÜ', '', 1); if (this.pilot) this.pilot.latCur = null; }
  }

  finishPlayer() {
    const P = this.player;
    if (P.finishedShown) return;
    P.finished = true; P.finishedShown = true;
    if (this.autopilot) { this.autopilot = false; if (this._apAuto != null) { P.veh.assist.auto = this._apAuto; this._apAuto = null; } const b = document.getElementById('apBadge'); if (b) b.classList.remove('on'); }
    if (P.finishTime == null) P.finishTime = this.raceTime;
    this.state = 'finished';
    if (this.crowd) this.crowd.cheer();
    const fp = this.track.pointAt(0);
    this.fx.celebrate(new THREE.Vector3(fp.x, 0, fp.z), this.night);
    const myPos = this.standings().findIndex(e => e.me) + 1;
    sfx('finish', myPos === 1 || this.mode !== 'race' ? 1 : 0);
    this.fx.onFirework = () => { if (this.fx.fireworks) setTimeout(() => sfx('boom'), 250 + Math.random() * 300); };
    this.finishCam = { t: 0 };
    if (P.dnf) this.hud.message('SÜRE BİTTİ — DNF', 'warn', 2.5);
    else if (this.mode === 'drift') this.hud.message('SÜRE DOLDU!', 'good', 2.5);
    else if (this.net && this.mode === 'race') { const k = this.mpOrder.length + (this.mpOrder.includes(this.net.myId) ? 0 : 1); this.hud.message(k === 1 ? '🏆 KAZANDIN!' : `${k}. OLDUN`, 'good', 3); }
    else this.hud.message('BİTİŞ!', 'good', 2.5);
    if (this.net) this.net.sendFinish({ time: P.finishTime, best: P.best, score: Math.round(this.drift.total), dnf: !!P.dnf });
    setTimeout(() => this.app.showResults(this), 2600);
  }

  // ---------- çok oyunculu
  updateRemotes(dt) {
    const net = this.net, now = performance.now();
    for (const [id, st] of net.states) {
      if (id === net.myId) continue;
      let r = this.remotes.get(id);
      if (!r) {
        const p = net.players.get(id);
        if (!p) continue;
        r = this.addRemote(p, 7);
      }
      const s = st.s; if (!s || !s.p) continue;
      const age = Math.min(0.25, (now - st.t) / 1000);
      _v.set(s.p[0] + s.v[0] * age, s.p[1] + s.v[1] * age, s.p[2] + s.v[2] * age);
      const R = r.model.root;
      if (!r.init || R.position.distanceToSquared(_v) > 400) { R.position.copy(_v); R.quaternion.set(s.q[0], s.q[1], s.q[2], s.q[3]); r.init = true; }
      const k = 1 - Math.exp(-14 * dt);
      R.position.lerp(_v, k);
      _q.set(s.q[0], s.q[1], s.q[2], s.q[3]);
      R.quaternion.slerp(_q, k);
      r.veh.pos.copy(R.position); r.veh.quat.copy(R.quaternion); r.veh.vel.set(s.v[0], s.v[1], s.v[2]);
      r.speed = Math.hypot(s.v[0], s.v[2]);
      r.steer += ((s.st || 0) - r.steer) * k;
      r.lap = s.lap || 0; r.idx = s.idx || 0; r.score = s.sc || 0;
      r.veh.rpm = s.r || 1500; r.veh.throttleEff = s.th || 0; r.veh.revLimiter = false; r.veh.turbo = 0;
      r.model.syncSimple(r.steer, r.speed, dt);
      // tekerlek yüksekliği (basit)
      r.model.setBrake(s.b ? 1 : 0);
      r.model.setFlames(s.n ? 1 : 0, this.time);
      if (r.tag) { const d = R.position.distanceTo(this.camera.position); r.tag.visible = d > 4 && d < 180 && this.state !== 'replay'; r.tag.material.opacity = Math.min(1, (180 - d) / 40); }
    }
    for (const [id, r] of this.remotes) if (!net.players.has(id)) { this.scene.remove(r.model.root); r.model.dispose(); this.remotes.delete(id); }
  }

  remoteFinish(msg) {
    const r = this.remotes.get(msg.id);
    if (r) { r.finished = true; r.finishTime = msg.time; r.best = msg.best; r.score = msg.score; r.dnf = !!msg.dnf; }
    // biri bitirdi: yarışta kalanlara son 45 saniye
    if (!msg.dnf && this.mode === 'race' && !this.player.finished && this.dnfT == null) {
      this.dnfT = 45;
      this.hud.message(`${r ? r.name : 'Rakip'} BİTİRDİ · SON 45 SANİYE`, 'warn', 2.5);
    }
    if (this.app.resultsGame === this) this.app.showResults(this);
  }

  // host'un belirlediği bitiş sırası (çizgiyi ilk geçen kazanır)
  setOrder(ids) {
    this.mpOrder = ids.slice();
    if (this.app.resultsGame === this) this.app.showResults(this);
  }

  // host "go" dedi: herkes aynı anda geri sayıma başlar
  // at: host saatinde başlama anı, off: host saati - yerel saat. Saatler çok farklıysa gecikme tahminine düş.
  mpGo(m = {}) {
    if (!this.mpWait || this.goAtLocal) return;
    let local = Date.now() + 800;
    if (typeof m.at === 'number') { const l = m.at - (m.off || 0); if (Math.abs(l - Date.now()) < 6000) local = l; }
    else if (m.lat) local = Date.now() - m.lat * 1000;
    this.goAtLocal = local;
  }
  startCountdownMp() {
    this.mpWait = false; this.goWall = Date.now();
    if (this.state === 'intro') { this.endIntro(this.introT < INTRO.end - 0.05); this.countT = Math.max(0, Math.min(4, (Date.now() - this.goAtLocal) / 1000)); }
  }

  // ---------- sıralama
  standings() {
    const N = this.track.N;
    const list = [];
    for (const r of this.racers) list.push({ r, name: r.name, me: r.isPlayer, car: r.car.name, finished: r.finished, time: r.finishTime, best: r.best, prog: r.lap * N + r.veh.trackIdx, score: r.isPlayer ? Math.round(this.drift.total + this.drift.pts) : 0, color: r.color });
    for (const r of this.remotes.values()) list.push({ r, name: r.name, me: false, car: r.car.name, finished: r.finished, time: r.finishTime, best: r.best, prog: r.lap * N + r.idx, score: r.score, color: r.color });
    if (this.mode === 'drift') { list.sort((a, b) => b.score - a.score); return list; }
    if (this.net) {
      // çok oyunculu: bitirenler çizgiyi geçiş sırasına göre (host), sonra yarışanlar ilerlemeye göre, DNF en sonda
      const myId = this.net.myId, ord = this.mpOrder;
      for (const e of list) { e.id = e.me ? myId : e.r.id; e.dnf = !!e.r.dnf; e.oi = ord.indexOf(e.id); }
      const rank = (e) => e.dnf ? 3 : e.finished ? 1 : 2;
      list.sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? ((a.oi < 0 ? 99 : a.oi) - (b.oi < 0 ? 99 : b.oi) || a.time - b.time) : rank(a) === 2 ? b.prog - a.prog : 0));
      return list;
    }
    list.sort((a, b) => (a.finished && b.finished) ? a.time - b.time : a.finished ? -1 : b.finished ? 1 : b.prog - a.prog);
    return list;
  }

  updateHUD(dt) {
    const P = this.player, v = P.veh, S = this.settings;
    const st = this.standings();
    const pos = st.findIndex(e => e.me) + 1;
    if (this.mode === 'race' && this.state === 'race' && !P.finished && st.length > 1) {
      if (this.lastPos != null && pos !== this.lastPos && this.time - (this.posT || 0) > 0.8) {
        this.posT = this.time;
        if (pos < this.lastPos) { this.hud.message(`▲ ${pos}. SIRA`, 'good', 1.2); sfx('position', 1); }
        else { this.hud.message(`▼ ${pos}. SIRA`, 'warn', 1.0); sfx('position', -1); }
      }
      this.lastPos = pos;
      // önündeki / arkandaki farkı
      const N = this.track.N, sp = Math.max(12, v.speed);
      const me = st[pos - 1];
      const gapA = pos > 1 ? (st[pos - 2].prog - me.prog) * this.track.step / sp : null;
      const gapB = pos < st.length ? (me.prog - st[pos].prog) * this.track.step / sp : null;
      this.gapHtml = (gapA != null && !st[pos - 2].finished ? `<span class="ga">▲ ${esc(st[pos - 2].name)} <b>+${gapA.toFixed(1)}s</b></span>` : '') + (gapB != null ? `<span class="gb">▼ ${esc(st[pos].name)} <b>−${gapB.toFixed(1)}s</b></span>` : '');
    } else this.gapHtml = '';
    const gapEl = document.getElementById('hGap');
    if (gapEl && gapEl._h !== this.gapHtml) { gapEl.innerHTML = this.gapHtml; gapEl._h = this.gapHtml; }
    const draftEl = document.getElementById('hDraft');
    if (draftEl) draftEl.classList.toggle('on', (v.draft || 0) > 0.1 && this.state === 'race');
    const kmh = S.units === 'mph' ? Math.abs(v.speedLong) * 2.237 : Math.abs(v.speedLong) * 3.6;
    let lapText;
    if (this.mode === 'free') lapText = '∞';
    else if (this.mode === 'drift') lapText = Math.max(0, Math.ceil(this.driftLimit - this.raceTime)) + ' sn';
    else lapText = Math.max(1, Math.min(P.lap, this.laps)) + '/' + this.laps;
    let board = '';
    if (st.length > 1) board = st.slice(0, 8).map((e, i) => `<div class="${e.me ? 'me' : ''}"><i>${i + 1}</i><span>${esc(e.name)}</span><span>${this.mode === 'drift' ? e.score.toLocaleString('tr-TR') : (e.finished ? fmtTime(e.time) : '')}</span></div>`).join('');
    const cars = st.map(e => ({ x: e.r.veh.pos.x, z: e.r.veh.pos.z, me: e.me, h: Math.atan2(2 * (e.r.veh.quat.w * e.r.veh.quat.y + e.r.veh.quat.x * e.r.veh.quat.z), 1 - 2 * (e.r.veh.quat.y ** 2 + e.r.veh.quat.x ** 2)), color: e.color }));
    if (this.ghost && this.ghost.model.root.visible) cars.push({ x: this.ghost.model.root.position.x, z: this.ghost.model.root.position.z, ghost: true });
    this.hud.update(dt, {
      pos: this.mode === 'race' ? pos : (this.mode === 'drift' && st.length > 1 ? pos : '—'), posOf: this.mode === 'race' || (this.mode === 'drift' && st.length > 1) ? st.length : 0,
      lapText, time: (this.state === 'countdown' || this.state === 'intro') ? 0 : this.raceTime - (this.mode === 'race' || this.mode === 'drift' ? 0 : P.lapStart), best: P.best ?? this.app.save.best[this.cfg.trackId],
      board, speed: kmh, unit: S.units === 'mph' ? 'MPH' : 'KM/H', rpm: v.rpm, redline: v.spec.redline,
      gear: v.gear < 0 ? 'R' : v.gear === 0 ? 'N' : (v.spec.ev ? 'D' : String(v.gear)), nitro: v.spec.nitroCap > 0 ? v.nitro / v.spec.nitroCap : 0, nitroCap: v.spec.nitroCap, nitroOn: v.nitroActive,
      boost: v.turbo, boostMax: v.spec.boost, manual: !v.assist.auto, cars,
    });
    const fpsEl = document.getElementById('fps');
    if (S.showFps) {
      this._fpsAcc = (this._fpsAcc || 0) + dt; this._fpsN = (this._fpsN || 0) + 1;
      if (this._fpsAcc > 0.5) { fpsEl.textContent = Math.round(this._fpsN / this._fpsAcc) + ' FPS' + (S.rtx ? ' · RTX ON' : ''); this._fpsAcc = 0; this._fpsN = 0; }
    } else fpsEl.textContent = '';
  }

  // ---------- kamera
  updateCamera(dt) {
    const v = this.player.veh, cam = this.camera, S = this.settings;
    const fwd = _v.set(0, 0, 1).applyQuaternion(v.quat); fwd.y = 0; fwd.normalize();
    const speed = v.speed;
    const dir = fwd.clone();
    if (speed > 4) { const vd = _v2.copy(v.vel); vd.y = 0; vd.normalize(); dir.lerp(vd, Math.min(0.45, 0.2 + Math.abs(v.driftAngle) * 0.4)).normalize(); }
    const mode = this.camMode;
    // titreşim
    let shakeAmt = this.shake * 0.25;
    for (const w of v.wheels) if (w.contact && (w.surface === 'curb' || w.surface === 'grass' || w.surface === 'sand')) shakeAmt += 0.01 * Math.min(1, speed / 20);
    if (v.nitroActive) shakeAmt += 0.018;
    shakeAmt += Math.max(0, speed - 45) * 0.0006;
    shakeAmt *= S.shake;
    this.shake = Math.max(0, this.shake - dt * 2);
    this.shT = (this.shT || 0) + dt;
    const sh = new THREE.Vector3(Math.sin(this.shT * 37) * shakeAmt, Math.sin(this.shT * 53 + 1) * shakeAmt, (Math.random() - 0.5) * shakeAmt * 0.5);

    // yalpalama hızı (kamera yatışı için)
    const yawRate = v.angVel.y;
    this.camRoll = (this.camRoll || 0) + ((-yawRate * 0.035) - (this.camRoll || 0)) * Math.min(1, dt * 4);
    this.camRoll = Math.max(-0.07, Math.min(0.07, this.camRoll));

    // nitro anı: kısa FOV darbesi ("itme" hissi), sonra sürekli nitro genişlemesine oturur
    this.nitroKick = Math.max(0, (this.nitroKick || 0) - dt * 2.2);
    let fov = S.fov + Math.min(18, speed * 0.17) + (v.nitroActive ? 8 : 0) + Math.sin(Math.min(1, 1 - this.nitroKick) * Math.PI) * 7 * (this.nitroKick > 0 ? 1 : 0);
    if (this.finishCam && this.state === 'finished') {
      // bitiş: aracın etrafında yavaş yörünge çekimi
      const F = this.finishCam; F.t += dt;
      const ang = 2.4 + F.t * 0.5, rr = 6.5 - Math.min(1.5, F.t * 0.4);
      const off = new THREE.Vector3(Math.sin(ang) * rr, 1.1 + F.t * 0.15, Math.cos(ang) * rr).applyQuaternion(v.quat);
      const want = _v2.copy(v.pos).add(off);
      if (F.t < dt * 1.5) this.camPos.copy(cam.position);
      this.camPos.lerp(want, 1 - Math.exp(-dt * 3));
      cam.position.copy(this.camPos);
      cam.lookAt(_v.copy(v.pos).add(new THREE.Vector3(0, 0.45, 0)));
      fov = 44;
    } else if (this.state === 'intro') {
      const pose = this.introPose(this.introT);
      cam.position.copy(pose.pos); cam.lookAt(pose.look);
      fov = pose.fov;
      this.camPos.copy(pose.pos); this.camLook.copy(pose.look);
      // sinema bitti: tam oyun kamerasının yerinde; FOV'u da birebir eşitle
      if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); }
    } else if (mode <= 1) {
      const dist = (mode === 0 ? 5.6 : 8.6) + Math.min(1.6, speed * 0.018);
      const height = (mode === 0 ? 1.65 : 2.7) + Math.min(0.3, speed * 0.004);
      const back = this.lookBack ? -1 : 1;
      const desired = _v2.copy(v.pos).addScaledVector(dir, -dist * back); desired.y = v.pos.y + height;
      // yanal gecikme daha yumuşak, boyuna daha sıkı
      const k = this.camSnap ? 1 : 1 - Math.exp(-dt * (mode === 0 ? 9 : 6));
      this.camPos.lerp(desired, k);
      if (this.camPos.y < 0.45) this.camPos.y = 0.45;
      const ahead = 3 + Math.min(6, speed * 0.09);
      const look = _v.copy(v.pos).addScaledVector(dir, ahead * back); look.y += 0.75;
      this.camLook.lerp(look, this.camSnap ? 1 : 1 - Math.exp(-dt * 14));
      cam.position.copy(this.camPos).add(sh);
      cam.lookAt(this.camLook);
      if (this.camBlend) {
        const B = this.camBlend; B.t += dt;
        const k = smooth01(B.t / B.dur);
        cam.position.lerpVectors(B.pos, this.camPos, k);
        _v.lerpVectors(B.look, this.camLook, k); cam.lookAt(_v);
        fov = B.fov + (fov - B.fov) * k;
        if (B.t >= B.dur) this.camBlend = null;
      }
      cam.rotateZ(this.camRoll * (this.lookBack ? -1 : 1));
    } else if (mode === 2 || mode === 3) {
      const off = mode === 2 ? new THREE.Vector3(0.36, v.spec.H - v.spec.cgH - 0.24, -0.15) : new THREE.Vector3(0, 0.02 - v.spec.cgH + 0.45, v.spec.L / 2 + 0.05);
      cam.position.copy(off.applyQuaternion(v.quat).add(v.pos)).add(sh.multiplyScalar(0.6));
      cam.quaternion.copy(v.quat).multiply(Y_FLIP);
      if (this.lookBack) cam.quaternion.multiply(Y_FLIP);
      fov += mode === 2 ? 4 : 8;
    } else {
      // TV kamerası
      const tr = this.track;
      if (this.tvIdx == null || this.camSnap || this.cineDistance(v) > 90) {
        this.tvIdx = (v.trackIdx + 25) % tr.N;
        const side = (Math.floor(this.tvIdx / 30) % 2) ? 1 : -1;
        const p = tr.pointAt(this.tvIdx, side * (tr.wallDist + 1.0));
        this.tvPos = new THREE.Vector3(p.x, 2.2 + Math.random() * 3, p.z);
      }
      cam.position.copy(this.tvPos);
      cam.lookAt(_v2.copy(v.pos).add(new THREE.Vector3(0, 0.6, 0)));
      fov = Math.max(14, Math.min(60, 1400 / Math.max(10, cam.position.distanceTo(v.pos))));
    }
    this.camSnap = false;
    // yakın kesme düzlemi kameranın yerden yüksekliğine göre: yüksekten bakarken derinlik hassasiyeti
    // yetmediği için yol / çizgi / bordür katmanları birbirine karışıp şerit şerit titriyordu (z-fighting)
    const hAbove = Math.max(0, cam.position.y - v.pos.y);
    const nearW = this.camMode >= 2 && this.state !== 'intro' ? 0.1 : Math.max(0.1, Math.min(14, hAbove * 0.12));
    if (Math.abs(cam.near - nearW) > 0.01) { cam.near = nearW; cam.updateProjectionMatrix(); }
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 4); cam.updateProjectionMatrix(); }
    this.updateSpeedLines(dt, speed, v.nitroActive);
  }

  // hız çizgileri: tamamı GPU'da (her çizgi kendi tohumundan konumunu shader'da hesaplar)
  updateSpeedLines(dt, speed, nitro) {
    if (!this.speedLines) {
      const N = 220;
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(N * 6), seed = new Float32Array(N * 2 * 4);
      for (let i = 0; i < N; i++) {
        const a = Math.random() * 6.283, r = 1.5 + Math.pow(Math.random(), 0.7) * 4.2, z0 = Math.random() * 64, w = 0.6 + Math.random() * 0.8;
        for (let e = 0; e < 2; e++) seed.set([a, r, z0, e === 0 ? w : -w], (i * 2 + e) * 4);
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, fog: false,
        uniforms: { uTravel: { value: 0 }, uLen: { value: 2 }, uOp: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } },
        vertexShader: `attribute vec4 seed; uniform float uTravel, uLen; varying float vT; varying float vW;
          void main(){
            float head = seed.w > 0.0 ? 1.0 : 0.0; float w = abs(seed.w);
            float z = -66.0 + mod(seed.z + uTravel * w, 64.0);
            z -= (1.0 - head) * uLen * w;
            vec3 p = vec3(cos(seed.x) * seed.y, sin(seed.x) * seed.y * 0.62, z);
            vT = head; vW = smoothstep(-66.0, -40.0, z) * (1.0 - smoothstep(-6.0, -2.0, z));
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: `uniform float uOp; uniform vec3 uCol; varying float vT; varying float vW;
          void main(){ float a = uOp * vT * vW; gl_FragColor = vec4(uCol * a, a); }`,
      });
      const ls = new THREE.LineSegments(g, m); ls.frustumCulled = false; ls.renderOrder = 10; ls.visible = false;
      this.speedLines = { ls, N };
      this.camera.add(ls);
      this.scene.add(this.camera);
    }
    const SL = this.speedLines, U = SL.ls.material.uniforms;
    const amt = Math.max(0, Math.min(1, (speed - 30) / 38)) * 0.34 + (nitro ? 0.34 : 0);
    U.uOp.value += (amt - U.uOp.value) * Math.min(1, dt * 5);
    SL.ls.visible = U.uOp.value > 0.01 && this.camMode <= 1;
    if (!SL.ls.visible) return;
    U.uTravel.value += speed * dt * 1.4;
    U.uLen.value = 1.5 + speed * 0.07 + (nitro ? 2.5 : 0);
    U.uCol.value.setRGB(nitro ? 0.55 : 1, nitro ? 0.78 : 1, 1);
  }
  cineDistance(v) { return this.tvPos ? this.tvPos.distanceTo(v.pos) : 999; }

  updateVoices(dt) {
    const cam = this.camera;
    if (dt > 0) { this._lisVel.subVectors(cam.position, this._lisPrev).divideScalar(dt); if (this._lisVel.lengthSq() > 10000) this._lisVel.set(0, 0, 0); }
    this._lisPrev.copy(cam.position);
    setListener(cam);
    const others = [];
    for (const r of this.racers) if (!r.isPlayer) others.push(r);
    for (const r of this.remotes.values()) others.push(r);
    for (const r of others) r._d = r.veh.pos.distanceToSquared(cam.position);
    others.sort((a, b) => a._d - b._d);
    // histerezis: yeni ses yalnızca en yakın 3 araca açılır, mevcut ses ilk 5'te ve 260 m içinde kaldıkça korunur
    // (sürekli aç/kapa hem tık sesi hem işlemci yükü yapıyordu)
    const want = new Set();
    others.forEach((r, i) => { if ((i < 3 && r._d < 200 * 200) || (this.voices.has(r.id) && i < 5 && r._d < 260 * 260)) want.add(r.id); });
    for (const [id, vc] of this.voices) if (!want.has(id)) { vc.stop(); this.voices.delete(id); }
    for (const r of others) {
      if (!want.has(r.id)) continue;
      let vc = this.voices.get(r.id);
      if (!vc) { vc = new SpatialEngine(r.veh.spec); if (!vc.ok) continue; this.voices.set(r.id, vc); }
      vc.update(r.veh, cam.position, this._lisVel);
    }
    if (this.crowd && this.trackScene.standPos) {
      const d = this.trackScene.standPos.distanceTo(this.player.veh.pos);
      this.crowd.update(Math.max(0, 1 - d / 140) * (this.state === 'countdown' || this.state === 'intro' ? 1.2 : 1));
    }
    if (this.trackScene.cheer) {
      const near = this.trackScene.standPos ? Math.max(0, 1 - this.trackScene.standPos.distanceTo(this.player.veh.pos) / 90) : 0;
      const hype = this.state === 'countdown' || this.state === 'finished' || (this.state === 'race' && this.raceTime < 4) ? 1 : 0.3 + near * 0.7;
      const ch = this.trackScene.cheer; ch.value += (hype - ch.value) * Math.min(1, dt * 2);
    }
  }

  dispose() {
    this.hud.show(false);
    this.hud.el.classList.remove('cine');
    if (this.dline) this.dline.dispose();
    if (this.audio) this.audio.stop();
    for (const vc of this.voices.values()) vc.stop();
    setReverb(0);
    if (this.brain && this.app && this.app.save) { (this.app.save.aiBrain || (this.app.save.aiBrain = {}))[this.cfg.trackId] = this.brain.toJSON(); try { this.app.persist(); } catch (e) { /* */ } }
    this.voices.clear();
    if (this.crowd) this.crowd.stop();
    if (this.env) this.env.stop();
    this.atmo.dispose();
    this.fx.dispose();
    this.scene.traverse(o => {
      if (o.isMesh || o.isPoints || o.isLine) {
        if (o.geometry) o.geometry.dispose();
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of ms) if (m) { for (const k of ['map', 'emissiveMap', 'roughnessMap']) if (m[k] && m[k].isCanvasTexture && m[k]._dispose) m[k].dispose(); m.dispose(); }
      }
    });
    document.getElementById('drift').classList.add('hidden');
    const intro = document.getElementById('intro'); if (intro) intro.remove();
    for (const id of ['replayBar', 'photoBar']) { const e = document.getElementById(id); if (e) e.remove(); }
    if (this._pd) { const cv = this.gfx.renderer.domElement; cv.removeEventListener('pointerdown', this._pd); window.removeEventListener('pointerup', this._pu); window.removeEventListener('pointermove', this._pm); cv.removeEventListener('wheel', this._pw); }
    const gap = document.getElementById('hGap'); if (gap) { gap.innerHTML = ''; gap._h = ''; }
    const dr = document.getElementById('hDraft'); if (dr) dr.classList.remove('on');
    const apb = document.getElementById('apBadge'); if (apb) apb.remove();
  }
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// çok oyunculu: rakibin üstünde isim etiketi
function nameTag(name, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112;
  const g = c.getContext('2d');
  g.font = '700 54px Rajdhani, Arial, sans-serif';
  const txt = String(name || 'Pilot').slice(0, 16).toUpperCase();
  const w = Math.min(500, g.measureText(txt).width + 70);
  const x0 = (512 - w) / 2;
  g.fillStyle = 'rgba(8,10,16,0.72)'; g.beginPath(); g.roundRect ? g.roundRect(x0, 14, w, 78, 20) : g.rect(x0, 14, w, 78); g.fill();
  g.fillStyle = color || '#ff3355'; g.beginPath(); g.arc(x0 + 32, 53, 12, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(txt, x0 + 54, 55);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
  sp.scale.set(2.6, 0.57, 1); sp.position.set(0, 2.15, 0); sp.renderOrder = 10;
  return sp;
}

// ---- en iyi tur hayaleti (zamana karşı) bu tarayıcıda saklanır
const GHOST_KEY = 'apexdrift.ghost.v1.';
function saveGhost(trackId, t, data) {
  try {
    const flat = [];
    for (const f of data) flat.push(+f[0].toFixed(2), +f[1].toFixed(2), +f[2].toFixed(2), +f[3].toFixed(4), +f[4].toFixed(4), +f[5].toFixed(4), +f[6].toFixed(4));
    const old = loadGhost(trackId);
    if (old && old.t <= t) return;
    localStorage.setItem(GHOST_KEY + trackId, JSON.stringify({ t, d: flat }));
  } catch (e) { /* depolama dolu: hayalet kaydedilmez */ }
}
function loadGhost(trackId) {
  try {
    const o = JSON.parse(localStorage.getItem(GHOST_KEY + trackId));
    if (!o || !Array.isArray(o.d) || !(o.t > 0)) return null;
    const data = [];
    for (let i = 0; i + 6 < o.d.length; i += 7) data.push(o.d.slice(i, i + 7));
    return data.length ? { t: o.t, data } : null;
  } catch (e) { return null; }
}
