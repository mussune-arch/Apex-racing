// ============================================================
//  Apex Racing — kayıt (web sürümüyle aynı JSON yapısı: data.js loadSave/writeSave)
//  Windows: %APPDATA%\ApexRacing\save.json   Linux: ~/.local/share/ApexRacing/save.json
// ============================================================
use crate::data::{self, cars, db, default_car_save, f, s};
use serde_json::{json, Value};
use std::path::PathBuf;

pub struct Save {
    pub v: Value,
    path: Option<PathBuf>,
    dirty: bool,
}

pub fn save_dir() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("APEX_SAVE_DIR") {
        return Some(PathBuf::from(p));
    }
    if cfg!(windows) {
        std::env::var("APPDATA").ok().map(|a| PathBuf::from(a).join("ApexRacing"))
    } else {
        std::env::var("HOME").ok().map(|h| PathBuf::from(h).join(".local/share/ApexRacing"))
    }
}

impl Save {
    pub fn load() -> Self {
        let path = save_dir().map(|d| d.join("save.json"));
        let raw = path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str::<Value>(&t).ok());
        let mut sv = Self { v: raw.unwrap_or(json!({})), path, dirty: false };
        sv.normalize();
        sv
    }
    /// penceresiz test: diske yazmayan geçici kayıt
    pub fn memory() -> Self {
        let mut sv = Self { v: json!({}), path: None, dirty: false };
        sv.normalize();
        sv
    }

    fn normalize(&mut self) {
        if !self.v.is_object() {
            self.v = json!({});
        }
        let v = &mut self.v;
        if !v["money"].is_number() {
            v["money"] = json!(20000);
        }
        if s(v, "name").is_empty() {
            let n = 100 + (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0) % 900);
            v["name"] = json!(format!("Pilot{n}"));
        }
        if !v["ownedCars"].is_object() {
            v["ownedCars"] = json!({});
        }
        let all = cars();
        if !all.iter().any(|c| v["ownedCars"][&c.id].as_bool().unwrap_or(false)) {
            v["ownedCars"][&all[0].id] = json!(true);
        }
        let sel = s(v, "selected").to_string();
        if !(v["ownedCars"][&sel].as_bool().unwrap_or(false) && all.iter().any(|c| c.id == sel)) {
            let first = all.iter().find(|c| v["ownedCars"][&c.id].as_bool().unwrap_or(false)).unwrap();
            v["selected"] = json!(first.id);
        }
        if !v["cars"].is_object() {
            v["cars"] = json!({});
        }
        for car in &all {
            let def = default_car_save(car);
            let mut cs = v["cars"][&car.id].clone();
            if !cs.is_object() {
                cs = json!({});
            }
            for k in ["parts", "owned", "tune", "paint"] {
                let mut merged = def[k].clone();
                if let Some(o) = cs[k].as_object() {
                    for (kk, vv) in o {
                        merged[kk] = vv.clone();
                    }
                }
                cs[k] = merged;
            }
            v["cars"][&car.id] = cs;
        }
        let mut st = db()["DEFAULT_SETTINGS"].clone();
        if let Some(o) = v["settings"].as_object() {
            for (k, x) in o {
                st[k] = x.clone();
            }
        }
        v["settings"] = st;
        for k in ["best", "bestDrift", "career", "ach", "aiBrain"] {
            if !v[k].is_object() {
                v[k] = json!({});
            }
        }
        let mut stats = json!({ "races": 0, "wins": 0, "driftTotal": 0, "km": 0 });
        if let Some(o) = v["stats"].as_object() {
            for (k, x) in o {
                stats[k] = x.clone();
            }
        }
        v["stats"] = stats;
        if !v["xp"].is_number() {
            v["xp"] = json!(0);
        }
    }

    pub fn mark(&mut self) {
        self.dirty = true;
    }
    /// değiştiyse diske yaz (atomik: geçici dosya + yeniden adlandırma)
    pub fn persist(&mut self) {
        self.dirty = false;
        let Some(p) = &self.path else { return };
        if let Some(d) = p.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let tmp = p.with_extension("tmp");
        if let Ok(t) = serde_json::to_string_pretty(&self.v) {
            if std::fs::write(&tmp, t).is_ok() {
                let _ = std::fs::rename(&tmp, p);
            }
        }
    }
    pub fn flush(&mut self) {
        if self.dirty {
            self.persist();
        }
    }

    // ---- kısa yollar
    pub fn money(&self) -> f64 {
        self.v["money"].as_f64().unwrap_or(0.0)
    }
    pub fn add_money(&mut self, d: f64) {
        self.v["money"] = json!((self.money() + d).round());
    }
    pub fn name(&self) -> &str {
        s(&self.v, "name")
    }
    pub fn selected(&self) -> String {
        s(&self.v, "selected").to_string()
    }
    pub fn owns(&self, id: &str) -> bool {
        self.v["ownedCars"][id].as_bool().unwrap_or(false)
    }
    pub fn cs(&self, id: &str) -> &Value {
        &self.v["cars"][id]
    }
    pub fn cs_mut(&mut self, id: &str) -> &mut Value {
        &mut self.v["cars"][id]
    }
    pub fn set(&self) -> &Value {
        &self.v["settings"]
    }
    pub fn sf(&self, k: &str) -> f32 {
        f(&self.v["settings"], k)
    }
    pub fn sb(&self, k: &str) -> bool {
        self.v["settings"][k].as_bool().unwrap_or(false)
    }
    pub fn ss(&self, k: &str) -> String {
        s(&self.v["settings"], k).to_string()
    }
    pub fn xp(&self) -> f64 {
        self.v["xp"].as_f64().unwrap_or(0.0)
    }
    pub fn best(&self, track: &str) -> Option<f32> {
        data::fo(&self.v["best"], track)
    }
    /// madalya puanı: altın 3, gümüş 2, bronz 1 (data.js medalCount)
    pub fn medal_points(&self) -> u32 {
        self.v["career"].as_object().map(|o| o.values().filter_map(|m| m.as_u64()).filter(|&m| m > 0).map(|m| 4 - m as u32).sum()).unwrap_or(0)
    }
}
