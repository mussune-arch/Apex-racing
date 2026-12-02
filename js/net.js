// ============================================================
//  APEX DRIFT — çok oyunculu (PeerJS / WebRTC, host-merkezli)
// ============================================================
const PREFIX = 'apexdrift-v1-';
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function code5() { let s = ''; for (let i = 0; i < 5; i++) s += ALPH[Math.floor(Math.random() * ALPH.length)]; return s; }

export class Net {
  constructor() {
    this.peer = null; this.isHost = false; this.code = null; this.myId = null;
    this.conns = new Map();   // host: id -> conn
    this.hostConn = null;     // client
    this.players = new Map(); // id -> {id,name,carId,look,ready}
    this.lobby = { track: 'monaco', laps: 3, mode: 'race', tod: 'day', weather: 'clear' };
    this.states = new Map();  // id -> {s, t}
    this.handlers = {};
    this.active = false;
    // senkron başlangıç / bitiş sırası
    this.grid = []; this.loaded = new Set(); this.goSent = false; this.goReceived = false; this.order = []; this.goTimer = 0; this.ping = 0;
  }

  static available() { return typeof window.Peer === 'function'; }

  on(t, fn) { this.handlers[t] = fn; }
  emit(t, d) { const f = this.handlers[t]; if (f) f(d); }

  host(me) {
    return new Promise((resolve, reject) => {
      if (!Net.available()) return reject(new Error('PeerJS yüklenemedi (internet bağlantısı gerekli).'));
      let tries = 0;
      const attempt = () => {
        const code = code5();
        const peer = new window.Peer(PREFIX + code, { debug: 0 });
        let opened = false;
        peer.on('open', (id) => {
          opened = true;
          this.peer = peer; this.isHost = true; this.code = code; this.myId = id; this.active = true;
          this.players.clear();
          this.players.set(id, { ...me, id, ready: true, host: true });
          peer.on('connection', (conn) => this.acceptConn(conn));
          resolve(code);
          this.broadcastLobby();
        });
        peer.on('error', (err) => {
          if (!opened && err.type === 'unavailable-id' && tries++ < 5) { peer.destroy(); attempt(); return; }
          if (!opened) { peer.destroy(); reject(new Error(this.errText(err))); return; }
          this.emit('error', this.errText(err));
        });
        peer.on('disconnected', () => { if (this.active) try { peer.reconnect(); } catch (e) { /* */ } });
      };
      attempt();
    });
  }

  acceptConn(conn) {
    conn.on('open', () => { /* hello bekleniyor */ });
    conn.on('data', (msg) => this.onHostData(conn, msg));
    conn.on('close', () => this.dropPlayer(conn.peer));
    conn.on('error', () => this.dropPlayer(conn.peer));
  }

  dropPlayer(id) {
    if (!this.players.has(id)) return;
    const p = this.players.get(id);
    this.players.delete(id); this.conns.delete(id); this.states.delete(id);
    if (this.inRace && !this.goSent && this.grid.every(g => this.loaded.has(g) || !this.players.has(g))) setTimeout(() => this.sendGo(), 0);
    this.emit('chat', { sys: true, text: `${p.name} ayrıldı.` });
    this.broadcast({ t: 'chat', sys: true, text: `${p.name} ayrıldı.` });
    this.broadcastLobby();
  }

  onHostData(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const id = conn.peer;
    switch (msg.t) {
      case 'hello': {
        if (this.players.size >= 8) { conn.send({ t: 'reject', reason: 'Lobi dolu (8/8).' }); setTimeout(() => conn.close(), 300); return; }
        if (this.inRace) { conn.send({ t: 'reject', reason: 'Yarış devam ediyor, biraz sonra tekrar dene.' }); setTimeout(() => conn.close(), 300); return; }
        this.conns.set(id, conn);
        this.players.set(id, { id, name: String(msg.name || 'Pilot').slice(0, 16), carId: msg.carId, look: msg.look, ready: false });
        conn.send({ t: 'welcome', id, code: this.code });
        this.broadcastLobby();
        const txt = `${this.players.get(id).name} lobiye katıldı.`;
        this.emit('chat', { sys: true, text: txt });
        this.broadcast({ t: 'chat', sys: true, text: txt }, id);
        break;
      }
      case 'update': {
        const p = this.players.get(id); if (!p) return;
        if (msg.carId) p.carId = msg.carId;
        if (msg.look) p.look = msg.look;
        if (typeof msg.ready === 'boolean') p.ready = msg.ready;
        if (msg.name) p.name = String(msg.name).slice(0, 16);
        this.broadcastLobby();
        break;
      }
      case 'chat': {
        const p = this.players.get(id); if (!p) return;
        const m = { t: 'chat', name: p.name, text: String(msg.text || '').slice(0, 200) };
        this.emit('chat', m); this.broadcast(m);
        break;
      }
      case 'state': {
        this.states.set(id, { s: msg.s, t: performance.now() });
        break;
      }
      case 'finish': {
        this.emit('finish', { id, ...msg });
        this.broadcast({ t: 'finish', id, time: msg.time, best: msg.best, score: msg.score, dnf: !!msg.dnf }, id);
        if (!msg.dnf) this.addOrder(id);
        break;
      }
      case 'ping': conn.send({ t: 'pong', ts: msg.ts, hn: Date.now() }); break;
      case 'loaded': this.markLoaded(id); break;
    }
  }

  // ---- senkron başlangıç: herkes yüklenince host aynı anda "go" yollar
  resetRaceSync(grid) {
    this.grid = grid.slice(); this.loaded = new Set(); this.goSent = false; this.goReceived = false; this.order = [];
    clearTimeout(this.goTimer);
    if (this.isHost) this.goTimer = setTimeout(() => this.sendGo(), 25000); // yavaş yükleyen beklenmez
  }
  markLoaded(id) {
    if (!this.isHost) return;
    this.loaded.add(id);
    this.emit('loadinfo', { n: this.loaded.size, of: this.grid.length });
    this.broadcast({ t: 'loadinfo', n: this.loaded.size, of: this.grid.length });
    if (this.grid.every(g => this.loaded.has(g) || !this.players.has(g))) this.sendGo();
  }
  sendGo() {
    if (!this.isHost || this.goSent || !this.inRace) return;
    this.goSent = true; clearTimeout(this.goTimer);
    const at = Date.now() + 1500; // herkes kendi saatinde aynı anda başlasın
    this.broadcast({ t: 'go', at });
    this.goReceived = true; this.goAt = at; this.emit('go', { at, off: 0 });
  }
  sendLoaded() {
    if (this.isHost) this.markLoaded(this.myId);
    else if (this.hostConn && this.hostConn.open) this.hostConn.send({ t: 'loaded' });
  }
  addOrder(id) {
    if (!this.isHost || this.order.includes(id)) return;
    this.order.push(id);
    this.broadcast({ t: 'order', order: this.order });
    this.emit('order', this.order.slice());
  }

  broadcast(msg, except) {
    if (!this.isHost) return;
    for (const [id, c] of this.conns) if (id !== except && c.open) { try { c.send(msg); } catch (e) { /* */ } }
  }

  lobbyMsg() { return { t: 'lobby', players: [...this.players.values()], lobby: this.lobby, hostId: this.myId }; }
  broadcastLobby() {
    const m = this.lobbyMsg();
    this.broadcast(m);
    this.emit('lobby', m);
  }

  join(code, me) {
    return new Promise((resolve, reject) => {
      if (!Net.available()) return reject(new Error('PeerJS yüklenemedi (internet bağlantısı gerekli).'));
      code = String(code || '').trim().toUpperCase();
      if (code.length !== 5) return reject(new Error('Oda kodu 5 karakter olmalı.'));
      const peer = new window.Peer({ debug: 0 });
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; peer.destroy(); reject(new Error('Bağlantı zaman aşımına uğradı.')); } }, 30000);
      peer.on('open', (id) => {
        this.peer = peer; this.myId = id; this.isHost = false; this.code = code;
        const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
        this.hostConn = conn;
        conn.on('open', () => conn.send({ t: 'hello', name: me.name, carId: me.carId, look: me.look }));
        conn.on('data', (msg) => {
          if (msg.t === 'welcome') { if (!done) { done = true; clearTimeout(timer); this.active = true; resolve(code); } return; }
          if (msg.t === 'reject') { if (!done) { done = true; clearTimeout(timer); peer.destroy(); reject(new Error(msg.reason)); } return; }
          this.onClientData(msg);
        });
        conn.on('close', () => { if (this.active) { this.active = false; this.emit('closed', 'Host bağlantısı kapandı.'); } });
      });
      peer.on('error', (err) => {
        if (!done) { done = true; clearTimeout(timer); peer.destroy(); reject(new Error(this.errText(err))); return; }
        this.emit('error', this.errText(err));
      });
    });
  }

  onClientData(msg) {
    switch (msg.t) {
      case 'lobby':
        this.players.clear(); for (const p of msg.players) this.players.set(p.id, p);
        this.lobby = msg.lobby; this.hostId = msg.hostId;
        this.emit('lobby', msg); break;
      case 'chat': this.emit('chat', msg); break;
      case 'start': this.resetRaceSync(msg.grid || []); this.emit('start', msg); break;
      case 'go': if (!this.goReceived) { this.goReceived = true; this.goAt = msg.at; this.emit('go', { at: msg.at, off: this.clockOff || 0, lat: Math.min(0.4, (this.ping || 0) / 2000) }); } break;
      case 'loadinfo': this.emit('loadinfo', { n: msg.n, of: msg.of }); break;
      case 'order': if (Array.isArray(msg.order)) { this.order = msg.order.slice(0, 8); this.emit('order', this.order.slice()); } break;
      case 'states': {
        const now = performance.now();
        for (const id in msg.s) if (id !== this.myId) this.states.set(id, { s: msg.s[id], t: now });
        break;
      }
      case 'finish': this.emit('finish', msg); break;
      case 'tolobby': this.emit('tolobby', msg); break;
      case 'pong': {
        // RTT + saat farkı (NTP benzeri): en düşük gecikmeli örneğe güven
        const rtt = performance.now() - msg.ts; this.ping = rtt;
        if (typeof msg.hn === 'number' && (this.bestRtt == null || rtt <= this.bestRtt * 1.3)) { this.bestRtt = Math.min(this.bestRtt ?? rtt, rtt); this.clockOff = msg.hn + rtt / 2 - Date.now(); }
        break;
      }
    }
  }

  // ---- ortak API
  sendChat(text) {
    if (this.isHost) { const m = { t: 'chat', name: this.players.get(this.myId).name, text }; this.emit('chat', m); this.broadcast(m); }
    else if (this.hostConn) this.hostConn.send({ t: 'chat', text });
  }
  updateMe(data) {
    if (this.isHost) { Object.assign(this.players.get(this.myId), data); this.broadcastLobby(); }
    else if (this.hostConn && this.hostConn.open) this.hostConn.send({ t: 'update', ...data });
  }
  setLobby(data) { if (!this.isHost) return; Object.assign(this.lobby, data); this.broadcastLobby(); }
  startRace() {
    if (!this.isHost) return;
    const grid = [...this.players.keys()];
    const msg = { t: 'start', lobby: this.lobby, grid, players: [...this.players.values()] };
    this.inRace = true;
    this.states.clear();
    this.resetRaceSync(grid);
    this.broadcast(msg); this.emit('start', msg);
  }
  backToLobby() { if (!this.isHost) return; this.inRace = false; clearTimeout(this.goTimer); this.broadcast({ t: 'tolobby' }); this.emit('tolobby', {}); this.broadcastLobby(); }
  sendState(s) {
    if (this.isHost) {
      this.states.set(this.myId, { s, t: performance.now() });
      const all = {};
      for (const [id, v] of this.states) all[id] = v.s;
      this.broadcast({ t: 'states', s: all });
    } else if (this.hostConn && this.hostConn.open) this.hostConn.send({ t: 'state', s });
  }
  sendFinish(data) {
    if (this.isHost) { this.emit('finish', { id: this.myId, ...data }); this.broadcast({ t: 'finish', id: this.myId, ...data }); if (!data.dnf) this.addOrder(this.myId); }
    else if (this.hostConn) this.hostConn.send({ t: 'finish', ...data });
  }
  pingHost() { if (!this.isHost && this.hostConn && this.hostConn.open) this.hostConn.send({ t: 'ping', ts: performance.now() }); }

  leave() {
    this.active = false;
    try { if (this.hostConn) this.hostConn.close(); } catch (e) { /* */ }
    for (const c of this.conns.values()) try { c.close(); } catch (e) { /* */ }
    try { if (this.peer) this.peer.destroy(); } catch (e) { /* */ }
    this.peer = null; this.conns.clear(); this.players.clear(); this.states.clear(); this.hostConn = null; this.isHost = false; this.inRace = false;
  }

  errText(err) {
    const t = err && err.type;
    if (t === 'peer-unavailable') return 'Bu kodla bir lobi bulunamadı.';
    if (t === 'network' || t === 'server-error' || t === 'socket-error') return 'Eşleştirme sunucusuna ulaşılamadı. İnternet bağlantını kontrol et.';
    if (t === 'browser-incompatible') return 'Tarayıcın WebRTC desteklemiyor.';
    return 'Bağlantı hatası: ' + (err && (err.message || err.type) || 'bilinmiyor');
  }
}

// ============================================================
//  RoomNet — claude.ai artifact "room" kanalı üzerinden çok oyunculu
//  (WebRTC'nin engellendiği görüntüleyicide çalışır). Her şey presence ile
//  taşınır: oyuncu bilgisi, lobi ayarları, yarış durumu, sohbet, bitiş.
// ============================================================
export class RoomNet {
  constructor(room) {
    this.room = room; this.r = null;
    this.peer = null; this.isHost = false; this.code = null; this.myId = null;
    this.players = new Map();
    this.lobby = { track: 'monaco', laps: 3, mode: 'race', tod: 'day', weather: 'clear' };
    this.states = new Map();
    this.handlers = {};
    this.active = false; this.inRace = false;
    this.kind = 'room';
    this.chatN = 0; this.myChat = []; this.seenChat = new Map();
    this.startE = 0; this.lastStartE = 0; this.seenFin = new Set();
    this.me = null; this.lastSig = ''; this.hostId = null; this.ping = 0;
    this._unsub = null;
    this.grid = []; this.goSent = false; this.goReceived = false; this.order = []; this.goTimer = 0; this.lastLoadN = -1; this.ordSig = '';
  }
  static available() { return true; }
  on(t, fn) { this.handlers[t] = fn; }
  emit(t, d) { const f = this.handlers[t]; if (f) f(d); }

  // ---- lobi listesi (ana oda)
  static watchLobbies(room, fn) {
    return room.onPeers((ch) => {
      const list = [];
      for (const p of ch.peers) {
        const h = p.presence && p.presence.hosting;
        if (!h || typeof h !== 'object' || p.sameTab) continue;
        if (typeof h.code !== 'string' || !/^[A-Z2-9]{5}$/.test(h.code)) continue;
        list.push({ code: h.code, name: String(h.name || 'Pilot').slice(0, 16), track: String(h.track || ''), n: Math.max(1, Math.min(8, +h.n || 1)), open: h.open !== false, mode: String(h.mode || 'race') });
      }
      fn(list);
    });
  }
  advertise() {
    if (!this.isHost) return;
    this.room.presence({ hosting: { code: this.code, name: this.me.name, track: this.lobby.track, mode: this.lobby.mode, n: this.players.size, open: !this.inRace && this.players.size < 8 } }).catch(() => {});
  }

  async enter(code) {
    this.r = await this.room.join('apex-' + code.toLowerCase());
    this.code = code; this.active = true;
    this._unsub = this.r.onPeers((ch) => this.onPeers(ch));
  }
  pub(patch) { if (this.r) this.r.presence(patch).catch(() => {}); }
  myP() { return { name: this.me.name, carId: this.me.carId, look: this.me.look, ready: !!this.me.ready, host: this.isHost }; }

  async host(me) {
    this.me = { ...me, ready: true }; this.isHost = true;
    let code = code5();
    await this.enter(code);
    // kod çakışması: odada zaten bir host varsa yeni kod
    await new Promise(r => setTimeout(r, 1200));
    if (this.r.peers().some(p => !p.sameTab && p.presence && p.presence.p && p.presence.p.host)) {
      await this.r.leave(); code = code5(); await this.enter(code);
    }
    this.pub({ p: this.myP(), lobby: this.lobby, start: null, chat: [] });
    this.advertise();
    this.refresh();
    return code;
  }

  join(code, me) {
    code = String(code || '').trim().toUpperCase();
    if (code.length !== 5) return Promise.reject(new Error('Oda kodu 5 karakter olmalı.'));
    this.me = { ...me, ready: false }; this.isHost = false;
    return new Promise(async (resolve, reject) => {
      try { await this.enter(code); } catch (e) { reject(new Error('Odaya girilemedi (' + (e && e.code || 'hata') + ').')); return; }
      const t0 = performance.now();
      const check = () => {
        const host = this.r.peers().find(p => !p.sameTab && p.presence && p.presence.p && p.presence.p.host);
        if (host) {
          const n = this.r.peers().filter(p => p.presence && p.presence.p).length;
          if (n >= 8) { this.leave(); reject(new Error('Lobi dolu (8/8).')); return; }
          if (host.presence.start) { this.leave(); reject(new Error('Yarış devam ediyor, biraz sonra tekrar dene.')); return; }
          this.lastStartE = 0;
          this.pub({ p: this.myP(), chat: [] });
          resolve(code);
          return;
        }
        if (performance.now() - t0 > 9000) { this.leave(); reject(new Error('Bu kodla bir lobi bulunamadı.')); return; }
        setTimeout(check, 300);
      };
      check();
    });
  }

  onPeers(ch) {
    for (const p of ch.peers) if (p.sameTab) this.myId = p.peer;
    for (const p of ch.left) {
      const pl = this.players.get(p.peer);
      if (pl) this.emit('chat', { sys: true, text: `${pl.name} ayrıldı.` });
      if (!this.isHost && pl && pl.host && this.active) { this.active = false; this.emit('closed', 'Host lobiden ayrıldı.'); return; }
    }
    this.refresh();
  }

  refresh() {
    if (!this.r) return;
    const peers = this.r.peers();
    const players = new Map();
    let host = null;
    for (const p of peers) {
      const P = p.presence && p.presence.p;
      if (!P || typeof P !== 'object') continue;
      const id = p.sameTab ? (this.myId = p.peer) : p.peer;
      const prev = this.players.get(id);
      if (!prev && !p.sameTab && this.active) this.emit('chat', { sys: true, text: `${String(P.name || 'Pilot').slice(0, 16)} lobiye katıldı.` });
      players.set(id, { id, name: String(P.name || 'Pilot').slice(0, 16), carId: P.carId, look: P.look, ready: !!P.ready, host: !!P.host });
      if (P.host) { if (!host || p.sameTab) host = p; }
      // durum
      const s = p.presence.s;
      if (s && !p.sameTab) { const old = this.states.get(id); if (!old || old.s !== s) this.states.set(id, { s, t: performance.now() }); }
      // sohbet
      const chat = p.presence.chat;
      if (Array.isArray(chat) && !p.sameTab) {
        const seen = this.seenChat.get(id) || 0; let mx = seen;
        for (const m of chat) if (m && +m.i > seen) { mx = Math.max(mx, +m.i); this.emit('chat', { name: String(P.name || 'Pilot').slice(0, 16), text: String(m.t || '').slice(0, 200) }); }
        this.seenChat.set(id, mx);
      }
      // bitiş
      const fin = p.presence.fin;
      if (fin && !p.sameTab && fin.e === this.lastStartE && !this.seenFin.has(id + ':' + fin.e)) { this.seenFin.add(id + ':' + fin.e); this.emit('finish', { id, time: fin.time, best: fin.best, score: fin.score, dnf: !!fin.dnf }); if (this.isHost && !fin.dnf) this.addOrder(id); }
    }
    for (const id of [...this.states.keys()]) if (!players.has(id)) this.states.delete(id);
    this.players = players;
    if (host) {
      this.hostId = host.sameTab ? this.myId : host.peer;
      if (!this.isHost) {
        if (host.presence.lobby) this.lobby = { ...this.lobby, ...host.presence.lobby };
        const st = host.presence.start;
        if (st && st.e && st.e !== this.lastStartE) { this.lastStartE = st.e; this.inRace = true; this.seenFin.clear(); this.grid = st.grid || []; this.goReceived = false; this.order = []; this.emit('start', { lobby: st.lobby, grid: st.grid, players: [...players.values()] }); }
        if (!st && this.inRace) { this.inRace = false; this.emit('tolobby', {}); }
        // senkron başlangıç ve bitiş sırası (host'un presence'ından)
        if (this.inRace && host.presence.go === this.lastStartE && !this.goReceived) { this.goReceived = true; this.goAt = host.presence.goAt; this.emit('go', { at: host.presence.goAt, off: 0 }); }
        const li = host.presence.li;
        if (this.inRace && li && li.e === this.lastStartE && li.n !== this.lastLoadN) { this.lastLoadN = li.n; this.emit('loadinfo', { n: li.n, of: li.of }); }
        const ord = host.presence.ord;
        if (ord && ord.e === this.lastStartE && Array.isArray(ord.ids)) { const sig = ord.ids.join(','); if (sig !== this.ordSig) { this.ordSig = sig; this.order = ord.ids.slice(0, 8); this.emit('order', this.order.slice()); } }
      } else if (this.inRace) {
        // host: kim yükledi?
        let n = 0; for (const p of peers) { if (p.presence && p.presence.ld === this.lastStartE && this.grid.includes(p.sameTab ? this.myId : p.peer)) n++; }
        const alive = this.grid.filter(g => players.has(g)).length;
        if (n !== this.lastLoadN) { this.lastLoadN = n; this.pub({ li: { e: this.lastStartE, n, of: alive } }); this.emit('loadinfo', { n, of: alive }); }
        if (n >= alive && alive > 0) this.sendGo();
      }
    }
    const sig = JSON.stringify([...players.values()].map(p => [p.id, p.name, p.carId, p.ready, p.host])) + JSON.stringify(this.lobby);
    if (sig !== this.lastSig) { this.lastSig = sig; this.emit('lobby', { players: [...players.values()], lobby: this.lobby, hostId: this.hostId }); if (this.isHost) this.advertise(); }
  }

  sendChat(text) {
    text = String(text).slice(0, 200);
    this.myChat.push({ i: ++this.chatN, t: text.slice(0, 140) }); this.myChat = this.myChat.slice(-4);
    this.pub({ chat: this.myChat });
    this.emit('chat', { name: this.me.name, text });
  }
  updateMe(data) { Object.assign(this.me, data); this.pub({ p: this.myP() }); setTimeout(() => this.refresh(), 0); }
  setLobby(data) { if (!this.isHost) return; Object.assign(this.lobby, data); this.pub({ lobby: this.lobby }); setTimeout(() => this.refresh(), 0); this.advertise(); }
  sendLoaded() { this.pub({ ld: this.lastStartE }); setTimeout(() => this.refresh(), 0); }
  sendGo() {
    if (!this.isHost || this.goSent || !this.inRace) return;
    this.goSent = true; clearTimeout(this.goTimer);
    const at = Date.now() + 1500;
    this.pub({ go: this.lastStartE, goAt: at });
    this.goReceived = true; this.goAt = at; this.emit('go', { at, off: 0 });
  }
  addOrder(id) {
    if (!this.isHost || this.order.includes(id)) return;
    this.order.push(id);
    this.pub({ ord: { e: this.lastStartE, ids: this.order.slice(0, 8) } });
    this.emit('order', this.order.slice());
  }
  startRace() {
    if (!this.isHost) return;
    const grid = [...this.players.keys()];
    const e = Date.now();
    this.lastStartE = e; this.inRace = true; this.states.clear(); this.seenFin.clear();
    this.grid = grid; this.goSent = false; this.goReceived = false; this.order = []; this.lastLoadN = -1;
    clearTimeout(this.goTimer); this.goTimer = setTimeout(() => this.sendGo(), 25000);
    this.pub({ start: { e, lobby: this.lobby, grid }, fin: null, go: null, ord: null, li: null, ld: null });
    this.advertise();
    this.emit('start', { lobby: this.lobby, grid, players: [...this.players.values()] });
  }
  backToLobby() { if (!this.isHost) return; this.inRace = false; clearTimeout(this.goTimer); this.pub({ start: null, s: null, fin: null, go: null, ord: null, li: null }); this.advertise(); this.emit('tolobby', {}); }
  sendState(s) { this.pub({ s }); }
  sendFinish(data) { this.pub({ fin: { e: this.lastStartE, time: data.time, best: data.best, score: data.score, dnf: !!data.dnf } }); if (this.isHost) { this.emit('finish', { id: this.myId, ...data }); if (!data.dnf) this.addOrder(this.myId); } }
  pingHost() {}
  leave() {
    this.active = false;
    if (this._unsub) { try { this._unsub(); } catch (e) { /* */ } this._unsub = null; }
    if (this.r) { this.r.leave().catch(() => {}); this.r = null; }
    if (this.isHost) this.room.presence({ hosting: null }).catch(() => {});
    this.players.clear(); this.states.clear(); this.isHost = false; this.inRace = false;
  }
}
