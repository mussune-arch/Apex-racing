// ============================================================
//  APEX DRIFT — garaj / showroom 3D sahnesi
// ============================================================
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildCar } from './carModel.js';
import { makeReflective } from './graphics.js';

export class Showroom {
  constructor(gfx) {
    this.gfx = gfx;
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x05060a);
    s.fog = new THREE.Fog(0x05060a, 14, 40);
    this.camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 200);
    s.environment = gfx.pmrem.fromScene(new RoomEnvironment(gfx.renderer), 0.04).texture;

    const floorMat = new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.3, metalness: 0.45 });
    makeReflective(floorMat, gfx.reflection, 0.9, { macro: 0, puddles: 0 });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64), floorMat);
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    s.add(floor);
    // döner platform
    const plat = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.7, 0.08, 72), new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.35, metalness: 0.8 }));
    plat.position.y = 0.0; plat.receiveShadow = true;
    s.add(plat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.66, 0.025, 8, 96), new THREE.MeshBasicMaterial({ color: 0xff2e88 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.045;
    s.add(ring);
    this.ring = ring;
    // stüdyo: yatay LED bantlar, dikey ışık panelleri, tavan softbox, arka logo
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x00d4ff });
    const ledMat2 = new THREE.MeshBasicMaterial({ color: 0xff2e88 });
    for (let i = 0; i < 2; i++) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(13.9, 13.9, 0.06, 96, 1, true, Math.PI * 0.55, Math.PI * 0.9), i ? ledMat : ledMat2);
      band.material = band.material.clone(); band.material.side = THREE.BackSide;
      band.position.y = i ? 0.35 : 4.2; s.add(band);
    }
    const panelMat = new THREE.MeshBasicMaterial({ color: 0xdfe8ff });
    for (let i = 0; i < 6; i++) {
      const a = Math.PI + (i / 5 - 0.5) * Math.PI * 0.9;
      const pnl = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 3.2), panelMat);
      pnl.position.set(Math.sin(a) * 13.8, 2.2, Math.cos(a) * 13.8); pnl.lookAt(0, 2.2, 0); s.add(pnl);
    }
    const soft = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.4), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    soft.rotation.x = Math.PI / 2; soft.position.y = 6.2; s.add(soft);
    const softFrame = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.2, 3.8), new THREE.MeshStandardMaterial({ color: 0x202228, metalness: 0.6, roughness: 0.4 }));
    softFrame.position.y = 6.35; s.add(softFrame);
    {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 192; const g = c.getContext('2d');
      g.font = 'italic 900 124px Orbitron, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const gr = g.createLinearGradient(160, 0, 860, 0); gr.addColorStop(0, '#ff2e88'); gr.addColorStop(1, '#00d4ff');
      g.fillStyle = gr; g.fillText('APEX RACING', 512, 100);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(12, 2.25), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.55, depthWrite: false }));
      logo.position.set(0, 5.6, -13.7); s.add(logo);
      document.fonts && document.fonts.ready.then(() => { g.clearRect(0, 0, 1024, 192); g.fillStyle = gr; g.fillText('APEX RACING', 512, 100); t.needsUpdate = true; });
    }
    const ceil = new THREE.Mesh(new THREE.TorusGeometry(5, 0.05, 8, 80), new THREE.MeshBasicMaterial({ color: 0x9aa4b4 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = 6;
    s.add(ceil);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 10, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x0c0e14, roughness: 0.85, side: THREE.BackSide }));
    wall.position.y = 5;
    s.add(wall);

    const key = new THREE.SpotLight(0xffffff, 140, 30, 0.55, 0.5, 1.5);
    key.position.set(4, 8, 5); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0002;
    s.add(key); s.add(key.target);
    const rim1 = new THREE.SpotLight(0xff2e88, 30, 25, 0.6, 0.6, 1.5); rim1.position.set(-6, 3, -5); s.add(rim1); s.add(rim1.target);
    const rim2 = new THREE.SpotLight(0x00d4ff, 30, 25, 0.6, 0.6, 1.5); rim2.position.set(6, 3, -5); s.add(rim2); s.add(rim2.target);
    s.add(new THREE.HemisphereLight(0x8090b0, 0x101014, 0.4));

    this.turntable = new THREE.Group();
    s.add(this.turntable);
    this.car = null;
    this.yaw = 0.6; this.pitch = 0.18; this.dist = 8.2; this.auto = true;
    this.target = new THREE.Vector3(0, 0.6, 0);
    this.focusT = { yaw: null, pitch: 0.18, dist: 8.2, y: 0.6 };
    this.t = 0; this.shift = 0; this.shiftT = 0;
    this.bindPointer();
  }

  bindPointer() {
    const el = this.gfx.renderer.domElement;
    let drag = false, lx = 0, ly = 0;
    el.addEventListener('pointerdown', (e) => { if (!this.active) return; drag = true; lx = e.clientX; ly = e.clientY; this.auto = false; this.focusT.yaw = null; });
    window.addEventListener('pointerup', () => { drag = false; });
    window.addEventListener('pointermove', (e) => {
      if (!drag || !this.active) return;
      this.yaw -= (e.clientX - lx) * 0.006; this.pitch = Math.max(0.02, Math.min(0.9, this.pitch + (e.clientY - ly) * 0.004));
      this.focusT.pitch = this.pitch;
      lx = e.clientX; ly = e.clientY;
    });
    el.addEventListener('wheel', (e) => { if (!this.active) return; this.focusT.dist = Math.max(4, Math.min(14, this.focusT.dist + e.deltaY * 0.004)); }, { passive: true });
  }

  setCar(car, cs) {
    if (this.car) { this.turntable.remove(this.car.root); this.car.dispose(); }
    this.car = buildCar(car, cs);
    this.car.root.position.y = car.cgH + this.car.lowered;
    if (this.car.groundNeon) this.car.groundNeon();
    this.car.root.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    this.car.setLights(false);
    this.turntable.add(this.car.root);
    this.carDef = car;
  }

  focus(where) {
    const f = this.focusT;
    const map = {
      front: { yaw: 0.35, pitch: 0.2, dist: 6.2, y: 0.6 },
      rear: { yaw: Math.PI - 0.4, pitch: 0.2, dist: 6.2, y: 0.7 },
      wheel: { yaw: 1.25, pitch: 0.08, dist: 4.6, y: 0.4 },
      side: { yaw: Math.PI / 2, pitch: 0.15, dist: 7.5, y: 0.6 },
      top: { yaw: 0.8, pitch: 0.55, dist: 8, y: 0.5 },
      default: { yaw: null, pitch: 0.18, dist: 8.2, y: 0.6 },
      menu: { yaw: null, pitch: 0.14, dist: 10.8, y: 0.95 },
    };
    const m = map[where] || map.default;
    Object.assign(f, m);
    this.auto = m.yaw == null;
  }

  update(dt) {
    this.t += dt;
    this.gfx.renderer.toneMappingExposure = 0.78;
    const f = this.focusT;
    if (this.auto) this.yaw += dt * 0.18;
    else if (f.yaw != null) {
      let d = f.yaw - (this.yaw % (Math.PI * 2));
      while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      this.yaw += d * Math.min(1, dt * 3);
    }
    this.pitch += (f.pitch - this.pitch) * Math.min(1, dt * 3);
    this.dist += (f.dist - this.dist) * Math.min(1, dt * 3);
    this.target.y += (f.y - this.target.y) * Math.min(1, dt * 3);
    const c = this.camera;
    const aspect = innerWidth / innerHeight;
    const fit = aspect < 1 ? 1.6 / aspect : 1;
    c.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist * fit, this.target.y + Math.sin(this.pitch) * this.dist * fit, Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist * fit);
    c.lookAt(this.target);
    // menüde aracı sağa kaydır (sol tarafta menü var)
    this.shift += (this.shiftT - this.shift) * Math.min(1, dt * 4);
    const W = innerWidth, H = innerHeight;
    if (Math.abs(this.shift) > 0.002 && aspect >= 1.1) c.setViewOffset(W, H, -W * 0.17 * this.shift, H * 0.03 * this.shift, W, H);
    else if (c.view && c.view.enabled) c.clearViewOffset();
    this.ring.material.color.setHSL((0.92 + Math.sin(this.t * 0.5) * 0.08) % 1, 1, 0.55);
    if (this.car) this.car.syncSimple(Math.sin(this.t * 0.7) * 0.25, 0.5, dt);
  }
}
