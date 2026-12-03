// ============================================================
//  APEX DRIFT — uygulama, menüler ve arayüz
// ============================================================
import * as THREE from 'three';
import { Graphics, QUALITY } from './graphics.js';
import { Showroom } from './garage.js';
import { Game, playerAssist } from './game.js';
import { Net, RoomNet } from './net.js';
import { Track } from './track.js';
import { Vehicle } from './physics.js';
import { initAudio, setVolumes, sfx, setGamePaused } from './audio.js';
import { LIVERIES } from './carModel.js';
import { Music } from './music.js';
import { loadCarKits, carKit } from './carKit.js';
import { fmtTime } from './hud.js';
import { clearHits, hit, bindTouch } from './input.js';
import { Accounts } from './account.js';
import { initMobile, openShare } from './mobile.js';
import {
  CARS, PARTS, PART_ORDER, TUNE, TRACKS, MODES, PAINT_PRESETS, FINISHES, RIMS,
  loadSave, writeSave, setSaveSlot, carById, trackById, computeSpec, ratingOf, defaultTune,
  CAREER, careerEvent, medalCount, levelOf, MEDAL, TUNE_PRESETS, torqueShape, ACHIEVEMENTS, applyKitDims, redeemCode, carVisible,
} from './data.js';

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
function toast(text, cls = '') { const t = h('div', { class: 'toast ' + cls }, text); $('toasts').append(t); setTimeout(() => t.remove(), 3100); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

class App {
  constructor() {
    this.inClaude = !!(window.claude && typeof window.claude.use === 'function');
    this.roomReady = !this.inClaude;
    this.roomP = this.inClaude ? Promise.resolve(window.claude.use('room')).catch(() => null) : Promise.resolve(null);
    this.roomP.then(r => { this.room = r; this.roomReady = true; if (this.screen === 'mp') this.renderMp(); });
    // davet linki: ...#lobi=KOD → açılışta lobiye otomatik katıl (kendi sunucunda barındırılan sürüm)
    const hm = /lobi=([A-Za-z2-9]{5})/.exec(location.hash || '');
    this.autoJoin = hm ? hm[1].toUpperCase() : null;
    // hesap: giriş yapılmışsa ilerleme o hesaptan yüklenir
    this.acc = new Accounts();
    setSaveSlot(this.acc.slot());
    this.save = loadSave();
    if (this.acc.user) { this.save.name = this.acc.name; }
    this.gfx = new Graphics($('gl'));
    this.gfx.apply(this.save.settings);
    this.showroom = new Showroom(this.gfx);
    this.game = null;
    this.music = new Music();
    this.music.vol = this.save.settings.music;
    this.screen = 'loading';
    this.prevScreen = 'menu';
    this.net = null;
    this.raceCfg = { mode: 'race', trackId: 'monaco', laps: 3, opponents: 5, difficulty: 'normal', tod: 'day', weather: 'clear' };
    this.garageTab = 'cars';
    this.preview = null; // garajda önizlenen araba
    this.last = performance.now();
    this.loop = this.loop.bind(this);
    this.bindStatic();
    initMobile(this);
    bindTouch(document.getElementById('touch'));
    this.refreshShowroom();
    this.gfx.setView(this.showroom.scene, this.showroom.camera);
    this.showroom.active = true;
    requestAnimationFrame(this.loop);
  }

  persist() { writeSave(this.save); }

  // ------------------------------------------------------------
  bindStatic() {
    document.addEventListener('pointerdown', () => { initAudio(); setVolumes(this.save.settings); if (!this.game && this.save.settings.music > 0) this.music.start(); }, { once: false });
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) sfx(b.dataset.go === 'back' || /GERİ|←/.test(b.textContent.slice(0, 6)) ? 'back' : 'click');
      const go = e.target.closest('[data-go]');
      if (go) this.go(go.dataset.go);
    });
    document.addEventListener('mouseover', (e) => { const t = e.target.closest && e.target.closest('.mbtn, .hero-cta, .cta, .card, .lob-row'); if (t && t !== this._hov) { this._hov = t; sfx('hover'); } else if (!t) this._hov = null; });
    $('mQuick').addEventListener('click', () => this.startGame({ ...this.raceCfg }));
    $('mPrev').addEventListener('click', () => this.cycleCar(-1));
    $('mNext').addEventListener('click', () => this.cycleCar(1));
    $('mName').value = this.save.name;
    $('mName').addEventListener('change', () => { if (this.acc.user) { $('mName').value = this.save.name; return; } this.save.name = $('mName').value.trim().slice(0, 16) || this.save.name; $('mName').value = this.save.name; this.persist(); });
    $('mAcct').addEventListener('click', () => this.openAccount());
    $('mShare').addEventListener('click', () => { sfx('click'); openShare(); });
    $('acct').addEventListener('click', (e) => { if (e.target === $('acct')) this.closeAccount(); });
    this.renderAcctChip();
    $('startRace').addEventListener('click', () => this.startGame({ ...this.raceCfg }));
    for (const b of $('gTabs').querySelectorAll('button')) b.addEventListener('click', () => { this.garageTab = b.dataset.tab; this.renderGarage(); });
    $('pResume').addEventListener('click', () => this.togglePause(false));
    $('pRestart').addEventListener('click', () => { this.togglePause(false); if (this.game) this.game.restart(); });
    $('pSettings').addEventListener('click', () => { $('pause').classList.add('hidden'); this.prevScreen = 'pause'; this.showScreen('settings'); });
    $('pPhoto').addEventListener('click', () => { if (!this.game) return; $('pause').classList.add('hidden'); this.game.startPhoto(); });
    $('pQuit').addEventListener('click', () => { this.togglePause(false); this.endGame(); if (this.net) this.leaveMp(); this.go('menu'); });
    // çok oyunculu
    $('mpHost').addEventListener('click', () => this.mpHost());
    $('mpJoin').addEventListener('click', () => this.mpJoin());
    $('mpCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') this.mpJoin(); });
    $('mpBack').addEventListener('click', () => { if (this.net) this.leaveMp(); this.go('menu'); });
    $('mpCopy').addEventListener('click', () => {
      const c = this.net && this.net.code; if (!c) return;
      // kendi sunucunda: tıklayınca direkt lobiye sokan davet linki; claude.ai'de sadece kod
      const link = this.net.kind === 'room' ? null : location.origin + location.pathname + '#lobi=' + c;
      const txt = link ? link : c;
      const ok = () => toast(link ? 'Davet linki kopyalandı — arkadaşına gönder!' : 'Oda kodu kopyalandı: ' + c, 'good');
      try { navigator.clipboard.writeText(txt).then(ok).catch(() => toast(link ? 'Davet linki: ' + link : 'Oda kodu: ' + c)); } catch (e) { toast('Oda kodu: ' + c); }
    });
    $('mpReady').addEventListener('click', () => { if (!this.net) return; const me = this.net.players.get(this.net.myId); this.net.updateMe({ ready: !(me && me.ready) }); });
    $('mpStart').addEventListener('click', () => {
      if (!this.net || !this.net.isHost) return;
      const notReady = [...this.net.players.values()].filter(p => !p.ready);
      if (notReady.length) { toast('Herkes hazır değil: ' + notReady.map(p => p.name).join(', '), 'bad'); return; }
      this.net.startRace();
    });
    $('mpMsg').addEventListener('keydown', (e) => { if (e.key === 'Enter' && this.net) { const t = $('mpMsg').value.trim(); if (t) this.net.sendChat(t); $('mpMsg').value = ''; } });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.game) {
        if (['play', 'garage', 'settings', 'help', 'career'].includes(this.screen)) this.go(this.screen === 'settings' ? 'back' : 'menu');
      }
    });
  }

  go(where) {
    if (where === 'back') { where = this.prevScreen || 'menu'; if (where === 'pause') { this.showScreen(null); $('pause').classList.remove('hidden'); this.applySettings(); return; } }
    if (where === 'settings') this.prevScreen = this.game ? 'pause' : this.screen;
    this.showScreen(where);
  }

  showScreen(id) {
    if (id && id !== this.screen) sfx('swoosh');
    for (const s of document.querySelectorAll('.screen')) s.classList.remove('show');
    this.screen = id;
    if (!id) return;
    $(id).classList.add('show');
    for (const m of document.querySelectorAll('[data-money]')) m.textContent = money(this.save.money);
    if (id === 'menu') { this.preview = null; this.refreshShowroom(); this.renderMenu(); this.showroom.focus('menu'); }
    if (this.showroom) this.showroom.shiftT = id === 'menu' ? 1 : 0;
    if (id === 'play') this.renderPlay();
    if (id === 'career') this.renderCareer();
    if (id === 'garage') { this.renderGarage(); }
    if (id === 'settings') this.renderSettings();
    if (id === 'help') this.renderAch();
    if (id === 'mp') this.renderMp();
    if (id !== 'garage' && this.preview) { this.preview = null; this.refreshShowroom(); }
  }

  refreshShowroom() {
    const id = this.preview || this.save.selected;
    const car = carById(id);
    this.showroom.setCar(car, this.save.cars[car.id]);
    this.showroom.car.root.position.y += 0.04;
  }

  // ------------------------------------------------------------
  // ------------------------------------------------------------
  //  HESAP
  // ------------------------------------------------------------
  renderAcctChip() {
    const u = this.acc.user, b = $('mAcct');
    b.textContent = u ? '👤 HESABIM' : 'GİRİŞ / KAYIT';
    b.classList.toggle('in', !!u);
    $('mName').readOnly = !!u;
    $('mName').title = u ? 'Hesap adı (hesap ekranından değiştirilemez)' : 'Pilot adı';
  }
  // ilerlemeyi aktif hesaba (ya da misafire) göre yeniden yükle
  switchSave() {
    setSaveSlot(this.acc.slot());
    this.save = loadSave();
    if (this.acc.user) { this.save.name = this.acc.name; }
    this.persist();
    this.gfx.apply(this.save.settings);
    this.music.vol = this.save.settings.music;
    setVolumes(this.save.settings);
    $('mName').value = this.save.name;
    this.preview = null;
    this.refreshShowroom();
    this.renderMenu();
    this.renderAcctChip();
  }
  closeAccount() { $('acct').classList.add('hidden'); }
  openAccount(tab) {
    const box = $('acctBox'); box.innerHTML = '';
    $('acct').classList.remove('hidden');
    const u = this.acc.user;
    const msg = h('div', { class: 'acct-msg' });
    const say = (t, bad) => { msg.textContent = t; msg.className = 'acct-msg ' + (bad ? 'bad' : 'good'); };
    const field = (label, type, ph) => { const i = h('input', { class: 'acct-in', type, placeholder: ph || '', autocomplete: type === 'password' ? 'current-password' : 'username', spellcheck: 'false' }); return [h('label', { class: 'acct-l' }, label, i), i]; };
    const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { say(e.message || String(e), true); sfx('error'); } btn.disabled = false; };
    box.append(h('button', { class: 'acct-x', onclick: () => this.closeAccount(), 'aria-label': 'Kapat' }, '✕'));
    if (u) {
      const S = this.save, L = levelOf(S.xp || 0);
      box.append(h('h2', {}, 'HESABIM'),
        h('div', { class: 'acct-head' }, h('div', { class: 'avatar' }, u.name.charAt(0).toLocaleUpperCase('tr-TR')), h('div', {}, h('b', {}, u.name), h('small', { class: 'muted' }, 'Üyelik: ' + new Date(u.created).toLocaleDateString('tr-TR')))),
        h('div', { class: 'acct-stats' },
          h('div', {}, h('span', {}, 'SEVİYE'), h('b', {}, String(L.lvl))), h('div', {}, h('span', {}, 'KREDİ'), h('b', {}, money(S.money))),
          h('div', {}, h('span', {}, 'YARIŞ'), h('b', {}, String(S.stats.races))), h('div', {}, h('span', {}, 'GALİBİYET'), h('b', {}, String(S.stats.wins))),
          h('div', {}, h('span', {}, 'ARAÇ'), h('b', {}, String(CARS.filter(c => S.ownedCars[c.id]).length))), h('div', {}, h('span', {}, 'MADALYA'), h('b', {}, String(medalCount(S))))),
        h('p', { class: 'muted acct-note' }, 'İlerlemen otomatik olarak bu hesaba kaydediliyor. Başka bir bilgisayarda ya da tarayıcıda oynamak için taşıma kodu oluştur, orada “Kod ile getir” ile aynı şifreyle aç.'));
      const codeBox = h('textarea', { class: 'acct-code hidden', readonly: true, rows: 4 });
      const bCode = h('button', { class: 'cta', onclick: () => busy(bCode, async () => { codeBox.value = await this.acc.exportCode(); codeBox.classList.remove('hidden'); codeBox.select(); try { await navigator.clipboard.writeText(codeBox.value); say('Taşıma kodu kopyalandı. Diğer cihazda “Kod ile getir”e yapıştır.'); } catch (e) { say('Kodu seçip kopyala.'); } sfx('buy'); }) }, '⇪ TAŞIMA KODU OLUŞTUR');
      const [lOld, iOld] = field('Mevcut şifre', 'password'), [lNew, iNew] = field('Yeni şifre', 'password');
      const passWrap = h('div', { class: 'acct-sub hidden' }, lOld, lNew, h('button', { class: 'cta alt', onclick: (e) => busy(e.currentTarget, async () => { await this.acc.changePass(iOld.value, iNew.value); iOld.value = iNew.value = ''; say('Şifre değiştirildi.'); passWrap.classList.add('hidden'); }) }, 'ŞİFREYİ KAYDET'));
      const [lDel, iDel] = field('Silmek için şifren', 'password');
      const delWrap = h('div', { class: 'acct-sub hidden' }, h('p', { class: 'muted' }, 'Hesap ve bu hesaptaki tüm ilerleme bu cihazdan silinir. Geri alınamaz.'), lDel, h('button', { class: 'cta danger', onclick: (e) => busy(e.currentTarget, async () => { await this.acc.remove(iDel.value); this.switchSave(); toast('Hesap silindi', 'bad'); this.openAccount(); }) }, 'HESABI KALICI OLARAK SİL'));
      box.append(bCode, codeBox,
        h('div', { class: 'row gap acct-row' },
          h('button', { class: 'cta alt', onclick: () => { passWrap.classList.toggle('hidden'); delWrap.classList.add('hidden'); } }, 'ŞİFRE DEĞİŞTİR'),
          h('button', { class: 'cta alt', onclick: () => { this.acc.logout(); this.switchSave(); sfx('back'); toast('Çıkış yapıldı — misafir olarak oynuyorsun'); this.openAccount(); } }, 'ÇIKIŞ YAP')),
        passWrap,
        h('button', { class: 'acct-link', onclick: () => { delWrap.classList.toggle('hidden'); passWrap.classList.add('hidden'); } }, 'Hesabı sil'), delWrap, msg);
      return;
    }
    tab = tab || (this.acc.list().length ? 'login' : 'register');
    const tabs = h('div', { class: 'acct-tabs' });
    for (const [k, n] of [['login', 'GİRİŞ YAP'], ['register', 'KAYIT OL'], ['import', 'KOD İLE GETİR']]) tabs.append(h('button', { class: tab === k ? 'on' : '', onclick: () => { sfx('click'); this.openAccount(k); } }, n));
    box.append(h('h2', {}, 'HESAP'), tabs);
    if (tab === 'login') {
      const [lN, iN] = field('Kullanıcı adı', 'text'), [lP, iP] = field('Şifre', 'password');
      const known = this.acc.list();
      if (known.length) box.append(h('div', { class: 'acct-known' }, h('small', { class: 'muted' }, 'Bu cihazdaki hesaplar:'), ...known.map(k => h('button', { class: 'mini', onclick: () => { iN.value = k.name; iP.focus(); } }, k.name))));
      const go = h('button', { class: 'cta', onclick: () => busy(go, async () => { const uu = await this.acc.login(iN.value, iP.value); this.switchSave(); sfx('levelup'); toast(`Hoş geldin, ${uu.name}!`, 'good'); this.closeAccount(); }) }, 'GİRİŞ YAP');
      iP.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
      box.append(lN, lP, go, msg);
      (known.length === 1 ? (iN.value = known[0].name, iP) : iN).focus();
    } else if (tab === 'register') {
      const [lN, iN] = field('Kullanıcı adı (3–16)', 'text'), [lP, iP] = field('Şifre (en az 4)', 'password'), [lP2, iP2] = field('Şifre tekrar', 'password');
      iN.value = /^Pilot\d+$/.test(this.save.name) ? '' : this.save.name;
      const guest = this.acc.guestSave();
      const hasProg = guest && ((guest.stats && guest.stats.races > 0) || (guest.xp || 0) > 0 || Object.keys(guest.ownedCars || {}).length > 1);
      const imp = h('input', { type: 'checkbox', checked: true });
      const go = h('button', { class: 'cta', onclick: () => busy(go, async () => {
        if (iP.value !== iP2.value) throw new Error('Şifreler aynı değil.');
        const uu = await this.acc.register(iN.value, iP.value, hasProg && imp.checked ? this.save : null);
        this.switchSave(); sfx('levelup'); toast(`Hesap oluşturuldu: ${uu.name}`, 'good'); this.closeAccount();
      }) }, 'HESAP OLUŞTUR');
      iP2.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
      box.append(lN, lP, lP2);
      if (hasProg) box.append(h('label', { class: 'acct-check' }, imp, ' Şu anki misafir ilerlememi (kredi, araçlar, kariyer) bu hesaba aktar'));
      box.append(go, h('p', { class: 'muted acct-note' }, 'Hesaplar bu tarayıcıda saklanır; şifren düz metin olarak tutulmaz. Başka cihaza geçerken “Hesabım → Taşıma kodu” kullan.'), msg);
      iN.focus();
    } else {
      const code = h('textarea', { class: 'acct-code', rows: 4, placeholder: 'APX1.… ile başlayan taşıma kodunu yapıştır' });
      const [lP, iP] = field('Hesabın şifresi', 'password');
      const go = h('button', { class: 'cta', onclick: () => busy(go, async () => { const r = await this.acc.importCode(code.value, iP.value); this.switchSave(); sfx('levelup'); toast(`${r.name} hesabı ${r.replaced ? 'güncellendi' : 'bu cihaza getirildi'}`, 'good'); this.closeAccount(); }) }, 'HESABI GETİR');
      box.append(code, lP, go, msg);
      code.focus();
    }
  }

  renderMenu() {
    const car = carById(this.save.selected);
    const spec = computeSpec(car, this.save.cars[car.id]);
    $('mMoney').textContent = money(this.save.money);
    const L = levelOf(this.save.xp || 0);
    $('mLvl').textContent = 'SEVİYE ' + L.lvl;
    $('mXp').textContent = `${L.cur.toLocaleString('tr-TR')} / ${L.need.toLocaleString('tr-TR')} XP`;
    $('mXpBar').style.width = (L.cur / L.need * 100) + '%';
    $('mMedals').textContent = medalCount(this.save);
    $('mAvatar').textContent = (this.save.name || 'P').trim().charAt(0).toLocaleUpperCase('tr-TR') || 'P';
    $('mCar').textContent = car.name;
    $('mCarCls').textContent = car.cls + ' · ' + car.drive;
    const r = ratingOf(spec);
    const bars = $('mBars'); bars.innerHTML = '';
    for (const [l, k] of [['Güç', 'power'], ['Azami hız', 'speed'], ['Hızlanma', 'accel'], ['Yol tutuş', 'grip']]) {
      const v = Math.max(0.03, Math.min(1, r[k]));
      bars.append(h('div', { class: 'mbar' }, h('span', {}, l), h('i', { style: `--v:${(v * 100).toFixed(0)}%` }), h('em', {}, (v * 10).toFixed(1))));
    }
    const st = this.save.stats;
    $('mStats').innerHTML = `<div><span>Güç</span> ${Math.round(spec.hp * (1 + spec.boost * 0.8))} hp</div><div><span>Azami</span> ${r.top >= 999 ? "∞" : Math.round(r.top)} km/s</div><div><span>Yarış</span> ${st.races}</div><div><span>Galibiyet</span> ${st.wins}</div>`;
    const owned = CARS.filter(c => this.save.ownedCars[c.id]);
    $('mPrev').disabled = $('mNext').disabled = owned.length < 2;
    const cfg = this.raceCfg, tr = trackById(cfg.trackId);
    $('mQuickSub').textContent = `${tr.name} · ${MODES[cfg.mode] ? MODES[cfg.mode].name : 'Yarış'}${cfg.mode === 'race' ? ' · ' + cfg.opponents + ' rakip' : ''}`;
    // sıradaki kariyer etkinliği
    const ev = this.nextCareerEvent();
    const box = $('mEvent'); box.innerHTML = '';
    if (ev) {
      box.append(h('span', { class: 'ev-tag' }, 'KARİYER'), h('div', {}, h('b', {}, ev.name), h('small', {}, `${trackById(ev.track).name} · ${ev.tier.name} · Ödül ${money(ev.reward)}`)));
      box.onclick = () => this.startCareer(ev.id);
      box.classList.remove('hidden');
    } else box.classList.add('hidden');
  }

  nextCareerEvent() {
    const pts = medalCount(this.save);
    for (const t of CAREER) {
      if (pts < t.need) break;
      for (const e of t.events) if (!this.save.career[e.id]) return { ...e, tier: t };
    }
    for (const t of CAREER) { if (pts < t.need) break; for (const e of t.events) if (this.save.career[e.id] > 1) return { ...e, tier: t }; }
    return null;
  }

  cycleCar(d) {
    const owned = CARS.filter(c => this.save.ownedCars[c.id]);
    if (owned.length < 2) return;
    const i = owned.findIndex(c => c.id === this.save.selected);
    this.save.selected = owned[(i + d + owned.length) % owned.length].id;
    this.persist();
    this.refreshShowroom();
    this.renderMenu();
  }

  // ------------------------------------------------------------
  renderPlay() {
    const cfg = this.raceCfg;
    const ml = $('modeList'); ml.innerHTML = '';
    for (const [k, m] of Object.entries(MODES)) {
      ml.append(h('button', { class: 'chip' + (cfg.mode === k ? ' on' : ''), onclick: () => { cfg.mode = k; this.renderPlay(); } }, m.name, h('small', {}, m.desc)));
    }
    const tl = $('trackList'); tl.innerHTML = '';
    for (const t of TRACKS) {
      const cv = h('canvas', { width: 460, height: 240 });
      const card = h('button', { class: 'tcard' + (cfg.trackId === t.id ? ' on' : ''), onclick: () => { cfg.trackId = t.id; cfg.tod = t.tod; cfg.laps = t.laps; this.renderPlay(); } },
        cv, h('b', {}, t.name), h('p', {}, t.desc),
        h('div', { class: 'tmeta' }, `${this.trackLen(t)} m · ${t.width} m genişlik · Rekor ${fmtTime(this.save.best[t.id])}`));
      tl.append(card);
      this.drawTrackThumb(cv, t);
    }
    const o = $('raceOpts'); o.innerHTML = '';
    const seg = (label, key, opts, disabled) => {
      const s = h('div', { class: 'seg' });
      for (const [v, l] of opts) s.append(h('button', { class: cfg[key] === v ? 'on' : '', disabled: !!disabled, onclick: () => { cfg[key] = v; this.renderPlay(); } }, l));
      o.append(h('div', { class: 'opt' }, h('label', {}, label), s));
    };
    if (cfg.mode === 'race' || cfg.mode === 'time') seg('TUR SAYISI', 'laps', [[1, '1'], [2, '2'], [3, '3'], [5, '5'], [8, '8']]);
    if (cfg.mode === 'race') {
      seg('RAKİP SAYISI', 'opponents', [[1, '1'], [3, '3'], [5, '5'], [7, '7']]);
      seg('ZORLUK', 'difficulty', [['easy', 'Kolay'], ['normal', 'Normal'], ['hard', 'Zor'], ['legend', 'Efsane']]);
    }
    seg('GÜNÜN SAATİ', 'tod', [['day', 'Gündüz'], ['sunset', 'Gün Batımı'], ['night', 'Gece']]);
    seg('HAVA', 'weather', [['clear', 'Açık'], ['rain', 'Yağmurlu']]);
    const car = carById(this.save.selected);
    o.append(h('div', { class: 'opt' }, h('label', {}, 'ARACIN'), h('div', {}, h('b', {}, car.name), ' ', h('span', { class: 'muted' }, '· garajdan değiştir'))));
    if (cfg.mode === 'drift') o.append(h('p', { class: 'muted' }, '150 saniyede en yüksek drift puanını topla. TCS bu modda otomatik kapanır.'));
    if (this.save.settings.rtx) o.append(h('p', { class: 'muted', style: 'color:#76b900' }, '● RTX AÇIK — gerçek zamanlı yansımalar aktif'));
  }

  trackLen(t) {
    this._tl = this._tl || {};
    if (!this._tl[t.id]) this._tl[t.id] = new Track(t);
    return Math.round(this._tl[t.id].length);
  }

  drawTrackThumb(cv, t) {
    this.trackLen(t);
    const tr = this._tl[t.id], g = cv.getContext('2d'), b = tr.bounds;
    const s = Math.min((cv.width - 40) / (b.maxX - b.minX), (cv.height - 40) / (b.maxZ - b.minZ));
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    g.clearRect(0, 0, cv.width, cv.height);
    g.lineJoin = 'round';
    const path = new Path2D();
    for (let i = 0; i <= tr.N; i += 2) { const k = i % tr.N; const x = cv.width / 2 + (tr.x[k] - cx) * s, y = cv.height / 2 + (tr.z[k] - cz) * s; i ? path.lineTo(x, y) : path.moveTo(x, y); }
    path.closePath();
    g.strokeStyle = 'rgba(255,46,136,0.25)'; g.lineWidth = 16; g.stroke(path);
    const grad = g.createLinearGradient(0, 0, cv.width, 0); grad.addColorStop(0, '#ff2e88'); grad.addColorStop(1, '#00d4ff');
    g.strokeStyle = grad; g.lineWidth = 5; g.stroke(path);
    const x0 = cv.width / 2 + (tr.x[0] - cx) * s, y0 = cv.height / 2 + (tr.z[0] - cz) * s;
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x0, y0, 7, 0, Math.PI * 2); g.fill();
  }


  // ------------------------------------------------------------
  //  KARİYER
  // ------------------------------------------------------------
  renderCareer() {
    const pts = medalCount(this.save);
    const cnt = { 1: 0, 2: 0, 3: 0 };
    for (const m of Object.values(this.save.career)) if (m) cnt[m]++;
    $('cMedals').innerHTML = `<span style="color:${MEDAL[1].c}">● ${cnt[1]}</span>&nbsp;&nbsp;<span style="color:${MEDAL[2].c}">● ${cnt[2]}</span>&nbsp;&nbsp;<span style="color:${MEDAL[3].c}">● ${cnt[3]}</span>&nbsp;&nbsp;<span class="muted" style="font-size:14px">${pts} PUAN</span>`;
    const w = $('cTiers'); w.innerHTML = '';
    for (const t of CAREER) {
      const locked = pts < t.need;
      const box = h('section', { class: 'glass tier' + (locked ? ' locked' : '') },
        h('div', { class: 'row between' }, h('h2', {}, t.name), h('span', { class: 'muted' }, locked ? `🔒 ${t.need} madalya puanı gerekli` : `${t.events.filter(e => this.save.career[e.id]).length}/${t.events.length} tamamlandı`)),
        h('div', { class: 'tdesc' }, t.desc));
      const grid = h('div', { class: 'events' });
      for (const e of t.events) {
        const md = this.save.career[e.id];
        const tr = trackById(e.track);
        const type = { race: 'YARIŞ', drift: 'DRIFT', time: 'ZAMANA KARŞI' }[e.mode];
        let goal = '';
        if (e.mode === 'race') goal = `${e.laps} tur · ${e.opponents} rakip · ${{ easy: 'Kolay', normal: 'Normal', hard: 'Zor', legend: 'Efsane' }[e.difficulty]} — ilk 3'e gir`;
        else if (e.mode === 'drift') goal = `${e.time} sn · Altın ${e.medals[0].toLocaleString('tr-TR')} / Gümüş ${e.medals[1].toLocaleString('tr-TR')} / Bronz ${e.medals[2].toLocaleString('tr-TR')}`;
        else { const L = this.trackLen(tr); goal = `${e.laps} tur · Altın ${fmtTime(L / e.medals[0])} / Gümüş ${fmtTime(L / e.medals[1])} / Bronz ${fmtTime(L / e.medals[2])}`; }
        grid.append(h('button', { class: 'ev', disabled: locked, onclick: () => this.startCareer(e.id) },
          h('div', { class: 'etype' }, type), h('b', {}, e.name),
          h('div', { class: 'emeta' }, `${tr.name} · ${{ day: 'Gündüz', sunset: 'Gün batımı', night: 'Gece' }[e.tod]}${e.weather === 'rain' ? ' · Yağmur' : ''}`),
          h('div', { class: 'egoal' }, goal),
          h('div', { class: 'erew' }, 'Ödül ' + money(e.reward)),
          h('span', { class: 'medal' + (md ? '' : ' none'), style: md ? `background:${MEDAL[md].c}` : '' }, md ? ['', 'A', 'G', 'B'][md] : '–')));
      }
      box.append(grid);
      w.append(box);
    }
  }

  startCareer(id) {
    const e = careerEvent(id);
    if (!e) return;
    this.startGame({ mode: e.mode, trackId: e.track, laps: e.laps || 3, opponents: e.opponents || 0, difficulty: e.difficulty || 'normal', tod: e.tod, weather: e.weather, driftTime: e.time, career: id });
  }

  careerMedal(game) {
    const e = careerEvent(game.cfg.career); if (!e) return 0;
    const st = game.standings(), pos = st.findIndex(x => x.me) + 1;
    if (e.mode === 'race') return game.player.finished && pos <= 3 ? pos : 0;
    if (e.mode === 'drift') { const t = game.drift.total; return t >= e.medals[0] ? 1 : t >= e.medals[1] ? 2 : t >= e.medals[2] ? 3 : 0; }
    const best = game.player.best; if (!best) return 0;
    const v = game.track.length / best;
    return v >= e.medals[0] ? 1 : v >= e.medals[1] ? 2 : v >= e.medals[2] ? 3 : 0;
  }

  renderAch() {
    let el = document.getElementById('achPane');
    if (!el) { el = h('section', { class: 'glass pane', id: 'achPane' }); document.querySelector('.help-wrap').append(el); }
    const got = ACHIEVEMENTS.filter(a => this.save.ach[a.id]).length;
    el.innerHTML = `<h3>BAŞARIMLAR · ${got}/${ACHIEVEMENTS.length}</h3>` + ACHIEVEMENTS.map(a => `<div class="ach ${this.save.ach[a.id] ? 'got' : ''}"><span>${this.save.ach[a.id] ? '🏆' : '🔒'}</span><div><b>${a.n}</b><small>${a.d}</small></div><em>${money(a.r)}</em></div>`).join('');
  }

  unlock(id) {
    if (this.save.ach[id]) return;
    const a = ACHIEVEMENTS.find(x => x.id === id); if (!a) return;
    this.save.ach[id] = Date.now();
    this.save.money += a.r;
    this.persist();
    toast(`🏆 BAŞARIM: ${a.n} — ${a.d} · +${money(a.r)}`, 'good');
    sfx('buy');
  }

  addXp(n) {
    const before = levelOf(this.save.xp || 0).lvl;
    this.save.xp = (this.save.xp || 0) + Math.round(n);
    const after = levelOf(this.save.xp).lvl;
    if (after > before) { const bonus = after * 1500; this.save.money += bonus; setTimeout(() => { toast(`SEVİYE ${after}! +${money(bonus)} bonus`, 'good'); sfx('levelup'); }, 600); }
  }

  // ------------------------------------------------------------
  //  GARAJ
  // ------------------------------------------------------------
  get gCar() { return carById(this.preview || this.save.selected); }
  get gCs() { return this.save.cars[this.gCar.id]; }

  renderGarage() {
    for (const b of $('gTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === this.garageTab);
    const p = $('gPanel'); p.innerHTML = '';
    if (this.garageTab !== 'cars' && this.preview && !this.save.ownedCars[this.preview]) { this.preview = null; this.refreshShowroom(); }
    if (this.garageTab === 'cars') this.renderCars(p);
    if (this.garageTab === 'parts') this.renderParts(p);
    if (this.garageTab === 'tune') this.renderTune(p);
    if (this.garageTab === 'paint') this.renderPaint(p);
    this.renderStats();
    if (this.garageTab === 'cars' || this.garageTab === 'paint') this.showroom.focus(this.garageTab === 'paint' ? 'default' : 'default');
    if (this.garageTab === 'tune') this.showroom.focus('wheel');
  }

  renderCars(p) {
    p.append(h('h3', {}, 'ARAÇ SEÇ'));
    for (const car of CARS) {
      if (!carVisible(car, this.save)) continue;
      const owned = this.save.ownedCars[car.id];
      const sel = (this.preview || this.save.selected) === car.id;
      const cs = this.save.cars[car.id];
      p.append(h('button', {
        class: 'carrow' + (sel ? ' on' : ''), onclick: () => {
          if (owned) { this.save.selected = car.id; this.preview = null; this.persist(); }
          else this.preview = car.id;
          this.refreshShowroom(); this.renderGarage();
        },
      }, h('div', { class: 'sw', style: `background:${cs.paint.color}` }), h('div', {}, h('b', {}, car.name), h('small', {}, `${car.cls} · ${car.drive} · ${car.hp} hp`)),
      h('span', { class: 'price' }, owned ? (this.save.selected === car.id ? 'SEÇİLİ' : 'SAHİP') : money(car.price))));
    }
    // gizli kod: yalnızca kodu bilen açabilir
    const codeI = h('input', { class: 'text-input', placeholder: 'ÖZEL KOD', maxlength: 32, style: 'flex:1;min-width:0;text-transform:uppercase' });
    const tryCode = () => {
      const id = redeemCode(codeI.value);
      if (!id) { toast('Geçersiz kod', 'bad'); sfx('error'); return; }
      const car = carById(id);
      if (this.save.ownedCars[id]) { toast(car.name + ' zaten garajında', ''); return; }
      this.save.ownedCars[id] = true; this.save.selected = id; this.preview = null;
      this.persist(); sfx('buy'); toast('🔓 ' + car.name + ' — sadece senin!', 'good');
      this.refreshShowroom(); this.renderGarage();
    };
    codeI.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryCode(); });
    p.append(h('div', { class: 'codebox', style: 'display:flex;gap:8px;margin-top:14px' }, codeI, h('button', { class: 'mini', onclick: tryCode }, '🔑 AÇ')));
  }

  buyCar(car) {
    if (this.save.money < car.price) { toast('Yetersiz bakiye', 'bad'); return; }
    this.save.money -= car.price; this.save.ownedCars[car.id] = true; this.save.selected = car.id; this.preview = null;
    this.persist(); sfx('buy'); toast(car.name + ' garajında!', 'good');
    const owned = CARS.filter(c => this.save.ownedCars[c.id]).length;
    if (owned >= 3) this.unlock('collector');
    if (owned >= CARS.filter(c => !c.exclusive).length) this.unlock('all_cars');
    this.refreshShowroom(); this.showScreen('garage');
  }

  renderParts(p) {
    const cs = this.gCs;
    p.append(h('h3', {}, 'PERFORMANS PARÇALARI'));
    for (const k of PART_ORDER) {
      const part = PARTS[k];
      const cur = cs.parts[k];
      const lvls = h('span', { class: 'lvl' }, ...part.levels.map((_, i) => h('i', { class: i <= cur && i > 0 ? 'f' : '' })).slice(1));
      const cat = h('div', { class: 'cat' + (this.openCat === k ? ' open' : '') });
      cat.append(h('button', { onclick: () => { this.openCat = this.openCat === k ? null : k; this.showroom.focus(part.focus); this.renderGarage(); } }, part.icon + ' ' + part.name, lvls));
      const items = h('div', { class: 'items' });
      part.levels.forEach((lv, i) => {
        const owned = (cs.owned[k] || [0]).includes(i);
        const inst = cur === i;
        const can = this.save.money >= lv.p;
        items.append(h('button', {
          class: 'part' + (inst ? ' inst' : '') + (!owned && !can ? ' locked' : ''),
          onmouseenter: () => this.renderStats({ [k]: i }), onmouseleave: () => this.renderStats(),
          onclick: () => this.installPart(k, i),
        }, (inst ? '✔ ' : '') + lv.n, h('span', { class: 'pp' }, inst ? 'TAKILI' : owned ? 'TAK' : (lv.p ? money(lv.p) : 'ÜCRETSİZ'))));
      });
      cat.append(items);
      p.append(cat);
    }
  }

  installPart(k, i) {
    const cs = this.gCs, lv = PARTS[k].levels[i];
    const owned = cs.owned[k] || (cs.owned[k] = [0]);
    if (!owned.includes(i)) {
      if (this.save.money < lv.p) { toast('Yetersiz bakiye: ' + money(lv.p), 'bad'); return; }
      this.save.money -= lv.p; owned.push(i); sfx('buy'); toast(lv.n + ' satın alındı', 'good');
    }
    cs.parts[k] = i;
    if (i >= 3) this.unlock('tuner');
    this.persist();
    this.refreshShowroom();
    this.renderGarage();
    for (const m of document.querySelectorAll('[data-money]')) m.textContent = money(this.save.money);
  }

  renderTune(p) {
    const cs = this.gCs, car = this.gCar;
    p.append(h('div', { class: 'row between' }, h('h3', {}, 'İNCE AYAR'), h('button', { class: 'mini', onclick: () => { cs.tune = defaultTune(car); this.persist(); this.refreshShowroom(); this.renderGarage(); toast('Ayarlar fabrika değerlerine döndü'); } }, 'SIFIRLA')));
    const pr = h('div', { class: 'seg', style: 'margin-bottom:14px' });
    for (const [k, P] of Object.entries(TUNE_PRESETS)) pr.append(h('button', { onclick: () => {
      const base = defaultTune(car);
      Object.assign(cs.tune, base, P.v);
      if (P.v.finalMul) cs.tune.final = +(car.final * P.v.finalMul).toFixed(2);
      delete cs.tune.finalMul;
      this.persist(); this.refreshShowroom(); this.renderGarage(); toast(P.n + ' kurulumu uygulandı (parçaların izin verdiği ayarlar)', 'good');
    } }, P.n));
    p.append(h('div', { class: 'opt' }, h('label', {}, 'HAZIR KURULUM'), pr));
    for (const g of TUNE) {
      const grp = h('div', { class: 'tune-group' }, h('h3', {}, g.group));
      for (const it of g.items) {
        if (it.awd && car.drive !== 'AWD') continue;
        let locked = false, need = '';
        if (it.req) { const [pk, pl] = it.req; if ((cs.parts[pk] || 0) < pl) { locked = true; need = PARTS[pk].levels[pl].n; } }
        if (it.k === 'diffLock' && !PARTS.diff.levels[cs.parts.diff].tunable) { locked = true; need = 'LSD diferansiyel'; }
        let val = cs.tune[it.k];
        if (val == null) val = it.k === 'final' ? car.final : it.k === 'diffLock' ? PARTS.diff.levels[cs.parts.diff].lock * 100 : it.d;
        const out = h('b', {}, fmtTune(val, it));
        const range = h('input', { type: 'range', min: it.min, max: it.max, step: it.s, value: val, disabled: locked });
        range.addEventListener('input', () => { const v = parseFloat(range.value); cs.tune[it.k] = v; out.textContent = fmtTune(v, it); this.renderStats(); });
        range.addEventListener('change', () => { this.persist(); if (['rideF', 'rideR', 'camberF', 'camberR', 'wing'].includes(it.k)) this.refreshShowroom(); });
        grp.append(h('div', { class: 'tune-row' + (locked ? ' lock' : '') }, h('div', { class: 'tl' }, h('span', {}, it.l), out), range, locked ? h('div', { class: 'lockmsg' }, '🔒 Gerekli: ' + need) : null));
      }
      p.append(grp);
    }
  }

  renderPaint(p) {
    const cs = this.gCs, pt = cs.paint;
    const upd = (rebuild = true) => { this.persist(); if (rebuild) this.refreshShowroom(); };
    const car = this.gCar;
    if (car.model) {
      const ft = h('button', { class: 'toggle' + (pt.factory !== false ? ' on' : ''), onclick: () => { pt.factory = pt.factory === false; upd(); this.renderGarage(); } });
      p.append(h('div', { class: 'colorpick', style: 'margin-bottom:6px' }, h('span', {}, 'Fabrika yarış kaplaması (orijinal renkler)'), h('span', { style: 'margin-left:auto' }), ft));
      if (pt.factory !== false) p.append(h('p', { class: 'muted', style: 'font-size:13px;margin:0 0 12px' }, 'Bir renk, boya tipi veya kaplama seçersen özel boyaya geçilir.'));
    }
    p.append(h('h3', {}, 'ANA RENK'));
    const sw = h('div', { class: 'swatches' });
    for (const c of PAINT_PRESETS) sw.append(h('button', { class: pt.color === c && pt.factory === false ? 'on' : '', style: `background:${c}`, onclick: () => { pt.color = c; pt.factory = false; upd(); this.renderGarage(); } }));
    p.append(sw);
    const cp = h('input', { type: 'color', value: pt.color });
    cp.addEventListener('input', () => { pt.color = cp.value; this.showroom.car.paintMat.color.set(cp.value); if (this.showroom.car.bodyPaint === this.showroom.car.paintMat) return; });
    cp.addEventListener('change', () => { pt.factory = false; upd(); this.renderGarage(); });
    p.append(h('div', { class: 'colorpick' }, cp, 'Özel renk'));
    p.append(h('h3', {}, 'BOYA TİPİ'));
    const fs = h('div', { class: 'seg', style: 'flex-wrap:wrap' });
    for (const [k, n] of Object.entries(FINISHES)) fs.append(h('button', { class: pt.finish === k ? 'on' : '', onclick: () => { pt.finish = k; pt.factory = false; upd(); this.renderGarage(); } }, n));
    p.append(fs);
    p.append(h('h3', { style: 'margin-top:16px' }, 'İKİNCİL RENK (SPOYLER / TAVAN)'));
    const c2 = h('input', { type: 'color', value: pt.color2 || '#111111' });
    c2.addEventListener('change', () => { pt.color2 = c2.value; upd(); });
    const roofT = h('button', { class: 'toggle' + (pt.roof2 ? ' on' : ''), onclick: () => { pt.roof2 = !pt.roof2; upd(); this.renderGarage(); } });
    p.append(h('div', { class: 'colorpick' }, c2, 'Renk', h('span', { style: 'margin-left:auto' }, 'Tavanı boya'), roofT));
    if (!car.model) {
      p.append(h('h3', {}, 'JANT MODELİ'));
      const rs = h('div', { class: 'seg', style: 'flex-wrap:wrap' });
      RIMS.forEach((n, i) => rs.append(h('button', { class: pt.rim === i ? 'on' : '', style: 'flex:1 1 30%', onclick: () => { pt.rim = i; upd(); this.showroom.focus('wheel'); this.renderGarage(); } }, n)));
      p.append(rs);
    } else p.append(h('h3', {}, 'JANT & KALİPER'));
    const rc = h('input', { type: 'color', value: pt.rimColor }); rc.addEventListener('change', () => { pt.rimColor = rc.value; pt.rimCustom = true; upd(); });
    const cc = h('input', { type: 'color', value: pt.caliper }); cc.addEventListener('change', () => { pt.caliper = cc.value; pt.caliperCustom = true; upd(); });
    p.append(h('div', { class: 'colorpick', style: 'margin-top:12px' }, rc, 'Jant rengi', cc, 'Kaliper rengi'));
    p.append(h('h3', {}, 'KAPLAMA'));
    const ls = h('div', { class: 'seg', style: 'flex-wrap:wrap' });
    for (const [k, n] of Object.entries(LIVERIES)) ls.append(h('button', { class: (pt.livery || 'none') === k ? 'on' : '', style: 'flex:1 1 30%', onclick: () => { pt.livery = k; if (k !== 'none') pt.factory = false; upd(); this.renderGarage(); } }, n));
    p.append(ls);
    const lcI = h('input', { type: 'color', value: pt.lcolor || '#ffffff' }); lcI.addEventListener('change', () => { pt.lcolor = lcI.value; upd(); });
    const numI = h('input', { class: 'text-input', style: 'width:80px', maxlength: 2, value: pt.number == null ? 7 : pt.number });
    numI.addEventListener('change', () => { pt.number = numI.value.replace(/[^0-9]/g, '').slice(0, 2) || '0'; upd(); });
    p.append(h('div', { class: 'colorpick', style: 'margin-top:12px' }, lcI, 'Şerit rengi', h('span', { style: 'margin-left:auto' }, 'Numara'), numI));
    p.append(h('h3', {}, 'NEON ALT IŞIK'));
    const ns = h('div', { class: 'swatches' });
    ns.append(h('button', { class: pt.neon === 'none' ? 'on' : '', style: 'background:#222;font-size:11px;color:#aaa', onclick: () => { pt.neon = 'none'; upd(); this.renderGarage(); } }, 'YOK'));
    for (const c of ['#ff2e88', '#00d4ff', '#7b2ff7', '#3ddc84', '#ffc94a']) ns.append(h('button', { class: pt.neon === c ? 'on' : '', style: `background:${c}`, onclick: () => { pt.neon = c; upd(); this.renderGarage(); } }));
    p.append(ns);
    p.append(h('h3', {}, 'PLAKA'));
    const pl = h('input', { class: 'text-input', maxlength: 8, value: pt.plate || '' });
    let plT = 0;
    const plSet = () => { const v = pl.value.toLocaleUpperCase('tr-TR').slice(0, 8); if (v === (pt.plate || '')) return; pt.plate = v; upd(); };
    pl.addEventListener('input', () => { clearTimeout(plT); plT = setTimeout(plSet, 350); });
    pl.addEventListener('change', () => { clearTimeout(plT); plSet(); });
    pl.addEventListener('keydown', (e) => e.stopPropagation());
    p.append(pl);
  }

  renderStats(previewParts) {
    const el = $('gStats'); el.innerHTML = '';
    const car = this.gCar, cs = this.gCs;
    const spec = computeSpec(car, cs);
    const r = ratingOf(spec);
    let r2 = null;
    if (previewParts) { const cs2 = { ...cs, parts: { ...cs.parts, ...previewParts } }; r2 = ratingOf(computeSpec(car, cs2)); }
    el.append(h('div', {}, h('span', { class: 'badge' }, car.drive), h('span', { class: 'badge' }, car.cls)));
    el.append(h('h2', { class: 'gtitle' }, car.name));
    el.append(h('p', { class: 'gdesc' }, car.desc));
    const bars = [['Güç', 'power'], ['Azami Hız', 'speed'], ['Hızlanma', 'accel'], ['Yol Tutuş', 'grip'], ['Fren', 'brake']];
    for (const [l, k] of bars) {
      const v = Math.max(0.03, r[k]), v2 = r2 ? Math.max(0.03, r2[k]) : v;
      const bar = h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(v, v2) * 100}%` }), v2 > v ? h('u', { style: `left:${v * 100}%;width:${(v2 - v) * 100}%` }) : null);
      el.append(h('div', { class: 'stat' }, h('div', { class: 'sl' }, h('span', {}, l), h('span', { class: 'muted' }, (v * 10).toFixed(1) + (r2 && v2 !== v ? ' → ' + (v2 * 10).toFixed(1) : ''))), bar));
    }
    const hp = Math.round(spec.hp * (1 + spec.boost * 0.8));
    const nm = Math.round(spec.peakTorque * (1 + spec.boost));
    // dyno grafiği
    const cv = h('canvas', { width: 568, height: 220, style: 'width:100%;height:110px;margin-top:6px;border-radius:8px;background:rgba(0,0,0,0.3)' });
    el.append(h('h3', { style: 'margin-top:12px' }, 'DYNO · GÜÇ & TORK'), cv);
    this.drawDyno(cv, spec);
    const acc = this.quickAccel(spec);
    el.append(h('div', { class: 'specs' },
      h('div', {}, h('span', {}, 'GÜÇ'), h('b', {}, hp + ' hp')),
      h('div', {}, h('span', {}, 'TORK'), h('b', {}, nm + ' Nm')),
      h('div', {}, h('span', {}, 'AĞIRLIK'), h('b', {}, spec.mass + ' kg')),
      h('div', {}, h('span', {}, 'GÜÇ/AĞIRLIK'), h('b', {}, (hp / spec.mass * 1000).toFixed(0) + ' hp/t')),
      h('div', {}, h('span', {}, 'AZAMİ HIZ'), h("b", {}, (r.top >= 999 ? "∞" : Math.round(r.top)) + " km/s")),
      h('div', {}, h('span', {}, '0-100 KM/S'), h('b', {}, acc ? acc.toFixed(2) + ' sn' : '—')),
      h('div', {}, h('span', {}, 'NİTRO'), h('b', {}, spec.nitroCap ? spec.nitroCap.toFixed(1) + ' sn' : 'YOK')),
      h('div', {}, h('span', {}, 'DEVİR SINIRI'), h('b', {}, spec.redline + ' rpm')),
    ));
    if (!this.save.ownedCars[car.id]) {
      el.append(h('button', { class: 'cta', style: 'width:100%;margin-top:16px', disabled: this.save.money < car.price, onclick: () => this.buyCar(car) }, 'SATIN AL · ' + money(car.price)));
    }
  }

  drawDyno(cv, spec) {
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, pad = 30;
    g.clearRect(0, 0, W, H);
    const r0 = Math.max(500, spec.idle), r1 = spec.redline;
    const pts = [];
    let maxT = 0, maxP = 0, pR = 0, tR = 0;
    for (let r = r0; r <= r1; r += (r1 - r0) / 80) {
      const boostF = spec.boost > 0 ? spec.boost * Math.min(1, Math.max(0, (r - 2200) / 2600)) : 0;
      const T = spec.peakTorque * torqueShape(r, spec.peakRpm, spec.redline, spec.ev) * (1 + boostF);
      const P = T * r * 2 * Math.PI / 60 / 745.7;
      pts.push([r, T, P]);
      if (T > maxT) { maxT = T; tR = r; } if (P > maxP) { maxP = P; pR = r; }
    }
    const X = (r) => pad + (r - r0) / (r1 - r0) * (W - pad * 2), Y = (v, m) => H - pad - v / (m * 1.12) * (H - pad * 2);
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const y = pad + k * (H - pad * 2) / 4; g.beginPath(); g.moveTo(pad, y); g.lineTo(W - pad, y); g.stroke(); }
    const line = (idx, m, col) => { g.strokeStyle = col; g.lineWidth = 4; g.beginPath(); pts.forEach((p, i) => { const x = X(p[0]), y = Y(p[idx], m); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); };
    line(1, maxT, '#00d4ff'); line(2, maxP, '#ff2e88');
    g.font = '600 20px Rajdhani'; g.fillStyle = '#00d4ff'; g.fillText(`${Math.round(maxT)} Nm @ ${Math.round(tR)}`, pad, 22);
    g.fillStyle = '#ff2e88'; g.textAlign = 'right'; g.fillText(`${Math.round(maxP)} hp @ ${Math.round(pR)}`, W - pad, 22); g.textAlign = 'left';
    g.fillStyle = '#8a93a6'; g.font = '500 17px Rajdhani';
    g.fillText(Math.round(r0) + ' rpm', pad, H - 8); g.textAlign = 'right'; g.fillText(Math.round(r1) + ' rpm', W - pad, H - 8); g.textAlign = 'left';
  }

  quickAccel(spec) {
    const key = JSON.stringify(spec);
    this._acc = this._acc || {};
    if (key in this._acc) return this._acc[key];
    const v = new Vehicle(spec); v.assist = { abs: true, tcs: true, drift: 0, auto: true, model: 'arcade' };
    v.placeAt(0, 0, 0);
    const dt = 1 / 240;
    for (let i = 0; i < 120; i++) { v.controls.brake = 1; v.step(dt); }
    v.controls.brake = 0; v.controls.throttle = 1;
    let t = 0, res = null;
    while (t < 20) { v.step(dt); t += dt; if (v.speedLong * 3.6 >= 100) { res = t; break; } }
    this._acc[key] = res;
    return res;
  }

  // ------------------------------------------------------------
  //  AYARLAR
  // ------------------------------------------------------------
  renderSettings() {
    const S = this.save.settings, w = $('setWrap');
    w.innerHTML = '';
    const apply = () => { this.persist(); this.applySettings(); };
    const toggle = (key, after) => h('button', { class: 'toggle' + (S[key] ? ' on' : ''), onclick: (e) => { S[key] = !S[key]; e.currentTarget.classList.toggle('on', S[key]); apply(); if (after) after(); } });
    const row = (label, sub, ctl) => h('div', { class: 'set-row' }, h('label', {}, label, sub ? h('small', {}, sub) : null), h('div', { class: 'ctl' }, ctl));
    const slider = (key, min, max, step, fmt) => {
      const o = h('output', {}, fmt(S[key]));
      const r = h('input', { type: 'range', min, max, step, value: S[key] });
      r.addEventListener('input', () => { S[key] = parseFloat(r.value); o.textContent = fmt(S[key]); if (key === 'master' || key === 'engineVol' || key === 'sfxVol') setVolumes(S);
        if (key === 'music') { this.music.setVolume(S.music); if (S.music > 0 && !this.game) this.music.start(); else if (S.music === 0) this.music.stop(); } });
      r.addEventListener('change', apply);
      return [r, o];
    };
    const seg = (key, opts) => { const s = h('div', { class: 'seg', style: 'flex:1' }); for (const [v, l] of opts) s.append(h('button', { class: S[key] === v ? 'on' : '', onclick: () => { S[key] = v; apply(); this.renderSettings(); } }, l)); return s; };

    const rtx = h('div', { class: 'rtx-banner' }, h('div', {}, h('div', { class: 'rtx-logo' }, 'RTX ' + (S.rtx ? 'ON' : 'OFF')), h('p', {}, 'Gerçek zamanlı düzlemsel ışın yansımaları (ıslak asfalt, su, zemin), GTAO ortam kapatması, aracın üzerinde dinamik çevre yansıması ve yüksek çözünürlüklü yumuşak gölgeler. Güçlü bir ekran kartı önerilir.')),
      toggle('rtx', () => this.renderSettings()));
    const gsec = h('div', { class: 'set-sec' }, h('h3', {}, 'GRAFİK'), rtx,
      row('Kalite ön ayarı', 'Çözünürlük, gölge ve post-process seviyesi', seg('quality', Object.entries(QUALITY).map(([k, q]) => [k, q.name]))),
      S.rtx ? row('RTX · Yansımalar', 'Asfalt / su / zemin üzerinde gerçek zamanlı yansımalar', toggle('rtxReflections')) : null,
      S.rtx ? row('RTX · Ortam kapatması (GTAO)', 'Temas noktalarında gerçekçi gölgelenme', toggle('rtxAO')) : null,
      S.rtx ? row('RTX · Dinamik araç yansıması', 'Boyada çevrenin anlık yansıması (küp harita)', toggle('rtxCube')) : null,
      row('Gölgeler', 'Gerçek zamanlı güneş gölgeleri', toggle('shadows')),
      row('Bloom (parlama)', 'Farlar, neonlar, nitro alevi', toggle('bloom')),
      row('Çözünürlük ölçeği', 'Düşük = daha yüksek FPS', slider('resScale', 0.5, 1.5, 0.05, v => Math.round(v * 100) + '%')),
      row('Otomatik çözünürlük', 'FPS düşerse çözünürlüğü geçici olarak azaltır', toggle('autoRes')),
      row('Görüş açısı (FOV)', '', slider('fov', 50, 90, 1, v => v + '°')),
      row('Kamera sarsıntısı', '', slider('shake', 0, 2, 0.1, v => Math.round(v * 100) + '%')),
      row('FPS göstergesi', '', toggle('showFps')),
      row('Dikiz aynası', 'Ekranın üstünde arka görüş (ek performans maliyeti)', toggle('mirror')),
    );
    const asec = h('div', { class: 'set-sec' }, h('h3', {}, 'SES'),
      row('Ana ses', '', slider('master', 0, 1, 0.01, v => Math.round(v * 100) + '%')),
      row('Motor sesi', '', slider('engineVol', 0, 1.5, 0.01, v => Math.round(v * 100) + '%')),
      row('Efektler', 'Lastik, çarpışma, turbo', slider('sfxVol', 0, 1.5, 0.01, v => Math.round(v * 100) + '%')),
      row('Menü müziği', 'Sentezlenmiş synthwave', slider('music', 0, 1, 0.01, v => Math.round(v * 100) + '%')),
    );
    const dsec = h('div', { class: 'set-sec' }, h('h3', {}, 'SÜRÜŞ & YARDIMLAR'),
      row('Sürüş modeli', 'Yarış: sağlam tutunma ve stabilite · Simülasyon: gerçekçi · Drift: kaymaya izin verir', seg('driveModel', [['arcade', 'Yarış'], ['sim', 'Simülasyon'], ['drift', 'Drift']])),
      row('Sürüş yardımı', 'Tam: viraja fazla hızlı girersen otomatik fren, direksiyonu çevirince yeterli dönüş · Hafif: sadece aşırı durumlarda', seg('drivingAssist', [['full', 'Tam'], ['light', 'Hafif'], ['off', 'Kapalı']])),
      row('Sürüş çizgisi', 'Yolda renkli oklar: yeşil gaz, sarı dikkat, kırmızı fren', seg('drivingLine', [['full', 'Tam'], ['brake', 'Sadece virajlar'], ['off', 'Kapalı']])),
      row('Şanzıman', 'Manuelde E / Q ile vites', seg('gearbox', [['auto', 'Otomatik'], ['manual', 'Manuel']])),
      row('ABS', 'Fren kilitlenmesini önler', toggle('abs')),
      row('Çekiş kontrolü (TCS)', 'Patinajı azaltır — drift için kapat', toggle('tcs')),
      row('Drift asistanı', 'Otomatik kontra ve spin önleme', slider('driftAssist', 0, 1, 0.05, v => Math.round(v * 100) + '%')),
      row('Direksiyon hassasiyeti', 'Klavye direksiyon hızı', slider('steerSens', 0.5, 1.8, 0.05, v => Math.round(v * 100) + '%')),
      row('Hız birimi', '', seg('units', [['kmh', 'KM/S'], ['mph', 'MPH']])),
      row('Görsel hasar', 'Çarpışmada gövde göçer, ağır hasarda güç kaybı', toggle('damage')),
    );
    w.append(gsec, asec, dsec);
    if (this.game) w.append(h('p', { class: 'muted' }, 'Not: Gölge çözünürlüğü ve bazı RTX değişiklikleri bir sonraki yarışta tam olarak etkili olur.'));
  }

  // FPS çok düşük kalırsa kaliteyi otomatik bir kademe düşür
  autoLowerQuality() {
    const S = this.save.settings, order = ['ultra', 'high', 'medium', 'mobile', 'low'];
    const i = order.indexOf(S.quality);
    if (i < 0 || i >= order.length - 1) return;
    S.quality = order[i + 1];
    if (S.rtx) S.rtx = false;
    this.persist(); this.applySettings();
    this.gfx.dyn = 0.7; this.gfx.setDyn(0.7);
    toast('FPS için grafik kalitesi düşürüldü: ' + QUALITY[S.quality].name, '');
  }

  applySettings() {
    const S = this.save.settings;
    this.gfx.apply(S);
    setVolumes(S);
    if (this.game) {
      const v = this.game.player.veh;
      v.assist = playerAssist(S, this.game.mode);
      this.game.camera.fov = S.fov; this.game.camera.updateProjectionMatrix();
    }
  }

  // ------------------------------------------------------------
  //  OYUN
  // ------------------------------------------------------------
  startGame(cfg) {
    initAudio(); setVolumes(this.save.settings); setGamePaused(false);
    this.music.stop();
    this.showScreen(null);
    this.showroom.active = false;
    $('loading').classList.add('show');
    const TIPS = ['İpucu: Bir aracın arkasına girip slipstream ile hız kazan, son anda yandan çık.', 'İpucu: Driftte TCS kapalı, diferansiyel kilitli ve drift lastiği takılı olsun.', 'İpucu: Yağmurda fren mesafesi uzar; virajlara daha erken fren yap.', 'İpucu: Garajdaki hazır kurulumlar tek tıkla aracın karakterini değiştirir.', 'İpucu: Duvara çarpmak hem drift kombonu bozar hem de araca hasar verir.', 'İpucu: Yarış bitince ▶ REPLAY ile yarışını TV kameralarıyla izle.', 'İpucu: C tuşuyla kamera değiştir; kaput kamerası en yüksek hız hissini verir.', 'İpucu: Kariyerde altın madalya 3 puan verir; yeni kademeler puanla açılır.', 'İpucu: Gaz kesince patlayan egzoz için egzoz parçasını yükselt.'];
    $('loadText').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
    $('loadFill').style.width = '60%';
    setTimeout(() => {
      try {
        if (this.game) this.endGame();
        this.game = new Game(this, cfg);
        this.game.perfTune();
        this.gfx.onTooSlow = () => this.autoLowerQuality();
        // tüm shader'ları yükleme ekranındayken derle: yarışta ilk kez görünen nesneler (uzak sahne, efektler) takılma yapmasın
        try {
          const t0 = performance.now(), hidden = [];
          // gizli nesneleri (egzoz alevi, far huzmesi, hasar parçaları…) de derle; ışıklara dokunma
          this.game.scene.traverse(o => { if (!o.visible && !o.isLight && !o.isCamera) { hidden.push(o); o.visible = true; } });
          this.gfx.renderer.compile(this.game.scene, this.game.camera);
          // ısınma: gerçek boru hattıyla (efekt zinciri, gölge, ayna) bir kare çiz; görüş dışı nesneler ve
          // anlık efektler (kıvılcım, enkaz, ateş, konfeti) dahil → yarışta yeni shader derlenmesin
          try {
            const culled = [];
            this.game.scene.traverse(o => { if ((o.isMesh || o.isPoints || o.isLine) && o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
            this.game.fx.warmup(this.game.player.veh.pos);
            this.game.render(1 / 60);
            // dikiz aynası ekrana ayrı renk uzayında çizer: onun shader'larını da şimdi hazırla
            if (this.save.settings.mirror && !document.body.classList.contains('m')) this.game.renderMirror(true);
            for (const o of culled) o.frustumCulled = true;
            this.game.fx.clearAll();
          } catch (e) { console.warn('ısınma', e); }
          for (const o of hidden) o.visible = false;
          // dokuları da şimdi GPU'ya yükle: giriş sinemasında harita üstünden uçarken takılma olmasın
          const R = this.gfx.renderer, seen = new Set();
          this.game.scene.traverse(o => {
            const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
            for (const m of ms) for (const k in m) { const t = m[k]; if (t && t.isTexture && !seen.has(t) && !t.isRenderTargetTexture) { seen.add(t); try { R.initTexture(t); } catch (e) { /* */ } } }
          });
          this.game.compileMs = performance.now() - t0;
        } catch (e) { console.warn('ön derleme', e); }
        // çok oyunculu: yüklendiğimizi host'a bildir; "go" çoktan geldiyse hemen geri sayıma geç
        if (cfg.mp && cfg.mp.net) {
          const net = cfg.mp.net;
          if (net.order && net.order.length) this.game.setOrder(net.order);
          try { net.sendLoaded(); } catch (e) { /* */ }
          if (net.goReceived) this.game.mpGo({ at: net.goAt, off: net.clockOff || 0 });
        }
        this.resultsShown = false;
        this.resultsGame = null;
      } catch (e) {
        console.error(e);
        toast('Yarış başlatılamadı: ' + e.message, 'bad');
        this.game = null;
        this.gfx.setView(this.showroom.scene, this.showroom.camera);
        this.showroom.active = true;
        this.go('menu');
      }
      $('loading').classList.remove('show');
      $('loadFill').style.width = '100%';
      clearHits();
    }, 60);
  }

  endGame() {
    if (!this.game) return;
    setGamePaused(false);
    this.game.dispose();
    this.game = null;
    this.resultsGame = null;
    $('results').classList.add('hidden');
    $('pause').classList.add('hidden');
    this.gfx.setView(this.showroom.scene, this.showroom.camera);
    this.gfx.resize();
    this.showroom.active = true;
    this.refreshShowroom();
    if (this.save.settings.music > 0) this.music.start();
  }

  togglePause(force) {
    if (!this.game) return;
    const g = this.game;
    if (g.state === 'replay' || g.photo) return;
    const on = force != null ? force : !g.paused;
    if (g.state === 'finished' && on) return;
    g.paused = on;
    setGamePaused(on);
    $('pause').classList.toggle('hidden', !on);
    $('pRestart').classList.toggle('hidden', !!g.net);
    if (!on && this.screen === 'settings') this.showScreen(null);
  }

  showResults(game) {
    if (game !== this.game) return;
    this.resultsGame = game;
    const st = game.standings();
    const P = game.player;
    const mode = game.mode;
    const myPos = st.findIndex(e => e.me) + 1;
    let reward = 0;
    if (!this.resultsShown) {
      this.resultsShown = true;
      const S = this.save;
      S.stats.races++;
      if (mode === 'race') { reward = (REWARD[myPos - 1] || 300) * ({ easy: 0.7, normal: 1, hard: 1.35, legend: 1.8 }[game.cfg.difficulty] || 1) * (game.net ? 1.2 : 1) * (0.6 + 0.2 * Math.min(5, game.laps)); if (myPos === 1) S.stats.wins++; }
      else if (mode === 'drift') { reward = game.drift.total / 8; const b = S.bestDrift[game.cfg.trackId] || 0; if (game.drift.total > b) S.bestDrift[game.cfg.trackId] = Math.round(game.drift.total); if (game.net && myPos === 1) S.stats.wins++; }
      else if (mode === 'time') reward = 1500 + (P.best && P.best <= (S.best[game.cfg.trackId] || Infinity) ? 1500 : 0);
      reward += game.drift.total / 25;
      this.lastMedal = null;
      if (game.cfg.career) {
        const e = careerEvent(game.cfg.career);
        const md = this.careerMedal(game);
        const prev = S.career[e.id] || 0;
        reward = e.reward * ([0.15, 1, 0.65, 0.4][md]) + game.drift.total / 30;
        if (md && (!prev || md < prev)) { S.career[e.id] = md; reward *= 1.5; this.lastMedalNew = true; } else this.lastMedalNew = false;
        this.lastMedal = md;
      }
      if (mode === 'race' && P.finished && !game.net) {
        if (myPos === 1) this.unlock('first_win');
        if (myPos <= 3) this.unlock('podium');
        if (myPos === 1 && game.cfg.difficulty === 'legend') this.unlock('legend_win');
        if (myPos === 1 && game.cfg.weather === 'rain') this.unlock('rain_win');
      }
      if (game.cfg.tod === 'night' && P.finished) this.unlock('night');
      if (game.drift.total >= 25000) this.unlock('drift_25k');
      if (this.lastMedal === 1) this.unlock('gold');
      this.addXp(150 + (mode === 'race' ? Math.max(0, 8 - myPos) * 60 : 0) + game.drift.total / 40 + (this.lastMedal ? (4 - this.lastMedal) * 200 : 0));
      reward = Math.round(reward / 10) * 10;
      S.money += reward; S.stats.driftTotal += Math.round(game.drift.total);
      this.lastReward = reward;
      this.persist();
    }
    reward = this.lastReward;
    $('rTitle').textContent = mode === 'drift' ? 'DRIFT SONUÇLARI' : mode === 'time' ? 'ZAMANA KARŞI' : (myPos === 1 ? '🏆 ZAFER!' : 'YARIŞ BİTTİ');
    const body = $('rBody');
    if (mode === 'time') {
      body.innerHTML = `<table class="restable"><tr><th>EN İYİ TUR</th><th>REKOR</th><th>TOPLAM SÜRE</th></tr><tr class="me"><td class="p">${fmtTime(P.best)}</td><td>${fmtTime(this.save.best[game.cfg.trackId])}</td><td>${fmtTime(P.finishTime)}</td></tr></table>`;
    } else {
      const lead = st[0];
      const rows = st.map((e, i) => {
        let t;
        if (mode === 'drift') t = e.score.toLocaleString('tr-TR') + ' puan';
        else if (game.net) t = e.dnf ? 'DNF' : !e.finished ? 'yarışta…' : i === 0 ? '🏆 ' + fmtTime(e.time) : (lead && lead.finished && !lead.dnf ? '+' + Math.max(0, e.time - lead.time).toFixed(2) + ' sn' : fmtTime(e.time));
        else t = e.finished ? fmtTime(e.time) : (e.r.remote ? 'yarışta…' : 'DNF / yarışta');
        return `<tr class="${e.me ? 'me' : ''}"><td class="p">${i + 1}</td><td><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${e.color};margin-right:8px"></span>${esc(e.name)}</td><td class="muted">${esc(e.car)}</td><td>${t}</td><td class="muted">${mode === 'drift' ? '' : fmtTime(e.best)}</td></tr>`;
      }).join('');
      body.innerHTML = `<table class="restable"><tr><th>#</th><th>PİLOT</th><th>ARAÇ</th><th>${mode === 'drift' ? 'PUAN' : game.net ? 'FARK' : 'SÜRE'}</th><th>${mode === 'drift' ? '' : 'EN İYİ TUR'}</th></tr>${rows}</table>`;
    }
    if (game.cfg.career) {
      const md = this.lastMedal;
      body.innerHTML += md ? `<div class="medal-big" style="color:${MEDAL[md].c}">● ${MEDAL[md].n} MADALYA${this.lastMedalNew ? ' · YENİ!' : ''}</div>` : `<div class="medal-big muted">MADALYA YOK — tekrar dene</div>`;
    }
    body.innerHTML += `<div class="reward">KAZANÇ${game.drift.total > 0 ? ` <span class="muted">(drift bonusu dahil, ${Math.round(game.drift.total).toLocaleString('tr-TR')} puan)</span>` : ''}<b>+${money(reward)}</b></div>`;
    const btns = $('rBtns'); btns.innerHTML = '';
    if (game.net) {
      if (game.net.isHost) {
        btns.append(h('button', { class: 'cta', onclick: () => { sfx('go'); this.net.startRace(); } }, '↻ TEKRAR YARIŞ'));
        btns.append(h('button', { class: 'cta alt', onclick: () => this.net.backToLobby() }, 'LOBİYE DÖN'));
      }
      else btns.append(h('span', { class: 'muted' }, 'Host\'un lobiye dönmesi bekleniyor…'));
      btns.append(h('button', { class: 'cta alt', onclick: () => { this.endGame(); this.leaveMp(); this.go('menu'); } }, 'AYRIL'));
      btns.append(h('button', { class: 'cta alt', onclick: () => { if (game.startReplay()) $('results').classList.add('hidden'); } }, '▶ REPLAY'));
    } else {
      btns.append(h('button', { class: 'cta', onclick: () => { $('results').classList.add('hidden'); this.resultsShown = false; game.restart(); } }, 'TEKRAR'));
      btns.append(h('button', { class: 'cta alt', onclick: () => { if (game.startReplay()) $('results').classList.add('hidden'); } }, '▶ REPLAY'));
      if (game.cfg.career) btns.append(h('button', { class: 'cta alt', onclick: () => { this.endGame(); this.go('career'); } }, 'KARİYER'));
      btns.append(h('button', { class: 'cta alt', onclick: () => { this.endGame(); this.go('garage'); } }, 'GARAJ'));
      btns.append(h('button', { class: 'cta alt', onclick: () => { this.endGame(); this.go('menu'); } }, 'ANA MENÜ'));
    }
    $('results').classList.remove('hidden');
    // kazanç sayacı animasyonu
    const rb = body.querySelector('.reward b');
    if (rb && reward > 0) {
      const t0 = performance.now() + 800, dur = 1100; let lastTick = 0;
      rb.textContent = '+' + money(0);
      const step = (now) => {
        const k = Math.min(1, Math.max(0, (now - t0) / dur)), e = 1 - Math.pow(1 - k, 3);
        rb.textContent = '+' + money(Math.round(reward * e / 10) * 10);
        if (k > 0 && k < 1 && now - lastTick > 55) { sfx('tick'); lastTick = now; }
        if (k < 1 && rb.isConnected) requestAnimationFrame(step); else if (k >= 1) sfx('buy');
      };
      requestAnimationFrame(step);
    }
  }

  // ------------------------------------------------------------
  //  ÇOK OYUNCULU
  // ------------------------------------------------------------
  sandboxed() { try { return window.self !== window.top; } catch (e) { return true; } }

  myLook() {
    const car = carById(this.save.selected), cs = this.save.cars[car.id];
    return { carId: car.id, parts: cs.parts, tune: cs.tune, paint: cs.paint };
  }

  renderMp() {
    const inLobby = !!(this.net && this.net.active);
    $('mpEntry').classList.toggle('hidden', inLobby);
    $('mpLobby').classList.toggle('hidden', !inLobby);
    $('mpBrowse').classList.toggle('hidden', !this.room);
    // claude.ai içinde oda kanalı yoksa WebRTC de engelli: denemek yerine ne yapılacağını anlat
    const blocked = this.inClaude && this.roomReady && !this.room;
    const waiting = this.inClaude && !this.roomReady;
    $('mpHost').disabled = blocked || waiting; $('mpJoin').disabled = blocked || waiting;
    $('mpHelp').classList.toggle('hidden', !blocked);
    if (blocked) this.renderMpHelp();
    $('mpMode').textContent = this.room ? 'Bağlantı: Claude oda kanalı (sayfayı açık tutan arkadaşların lobini görür)' : blocked ? 'Bağlantı: bu görünümde kullanılamıyor' : waiting ? 'Bağlantı: Claude oda kanalı bekleniyor…' : 'Bağlantı: WebRTC (PeerJS) — davet linkiyle arkadaşın tek tıkla katılır';
    if (this.room && !this._lobWatch) {
      this._lobWatch = RoomNet.watchLobbies(this.room, (list) => { this.lobbies = list; this.renderLobbyList(); });
    }
    this.renderLobbyList();
    if (waiting) $('mpStatus').textContent = 'Çok oyunculu bağlantısı hazırlanıyor…';
    else if (blocked) $('mpStatus').textContent = '';
    else if (this.room) { if (!inLobby) $('mpStatus').textContent = ''; }
    else if (!Net.available()) $('mpStatus').textContent = 'Çok oyunculu kütüphanesi yüklenemedi. İnternet bağlantını kontrol et.';
    else if (this.sandboxed()) $('mpStatus').textContent = 'Bu görüntüleyici WebRTC bağlantılarına izin vermiyor olabilir. Bağlanamazsan oyunu kendi sunucunda aç (README: python3 -m http.server).';
    if (inLobby) this.renderLobby();
  }

  renderMpHelp() {
    const box = $('mpHelp'); if (box.dataset.done) return; box.dataset.done = '1';
    box.append(
      h('h3', {}, 'BU GÖRÜNÜMDE ÇOK OYUNCULU KAPALI'),
      h('p', { class: 'muted' }, 'claude.ai, oyunu herkese açık linkle ya da oturum açmadan açanlara oda kanalını vermiyor; tarayıcı içi WebRTC bağlantısı da burada engelli. İki yol var:'),
      h('ol', { class: 'mp-steps' },
        h('li', {}, h('b', {}, 'Davetle aç: '), 'oyunun sahibi Paylaş menüsünden arkadaşını e-postasıyla davet etsin; arkadaşın claude.ai hesabına giriş yapıp linki açsın. Sonra biri lobi kursun, diğeri “Açık Lobiler”den katılsın.'),
        h('li', {}, h('b', {}, 'Kendi sitende aç: '), 'oyunun zip’ini GitHub Pages, Netlify veya itch.io’ya yükle. Orada WebRTC çalışır: lobi kur, “KOPYALA” ile davet linkini arkadaşına at, tek tıkla katılsın.')));
  }

  renderLobbyList() {
    const box = $('mpList'); if (!box) return;
    box.innerHTML = '';
    const L = (this.lobbies || []).filter(l => l.open);
    if (!L.length) { box.append(h('p', { class: 'muted' }, 'Şu an açık lobi yok. İlk lobiyi sen kur — buraya düşer ve arkadaşların tek tıkla katılır.')); return; }
    for (const l of L) {
      const t = trackById(l.track);
      box.append(h('div', { class: 'lob-row' },
        h('div', { class: 'lob-info' }, h('b', {}, l.name + ' lobisi'), h('small', {}, `${t ? t.name : '—'} · ${MODES[l.mode] ? MODES[l.mode].name : 'Yarış'} · ${l.n}/8 oyuncu`)),
        h('span', { class: 'lob-code' }, l.code),
        h('button', { class: 'cta alt mini-cta', onclick: () => { $('mpCode').value = l.code; this.mpJoin(); } }, 'KATIL')));
    }
  }

  wireNet(net) {
    net.on('lobby', () => { if (this.screen === 'mp') this.renderLobby(); });
    net.on('chat', (m) => this.addChat(m));
    net.on('start', (msg) => {
      const L = msg.lobby;
      if (this.game) this.endGame();
      this.startGame({ mode: L.mode, trackId: L.track, laps: L.laps, tod: L.tod, weather: L.weather, opponents: 0, mp: { net, grid: msg.grid, players: msg.players } });
    });
    net.on('finish', (msg) => { if (this.game && msg.id !== net.myId) this.game.remoteFinish(msg); });
    net.on('go', (m) => { if (this.game && this.game.net === net) this.game.mpGo(m || {}); });
    net.on('loadinfo', (m) => { if (this.game) this.game.loadInfo = m; });
    net.on('order', (ids) => { if (this.game && this.game.net === net) this.game.setOrder(ids); });
    net.on('tolobby', () => { this.endGame(); this.go('mp'); });
    net.on('closed', (t) => { toast(t, 'bad'); this.endGame(); this.leaveMp(); this.go('mp'); });
    net.on('error', (t) => toast(t, 'bad'));
  }

  async mpHost() {
    $('mpStatus').textContent = 'Lobi oluşturuluyor…';
    const room = await this.roomP;
    const net = room ? new RoomNet(room) : new Net();
    this.wireNet(net);
    try {
      await net.host({ name: this.save.name, carId: this.save.selected, look: this.myLook() });
      this.net = net;
      const t = trackById(net.lobby.track);
      net.setLobby({ track: 'monaco', laps: 3, mode: 'race', tod: 'day', weather: 'clear' });
      $('mpChat').innerHTML = '';
      this.addChat({ sys: true, text: `Lobi hazır. Oda kodu: ${net.code} — arkadaşlarına gönder!` });
      $('mpStatus').textContent = '';
      this.renderMp();
    } catch (e) { $('mpStatus').textContent = this.netErr(e); }
  }

  netErr(e) {
    const m = (e && e.message) || String(e);
    if (/not_granted|revoked|WebRTC/i.test(m + ' ' + ((e && e.code) || '')) && this.inClaude) { $('mpHelp').classList.remove('hidden'); this.renderMpHelp(); return 'Bu görünümde bağlantı kurulamadı — aşağıdaki yollardan birini dene.'; }
    return m;
  }

  async mpJoin(retries = 0) {
    if (typeof retries !== 'number') retries = 0;
    if (this.joining) return; this.joining = true;
    const code = $('mpCode').value.trim().toUpperCase();
    $('mpStatus').textContent = 'Bağlanılıyor…';
    const room = await this.roomP;
    const net = room ? new RoomNet(room) : new Net();
    this.wireNet(net);
    try {
      await net.join(code, { name: this.save.name, carId: this.save.selected, look: this.myLook() });
      this.net = net;
      $('mpChat').innerHTML = '';
      this.addChat({ sys: true, text: `${code} odasına bağlandın.` });
      $('mpStatus').textContent = '';
      this.renderMp();
      this.pingT = setInterval(() => net.pingHost(), 2000);
      for (let k = 1; k <= 5; k++) setTimeout(() => net.pingHost(), k * 300); // saat senkronu için hızlı ilk ölçümler
    } catch (e) {
      try { net.leave(); } catch (_) { /* */ }
      const m = (e && e.message) || '';
      if (retries > 0 && /zaman aşımı|connect|Bağlantı hatası/i.test(m)) { this.joining = false; $('mpStatus').textContent = 'Tekrar deneniyor…'; setTimeout(() => this.mpJoin(retries - 1), 1200); return; }
      $('mpStatus').textContent = this.netErr(e);
    } finally { this.joining = false; }
  }

  leaveMp() {
    if (this.net) this.net.leave();
    this.net = null;
    clearInterval(this.pingT);
    $('mpEntry').classList.remove('hidden'); $('mpLobby').classList.add('hidden');
  }

  addChat(m) {
    const c = $('mpChat');
    c.append(m.sys ? h('div', { class: 'sys' }, m.text) : h('div', {}, h('b', {}, m.name + ': '), m.text));
    c.scrollTop = c.scrollHeight;
  }

  renderLobby() {
    const net = this.net; if (!net) return;
    $('mpRoom').textContent = net.code;
    const pl = $('mpPlayers'); pl.innerHTML = '';
    for (const p of net.players.values()) {
      const car = carById(p.look ? p.look.carId : p.carId);
      const col = p.look && p.look.paint ? p.look.paint.color : car.color;
      pl.append(h('div', { class: 'player' }, h('div', { class: 'sw', style: `background:${col}` }),
        h('div', {}, h('b', {}, p.name + (p.id === net.myId ? ' (sen)' : '')), h('small', {}, car.name + ' · ' + car.drive)),
        h('span', { class: 'st ' + (p.host ? 'h' : p.ready ? 'r' : 'w') }, p.host ? 'HOST' : p.ready ? 'HAZIR' : 'BEKLİYOR')));
    }
    const me = net.players.get(net.myId);
    $('mpReady').classList.toggle('hidden', net.isHost);
    $('mpReady').textContent = me && me.ready ? 'HAZIR ✔' : 'HAZIR';
    $('mpReady').classList.toggle('on', !!(me && me.ready));
    $('mpStart').classList.toggle('hidden', !net.isHost);
    const o = $('mpOpts'); o.innerHTML = '';
    const L = net.lobby;
    const seg = (label, key, opts) => {
      const s = h('div', { class: 'seg' });
      for (const [v, l] of opts) s.append(h('button', { class: L[key] === v ? 'on' : '', disabled: !net.isHost, onclick: () => net.setLobby({ [key]: v, ...(key === 'track' ? { tod: trackById(v).tod } : {}) }) }, l));
      o.append(h('div', { class: 'opt' }, h('label', {}, label), s));
    };
    seg('PİST', 'track', TRACKS.map(t => [t.id, t.name.split(' ')[0]]));
    seg('MOD', 'mode', [['race', 'Yarış'], ['drift', 'Drift Battle']]);
    if (L.mode === 'race') seg('TUR', 'laps', [[1, '1'], [2, '2'], [3, '3'], [5, '5']]);
    seg('SAAT', 'tod', [['day', 'Gündüz'], ['sunset', 'Gün B.'], ['night', 'Gece']]);
    seg('HAVA', 'weather', [['clear', 'Açık'], ['rain', 'Yağmur']]);
    if (!net.isHost) o.append(h('p', { class: 'muted' }, 'Ayarları sadece host değiştirebilir. Aracını garajdan değiştirip buraya dönebilirsin.'));
    const updCar = h('button', { class: 'mini', onclick: () => { net.updateMe({ carId: this.save.selected, look: this.myLook(), name: this.save.name }); toast('Araç bilgisi güncellendi', 'good'); } }, 'ARACIMI GÜNCELLE');
    o.append(updCar);
  }

  // ------------------------------------------------------------
  loop(now) {
    requestAnimationFrame(this.loop);
    let dt = (now - this.last) / 1000; this.last = now;
    if (this.pendingJoin) {
      // sayfa akıcılaşana kadar (ya da en fazla 15 sn) bekle, sonra davet koduyla katıl
      const pj = this.pendingJoin;
      pj.smooth = dt < 0.12 ? pj.smooth + 1 : 0;
      if (pj.smooth > 45 || now - pj.t0 > 15000) { this.pendingJoin = null; this.mpJoin(1); }
    }
    if (dt > 0.1) dt = 0.1;
    if (this.screen === 'loading') {
      // açılış
      $('loadFill').style.width = '100%';
      this.bootT = this.bootT || now;
      if (now - this.bootT > 700) {
        $('loading').classList.remove('show'); this.showScreen('menu');
        if (this.autoJoin) {
          // açılıştaki ağır doku/shader üretimi bitince bağlan (ana iş parçacığı meşgulken ICE zaman aşımına düşebiliyor)
          const c = this.autoJoin; this.autoJoin = null; this.go('mp'); this.renderMp(); $('mpCode').value = c;
          $('mpStatus').textContent = 'Davet linki: ' + c + ' lobisine bağlanılıyor…';
          this.pendingJoin = { t0: performance.now(), smooth: 0 };
        }
      }
    }
    if (this.game) {
      try { this.game.update(dt); } catch (e) { console.error(e); toast('Hata: ' + e.message, 'bad'); this.endGame(); this.go('menu'); }
    } else {
      this.showroom.update(dt);
      this.gfx.render(dt, { speed: 0 });
    }
  }
}

const REWARD = [6000, 4200, 3000, 2000, 1400, 1000, 700, 500];
function fmtTune(v, it) {
  const d = it.s < 0.1 ? 2 : it.s < 1 ? 1 : 0;
  return (+v).toFixed(d) + ' ' + it.u;
}

document.getElementById('loadText').textContent = 'Araç modelleri yükleniyor…';
loadCarKits(CARS.filter((c, i, a) => c.model && a.findIndex(o => o.model === c.model) === i).map(c => ({ id: c.model, url: 'models/' + c.model + '.glb', credit: c.credit })), (f) => { document.getElementById('loadFill').style.width = Math.round(f * 90) + '%'; }).then(() => {
  for (const c of CARS) if (c.model) applyKitDims(c, carKit(c.model));
  try {
    window.app = new App();
  } catch (e) {
    console.error(e);
    document.getElementById('loadText').textContent = 'WebGL başlatılamadı: ' + e.message;
  }
});
