// ============================================================
//  APEX RACING — mobil arayüz ve dokunmatik sürüş
//  Telefonda kendine ait ana ekran, alt sekme çubuğu, sürüş pedalları,
//  üç direksiyon tipi (buton / kaydırma / eğim), titreşim ve tam ekran.
// ============================================================
import { touch } from './input.js';
import { Game } from './game.js';
import { sfx } from './audio.js';
import { CARS, MODES, carById, trackById, computeSpec, ratingOf, levelOf, medalCount } from './data.js';

const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const money = (n) => '₺' + Math.round(n).toLocaleString('tr-TR');
const UI_KEY = 'apexdrift.ui';
const IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const ICON = {
  home: '<path d="M3 11l9-7 9 7v9h-6v-6H9v6H3z"/>',
  flag: '<path d="M5 3h2v18H5zM8 4h12l-2.5 4.5L20 13H8zm2 2v2h2V6zm4 0v2h2V6zm-2 2v2h2V8zm-2 2v2h2v-2zm4 0v2h2v-2z"/>',
  cup: '<path d="M7 4h10v3a5 5 0 0 1-10 0V4zm-3 1h3v2a3 3 0 0 1-3-2zm16 0h-3v2a3 3 0 0 0 3-2zM10 13h4v3h3v3H7v-3h3z"/>',
  garage: '<path d="M3 10l9-6 9 6v10h-4v-7H7v7H3V10zm6 5h6v1H9zm0 2h6v1H9z"/>',
  people: '<path d="M8 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm8 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM2 19c0-3 3-5 6-5s6 2 6 5H2zm12 0c0-1.6-.6-3-1.7-4 .9-.6 2.2-1 3.7-1 3 0 6 2 6 5h-8z"/>',
  gear: '<path d="M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM10.5 2h3l.5 2.6 2 .9 2.2-1.5 2.1 2.1-1.5 2.2.9 2 2.6.5v3l-2.6.5-.9 2 1.5 2.2-2.1 2.1-2.2-1.5-2 .9-.5 2.6h-3l-.5-2.6-2-.9-2.2 1.5-2.1-2.1 1.5-2.2-.9-2L2 13.5v-3l2.6-.5.9-2L4 5.8l2.1-2.1 2.2 1.5 2-.9z"/>',
  full: '<path d="M4 4h6v2H6v4H4zm10 0h6v6h-2V6h-4zM4 14h2v4h4v2H4zm14 0h2v6h-6v-2h4z"/>',
  next: '<path d="M5 5l9 7-9 7zm10 0h3v14h-3z"/>',
  note: '<path d="M9 3l11-2v14.5a3.5 3.5 0 1 1-2-3.2V6.2L11 7.5v10a3.5 3.5 0 1 1-2-3.2z"/>',
  rewind: '<path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/>',
  cam: '<path d="M4 7h3l2-3h6l2 3h3v12H4zm8 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/>',
  pause: '<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>',
  left: '<path d="M15 4l-8 8 8 8 2-2-6-6 6-6z"/>',
  right: '<path d="M9 4l8 8-8 8-2-2 6-6-6-6z"/>',
  down: '<path d="M11 3h2v10l3.5-3.5 1.4 1.4L12 16.8l-5.9-5.9 1.4-1.4L11 13zM5 19h14v2H5z"/>',
  share: '<path d="M12 2l4 4-1.4 1.4L13 5.8V15h-2V5.8L9.4 7.4 8 6zM5 10h4v2H7v8h10v-8h-2v-2h4v12H5z"/>',
  phone: '<path d="M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm0 3v13h10V5z"/>',
};
const svg = (k, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

// telefon / tablet mi? (?mobile=1 ve ?desktop=1 ile ya da ayarlardan zorlanabilir)
export function wantMobile() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('mobile')) return true;
    if (q.has('desktop')) return false;
  } catch (e) { /* */ }
  let pref = null; try { pref = localStorage.getItem(UI_KEY); } catch (e) { /* */ }
  if (pref === 'mobile') return true;
  if (pref === 'desktop') return false;
  const coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  const small = Math.min(screen.width || 9999, screen.height || 9999) <= 820;
  const ua = /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent) || (IOS && navigator.maxTouchPoints > 1);
  return (coarse && small) || ua;
}

// ------------------------------------------------------------
export function initMobile(app) {
  initPWA();
  const mobile = wantMobile();
  patchSettings(app, mobile);
  if (!mobile) return;
  document.body.classList.add('m');
  document.body.dataset.scr = app.screen || 'loading';
  buildHome(app);
  buildTabs(app);
  buildRotate();
  buildControls(app);
  touch.active = true;
  syncTouch(app);

  // ekran geçişleri: masaüstü menüsü yerine mobil ana ekran + alt sekmeler
  const show = app.showScreen.bind(app);
  app.showScreen = (id) => {
    show(id);
    document.body.dataset.scr = id || '';
    for (const b of document.querySelectorAll('#mTabs [data-go]')) b.classList.toggle('on', b.dataset.go === id);
    if (app.showroom) app.showroom.shiftT = id === 'menu' ? 0.55 : id === 'garage' ? -0.75 : 0;
  };
  const menu = app.renderMenu.bind(app);
  app.renderMenu = () => { menu(); renderHome(app); };
  const applyS = app.applySettings.bind(app);
  app.applySettings = () => { applyS(); syncTouch(app); };
  const start = app.startGame.bind(app);
  app.startGame = (cfg) => { syncTouch(app); goFull(); start(cfg); };

  // titreşim: çarpışma ve duvar temasında (gamepad titreşimiyle aynı kanca)
  const rumble = Game.prototype.rumble;
  Game.prototype.rumble = function (s, d) {
    rumble.call(this, s, d);
    if (app.save.settings.mHaptics) buzz(Math.round(12 + Math.min(1, s) * d * 700));
  };
  // müzik: şarkı adı
  app.music.onSong = (name) => { const el = $('mhSong'); if (el) { el.textContent = name; el.parentElement.classList.remove('pop'); void el.offsetWidth; el.parentElement.classList.add('pop'); } };
  // ilk dokunuşta tam ekran + yatay kilit (destekleyen tarayıcılarda)
  document.addEventListener('pointerdown', () => goFull(), { once: true, capture: true });
}

function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* */ } }
function goFull() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) return;
  try {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return;
    const p = req.call(el, { navigationUI: 'hide' });
    const lock = () => { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch (e) { /* */ } };
    if (p && p.then) p.then(lock).catch(() => {}); else lock();
  } catch (e) { /* */ }
}
function toggleFull() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) { try { (d.exitFullscreen || d.webkitExitFullscreen).call(d); } catch (e) { /* */ } }
  else goFull();
}

// ------------------------------------------------------------
//  ANA EKRAN
// ------------------------------------------------------------
function buildHome(app) {
  const el = h('div', { id: 'mHome', class: 'mscreen' });
  el.innerHTML = `
    <div class="mh-top">
      <button class="mh-pilot" id="mhPilot"><span class="mh-av" id="mhAv">P</span><span class="mh-pb"><b id="mhName">PİLOT</b><small id="mhLvl">SEVİYE 1</small><i class="mh-xp"><u id="mhXp"></u></i></span></button>
      <div class="mh-logo"><span>APEX</span><b>RACING</b></div>
      <div class="mh-chips">
        <span class="mh-chip">${svg('cup')}<b id="mhMed">0</b></span>
        <span class="mh-chip gold"><b id="mhMoney">₺0</b></span>
        <button class="mh-inst hidden" id="mhInst">${svg('down')}<span>YÜKLE</span></button>
        <button class="mh-ic" id="mhShare" aria-label="Paylaş">${svg('share')}</button>
        <button class="mh-ic" id="mhAcct" aria-label="Hesap"></button>
        <button class="mh-ic" id="mhFs" aria-label="Tam ekran">${svg('full')}</button>
      </div>
    </div>
    <div class="mh-car">
      <div class="mh-cls" id="mhCls"></div>
      <h2 class="mh-name" id="mhCar">—</h2>
      <div class="mh-bars" id="mhBars"></div>
      <div class="mh-nav"><button id="mhPrev" aria-label="Önceki araç">${svg('left')}</button><span id="mhIdx">1 / 1</span><button id="mhNext" aria-label="Sonraki araç">${svg('right')}</button></div>
    </div>
    <div class="mh-np"><span class="mh-eq"><i></i><i></i><i></i></span><span id="mhSong">—</span><button id="mhSkip" aria-label="Sonraki şarkı">${svg('next')}</button></div>
    <div class="mh-right">
      <button class="mh-ev" id="mhEv"></button>
      <button class="mh-go" id="mhGo"><span class="mh-go-k">HEMEN YARIŞ</span><span class="mh-go-s" id="mhGoSub"></span><span class="mh-go-i">${svg('right')}</span></button>
    </div>`;
  document.body.append(el);
  $('mhGo').addEventListener('click', () => app.startGame({ ...app.raceCfg }));
  $('mhPrev').addEventListener('click', () => app.cycleCar(-1));
  $('mhNext').addEventListener('click', () => app.cycleCar(1));
  $('mhFs').addEventListener('click', toggleFull);
  $('mhInst').addEventListener('click', install);
  $('mhShare').addEventListener('click', openShare);
  syncInst();
  $('mhAcct').addEventListener('click', () => app.openAccount());
  $('mhSkip').addEventListener('click', (e) => { e.stopPropagation(); app.music.skip(); if (!app.music.on && app.save.settings.music > 0) app.music.start(); });
  $('mhPilot').addEventListener('click', () => {
    if (app.acc.user) { app.openAccount(); return; }
    const n = prompt('Pilot adın', app.save.name || '');
    if (n && n.trim()) { app.save.name = n.trim().slice(0, 16); app.persist(); const i = $('mName'); if (i) i.value = app.save.name; renderHome(app); }
  });
}

function renderHome(app) {
  if (!$('mHome')) return;
  const S = app.save, car = carById(S.selected), spec = computeSpec(car, S.cars[car.id]), r = ratingOf(spec);
  const L = levelOf(S.xp || 0);
  $('mhAv').textContent = (S.name || 'P').trim().charAt(0).toLocaleUpperCase('tr-TR') || 'P';
  $('mhName').textContent = (S.name || 'PİLOT').toLocaleUpperCase('tr-TR');
  $('mhLvl').textContent = 'SEVİYE ' + L.lvl;
  $('mhXp').style.width = (L.cur / L.need * 100).toFixed(1) + '%';
  $('mhMed').textContent = medalCount(S);
  $('mhMoney').textContent = money(S.money);
  $('mhAcct').innerHTML = app.acc.user ? '<span class="mh-acc in">●</span>' : '<span class="mh-acc">GİRİŞ</span>';
  $('mhCls').textContent = car.cls + ' · ' + car.drive;
  $('mhCar').textContent = car.name;
  const bars = $('mhBars'); bars.innerHTML = '';
  for (const [l, k] of [['GÜÇ', 'power'], ['HIZ', 'speed'], ['İVME', 'accel'], ['TUTUŞ', 'grip']]) {
    const v = Math.max(0.04, Math.min(1, r[k]));
    bars.append(h('div', { class: 'mh-bar' }, h('span', {}, l), h('i', {}, h('u', { style: `width:${(v * 100).toFixed(0)}%` })), h('em', {}, (v * 10).toFixed(1))));
  }
  bars.append(h('div', { class: 'mh-spec' }, h('b', {}, Math.round(spec.hp * (1 + spec.boost * 0.8)) + ' hp'), h("b", {}, (r.top >= 999 ? "∞" : Math.round(r.top)) + " km/s")));
  const owned = CARS.filter(c => S.ownedCars[c.id]);
  const idx = owned.findIndex(c => c.id === car.id);
  $('mhIdx').textContent = `${idx + 1} / ${owned.length}`;
  $('mhPrev').disabled = $('mhNext').disabled = owned.length < 2;
  const cfg = app.raceCfg, tr = trackById(cfg.trackId);
  $('mhGoSub').textContent = `${tr.name} · ${MODES[cfg.mode] ? MODES[cfg.mode].name : 'Yarış'}${cfg.mode === 'race' ? ' · ' + cfg.opponents + ' rakip' : ''}`;
  const ev = app.nextCareerEvent(), box = $('mhEv');
  box.innerHTML = '';
  if (ev) {
    box.append(h('span', { class: 'mh-ev-t' }, 'KARİYER'), h('span', { class: 'mh-ev-b' }, h('b', {}, ev.name), h('small', {}, `${trackById(ev.track).name} · Ödül ${money(ev.reward)}`)));
    box.onclick = () => app.startCareer(ev.id);
    box.classList.remove('hidden');
  } else box.classList.add('hidden');
  $('mhSong').textContent = app.music.songName || '—';
}

// ------------------------------------------------------------
//  ALT SEKME ÇUBUĞU + DÖNDÜR UYARISI
// ------------------------------------------------------------
function buildTabs() {
  const tabs = [['menu', 'home', 'ANA EKRAN'], ['play', 'flag', 'YARIŞ KUR'], ['career', 'cup', 'KARİYER'], ['garage', 'garage', 'GARAJ'], ['mp', 'people', 'ONLINE'], ['settings', 'gear', 'AYARLAR']];
  const nav = h('nav', { id: 'mTabs' });
  for (const [go, ic, l] of tabs) nav.append(h('button', { 'data-go': go, html: svg(ic) + `<span>${l}</span>` }));
  document.body.append(nav);
}
function buildRotate() {
  const el = h('div', { id: 'mRotate', html: `<div class="mr-ph">${svg('phone')}</div><b>TELEFONUNU YAN ÇEVİR</b><small>APEX RACING yatay ekranda oynanır</small>` });
  document.body.append(el);
}

// ------------------------------------------------------------
//  YARIŞ İÇİ KONTROLLER
// ------------------------------------------------------------
function buildControls(app) {
  const root = $('touch');
  if (!root) return;
  root.className = 'mtouch hidden';
  root.innerHTML = `
    <div class="mt-steer">
      <button data-k="left" class="mt-l" aria-label="Sola">${svg('left')}</button>
      <button data-k="right" class="mt-r" aria-label="Sağa">${svg('right')}</button>
    </div>
    <div class="mt-pad" id="mtPad"><div class="mt-rail"><i id="mtKnob"></i></div><span>SÜRÜKLE · DİREKSİYON</span></div>
    <div class="mt-tilt" id="mtTilt"><div class="mt-arc"><i id="mtTiltN"></i></div><span>EĞİM DİREKSİYONU</span></div>
    <div class="mt-ped">
      <button data-k="hb" class="mt-hb">EL FRENİ</button>
      <button data-k="nitro" class="mt-n">N<sub>2</sub>O</button>
      <button data-k="brake" class="mt-b"><span>FREN</span></button>
      <button data-k="gas" class="mt-g"><span>GAZ</span></button>
    </div>
    <div class="mt-top">
      <button data-k="rewind" aria-label="Geri sar">${svg('rewind')}</button>
      <button data-k="cam" aria-label="Kamera">${svg('cam')}</button>
      <button data-k="pause" aria-label="Duraklat">${svg('pause')}</button>
      <button data-k="autopilot" class="mt-ap" aria-label="Otopilot">AI</button>
    </div>`;
  // her pedal basışında kısa titreşim (dokunsal his)
  root.addEventListener('pointerdown', (e) => { if (e.target.closest('button') && app.save.settings.mHaptics) buzz(8); }, true);

  // kaydırma direksiyonu: parmağın indiği yer merkez olur ("yüzen" joystick)
  const pad = $('mtPad'), knob = $('mtKnob');
  let pid = null, x0 = 0;
  const R = () => 64 / Math.max(0.5, app.save.settings.mSens || 1);
  const setKnob = (v) => { knob.style.transform = `translateX(${(v * 82).toFixed(1)}px)`; };
  pad.addEventListener('pointerdown', (e) => {
    if (pid != null) return;
    e.preventDefault(); pid = e.pointerId; x0 = e.clientX; touch.active = true;
    try { pad.setPointerCapture(pid); } catch (er) { /* */ }
    pad.classList.add('on');
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    let dx = e.clientX - x0; const r = R();
    // sınırı aşınca merkez parmakla birlikte kayar → ters yöne anında tepki
    if (dx > r) { x0 = e.clientX - r; dx = r; } else if (dx < -r) { x0 = e.clientX + r; dx = -r; }
    const v = dx / r;
    touch.steer = Math.sign(v) * Math.pow(Math.abs(v), 1.15);
    setKnob(v);
  });
  const up = (e) => { if (e.pointerId !== pid) return; pid = null; touch.steer = 0; setKnob(0); pad.classList.remove('on'); };
  for (const ev of ['pointerup', 'pointercancel']) pad.addEventListener(ev, up);

  // eğim direksiyonu: yerçekiminin ekran yatay eksenindeki bileşeni
  const tiltN = $('mtTiltN');
  const onMotion = (e) => {
    const S = app.save.settings;
    if (S.mSteer !== 'tilt') return;
    const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
    let ang = 0;
    try { ang = (screen.orientation && screen.orientation.angle != null) ? screen.orientation.angle : (window.orientation || 0); } catch (er) { /* */ }
    ang = ((ang % 360) + 360) % 360;
    let sx = ang === 90 ? -a.y : ang === 270 ? a.y : ang === 180 ? -a.x : a.x;
    if (IOS) sx = -sx;
    if (S.mTiltInv) sx = -sx;
    let v = -sx / (4.9 / Math.max(0.5, S.mSens || 1));
    const dz = 0.05;
    v = Math.abs(v) < dz ? 0 : Math.sign(v) * (Math.abs(v) - dz) / (1 - dz);
    v = Math.max(-1, Math.min(1, v));
    touch.steer = v;
    if (tiltN) tiltN.style.transform = `rotate(${(v * 60).toFixed(1)}deg)`;
  };
  window.addEventListener('devicemotion', onMotion);
}

function syncTouch(app) {
  const S = app.save.settings, root = $('touch');
  const mode = S.mSteer || 'buttons';
  touch.analog = mode !== 'buttons';
  touch.autoGas = !!S.mAutoGas;
  touch.steerRate = (mode === 'tilt' ? 8 : 11) * (S.mSens || 1);
  if (mode === 'buttons') touch.steer = 0;
  if (root) { root.dataset.steer = mode; root.classList.toggle('auto', !!S.mAutoGas); }
}

async function askMotion() {
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const r = await DeviceMotionEvent.requestPermission();
      return r === 'granted';
    }
  } catch (e) { return false; }
  return typeof DeviceMotionEvent !== 'undefined';
}

// ------------------------------------------------------------
//  AYARLAR: mobil kontroller + arayüz seçimi
// ------------------------------------------------------------
function patchSettings(app, mobile) {
  const render = app.renderSettings.bind(app);
  app.renderSettings = () => {
    render();
    const w = $('setWrap'); if (!w) return;
    const S = app.save.settings;
    const apply = () => { app.persist(); app.applySettings(); };
    const row = (label, sub, ctl) => h('div', { class: 'set-row' }, h('label', {}, label, sub ? h('small', {}, sub) : null), h('div', { class: 'ctl' }, ctl));
    const toggle = (key) => h('button', { class: 'toggle' + (S[key] ? ' on' : ''), onclick: (e) => { S[key] = !S[key]; e.currentTarget.classList.toggle('on', S[key]); apply(); if (key === 'mHaptics' && S[key]) buzz(30); } });
    let pref = 'auto'; try { pref = localStorage.getItem(UI_KEY) || 'auto'; } catch (e) { /* */ }
    const uiSeg = h('div', { class: 'seg', style: 'flex:1' });
    for (const [v, l] of [['auto', 'Otomatik'], ['mobile', 'Mobil'], ['desktop', 'Masaüstü']]) uiSeg.append(h('button', { class: pref === v ? 'on' : '', onclick: () => {
      try { if (v === 'auto') localStorage.removeItem(UI_KEY); else localStorage.setItem(UI_KEY, v); } catch (e) { /* */ }
      const url = new URL(location.href); url.searchParams.delete('mobile'); url.searchParams.delete('desktop'); location.replace(url.toString());
    } }, l));
    const uiRow = row('Arayüz', 'Telefon için özel mobil arayüz ya da masaüstü arayüzü (sayfa yenilenir)', uiSeg);
    if (!mobile) { w.append(h('div', { class: 'set-sec' }, h('h3', {}, 'ARAYÜZ'), uiRow)); return; }
    const steer = h('div', { class: 'seg', style: 'flex:1' });
    for (const [v, l] of [['buttons', 'Butonlar'], ['slide', 'Kaydırma'], ['tilt', 'Eğim']]) steer.append(h('button', { class: S.mSteer === v ? 'on' : '', onclick: async () => {
      if (v === 'tilt' && !(await askMotion())) { alert('Hareket sensörüne izin verilmedi. Eğim direksiyonu için tarayıcı ayarlarından izin ver.'); return; }
      S.mSteer = v; apply(); app.renderSettings();
    } }, l));
    const sens = h('input', { type: 'range', min: 0.6, max: 1.6, step: 0.05, value: S.mSens || 1 });
    const so = h('output', {}, Math.round((S.mSens || 1) * 100) + '%');
    sens.addEventListener('input', () => { S.mSens = parseFloat(sens.value); so.textContent = Math.round(S.mSens * 100) + '%'; });
    sens.addEventListener('change', apply);
    const sec = h('div', { class: 'set-sec m-sec' }, h('h3', {}, 'MOBİL KONTROLLER'),
      row('Direksiyon', 'Butonlar: sol/sağ tuşlar · Kaydırma: sol yarıda parmağını sürükle · Eğim: telefonu direksiyon gibi çevir', steer),
      row('Otomatik gaz', 'Gaz sürekli basılı; sadece fren ve direksiyonla sür', toggle('mAutoGas')),
      row('Direksiyon hassasiyeti', 'Kaydırma ve eğim için', [sens, so]),
      S.mSteer === 'tilt' ? row('Eğimi ters çevir', 'Direksiyon ters yöne dönüyorsa aç', toggle('mTiltInv')) : null,
      row('Titreşim', 'Çarpışma, duvar ve pedallarda titreşim (Android)', toggle('mHaptics')),
      uiRow,
    );
    w.prepend(sec);
  };
}

// ------------------------------------------------------------
//  UYGULAMA OLARAK YÜKLEME (PWA): ana ekran simgesi, tam ekran, çevrimdışı açılış
// ------------------------------------------------------------
let installEvt = null;
// başka bir sitenin çerçevesinde (itch.io, Claude) çalışırken uygulama kurulumu / service worker yok
const embedded = (() => { try { return window.top !== window; } catch (e) { return true; } })();
const inClaude = () => embedded || !!(window.claude && typeof window.claude.use === 'function');
const standalone = () => { try { return matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true; } catch (e) { return false; } };
function initPWA() {
  if (inClaude()) return;
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const reg = () => navigator.serviceWorker.register('./sw.js').catch(() => {});
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; syncInst(); });
  window.addEventListener('appinstalled', () => { installEvt = null; syncInst(); });
}
function syncInst() {
  const b = $('mhInst'); if (!b) return;
  const show = !inClaude() && !standalone() && (!!installEvt || IOS);
  b.classList.toggle('hidden', !show);
}
// ---- paylaş: sabit oyun adresi (GitHub Pages) + QR kod; telefonda sistemin paylaş menüsü açılır
export const GAME_URL = 'https://mussune-arch.github.io/Apex-racing/';
const QR_PNG = 'data:image/png;base64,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';
export async function openShare() {
  const text = 'APEX RACING — tarayıcıda oynanan 3D yarış oyunu. İndirmeden aç, ana ekrana ekle, oyna!';
  const ov = h('div', { class: 'overlay', id: 'shareDlg' });
  const close = () => ov.remove();
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  const linkI = h('input', { class: 'text-input share-link', value: GAME_URL, readonly: 'readonly' });
  linkI.addEventListener('focus', () => linkI.select());
  const copy = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(GAME_URL); ok = true; } catch (e) { try { linkI.select(); ok = document.execCommand('copy'); } catch (e2) { ok = false; } }
    cbtn.textContent = ok ? '✓ KOPYALANDI' : 'Linki basılı tutup kopyala';
  };
  const cbtn = h('button', { class: 'mini', onclick: copy }, 'KOPYALA');
  const wa = h('a', { class: 'share-app wa', href: 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + GAME_URL), target: '_blank', rel: 'noopener' }, 'WhatsApp');
  const tg = h('a', { class: 'share-app tg', href: 'https://t.me/share/url?url=' + encodeURIComponent(GAME_URL) + '&text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener' }, 'Telegram');
  const kids = [h('h2', {}, 'OYUNU PAYLAŞ'),
    h('div', { class: 'share-body' },
      h('img', { class: 'share-qr', src: QR_PNG, alt: 'Oyunun QR kodu' }),
      h('div', { class: 'share-side' },
        h('p', { class: 'muted' }, 'Telefon kamerasıyla QR kodu okut ya da linki gönder. Açan kişi indirmeden oynar; "Ana ekrana ekle" ile uygulama gibi kurulur ve güncellemeler kendiliğinden gelir.'),
        h('div', { class: 'share-row' }, linkI, cbtn),
        h('div', { class: 'share-row' }, wa, tg)))];
  if (navigator.share) kids.push(h('button', { class: 'cta', onclick: async () => { try { await navigator.share({ title: 'APEX RACING', text, url: GAME_URL }); close(); } catch (e) { /* vazgeçildi */ } } }, 'PAYLAŞ…'));
  kids.push(h('button', { class: 'cta ghost', onclick: close }, 'KAPAT'));
  ov.append(h('div', { class: 'glass dialog share-dlg' }, ...kids));
  document.body.append(ov);
}

async function install() {
  if (installEvt) {
    try { installEvt.prompt(); await installEvt.userChoice; } catch (e) { /* */ }
    installEvt = null; syncInst(); return;
  }
  // iPhone / iPad: Safari'de paylaş menüsünden eklenir
  const ov = h('div', { class: 'overlay', id: 'mInstDlg' });
  const close = () => ov.remove();
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  ov.append(h('div', { class: 'glass dialog inst-dlg' },
    h('h2', {}, 'ANA EKRANA EKLE'),
    h('ol', { class: 'inst-steps' },
      h('li', { html: `Safari'nin altındaki <b>Paylaş</b> düğmesine dokun ${svg('share', 'inst-ic')}` }),
      h('li', { html: 'Listeyi kaydırıp <b>Ana Ekrana Ekle</b>\'yi seç' }),
      h('li', { html: 'Sağ üstte <b>Ekle</b>\'ye dokun, APEX simgesi ana ekranına gelir' })),
    h('p', { class: 'muted' }, 'Not: iPhone\'da bu adım sadece Safari\'de var. Chrome kullanıyorsan linki Safari\'de aç.'),
    h('button', { class: 'cta', onclick: close }, 'TAMAM')));
  document.body.append(ov);
}
