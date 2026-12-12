//! Giữ tài liệu (CRDT Yjs), lưu xuống ổ cứng và chuyển thay đổi giữa các bên:
//! cửa sổ giao diện trên máy này (WebSocket), các máy khách Bluetooth (khi làm chủ phòng),
//! và chủ phòng (khi làm khách).
use crate::wire::*;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::{mpsc, oneshot, Notify};
use yrs::updates::{decoder::Decode, encoder::Encode};
use yrs::{Doc, Map, ReadTxn, StateVector, Transact, Update};

const SESSION_TIMEOUT: Duration = Duration::from_secs(20);
/// Payload lớn nhất vừa một gói LE (251 byte) khi hai bên thương lượng được MTU lớn
const CHUNK_MAX: usize = 244;
const CHUNK_DEFAULT: usize = 180;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Role {
    None,
    Host,
    Client,
}

enum Kind {
    Ws(mpsc::UnboundedSender<Vec<u8>>),
    Ble(u16),
    Uplink, // đường lên chủ phòng
}
struct Conn {
    kind: Kind,
    aw: HashSet<u64>, // các con trỏ đến từ kết nối này
    synced: bool,     // đã nhận trọn phần còn thiếu ít nhất một lần
}

struct Room {
    hash: u16,
    doc: Doc,
    delta: Arc<Mutex<Vec<Vec<u8>>>>,
    conns: HashMap<u64, Conn>,
    aw: HashMap<u64, (u64, Vec<u8>)>, // clientID -> (đồng hồ, trạng thái JSON); "null" = đã rời, giữ lại để bản cũ không sống dậy
    dirty: bool,
    idle_since: Instant,
}

struct Session {
    seen: Instant,
    chunk: usize,
    rooms: HashMap<u16, (String, u64)>,
}

#[derive(Default)]
struct Link {
    sid: u16,
    connected: bool,
    chunk: usize,
    docs: Vec<Value>,
    waiters: HashMap<u64, oneshot::Sender<Value>>,
    next_rpc: u64,
    last_rx: Option<Instant>,
}

pub struct Hub {
    dir: PathBuf,
    rooms: HashMap<String, Room>,
    titles: HashMap<String, (SystemTime, u64, String)>,
    next_conn: u64,
    pub host_name: String,
    pub role: Role,
    pub ble: &'static str, // off | starting | on | error
    pub error: Option<String>,
    pub peer_name: Option<String>,
    sessions: HashMap<u16, Session>,
    link: Link,
    pub out: Outbox,
    inbox: Inbox,
    pub wake: Arc<Notify>,
    pub base_gap: Duration,
    pub gap: Duration,
    pub list_wanted: Option<Instant>,
}

pub fn valid_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn title_of(doc: &Doc) -> String {
    let txn = doc.transact();
    txn.get_map("meta").and_then(|m| m.get(&txn, "title")).map(|v| v.to_string(&txn)).unwrap_or_default()
}
fn load(bytes: &[u8]) -> Result<Doc, String> {
    let doc = Doc::new();
    let u = Update::decode_v1(bytes).map_err(|e| e.to_string())?;
    doc.transact_mut().apply_update(u).map_err(|e| e.to_string())?;
    Ok(doc)
}
fn millis(t: SystemTime) -> u64 {
    t.duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl Hub {
    pub fn new(dir: PathBuf, host_name: String) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        // Windows chờ hệ điều hành xác nhận từng mẩu nên không cần nghỉ; macOS/Linux thì cần giãn nhịp.
        let base_gap = Duration::from_millis(if cfg!(windows) { 0 } else { 8 });
        Ok(Self {
            dir,
            rooms: HashMap::new(),
            titles: HashMap::new(),
            next_conn: 1,
            host_name,
            role: Role::None,
            ble: "off",
            error: None,
            peer_name: None,
            sessions: HashMap::new(),
            link: Link::default(),
            out: Outbox::default(),
            inbox: Inbox::default(),
            wake: Arc::new(Notify::new()),
            base_gap,
            gap: base_gap,
            list_wanted: None,
        })
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.ydoc"))
    }

    // ---------------------------------------------------------------- tài liệu
    fn room(&mut self, id: &str) -> &mut Room {
        if !self.rooms.contains_key(id) {
            let path = self.file(id);
            let doc = match std::fs::read(&path) {
                Ok(b) => load(&b).unwrap_or_else(|e| {
                    // không đọc được thì cất file sang bên, tuyệt đối không ghi đè
                    crate::log!("File hỏng {}: {e}", path.display());
                    let _ = std::fs::rename(&path, self.dir.join(format!("{id}.ydoc.hong-{}", millis(SystemTime::now()))));
                    Doc::new()
                }),
                Err(_) => Doc::new(),
            };
            let delta = Arc::new(Mutex::new(Vec::new()));
            let d = delta.clone();
            doc.observe_update_v1("hub", move |_, e| d.lock().unwrap().push(e.update.clone())).expect("observe");
            let room = Room { hash: room_hash(id), doc, delta, conns: HashMap::new(), aw: HashMap::new(), dirty: false, idle_since: Instant::now() };
            self.rooms.insert(id.to_string(), room);
        }
        self.rooms.get_mut(id).unwrap()
    }

    fn save(&mut self, id: &str) {
        let path = self.file(id);
        let Some(r) = self.rooms.get_mut(id).filter(|r| r.dirty) else { return };
        let bytes = r.doc.transact().encode_state_as_update_v1(&StateVector::default());
        let tmp = path.with_extension("tmp");
        let write = || -> std::io::Result<()> {
            use std::io::Write;
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(&bytes)?;
            f.sync_all()?;
            std::fs::rename(&tmp, &path)
        };
        match write() {
            Ok(()) => r.dirty = false,
            Err(e) => crate::log!("Không lưu được {}: {e}", path.display()), // giữ dirty để lần sau thử lại
        }
    }
    pub fn save_all(&mut self) {
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            self.save(&id);
        }
    }

    fn local_docs(&mut self) -> Vec<Value> {
        let mut out = vec![];
        let mut seen = HashSet::new();
        for e in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".ydoc").filter(|i| valid_id(i)) else { continue };
            let Ok(md) = e.metadata() else { continue };
            let (mtime, len) = (md.modified().unwrap_or(SystemTime::now()), md.len());
            let title = if let Some(r) = self.rooms.get(id) {
                title_of(&r.doc)
            } else if let Some((_, _, t)) = self.titles.get(id).filter(|(m, l, _)| *m == mtime && *l == len) {
                t.clone()
            } else {
                let t = std::fs::read(e.path()).ok().and_then(|b| load(&b).ok()).map(|d| title_of(&d)).unwrap_or_default();
                self.titles.insert(id.into(), (mtime, len, t.clone()));
                t
            };
            seen.insert(id.to_string());
            out.push(json!({"id": id, "title": title, "updatedAt": millis(mtime), "online": self.online(id)}));
        }
        for (id, r) in &self.rooms {
            if !seen.contains(id) && r.doc.transact().state_vector() != StateVector::default() {
                out.push(json!({"id": id, "title": title_of(&r.doc), "updatedAt": millis(SystemTime::now()), "online": self.online(id)}));
            }
        }
        out.sort_by_key(|d| std::cmp::Reverse(d["updatedAt"].as_u64()));
        out
    }
    fn online(&self, id: &str) -> usize {
        self.rooms.get(id).map_or(0, |r| r.conns.values().filter(|c| !matches!(c.kind, Kind::Uplink)).count())
    }

    /// Danh sách cho giao diện. Khi làm khách: danh sách của chủ phòng + tài liệu chỉ có trên máy này.
    pub fn list(&mut self) -> Vec<Value> {
        let local = self.local_docs();
        if self.role != Role::Client || !self.link.connected {
            return local;
        }
        self.list_wanted = Some(Instant::now());
        let mut out = self.link.docs.clone();
        let remote: HashSet<String> = out.iter().filter_map(|d| d["id"].as_str().map(String::from)).collect();
        out.extend(local.into_iter().filter(|d| !remote.contains(d["id"].as_str().unwrap_or(""))).map(|mut d| {
            d["local"] = json!(true);
            d
        }));
        out
    }

    pub fn delete_local(&mut self, id: &str) -> Result<(), &'static str> {
        if !valid_id(id) {
            return Err("Mã tài liệu không hợp lệ");
        }
        if self.rooms.get(id).is_some_and(|r| !r.conns.is_empty()) {
            return Err("Đang có người mở tài liệu này");
        }
        self.save(id);
        self.rooms.remove(id);
        let f = self.file(id);
        if f.exists() {
            std::fs::rename(&f, self.dir.join(format!("{id}.ydoc.deleted-{}", millis(SystemTime::now())))).map_err(|_| "Không xoá được file")?;
        }
        Ok(())
    }
    /// Khi đang ở phòng người khác: nhờ chủ phòng xoá. None = tài liệu không có bên chủ phòng.
    pub fn delete_remote(&mut self, id: &str) -> Option<oneshot::Receiver<Value>> {
        let there = self.role == Role::Client && self.link.connected && self.link.docs.iter().any(|d| d["id"] == id);
        there.then(|| {
            let (tx, rx) = oneshot::channel();
            self.link.next_rpc += 1;
            let n = self.link.next_rpc;
            self.link.waiters.insert(n, tx);
            self.link.docs.retain(|d| d["id"] != id);
            self.send_up(0, json!({"t": "del", "n": n, "id": id}).to_string().into_bytes());
            rx
        })
    }

    // ---------------------------------------------------------------- gửi
    fn queue(&mut self, id: u16, room: u16, msg: Vec<u8>) {
        self.out.push(id, room, msg);
        self.wake.notify_one();
    }
    fn ctrl(&mut self, sid: u16, v: Value) {
        self.queue(sid, 0, v.to_string().into_bytes());
    }
    fn send_up(&mut self, room: u16, msg: Vec<u8>) {
        self.queue(self.link.sid, room, msg);
    }
    fn send_to(&mut self, id: &str, conn: u64, msg: Vec<u8>) {
        let Some(r) = self.rooms.get(id) else { return };
        let hash = r.hash;
        match r.conns.get(&conn).map(|c| &c.kind) {
            Some(Kind::Ws(tx)) => {
                let _ = tx.send(msg);
            }
            Some(Kind::Ble(sid)) => {
                let sid = *sid;
                self.queue(sid, hash, msg)
            }
            Some(Kind::Uplink) => self.send_up(hash, msg),
            None => {}
        }
    }
    fn broadcast(&mut self, id: &str, msg: Vec<u8>, except: u64) {
        let Some(r) = self.rooms.get(id) else { return };
        let (mut ble, mut up) = (false, false);
        for (c, conn) in r.conns.iter().filter(|(c, _)| **c != except) {
            let _ = c;
            match &conn.kind {
                Kind::Ws(tx) => {
                    let _ = tx.send(msg.clone());
                }
                Kind::Ble(_) => ble = true,
                Kind::Uplink => up = true,
            }
        }
        let hash = r.hash;
        if ble {
            self.queue(BROADCAST, hash, msg); // một lần phát cho mọi máy
        } else if up {
            self.send_up(hash, msg);
        }
    }

    // ---------------------------------------------------------------- kết nối vào phòng
    fn add_conn(&mut self, id: &str, kind: Kind) -> u64 {
        let c = self.next_conn;
        self.next_conn += 1;
        let r = self.room(id);
        r.conns.insert(c, Conn { kind, aw: HashSet::new(), synced: false });
        let states: Vec<_> = r.aw.iter().map(|(k, (clock, s))| (*k, *clock, s.clone())).filter(|(_, _, s)| s != b"null").collect();
        if !states.is_empty() {
            self.send_to(id, c, awareness_msg(&states));
        }
        c
    }
    fn remove_conn(&mut self, id: &str, c: u64) {
        let Some(r) = self.rooms.get_mut(id) else { return };
        let Some(conn) = r.conns.remove(&c) else { return };
        r.idle_since = Instant::now();
        let gone: Vec<_> = conn.aw.iter().filter_map(|k| {
            let (clock, state) = r.aw.get_mut(k)?;
            (*clock, *state) = (*clock + 1, b"null".to_vec());
            Some((*k, *clock, state.clone()))
        }).collect();
        let empty = r.conns.is_empty();
        if !gone.is_empty() {
            self.broadcast(id, awareness_msg(&gone), 0); // con trỏ của máy này biến mất
        }
        if empty {
            self.save(id);
        }
    }

    pub fn ws_open(&mut self, id: &str, tx: mpsc::UnboundedSender<Vec<u8>>) -> u64 {
        let c = self.add_conn(id, Kind::Ws(tx));
        self.uplink_open(id);
        c
    }
    pub fn ws_close(&mut self, id: &str, c: u64) {
        self.remove_conn(id, c);
        let Some(r) = self.rooms.get(id) else { return };
        if !r.conns.values().any(|c| matches!(c.kind, Kind::Ws(_))) {
            if let Some(up) = self.uplink_of(id) {
                let hash = room_hash(id);
                self.remove_conn(id, up);
                self.send_up(0, json!({"t": "close", "h": hash}).to_string().into_bytes());
            }
        }
    }
    fn uplink_of(&self, id: &str) -> Option<u64> {
        self.rooms.get(id)?.conns.iter().find(|(_, c)| matches!(c.kind, Kind::Uplink)).map(|(k, _)| *k)
    }

    /// Một thông điệp y-websocket từ kết nối `c`
    pub fn handle(&mut self, id: &str, c: u64, data: &[u8]) {
        // dữ liệu đến từ máy khác: nếu thư viện CRDT hoảng loạn vì dữ liệu hỏng thì chỉ bỏ thông điệp đó
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.handle_inner(id, c, data)));
        if !matches!(r, Ok(Some(()))) {
            crate::log!("Bỏ qua một thông điệp hỏng trong {id}");
        }
    }
    fn handle_inner(&mut self, id: &str, c: u64, data: &[u8]) -> Option<()> {
        let mut b = data;
        match get_uint(&mut b)? {
            MSG_SYNC => {
                let kind = get_uint(&mut b)?;
                let payload = get_bytes(&mut b)?;
                let r = self.rooms.get_mut(id)?;
                if kind == STEP1 {
                    let sv = StateVector::decode_v1(payload).ok()?;
                    let (diff, mine) = {
                        let t = r.doc.transact();
                        (t.encode_state_as_update_v1(&sv), t.state_vector().encode_v1())
                    };
                    let (from_up, busy) = match r.conns.get(&c)?.kind {
                        Kind::Uplink => (true, self.out.has_bulk(self.link.sid, r.hash)),
                        Kind::Ble(sid) => (false, self.out.has_bulk(sid, r.hash)),
                        Kind::Ws(_) => (false, false),
                    };
                    if !busy {
                        self.send_to(id, c, sync_msg(STEP2, &diff));
                    }
                    if !from_up {
                        self.send_to(id, c, sync_msg(STEP1, &mine)); // hỏi ngược lại phần mình còn thiếu
                    }
                } else {
                    let u = Update::decode_v1(payload).ok()?;
                    r.conns.get_mut(&c)?.synced |= kind == STEP2;
                    // Trả lời đồng bộ định kỳ thường không có gì mới: so trước/sau để khỏi lưu và phát thừa
                    let before = (kind == STEP2).then(|| r.doc.transact().snapshot());
                    r.doc.transact_mut().apply_update(u).ok()?;
                    let mut deltas = std::mem::take(&mut *r.delta.lock().unwrap_or_else(|e| e.into_inner()));
                    if before.is_some_and(|b| b == r.doc.transact().snapshot()) {
                        deltas.clear();
                    }
                    r.dirty |= !deltas.is_empty();
                    for d in deltas {
                        self.broadcast(id, sync_msg(UPDATE, &d), c);
                    }
                }
            }
            MSG_AWARENESS => {
                let mut u = get_bytes(&mut b)?;
                let r = self.rooms.get_mut(id)?;
                let mut news = false;
                for _ in 0..get_uint(&mut u)? {
                    let (client, clock, state) = (get_uint(&mut u)?, get_uint(&mut u)?, get_bytes(&mut u)?);
                    let conn = r.conns.get_mut(&c)?;
                    let gone = state == b"null";
                    // trình duyệt dội lại cả con trỏ của người khác: cái nào không mới thì bỏ, đỡ tốn sóng
                    let newer = r.aw.get(&client).is_none_or(|(k, s)| clock > *k || (clock == *k && gone && s != b"null"));
                    if !newer {
                        continue;
                    }
                    news = true;
                    r.aw.insert(client, (clock, state.to_vec()));
                    if gone {
                        conn.aw.remove(&client);
                    } else {
                        conn.aw.insert(client);
                    }
                }
                if news {
                    self.broadcast(id, data.to_vec(), c);
                }
            }
            _ => {}
        }
        Some(())
    }

    // ---------------------------------------------------------------- vai chủ phòng
    pub fn peers(&self) -> usize {
        self.sessions.len()
    }
    pub fn host_chunk(&mut self, data: &[u8]) {
        if data.len() >= 2 {
            let sid = u16::from_be_bytes([data[0], data[1]]);
            if let Some(s) = self.sessions.get_mut(&sid) {
                s.seen = Instant::now();
            }
        }
        let Some((from, _)) = address(data) else { return };
        match self.inbox.feed(from, data) {
            Got::None => {}
            Got::Missing { from, mid, ranges } => self.ctrl(from, json!({"t": "miss", "m": mid, "r": ranges})),
            Got::Broken { id, .. } => self.ctrl(id, json!({"t": "reset"})),
            Got::Message { id: sid, room: 0, msg } => {
                if let Ok(m) = serde_json::from_slice(&msg) {
                    self.host_ctrl(sid, m);
                }
            }
            Got::Message { id: sid, room, msg } => match self.sessions.get(&sid).and_then(|s| s.rooms.get(&room)).cloned() {
                Some((name, c)) => self.handle(&name, c, &msg),
                None => self.ctrl(sid, json!({"t": "reset"})), // chủ phòng vừa khởi động lại: bảo khách mở lại
            },
        }
    }
    fn host_ctrl(&mut self, sid: u16, m: Value) {
        let t = m["t"].as_str().unwrap_or("");
        if t != "bye" {
            self.sessions.entry(sid).or_insert_with(|| Session { seen: Instant::now(), chunk: CHUNK_DEFAULT, rooms: HashMap::new() });
        }
        match t {
            "hello" => {
                if let (Some(mtu), Some(s)) = (m["mtu"].as_u64(), self.sessions.get_mut(&sid)) {
                    s.chunk = (mtu as usize).saturating_sub(3).clamp(20, CHUNK_MAX);
                }
                self.ctrl(sid, json!({"t": "hello", "name": self.host_name}));
            }
            "open" => {
                let Some(id) = m["room"].as_str().filter(|r| valid_id(r)).map(String::from) else { return };
                let hash = room_hash(&id);
                if let Some((old, c)) = self.sessions.get_mut(&sid).and_then(|s| s.rooms.remove(&hash)) {
                    self.remove_conn(&old, c);
                }
                let c = self.add_conn(&id, Kind::Ble(sid));
                self.sessions.get_mut(&sid).unwrap().rooms.insert(hash, (id, c));
            }
            "close" => {
                let h = m["h"].as_u64().unwrap_or(0) as u16;
                if let Some((id, c)) = self.sessions.get_mut(&sid).and_then(|s| s.rooms.remove(&h)) {
                    self.remove_conn(&id, c);
                }
            }
            "list" => {
                let docs = self.local_docs();
                self.ctrl(sid, json!({"t": "list", "n": m["n"], "docs": docs}));
            }
            "del" => {
                let r = self.delete_local(m["id"].as_str().unwrap_or(""));
                self.ctrl(sid, json!({"t": "del", "n": m["n"], "ok": r.is_ok(), "error": r.err()}));
            }
            "ping" => self.ctrl(sid, json!({"t": "pong"})),
            "slow" => self.slow_down(),
            "miss" => {
                self.slow_down();
                self.resend(sid, &m);
            }
            "gone" => {
                let _ = self.inbox.give_up(sid, m["m"].as_u64().unwrap_or(0) as u16);
                self.ctrl(sid, json!({"t": "reset"}));
            }
            "bye" => self.drop_session(sid),
            _ => {}
        }
    }
    /// khách báo mất mẩu: phát chậm lại một chút
    fn slow_down(&mut self) {
        self.gap = (self.gap * 5 / 4 + Duration::from_millis(1)).min(Duration::from_millis(30));
    }
    fn resend(&mut self, id: u16, m: &Value) {
        let mid = m["m"].as_u64().unwrap_or(0) as u16;
        let ranges: Ranges = serde_json::from_value(m["r"].clone()).unwrap_or_default();
        if !self.out.resend(id, mid, &ranges) {
            self.ctrl(id, json!({"t": "gone", "m": mid}));
        }
        self.wake.notify_one();
    }
    fn drop_session(&mut self, sid: u16) {
        self.out.drop_for(sid);
        self.inbox.drop_for(sid);
        if let Some(s) = self.sessions.remove(&sid) {
            for (id, c) in s.rooms.into_values() {
                self.remove_conn(&id, c);
            }
        }
    }

    // ---------------------------------------------------------------- vai khách
    /// Vừa nối được Bluetooth tới chủ phòng
    pub fn link_up(&mut self, mtu: Option<u16>) {
        self.out.clear();
        self.inbox.clear();
        self.link.sid = 1 + (uuid::Uuid::new_v4().as_u128() % 0xfffd) as u16;
        self.link.connected = true;
        self.link.last_rx = Some(Instant::now());
        self.link.chunk = mtu.map_or(CHUNK_DEFAULT, |m| (m as usize).saturating_sub(3).clamp(20, CHUNK_MAX));
        self.ble = "on";
        self.error = None;
        self.send_up(0, json!({"t": "hello", "mtu": mtu}).to_string().into_bytes());
        self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes());
        self.reopen_rooms();
    }
    pub fn link_down(&mut self) {
        self.link.connected = false;
        self.link.waiters.clear();
        self.out.clear();
        self.inbox.clear();
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            if let Some(c) = self.uplink_of(&id) {
                self.remove_conn(&id, c);
            }
        }
        self.out.clear();
    }
    fn reopen_rooms(&mut self) {
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            if let Some(c) = self.uplink_of(&id) {
                self.remove_conn(&id, c);
            }
            if self.rooms[&id].conns.values().any(|c| matches!(c.kind, Kind::Ws(_))) {
                self.uplink_open(&id);
            }
        }
    }
    fn uplink_open(&mut self, id: &str) {
        if self.role != Role::Client || !self.link.connected || self.uplink_of(id).is_some() {
            return;
        }
        self.send_up(0, json!({"t": "open", "room": id}).to_string().into_bytes());
        self.add_conn(id, Kind::Uplink);
        self.send_step1(id);
    }
    fn send_step1(&mut self, id: &str) {
        let Some(r) = self.rooms.get(id) else { return };
        let (hash, sv) = (r.hash, r.doc.transact().state_vector().encode_v1());
        self.send_up(hash, sync_msg(STEP1, &sv));
    }
    pub fn link_silent(&self) -> bool {
        self.link.last_rx.is_some_and(|t| t.elapsed() > Duration::from_secs(16))
    }
    pub fn say_bye(&mut self) {
        self.out.clear();
        self.send_up(0, br#"{"t":"bye"}"#.to_vec());
    }
    pub fn link_chunk(&mut self, data: &[u8]) {
        self.link.last_rx = Some(Instant::now());
        let sid = self.link.sid;
        let Some((id, room)) = address(data) else { return };
        if id != sid && !(id == BROADCAST && self.by_hash(room).is_some()) {
            return; // của máy khác hoặc phòng mình không mở
        }
        match self.inbox.feed(0, data) {
            Got::None => {}
            Got::Missing { mid, ranges, .. } => self.send_up(0, json!({"t": "miss", "m": mid, "r": ranges}).to_string().into_bytes()),
            Got::Broken { room, .. } => {
                self.send_up(0, br#"{"t":"slow"}"#.to_vec());
                match self.by_hash(room) {
                    Some((name, _)) => self.send_step1(&name),
                    None => self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes()),
                }
            }
            Got::Message { room: 0, msg, .. } => {
                let Ok(m) = serde_json::from_slice::<Value>(&msg) else { return };
                match m["t"].as_str().unwrap_or("") {
                    "reset" => self.reopen_rooms(),
                    "miss" => self.resend(sid, &m),
                    "gone" => {
                        if let Some((name, _)) = self.inbox.give_up(0, m["m"].as_u64().unwrap_or(0) as u16).and_then(|r| self.by_hash(r)) {
                            self.send_step1(&name);
                        }
                    }
                    "hello" => self.peer_name = m["name"].as_str().map(String::from),
                    "list" => self.link.docs = m["docs"].as_array().cloned().unwrap_or_default(),
                    "del" => {
                        if let Some(w) = m["n"].as_u64().and_then(|n| self.link.waiters.remove(&n)) {
                            let _ = w.send(m);
                        }
                    }
                    _ => {}
                }
            }
            Got::Message { room, msg, .. } => {
                if let Some((name, c)) = self.by_hash(room) {
                    self.handle(&name, c, &msg);
                }
            }
        }
    }
    fn by_hash(&self, hash: u16) -> Option<(String, u64)> {
        self.rooms.iter().filter(|(_, r)| r.hash == hash).find_map(|(id, _)| Some((id.clone(), self.uplink_of(id)?)))
    }

    // ---------------------------------------------------------------- chung
    /// Mẩu tiếp theo cần phát (None = hết hàng)
    pub fn next_chunk(&mut self) -> Option<Vec<u8>> {
        let size = match self.role {
            Role::Client => self.link.chunk,
            _ => self.sessions.values().map(|s| s.chunk).min().unwrap_or(CHUNK_DEFAULT),
        };
        self.out.next_chunk(size)
    }

    /// Gọi mỗi giây; `n` là số thứ tự giây
    pub fn tick(&mut self, n: u64) {
        if n.is_multiple_of(2) {
            self.save_all();
        }
        self.rooms.retain(|_, r| !r.conns.is_empty() || r.dirty || r.idle_since.elapsed() < Duration::from_secs(60));
        for (from, mid, ranges) in self.inbox.stalled() {
            let m = json!({"t": "miss", "m": mid, "r": ranges});
            let to = if self.role == Role::Client { self.link.sid } else { from };
            self.ctrl(to, m);
        }
        if self.role == Role::Host {
            for sid in self.sessions.iter().filter(|(_, s)| s.seen.elapsed() > SESSION_TIMEOUT).map(|(k, _)| *k).collect::<Vec<_>>() {
                self.drop_session(sid);
            }
            if self.sessions.is_empty() {
                self.out.clear();
            }
            if n.is_multiple_of(30) {
                self.gap = (self.gap * 4 / 5).max(self.base_gap);
            }
        }
        // tự lành: hỏi lại phần còn thiếu mỗi 15 giây (3 giây nếu lần đầu chưa tới), trừ lúc đang có ảnh trên đường
        let busy = self.out.progress.is_some() || self.inbox.progress().is_some();
        if self.role == Role::Client && self.link.connected && n.is_multiple_of(3) && !busy {
            for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
                let Some(c) = self.uplink_of(&id) else { continue };
                if n.is_multiple_of(15) || !self.rooms[&id].conns[&c].synced {
                    self.send_step1(&id);
                }
            }
        }
        if self.role == Role::Client && self.link.connected && n.is_multiple_of(5) {
            self.send_up(0, br#"{"t":"ping"}"#.to_vec());
            if self.list_wanted.is_some_and(|t| t.elapsed() < Duration::from_secs(6)) {
                self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes());
            }
        }
    }

    /// Đổi vai: dọn mọi thứ của vai cũ
    pub fn set_role(&mut self, role: Role, ble: &'static str) {
        if self.role == Role::Client {
            self.link_down();
        }
        for sid in self.sessions.keys().copied().collect::<Vec<_>>() {
            self.drop_session(sid);
        }
        self.out.clear();
        self.inbox.clear();
        self.link = Link::default();
        self.gap = self.base_gap;
        self.role = role;
        self.ble = ble;
        self.error = None;
        self.peer_name = None;
    }

    pub fn status(&self) -> Value {
        let p = |v: Option<(usize, usize)>| v.map(|(done, total)| json!({"done": done, "total": total}));
        json!({
            "role": match self.role { Role::None => "none", Role::Host => "host", Role::Client => "client" },
            "ble": self.ble, "error": self.error, "room": self.peer_name, "peers": self.sessions.len(),
            "connected": self.link.connected,
            "tx": p(self.out.progress),
            "rx": p(self.inbox.progress()),
        })
    }
}

fn awareness_msg(states: &[(u64, u64, Vec<u8>)]) -> Vec<u8> {
    let mut u = vec![];
    put_uint(&mut u, states.len() as u64);
    for (client, clock, state) in states {
        put_uint(&mut u, *client);
        put_uint(&mut u, *clock);
        put_bytes(&mut u, state);
    }
    let mut m = vec![MSG_AWARENESS as u8];
    put_bytes(&mut m, &u);
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::{GetString, Text};

    fn hub(name: &str) -> Hub {
        let dir = std::env::temp_dir().join(format!("studydocs-test-{}", uuid::Uuid::new_v4()));
        Hub::new(dir, name.into()).unwrap()
    }
    /// Một "cửa sổ giao diện": gửi cập nhật như trình duyệt
    struct Ui {
        conn: u64,
        _rx: mpsc::UnboundedReceiver<Vec<u8>>,
    }
    fn ui(h: &mut Hub, room: &str) -> Ui {
        let (tx, rx) = mpsc::unbounded_channel();
        Ui { conn: h.ws_open(room, tx), _rx: rx }
    }
    fn typed(h: &mut Hub, room: &str, u: &Ui, text: &str) {
        let d = Doc::new();
        d.get_or_insert_text("t").insert(&mut d.transact_mut(), 0, text);
        let upd = d.transact().encode_state_as_update_v1(&StateVector::default());
        h.handle(room, u.conn, &sync_msg(UPDATE, &upd));
    }
    fn text(h: &mut Hub, room: &str) -> String {
        let d = h.room(room).doc.clone();
        let t = d.get_or_insert_text("t");
        let s = t.get_string(&d.transact());
        s
    }
    /// Chạy "sóng" tới khi cả hai hết hàng; `lose(n)` = làm mất mẩu thứ n
    fn air(host: &mut Hub, clients: &mut [&mut Hub], mut lose: impl FnMut(usize) -> bool) {
        let mut n = 0;
        for _ in 0..200_000 {
            let mut idle = true;
            if let Some(c) = host.next_chunk() {
                idle = false;
                n += 1;
                if !lose(n) {
                    clients.iter_mut().for_each(|k| k.link_chunk(&c));
                }
            }
            for k in clients.iter_mut() {
                if let Some(c) = k.next_chunk() {
                    idle = false;
                    n += 1;
                    if !lose(n) {
                        host.host_chunk(&c);
                    }
                }
            }
            if idle {
                return;
            }
        }
        panic!("không bao giờ yên: có vòng lặp thông điệp");
    }
    fn join(h: &mut Hub) {
        h.set_role(Role::Client, "starting");
        h.link_up(Some(247));
    }

    #[test]
    fn three_machines_converge_and_persist() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        let ua = ui(&mut a, "r1");
        typed(&mut a, "r1", &ua, "viết trước khi vào phòng. ");
        join(&mut a);
        join(&mut b);
        let ub = ui(&mut b, "r1");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        let uh = ui(&mut h, "r1");
        typed(&mut h, "r1", &uh, "chủ phòng. ");
        typed(&mut b, "r1", &ub, &"ảnh".repeat(30_000));
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        let t = text(&mut h, "r1");
        assert!(t.contains("trước khi") && t.contains("chủ phòng") && t.len() > 90_000);
        assert_eq!(t, text(&mut a, "r1"));
        assert_eq!(t, text(&mut b, "r1"));
        assert_eq!(a.peer_name.as_deref(), Some("CHU"));
        assert_eq!(h.peers(), 2);
        // lưu rồi mở lại từ ổ cứng
        h.save_all();
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        assert_eq!(t, text(&mut again, "r1"));
    }

    #[test]
    fn heals_after_losing_chunks() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        join(&mut b);
        let ua = ui(&mut a, "r");
        let _ub = ui(&mut b, "r");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        typed(&mut a, "r", &ua, &"dữ liệu ".repeat(4000));
        air(&mut h, &mut [&mut a, &mut b], |n| n % 97 == 0);
        for _ in 0..3 {
            std::thread::sleep(Duration::from_millis(1600)); // chờ tới lượt xin gửi bù
            a.tick(15);
            b.tick(15);
            air(&mut h, &mut [&mut a, &mut b], |_| false);
        }
        let t = text(&mut a, "r");
        assert!(t.len() > 30_000);
        assert_eq!(t, text(&mut h, "r"));
        assert_eq!(t, text(&mut b, "r"));
    }

    #[test]
    fn offline_edits_merge_on_reconnect() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        let (ua, uh) = (ui(&mut a, "r"), ui(&mut h, "r"));
        air(&mut h, &mut [&mut a], |_| false);
        a.link_down();
        typed(&mut a, "r", &ua, "khách ngoại tuyến ");
        typed(&mut h, "r", &uh, "chủ ngoại tuyến ");
        a.link_up(None);
        air(&mut h, &mut [&mut a], |_| false);
        let t = text(&mut h, "r");
        assert!(t.contains("khách") && t.contains("chủ"));
        assert_eq!(t, text(&mut a, "r"));
    }

    #[test]
    fn quiet_room_stays_quiet() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        let ua = ui(&mut a, "r");
        // gõ rồi xoá một phần, như trình duyệt gửi lên
        let d = Doc::new();
        let t = d.get_or_insert_text("t");
        t.insert(&mut d.transact_mut(), 0, "xin chào cả nhà");
        t.remove_range(&mut d.transact_mut(), 3, 5);
        let u = d.transact().encode_state_as_update_v1(&StateVector::default());
        a.handle("r", ua.conn, &sync_msg(UPDATE, &u));
        air(&mut h, &mut [&mut a], |_| false);
        h.save_all();
        a.tick(15); // hỏi đồng bộ định kỳ
        air(&mut h, &mut [&mut a], |_| false);
        assert!(!h.rooms["r"].dirty, "không có gì mới thì không được lưu lại");
    }

    #[test]
    fn echoed_cursor_is_not_rebroadcast_or_stolen() {
        let mut h = hub("CHU");
        let (tx, mut rx) = mpsc::unbounded_channel();
        let a = ui(&mut h, "r");
        let b = h.ws_open("r", tx);
        let m = awareness_msg(&[(5, 1, b"{}".to_vec())]);
        h.handle("r", a.conn, &m);
        assert_eq!(rx.try_recv().unwrap(), m);
        h.handle("r", b, &m); // b dội lại
        h.ws_close("r", b);
        assert_eq!(h.rooms["r"].aw[&5].1, b"{}"); // b rời đi không xoá con trỏ của a
        h.ws_close("r", a.conn);
        assert_eq!(h.rooms["r"].aw[&5], (2, b"null".to_vec()));
    }

    #[test]
    fn list_and_delete_through_host() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        let uh = ui(&mut h, "cua-chu");
        typed(&mut h, "cua-chu", &uh, "x");
        let ua = ui(&mut a, "rieng");
        typed(&mut a, "rieng", &ua, "y");
        a.ws_close("rieng", ua.conn);
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        let l = a.list();
        assert_eq!(l.len(), 2);
        assert!(l.iter().any(|d| d["id"] == "rieng" && d["local"] == true));
        let mut rx = a.delete_remote("cua-chu").unwrap();
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(rx.try_recv().unwrap()["ok"], false); // đang có người mở
        h.ws_close("cua-chu", uh.conn);
        a.link.docs = vec![json!({"id": "cua-chu"})];
        let mut rx = a.delete_remote("cua-chu").unwrap();
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(rx.try_recv().unwrap()["ok"], true);
        assert!(h.list().is_empty());
        assert!(a.delete_remote("rieng").is_none());
    }

    #[test]
    fn corrupt_file_is_kept_aside_and_bad_input_ignored() {
        let mut h = hub("CHU");
        std::fs::write(h.file("hong"), [0xff; 50]).unwrap();
        let u = ui(&mut h, "hong");
        for junk in [&[][..], &[0], &[0, 2, 200], &[0, 2, 3, 255, 255, 255], &[1, 1, 9], &[9, 9]] {
            h.handle("hong", u.conn, junk);
        }
        typed(&mut h, "hong", &u, "vẫn chạy");
        assert_eq!(text(&mut h, "hong"), "vẫn chạy");
        assert!(std::fs::read_dir(&h.dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().contains(".hong-")));
        assert!(!valid_id("../x") && !valid_id("") && valid_id("abc-1_Z"));
    }
}
