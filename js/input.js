// ============================================================
//  APEX DRIFT — klavye + gamepad girişi
// ============================================================
const keys = new Set();
const pressed = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code) && document.getElementById('hud') && !document.getElementById('hud').classList.contains('hidden') || (e.code === 'Tab' && document.getElementById('replayBar'))) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

export function down(...codes) { return codes.some(c => keys.has(c)); }
export function hit(code) { if (pressed.has(code)) { pressed.delete(code); return true; } return false; }
export function clearHits() { pressed.clear(); }

// ---------- dokunmatik
// analog: kaydırma/eğim direksiyonu (steer -1..1); autoGas: otomatik gaz (fren basılı değilken)
export const touch = { left: 0, right: 0, gas: 0, brake: 0, hb: 0, nitro: 0, taps: new Set(), active: false, analog: false, steer: 0, autoGas: false, steerRate: 9 };
export function isTouch() { return ('ontouchstart' in window) || navigator.maxTouchPoints > 0; }
export function bindTouch(root) {
  if (!root) return;
  const set = (el, v) => {
    const k = el.dataset.k;
    if (['pause', 'cam', 'reset', 'rewind', 'autopilot'].includes(k)) { if (v) touch.taps.add(k); }
    else touch[k] = v;
    el.classList.toggle('on', !!v);
  };
  for (const el of root.querySelectorAll('[data-k]')) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); touch.active = true; el.setPointerCapture && el.setPointerCapture(e.pointerId); set(el, 1); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => set(el, 0));
  }
}

let padPrev = {};
function pad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) if (p && p.connected) return p;
  return null;
}
function padHit(p, i) {
  const v = p && p.buttons[i] && p.buttons[i].pressed;
  const was = padPrev[i];
  padPrev[i] = v;
  return v && !was;
}

export class Controller {
  constructor() { this.steer = 0; this.throttle = 0; this.brake = 0; this.tsteer = 0; }
  read(dt, sens = 1) {
    const out = { throttle: 0, brake: 0, steer: 0, handbrake: 0, nitro: false, shiftUp: false, shiftDown: false, analog: false, camera: false, reset: false, pause: false, look: false };
    const L = down('KeyA', 'ArrowLeft'), R = down('KeyD', 'ArrowRight');
    const target = (R ? 1 : 0) - (L ? 1 : 0);
    // klavye için yumuşatılmış direksiyon
    const rate = (target === 0 ? 7 : (Math.sign(target) !== Math.sign(this.steer) ? 10 : 5.4)) * sens;
    const d = target - this.steer;
    this.steer += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    out.steer = this.steer;
    const tUp = down('KeyW', 'ArrowUp') ? 1 : 0, bDn = down('KeyS', 'ArrowDown') ? 1 : 0;
    this.throttle += (tUp - this.throttle) * Math.min(1, dt * 10);
    this.brake += (bDn - this.brake) * Math.min(1, dt * 12);
    out.throttle = tUp ? Math.max(this.throttle, 0.5) : this.throttle * (this.throttle > 0.05 ? 1 : 0);
    out.brake = bDn ? Math.max(this.brake, 0.6) : 0;
    out.handbrake = down('Space') ? 1 : 0;
    out.nitro = down('ShiftLeft', 'ShiftRight', 'KeyN');
    out.shiftUp = hit('KeyE');
    out.shiftDown = hit('KeyQ');
    out.camera = hit('KeyC');
    out.reset = hit('KeyR');
    out.rewind = hit('KeyT') || hit('Backspace');
    out.pause = hit('Escape') || hit('KeyP');
    out.look = down('KeyB');
    out.horn = down('KeyH');
    out.lights = hit('KeyL');
    out.autopilot = hit('KeyO');

    if (touch.active) {
      if (touch.analog) {
        // kaydırma / eğim: hedefe hızlı ama yumuşak yaklaş
        const d2 = touch.steer - (this.tsteer || 0);
        this.tsteer = (this.tsteer || 0) + Math.sign(d2) * Math.min(Math.abs(d2), touch.steerRate * dt);
        if (target === 0) { out.steer = this.tsteer; out.analog = true; }
      } else {
        const tt = (touch.right ? 1 : 0) - (touch.left ? 1 : 0);
        if (tt !== 0 || target === 0) {
          const d2 = tt - this.tsteer;
          this.tsteer = (this.tsteer || 0) + Math.sign(d2) * Math.min(Math.abs(d2), (tt === 0 ? 7 : 4.6) * dt);
          if (tt !== 0 || Math.abs(this.tsteer) > 0.01) out.steer = this.tsteer;
        }
      }
      if (touch.gas || (touch.autoGas && !touch.brake)) out.throttle = 1;
      if (touch.brake) out.brake = 1;
      if (touch.hb) out.handbrake = 1;
      if (touch.nitro) out.nitro = true;
      if (touch.taps.has('pause')) out.pause = true;
      if (touch.taps.has('cam')) out.camera = true;
      if (touch.taps.has('reset')) out.reset = true;
      if (touch.taps.has('rewind')) out.rewind = true;
      if (touch.taps.has('autopilot')) out.autopilot = true;
      touch.taps.clear();
    }
    const p = pad();
    if (p) {
      const ax = p.axes[0] || 0;
      const dz = 0.12;
      if (Math.abs(ax) > dz) { out.steer = Math.sign(ax) * Math.pow((Math.abs(ax) - dz) / (1 - dz), 1.4); out.analog = true; this.steer = out.steer; }
      const rt = p.buttons[7] ? p.buttons[7].value : 0, lt = p.buttons[6] ? p.buttons[6].value : 0;
      if (rt > 0.05) out.throttle = Math.max(out.throttle, rt);
      if (lt > 0.05) out.brake = Math.max(out.brake, lt);
      if (p.buttons[0] && p.buttons[0].pressed) out.handbrake = 1;
      if ((p.buttons[2] && p.buttons[2].pressed) || (p.buttons[1] && p.buttons[1].pressed)) out.nitro = true;
      if (padHit(p, 5)) out.shiftUp = true;
      if (padHit(p, 4)) out.shiftDown = true;
      if (padHit(p, 3)) out.camera = true;
      if (padHit(p, 9)) out.pause = true;
      if (padHit(p, 8)) out.reset = true;
    }
    return out;
  }
}
