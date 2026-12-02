// ============================================================
//  APEX RACING — hesaplar: kayıt / giriş, hesaba bağlı ilerleme,
//  cihazlar arası taşıma kodu. Sunucu yok: hesaplar bu tarayıcıda
//  saklanır, şifreler PBKDF2 ile özetlenir (düz metin tutulmaz).
// ============================================================
const ACC_KEY = 'apexdrift.accounts.v1';
const GUEST_KEY = 'apexdrift.save.v1';

function readDb() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(ACC_KEY)); } catch (e) { d = null; }
  if (!d || typeof d !== 'object' || typeof d.users !== 'object') d = { users: {}, current: null };
  return d;
}
function writeDb(d) {
  try { localStorage.setItem(ACC_KEY, JSON.stringify(d)); return true; } catch (e) { return false; }
}
const keyOf = (name) => String(name || '').trim().toLocaleLowerCase('tr-TR');
const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); };
const unb64 = (s) => { const r = atob(s); const a = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; };

async function hashPass(pass, saltB64) {
  const salt = unb64(saltB64);
  if (window.crypto && crypto.subtle) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, key, 256);
    return 'p2:' + b64(bits);
  }
  // güvenli olmayan bağlamda (http) yedek: yinelemeli FNV — yalnızca yerel kullanım için
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const str = pass + '|' + saltB64;
  for (let k = 0; k < 20000; k++) for (let i = 0; i < str.length; i++) { h1 = Math.imul(h1 ^ str.charCodeAt(i), 16777619) >>> 0; h2 = Math.imul(h2 ^ (h1 >>> 7), 2246822519) >>> 0; }
  return 'f1:' + h1.toString(16) + h2.toString(16);
}
function newSalt() { const a = new Uint8Array(16); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; }); return b64(a); }

async function pack(obj) {
  const json = JSON.stringify(obj);
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
      const buf = await new Response(cs).arrayBuffer();
      return 'APX1.' + b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (e) { /* düz */ }
  }
  return 'APX0.' + btoa(unescape(encodeURIComponent(json)));
}
async function unpack(code) {
  code = String(code || '').replace(/\s+/g, '');
  if (code.startsWith('APX0.')) return JSON.parse(decodeURIComponent(escape(atob(code.slice(5)))));
  if (!code.startsWith('APX1.')) throw new Error('Bu bir APEX taşıma kodu değil.');
  let s = code.slice(5).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const ds = new Blob([unb64(s)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(ds).text());
}

export class Accounts {
  constructor() { this.db = readDb(); }
  get user() { const k = this.db.current; return k && this.db.users[k] ? this.db.users[k] : null; }
  get name() { const u = this.user; return u ? u.name : null; }
  list() { return Object.values(this.db.users).map(u => ({ name: u.name, created: u.created, last: u.last })); }

  // data.js için kayıt yuvası: girişliyse hesaba, değilse misafir anahtarına yazar
  slot() {
    const u = this.user;
    if (!u) return null;
    return {
      read: () => (u.save ? JSON.parse(JSON.stringify(u.save)) : null),
      write: (s) => { u.save = s; u.updated = Date.now(); if (!writeDb(this.db)) console.warn('hesap kaydı yazılamadı'); },
    };
  }

  validName(name) {
    const n = String(name || '').trim();
    if (n.length < 3 || n.length > 16) return 'Kullanıcı adı 3–16 karakter olmalı.';
    if (!/^[\p{L}\p{N}_. -]+$/u.test(n)) return 'Kullanıcı adında sadece harf, rakam, boşluk, _ . - kullan.';
    return null;
  }

  async register(name, pass, guestSave) {
    const err = this.validName(name); if (err) throw new Error(err);
    if (String(pass || '').length < 4) throw new Error('Şifre en az 4 karakter olmalı.');
    const k = keyOf(name);
    if (this.db.users[k]) throw new Error('Bu kullanıcı adı bu cihazda zaten var. Giriş yap.');
    const salt = newSalt();
    const u = { name: name.trim(), salt, hash: await hashPass(pass, salt), created: Date.now(), last: Date.now(), updated: Date.now(), save: guestSave ? JSON.parse(JSON.stringify(guestSave)) : null };
    if (u.save) u.save.name = u.name;
    this.db.users[k] = u; this.db.current = k;
    if (!writeDb(this.db)) throw new Error('Tarayıcı depolaması dolu ya da kapalı; hesap kaydedilemedi.');
    return u;
  }

  async login(name, pass) {
    const k = keyOf(name), u = this.db.users[k];
    if (!u) throw new Error('Bu cihazda böyle bir hesap yok. Kayıt ol ya da taşıma koduyla hesabını getir.');
    if (await hashPass(pass, u.salt) !== u.hash) throw new Error('Şifre yanlış.');
    u.last = Date.now(); this.db.current = k; writeDb(this.db);
    return u;
  }

  logout() { this.db.current = null; writeDb(this.db); }

  async changePass(oldPass, newPass) {
    const u = this.user; if (!u) throw new Error('Giriş yapılmamış.');
    if (await hashPass(oldPass, u.salt) !== u.hash) throw new Error('Mevcut şifre yanlış.');
    if (String(newPass || '').length < 4) throw new Error('Yeni şifre en az 4 karakter olmalı.');
    u.salt = newSalt(); u.hash = await hashPass(newPass, u.salt); writeDb(this.db);
  }

  async remove(pass) {
    const u = this.user; if (!u) return;
    if (await hashPass(pass, u.salt) !== u.hash) throw new Error('Şifre yanlış.');
    delete this.db.users[this.db.current]; this.db.current = null; writeDb(this.db);
  }

  // taşıma kodu: hesap (şifre özeti dahil) + ilerleme; başka cihazda aynı şifreyle açılır
  async exportCode() {
    const u = this.user; if (!u) throw new Error('Giriş yapılmamış.');
    return pack({ v: 1, name: u.name, salt: u.salt, hash: u.hash, created: u.created, updated: u.updated || Date.now(), save: u.save });
  }
  async importCode(code, pass) {
    const o = await unpack(code);
    if (!o || typeof o.name !== 'string' || typeof o.hash !== 'string' || typeof o.salt !== 'string') throw new Error('Kod bozuk ya da eksik.');
    const err = this.validName(o.name); if (err) throw new Error('Koddaki kullanıcı adı geçersiz.');
    if (await hashPass(pass, o.salt) !== o.hash) throw new Error('Şifre bu hesaba ait değil.');
    if (o.save != null && typeof o.save !== 'object') throw new Error('Koddaki ilerleme bozuk.');
    const k = keyOf(o.name), cur = this.db.users[k];
    const replaced = !!cur;
    if (cur && (cur.updated || 0) > (o.updated || 0) && !confirm(`Bu cihazdaki "${o.name}" hesabı koddakinden daha yeni. Yine de koddaki ilerlemeyle değiştirilsin mi?`)) throw new Error('İçe aktarma iptal edildi.');
    this.db.users[k] = { name: o.name, salt: o.salt, hash: o.hash, created: o.created || Date.now(), last: Date.now(), updated: o.updated || Date.now(), save: o.save || null };
    this.db.current = k;
    if (!writeDb(this.db)) throw new Error('Tarayıcı depolaması dolu ya da kapalı.');
    return { name: o.name, replaced };
  }

  guestSave() { try { return JSON.parse(localStorage.getItem(GUEST_KEY)); } catch (e) { return null; } }
}
