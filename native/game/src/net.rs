// ============================================================
//  Apex Racing — çok oyunculu (host merkezli, UDP)
//  Aynı yerel ağda: oda listesi otomatik bulunur (yayın). İnternet üzerinden: host'un IP adresi ile
//  (host tarafında UDP 47800 portu yönlendirilmiş olmalı). En fazla 8 oyuncu.
//  Web sürümündeki lobi akışı: hazır → host başlatır → herkes yükler → "go" → aynı anda geri sayım
//  → bitiş sırasını host belirler → lobiye dönüş.
// ============================================================
use crate::race::NetState;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{SocketAddr, ToSocketAddrs, UdpSocket};

pub const PORT: u16 = 47800;
pub const BEACON_PORT: u16 = 47801;
const MAGIC: &str = "apex1";

#[derive(Clone, Debug)]
pub struct Player {
    pub id: String,
    pub name: String,
    pub look: Value,
    pub ready: bool,
    pub host: bool,
}

#[derive(Clone, Debug)]
pub struct Room {
    pub track: String,
    pub mode: String,
    pub laps: u32,
    pub tod: String,
    pub weather: String,
}
impl Default for Room {
    fn default() -> Self {
        Self { track: "monaco".into(), mode: "race".into(), laps: 3, tod: "day".into(), weather: "clear".into() }
    }
}
impl Room {
    fn to_json(&self) -> Value {
        json!({ "track": self.track, "mode": self.mode, "laps": self.laps, "tod": self.tod, "weather": self.weather })
    }
    fn from_json(v: &Value) -> Self {
        Self {
            track: v["track"].as_str().unwrap_or("monaco").into(),
            mode: v["mode"].as_str().unwrap_or("race").into(),
            laps: v["laps"].as_u64().unwrap_or(3) as u32,
            tod: v["tod"].as_str().unwrap_or("day").into(),
            weather: v["weather"].as_str().unwrap_or("clear").into(),
        }
    }
}

pub enum NetEvent {
    Start { grid: Vec<String>, room: Room, players: Vec<Player> },
    Go { delay: f32 },
    State { id: String, s: NetState },
    Finish { id: String, time: f32, best: Option<f32>, score: f32, dnf: bool },
    Order(Vec<String>),
    ToLobby,
    Left(String),
    Closed(String),
}

struct Peer {
    addr: SocketAddr,
    last: f64,
    loaded: bool,
}

pub struct Net {
    sock: UdpSocket,
    pub is_host: bool,
    pub my_id: String,
    pub host_addr: Option<SocketAddr>,
    pub players: Vec<Player>,
    pub room: Room,
    pub chat: Vec<(String, String, bool)>,
    pub events: Vec<NetEvent>,
    pub connected: bool,
    pub in_race: bool,
    pub status: String,
    peers: HashMap<String, Peer>,
    me_name: String,
    me_look: Value,
    t: f64,
    last_host: f64,
    hello_t: f64,
    lobby_t: f64,
    beacon_t: f64,
    beacon: Option<UdpSocket>,
    start_msg: Option<(Value, f64)>,
    go_sent: bool,
    go_wait: f64,
    order: Vec<String>,
    seen_chat: Vec<u64>,
    finished_seen: Vec<String>,
    chat_seq: u64,
    next_id: u32,
    pub ping_ms: f32,
    ping_sent: f64,
    pub lan_ip: Option<String>,
}

fn now() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

/// bu bilgisayarın yerel ağ adresi (gösterim için): dış adrese "bağlanan" UDP soketinin yerel adresi
pub fn local_ip() -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.168.1.1:9").ok().or_else(|| s.connect("10.0.0.1:9").ok())?;
    s.local_addr().ok().map(|a| a.ip().to_string()).filter(|ip| ip != "0.0.0.0")
}

impl Net {
    fn base(sock: UdpSocket, host: bool, name: &str, look: Value) -> Self {
        let _ = sock.set_nonblocking(true);
        let _ = sock.set_broadcast(true);
        let t = now();
        Self {
            sock,
            is_host: host,
            my_id: if host { "h".into() } else { String::new() },
            host_addr: None,
            players: Vec::new(),
            room: Room::default(),
            chat: Vec::new(),
            events: Vec::new(),
            connected: host,
            in_race: false,
            status: String::new(),
            peers: HashMap::new(),
            me_name: name.chars().take(16).collect(),
            me_look: look,
            t,
            last_host: t,
            hello_t: 0.0,
            lobby_t: 0.0,
            beacon_t: 0.0,
            beacon: None,
            start_msg: None,
            go_sent: false,
            go_wait: 0.0,
            order: Vec::new(),
            seen_chat: Vec::new(),
            finished_seen: Vec::new(),
            chat_seq: (t * 1000.0) as u64 % 100000 * 1000,
            next_id: 1,
            ping_ms: 0.0,
            ping_sent: 0.0,
            lan_ip: local_ip(),
        }
    }

    /// oda kur
    pub fn host(name: &str, look: Value) -> Result<Self, String> {
        let sock = UdpSocket::bind(("0.0.0.0", PORT)).map_err(|e| format!("Port {PORT} açılamadı ({e}). Başka bir oyun açık olabilir."))?;
        let mut n = Self::base(sock, true, name, look.clone());
        n.players.push(Player { id: "h".into(), name: n.me_name.clone(), look, ready: true, host: true });
        n.sys(&format!("Oda kuruldu. Arkadaşların bu adrese bağlanabilir: {}", n.lan_ip.clone().unwrap_or_else(|| "?".into())));
        Ok(n)
    }

    /// odaya katıl ("192.168.1.20" veya "ad:port")
    pub fn join(addr: &str, name: &str, look: Value) -> Result<Self, String> {
        let a = addr.trim();
        let full = if a.contains(':') { a.to_string() } else { format!("{a}:{PORT}") };
        let host_addr = full.to_socket_addrs().map_err(|e| format!("Adres çözülemedi: {e}"))?.find(|x| x.is_ipv4()).ok_or("Geçersiz adres")?;
        let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
        let mut n = Self::base(sock, false, name, look);
        n.host_addr = Some(host_addr);
        n.status = format!("{host_addr} adresine bağlanılıyor…");
        Ok(n)
    }

    fn sys(&mut self, text: &str) {
        self.chat.push((String::new(), text.into(), true));
        if self.chat.len() > 60 {
            self.chat.remove(0);
        }
    }

    fn send_to(&self, addr: SocketAddr, v: &Value) {
        let mut v = v.clone();
        v["m"] = json!(MAGIC);
        let _ = self.sock.send_to(v.to_string().as_bytes(), addr);
    }
    fn to_host(&self, v: &Value) {
        if let Some(a) = self.host_addr {
            self.send_to(a, v);
        }
    }
    /// host: herkese (biri hariç)
    fn broadcast(&self, v: &Value, except: Option<&str>) {
        for (id, p) in &self.peers {
            if Some(id.as_str()) != except {
                self.send_to(p.addr, v);
            }
        }
    }

    fn lobby_msg(&self) -> Value {
        let ps: Vec<Value> = self.players.iter().map(|p| json!({ "id": p.id, "name": p.name, "look": p.look, "ready": p.ready, "host": p.host })).collect();
        json!({ "t": "lobby", "players": ps, "room": self.room.to_json() })
    }
    pub fn broadcast_lobby(&mut self) {
        if self.is_host {
            let m = self.lobby_msg();
            self.broadcast(&m, None);
        }
    }

    // ------------------------------------------------------------
    pub fn poll(&mut self) {
        let t = now();
        self.t = t;
        let mut buf = [0u8; 8192];
        loop {
            match self.sock.recv_from(&mut buf) {
                Ok((n, from)) => {
                    if let Ok(v) = serde_json::from_slice::<Value>(&buf[..n]) {
                        if v["m"] == MAGIC {
                            if self.is_host {
                                self.on_host_msg(from, v);
                            } else {
                                self.on_client_msg(from, v);
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
        if self.is_host {
            // zaman aşımı: 6 sn sessiz kalan oyuncu düşer
            let gone: Vec<String> = self.peers.iter().filter(|(_, p)| t - p.last > 6.0).map(|(k, _)| k.clone()).collect();
            for id in gone {
                self.drop_player(&id);
            }
            if t - self.lobby_t > 0.5 && !self.in_race {
                self.lobby_t = t;
                self.broadcast_lobby();
            }
            // yerel ağ duyurusu
            if t - self.beacon_t > 1.0 && !self.in_race {
                self.beacon_t = t;
                let b = json!({ "m": MAGIC, "t": "beacon", "name": self.me_name, "n": self.players.len(), "track": self.room.track, "port": PORT });
                if let Ok(s) = UdpSocket::bind("0.0.0.0:0") {
                    let _ = s.set_broadcast(true);
                    let _ = s.send_to(b.to_string().as_bytes(), ("255.255.255.255", BEACON_PORT));
                }
            }
            // başlangıç mesajını yükleme bitene kadar tekrarla; herkes yükleyince (ya da 20 sn) "go"
            if let Some((m, t0)) = self.start_msg.clone() {
                if t - t0 < 20.0 {
                    for p in self.peers.values() {
                        if !p.loaded {
                            self.send_to(p.addr, &m);
                        }
                    }
                }
                let all = self.peers.values().all(|p| p.loaded);
                if !self.go_sent && self.go_wait > 0.0 && (all || t - t0 > 20.0) {
                    self.go_sent = true;
                    let go = json!({ "t": "go", "delay": 1.5 });
                    for _ in 0..3 {
                        self.broadcast(&go, None);
                    }
                    self.events.push(NetEvent::Go { delay: 1.5 });
                    self.start_msg = None;
                }
            }
        } else {
            // katılma isteği: karşılık gelene kadar yinele
            if !self.connected && t - self.hello_t > 0.5 {
                self.hello_t = t;
                let m = json!({ "t": "hello", "name": self.me_name, "look": self.me_look });
                self.to_host(&m);
            }
            if self.connected && t - self.ping_sent > 2.0 {
                self.ping_sent = t;
                self.to_host(&json!({ "t": "ping", "ts": t }));
            }
            if t - self.last_host > 8.0 {
                let msg = if self.connected { "Host ile bağlantı koptu." } else { "Host'a ulaşılamadı. IP adresini ve host'un güvenlik duvarını kontrol et (UDP 47800)." };
                self.events.push(NetEvent::Closed(msg.into()));
                self.last_host = t + 1e9;
            }
        }
    }

    fn on_host_msg(&mut self, from: SocketAddr, v: Value) {
        let t = self.t;
        let id = self.peers.iter().find(|(_, p)| p.addr == from).map(|(k, _)| k.clone());
        if let Some(id) = &id {
            if let Some(p) = self.peers.get_mut(id) {
                p.last = t;
            }
        }
        match v["t"].as_str().unwrap_or("") {
            "hello" => {
                if let Some(id) = id {
                    self.send_to(from, &json!({ "t": "welcome", "id": id }));
                    return;
                }
                if self.players.len() >= 8 {
                    self.send_to(from, &json!({ "t": "reject", "reason": "Lobi dolu (8/8)." }));
                    return;
                }
                if self.in_race {
                    self.send_to(from, &json!({ "t": "reject", "reason": "Yarış devam ediyor, biraz sonra tekrar dene." }));
                    return;
                }
                let nid = format!("p{}", self.next_id);
                self.next_id += 1;
                let name: String = v["name"].as_str().unwrap_or("Pilot").chars().take(16).collect();
                self.peers.insert(nid.clone(), Peer { addr: from, last: t, loaded: false });
                self.players.push(Player { id: nid.clone(), name: name.clone(), look: v["look"].clone(), ready: false, host: false });
                self.send_to(from, &json!({ "t": "welcome", "id": nid }));
                let txt = format!("{name} lobiye katıldı.");
                self.sys(&txt);
                let mid = self.next_mid();
                self.broadcast(&json!({ "t": "chat", "sys": true, "text": txt, "mid": mid }), None);
                self.broadcast_lobby();
            }
            _ if id.is_none() => {}
            "ready" => {
                let id = id.unwrap();
                if let Some(p) = self.players.iter_mut().find(|p| p.id == id) {
                    p.ready = v["r"].as_bool().unwrap_or(false);
                }
                self.broadcast_lobby();
            }
            "look" => {
                let id = id.unwrap();
                if let Some(p) = self.players.iter_mut().find(|p| p.id == id) {
                    p.look = v["look"].clone();
                }
                self.broadcast_lobby();
            }
            "chat" => {
                let id = id.unwrap();
                let mid = v["mid"].as_u64().unwrap_or(0);
                if self.seen_chat.contains(&mid) {
                    return;
                }
                self.seen_chat.push(mid);
                let name = self.players.iter().find(|p| p.id == id).map(|p| p.name.clone()).unwrap_or_default();
                let text: String = v["text"].as_str().unwrap_or("").chars().take(200).collect();
                self.chat.push((name.clone(), text.clone(), false));
                let m = json!({ "t": "chat", "name": name, "text": text, "mid": mid });
                for _ in 0..2 {
                    self.broadcast(&m, None);
                }
            }
            "loaded" => {
                let id = id.unwrap();
                if let Some(p) = self.peers.get_mut(&id) {
                    p.loaded = true;
                }
            }
            "state" => {
                let id = id.unwrap();
                if let Some(s) = parse_state(&v["s"]) {
                    self.events.push(NetEvent::State { id: id.clone(), s });
                }
                let m = json!({ "t": "state", "id": id, "s": v["s"] });
                self.broadcast(&m, Some(&id));
            }
            "finish" => {
                let id = id.unwrap();
                let (time, best, score, dnf) = (v["time"].as_f64().unwrap_or(0.0) as f32, v["best"].as_f64().map(|x| x as f32), v["score"].as_f64().unwrap_or(0.0) as f32, v["dnf"].as_bool().unwrap_or(false));
                if self.order.iter().any(|x| *x == id) {
                    return;
                }
                self.events.push(NetEvent::Finish { id: id.clone(), time, best, score, dnf });
                let m = json!({ "t": "finish", "id": id, "time": time, "best": best, "score": score, "dnf": dnf });
                for _ in 0..3 {
                    self.broadcast(&m, Some(&id));
                }
                if !dnf {
                    self.add_order(&id);
                }
            }
            "ping" => self.send_to(from, &json!({ "t": "pong", "ts": v["ts"] })),
            "leave" => {
                let id = id.unwrap();
                self.drop_player(&id);
            }
            _ => {}
        }
    }

    fn on_client_msg(&mut self, _from: SocketAddr, v: Value) {
        self.last_host = self.t;
        match v["t"].as_str().unwrap_or("") {
            "welcome" => {
                if !self.connected {
                    self.connected = true;
                    self.my_id = v["id"].as_str().unwrap_or("").into();
                    self.status = "Bağlandı".into();
                    self.sys("Lobiye bağlandın.");
                }
            }
            "reject" => {
                self.events.push(NetEvent::Closed(v["reason"].as_str().unwrap_or("Reddedildi").into()));
                self.last_host = self.t + 1e9;
            }
            "lobby" => {
                self.players = v["players"].as_array().map(|a| a.iter().map(|p| Player { id: p["id"].as_str().unwrap_or("").into(), name: p["name"].as_str().unwrap_or("").into(), look: p["look"].clone(), ready: p["ready"].as_bool().unwrap_or(false), host: p["host"].as_bool().unwrap_or(false) }).collect()).unwrap_or_default();
                self.room = Room::from_json(&v["room"]);
            }
            "chat" => {
                let mid = v["mid"].as_u64().unwrap_or(0);
                if self.seen_chat.contains(&mid) {
                    return;
                }
                self.seen_chat.push(mid);
                if self.seen_chat.len() > 200 {
                    self.seen_chat.remove(0);
                }
                let sys = v["sys"].as_bool().unwrap_or(false);
                self.chat.push((v["name"].as_str().unwrap_or("").into(), v["text"].as_str().unwrap_or("").into(), sys));
                if self.chat.len() > 60 {
                    self.chat.remove(0);
                }
            }
            "start" => {
                if self.in_race {
                    self.to_host(&json!({ "t": "loaded" }));
                    return;
                }
                self.in_race = true;
                let grid = v["grid"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                let players = v["players"].as_array().map(|a| a.iter().map(|p| Player { id: p["id"].as_str().unwrap_or("").into(), name: p["name"].as_str().unwrap_or("").into(), look: p["look"].clone(), ready: true, host: p["host"].as_bool().unwrap_or(false) }).collect()).unwrap_or_default();
                self.events.push(NetEvent::Start { grid, room: Room::from_json(&v["room"]), players });
            }
            "go" => {
                if !self.go_sent {
                    self.go_sent = true;
                    self.events.push(NetEvent::Go { delay: v["delay"].as_f64().unwrap_or(1.5) as f32 });
                }
            }
            "state" => {
                if let Some(s) = parse_state(&v["s"]) {
                    self.events.push(NetEvent::State { id: v["id"].as_str().unwrap_or("").into(), s });
                }
            }
            "finish" => {
                let id: String = v["id"].as_str().unwrap_or("").into();
                if self.order.contains(&id) || self.seen_finish(&id) {
                    return;
                }
                self.events.push(NetEvent::Finish { id, time: v["time"].as_f64().unwrap_or(0.0) as f32, best: v["best"].as_f64().map(|x| x as f32), score: v["score"].as_f64().unwrap_or(0.0) as f32, dnf: v["dnf"].as_bool().unwrap_or(false) });
            }
            "order" => {
                self.order = v["order"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                self.events.push(NetEvent::Order(self.order.clone()));
            }
            "tolobby" => {
                if self.in_race {
                    self.in_race = false;
                    self.go_sent = false;
                    self.order.clear();
                    self.finished_seen.clear();
                    self.events.push(NetEvent::ToLobby);
                }
            }
            "left" => self.events.push(NetEvent::Left(v["id"].as_str().unwrap_or("").into())),
            "closed" => {
                self.events.push(NetEvent::Closed("Host odayı kapattı.".into()));
                self.last_host = self.t + 1e9;
            }
            "pong" => {
                if let Some(ts) = v["ts"].as_f64() {
                    self.ping_ms = ((self.t - ts) * 1000.0) as f32;
                }
            }
            _ => {}
        }
    }

    fn seen_finish(&mut self, id: &str) -> bool {
        if self.finished_seen.iter().any(|x| x == id) {
            return true;
        }
        self.finished_seen.push(id.into());
        false
    }

    fn next_mid(&mut self) -> u64 {
        self.chat_seq += 1;
        self.chat_seq
    }

    fn drop_player(&mut self, id: &str) {
        self.peers.remove(id);
        if let Some(i) = self.players.iter().position(|p| p.id == id) {
            let p = self.players.remove(i);
            let txt = format!("{} ayrıldı.", p.name);
            self.sys(&txt);
            let mid = self.next_mid();
            self.broadcast(&json!({ "t": "chat", "sys": true, "text": txt, "mid": mid }), None);
            self.broadcast(&json!({ "t": "left", "id": id }), None);
            self.events.push(NetEvent::Left(id.into()));
            self.broadcast_lobby();
        }
    }

    fn add_order(&mut self, id: &str) {
        if !self.order.iter().any(|x| x == id) {
            self.order.push(id.into());
        }
        let m = json!({ "t": "order", "order": self.order });
        for _ in 0..3 {
            self.broadcast(&m, None);
        }
        self.events.push(NetEvent::Order(self.order.clone()));
    }

    // ---------------- dışa açık işlemler
    pub fn set_ready(&mut self, r: bool) {
        if self.is_host {
            return;
        }
        if let Some(p) = self.players.iter_mut().find(|p| p.id == self.my_id) {
            p.ready = r;
        }
        for _ in 0..2 {
            self.to_host(&json!({ "t": "ready", "r": r }));
        }
    }
    pub fn my_ready(&self) -> bool {
        self.players.iter().find(|p| p.id == self.my_id).map(|p| p.ready).unwrap_or(false)
    }
    pub fn set_look(&mut self, look: Value) {
        self.me_look = look.clone();
        if self.is_host {
            if let Some(p) = self.players.iter_mut().find(|p| p.host) {
                p.look = look;
            }
            self.broadcast_lobby();
        } else {
            self.to_host(&json!({ "t": "look", "look": look }));
        }
    }
    pub fn send_chat(&mut self, text: &str) {
        let text: String = text.chars().take(200).collect();
        if text.trim().is_empty() {
            return;
        }
        let mid = self.next_mid();
        if self.is_host {
            self.chat.push((self.me_name.clone(), text.clone(), false));
            let m = json!({ "t": "chat", "name": self.me_name, "text": text, "mid": mid });
            for _ in 0..2 {
                self.broadcast(&m, None);
            }
        } else {
            self.seen_chat.push(mid);
            for _ in 0..2 {
                self.to_host(&json!({ "t": "chat", "text": text, "mid": mid }));
            }
            self.chat.push((self.me_name.clone(), text, false));
        }
    }
    /// host: herkes hazır mı
    pub fn all_ready(&self) -> bool {
        self.players.iter().all(|p| p.ready || p.host)
    }
    pub fn start_race(&mut self) {
        if !self.is_host {
            return;
        }
        let mut grid: Vec<String> = self.players.iter().map(|p| p.id.clone()).collect();
        // ızgara: rastgele sıra
        let mut r = (now() * 1000.0) as u64;
        for i in (1..grid.len()).rev() {
            r = r.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            grid.swap(i, (r >> 33) as usize % (i + 1));
        }
        let ps: Vec<Value> = self.players.iter().map(|p| json!({ "id": p.id, "name": p.name, "look": p.look, "host": p.host })).collect();
        let m = json!({ "t": "start", "grid": grid, "room": self.room.to_json(), "players": ps });
        for p in self.peers.values_mut() {
            p.loaded = false;
        }
        self.in_race = true;
        self.go_sent = false;
        self.go_wait = 0.0;
        self.order.clear();
        self.finished_seen.clear();
        self.start_msg = Some((m.clone(), self.t));
        self.broadcast(&m, None);
        self.events.push(NetEvent::Start { grid, room: self.room.clone(), players: self.players.clone() });
    }
    /// yarış sahnesi yüklendi
    pub fn loaded(&mut self) {
        if self.is_host {
            self.go_wait = 1.0;
        } else {
            for _ in 0..3 {
                self.to_host(&json!({ "t": "loaded" }));
            }
        }
    }
    pub fn send_state(&mut self, s: &NetState) {
        let sv = json!({
            "p": [r3(s.p[0]), r3(s.p[1]), r3(s.p[2])], "q": [r4(s.q[0]), r4(s.q[1]), r4(s.q[2]), r4(s.q[3])], "v": [r2(s.v[0]), r2(s.v[1]), r2(s.v[2])],
            "st": r3(s.st), "lap": s.lap, "idx": s.idx, "n": s.n as u8, "b": s.b as u8, "r": s.r.round(), "th": r2(s.th), "sc": s.sc, "f": s.f as u8,
        });
        if self.is_host {
            self.broadcast(&json!({ "t": "state", "id": self.my_id, "s": sv }), None);
        } else {
            self.to_host(&json!({ "t": "state", "s": sv }));
        }
    }
    pub fn send_finish(&mut self, time: f32, best: Option<f32>, score: f32, dnf: bool) {
        let m = json!({ "t": "finish", "time": time, "best": best, "score": score, "dnf": dnf });
        if self.is_host {
            let mut b = m.clone();
            b["id"] = json!(self.my_id);
            for _ in 0..3 {
                self.broadcast(&b, None);
            }
            if !dnf {
                let id = self.my_id.clone();
                self.add_order(&id);
            }
        } else {
            for _ in 0..3 {
                self.to_host(&m);
            }
        }
    }
    pub fn back_to_lobby(&mut self) {
        if !self.is_host {
            return;
        }
        self.in_race = false;
        self.start_msg = None;
        for _ in 0..3 {
            self.broadcast(&json!({ "t": "tolobby" }), None);
        }
        self.events.push(NetEvent::ToLobby);
        for p in self.players.iter_mut() {
            p.ready = p.host;
        }
        self.broadcast_lobby();
    }
    pub fn leave(&mut self) {
        if self.is_host {
            for _ in 0..3 {
                self.broadcast(&json!({ "t": "closed" }), None);
            }
        } else {
            for _ in 0..2 {
                self.to_host(&json!({ "t": "leave" }));
            }
        }
    }
    pub fn set_room(&mut self, r: Room) {
        self.room = r;
        self.broadcast_lobby();
    }
}

fn r2(x: f32) -> f32 {
    (x * 100.0).round() / 100.0
}
fn r3(x: f32) -> f32 {
    (x * 1000.0).round() / 1000.0
}
fn r4(x: f32) -> f32 {
    (x * 10000.0).round() / 10000.0
}

fn parse_state(v: &Value) -> Option<NetState> {
    let a = |k: &str, i: usize| v[k][i].as_f64().unwrap_or(0.0) as f32;
    if !v["p"].is_array() {
        return None;
    }
    Some(NetState {
        p: [a("p", 0), a("p", 1), a("p", 2)],
        q: [a("q", 0), a("q", 1), a("q", 2), a("q", 3)],
        v: [a("v", 0), a("v", 1), a("v", 2)],
        st: v["st"].as_f64().unwrap_or(0.0) as f32,
        lap: v["lap"].as_i64().unwrap_or(0) as i32,
        idx: v["idx"].as_u64().unwrap_or(0) as usize,
        n: v["n"].as_u64().unwrap_or(0) == 1,
        b: v["b"].as_u64().unwrap_or(0) == 1,
        r: v["r"].as_f64().unwrap_or(1500.0) as f32,
        th: v["th"].as_f64().unwrap_or(0.0) as f32,
        sc: v["sc"].as_f64().unwrap_or(0.0) as f32,
        f: v["f"].as_u64().unwrap_or(0) == 1,
    })
}

/// yerel ağdaki odaları dinle
pub struct Scanner {
    sock: Option<UdpSocket>,
    pub rooms: Vec<(String, String, usize, String, f64)>, // ip, ad, oyuncu, pist, son görülme
    pub error: Option<String>,
}
impl Scanner {
    pub fn new() -> Self {
        match UdpSocket::bind(("0.0.0.0", BEACON_PORT)) {
            Ok(s) => {
                let _ = s.set_nonblocking(true);
                Self { sock: Some(s), rooms: Vec::new(), error: None }
            }
            Err(e) => Self { sock: None, rooms: Vec::new(), error: Some(format!("Oda taraması başlatılamadı: {e}")) },
        }
    }
    pub fn poll(&mut self) {
        let t = now();
        if let Some(s) = &self.sock {
            let mut buf = [0u8; 2048];
            while let Ok((n, from)) = s.recv_from(&mut buf) {
                if let Ok(v) = serde_json::from_slice::<Value>(&buf[..n]) {
                    if v["m"] == MAGIC && v["t"] == "beacon" {
                        let ip = from.ip().to_string();
                        let e = (ip.clone(), v["name"].as_str().unwrap_or("?").to_string(), v["n"].as_u64().unwrap_or(1) as usize, v["track"].as_str().unwrap_or("").to_string(), t);
                        if let Some(r) = self.rooms.iter_mut().find(|r| r.0 == ip) {
                            *r = e;
                        } else {
                            self.rooms.push(e);
                        }
                    }
                }
            }
        }
        self.rooms.retain(|r| t - r.4 < 4.0);
    }
}
