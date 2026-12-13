//! Giữ tài liệu (CRDT Yjs), lưu xuống ổ cứng và chuyển thay đổi giữa các bên:
//! cửa sổ giao diện trên máy này (WebSocket), các máy khách Bluetooth (khi làm chủ phòng),
//! và chủ phòng (khi làm khách).
mod take;
mod chat;
use crate::files::{self, Files};
use crate::history::History;
use crate::library::{self, Info, Meta};
use crate::lock::{self, Key};
use crate::speed::{self, Feed, Meter, Run, Serve, Speed, Step};
use crate::mesh::{self, Crew, Who};
use crate::wire::*;
use crate::zip;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::sync::{mpsc, oneshot, Notify};
use yrs::updates::{decoder::Decode, encoder::Encode};
use yrs::{Doc, ReadTxn, StateVector, Transact, Update};

pub const MAX_PEOPLE: usize = 24;
pub const MIN_PEOPLE: usize = 2;
pub fn capacity(n: &Value) -> Option<usize> {
    usize::try_from(n.as_u64()?).ok().filter(|v| (MIN_PEOPLE..=MAX_PEOPLE).contains(v))
}

const SESSION_TIMEOUT: Duration = Duration::from_secs(20);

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
    confirmed: bool, // vector của máy cha đã bao gồm phần chữ sửa ngoài phòng
    synced: bool,     // đã nhận trọn phần còn thiếu ít nhất một lần
    hole: (u32, u8),  // phần đang thiếu, và đã hỏi mấy lần mà chưa lấp được (xem ask_vector)
}
impl Conn {
    fn remote(&self) -> Option<u16> {
        match self.kind { Kind::Ble(sid) => Some(sid), Kind::Uplink => Some(0), Kind::Ws(_) => None }
    }
}
/// Một tin ngắn cho giao diện về việc ai giữ phòng; `n` tăng mỗi lần có tin mới
#[derive(Default)]
struct Moved {
    n: u64,
    from: String,
    to: String,
    how: &'static str, // "me" máy này giữ phòng tiếp | "they" máy khác giữ phòng tiếp | "back" máy này nhường, vào lại làm khách
}

struct Room {
    hash: u16,
    doc: Doc,
    delta: Arc<Mutex<Vec<Vec<u8>>>>,
    conns: HashMap<u64, Conn>,
    tombs: HashMap<u64, (Instant, Option<u16>)>,
    aw: HashMap<u64, (u64, Vec<u8>)>, // clientID -> (đồng hồ, trạng thái JSON); "null" = đã rời, giữ lại để bản cũ không sống dậy
    backup_pending: bool,
    dirty: bool,
    save_failed: bool,
    savable: bool,
    cursors: HashMap<u64, (Instant, bool)>,
    idle_since: Instant,
}

// Chỉ để vẽ, không dùng để định tuyến hay bầu chủ. Cha đứng trước con,
// gốc có chỉ số cha bằng 0. Độ trễ tính theo 1/10 ms, chỉ có khi đã đo.
type RoomMap = Vec<(String, String, usize, Option<u32>, String)>;

// Giữ cả sơ đồ 24 máy trong làn thường, kể cả khi tên cần thoát ký tự JSON.
fn map_name(name: &str) -> String {
    let mut bytes = 0;
    name.chars().take_while(|&c| {
        bytes += c.len_utf8() + usize::from(matches!(c, '"' | '\\'));
        bytes <= 28
    }).collect::<String>().trim_end().to_owned()
}

fn read_map(value: &Value) -> Option<RoomMap> {
    let rows = value.as_array().filter(|a| (1..=MAX_PEOPLE).contains(&a.len()))?;
    let mut seen = HashSet::new();
    let mut map = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        if row.as_array()?.len() != 5 || row[1].as_str()?.len() > 128 { return None }
        let who = Who::read(&row[0], &row[1])?;
        let parent = row[2].as_u64().filter(|&p| p < i.max(1) as u64)?;
        let ping = if row[3].is_null() { None } else { Some(row[3].as_u64().filter(|&v| v <= 600_000)? as u32) };
        if !seen.insert(who.id.clone()) { return None }
        let os = row[4].as_str().filter(|s| s.len() <= 12 && s.bytes().all(|b| b.is_ascii_alphanumeric()))?;
        map.push((who.id, map_name(&who.name), parent as usize, ping, os.to_string()));
    }
    Some(map)
}

// Bản tin cũ có thể tới muộn sau khi đổi cha. Đối chiếu cả đường
// về gốc với lời chào đã nhận, kể cả khi hai nhánh cùng một chủ phòng.
fn map_matches_path(rows: &RoomMap, me: &str, path: &[String]) -> bool {
    let Some(mut i) = rows.iter().position(|r| r.0 == me) else { return false };
    for id in path.iter().rev() {
        if i == 0 { return false }
        i = rows[i].2;
        if rows[i].0 != *id { return false }
    }
    i == 0
}

#[derive(Default)]
struct MapState {
    received: RoomMap,
    sent: Option<u64>,
    updates: u32,
    ping: Option<u32>,
}

struct Session {
    map: MapState,
    chat: bool,
    seen: Instant,
    chunk: usize,
    rooms: HashMap<u16, (String, u64)>,
    closing: HashSet<u16>, // đã nhận close nhưng còn mẩu đang xin bù
    peer: Option<String>,
    known: bool, // đã chứng minh biết mật khẩu
    measured: Option<Instant>, // lần đo tốc độ gần nhất
    views: Option<HashSet<String>>,
    branch: usize,
    joined: u64, // thứ tự vào phòng (0 = mới hỏi thăm, chưa vào)
    heir: Option<Who>, // máy này tự khai là giữ phòng tiếp được
    refused: HashSet<u16>, // tài liệu không mở được vì trùng mã 16 bit với bài khác
}

impl Session {
    fn new() -> Self {
        Self { map: MapState::default(), chat: false, seen: Instant::now(), chunk: CHUNK_DEFAULT, rooms: HashMap::new(), closing: HashSet::new(), peer: None, known: false, measured: None, views: None, branch: 1, joined: 0, heir: None, refused: HashSet::new() }
    }
}

#[derive(Default)]
struct Link {
    map: MapState,
    radio: Value,
    typing_ready: Arc<Notify>,
    chat_enabled: bool,
    out: Outbox,
    last_edit: Option<Instant>,
    wake: Arc<Notify>,
    take: take::Batch,
    listed: bool,
    mirror: HashSet<String>,
    cached: HashSet<String>, // chỉ tải nền trong phòng này, chưa từng mở trên máy
    views: Vec<String>,
    delegated: HashMap<u64, (u16, Value, Instant)>,
    sid: u16,
    up: bool,        // đã có đường sóng
    connected: bool, // chủ phòng đã cho vào
    joining: Option<Instant>, // từ lúc chọn phòng tới khi được vào lần đầu, kể cả khi đổi đường nối
    pinned: bool,
    salt: Vec<u8>,
    keyed: Vec<u8>, // khoá đang giữ được tính từ muối nào
    password: String, // nhớ trong lúc chạy để tự vào lại khi mất sóng
    locked: &'static str, // "" | need (chờ mật khẩu) | wrong | open (phòng bỗng mất khoá)
    chunk: usize,
    docs: Vec<Value>,
    waiters: HashMap<u64, oneshot::Sender<Value>>,
    next_rpc: u64,
    last_rx: Option<Instant>,
    over: Option<&'static str>, // phải bỏ đường nối này: chủ phòng đi, hoặc đây không phải phòng mình cần
    entered: bool,    // đã từng vào được qua đường nối này
    opening: HashMap<u16, String>, // chờ chủ xác nhận đúng mã đầy đủ mới nhận chữ phát chung
    private: HashSet<String>, // trang riêng trên máy, không tự mở đường lên
    pending: HashSet<String>, // đã sửa trước khi có đường lên, còn phải trả lời STEP1 của chủ
    clash: HashSet<String>, // chủ phòng không mở được các bài này vì trùng mã 16 bit
}

pub struct Hub {
    origins: take::Origins,
    origin_error: bool,
    pomo: Value,
    chat: chat::Chat,
    dir: PathBuf,
    rooms: HashMap<String, Room>,
    pub closing: bool,
    history: History,
    pub files: Files,
    shared_files: HashMap<String, u64>,
    files_dirty: bool,
    index: HashMap<String, (SystemTime, u64, Info)>, // chữ của các tài liệu không mở, đọc lại khi file đổi
    next_conn: u64,
    pub saved_limit: usize,
    pub limit: usize,
    pub full: Option<usize>,
    protocol_refusal: Option<Instant>,
    pub host_name: String,
    pub role: Role,
    pub ble: &'static str, // off | starting | on | error
    pub error: Option<String>,
    pub peer_name: Option<String>,
    sessions: HashMap<u16, Session>,
    lock: Option<(Arc<Key>, Vec<u8>)>, // chủ phòng: khoá và muối của lần mở phòng này
    next_try: Instant,
    pub me: Who,        // mã của máy này trong lần chạy này, và tên
    pub relay: bool,
    pub children: usize,
    pub advertising: bool,
    path: Vec<String>, // từ chủ tới cha, chỉ dùng để tránh vòng khi nối lại
    total: usize,
    reported: usize,
    branch_limit: usize,
    pub can_host: bool, // phát được phòng, nên có thể lên thay
    crew: Crew,         // phòng đang ở: mã, chủ, danh sách lên thay
    crew_sent: u64,
    before: Option<(Crew, Instant)>, // vừa lên thay, chưa phát được: thông tin phòng lúc còn chủ cũ
    next: Option<Who>, // chủ phòng nhường cho máy này, tìm nó trước
    resumed: bool,
    alone: Instant, // không có khách từ lúc nào
    noted: (String, u32),
    room_pw: String, // chủ phòng giữ lại để còn vào phòng của máy khác khi nhường
    joins: u64,
    pub lost: Option<Instant>, // mất chủ phòng từ lúc nào
    told: bool,                // chủ phòng có báo trước khi đi
    hint: bool,
    shared: Option<HashSet<String>>, // None chỉ khi tự mở phòng cho cả thư viện
    pub yield_to: Option<Who>, // máy khác thắng, phải nhường phòng cho nó
    moved: Moved,
    link: Link,
    pub out: Outbox,
    inbox: Inbox,
    pub wake: Arc<Notify>,
    pub base_gap: Duration,
    pub gap: Duration,
    pub list_wanted: Option<Instant>,
    speed: Speed,
}

pub fn valid_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn entry(id: &str, m: &Meta, updated: SystemTime, online: usize) -> Value {
    let mut v = json!({"id": id, "title": m.title, "updatedAt": millis(updated), "online": online});
    if !m.kind.is_empty() { v["kind"] = json!(m.kind) }
    // để trống thì không gửi, đỡ tốn sóng
    if !m.subject.is_empty() { v["subject"] = json!(m.subject) }
    if !m.tags.is_empty() { v["tags"] = json!(m.tags) }
    if !m.by.is_empty() { v["by"] = json!(m.by) }
    if m.pin { v["pin"] = json!(true) }
    v
}
/// Dấu của danh sách giữ phòng, kèm trong nhịp hỏi thăm để biết thư báo danh sách có tới nơi không
fn crew_mark(c: &Crew) -> u64 {
    crc32fast::hash(c.to_json().to_string().as_bytes()) as u64
}
fn list_hash(docs: &Value) -> u64 {
    crc32fast::hash(docs.to_string().as_bytes()) as u64
}
pub(crate) fn load(bytes: &[u8]) -> Result<Doc, String> {
    let doc = Doc::new();
    let u = Update::decode_v1(bytes).map_err(|e| e.to_string())?;
    doc.transact_mut().apply_update(u).map_err(|e| e.to_string())?;
    Ok(doc)
}
fn millis(t: SystemTime) -> u64 {
    t.duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn keep_inline(files: &mut Files, id: &str, doc: &Doc) -> bool {
    for url in library::inline_images(doc) {
        if let Some(bytes) = files::from_data_url(&url) {
            match files::store(&files.root(), &bytes) {
                Ok(hash) => files.stored(&hash),
                Err(e) => {
                    crate::log!("Không cất được ảnh của {id}: {e}");
                    files.write_failed = true;
                    return false;
                }
            }
        } // Không giải mã được thì không có nội dung để cất.
    }
    true
}

pub fn pomo_now() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

impl Hub {
    pub fn new(dir: PathBuf, host_name: String) -> std::io::Result<Self> {
        std::fs::create_dir_all(&dir)?;
        // Cả ba hệ đều báo khi hàng đợi phát đã đầy; macOS và Linux nghỉ thêm một nhịp ngắn cho chắc, mất mẩu thì tự giãn ra (slow_down).
        let base_gap = Duration::from_millis(if cfg!(windows) { 0 } else { 2 });
        let saved_limit = std::fs::read(dir.join(".app/phong.json")).ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| capacity(&v["limit"])).unwrap_or(MAX_PEOPLE);
        Ok(Self {
            origins: take::read(&dir)?, origin_error: false,
            history: History::new(&dir),
            chat: Default::default(),
            files: Files::new(&dir),
            shared_files: HashMap::new(), files_dirty: true,
            dir,
            me: Who { id: mesh::new_mark(), name: mesh::clean_name(&host_name) },
            relay: true, children: 3, advertising: false,
            path: vec![], total: 1, reported: 1, branch_limit: 64,
            can_host: false,
            crew: Crew::default(),
            crew_sent: 0,
            before: None,
            next: None,
            resumed: false,
            alone: Instant::now(),
            noted: Default::default(),
            room_pw: String::new(),
            joins: 0,
            lost: None,
            told: false,
            hint: false, shared: None,
            yield_to: None,
            moved: Moved::default(),
            rooms: HashMap::new(),
            closing: false,
            index: HashMap::new(),
            next_conn: 1,
            saved_limit, limit: saved_limit, full: None, protocol_refusal: None,
            host_name,
            role: Role::None,
            pomo: Value::Null,
            ble: "off",
            error: None,
            peer_name: None,
            sessions: HashMap::new(),
            lock: None,
            next_try: Instant::now(),
            link: Link::default(),
            out: Outbox::default(),
            inbox: Inbox::default(),
            wake: Arc::new(Notify::new()),
            base_gap,
            gap: base_gap,
            list_wanted: None,
            speed: Speed::default(),
        })
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.ydoc"))
    }

    // ---------------------------------------------------------------- tài liệu
    fn room(&mut self, id: &str) -> &mut Room {
        if !self.rooms.contains_key(id) {
            let path = self.file(id);
            let mut savable = true;
            let mut backup_pending = false;
            let doc = match std::fs::read(&path) {
                Ok(b) => load(&b).inspect(|d| { // ảnh kiểu cũ nằm ngay trong tài liệu: cất sẵn vào kho, máy nào chuyển đổi trước cũng không phải gửi lại
                    backup_pending = !keep_inline(&mut self.files, id, d);
                }).unwrap_or_else(|e| {
                    // không đọc được thì cất file sang bên, tuyệt đối không ghi đè
                    crate::log!("File hỏng {}: {e}", path.display());
                    if let Err(e) = std::fs::rename(&path, self.dir.join(format!("{id}.ydoc.hong-{}", millis(SystemTime::now())))) {
                        savable = false;
                        crate::log!("Không cất được file hỏng {}: {e}. Đã chặn lưu để tránh ghi đè.", path.display());
                    }
                    Doc::new()
                }),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Doc::new(),
                Err(e) => {
                    savable = false;
                    crate::log!("Không đọc được {}: {e}. Đã chặn lưu để tránh ghi đè.", path.display());
                    Doc::new()
                }
            };
            let delta = Arc::new(Mutex::new(Vec::new()));
            let d = delta.clone();
            doc.observe_update_v1("hub", move |_, e| d.lock().unwrap().push(e.update.clone())).expect("observe");
            let room = Room { hash: room_hash(id), doc, delta, conns: HashMap::new(), tombs: HashMap::new(), aw: HashMap::new(), dirty: false, save_failed: false, backup_pending, savable, cursors: HashMap::new(), idle_since: Instant::now() };
            self.rooms.insert(id.to_string(), room);
        }
        self.rooms.get_mut(id).unwrap()
    }

    fn save(&mut self, id: &str) {
        let path = self.file(id);
        let Some(r) = self.rooms.get_mut(id).filter(|r| r.dirty && r.savable) else { return };
        if !id.starts_with('_') {
            self.history.before_save(id, &path);
        }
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
            Ok(()) => { r.dirty = false; r.save_failed = false }
            Err(e) => { r.save_failed = true; crate::log!("Không lưu được {}: {e}", path.display()) } // giữ dirty để lần sau thử lại
        }
    }
    // ---------------------------------------------------------------- lịch sử
    pub fn versions(&self, id: &str) -> Vec<Value> {
        if !valid_id(id) { return vec![] }
        self.history.list(id).into_iter().map(|s| json!({"at": s.at, "keep": s.keep, "size": s.size})).collect()
    }
    pub fn version(&self, id: &str, at: u64) -> Option<Vec<u8>> {
        valid_id(id).then(|| self.history.read(id, at))?
    }
    pub fn mark_version(&mut self, id: &str, keep: bool) -> Result<(), &'static str> {
        if !valid_id(id) || id.starts_with('_') { return Err("Mã tài liệu không hợp lệ") }
        self.save(id);
        let path = self.file(id);
        if self.history.mark(id, &path, keep) { Ok(()) } else { Err("Không lưu được mốc") }
    }

    pub fn save_all(&mut self) -> bool {
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            self.save(&id);
        }
        self.rooms.values().all(|r| !r.dirty)
    }

    /// Cập nhật `index` theo ổ cứng, trả về (mã, giờ sửa) của mọi file tài liệu
    fn scan_files(&mut self) -> Vec<(String, SystemTime)> {
        let mut out = vec![];
        for e in std::fs::read_dir(&self.dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".ydoc").filter(|i| valid_id(i) && !i.starts_with('_')) else { continue }; // "_..." là dữ liệu chung của nhóm, không phải bài ghi
            let Ok(md) = e.metadata() else { continue };
            let (mtime, len) = (md.modified().unwrap_or(SystemTime::now()), md.len());
            let fresh = self.index.get(id).is_some_and(|(m, l, _)| *m == mtime && *l == len);
            if !fresh && !self.rooms.contains_key(id) {
                let read = || Some(library::info_of(&std::fs::read(e.path()).ok().and_then(|b| load(&b).ok())?));
                let info = std::panic::catch_unwind(read).ok().flatten().unwrap_or_default();
                self.index.insert(id.into(), (mtime, len, info));
            }
            out.push((id.to_string(), mtime));
        }
        self.index.retain(|id, _| out.iter().any(|(o, _)| o == id));
        // tài liệu vừa tạo, chưa kịp ghi xuống ổ cứng
        for (id, r) in &self.rooms {
            if !id.starts_with('_') && r.doc.transact().state_vector() != StateVector::default() && !out.iter().any(|(o, _)| o == id) {
                out.push((id.clone(), SystemTime::now()));
            }
        }
        out
    }
    fn shared(&self, id: &str) -> bool {
        self.shared.as_ref().is_none_or(|ids| ids.contains(id))
    }
    fn local_docs(&mut self) -> Vec<Value> {
        let mut out: Vec<_> = self.scan_files().into_iter().map(|(id, at)| {
            let open = self.rooms.get(&id).map(|r| library::info_of(&r.doc));
            let none = Info::default();
            let info = open.as_ref().or_else(|| self.index.get(&id).map(|i| &i.2)).unwrap_or(&none);
            let mut v = entry(&id, &info.meta, at, self.online(&id));
            if !info.links.is_empty() { v["links"] = json!(info.links) }
            if !info.cards.is_empty() { v["cards"] = json!(info.cards) }
            v
        }).collect();
        out.sort_by_key(|d| std::cmp::Reverse(d["updatedAt"].as_u64()));
        out
    }
    /// Tìm trong mọi tài liệu nằm trên máy này
    pub fn search_in(&mut self, query: &str, remote: bool, subject: Option<&str>) -> Vec<Value> {
        let files: Vec<_> = self.scan_files().into_iter().filter(|(id, _)| {
            if remote { self.shared(id) } else {
                !self.link.connected || !self.link.cached.contains(id) || self.link.docs.iter().any(|d| d["id"] == *id)
            }
        }).map(|(id, at)| { let n = self.online(&id); (id, at, n) }).collect();
        let open: HashMap<&String, Info> = self.rooms.iter().map(|(id, r)| (id, library::info_of(&r.doc))).collect();
        let docs = files.iter().filter_map(|(id, at, n)| {
            let info = open.get(id).or_else(|| self.index.get(id).map(|i| &i.2))?;
            Some((entry(id, &info.meta, *at, *n), info))
        });
        if let Some(s) = subject { return library::in_subject(docs, s, query) }
        library::search(docs, query, &mut |h| if remote { None } else { self.files.pages(h) })
    }
    /// Chỉ trả mã tệp đã có tại máy này, kể cả trong những trang chưa mở lại.
    pub fn pending_pdfs(&mut self) -> Vec<String> {
        self.scan_files();
        let mut hashes = HashSet::new();
        let mut collect = |info: &Info| {
            hashes.extend(info.files.iter().filter(|f| f.pdf).map(|f| f.hash.clone()));
        };
        for (id, (_, _, info)) in &self.index {
            if !self.rooms.contains_key(id) { collect(info) }
        }
        for r in self.rooms.values() { collect(&library::info_of(&r.doc)) }
        let root = self.files.root();
        hashes.into_iter().filter(|h| self.files.has(h) && !root.join(format!("{h}.chu")).is_file()).collect()
    }
    // Chỉ nút ảnh/tệp trong trang đã chia sẻ mới cấp quyền, kể cả khi trang đã đóng.
    fn refresh_files(&mut self) {
        if !self.files_dirty { return }
        self.scan_files();
        let mut refs = HashMap::new();
        for (id, (_, _, info)) in &self.index {
            if !id.starts_with('_') && self.shared(id) && !self.rooms.contains_key(id) {
                for f in &info.files { refs.insert(f.hash.clone(), f.size); }
            }
        }
        for (id, r) in &self.rooms {
            if !id.starts_with('_') && self.shared(id) {
                for f in library::info_of(&r.doc).files { refs.insert(f.hash, f.size); }
            }
        }
        if self.shared_files.keys().any(|h| !refs.contains_key(h)) {
            self.out.drop_files();
            self.link.out.drop_files();
        }
        self.files.reconcile(&refs);
        self.shared_files = refs;
        self.files_dirty = false;
    }
    fn keep_files(&mut self) {
        self.refresh_files();
        for (hash, size) in &self.shared_files {
            if !self.files.has(hash) { self.files.keep(hash, *size) }
        }
    }
    /// Nội dung các tài liệu đang mở, cho việc dọn kho tệp
    pub fn open_docs(&self) -> Vec<Vec<u8>> {
        self.rooms.values().map(|r| r.doc.transact().encode_state_as_update_v1(&StateVector::default())).collect()
    }
    // ---------------------------------------------------------------- tệp đính kèm (xem files.rs)
    fn is_in(&self, sid: u16) -> bool {
        self.lock.is_none() || self.sessions.get(&sid).is_some_and(|s| s.known)
    }
    /// Xin các mẩu còn thiếu; gọi mỗi khi có mẩu về, có việc mới, và mỗi giây
    pub fn pump_files(&mut self) {
        let asks = match self.role {
            Role::Host => {
                let guests: Vec<u16> = self.sessions.keys().copied().filter(|s| self.is_in(*s)).collect();
                self.files.asks(Some(&guests))
            }
            Role::Client if self.link.connected && !self.sessions.is_empty() => {
                let guests: Vec<_> = self.members().map(|(&sid, _)| sid).collect();
                self.files.ask_neighbors(Some(&guests), true)
            }
            Role::Client if self.link.connected => self.files.asks(None),
            _ => return,
        };
        for (to, v) in asks {
            if to != 0 { self.ctrl(to, v) } else { self.send_up(0, v.to_string().into_bytes()) }
        }
    }
    pub fn stop_file(&mut self, hash: &str) {
        match (self.files.stop(hash), self.role) {
            (Some((0, v)), Role::Client) if self.link.connected => self.send_up(0, v.to_string().into_bytes()),
            (Some((to, v)), _) if to != 0 => self.ctrl(to, v),
            _ => {}
        }
    }
    fn file_ctrl(&mut self, from: u16, m: &Value) {
        self.refresh_files();
        let host = from != 0;
        let back = match m["t"].as_str().unwrap_or("") {
            "fileget" if m["f"].as_str().is_some_and(|h| self.shared_files.contains_key(h)) => self.files.asked(from, m, host),
            "filewho" => {
                if !host && self.members().next().is_some() {
                    for hash in m["f"].as_array().into_iter().flatten().take(32).filter_map(Value::as_str) {
                        if let Some(&size) = self.shared_files.get(hash) { self.files.keep(hash, size) }
                    }
                }
                self.files.known(m, &self.shared_files)
            }
            "filehave" if host => { self.files.source(from, m); None }
            "filestop" => { self.files.unask(from, m); None }
            "fileno" if !host => { self.files.absent(m); None }
            _ => None,
        };
        if let Some(v) = back { if host { self.ctrl(from, v) } else { self.send_up(0, v.to_string().into_bytes()) } }
        self.pump_files();
        self.link.wake.notify_one();
        self.wake.notify_one();
    }
    fn file_piece(&mut self, sid: u16, msg: &[u8]) {
        self.refresh_files();
        if let Some(hash) = self.files.on_piece(sid, msg) {
            if sid != 0 && self.link.connected {
                self.send_up(0, json!({"t":"filehave","f":[hash]}).to_string().into_bytes());
            }
        }
        self.pump_files();
        self.link.wake.notify_one();
        self.wake.notify_one(); // mẩu này có thể có máy khác đang chờ
    }
    /// Đổi môn/thẻ của một tài liệu trên máy này rồi báo cho mọi người đang mở nó
    pub fn set_meta(&mut self, id: &str, patch: &Value) -> Result<(), &'static str> {
        if !valid_id(id) || id.starts_with('_') || !(self.rooms.contains_key(id) || self.file(id).exists()) {
            return Err("Không có tài liệu này");
        }
        let r = self.room(id);
        library::set_meta(&r.doc, patch);
        r.idle_since = Instant::now();
        let deltas = std::mem::take(&mut *r.delta.lock().unwrap_or_else(|e| e.into_inner()));
        r.dirty |= !deltas.is_empty();
        for d in deltas {
            self.broadcast(id, sync_msg(UPDATE, &d), 0);
        }
        Ok(())
    }
    fn online(&self, id: &str) -> usize {
        self.rooms.get(id).map_or(0, |r| r.conns.values().filter(|c| !matches!(c.kind, Kind::Uplink)).count())
    }

    // Đọc cả phần chưa lưu, không mở WebSocket hay đường lên cho bản gốc.
    pub fn local_snapshot(&self, id: &str) -> Option<Vec<u8>> {
        if !valid_id(id) || id.starts_with('_') || !self.link.connected || self.shared(id)
            || self.at_host(id) || self.link.cached.contains(id) { return None }
        if let Some(r) = self.rooms.get(id) {
            return r.savable.then(|| r.doc.transact().encode_state_as_update_v1(&StateVector::default()))
        }
        let path = self.file(id);
        if std::fs::metadata(&path).ok()?.len() > MAX_MSG as u64 { return None }
        std::fs::read(path).ok()
    }

    /// Danh sách cho giao diện. Khi làm khách: danh sách của chủ phòng + tài liệu chỉ có trên máy này.
    pub fn list(&mut self) -> Vec<Value> {
        let mut local = self.local_docs();
        for d in &mut local {
            if let Some((room, name)) = self.origins.get(&take::key(d["id"].as_str().unwrap_or(""))) {
                d["origin"] = json!({"room": room, "name": name});
            }
        }
        if self.role != Role::Client || !self.link.connected {
            return local;
        }
        self.list_wanted = Some(Instant::now());
        let mut out = self.link.docs.clone();
        out.retain(|d| d["id"].as_str().is_some_and(|id| !self.foreign(id)));
        for d in &mut out { if let Some(o) = d.as_object_mut() { o.remove("origin"); } }
        let remote: HashSet<String> = out.iter().filter_map(|d| d["id"].as_str().map(String::from)).collect();
        // Bản sao nền theo danh mục của chủ, không biến thành trang riêng khi chủ xoá.
        out.extend(local.into_iter().filter(|d| {
            let id = d["id"].as_str().unwrap_or("");
            !remote.contains(id) && !self.link.cached.contains(id)
        }).map(|mut d| {
            let id = d["id"].as_str().unwrap_or("");
            if self.shared(id) || self.link.pending.contains(id) { d["sending"] = json!(true); }
            d["local"] = json!(true);
            d
        }));
        out
    }

    pub fn delete_local(&mut self, id: &str) -> Result<(), &'static str> {
        if !valid_id(id) || id.starts_with('_') {
            return Err("Mã tài liệu không hợp lệ");
        }
        if self.link.pending.contains(id) || self.rooms.get(id).is_some_and(|r| !r.conns.is_empty()) {
            return Err("Đang có người mở tài liệu này");
        }
        self.save(id);
        self.files_dirty = true;
        self.rooms.remove(id);
        let f = self.file(id);
        if f.exists() {
            std::fs::rename(&f, self.dir.join(format!("{id}.ydoc.deleted-{}", millis(SystemTime::now())))).map_err(|_| "Không xoá được file")?;
        }
        if let Some(ids) = &mut self.shared { ids.remove(id); }
        self.link.private.remove(id);
        self.link.cached.remove(id);
        if self.origins.remove(&take::key(id)).is_some() { self.write_origins() }
        Ok(())
    }
    /// Nhờ chủ phòng làm một việc và chờ trả lời
    fn ask_host(&mut self, mut m: Value) -> oneshot::Receiver<Value> {
        let (tx, rx) = oneshot::channel();
        self.link.next_rpc += 1;
        let n = self.link.next_rpc;
        self.link.waiters.insert(n, tx);
        m["n"] = json!(n);
        self.send_up(0, m.to_string().into_bytes());
        rx
    }
    fn at_host(&self, id: &str) -> bool {
        self.role == Role::Client && self.link.connected && !self.foreign(id) && self.link.docs.iter().any(|d| d["id"] == id)
    }
    /// Các việc dưới đây trả None khi không phải việc của chủ phòng (cứ làm trên máy này)
    pub fn delete_remote(&mut self, id: &str) -> Option<oneshot::Receiver<Value>> {
        self.at_host(id).then(|| {
            self.link.docs.retain(|d| d["id"] != id);
            self.ask_host(json!({"t": "del", "id": id}))
        })
    }
    pub fn set_meta_remote(&mut self, id: &str, patch: &Value) -> Option<oneshot::Receiver<Value>> {
        self.at_host(id).then(|| self.ask_host(json!({"t": "meta", "id": id, "patch": patch})))
    }
    pub fn search_remote(&mut self, query: &str, subject: Option<&str>) -> Option<oneshot::Receiver<Value>> {
        (self.role == Role::Client && self.link.connected).then(|| {
            let mut msg = json!({"t": "find", "q": query});
            if let Some(s) = subject { msg["findSubject"] = json!(s) }
            self.ask_host(msg)
        })
    }

    // ---------------------------------------------------------------- gửi
    fn queue(&mut self, id: u16, room: u16, msg: Vec<u8>) {
        self.out.push(id, room, msg);
        self.wake.notify_one();
    }
    fn ctrl(&mut self, sid: u16, v: Value) {
        if self.lock.is_some() && !self.sessions.get(&sid).is_some_and(|s| s.known) {
            return self.say_hello(sid); // người chưa vào phòng chỉ được nghe lời chào
        }
        self.queue(sid, 0, v.to_string().into_bytes());
    }
    fn plain(&mut self, sid: u16, v: Value) {
        self.out.push_plain(sid, v.to_string().into_bytes());
        self.wake.notify_one();
    }

    // ---------------------------------------------------------------- mật khẩu phòng
    /// Chủ phòng đặt mật khẩu ("" = không khoá). Muối được giữ theo phòng, kể cả khi đổi chủ.
    pub fn lock_room(&mut self, password: &str) {
        self.room_pw = password.trim().into();
        let salt = if self.link.salt.is_empty() { lock::new_salt() } else { self.link.salt.clone() };
        self.link.salt = salt.clone();
        self.lock = (!password.trim().is_empty()).then(|| (Arc::new(Key::derive(password, &salt)), salt));
        self.out.key = self.lock.as_ref().map(|(k, _)| (k.clone(), lock::DOWN));
    }
    // Chỉ tính trang có người xem thật, tránh các bản sao giữ nhau mở mãi.
    fn views(&self) -> Vec<String> {
        let mut ids: Vec<_> = self.rooms.iter().filter(|(id, r)| self.shared(id) && r.conns.values().any(|c| match c.kind {
            Kind::Ws(_) => true,
            Kind::Ble(sid) => self.sessions.get(&sid).is_some_and(|s| s.views.as_ref().is_none_or(|v| v.contains(*id))),
            Kind::Uplink => false,
        })).map(|(id, _)| id.clone()).collect();
        ids.sort();
        ids.truncate(64);
        ids
    }
    fn active(&self) -> Vec<String> {
        if self.crew.room.is_empty() { return vec![] }
        if self.role == Role::Host { return self.views() }
        let mut ids: Vec<_> = self.link.mirror.iter().filter(|id| self.shared(id)).cloned().collect();
        ids.sort();
        ids
    }
    fn page_set(m: &Value) -> Option<HashSet<String>> {
        Some(m.as_array()?.iter().take(64).filter_map(|v| v.as_str().filter(|s| valid_id(s)).map(String::from)).collect())
    }
    fn mirror(&mut self, m: &Value) {
        let Some(mut ids) = Self::page_set(&m["active"]) else { return };
        // Không cho máy khác tự kéo một trang riêng trên đĩa vào phòng.
        ids.retain(|id| {
            if self.rooms.iter().any(|(k, r)| k != id && r.hash == room_hash(id) && !r.conns.is_empty()) { return false }
            self.shared(id) || (!self.rooms.keys().any(|k| k.eq_ignore_ascii_case(id))
                && !self.file(id).try_exists().unwrap_or(true))
        });
        for id in &ids {
            if !self.link.opening.contains_key(&room_hash(id)) { self.uplink_open(id) }
        }
        let old = std::mem::replace(&mut self.link.mirror, ids);
        for id in old { if !self.link.mirror.contains(&id) { self.close_if_unused(&id) } }
    }
    fn branch(&self) -> usize { 1 + self.members().map(|(_, s)| s.branch).sum::<usize>() }
    fn branch_map(&self) -> RoomMap {
        let mut rows = vec![(self.me.id.clone(), map_name(&self.me.name), 0, self.link.map.ping, std::env::consts::OS.to_string())];
        let mut children: Vec<_> = self.members().map(|(_, s)| s).collect();
        children.sort_by_key(|s| s.joined);
        let mut seen = HashSet::from([self.me.id.clone()]);
        for s in children {
            let offset = rows.len();
            if s.map.received.is_empty() {
                if let Some(w) = &s.heir {
                    if rows.len() < MAX_PEOPLE && seen.insert(w.id.clone()) { rows.push((w.id.clone(), map_name(&w.name), 0, s.map.ping, String::new())) }
                }
            }
            for (i, (id, name, parent, ping, os)) in s.map.received.iter().enumerate() {
                if rows.len() >= MAX_PEOPLE || !seen.insert(id.clone()) { break }
                let latency = if i == 0 { ping.or(s.map.ping) } else { *ping };
                rows.push((id.clone(), name.clone(), if i == 0 { 0 } else { offset + *parent }, latency, os.clone()));
            }
        }
        rows
    }
    fn room_map(&self) -> RoomMap {
        if self.role == Role::Host { self.branch_map() }
        else if self.link.connected { self.link.map.received.clone() }
        else { vec![] }
    }
    // Mỗi nhánh báo lên, chủ tổng hợp rồi truyền xuống. Chỉ gửi khi đổi
    // hoặc khi dấu trong ping/pong cho thấy bản trước bị mất.
    fn sync_map(&mut self) {
        if self.link.connected && !self.path.is_empty() {
            let rows = json!(self.branch_map());
            let mark = list_hash(&rows);
            if self.link.map.sent.replace(mark) != Some(mark) {
                self.send_up(0, json!({"t":"roomMap","rows":rows}).to_string().into_bytes());
            }
        }
        if !self.members().any(|(_, s)| !s.map.received.is_empty()) { return }
        let map = self.room_map();
        if map.len() < 2 { return }
        let rows = json!(map);
        let mark = list_hash(&rows);
        let targets: Vec<_> = self.members().filter(|(_, s)| !s.map.received.is_empty() && s.map.sent != Some(mark)).map(|(&sid, _)| sid).collect();
        for sid in targets {
            self.sessions.get_mut(&sid).unwrap().map.sent = Some(mark);
            self.ctrl(sid, json!({"t":"roomMap","rows":rows,"mark":mark}));
        }
    }
    fn population(&self) -> usize {
        if self.role == Role::Host { self.branch() } else { self.total.max(self.branch() + self.path.len()) }
    }
    fn available(&self) -> bool {
        self.members().count() < self.children && self.population() < self.limit && self.branch() < self.branch_limit
    }
    // Hai nhánh có thể nhận chỗ cuối cùng trước khi tổng số mới tới nơi.
    // Giữ các con trực tiếp trước, rồi phân số chỗ còn lại theo thứ tự vào.
    fn allowance(&self, sid: u16) -> usize {
        let limit = self.branch_limit.min(self.limit);
        if self.branch() <= limit { return self.limit }
        let Some(s) = self.sessions.get(&sid) else { return 0 };
        let older = || self.members().filter(|(_, other)| other.joined < s.joined);
        if older().count() + 1 >= limit { return 0 }
        let reserved = 1 + self.members().count() + older().map(|(_, other)| other.branch - 1).sum::<usize>();
        1 + limit.saturating_sub(reserved)
    }
    pub fn configure(&mut self, m: &Value) {
        self.relay = m["relay"].as_bool().unwrap_or(true);
        self.children = m["children"].as_u64().unwrap_or(3).clamp(1, 23) as usize;
    }
    pub fn can_relay(&self) -> bool {
        self.role == Role::Client && self.link.connected && self.relay && self.can_host &&
            !self.path.is_empty() && self.path.first() == Some(&self.crew.host.id)
    }
    pub fn on_air(&self) -> bool {
        (self.role == Role::Host && self.ble == "on") || (self.can_relay() && self.advertising)
    }
    pub fn beacon(&self) -> String {
        // 0: nhánh hết chỗ, 1: nhận khách, 2: cả phòng đầy (vẫn hiện khi quét thủ công).
        let state = if !self.on_air() { 0 } else if self.population() >= self.limit { 2 } else { u8::from(self.available()) };
        format!("{}{:02x}{state}:{PROTOCOL:02x}", self.crew.room, self.path.len())
    }
    pub fn room_name(&self) -> String {
        if self.crew.host.name.is_empty() { self.host_name.clone() } else { self.crew.host.name.clone() }
    }
    pub fn room_id(&self) -> &str { &self.crew.room }
    pub fn expect_room(&mut self, room: String, name: String) {
        self.crew.room = room;
        self.peer_name = Some(name);
        self.link.joining = Some(Instant::now());
    }
    pub fn stop_relay(&mut self) {
        self.advertising = false;
        for sid in self.sessions.keys().copied().collect::<Vec<_>>() { self.drop_session(sid) }
        self.out.clear();
    }
    pub fn wake_for(&self, up: bool) -> Arc<Notify> {
        if up { self.link.wake.clone() } else { self.wake.clone() }
    }
    fn say_hello(&mut self, sid: u16) {
        let mut v = json!({"t": "hello", "protocol": PROTOCOL, "name": self.host_name, "limit": self.limit, "chat": self.chat_enabled()});
        if let Some((_, salt)) = &self.lock { v["lock"] = json!(lock::hex(salt)) }
        if !self.crew.room.is_empty() {
            v["room"] = json!(self.crew.room);
            let mut path = self.path.clone();
            path.push(self.me.id.clone());
            v["path"] = json!(path);
            v["capacity"] = json!(self.limit);
            v["total"] = json!(self.population());
        }
        self.plain(sid, v);
    }
    /// Mở thư của khách. None = không hợp lệ, đã trả lời nếu cần.
    fn unseal(&mut self, sid: u16, room: u16, msg: Vec<u8>) -> Option<Vec<u8>> {
        let Some((key, _)) = self.lock.clone() else { return Some(msg) };
        if self.sessions.get(&sid).is_some_and(|s| s.known) {
            if let Some(m) = key.open(lock::UP, room, &msg) { return Some(m) }
        }
        let m: Value = (room == 0).then(|| serde_json::from_slice(&msg).ok()).flatten().unwrap_or_default();
        match m["t"].as_str() {
            Some("hello") => {
                if let Some(s) = self.sessions.get_mut(&sid) { s.known = false }
                return Some(msg);
            }
            Some("auth") => {
                // mỗi giây chỉ xét một mật khẩu sai; ai tới trong lúc chờ thì bảo thử lại sau, không tính là sai
                if Instant::now() < self.next_try {
                    self.plain(sid, json!({"t": "later"}));
                } else if key.check(sid, m["p"].as_str().unwrap_or("")) {
                    self.sessions.entry(sid).or_insert_with(Session::new).known = true;
                    self.ctrl(sid, json!({"t": "in"}));
                } else {
                    self.next_try = Instant::now() + Duration::from_secs(1);
                    self.plain(sid, json!({"t": "denied"}));
                }
            }
            _ => self.say_hello(sid),
        }
        None
    }
    /// Khách nhập mật khẩu
    pub fn unlock(&mut self, password: &str) {
        if self.role != Role::Client || password.trim().is_empty() { return }
        if self.link.connected {
            if self.link.out.key.is_some() { return }
            self.lost_room();
            self.link.locked = "open";
        }
        if let Some(start) = &mut self.link.joining { *start = Instant::now() }
        self.link.password = password.trim().into();
        self.link.pinned = true;
        self.link.keyed.clear();
        self.prove();
    }
    fn prove(&mut self) {
        if !self.link.up || self.link.connected || self.link.salt.is_empty() { return }
        if self.link.password.is_empty() {
            if self.link.locked.is_empty() { self.link.locked = "need" }
            return;
        }
        let key = match &self.link.out.key {
            Some((k, _)) if self.link.keyed == self.link.salt => k.clone(), // gửi lại: khỏi tính khoá lần nữa
            _ => Arc::new(Key::derive(&self.link.password, &self.link.salt)),
        };
        self.link.keyed = self.link.salt.clone();
        let p = key.proof(self.link.sid);
        self.link.out.key = Some((key, lock::UP));
        self.link.locked = "";
        self.plain_up(json!({"t": "auth", "p": p}));
    }
    /// Thư từ chủ phòng. Khi đã có khoá thì chỉ lời chào và lời từ chối được phép không mã hoá.
    fn unseal_link(&mut self, room: u16, msg: Vec<u8>, zip: bool) -> Option<Vec<u8>> {
        let Some((key, _)) = self.link.out.key.clone() else { return Some(msg) };
        if let Some(m) = key.open(lock::DOWN, room, &msg) { return Some(m) }
        if zip { return None } // lời chào và lời từ chối trần không nén
        let m: Value = (room == 0).then(|| serde_json::from_slice(&msg).ok()).flatten()?;
        // đã vào phòng thì "denied" trần là đồ giả: tin nó là mất khoá rồi gửi chữ không mã hoá
        (matches!(m["t"].as_str(), Some("hello" | "retryHello")) || (!self.link.connected && matches!(m["t"].as_str(), Some("denied" | "later")))).then_some(msg)
    }
    fn on_hello(&mut self, m: &Value) {
        if m["protocol"] != PROTOCOL {
            if !self.link.connected { self.link.over = Some(WRONG_PROTOCOL) }
            return;
        }
        let room = m["room"].as_str().filter(|r| mesh::valid_mark(r)).unwrap_or("");
        // đang tự nối lại thì chỉ vào đúng phòng cũ: tên máy trùng nhau là chuyện thường
        if !self.crew.room.is_empty() && room != self.crew.room {
            self.link.over = Some("Phòng này không phải phòng cũ");
            return;
        }
        if m.get("lock").is_some() {
            if self.lost.is_some() && !self.link.pinned {
                self.link.over = Some("Phòng đã đổi khoá");
                return;
            }
            self.link.pinned = true;
        }
        let salt = m["lock"].as_str().filter(|s| mesh::valid_salt(s)).and_then(lock::unhex);
        // Phòng có mã giữ muối qua cả lần đổi chủ. Phiên cũ không có mã chỉ đổi khi đang kết nối.
        let rekey = self.link.connected && self.link.out.key.is_some() && self.crew.room.is_empty() && room.is_empty();
        if self.link.pinned && salt.as_ref().is_none_or(|s| !self.link.salt.is_empty() && *s != self.link.salt && !rekey) {
            if self.link.connected && self.link.out.key.is_none() { self.lost_room() }
            if !self.link.connected { self.link.locked = "open" }
            if self.lost.is_some() { self.link.over = Some("Phòng này không khoá như phòng cũ") }
            return;
        }
        self.limit = capacity(&m["limit"]).or_else(|| capacity(&m["capacity"])).unwrap_or(MAX_PEOPLE);
        if let Some(path) = m["path"].as_array() {
            let ids: Vec<String> = path.iter().filter_map(|v| v.as_str().filter(|id| mesh::valid_mark(id)).map(String::from)).collect();
            if ids.is_empty() || ids.len() >= 64 || ids.len() != path.len() || ids.contains(&self.me.id) ||
                ids.iter().collect::<HashSet<_>>().len() != ids.len() {
                self.link.over = Some("Đường nối tạo vòng");
                return;
            }
            self.path = ids;
            self.total = m["total"].as_u64().unwrap_or(1).clamp(1, 64) as usize;
        }
        self.peer_name = m["name"].as_str().map(mesh::clean_name);
        self.link.chat_enabled = m["chat"] == true;
        if let Some(salt) = salt {
            // Chủ có thể đã quên phiên dù muối chưa đổi.
            let again = self.link.connected;
            if again { self.lost_room() }
            if self.link.locked == "open" { self.link.locked = "" }
            if again || salt != self.link.salt || self.link.out.key.is_none() {
                self.link.salt = salt;
                self.prove();
            }
        } else { self.enter() }
        if self.crew.room.is_empty() { self.crew.room = room.into() }
    }
    fn enter(&mut self) {
        if self.link.pinned && self.link.out.key.is_none() { return }
        if std::mem::replace(&mut self.link.connected, true) { return }
        self.link.last_rx = Some(Instant::now());
        self.link.locked = "";
        self.link.entered = true;
        self.link.joining = None;
        self.lock = self.link.out.key.as_ref().map(|(k, _)| (k.clone(), self.link.salt.clone()));
        self.out.key = self.lock.as_ref().map(|(k, _)| (k.clone(), lock::DOWN));
        (self.lost, self.told, self.next) = (None, false, None);
        self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes());
        self.offer();
        if self.chat_enabled() { self.ask_chat() }
        self.reopen_rooms();
        self.pump_files();
    }
    fn send_up(&mut self, room: u16, msg: Vec<u8>) {
        if !self.link.connected || (self.link.pinned && self.link.out.key.is_none()) { return }
        // Không tính ping, danh sách và hỏi đồng bộ định kỳ khi đang để yên.
        if room != 0 && room != FILES && (msg.starts_with(&[MSG_SYNC as u8, UPDATE as u8]) || msg.starts_with(&[MSG_AWARENESS as u8])) {
            self.link.last_edit = Some(Instant::now());
        }
        self.link.out.push_up(self.link.sid, room, msg);
        self.link.wake.notify_one();
    }
    fn plain_up(&mut self, m: Value) {
        self.link.out.push_plain(self.link.sid, m.to_string().into_bytes());
        self.link.wake.notify_one();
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
        let mut ble = vec![];
        let mut up = false;
        let from_child = r.conns.get(&except).is_some_and(|c| matches!(c.kind, Kind::Ble(_)));
        for (c, conn) in r.conns.iter().filter(|(c, _)| **c != except) {
            let _ = c;
            match &conn.kind {
                Kind::Ws(tx) => {
                    let _ = tx.send(msg.clone());
                }
                Kind::Ble(sid) => ble.push(*sid),
                Kind::Uplink => up = true,
            }
        }
        let hash = r.hash;
        if msg.starts_with(&[MSG_SYNC as u8, UPDATE as u8]) {
            // Chỉ đánh dấu những đường thực sự có mặt trong lần chuyển này.
            for conn in r.conns.values() {
                let state = match conn.kind {
                    Kind::Uplink => &mut self.link.map,
                    Kind::Ble(sid) => match self.sessions.get_mut(&sid) { Some(s) => &mut s.map, None => continue },
                    Kind::Ws(_) => continue,
                };
                state.updates = state.updates.wrapping_add(1);
            }
        }
        if from_child {
            for sid in ble { self.queue(sid, hash, msg.clone()) }
        } else if !ble.is_empty() {
            self.queue(BROADCAST, hash, msg.clone());
        }
        if up { self.send_up(hash, msg) }
    }

    // ---------------------------------------------------------------- kết nối vào phòng
    fn add_conn(&mut self, id: &str, kind: Kind) -> u64 {
        let c = self.next_conn;
        self.next_conn += 1;
        let r = self.room(id);
        r.conns.insert(c, Conn { kind, aw: HashSet::new(), synced: false, confirmed: false, hole: (0, 0) });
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
        let owner = conn.remote();
        let gone: Vec<_> = conn.aw.iter().filter_map(|k| {
            r.cursors.remove(k);
            let (clock, state) = r.aw.get_mut(k)?;
            (*clock, *state) = (clock.saturating_add(1), b"null".to_vec());
            r.tombs.insert(*k, (Instant::now(), owner));
            Some((*k, *clock, state.clone()))
        }).collect();
        let empty = r.conns.is_empty();
        let hash = r.hash;
        match conn.kind {
            Kind::Ble(sid) => {
                self.inbox.drop_doc(sid, hash);
                self.out.drop_doc(sid, hash);
                if !r.conns.values().any(|c| matches!(c.kind, Kind::Ble(_))) {
                    self.out.drop_doc(BROADCAST, hash);
                    self.out.generations.remove(&hash);
                }
            }
            Kind::Uplink => {
                self.inbox.drop_doc(0, hash);
                self.link.out.drop_doc(self.link.sid, hash);
                self.link.out.generations.remove(&hash);
            }
            _ => {}
        }
        if !gone.is_empty() {
            self.broadcast(id, awareness_msg(&gone), 0); // con trỏ của máy này biến mất
        }
        if empty {
            self.save(id);
        }
    }

    pub fn ws_open(&mut self, id: &str, tx: mpsc::UnboundedSender<Vec<u8>>) -> u64 {
        // Mở trang riêng để xem hoặc dùng menu không được gửi luôn bản gốc.
        // Trang mới chưa có dữ liệu và trang đã đồng bộ vẫn mở như trước.
        if self.role == Role::Client && self.link.connected && !id.starts_with('_')
            && !self.shared(id) && !self.at_host(id) && !self.link.pending.contains(id)
            && !self.link.opening.values().any(|name| name == id)
            && (self.file(id).try_exists().unwrap_or(true) || self.rooms.get(id).is_some_and(|r| r.dirty)) {
            self.link.private.insert(id.to_string());
        }
        self.link.cached.remove(id);
        let c = self.add_conn(id, Kind::Ws(tx));
        self.uplink_open(id);
        c
    }
    pub fn ws_close(&mut self, id: &str, c: u64) {
        self.remove_conn(id, c);
        self.link.mirror.remove(id);
        self.close_if_unused(id);
    }
    fn close_if_unused(&mut self, id: &str) {
        let hash = room_hash(id);
        // Trang tạo bằng [[...]] có thể đóng trước khi chủ kịp xác nhận mở.
        if self.role != Role::Client || self.link.take.current() == Some(id) || self.link.mirror.contains(id) || self.link.pending.contains(id) || self.link.out.queued(self.link.sid, hash) { return }
        // Mất "opened" của bản sao nền: cha đã mở nhưng máy này chưa có Room.
        if !self.rooms.get(id).is_some_and(|r| r.conns.values().any(|c| !matches!(c.kind, Kind::Uplink))) {
            let up = self.uplink_of(id);
            if up.is_some() || self.link.opening.get(&hash).is_some_and(|o| o == id) {
                self.link.opening.remove(&hash);
                if let Some(up) = up { self.remove_conn(id, up) }
                self.send_up(0, json!({"t": "close", "room": id}).to_string().into_bytes());
            }
        }
    }
    fn uplink_of(&self, id: &str) -> Option<u64> {
        self.rooms.get(id)?.conns.iter().find(|(_, c)| matches!(c.kind, Kind::Uplink)).map(|(k, _)| *k)
    }

    /// Một thông điệp y-websocket từ kết nối `c`
    pub fn handle(&mut self, id: &str, c: u64, data: &[u8]) {
        if self.closing { return }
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
                    let diff = r.doc.transact().encode_state_as_update_v1(&sv);
                    let mine = ask_vector(&r.doc, &mut r.conns.get_mut(&c)?.hole);
                    let (from_up, busy) = match r.conns.get(&c)?.kind {
                        Kind::Uplink => (true, self.link.out.has_bulk(self.link.sid, r.hash)),
                        Kind::Ble(sid) => (false, self.out.has_bulk(sid, r.hash)),
                        Kind::Ws(_) => (false, false),
                    };
                    if !busy {
                        if from_up { r.conns.get_mut(&c)?.confirmed = sv >= r.doc.transact().state_vector() }
                        self.send_to(id, c, sync_msg(STEP2, &diff));
                    }
                    if !from_up {
                        self.send_to(id, c, sync_msg(STEP1, &mine)); // hỏi ngược lại phần mình còn thiếu
                    } else if !busy && self.link.pending.remove(id) {
                        self.close_if_unused(id);
                    }
                } else {
                    let u = Update::decode_v1(payload).ok()?;
                    // Bản đổi src thành mã có thể vượt bản đồng bộ nặng trên đường truyền.
                    // Khi ghép hai bản, Yrs xoá ngay src trước khi giao diện kịp thấy ảnh.
                    // Đọc riêng bản đến để tận dụng ảnh đã truyền, không xin lại cả tệp.
                    // Không cho bản cập nhật xoá ảnh cuối cùng trước khi cất được ảnh.
                    if r.backup_pending {
                        r.backup_pending = !keep_inline(&mut self.files, id, &r.doc);
                        if r.backup_pending { return None }
                    }
                    let inline = payload.windows(11).any(|s| s == b"data:image/");
                    if inline && load(payload).is_ok_and(|d| !keep_inline(&mut self.files, id, &d)) {
                        self.files.write_failed = true;
                        return None;
                    }
                    // Trả lời đồng bộ định kỳ thường không có gì mới: so trước/sau để khỏi lưu và phát thừa
                    let before = (kind == STEP2).then(|| r.doc.transact().snapshot());
                    r.doc.transact_mut().apply_update(u).ok()?;
                    r.conns.get_mut(&c)?.synced |= kind == STEP2;
                    if inline { r.backup_pending = !keep_inline(&mut self.files, id, &r.doc) }
                    let mut deltas = std::mem::take(&mut *r.delta.lock().unwrap_or_else(|e| e.into_inner()));
                    if before.is_some_and(|b| b == r.doc.transact().snapshot()) {
                        deltas.clear();
                    }
                    r.dirty |= !deltas.is_empty();
                    if !deltas.is_empty() { self.files_dirty = true }
                    if !deltas.is_empty() && self.link.opening.get(&r.hash).is_some_and(|o| o == id) {
                        self.link.pending.insert(id.into());
                    }
                    for d in deltas {
                        self.broadcast(id, sync_msg(UPDATE, &d), c);
                    }
                }
            }
            MSG_AWARENESS => {
                let mut u = get_bytes(&mut b)?;
                let n = get_uint(&mut u)?;
                if n > 256 || data.len() > 512 * 1024 || !b.is_empty() { return None }
                let mut batch = Vec::new();
                for _ in 0..n {
                    let (client, clock, state) = (get_uint(&mut u)?, get_uint(&mut u)?, get_bytes(&mut u)?);
                    if state.len() > 8192 || clock >= (1 << 53) || client >= (1 << 53) { return None }
                    batch.push((client, clock, state));
                }
                if !u.is_empty() { return None }
                // Tính cả các trang khác và con trỏ đã rời để đổi trang không đặt lại hạn mức.
                let owner = self.rooms.get(id)?.conns.get(&c)?.remote();
                let (mut held, mut used) = (0usize, 0usize);
                if let Some(sid) = owner {
                    for r in self.rooms.values() {
                        held += r.tombs.values().filter(|(_, o)| *o == owner).count();
                        for other in r.conns.values().filter(|x| x.remote() == Some(sid)) {
                            held += other.aw.len();
                            used += other.aw.iter().filter_map(|k| r.aw.get(k)).map(|v| v.1.len()).sum::<usize>();
                        }
                    }
                }
                let r = self.rooms.get_mut(id)?;
                let (mut news, mut stale) = (vec![], vec![]);
                let conn = r.conns.get_mut(&c)?;
                let mut bytes: usize = conn.aw.iter().filter_map(|k| r.aw.get(k)).map(|v| v.1.len()).sum();
                let (limit, budget) = if matches!(conn.kind, Kind::Uplink) { (256, 512 * 1024) } else { (64, 32 * 1024) };
                let (max_held, max_bytes) = if owner == Some(0) { (1024, 2 << 20) } else { (128, 128 * 1024) };
                for (client, clock, state) in batch {
                    let gone = state == b"null";
                    if let Some((k, s)) = r.aw.get(&client) {
                        if s == b"null" && !gone && clock <= *k { stale.push((client, *k, s.clone())) }
                        if clock < *k || (clock == *k && (!gone || s == b"null")) { continue }
                        if s != b"null" && !conn.aw.contains(&client) { continue }
                    } else if gone || r.aw.len() >= 256 { continue }
                    let old = if conn.aw.contains(&client) { r.aw[&client].1.len() } else { 0 };
                    if gone {
                        conn.aw.remove(&client);
                        if old == 0 { continue }
                        r.tombs.insert(client, (Instant::now(), owner));
                        if owner.is_some() { used -= old }
                        bytes -= old;
                    } else {
                        if (old == 0 && conn.aw.len() >= limit) || bytes - old + state.len() > budget { continue }
                        let fresh = old == 0 && !r.tombs.get(&client).is_some_and(|(_, o)| *o == owner);
                        if owner.is_some() && ((fresh && held >= max_held) || used - old + state.len() > max_bytes) { continue }
                        if !serde_json::from_slice::<Value>(state).is_ok_and(|s| s.is_object()) { continue }
                        if owner.is_some() {
                            held += usize::from(fresh);
                            used = used - old + state.len();
                        }
                        r.tombs.remove(&client);
                        conn.aw.insert(client);
                        bytes = bytes - old + state.len();
                    }
                    r.aw.insert(client, (clock, state.to_vec()));
                    news.push((client, clock, state.to_vec()));
                }
                // Gộp theo từng người trên nhánh. Nhịp tick gửi nốt vị trí cuối.
                let now = Instant::now();
                news.retain(|(k, _, state)| {
                    if state == b"null" { r.cursors.remove(k); return true }
                    if let Some((at, pending)) = r.cursors.get_mut(k) {
                        if now.duration_since(*at) < Duration::from_millis(100) {
                            *pending = true;
                            return false;
                        }
                    }
                    r.cursors.insert(*k, (now, false));
                    true
                });
                if !news.is_empty() {
                    self.broadcast(id, awareness_msg(&news), c);
                }
                if !stale.is_empty() {
                    self.send_to(id, c, awareness_msg(&stale));
                }
            }
            _ => return None,
        }
        if self.link.connected && self.uplink_of(id) == Some(c) { self.link.last_rx = Some(Instant::now()) }
        Some(())
    }

    // ---------------------------------------------------------------- vai chủ phòng
    // Giữ thêm suất cho phiên đã được phép vào nhưng chưa xác nhận.
    fn reserved(&self) -> usize {
        self.population() + self.sessions.values().filter(|s| s.joined == 0 && self.admitted(s)).count()
    }
    fn admitted(&self, s: &Session) -> bool {
        self.lock.is_none() || s.known
    }
    pub fn disconnected_peer(&mut self, peer: &str) {
        let sid = self.sessions.iter().find_map(|(&id, s)| (s.peer.as_deref() == Some(peer)).then_some(id));
        if let Some(id) = sid { self.drop_session(id) }
    }
    pub fn disconnect_all(&mut self) {
        for sid in self.sessions.keys().copied().collect::<Vec<_>>() {
            self.drop_session(sid);
        }
    }
    pub fn peers(&self) -> usize {
        self.sessions.len()
    }
    // Mỗi đường nối chỉ được giữ chỗ cho một mã phiên. Đổi phiên thì giải phóng phần đang ghép.
    pub fn peer_chunk(&mut self, peer: &str, mtu: u16, data: &[u8]) {
        let Some((sid, room)) = address(data) else { return };
        if sid == 0 || sid == BROADCAST { return }
        if let Some(s) = self.sessions.get(&sid) {
            if s.peer.as_deref() != Some(peer) { return }
        } else {
            if room != 0 || is_bulk(data) { return }
            self.disconnected_peer(peer);
        }
        self.host_chunk(data);
        if let Some(s) = self.sessions.get_mut(&sid) {
            s.chunk = s.chunk.min(chunk_for(mtu as usize));
            if s.peer.is_none() { s.peer = Some(peer.to_owned()); self.files.peer(sid, peer) }
        }
    }

    pub fn host_chunk(&mut self, data: &[u8]) {
        if data.len() >= 2 {
            let sid = u16::from_be_bytes([data[0], data[1]]);
            if let Some(s) = self.sessions.get_mut(&sid) {
                s.seen = Instant::now();
            }
        }
        let Some((from, room)) = address(data) else { return };
        if from == 0 || from == BROADCAST { return }
        // Chặn ngay mẩu đầu, trước khi cấp bộ ghép, xét mật khẩu hoặc mở tài liệu.
        if !self.sessions.get(&from).is_some_and(|s| self.admitted(s)) && self.reserved() >= self.limit {
            if self.sessions.contains_key(&from) { self.drop_session(from) }
            if room == 0 && is_first(data) && !is_bulk(data) {
                self.out.refuse(from, json!({"t":"denied","reason":"full","limit":self.limit,"room":self.crew.room}).to_string().into_bytes());
                self.wake.notify_one();
            }
            return;
        }
        if is_bulk(data) && !self.sessions.get(&from).is_some_and(|s| self.admitted(s)) { return }
        if room == FILES { self.files.air = Some(Instant::now()) }
        let got = match self.inbox.feed(from, data) {
            Got::Message { id, room, msg, zip } => {
                // Cả chủ lẫn máy chuyển tiếp chỉ tạo phiên sau lời chào hợp lệ.
                if !self.sessions.contains_key(&id) {
                    let hello = (room == 0 && !zip && msg.len() <= 1024)
                        .then(|| serde_json::from_slice::<Value>(&msg).ok()).flatten();
                    if let Some(m) = hello.filter(|m| m["t"] == "hello") {
                        self.host_ctrl(id, m);
                    } else {
                        // Chủ vừa quên phiên, yêu cầu bắt tay lại trước cả bước xác thực.
                        self.out.refuse(id, br#"{"t":"retryHello"}"#.to_vec());
                        self.wake.notify_one();
                    }
                    return;
                }
                let Some(msg) = self.unseal(id, room, msg).and_then(|m| {
                    if room != 0 { plain_of(room, m, zip) }
                    else if zip { zip::inflate(&m, 64 * 1024) }
                    else { (m.len() <= 64 * 1024).then_some(m) }
                }) else { return };
                Got::Message { id, room, msg, zip }
            }
            g => g,
        };
        match got {
            Got::None => {}
            Got::Missing { from, mid, ranges } => self.ctrl(from, json!({"t": "miss", "m": mid, "r": ranges})),
            Got::Broken { room: FILES, .. } => {} // quá giờ thì xin lại đúng mẩu đó
            Got::Broken { id, .. } => self.ctrl(id, json!({"t": "reset"})),
            Got::Message { id: sid, room: 0, msg, .. } if speed::is_piece(&msg) => self.speed_got_up(sid, &msg),
            Got::Message { id: sid, room: 0, msg, .. } => {
                if let Ok(m) = serde_json::from_slice::<Value>(&msg) {
                    if m["t"].as_str().is_some_and(|t| t.starts_with("speed")) && msg.len() > 256 { return }
                    if !m["n"].is_null() && !m["n"].is_u64() { return }
                    self.host_ctrl(sid, m);
                }
            }
            Got::Message { id, room: FILES, msg, .. } => self.file_piece(id, &msg),
            Got::Message { id: sid, room, msg, .. } => match self.sessions.get(&sid).and_then(|s| s.rooms.get(&room)).cloned() {
                Some((name, c)) => {
                    if let Some(data) = self.out.generations.get(&room).and_then(|g| msg.strip_prefix(g)) {
                        self.handle(&name, c, data);
                    }
                }
                None if self.sessions.get(&sid).is_some_and(|s| s.refused.contains(&room)) => {}
                None => self.ctrl(sid, json!({"t": "reset"})), // chủ phòng vừa khởi động lại: bảo khách mở lại
            },
        }
    }
    fn host_ctrl(&mut self, sid: u16, m: Value) {
        let t = m["t"].as_str().unwrap_or("");
        if t == "hello" && m["protocol"] != PROTOCOL {
            self.protocol_refusal = Some(Instant::now());
            self.drop_session(sid);
            self.out.refuse(sid, br#"{"t":"denied","reason":"protocol"}"#.to_vec());
            self.wake.notify_one();
            return;
        }
        if t != "bye" {
            self.sessions.entry(sid).or_insert_with(Session::new);
        }
        let joining = matches!(t, "open" | "list" | "heir") || (t == "heirq" && m["joined"] == true);
        if joining && self.sessions[&sid].joined == 0 && !self.available() {
            return self.ctrl(sid, json!({"t":"full"}));
        }
        if self.role == Role::Client && matches!(t, "del" | "meta" | "find") {
            if !self.link.connected || self.link.delegated.len() >= 64 { return }
            self.link.next_rpc += 1;
            let n = self.link.next_rpc;
            self.link.delegated.insert(n, (sid, m["n"].clone(), Instant::now()));
            let mut request = m;
            request["n"] = json!(n);
            return self.send_up(0, request.to_string().into_bytes());
        }
        if matches!(t, "del" | "meta") && !self.shared(m["id"].as_str().unwrap_or("")) {
            return self.ctrl(sid, json!({"t": t, "n": m["n"], "ok": false, "error": "Không có tài liệu này"}));
        }
        match t {
            "chatGet" | "chatSend" => self.chat_request(sid, &m),
            "hello" => {
                if m["join"] == true && self.sessions[&sid].joined == 0 && !self.available() {
                    return self.plain(sid, json!({"t":"full"}));
                }
                if let (Some(mtu), Some(s)) = (m["mtu"].as_u64(), self.sessions.get_mut(&sid)) {
                    s.chunk = chunk_for(mtu.min(0xffff) as usize);
                }
                self.say_hello(sid);
                self.files.someone_came();
            }
            "open" => {
                let Some(id) = m["room"].as_str().filter(|r| valid_id(r)).map(String::from) else { return };
                let hash = room_hash(&id);
                self.sessions.get_mut(&sid).unwrap().closing.remove(&hash);
                // Khách hỏi lại khi lời xác nhận bị rơi. Giữ nguyên lượt mở và các mẩu đang đi.
                if self.sessions[&sid].rooms.get(&hash).is_some_and(|(name, _)| name == &id) {
                    if let Some(g) = self.out.generations.get(&hash) {
                        return self.ctrl(sid, json!({"t": "opened", "room": id, "g": lock::hex(g)}));
                    }
                }
                let conflict = self.rooms.iter().any(|(o, r)| *o != id && r.hash == hash && !r.conns.is_empty());
                if let Some((old, c)) = self.sessions.get_mut(&sid).and_then(|s| s.rooms.remove(&hash)) {
                    self.remove_conn(&old, c);
                }
                // mã 16 bit trùng với bài khác đang có máy mở: thư phát chung sẽ ghi lẫn bài nọ vào bài kia
                // Không nhận một mã mới nếu nó có thể trỏ tới trang riêng đã có trên máy.
                let private = !self.shared(&id) && (self.rooms.keys().any(|o| o.eq_ignore_ascii_case(&id))
                    || self.file(&id).try_exists().unwrap_or(true));
                if conflict || private {
                    crate::log!("Không cho mở {id}: trang riêng hoặc trùng mã");
                    self.sessions.get_mut(&sid).unwrap().refused.insert(hash);
                    return self.ctrl(sid, json!({"t": "clash", "h": hash, "room": id}));
                }
                self.join_in(sid);
                if let Some(ids) = &mut self.shared { self.files_dirty = true; ids.insert(id.clone()); }
                let generation = *self.out.generations.entry(hash).or_insert_with(|| (uuid::Uuid::new_v4().as_u128() as u64).to_be_bytes());
                self.ctrl(sid, json!({"t": "opened", "room": id, "g": lock::hex(&generation)}));
                let c = self.add_conn(&id, Kind::Ble(sid));
                let s = self.sessions.get_mut(&sid).unwrap();
                s.refused.remove(&hash);
                s.rooms.insert(hash, (id.clone(), c));
                self.uplink_open(&id);
            }
            "close" => {
                let Some(name) = m["room"].as_str().filter(|s| valid_id(s)) else { return };
                let h = room_hash(name);
                if self.sessions[&sid].rooms.get(&h).is_none_or(|(id, _)| id != name) { return }
                if self.inbox.receiving(sid, h) {
                    self.sessions.get_mut(&sid).unwrap().closing.insert(h);
                    return
                }
                if let Some((id, c)) = self.sessions.get_mut(&sid).and_then(|s| s.rooms.remove(&h)) {
                    self.remove_conn(&id, c);
                    self.close_if_unused(&id);
                }
            }
            "list" => {
                self.join_in(sid);
                let docs = if self.role == Role::Client {
                    self.list_wanted = Some(Instant::now());
                    json!(self.link.docs)
                } else {
                    json!(self.local_docs().into_iter().filter(|d| self.shared(d["id"].as_str().unwrap_or(""))).collect::<Vec<_>>())
                };
                // khách gửi kèm mã kiểm của danh sách đang có; chưa đổi gì thì khỏi gửi lại cho đỡ tốn sóng
                if m["h"].as_u64() != Some(list_hash(&docs)) {
                    self.ctrl(sid, json!({"t": "list", "n": m["n"], "docs": docs}));
                }
            }
            "del" | "meta" => {
                let id = m["id"].as_str().unwrap_or("");
                let r = if t == "del" { self.delete_local(id) } else { self.set_meta(id, &m["patch"]) };
                // Lệnh ghi chỉ thực hiện một lần. Gửi dư một xác nhận ngắn phòng khi rơi mẩu.
                // Cả hai loại khách đều bỏ qua câu trả lời thứ hai cùng số n.
                let reply = json!({"t": t, "n": m["n"], "ok": r.is_ok(), "error": r.err()});
                self.ctrl(sid, reply.clone());
                self.ctrl(sid, reply);
            }
            "find" => {
                let docs = self.search_in(m["q"].as_str().unwrap_or(""), true, m["findSubject"].as_str());
                self.ctrl(sid, json!({"t": "find", "n": m["n"], "docs": docs}));
            }
            "roomMap" if self.sessions[&sid].joined > 0 => {
                let Some(rows) = read_map(&m["rows"]) else { return };
                if rows.iter().any(|r| r.0 == self.me.id || self.path.contains(&r.0)) { return }
                let s = self.sessions.get_mut(&sid).unwrap();
                if s.heir.as_ref().is_some_and(|w| w.id != rows[0].0) { return }
                s.map.received = rows;
            }
            "branch" | "ping" => {
                if let Some(n) = m["count"].as_u64().filter(|&n| n > 0 && n <= 64) {
                    self.sessions.get_mut(&sid).unwrap().branch = n as usize;
                }
                if let Some(ids) = Self::page_set(&m["views"]) { self.sessions.get_mut(&sid).unwrap().views = Some(ids) }
                if t == "branch" { return }
                let offered = self.sessions.get(&sid).is_some_and(|s| s.heir.is_some());
                let limit = self.allowance(sid);
                if limit == 0 { return self.ctrl(sid, json!({"t":"full"})) }
                let mut pong = json!({"t": "pong", "heir": offered, "total": self.population()});
                if let Some(mark) = m["map"].as_u64() {
                    let state = &mut self.sessions.get_mut(&sid).unwrap().map;
                    if state.sent != Some(mark) { state.sent = None }
                    pong["map"] = json!(list_hash(&json!(state.received)));
                }
                if m.get("pomoRev").is_some_and(|rev| *rev != self.pomo["rev"]) { self.send_pomo(sid) }
                if !self.crew.room.is_empty() { pong["active"] = json!(self.active()); pong["limit"] = json!(limit) }
                self.ctrl(sid, pong);
                if m["chat"].is_string() { self.chat_request(sid, &m) }
                if m["h"].as_u64().is_some_and(|h| h != (self.crew_sent & 0xffff_ffff)) { self.send_crew(sid) } // thư lần trước đã rơi
            }
            // khách khai là giữ phòng tiếp được. Tới được đây nghĩa là đã chứng minh mật khẩu (xem unseal)
            "heir" => {
                let Some(who) = Who::read(&m["id"], &m["name"]).filter(|w| w.id != self.me.id) else { return };
                self.join_in(sid);
                for s in self.sessions.values_mut().filter(|s| s.heir.as_ref().is_some_and(|h| h.id == who.id)) { s.heir = None } // phiên cũ của cùng máy
                self.sessions.get_mut(&sid).unwrap().heir = Some(who);
            }
            // một chủ phòng khác của cùng phòng hỏi thăm, rồi báo nếu bên này phải nhường
            "heirq" => {
                if m["joined"] == true { self.join_in(sid) }
                self.send_crew(sid)
            }
            "heirmeet" => {
                let term = m["term"].as_u64().and_then(|t| u32::try_from(t).ok());
                if let (Some(term), Some(who)) = (term, Who::read(&m["id"], &m["name"])) {
                    if mesh::wins((term, &who.id), (self.crew.term, &self.me.id)) { self.hint = true }
                }
            }
            "slow" => self.slow_down(),
            "miss" => self.resend(false, sid, &m),
            "gone" => {
                if self.inbox.give_up(sid, m["m"].as_u64().unwrap_or(0) as u16) != Some(FILES) { self.ctrl(sid, json!({"t": "reset"})) }
            }
            "bye" => self.drop_session(sid),
            t if t.starts_with("speed") => self.speed_ctrl(sid, t, &m),
            t if t.starts_with("file") => self.file_ctrl(sid, &m),
            _ => {}
        }
    }
    // ---------------------------------------------------------------- ai giữ phòng tiếp
    /// Chủ phòng mở phòng. Mở lại trong vòng nửa ngày thì vẫn là phòng cũ (cùng mã), để bạn cũ tự nối lại, và nếu máy khác
    /// đang giữ phòng thay thì hai phòng nhận ra nhau mà nhập làm một.
    pub fn open_room(&mut self, password: &str) {
        let mut old = || {
            let f = self.dir.join(".app").join("phong.json");
            let fresh = std::fs::metadata(&f).ok()?.modified().ok()?.elapsed().is_ok_and(|t| t < Duration::from_secs(12 * 3600));
            let v: Value = serde_json::from_slice(&std::fs::read(&f).ok().filter(|_| fresh)?).ok()?;
            self.link.salt = v["salt"].as_str().and_then(lock::unhex).filter(|s| s.len() == 16).unwrap_or_default();
            Some((v["room"].as_str().filter(|r| mesh::valid_mark(r))?.to_string(), u32::try_from(v["term"].as_u64()?).ok()?))
        };
        let old = old();
        self.lock_room(password);
        self.resumed = old.is_some();
        let (room, term) = old.unwrap_or_else(|| (mesh::new_mark(), mesh::FIRST_TERM));
        self.crew = Crew { room, term, host: self.me.clone(), heirs: vec![] };
        self.note_room();
        self.load_chat(true);
    }
    fn note_room(&mut self) {
        let now = (self.crew.room.clone(), self.crew.term);
        if now == self.noted || now.0.is_empty() { return }
        let dir = self.dir.join(".app");
        let r = std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join("phong.json"), json!({"room": now.0, "term": now.1, "limit": self.limit, "salt": lock::hex(&self.link.salt)}).to_string()));
        if let Err(e) = r { crate::log!("Không ghi được mã phòng: {e}"); return }
        if self.role == Role::Host { self.saved_limit = self.limit }
        self.noted = now;
    }
    /// Phiên này thật sự vào phòng (không chỉ hỏi thăm)
    fn join_in(&mut self, sid: u16) {
        let Some(s) = self.sessions.get_mut(&sid).filter(|s| s.joined == 0) else { return };
        self.joins += 1;
        s.joined = self.joins;
        if !self.pomo.is_null() { self.send_pomo(sid) }
        if self.role == Role::Host { self.crew.term = mesh::joined_term(self.crew.term) }
    }
    fn members(&self) -> impl Iterator<Item = (&u16, &Session)> {
        self.sessions.iter().filter(|(_, s)| s.joined > 0 && self.admitted(s))
    }
    /// Cập nhật danh sách máy giữ phòng tiếp: ai vào trước đứng trước
    fn count_crew(&mut self) -> u64 {
        if self.role == Role::Client { return crew_mark(&self.crew) }
        let mut list: Vec<_> = self.members().filter_map(|(_, s)| Some((s.joined, s.heir.clone()?))).collect();
        list.sort_by_key(|x| x.0);
        self.crew.heirs = list.into_iter().map(|x| x.1).collect();
        crew_mark(&self.crew)
    }
    fn send_crew(&mut self, sid: u16) {
        self.count_crew();
        let mut m = self.crew.to_json();
        m["total"] = json!(self.population());
        m["active"] = json!(self.active());
        self.ctrl(sid, m);
    }
    /// Khách khai với chủ phòng: máy này giữ phòng tiếp được (không thì chỉ hỏi danh sách)
    fn offer(&mut self) {
        let m = if self.can_host { json!({"t": "heir", "id": self.me.id, "name": self.me.name}) } else { json!({"t": "heirq", "joined": true}) };
        self.send_up(0, m.to_string().into_bytes());
    }
    fn on_crew(&mut self, m: &Value) {
        let Some(c) = Crew::read(m).filter(|c| c.room == self.crew.room) else { return };
        if let Some(n) = m["total"].as_u64() { self.total = n.clamp(1, 64) as usize }
        self.mirror(m);
        let old = std::mem::replace(&mut self.crew, c);
        let new = self.crew.host.name.clone();
        if old.host.id == self.me.id { self.tell(old.host.name, new, "back") }
        else if !old.host.id.is_empty() && old.host.id != self.crew.host.id { self.tell(old.host.name, new, "they") }
    }
    fn tell(&mut self, from: String, to: String, how: &'static str) {
        crate::log!("Giữ phòng: {from:?} -> {to:?} ({how})");
        self.moved = Moved { n: self.moved.n + 1, from, to, how };
    }
    /// Tên các máy có thể đang giữ phòng này, nên thử trước thì đứng trước
    pub fn wanted(&self) -> Vec<String> {
        let all = self.next.iter().chain([&self.crew.host]).chain(&self.crew.heirs);
        all.filter(|w| w.id != self.me.id).map(|w| w.name.clone()).chain(self.peer_name.clone()).filter(|n| !n.is_empty()).collect()
    }
    pub fn has_room_mark(&self) -> bool {
        !self.crew.room.is_empty()
    }
    pub fn has_heirs(&self) -> bool {
        !self.crew.heirs.is_empty()
    }
    /// Tới lượt máy này lên giữ phòng chưa
    pub fn my_turn(&self) -> bool {
        self.role == Role::Client && (!self.link.pinned || !self.link.password.is_empty()) && self.can_host && self.lost.is_some_and(|t| self.crew.due(&self.me.id, t.elapsed(), self.told))
    }
    /// Khách lên làm chủ phòng: cùng mã phòng, cùng mật khẩu. Cửa sổ soạn thảo vẫn nối với app nên người đang gõ không thấy gì.
    pub fn lead(&mut self) {
        if self.link.pinned && self.link.password.is_empty() { return }
        let (pw, old, lost) = (std::mem::take(&mut self.link.password), std::mem::take(&mut self.crew), self.lost);
        let salt = self.link.salt.clone();
        let shared = self.shared.take().unwrap_or_default();
        // Các trang đã đồng bộ giờ nằm ngay trên máy chủ.
        self.link.pending.retain(|id| !shared.contains(id));
        let limit = self.limit;
        let pomo = self.pomo.take();
        let chat = std::mem::take(&mut self.chat);
        self.set_role(Role::Host, "starting");
        self.chat = chat;
        self.pomo = pomo;
        self.limit = limit;
        self.shared = Some(shared);
        self.link.salt = salt;
        self.lock_room(&pw);
        self.crew = Crew { room: old.room.clone(), term: mesh::heir_term(old.term), host: self.me.clone(), heirs: vec![] };
        self.load_chat(false); // kiểm tra tệp cũ trước khi ghi, giữ tin từ chủ phòng trước
        self.save_chat();
        self.before = Some((old, lost.unwrap_or_else(Instant::now)));
    }
    /// Vừa lên thay, chưa phát được
    pub fn rising(&self) -> bool {
        self.before.is_some()
    }
    /// Chủ phòng thành khách của cùng phòng: nhường cho `yield_to`, hoặc lên thay mà máy này không phát được
    pub fn follow(&mut self) {
        let (pw, next) = (std::mem::take(&mut self.room_pw), self.yield_to.take());
        let (crew, lost) = match self.before.take() {
            Some(b) if next.is_none() => b,
            _ => {
                self.count_crew();
                let mut c = self.crew.clone();
                c.heirs.push(self.me.clone()); // tìm mãi không thấy ai thì lại tự mở
                (c, Instant::now())
            }
        };
        let salt = self.link.salt.clone();
        let local: HashSet<_> = self.scan_files().into_iter().map(|(id, _)| id).chain(self.rooms.keys().cloned()).collect();
        let (shared, private) = match self.shared.take() {
            Some(shared) => {
                let private = local.difference(&shared).filter(|id| !self.link.pending.contains(*id)).cloned().collect();
                (shared, private)
            }
            None => (local, HashSet::new()),
        };
        self.set_role(Role::Client, "starting");
        self.link.private = private;
        self.shared = Some(shared);
        self.link.pinned = !pw.is_empty();
        if self.link.pinned { self.link.salt = salt }
        self.link.password = pw;
        (self.crew, self.lost, self.next) = (crew, Some(lost), next);
    }
    /// Báo cho mọi người trước khi đóng phòng. `to` = đang nhường cho máy này; trống = máy đầu danh sách lên thay
    pub fn farewell(&mut self) {
        self.count_crew();
        let crew = self.crew.to_json();
        let to = self.yield_to.as_ref().map(|w| json!([w.id, w.name]));
        for sid in self.members().map(|(k, _)| *k).collect::<Vec<_>>() {
            self.ctrl(sid, json!({"t": "heirgo", "to": to, "crew": crew}));
        }
    }
    pub fn salt(&self) -> Option<Vec<u8>> { self.lock.as_ref().map(|(_, s)| s.clone()) }
    /// Có thể đang có máy khác giữ cùng phòng này: bao lâu đi dò một lần? Phòng mới tinh thì khỏi.
    pub fn look_gap(&self) -> Option<Duration> {
        if self.role != Role::Host || self.ble != "on" || self.crew.room.is_empty() { return None }
        if self.hint { return Some(Duration::from_secs(5)) }
        let promoted = self.crew.term != mesh::FIRST_TERM;
        match self.members().next().is_none() {
            // đang một mình thì dò không phiền ai; lâu quá không thấy thì thưa dần
            true if promoted || self.resumed || self.joins > 0 => Some(Duration::from_secs(if self.alone.elapsed() < Duration::from_secs(300) { 8 } else { 60 })),
            // đang có khách: quét và nối làm sóng của phòng khựng một nhịp, nên thưa thôi
            false if promoted => Some(Duration::from_secs(60)),
            _ => None,
        }
    }
    /// Phòng này dưới mắt một chủ phòng đi dò: (phòng, mật khẩu)
    pub fn start_probe(&mut self) -> (Crew, String) {
        self.hint = false;
        self.claim()
    }
    pub fn claim(&self) -> (Crew, String) {
        (self.crew.clone(), self.room_pw.clone())
    }

    /// khách báo mất mẩu: phát chậm lại một chút
    fn slow_down(&mut self) {
        self.gap = (self.gap * 5 / 4 + Duration::from_millis(1)).min(Duration::from_millis(30));
    }
    fn resend(&mut self, up: bool, id: u16, m: &Value) {
        let Some(mid) = m["m"].as_u64().and_then(|x| u16::try_from(x).ok()) else { return };
        if !m["r"].as_array().is_some_and(|r| r.len() <= 40) { return }
        let ranges: Ranges = serde_json::from_value(m["r"].clone()).unwrap_or_default();
        if !self.shared_files.is_empty() { self.refresh_files() }
        if up {
            if !self.link.out.resend(id, mid, &ranges) {
                self.send_up(0, json!({"t": "gone", "m": mid}).to_string().into_bytes());
            }
            self.link.wake.notify_one();
        } else {
            // Mất 1/40 mẩu vẫn có thể phải bù ở mọi khối 12 KB. Chỉ giãn nhịp
            // cả phòng khi phải gửi lại ít nhất 5%, hoặc khách báo "slow".
            match self.out.resend_loss(id, mid, &ranges) {
                None => self.ctrl(id, json!({"t": "gone", "m": mid})),
                Some(5..) => self.slow_down(),
                _ => {}
            }
        }
        self.wake.notify_one();
    }
    fn drop_session(&mut self, sid: u16) {
        self.out.drop_for(sid);
        self.inbox.drop_for(sid);
        if self.speed.serve.as_ref().is_some_and(|s| s.sid == sid) { self.speed.serve = None }
        self.link.delegated.retain(|_, (to, _, _)| *to != sid);
        self.files.forget(sid);
        if let Some(s) = self.sessions.remove(&sid) {
            for (id, c) in s.rooms.into_values() {
                self.remove_conn(&id, c);
                self.close_if_unused(&id);
            }
        }
    }

    // ---------------------------------------------------------------- vai khách
    /// Chỉ ghi nhật ký khi thông số đường nối trực tiếp thay đổi.
    pub fn radio(&mut self, mtu: Option<u16>, interval: Option<f64>, latency: Option<u16>, tx: Option<&str>, rx: Option<&str>, boost: Option<bool>) {
        let info = json!({"mtu":mtu, "intervalMs":interval, "latency":latency, "txPhy":tx, "rxPhy":rx, "boost":boost});
        if !self.link.up || self.link.radio == info { return }
        let show = |key: &str| if info[key].is_null() { String::from("không rõ") } else { info[key].to_string() };
        crate::log!("Bluetooth: nhịp (ms) {}, độ trễ cho phép (nhịp) {}, PHY gửi/nhận {}/{}, MTU {}, boost {}",
            show("intervalMs"), show("latency"), tx.unwrap_or("không rõ"), rx.unwrap_or("không rõ"), show("mtu"), show("boost"));
        self.link.radio = info;
    }
    /// Vừa nối được Bluetooth tới chủ phòng
    pub fn link_up(&mut self, mtu: Option<u16>) {
        self.link.out.clear();
        self.inbox.clear();
        self.link.sid = 1 + (uuid::Uuid::new_v4().as_u128() % 0xfffd) as u16;
        self.full = None;
        self.protocol_refusal = None;
        self.link.up = true;
        self.link.map = MapState::default();
        self.link.last_edit = None;
        self.link.radio = Value::Null;
        self.radio(mtu, None, None, None, None, None);
        self.branch_limit = 64;
        self.link.connected = false;
        self.files.cut();
        self.link.locked = "";
        (self.link.over, self.link.entered) = (None, false);
        self.link.clash.clear();
        self.link.out.key = None;
        self.link.last_rx = Some(Instant::now());
        self.link.chunk = mtu.map_or(CHUNK_DEFAULT, |m| chunk_for(m as usize));
        self.ble = "on";
        self.error = None;
        self.greet();
    }
    fn greet(&mut self) {
        let mtu = self.link.chunk + 3;
        self.plain_up(json!({"t": "hello", "protocol": PROTOCOL, "mtu": mtu, "join": true}));
    }
    pub fn link_down(&mut self) {
        if std::mem::take(&mut self.link.entered) { self.lost = Some(Instant::now()) }
        self.link.up = false;
        self.link.radio = Value::Null;
        self.lost_room();
    }
    fn lost_room(&mut self) {
        self.link.map = MapState::default();
        self.speed.fail("Mất kết nối trong lúc đo. Thử lại sau.");
        self.stop_batch();
        self.link.listed = false;
        self.link.connected = false;
        self.stop_relay();
        self.link.delegated.clear();
        self.link.mirror.clear();
        self.link.views.clear();
        self.link.opening.clear();
        for (id, r) in &self.rooms {
            if self.uplink_of(id).is_some() && self.link.out.queued(self.link.sid, r.hash) {
                self.link.pending.insert(id.clone());
            }
        }
        self.link.waiters.clear();
        self.files.cut();
        self.link.out.clear();
        self.inbox.clear();
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            if let Some(c) = self.uplink_of(&id) {
                self.remove_conn(&id, c);
            }
        }
        self.link.out.clear();
    }
    fn reopen_rooms(&mut self) {
        for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
            if let Some(c) = self.uplink_of(&id) {
                self.remove_conn(&id, c);
            }
            if self.link.pending.contains(&id) || self.rooms[&id].conns.values().any(|c| !matches!(c.kind, Kind::Uplink)) {
                self.uplink_open(&id);
            }
        }
    }
    fn uplink_open(&mut self, id: &str) {
        if self.role != Role::Client || !self.link.connected || self.foreign(id) || self.link.private.contains(id) || self.uplink_of(id).is_some() || self.link.clash.contains(id) {
            return;
        }
        let hash = room_hash(id);
        if self.by_hash(hash).is_some() || self.link.opening.get(&hash).is_some_and(|o| o != id) { return } // trùng mã 16 bit với bài đang mở: để trên máy này, tick sẽ thử lại
        self.send_up(0, json!({"t": "open", "room": id}).to_string().into_bytes());
        self.link.opening.insert(hash, id.into());
    }
    fn send_step1(&mut self, id: &str) {
        let (Some(c), Some(r)) = (self.uplink_of(id), self.rooms.get_mut(id)) else { return };
        let Some(conn) = r.conns.get_mut(&c) else { return };
        let (hash, sv) = (r.hash, ask_vector(&r.doc, &mut conn.hole));
        self.send_up(hash, sync_msg(STEP1, &sv));
    }
    pub fn link_silent(&self) -> bool {
        self.link.last_rx.is_some_and(|t| {
            if !self.link.connected && self.lost.is_some() { t.elapsed() > Duration::from_secs(8) }
            else { t.elapsed() > Duration::from_secs(16) && (self.link.connected || self.link.locked.is_empty()) }
        })
    }
    /// Phải bỏ đường nối đang có? Vì sao
    pub fn link_over(&self) -> Option<&'static str> {
        self.link.over
    }
    /// Vừa rồi có vào được phòng qua đường nối này không
    pub fn got_in(&self) -> bool {
        self.link.entered || self.link.connected
    }
    /// Không còn gì chờ phát
    pub fn idle(&self) -> bool {
        self.link.out.is_empty() && self.out.is_empty()
    }
    /// Chữ đang chờ phải được gửi hết trước đó (xem ble::drain): ở đây bỏ phần còn lại
    pub fn say_bye(&mut self) {
        self.link.out.clear();
        self.files.cut();
        self.send_up(0, br#"{"t":"bye"}"#.to_vec());
    }
    pub fn link_chunk(&mut self, data: &[u8]) {
        let sid = self.link.sid;
        let Some((id, room)) = address(data) else { return };
        if id != sid && !(id == BROADCAST && (self.by_hash(room).is_some() || (room == FILES && self.files.wanting()))) {
            return; // của máy khác hoặc phòng mình không mở
        }
        if room == FILES { self.files.air = Some(Instant::now()) }
        let got = match self.inbox.feed(0, data) {
            Got::Message { id, room, msg, zip } => {
                let Some(msg) = self.unseal_link(room, msg, zip).and_then(|m| plain_of(room, m, zip)) else { return };
                Got::Message { id, room, msg, zip }
            }
            g => g,
        };
        match got {
            Got::None => {}
            Got::Missing { mid, ranges, .. } => self.send_up(0, json!({"t": "miss", "m": mid, "r": ranges}).to_string().into_bytes()),
            Got::Broken { room: FILES, .. } => {}
            Got::Broken { room, .. } => {
                self.send_up(0, br#"{"t":"slow"}"#.to_vec());
                match self.by_hash(room) {
                    Some((name, _)) => self.send_step1(&name),
                    None => self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes()),
                }
            }
            Got::Message { room: 0, msg, .. } if speed::is_piece(&msg) => self.speed_got_down(&msg),
            Got::Message { room: 0, msg, .. } => {
                let Ok(m) = serde_json::from_slice::<Value>(&msg) else { return };
                match m["t"].as_str().unwrap_or("") {
                    "hello" => self.on_hello(&m),
                    "retryHello" => self.greet(),
                    "pomo" if self.link.connected => self.receive_pomo(&m),
                    // có khoá tức là thư này đã giải mã được (xem unseal_link): chủ phòng thật, biết mật khẩu
                    "in" if self.link.out.key.is_some() => self.enter(),
                    "denied" if !self.link.connected && m["reason"] == "protocol" => self.link.over = Some(WRONG_PROTOCOL),
                    "denied" if m["reason"] == "full" => {
                        if !self.link.connected {
                            if !self.crew.room.is_empty() && m["room"] != self.crew.room {
                                self.link.over = Some("Phòng này không phải phòng cũ");
                                return;
                            }
                            if let Some(limit) = capacity(&m["limit"]) {
                                self.full = Some(limit);
                                self.link.locked = "";
                                self.link.over = Some("full");
                            }
                        }
                    }
                    "denied" if self.link.connected || self.link.out.key.is_none() || self.link.salt.is_empty() => {}
                    "denied" if self.lost.is_some() && !self.crew.heirs.is_empty() => self.link.over = Some("Phòng này không nhận mật khẩu cũ"), // giữ mật khẩu, tìm tiếp
                    "denied" => {
                        self.link.password.clear();
                        self.link.out.key = None;
                        self.link.locked = "wrong";
                    }
                    "full" => self.link.over = Some("Phòng đầy"),
                    _ if !self.link.connected => {} // "later": mật khẩu chưa được xét, tick sẽ gửi lại
                    "chat" => self.receive_chat(&m),
                    "reset" => {
                        self.offer(); // chủ phòng vừa mở lại, chưa biết mình
                        self.reopen_rooms()
                    }
                    "opened" | "clash" => {
                        let Some(name) = m["room"].as_str().filter(|s| valid_id(s)) else { return };
                        let hash = room_hash(name);
                        if self.link.opening.get(&hash).is_none_or(|o| o != name) { return }
                        self.link.opening.remove(&hash);
                        if m["t"] == "opened" {
                            let Some(g) = m["g"].as_str().filter(|g| mesh::valid_mark(g)).and_then(lock::unhex) else { return };
                            let Ok(g) = g.try_into() else { return };
                            self.link.out.generations.insert(hash, g);
                            if self.link.mirror.contains(name) && !self.rooms.contains_key(name) && matches!(self.file(name).try_exists(), Ok(false)) {
                                self.link.cached.insert(name.into());
                            }
                            if let Some(ids) = &mut self.shared { self.files_dirty = true; ids.insert(name.into()); }
                            self.note_origin(name);
                            self.add_conn(name, Kind::Uplink);
                            self.send_step1(name);
                        } else {
                            crate::log!("Chủ phòng không mở được {name}");
                            self.link.clash.insert(name.into());
                        }
                    }
                    "roomMap" if self.link.connected => {
                        let Some(rows) = read_map(&m["rows"]) else { return };
                        if !map_matches_path(&rows, &self.me.id, &self.path) || m["mark"].as_u64() != Some(list_hash(&json!(rows))) { return }
                        self.link.map.received = rows;
                    }
                    "pong" if m["heir"].is_boolean() => {
                        if m["map"].is_u64() && m["map"].as_u64() != self.link.map.sent { self.link.map.sent = None }
                        self.link.last_rx = Some(Instant::now());
                        if let Some(n) = m["total"].as_u64() { self.total = n.clamp(1, 64) as usize }
                        self.branch_limit = m["limit"].as_u64().unwrap_or(64).clamp(1, 64) as usize;
                        self.mirror(&m);
                        if self.can_host && m["heir"] == false { self.offer() }
                    }
                    "heirs" => self.on_crew(&m),
                    "heirgo" => {
                        self.on_crew(&m["crew"]);
                        self.next = Who::read(&m["to"][0], &m["to"][1]);
                        self.told = self.next.is_none();
                        self.link.over = Some("Chủ phòng đã rời");
                    }
                    "miss" => self.resend(true, sid, &m),
                    "gone" => {
                        if let Some((name, _)) = self.inbox.give_up(0, m["m"].as_u64().unwrap_or(0) as u16).and_then(|r| self.by_hash(r)) {
                            self.send_step1(&name);
                        }
                    }
                    "list" => if let Some(docs) = m["docs"].as_array() { self.receive_list(docs) },
                    "del" | "meta" | "find" => {
                        if let Some((child, n, _)) = m["n"].as_u64().and_then(|n| self.link.delegated.remove(&n)) {
                            let mut reply = m;
                            reply["n"] = n;
                            return self.ctrl(child, reply);
                        }
                        if let Some(w) = m["n"].as_u64().and_then(|n| self.link.waiters.remove(&n)) {
                            let _ = w.send(m);
                        }
                    }
                    t if t.starts_with("speed") => self.speed_ctrl(0, t, &m),
                    t if self.link.connected && t.starts_with("file") => self.file_ctrl(0, &m),
                    _ => {}
                }
            }
            Got::Message { room: FILES, msg, .. } => { if self.link.connected { self.file_piece(0, &msg) } }
            Got::Message { room, msg, .. } => {
                if let Some((name, c)) = self.by_hash(room) {
                    if let Some(data) = self.link.out.generations.get(&room).and_then(|g| msg.strip_prefix(g)) {
                        self.handle(&name, c, data);
                    }
                }
            }
        }
    }
    fn by_hash(&self, hash: u16) -> Option<(String, u64)> {
        self.rooms.iter().filter(|(_, r)| r.hash == hash).find_map(|(id, _)| Some((id.clone(), self.uplink_of(id)?)))
    }

    // ---------------------------------------------------------------- chung
    /// Mẩu tiếp theo cần phát (None = hết hàng)
    #[cfg(test)]
    pub fn next_chunk(&mut self) -> Option<Vec<u8>> { self.next_chunk_limited(usize::MAX) }
    #[cfg(test)]
    fn next_chunk_limited(&mut self, limit: usize) -> Option<Vec<u8>> {
        self.take_chunk_limited(self.role == Role::Client, limit).map(|(c, _)| c)
    }
    #[cfg(test)]
    fn take_chunk(&mut self, up: bool) -> Option<Vec<u8>> { self.take_chunk_limited(up, usize::MAX).map(|(c, _)| c) }
    pub fn take_chunk_limited(&mut self, up: bool, limit: usize) -> Option<(Vec<u8>, bool)> {
        if self.files_dirty && !self.shared_files.is_empty() && (self.out.has_files() || self.link.out.has_files() || self.files.serving()) { self.refresh_files() }
        self.feed_direction(up);
        let size = if up { self.link.chunk } else { self.sessions.values().map(|s| s.chunk).min().unwrap_or(CHUNK_DEFAULT) };
        let (out, wake) = if up { (&mut self.link.out, &self.link.wake) } else { (&mut self.out, &self.wake) };
        if !out.has_files() {
            if let Some((to, msg)) = self.files.next_piece(!up) { out.push(if up { self.link.sid } else { to }, FILES, msg) }
        }
        out.prepare(wake.clone());
        out.next_frame(size.min(limit))
    }

    /// Đang có hàng nặng đi hoặc về (để xin khoảng kết nối ngắn)
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn heavy(&self) -> bool {
        self.link.out.progress.is_some() || self.link.out.has_files() || self.inbox.has_bulk() || self.speed.busy()
    }

    #[cfg(windows)]
    pub fn last_edit(&self) -> Option<Instant> { self.link.last_edit }

    // ---------------------------------------------------------------- đo tốc độ (xem speed.rs)
    pub fn speed_start(&mut self) -> Result<(), &'static str> {
        if self.role != Role::Client || !self.link.connected { return Err("Vào phòng của bạn khác rồi mới đo được.") }
        if self.speed.run.is_none() {
            let r = Run::new();
            let run = r.meter.run;
            self.speed.run = Some(r);
            self.speed.error = None;
            self.send_up(0, json!({"t": "speed", "size": speed::SIZE, "run":run}).to_string().into_bytes());
        }
        Ok(())
    }
    pub fn speed_stop(&mut self) {
        self.speed.error = None;
        if let Some(r) = self.speed.run.take() {
            self.link.out.drop_speed(self.link.sid, r.meter.run);
            self.send_up(0, json!({"t":"speedend", "run":r.meter.run}).to_string().into_bytes())
        }
    }
    fn expire_serve(&mut self) {
        if let Some(s) = self.speed.serve.as_ref().filter(|s| s.expired()) {
            self.out.drop_speed(s.sid, s.meter.run);
            self.speed.serve = None;
        }
    }
    /// Lệnh "speed*", cả hai vai
    fn speed_ctrl(&mut self, sid: u16, t: &str, m: &Value) {
        let Some(run) = m["run"].as_u64().and_then(|v| u32::try_from(v).ok()) else { return };
        let now = Instant::now();
        if sid != 0 || self.role == Role::Host {
            self.expire_serve();
            let active = self.speed.serve.as_mut().filter(|s| s.sid == sid && s.meter.run == run);
            match t {
                "speed" => {
                    if m["size"].as_u64() != Some(speed::SIZE as u64) { return }
                    if active.is_some() { return self.ctrl(sid, json!({"t":"speedgo", "run":run})) }
                    let rest = self.speed.reserved.is_some_and(|at| at.elapsed() < speed::REST)
                        || self.sessions.get(&sid).and_then(|s| s.measured).is_some_and(|at| at.elapsed() < speed::REST);
                    if self.speed.serve.is_some() || rest {
                        let error = if self.speed.serve.is_some() { "Máy khác đang đo. Chờ một lát rồi thử lại." } else { "Vừa đo xong. Chờ vài giây rồi đo lại." };
                        return self.ctrl(sid, json!({"t":"speedno", "run":run, "error":error}))
                    }
                    self.speed.reserved = Some(now);
                    if let Some(s) = self.sessions.get_mut(&sid) { s.measured = Some(now) }
                    self.speed.serve = Some(Serve { sid, pings: 0, start: now, feed: None, meter: Meter::new(run), up: 0 });
                    self.ctrl(sid, json!({"t":"speedgo", "run":run}));
                }
                "speedping" => {
                    let Some(s) = active else { return };
                    let Some(n) = m["n"].as_u64().filter(|&n| n < speed::PINGS as u64) else { return };
                    if n as usize > s.pings || n as usize + 1 < s.pings || s.meter.bytes > 0 { return }
                    s.pings = n as usize + 1;
                    self.ctrl(sid, json!({"t":"speedpong", "run":run, "n":n}));
                }
                "speedend" if active.is_some() => {
                    self.out.drop_speed(sid, run);
                    let up = self.speed.serve.take().map_or(0, |s| s.up);
                    let down = m["down"].as_u64().unwrap_or(0).min(100_000_000) as u32;
                    if up > 0 && down > 0 {
                        self.speed.typing = None;
                        let ping = m["ping"].as_f64().filter(|p| (0.0..=60_000.0).contains(p));
                        if let Some(s) = self.sessions.get_mut(&sid) { s.map.ping = ping.map(|p| (p * 10.0).round() as u32) }
                        self.speed.last = Some((down, up, m["ping"].as_f64().unwrap_or(0.0).clamp(0.0, 60_000.0)))
                    }
                }
                _ => {}
            }
            return;
        }
        let Some(r) = &mut self.speed.run else { return };
        if r.step == Step::Typing && t == "speedno" {
            return r.echo(run, now)
        }
        if r.meter.run != run { return }
        match t {
            "speedgo" if r.step == Step::Ask => r.step = Step::Ping,
            "speedno" if r.step == Step::Ask => {
                let busy = m["error"].as_str().is_some_and(|e| e.starts_with("Máy khác"));
                return self.speed.fail(if busy { "Máy khác đang đo. Chờ một lát rồi thử lại." } else { "Vừa đo xong. Chờ vài giây rồi đo lại." });
            }
            "speedpong" if r.step == Step::Ping && m["n"].as_u64() == Some(r.rtt.len() as u64) => {
                r.rtt.push(r.asked.elapsed().as_secs_f64() * 1000.0);
            }
            _ => return,
        }
        r.heard = now;
        if r.rtt.len() < speed::PINGS {
            self.speed_ping();
        } else {
            r.step = Step::Typing;
            self.link.typing_ready.notify_one();
        }
    }
    pub fn typing_ready(&self) -> Arc<Notify> { self.link.typing_ready.clone() }
    // v0.2.0 chỉ cho 5 speedping. Khi đã giữ lượt đo, mỗi yêu cầu speed khác
    // được trả speedno kèm đúng mã, kể cả khi còn nhiều mẫu đang trên đường.
    pub fn typing_tick(&mut self) -> bool {
        let Some(r) = self.speed.run.as_mut().filter(|r| r.step == Step::Typing) else { return false };
        if r.probes.len() < speed::SAMPLES {
            r.asked = Instant::now();
            r.probes.push(Some(r.asked));
            let run = r.meter.run.wrapping_add(r.probes.len() as u32);
            self.send_up(0, json!({"t":"speed", "size":speed::SIZE, "run":run}).to_string().into_bytes());
        } else if r.samples.len() == speed::SAMPLES || r.asked.elapsed() >= Duration::from_secs(1) {
            (r.step, r.feed) = (Step::Move, Some(Feed::new(r.meter.run, 0)));
            self.link.wake.notify_one();
            return false
        }
        true
    }
    fn speed_ping(&mut self) {
        let Some(r) = &mut self.speed.run else { return };
        r.asked = Instant::now();
        let n = r.rtt.len();
        let run = r.meter.run;
        self.send_up(0, json!({"t": "speedping", "n": n, "run":run}).to_string().into_bytes());
    }
    /// Giữ tối đa hai khối đo trong hàng đợi
    #[cfg(test)]
    fn speed_feed(&mut self) { self.feed_direction(self.speed.run.is_some()) }
    fn feed_direction(&mut self, up: bool) {
        let out = if up { &mut self.link.out } else { &mut self.out };
        let (to, run, feed) = match (&mut self.speed.run, &mut self.speed.serve) {
            (Some(r), _) if up => (self.link.sid, r.meter.run, &mut r.feed),
            (_, Some(s)) if !up => (s.sid, s.meter.run, &mut s.feed),
            _ => return,
        };
        let Some(f) = feed else { return };
        let next: Vec<_> = (out.waiting(to, 0)..2).filter_map(|_| f.next()).collect();
        if let Some(r) = self.speed.run.as_mut().filter(|_| up && !next.is_empty()) { r.heard = Instant::now() }
        for m in next { out.push_speed(to, run, m) }
    }
    /// Chủ phòng nhận một khối; đủ rồi thì gửi ngược lại
    fn speed_got_up(&mut self, sid: u16, m: &[u8]) {
        let Some(s) = self.speed.serve.as_mut().filter(|s| s.sid == sid && s.feed.is_none() && s.pings == speed::PINGS && !s.expired()) else { return };
        if let Some(rate) = s.meter.add(m) {
            (s.up, s.feed) = (rate.max(1), Some(Feed::new(s.meter.run, rate.max(1))));
            self.wake.notify_one();
        }
    }
    fn speed_got_down(&mut self, m: &[u8]) {
        let Some(r) = self.speed.run.as_mut().filter(|r| r.step == Step::Move) else { return };
        let before = r.meter.bytes;
        let down = r.meter.add(m);
        if r.meter.bytes != before { r.heard = Instant::now() }
        if let Some(down) = down {
            let run = r.meter.run;
            let (up, ping) = (r.meter.up.unwrap_or_default(), r.ping());
            self.speed.typing = r.typing();
            self.link.out.drop_speed(self.link.sid, run);
            self.speed.run = None;
            self.speed.last = Some((up, down, ping));
            self.link.map.ping = Some((ping.min(60_000.0) * 10.0).round() as u32);
            self.send_up(0, json!({"t": "speedend", "run":run, "down": down, "ping": ping}).to_string().into_bytes());
        }
    }
    fn speed_tick(&mut self) {
        self.expire_serve();
        let Some(r) = &mut self.speed.run else { return };
        if r.started.elapsed() > speed::HOST_MAX || r.heard.elapsed() > speed::QUIET {
            self.speed_stop();
            self.speed.error = Some("Đo không xong vì sóng quá yếu. Lại gần chủ phòng hơn rồi thử lại.");
        } else if r.asked.elapsed() > Duration::from_secs(2) {
            match r.step {
                Step::Ask => { let run = r.meter.run; r.asked = Instant::now(); self.send_up(0, json!({"t": "speed", "size": speed::SIZE, "run":run}).to_string().into_bytes()) }
                Step::Ping => self.speed_ping(),
                Step::Typing | Step::Move => {}
            }
        }
    }

    /// Gọi mỗi giây; `n` là số thứ tự giây
    pub fn tick(&mut self, n: u64) {
        if n.is_multiple_of(2) {
            self.save_all();
        }
        if n.is_multiple_of(60) { self.files.expire() }
        self.speed_tick();
        self.batch_tick(n);
        let mut pending = vec![];
        for (id, r) in &mut self.rooms {
            for (&c, conn) in &r.conns {
                let mut states = vec![];
                for k in &conn.aw {
                    if let Some((at, dirty)) = r.cursors.get_mut(k) {
                        if *dirty && at.elapsed() >= Duration::from_millis(100) {
                            *dirty = false;
                            *at = Instant::now();
                            if let Some((clock, state)) = r.aw.get(k) { states.push((*k, *clock, state.clone())) }
                        }
                    }
                }
                if !states.is_empty() { pending.push((id.clone(), c, awareness_msg(&states))) }
            }
        }
        for (id, c, msg) in pending { self.broadcast(&id, msg, c) }
        self.link.delegated.retain(|_, (_, _, at)| at.elapsed() < Duration::from_secs(16));
        self.sync_map();
        if self.role == Role::Client && self.link.connected {
            let count = self.branch();
            let views = self.views();
            if self.reported != count || (!self.path.is_empty() && views != self.link.views) {
                self.link.views = views;
                self.reported = count;
                self.send_up(0, json!({"t":"branch","count":count,"views":self.link.views}).to_string().into_bytes());
            }
        }
        for r in self.rooms.values_mut() {
            r.tombs.retain(|id, (at, _)| {
                if at.elapsed() < Duration::from_secs(60) { return true }
                r.aw.remove(id);
                false
            });
        }
        self.rooms.retain(|id, r| !r.conns.is_empty() || r.dirty || self.link.pending.contains(id) || r.idle_since.elapsed() < Duration::from_secs(60));
        for (from, mid, ranges) in self.inbox.stalled() {
            let m = json!({"t": "miss", "m": mid, "r": ranges});
            if from == 0 { self.send_up(0, m.to_string().into_bytes()) } else { self.ctrl(from, m) }
        }
        if self.role == Role::Host || !self.sessions.is_empty() {
            // Khi đã ghép đủ hoặc hết hạn, mới gỡ kết nối và thế hệ của trang.
            let mut closed = vec![];
            for (&sid, s) in &mut self.sessions {
                s.closing.retain(|&h| {
                    if self.inbox.receiving(sid, h) { return true }
                    if let Some(conn) = s.rooms.remove(&h) { closed.push(conn) }
                    false
                });
            }
            for (id, c) in closed { self.remove_conn(&id, c) }
            for sid in self.sessions.iter().filter(|(_, s)| s.seen.elapsed() > SESSION_TIMEOUT).map(|(k, _)| *k).collect::<Vec<_>>() {
                self.drop_session(sid);
            }
            if self.sessions.is_empty() {
                self.out.clear();
            }
            let mark = self.count_crew() ^ (((self.population() as u64) ^ list_hash(&json!(self.active()))) << 32);
            if std::mem::replace(&mut self.crew_sent, mark) != mark {
                for sid in self.members().map(|(k, _)| *k).collect::<Vec<_>>() { self.send_crew(sid) }
            }
            if self.members().next().is_some() { self.alone = Instant::now() }
            if self.role == Role::Host && self.ble == "on" {
                self.note_room();
                if let Some((old, _)) = self.before.take() { self.tell(old.host.name, self.me.name.clone(), "me") }
            }
            if n.is_multiple_of(30) {
                self.gap = (self.gap * 4 / 5).max(self.base_gap);
            }
        }
        if n.is_multiple_of(5) {
            self.files_dirty = true;
            if self.role == Role::Host && !self.sessions.is_empty() { self.keep_files() }
        }
        self.pump_files();
        // Hỏi lại sau 3 giây khi đang nhận tệp để chữ bị rơi không phải chờ cả nhịp 15 giây.
        // Vẫn tránh hỏi giữa lúc truyền bản đồng bộ lớn của tài liệu.
        let busy = self.link.out.progress.is_some() || self.inbox.progress().is_some();
        if self.role == Role::Client && self.link.connected && n.is_multiple_of(3) && !busy {
            let receiving = self.files.air.is_some_and(|t| t.elapsed() < Duration::from_secs(3));
            for id in self.rooms.keys().cloned().collect::<Vec<_>>() {
                self.close_if_unused(&id);
                let Some(c) = self.uplink_of(&id) else { continue };
                if self.link.pending.contains(&id) || self.link.take.current() == Some(&id) || receiving || n.is_multiple_of(if self.path.is_empty() { 15 } else { 6 }) || !self.rooms[&id].conns[&c].synced {
                    self.send_step1(&id);
                }
            }
        }
        // chưa được vào (lời chào rơi mất, hoặc đang chờ mật khẩu): chào lại, cũng là để giữ đường nối
        if self.role == Role::Client && self.link.up && !self.link.connected && n.is_multiple_of(3) {
            if self.link.out.key.is_some() { self.prove() } else { self.greet() } // lời xin vào có thể đã rơi
        }
        if self.role == Role::Client && self.link.connected && n.is_multiple_of(5) {
            let mut ping = json!({"t": "ping", "h": crew_mark(&self.crew), "count": self.branch()});
            ping["pomoRev"] = self.pomo["rev"].clone();
            if self.chat_enabled() { ping["chat"] = json!(self.chat.last()) }
            if !self.path.is_empty() {
                ping["map"] = json!(list_hash(&json!(self.link.map.received)));
                ping["views"] = json!(self.link.views);
            }
            self.send_up(0, ping.to_string().into_bytes());
            // bài bị trùng mã lúc trước: bài kia có thể đã đóng
            if n.is_multiple_of(30) { self.link.clash.clear() }
            for id in self.rooms.iter().filter(|(id, r)| self.link.pending.contains(*id) || r.conns.values().any(|c| !matches!(c.kind, Kind::Uplink)))
                .map(|(k, _)| k).chain(&self.link.mirror).cloned().collect::<HashSet<_>>() {
                self.uplink_open(&id);
            }
            if !self.link.listed {
                self.send_up(0, json!({"t": "list", "n": 0}).to_string().into_bytes());
            } else if !self.path.is_empty() || self.list_wanted.is_some_and(|t| t.elapsed() < Duration::from_secs(16)) {
                let h = list_hash(&json!(self.link.docs));
                self.send_up(0, json!({"t": "list", "n": 0, "h": h}).to_string().into_bytes());
            }
        }
    }

    /// Đổi vai: dọn mọi thứ của vai cũ
    pub fn set_role(&mut self, role: Role, ble: &'static str) {
        self.pomo = Value::Null;
        if self.role == Role::Client {
            self.link_down();
        }
        self.disconnect_all();
        self.out.clear();
        self.files.cut();
        self.inbox.clear();
        self.files_dirty = true;
        self.shared_files.clear();
        self.hint = false;
        self.shared = (role == Role::Client).then(HashSet::new);
        let pending = if role == Role::None { HashSet::new() } else { std::mem::take(&mut self.link.pending) };
        self.link = Link { pending, ..Link::default() };
        self.crew = Crew::default();
        self.path.clear();
        self.total = 1;
        self.reported = 1;
        self.branch_limit = 64;
        self.advertising = false;
        self.room_pw.clear();
        (self.before, self.next, self.yield_to, self.lost, self.told) = (None, None, None, None, false);
        (self.joins, self.resumed, self.alone, self.crew_sent) = (0, false, Instant::now(), 0);
        self.noted = Default::default();
        self.lock = None;
        self.out.key = None;
        self.speed = Speed { last: self.speed.last, typing: self.speed.typing, ..Speed::default() };
        self.gap = self.base_gap;
        self.full = None;
        self.protocol_refusal = None;
        self.limit = self.saved_limit;
        self.role = role;
        self.chat = Default::default();
        self.ble = ble;
        self.error = None;
        self.peer_name = None;
    }

    // Mỗi lần đổi trạng thái gửi một lần. Ping mang số phiên để xin lại nếu rơi gói.
    fn send_pomo(&mut self, sid: u16) {
        self.ctrl(sid, json!({"t":"pomo", "timer":self.pomo, "now":pomo_now()}));
    }
    fn set_pomo(&mut self, timer: Value) {
        self.pomo = timer;
        for sid in self.members().map(|(&sid, _)| sid).collect::<Vec<_>>() { self.send_pomo(sid) }
    }
    fn receive_pomo(&mut self, m: &Value) {
        let Some(p) = m.get("timer") else { return };
        if p.is_null() { return self.set_pomo(Value::Null) }
        let (Some(rev), Some(rest), Some(paused), Some(ms), Some(start), Some(now)) =
            (p["rev"].as_u64(), p["rest"].as_bool(), p["paused"].as_bool(), p["ms"].as_u64(), p["start"].as_u64(), m["now"].as_u64()) else { return };
        if rev > 9_007_199_254_740_991 || now > 9_007_199_254_740_991 || !(1..=10_800_000).contains(&ms) || start > now || p["rev"] == self.pomo["rev"] { return }
        // Đổi mốc sang giờ máy này trước khi chuyển tiếp xuống nhánh con.
        let local = pomo_now().saturating_sub((now - start).min(ms));
        self.set_pomo(json!({"rev":rev,"rest":rest,"paused":paused,"ms":ms,"start":local}));
    }
    pub fn pomo_command(&mut self, b: &Value) -> Result<Value, String> {
        if self.role != Role::Host { return Err("Chỉ chủ phòng được chỉnh đồng hồ.".into()) }
        let now = pomo_now();
        let p = &self.pomo;
        let elapsed = if p["paused"] == true { 0 } else { now.saturating_sub(p["start"].as_u64().unwrap_or_default()) };
        let left = p["ms"].as_u64().unwrap_or_default().saturating_sub(elapsed);
        let rev = now.max(p["rev"].as_u64().unwrap_or_default() + 1);
        let timer = match b["action"].as_str() {
            Some("stop") => Value::Null,
            Some("start") if b["rest"].is_boolean() && matches!(b["minutes"].as_u64(), Some(1..=180)) =>
                json!({"rev":rev,"rest":b["rest"],"paused":false,"ms":b["minutes"].as_u64().unwrap_or_default()*60000,"start":now}),
            Some("pause" | "resume") if left > 0 && (b["action"] == "resume") == (p["paused"] == true) =>
                json!({"rev":rev,"rest":p["rest"],"paused":b["action"] == "pause","ms":left,"start":now}),
            _ => return Err("Không thể chỉnh đồng hồ.".into()),
        };
        self.set_pomo(timer);
        Ok(json!({"ok":true}))
    }

    pub fn status(&self) -> Value {
        let p = |v: Option<(usize, usize)>| v.map(|(done, total)| json!({"done": done, "total": total}));
        let (measure, speed) = self.speed.status();
        let quiet = self.speed.busy(); // đang đo thì đừng báo là đang gửi ảnh
        let joining = self.link.joining.filter(|_| self.full.is_none() && self.link.locked.is_empty() && self.error.is_none());
        let mut activity = std::collections::BTreeMap::new();
        if self.link.connected { activity.insert(&self.me.id, self.link.map.updates); }
        for (_, s) in self.members() {
            if let Some(id) = s.map.received.first().map(|r| &r.0).or_else(|| s.heir.as_ref().map(|w| &w.id)) {
                activity.insert(id, s.map.updates);
            }
        }
        let mut status = json!({
            "role": match self.role { Role::None => "none", Role::Host => "host", Role::Client => "client" },
            "pomo": self.pomo,
            "limit": self.limit, "maxPeople": MAX_PEOPLE, "minPeople": MIN_PEOPLE, "full": self.full,
            "machine": self.me.id, "via": self.path.last().or_else(|| self.link.connected.then_some(&self.crew.host.id)),
            "people": self.population(), "connections": self.sessions.len() + usize::from(self.link.up),
            "ble": self.ble, "error": self.error, "room": self.peer_name, "peers": self.population().saturating_sub(1),
            "total": self.population(), "depth": self.path.len(), "direct": self.members().count(),
            "node": self.me.id, "parent": self.path.last(), "host": self.room_name(), "relay": self.advertising,
            "connected": self.link.connected, "locked": self.link.locked, "lock": self.out.key.is_some() || self.link.out.key.is_some(),
            "joining": joining.is_some(), "joinSlow": joining.is_some_and(|start| start.elapsed() >= Duration::from_secs(10)),
            "moved": (self.moved.n > 0).then(|| json!({"n": self.moved.n, "from": self.moved.from, "to": self.moved.to, "how": self.moved.how})),
            "tx": p(self.link.out.progress.or(self.out.progress).filter(|_| !quiet)),
            "rx": p(self.inbox.progress().filter(|_| !quiet)),
            "radio": self.link.radio, "speed": speed, "measure": measure, "chunk": if self.role == Role::Client { self.link.chunk } else { 0 },
            "limitedHost": self.role == Role::Host && self.shared.is_some(),
            "take": self.link.take.status(self.link.listed, !self.crew.room.is_empty()),
            "saveError": self.origin_error || self.rooms.values().any(|r| r.save_failed || !r.savable),
            "backupError": self.rooms.values().any(|r| r.backup_pending),
            "fileError": self.files.write_failed, "files": self.files.status(), "fileRate": self.files.rate(),
        });
        status["roomMap"] = json!(self.room_map());
        status["activity"] = json!(activity);
        status["chat"] = json!(self.chat_enabled().then(|| self.chat.last()));
        status["wrongProtocol"] = json!(self.link_over() == Some(WRONG_PROTOCOL));
        status["protocolRefusal"] = json!(self.protocol_refusal.is_some_and(|at| at.elapsed() < Duration::from_secs(10)));
        status["chatError"] = json!(self.chat.error);
        status
    }
}

fn plain_of(room: u16, msg: Vec<u8>, zipped: bool) -> Option<Vec<u8>> {
    if zipped { zip::inflate(&msg, message_limit(room)) } else { Some(msg) }
}
/// Vector trạng thái để hỏi phần còn thiếu. Một cập nhật mất hẳn cùng người viết ra nó để lại lỗ hổng, và phần chênh tính
/// theo vector có lỗ hổng bị thiếu (giả lập lưới bắt được): hỏi lần hai mà lỗ hổng vẫn y nguyên thì xin trọn bản, một lần.
fn ask_vector(doc: &Doc, hole: &mut (u32, u8)) -> Vec<u8> {
    let t = doc.transact();
    let Some(p) = t.store().pending_update() else {
        *hole = (0, 0);
        return t.state_vector().encode_v1();
    };
    let mark = p.missing.iter().fold(1u32, |h, (c, k)| h ^ crc32fast::hash(format!("{c}:{k}").as_bytes()));
    *hole = if hole.0 == mark { (mark, hole.1.saturating_add(1)) } else { (mark, 0) };
    if hole.1 == 1 { StateVector::default() } else { t.state_vector() }.encode_v1()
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
    fn protocol_checked_on_both_sides_and_relay() {
        let mut h = opened("CHU", "");
        assert_eq!(h.beacon().len(), 22);
        let mut relay = joins("A", &mut h, "");
        relay.advertising = true;
        for hello in [json!({"t":"hello"}), json!({"t":"hello","protocol":PROTOCOL + 1}), json!({"t":"hello","protocol":"3"})] {
            let mut a = hub("B");
            join(&mut a);
            forged(&mut a, hello.clone());
            assert_eq!(a.link_over(), Some(WRONG_PROTOCOL));
            assert!(!a.link.connected);
            for parent in [&mut h, &mut relay] {
                let mut b = hub("C");
                join(&mut b);
                b.link.sid = if parent.sessions.contains_key(&1) { 2 } else { 1 };
                b.link.out.clear();
                b.plain_up(hello.clone());
                while let Some(c) = b.take_chunk(true) { parent.host_chunk(&c) }
                while let Some(c) = parent.take_chunk(false) { b.link_chunk(&c) }
                assert_eq!(b.link_over(), Some(WRONG_PROTOCOL));
                assert!(!b.link.connected);
                assert!(!parent.sessions.contains_key(&b.link.sid));
                assert_eq!(parent.status()["protocolRefusal"], true);
            }
        }
        let a = joins("D", &mut h, "");
        assert!(a.link.connected && a.link_over().is_none());
    }

    #[test]
    fn joining_survives_retry_but_not_admission() {
        let mut a = hub("A");
        a.set_role(Role::Client, "starting");
        a.expect_room(String::new(), "B".into());
        assert_eq!(a.status()["joining"], true);
        assert_eq!(a.status()["joinSlow"], false);
        a.link_up(Some(247));
        a.link_down();
        a.link.joining = Some(Instant::now() - Duration::from_secs(11));
        a.link_up(Some(247));
        assert_eq!(a.status()["joinSlow"], true);
        a.enter();
        assert_eq!(a.status()["joining"], false);
        a.link_down();
        assert_eq!(a.status()["joining"], false);
        assert_eq!(a.status()["connected"], false);
    }

    #[test]
    fn capacity_at_default_limit_and_after_disconnect() {
        let mut h = opened("CHU", "");
        h.configure(&json!({"children": 23}));
        for sid in 1..24 {
            let mut out = Outbox::default();
            out.push_plain(sid, br#"{"t":"hello","protocol":3}"#.to_vec());
            out.push_plain(sid, br#"{"t":"heirq","joined":true}"#.to_vec());
            while let Some(c) = out.next_chunk(20) { h.peer_chunk(&sid.to_string(), 23, &c) }
        }
        assert_eq!(h.status()["people"], 24);
        assert_eq!(h.status()["connections"], 23);
        let mut b = hub("B");
        join(&mut b);
        b.link.sid = 24;
        b.link.out.clear();
        b.greet();
        air(&mut h, &mut [&mut b], |_| false);
        assert_eq!(b.full, Some(24));
        assert_eq!(h.peers(), 23);
        h.disconnected_peer("2");
        assert_eq!(h.status()["people"], 23);
        h.disconnect_all();
        assert_eq!(h.status()["connections"], 0);
        assert_eq!(h.status()["people"], 1);
    }

    #[test]
    fn waiting_for_password_is_not_a_member() {
        let mut h = hub("CHU");
        h.set_role(Role::Host, "on");
        h.limit = 2;
        h.open_room("secret");
        let mut b = hub("B");
        join(&mut b);
        air(&mut h, &mut [&mut b], |_| false);
        assert_eq!(h.status()["people"], 1);
        assert_eq!(h.status()["connections"], 1);
        let mut a = joins("A", &mut h, "secret");
        b.unlock("secret");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(b.full, Some(2));
        assert!(a.link.connected);
        assert_eq!(h.status()["connections"], 1);
        assert_eq!(h.status()["people"], 2);
        assert_eq!(Hub::new(h.dir.clone(), "CHU".into()).unwrap().limit, 2);
    }

    #[test]
    fn capacity_includes_host_and_refuses_before_password() {
        assert_eq!(capacity(&json!(1)), None);
        assert_eq!(capacity(&json!(25)), None);
        assert_eq!(capacity(&json!(2.5)), None);
        let mut h = hub("CHU");
        h.set_role(Role::Host, "on");
        assert_eq!(h.limit, 24);
        h.limit = 2;
        h.open_room("secret");
        let mut a = joins("A", &mut h, "secret");
        assert_eq!(a.limit, 2);
        assert_eq!(h.status()["people"], 2);
        let mut b = hub("B");
        join(&mut b);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(b.full, Some(2));
        assert_eq!(b.link_over(), Some("full"));
        assert!(b.link.salt.is_empty() && !b.link.connected && a.link.connected);
        assert_eq!(h.peers(), 1);
        forged(&mut a, json!({"t":"denied","reason":"full","limit":2}));
        assert!(a.full.is_none() && a.link.connected);
        h.drop_session(a.link.sid);
        join(&mut b);
        air(&mut h, &mut [&mut b], |_| false);
        assert!(b.full.is_none());
        assert_eq!(b.link.locked, "need");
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
    fn password_keeps_strangers_out() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        h.lock_room("phòng lớp 12");
        join(&mut a);
        join(&mut b);
        let ua = ui(&mut a, "r");
        let _ub = ui(&mut b, "r");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!((a.link.connected, a.link.locked), (false, "need"));
        a.unlock("phòng lớp 12");
        b.unlock("đoán bừa");
        let mut seen: Vec<u8> = vec![]; // mọi thứ đi trên sóng
        typed(&mut a, "r", &ua, "chuyện riêng");
        for _ in 0..400 {
            for c in [a.next_chunk(), b.next_chunk()].into_iter().flatten() { seen.extend(&c); h.host_chunk(&c) }
            if let Some(c) = h.next_chunk() { seen.extend(&c); a.link_chunk(&c); b.link_chunk(&c) }
        }
        assert_eq!(text(&mut h, "r"), "chuyện riêng");
        assert_eq!((b.link.connected, b.link.locked, text(&mut b, "r")), (false, "wrong", String::new()));
        assert!(!seen.windows(6).any(|w| w == "riêng".as_bytes()));
        // người ngoài gửi lệnh không mã hoá: không có tác dụng
        h.save_all();
        b.enter();
        b.send_up(0, json!({"t": "del", "id": "r"}).to_string().into_bytes());
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert!(h.file("r").exists() && !b.link.docs.iter().any(|d| d["id"] == "r"));
        // máy lạ phát lời từ chối giả: khách đang ở trong phòng không được bỏ khoá rồi gửi chữ trần
        let fake = |sid: u16, t: &str| { let mut o = Outbox::default(); o.push_plain(sid, json!({"t": t}).to_string().into_bytes()); o.next_chunk(200).unwrap() };
        a.link_chunk(&fake(a.link.sid, "denied"));
        assert!(a.link.connected && a.link.out.key.is_some() && !a.link.password.is_empty());
        // lời cho vào giả, gửi trước cả lời chào, cũng không có tác dụng
        a.link_up(None);
        a.link_chunk(&fake(a.link.sid, "in"));
        assert!(!a.link.connected);
        // nhập lại cho đúng, rồi chủ phòng mở lại phòng (muối mới): khách cũ tự vào lại
        std::thread::sleep(Duration::from_millis(1050));
        b.link_up(Some(100));
        b.unlock("phòng lớp 12");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(text(&mut b, "r"), "chuyện riêng");
        h.set_role(Role::Host, "on");
        h.lock_room("phòng lớp 12");
        a.tick(5);
        b.tick(5);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert!(a.link.connected && b.link.connected && h.peers() == 2);
        // phòng trùng tên nhưng không khoá: không tự vào
        h.lock_room("");
        a.link_up(None);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!((a.link.connected, a.link.locked), (false, "open"));
    }

    fn opened(name: &str, password: &str) -> Hub {
        let mut h = hub(name);
        h.set_role(Role::Host, "on");
        h.open_room(password);
        h
    }
    fn joins(name: &str, h: &mut Hub, password: &str) -> Hub {
        let mut a = hub(name);
        a.can_host = true;
        join(&mut a);
        a.unlock(password);
        air(h, &mut [&mut a], |_| false);
        assert!(a.link.connected);
        a
    }
    #[test]
    fn chat_read_error_blocks_overwrite() {
        let h = opened("CHU", "");
        let path = h.dir.join(".app/chat.json");
        std::fs::write(&path, b"{").unwrap();
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        again.set_role(Role::Host, "on");
        again.open_room("");
        assert!(again.chat_send(&json!({"name":"An","text":"Xin chào"})));
        assert!(again.chat.error);
        assert_eq!(std::fs::read(path).unwrap(), b"{");
    }
    #[test]
    fn chat_late_join_and_reopen() {
        let mut h = opened("CHU", "abc12345");
        assert!(!h.chat_send(&json!({"name":"An","text":" ".repeat(500)})));
        assert!(!h.chat_send(&json!({"name":"An","text":"a".repeat(401)})));
        for i in 0..201 {
            assert!(h.chat_send(&json!({"name":"An","text":i.to_string()})));
        }
        let mut a = joins("A", &mut h, "abc12345");
        assert_eq!(a.chat_list()[0]["text"], "1");
        assert_eq!(a.chat_list(), h.chat_list());
        let sent = json!({"id":mesh::new_mark(),"name":"Bình","text":"Xin chào"});
        assert!(a.chat_send(&sent));
        assert!(a.chat_send(&sent));
        air(&mut h, &mut [&mut a], |_| false);
        let log = h.chat_list();
        assert_eq!(log.as_array().unwrap().len(), 200);
        assert_eq!(log[198]["text"], "200");
        assert_eq!(log[199]["text"], "Xin chào");
        assert_eq!(log, a.chat_list());
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        again.set_role(Role::Host, "on");
        again.open_room("abc12345");
        assert_eq!(again.chat_list(), log);
    }

    /// Chủ phòng giả: gửi thẳng một thư không mã hoá xuống khách
    fn forged(a: &mut Hub, m: Value) {
        let mut o = Outbox::default();
        o.push_plain(a.link.sid, m.to_string().into_bytes());
        while let Some(c) = o.next_chunk(180) { a.link_chunk(&c) }
    }

    #[test]
    fn pomo_recovers_and_uses_sender_time() {
        let mut h = opened("CHU", "");
        let mut a = joins("AN", &mut h, "");
        let start = json!({"action":"start","minutes":25,"rest":false});
        assert!(a.pomo_command(&start).is_err());
        assert!(h.pomo_command(&json!({"action":"start","minutes":181,"rest":false})).is_err());
        h.pomo_command(&start).unwrap();
        air(&mut h, &mut [&mut a], |_| true);
        assert!(a.pomo.is_null());
        a.tick(5);
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(a.pomo["ms"], 1_500_000);
        h.pomo_command(&json!({"action":"pause"})).unwrap();
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(a.pomo["paused"], true);
        assert_eq!(a.pomo["ms"], h.pomo["ms"]);
        h.pomo_command(&json!({"action":"stop"})).unwrap();
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.pomo.is_null());
        let before = pomo_now();
        a.receive_pomo(&json!({"timer":{"rev":1,"start":1000,"ms":60000,"rest":true,"paused":false},"now":13000}));
        let at = a.pomo["start"].as_u64().unwrap() + 12000;
        assert!((before..=pomo_now()).contains(&at));
    }

    #[test]
    fn locked_until_leave_and_same_salt_reauthenticates() {
        let mut h = opened("CHU", "abc");
        let mut a = hub("A");
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        a.unlock("abc");
        forged(&mut a, json!({"t":"denied"}));
        for m in [json!({"t":"hello","protocol":PROTOCOL}), json!({"t":"hello","protocol":PROTOCOL,"lock":"aa"}), json!({"t":"hello","protocol":PROTOCOL,"lock":null})] {
            let mut m = m;
            m["room"] = json!(h.crew.room);
            forged(&mut a, m);
            assert!(a.link.pinned && !a.link.connected && a.link.out.key.is_none());
        }
        a.link_down();
        a.link_up(None);
        forged(&mut a, json!({"t":"hello","protocol":PROTOCOL,"room":h.crew.room}));
        assert!(!a.link.connected);
        air(&mut h, &mut [&mut a], |_| false);
        a.unlock("abc");
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.link.connected);
        h.drop_session(a.link.sid);
        a.tick(5);
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.link.connected && h.sessions[&a.link.sid].known);
        a.set_role(Role::None, "off");
        assert!(!a.link.pinned);
    }

    #[test]
    fn succession_without_prior_crew_keeps_private_pages_private() {
        let mut h = opened("H", "");
        let mut a = joins("A", &mut h, "");
        let u = ui(&mut a, "r");
        typed(&mut a, "r", &u, "chung");
        air(&mut h, &mut [&mut a], |_| false);
        h.host_ctrl(a.link.sid, json!({"t":"heirmeet","id":mesh::new_mark(),"name":"X","term":999}));
        assert!(h.hint && h.yield_to.is_none());
        a.crew.heirs.clear();
        h.farewell();
        air(&mut h, &mut [&mut a], |_| false);
        a.link_down();
        assert!(a.my_turn());
        let p = ui(&mut a, "rieng");
        typed(&mut a, "rieng", &p, "bí mật");
        a.ws_close("rieng", p.conn);
        a.lead();
        let mut b = joins("B", &mut a, "");
        assert!(b.at_host("r") && !b.at_host("rieng"));
        for t in ["open", "del", "meta"] {
            a.host_ctrl(b.link.sid, json!({"t":t,"id":"rieng","room":"rieng","patch":{"subject":"x"}}));
        }
        assert!(a.file("rieng").exists() && a.online("rieng") == 0);
        assert!(library::info_of(&a.rooms["rieng"].doc).meta.subject.is_empty());
        assert!(a.search_in("bí mật", true, None).is_empty());
        b.link_down();
        let _p = ui(&mut a, "rieng");
        a.follow();
        a.link_up(None);
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.link.connected && !h.rooms.contains_key("rieng"));
    }

    #[test]
    fn noise_does_not_extend_recovery() {
        let mut a = hub("A");
        join(&mut a);
        a.lost = Some(Instant::now());
        a.link.last_rx = Some(Instant::now() - Duration::from_secs(9));
        a.link_chunk(&[0,0,0,0,3,0]);
        forged(&mut a, json!({"t":"pong","heir":true}));
        assert!(a.link_silent());
    }

    #[test]
    fn stale_frames_cannot_reach_next_document() {
        let mut h = opened("H", "");
        let mut a = joins("A", &mut h, "");
        let (x, y) = ("doc-91", "doc-218");
        assert_eq!(room_hash(x), room_hash(y));
        let u = ui(&mut a, x);
        air(&mut h, &mut [&mut a], |_| false);
        let generation = h.out.generations[&room_hash(x)];
        h.host_ctrl(a.link.sid, json!({"t":"open","room":x}));
        assert_eq!(h.out.generations[&room_hash(x)], generation);
        air(&mut h, &mut [&mut a], |_| false);
        let v = ui(&mut h, x);
        typed(&mut h, x, &v, &lock::hex(&noise(4000)));
        h.ws_close(x, v.conn);
        let mut old = vec![];
        while let Some(c) = h.next_chunk() { old.push(c) }
        assert!(old.len() > 1 && is_bulk(&old[0]));
        a.link_chunk(&old[0]);
        a.ws_close(x, u.conn);
        let _new = ui(&mut a, y);
        air(&mut h, &mut [&mut a], |_| false);
        h.host_ctrl(a.link.sid, json!({"t":"close","room":x}));
        assert_eq!(h.sessions[&a.link.sid].rooms[&room_hash(y)].0, y);
        for c in old { a.link_chunk(&c) }
        assert!(a.uplink_of(y).is_some());
        assert_eq!(text(&mut a, y), "");
    }

    #[test]
    fn awareness_is_bounded_and_tombstones_expire() {
        let mut h = hub("H");
        h.host_ctrl(5, json!({"t":"open","room":"r"}));
        let c = h.sessions[&5].rooms[&room_hash("r")].1;
        let state = format!(r#"{{"x":"{}"}}"#, "a".repeat(5000)).into_bytes();
        let mut frames = Outbox::default();
        frames.generations = h.out.generations.clone();
        let states: Vec<_> = (0..100).map(|n| (n, 1, state.clone())).collect();
        frames.push(5, room_hash("r"), awareness_msg(&states));
        while let Some(frame) = frames.next_chunk(244) {
            assert!(is_bulk(&frame));
            h.host_chunk(&frame);
        }
        assert_eq!(h.rooms["r"].aw.len(), 6);
        h.remove_conn("r", c);
        for (at, _) in h.rooms.get_mut("r").unwrap().tombs.values_mut() { *at -= Duration::from_secs(61) }
        h.tick(1);
        assert!(h.rooms["r"].aw.is_empty());
    }

    #[test]
    fn file_hash_alone_grants_nothing() {
        let mut h = opened("H", "");
        let hash = files::store(&h.files.root(), b"abc").unwrap();
        let ask = json!({"t":"fileget","f":hash,"s":3,"a":[0]});
        h.host_ctrl(1, ask.clone());
        assert!(!h.files.serving());
        attach(&mut h, &hash, 3);
        h.host_ctrl(1, ask);
        assert!(h.files.serving());
        h.delete_local("r").unwrap();
        assert!(h.next_chunk().is_none());
    }

    #[test]
    fn forged_handshake_words_are_ignored() {
        let mut h = opened("CHU", "mật khẩu");
        let mut a = joins("A", &mut h, "mật khẩu");
        let ua = ui(&mut a, "r");
        air(&mut h, &mut [&mut a], |_| false);
        // đã vào phòng: "denied" trần không được làm mất khoá
        forged(&mut a, json!({"t": "denied"}));
        assert!(a.link.connected && a.link.out.key.is_some() && !a.link.password.is_empty());
        typed(&mut a, "r", &ua, "chuyện riêng");
        let mut seen: Vec<u8> = vec![];
        while let Some(c) = a.next_chunk() { seen.extend(&c); h.host_chunk(&c) }
        assert!(!seen.windows(6).any(|w| w == "riêng".as_bytes()));
        assert_eq!(text(&mut h, "r"), "chuyện riêng");
        // nhớ mật khẩu, nối lại, chủ giả bảo "in" khi chưa trao khoá: không vào
        a.link_up(None);
        forged(&mut a, json!({"t": "denied"}));
        assert!(!a.link.password.is_empty());
        forged(&mut a, json!({"t": "in"}));
        assert!(!a.link.connected);
        forged(&mut a, json!({"t": "list", "docs": [{"id": "gia"}]}));
        assert!(a.link.docs.iter().all(|d| d["id"] != "gia"));
        let mut b = hub("B");
        join(&mut b);
        forged(&mut b, json!({"t": "in"}));
        assert!(!b.link.connected);
    }

    #[test]
    fn right_password_while_waiting_is_not_wrong() {
        let mut h = opened("CHU", "đúng rồi");
        let (mut a, mut b) = (hub("A"), hub("B"));
        join(&mut a);
        join(&mut b);
        a.unlock("sai bét");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(a.link.locked, "wrong");
        assert!(h.next_try > Instant::now());
        b.unlock("đúng rồi");
        // Bản debug có thể mất hơn một giây để dẫn xuất khoá. Đặt lại mốc ngay trước khi giao thư.
        h.next_try = Instant::now() + Duration::from_secs(1);
        let until = h.next_try;
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!((b.link.connected, b.link.locked, b.link.password.as_str()), (false, "", "đúng rồi"));
        assert_eq!(h.next_try, until); // thử trong lúc chờ không kéo dài hạn
        h.next_try = Instant::now();
        b.tick(3); // tự thử lại
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert!(b.link.connected);
    }

    #[test]
    fn close_waits_for_missing_chunk() {
        let mut h = opened("H", "");
        let mut a = joins("A", &mut h, "");
        let u = ui(&mut a, "r");
        air(&mut h, &mut [&mut a], |_| false);
        let content = (0..6000).map(|n| n.to_string()).collect::<Vec<_>>().join(",");
        typed(&mut a, "r", &u, &content);
        let mut lost = false;
        while let Some(c) = a.next_chunk() {
            if !lost && is_bulk(&c) { lost = true } else { h.host_chunk(&c) }
        }
        assert!(lost && h.inbox.receiving(a.link.sid, room_hash("r")));
        h.host_ctrl(a.link.sid, json!({"t":"close","room":"r"}));
        h.tick(1);
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(text(&mut h, "r"), content);
        h.tick(2);
        assert_eq!(h.online("r"), 0);
    }

    #[test]
    fn page_closed_before_open_reply_reaches_host() {
        for password in ["", "nhóm học"] {
            let mut h = opened("CHU", password);
            let mut a = joins("A", &mut h, password);
            let id = "tichphan";
            let u = ui(&mut a, id);
            typed(&mut a, id, &u, "Tích phân");
            a.ws_close(id, u.conn);
            a.link_down();
            assert!(a.link.pending.contains(id));
            a.link_up(Some(247));
            // Sóng tốt hoặc mất lời xác nhận mở đầu tiên.
            air(&mut h, &mut [&mut a], |n| !password.is_empty() && n == 2);
            for n in 1..=6 {
                a.tick(n);
                air(&mut h, &mut [&mut a], |_| false);
            }
            assert_eq!(text(&mut h, id), "Tích phân");
            assert_eq!(h.online(id), 0);
            assert!(a.uplink_of(id).is_none() && a.link.pending.is_empty());
        }
    }

    #[test]
    fn documents_with_the_same_hash_do_not_mix() {
        // tìm hai mã tài liệu trùng room_hash
        let mut seen = HashMap::new();
        let (x, y) = (0..).find_map(|n| { let id = format!("bai-{n}"); seen.insert(room_hash(&id), id.clone()).map(|o| (o, id)) }).unwrap();
        let mut h = opened("CHU", "");
        let (mut a, mut b) = (joins("A", &mut h, ""), joins("B", &mut h, ""));
        let ua = ui(&mut a, &x);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        let ub = ui(&mut b, &y);
        let uh = ui(&mut h, &x);
        typed(&mut h, &x, &uh, "bài của A");
        while let Some(c) = h.next_chunk() { a.link_chunk(&c); b.link_chunk(&c) }
        assert_eq!(text(&mut b, &y), ""); // chưa nhận từ chối, cũng không nhận phát chung
        h.ws_close(&x, uh.conn);
        air(&mut h, &mut [&mut a, &mut b], |_| false); // air() hoảng nếu có vòng reset
        typed(&mut b, &y, &ub, "bài của B");
        for n in 1..=15 { a.tick(n); b.tick(n); air(&mut h, &mut [&mut a, &mut b], |_| false); }
        assert_eq!((text(&mut a, &x), text(&mut h, &x)), ("bài của A".into(), "bài của A".into()));
        assert_eq!((text(&mut b, &y), text(&mut h, &y)), ("bài của B".into(), String::new()));
        // cùng một máy mở cả hai: bài sau chờ, không mở đường thứ hai
        let _ua2 = ui(&mut a, &y);
        assert!(a.uplink_of(&y).is_none());
        a.ws_close(&y, _ua2.conn);
        // A đóng bài của mình thì tới lượt B
        a.ws_close(&x, ua.conn);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        for n in 16..=35 { b.tick(n); air(&mut h, &mut [&mut a, &mut b], |_| false); }
        assert_eq!(text(&mut h, &y), "bài của B");
    }

    #[test]
    fn heirs_are_proven_members_in_order() {
        let mut h = opened("CHU", "mật khẩu");
        let (mut a, mut b) = (joins("MAY\nA", &mut h, "mật khẩu"), joins("B", &mut h, "mật khẩu"));
        // người ngoài chưa có mật khẩu tự khai, kể cả bằng thư trần
        let mut x = hub("X");
        x.can_host = true;
        join(&mut x);
        air(&mut h, &mut [&mut a, &mut b, &mut x], |_| false);
        x.link.connected = true;
        x.offer();
        air(&mut h, &mut [&mut a, &mut b, &mut x], |_| false);
        h.tick(1);
        air(&mut h, &mut [&mut a, &mut b, &mut x], |_| false);
        let names = |h: &Hub| h.crew.heirs.iter().map(|w| w.name.clone()).collect::<Vec<_>>();
        assert_eq!((names(&h), names(&a), names(&b), names(&x)), (vec!["MAYA".into(), "B".into()], vec!["MAYA".into(), "B".into()], vec!["MAYA".into(), "B".into()], vec![]));
        assert_eq!(a.crew.room, h.crew.room);
        // không đổi thì không gửi lại
        h.tick(2);
        assert!(h.out.is_empty());
        // thư danh sách rơi mất: nhịp hỏi thăm làm chủ phòng gửi lại
        b.crew.heirs.clear();
        b.tick(5);
        air(&mut h, &mut [&mut a, &mut b, &mut x], |_| false);
        assert_eq!(names(&b).len(), 2);
    }

    #[test]
    fn heir_takes_over_and_the_old_host_yields() {
        let mut h = opened("CHU", "mật khẩu");
        h.limit = 3;
        let (mut a, mut b) = (joins("A", &mut h, "mật khẩu"), joins("B", &mut h, "mật khẩu"));
        let (ua, ub) = (ui(&mut a, "r"), ui(&mut b, "r"));
        h.tick(1);
        typed(&mut a, "r", &ua, "trước. ");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        h.farewell();
        while let Some(c) = h.next_chunk() { a.link_chunk(&c); b.link_chunk(&c) }
        assert!(a.link_over().is_some() && b.link_over().is_some());
        for k in [&mut a, &mut b] { k.link_down() }
        assert!(a.my_turn() && !b.my_turn()); // có báo trước: máy đầu lên ngay, máy sau đợi
        typed(&mut a, "r", &ua, "A gõ lúc không có chủ. ");
        typed(&mut b, "r", &ub, "B cũng vậy. ");
        a.lead();
        a.ble = "on";
        a.tick(1);
        assert_eq!(a.limit, 3);
        assert_eq!((a.status()["role"].as_str(), a.status()["moved"]["how"].as_str()), (Some("host"), Some("me")));
        // B ghé nhầm phòng người khác trùng tên: không vào, không mất mật khẩu
        let mut z = opened("A", "mật khẩu");
        b.link_up(None);
        air(&mut z, &mut [&mut b], |_| false);
        assert!(b.link_over().is_some() && !b.link.connected && z.members().count() == 0);
        b.link_down();
        b.link_up(None);
        air(&mut a, &mut [&mut b], |_| false);
        a.tick(2);
        air(&mut a, &mut [&mut b], |_| false);
        assert!(b.link.connected);
        assert_eq!((b.moved.how, b.moved.from.as_str(), b.moved.to.as_str()), ("they", "CHU", "A"));
        let t = text(&mut a, "r");
        assert!(["trước", "A gõ", "B cũng"].iter().all(|w| t.contains(w)), "{t}");
        assert_eq!(t, text(&mut b, "r"));
        // chủ cũ còn giữ phòng (chỉ bị lạc sóng): so nhiệm kỳ thì phải nhường, rồi vào lại làm khách với đúng mật khẩu
        let uh = ui(&mut h, "r");
        typed(&mut h, "r", &uh, "chủ cũ gõ một mình. ");
        assert!(mesh::wins((a.crew.term, &a.me.id), (h.crew.term, &h.me.id)));
        h.yield_to = Some(a.me.clone());
        h.follow();
        assert_eq!(h.wanted()[0], "A");
        h.link_up(None);
        air(&mut a, &mut [&mut h, &mut b], |_| false);
        a.tick(3);
        air(&mut a, &mut [&mut h, &mut b], |_| false);
        assert_eq!((h.link.connected, h.moved.how), (true, "back"));
        let t = text(&mut a, "r");
        assert!(t.contains("chủ cũ gõ"));
        assert_eq!((t.clone(), t), (text(&mut b, "r"), text(&mut h, "r")));
        assert_eq!(a.crew.heirs.iter().map(|w| w.name.as_str()).collect::<Vec<_>>(), ["B"]); // h trong test này không phát được
        // rời phòng chủ động: quên hết, không bao giờ tự lên
        b.set_role(Role::None, "off");
        assert!(!b.my_turn() && b.crew == Crew::default());
    }

    #[test]
    fn leaving_flushes_what_was_just_typed() {
        let mut h = opened("CHU", "");
        let mut a = joins("A", &mut h, "");
        let ua = ui(&mut a, "r");
        air(&mut h, &mut [&mut a], |_| false);
        typed(&mut a, "r", &ua, "chữ cuối cùng");
        assert!(!a.idle());
        while !a.idle() { let c = a.next_chunk().unwrap(); h.host_chunk(&c) } // như ble::drain
        a.say_bye();
        while let Some(c) = a.next_chunk() { h.host_chunk(&c) }
        assert_eq!((text(&mut h, "r").as_str(), h.peers()), ("chữ cuối cùng", 0));
    }

    #[test]
    fn room_keeps_its_mark_when_reopened() {
        let mut h = opened("CHU", "");
        h.tick(1);
        let mark = h.crew.room.clone();
        h.set_role(Role::None, "off");
        assert!(h.crew.room.is_empty());
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        again.set_role(Role::Host, "on");
        again.open_room("");
        assert!(again.crew.room == mark && again.look_gap().is_some());
        assert!(opened("CHU", "").look_gap().is_none());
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
    fn take_room_stops_at_file_quota() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        h.open_room("");
        let hash = files::store(&h.files.root(), b"pic").unwrap();
        attach(&mut h, &hash, 3);
        let root = a.files.root();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(format!("{}.quota", files::hash_of(b"old"))), "[536870912,[0]]").unwrap();
        a.files = Files::new(&a.dir);
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        a.start_batch();
        for n in 1..=8 {
            a.tick(n);
            air(&mut h, &mut [&mut a], |_| false);
        }
        assert_eq!(a.status()["take"]["state"], "disk");
        assert!(a.file("r").exists() && !a.files.has(&hash) && !a.files.wanting());
    }

    #[test]
    fn take_room_reopens_only_on_matching_mark() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        h.open_room("");
        let pic = noise(35000);
        let hash = files::store(&h.files.root(), &pic).unwrap();
        attach(&mut h, &hash, pic.len() as u64);
        for id in ["mot", "hai"] {
            let u = ui(&mut h, id);
            typed(&mut h, id, &u, id);
            h.ws_close(id, u.conn);
        }
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        a.start_batch();
        a.tick(1);
        a.stop_batch();
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.list().iter().all(|d| d.get("origin").is_none()));
        a.start_batch();
        for n in 1..=12 {
            a.tick(n);
            air(&mut h, &mut [&mut a], |_| false);
        }
        assert_eq!(a.status()["take"]["state"], "done");
        assert_eq!(a.status()["take"]["files"], 1);
        assert_eq!(std::fs::read(a.files.path(&hash).unwrap()).unwrap(), pic);
        a.set_role(Role::None, "off");
        let mut a = Hub::new(a.dir.clone(), "A".into()).unwrap();
        assert_eq!(a.list().len(), 3);
        assert!(a.list().iter().all(|d| d["origin"]["room"] == h.room_id()));
        let u = ui(&mut a, "hai");
        typed(&mut a, "hai", &u, "ngoài phòng");
        a.ws_close("hai", u.conn);
        let mut other = hub("CHU");
        other.set_role(Role::Host, "on");
        other.open_room("");
        join(&mut a);
        air(&mut other, &mut [&mut a], |_| false);
        let u = ui(&mut a, "hai");
        air(&mut other, &mut [&mut a], |_| false);
        assert!(other.list().is_empty());
        a.ws_close("hai", u.conn);
        a.set_role(Role::None, "off");
        join(&mut a);
        let mut lost = false;
        for n in 1..=24 {
            a.tick(n);
            // Làm rơi lần đầu gửi bản sửa ra khỏi máy khách.
            for _ in 0..200 {
                if let Some(chunk) = h.next_chunk() { a.link_chunk(&chunk) }
                else if let Some(chunk) = a.next_chunk() {
                    if !lost && chunk.windows("ngoài phòng".len()).any(|w| w == "ngoài phòng".as_bytes()) { lost = true }
                    else { h.host_chunk(&chunk) }
                } else { break }
            }
        }
        assert!(lost);
        assert!(text(&mut h, "hai").contains("ngoài phòng"));
        assert_eq!((a.list().len(), h.list().len()), (3, 3));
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
    fn uplink_merges_edits_across_cursors() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        let ua = ui(&mut a, "r");
        let _uh = ui(&mut h, "r");
        air(&mut h, &mut [&mut a], |_| false);
        let position = |k, n| awareness_msg(&[(k, n, b"{}".to_vec())]);
        typed(&mut a, "r", &ua, "a");
        a.send_up(room_hash("r"), position(7, 1));
        typed(&mut a, "r", &ua, "b");
        a.send_up(room_hash("r"), position(8, 1));
        a.send_up(room_hash("r"), position(7, 2));
        let (edit, optional) = a.take_chunk_limited(true, 244).unwrap();
        assert!(!optional);
        h.host_chunk(&edit);
        assert_eq!(text(&mut h, "r"), text(&mut a, "r"));
        assert_eq!(text(&mut h, "r").len(), 2);
        for _ in 0..2 {
            let (c, optional) = a.take_chunk_limited(true, 244).unwrap();
            assert!(optional);
            h.host_chunk(&c);
        }
        assert_eq!(h.rooms["r"].aw[&7].0, 2);
        assert_eq!(h.rooms["r"].aw[&8].0, 1);
        assert!(a.next_chunk().is_none());
        a.send_up(room_hash("r"), awareness_msg(&[(7, 3, b"null".to_vec())]));
        assert!(!a.take_chunk_limited(true, 244).unwrap().1);
        a.send_up(room_hash("r"), position(8, 2));
        while let Some((_, optional)) = a.take_chunk_limited(true, 20) { assert!(!optional) }
    }

    #[test]
    fn locked_typing_recovers_after_one_in_twenty_lost() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        h.lock_room("bi mat");
        join(&mut a);
        let ua = ui(&mut a, "r");
        let _uh = ui(&mut h, "r");
        air(&mut h, &mut [&mut a], |_| false);
        a.unlock("bi mat");
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.link.connected && a.link.out.key.is_some());
        let mut n = 0usize;
        for clock in 1..=40 {
            typed(&mut a, "r", &ua, "a");
            a.send_up(room_hash("r"), awareness_msg(&[(7, clock, b"{}".to_vec())]));
            typed(&mut a, "r", &ua, "b");
            air(&mut h, &mut [&mut a], |_| {
                n += 1;
                n % 20 == 1
            });
        }
        assert!(n >= 80);
        a.tick(15);
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(text(&mut h, "r").len(), 80);
        assert_eq!(text(&mut h, "r"), text(&mut a, "r"));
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
    fn mirror_releases_open_even_if_reply_was_lost() {
        let mut h = opened("CHU", "nhóm");
        let mut b = joins("B", &mut h, "nhóm");
        b.tick(5);
        air(&mut h, &mut [&mut b], |_| false);
        for id in ["dong", "thu-lai"] {
            let u = ui(&mut h, id);
            typed(&mut h, id, &u, "Tích phân");
            b.mirror(&json!({"active":[id]}));
            while let Some(c) = b.next_chunk() { h.host_chunk(&c) }
            assert_eq!(h.online(id), 2);
            assert!(h.next_chunk().is_some()); // bỏ xác nhận mở chiều xuống
            while h.next_chunk().is_some() {}
            assert!(!b.rooms.contains_key(id));
            if id == "thu-lai" {
                b.tick(10);
                air(&mut h, &mut [&mut b], |_| false);
                assert_eq!(text(&mut b, id), "Tích phân");
            }
            h.ws_close(id, u.conn);
            b.mirror(&json!({"active":[]}));
            air(&mut h, &mut [&mut b], |_| false);
            assert_eq!(h.online(id), 0);
            assert!(b.link.opening.is_empty());
            h.delete_local(id).unwrap();
        }
    }

    #[test]
    fn mirror_follows_host_deletion_without_hiding_private_pages() {
        let mut h = opened("CHU", "");
        let mut a = joins("A", &mut h, "");
        let mut b = joins("B", &mut h, "");
        let id = "tichphan";
        let d = library::tests::sample("Tích phân", &[]);
        let bytes = d.transact().encode_state_as_update_v1(&StateVector::default());
        std::fs::write(b.file("rieng"), &bytes).unwrap();
        let u = ui(&mut a, id);
        a.handle(id, u.conn, &sync_msg(UPDATE, &bytes));
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        for n in 1..=10 {
            a.tick(n);
            b.tick(n);
            h.tick(n);
            air(&mut h, &mut [&mut a, &mut b], |_| false);
            if n == 5 {
                assert_eq!(b.list().len(), 2);
                assert_eq!(b.search_in("tich phan", false, None).len(), 2);
                assert!(h.delete_local(id).is_err());
                a.ws_close(id, u.conn);
            }
        }
        assert_eq!(h.online(id), 0);
        let mut rx = a.delete_remote(id).unwrap();
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(rx.try_recv().unwrap()["ok"], true);
        a.delete_local(id).unwrap();
        b.tick(15);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(b.list().len(), 1);
        assert_eq!(b.list()[0]["id"], "rieng");
        assert_eq!(b.search_in("tich phan", false, None).len(), 1);
        assert_eq!(std::fs::read(b.file("rieng")).unwrap(), bytes);
    }

    #[test]
    fn private_snapshot_only_sends_the_copy() {
        let mut h = opened("CHU", "học");
        let mut a = hub("A");
        let original = ui(&mut a, "goc");
        typed(&mut a, "goc", &original, "Bài riêng");
        a.ws_close("goc", original.conn);
        join(&mut a);
        a.unlock("học");
        air(&mut h, &mut [&mut a], |_| false);
        let _reading = ui(&mut a, "goc");
        let bytes = a.local_snapshot("goc").unwrap();
        assert!(a.local_snapshot("_mon").is_none() && a.local_snapshot("../goc").is_none());
        let copy = ui(&mut a, "ban-sao");
        a.handle("ban-sao", copy.conn, &sync_msg(UPDATE, &bytes));
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(text(&mut h, "ban-sao"), "Bài riêng");
        assert!(!h.rooms.contains_key("goc") && !h.file("goc").exists());
        assert!(a.local_snapshot("ban-sao").is_none());
        assert_eq!(a.local_snapshot("goc").unwrap(), bytes);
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
    fn read_error_blocks_overwrite_even_after_file_returns() {
        let mut h = hub("CHU");
        let path = h.file("r");
        std::fs::create_dir(&path).unwrap();
        let u = ui(&mut h, "r");
        assert!(!h.rooms["r"].savable);
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, b"ban goc").unwrap();
        typed(&mut h, "r", &u, "mới");
        assert!(!h.save_all());
        h.ws_close("r", u.conn);
        assert!(h.rooms["r"].dirty);
        assert_eq!(std::fs::read(&path).unwrap(), b"ban goc");
    }

    #[cfg(unix)]
    #[test]
    fn failed_quarantine_blocks_overwrite() {
        let mut h = hub("CHU");
        // Tên file gốc vừa đủ ngắn, thêm đuôi cách ly sẽ vượt giới hạn 255 byte
        let id = "a".repeat(245);
        let path = h.file(&id);
        std::fs::write(&path, [0xff; 50]).unwrap();
        let u = ui(&mut h, &id);
        assert!(!h.rooms[&id].savable);
        typed(&mut h, &id, &u, "mới");
        assert!(!h.save_all());
        assert_eq!(std::fs::read(&path).unwrap(), [0xff; 50]);
    }

    #[test]
    fn save_all_reports_failure_and_retries_dirty_rooms() {
        let mut h = hub("CHU");
        let tmp = h.file("r").with_extension("tmp");
        std::fs::create_dir(&tmp).unwrap();
        let a = ui(&mut h, "r");
        let b = ui(&mut h, "other");
        typed(&mut h, "r", &a, "thử lại");
        typed(&mut h, "other", &b, "đã lưu");
        assert!(!h.save_all());
        assert_eq!(h.status()["saveError"], true);
        assert!(h.rooms["r"].dirty && !h.rooms["other"].dirty);
        assert!(h.file("other").exists());
        std::fs::remove_dir(&tmp).unwrap();
        assert!(h.save_all());
        assert_eq!(h.status()["saveError"], false);
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        assert_eq!(text(&mut again, "r"), "thử lại");
    }

    #[test]
    fn closing_rejects_late_updates() {
        let mut h = hub("CHU");
        let u = ui(&mut h, "r");
        typed(&mut h, "r", &u, "trước");
        h.closing = true;
        assert!(h.save_all());
        typed(&mut h, "r", &u, "sau");
        assert_eq!(text(&mut h, "r"), "trước");
        assert!(!h.rooms["r"].dirty);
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
        assert!(h.save_all() && h.file("hong").exists());
        assert!(std::fs::read_dir(&h.dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().contains(".hong-")));
        assert!(!valid_id("../x") && !valid_id("") && valid_id("abc-1_Z"));
    }

    #[test]
    fn search_and_labels_reach_every_machine() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        let put = |h: &mut Hub, id: &str, title: &str, text: &str| {
            let d = library::tests::sample(title, &[("paragraph", text)]);
            std::fs::write(h.file(id), d.transact().encode_state_as_update_v1(&StateVector::default())).unwrap();
        };
        put(&mut h, "sinh", "Quang hợp", "Diệp lục hấp thụ ánh sáng");
        put(&mut a, "rieng", "Ghi chú riêng", "ánh sáng trắng");
        join(&mut a);
        join(&mut b);
        let _ub = ui(&mut b, "sinh"); // B đang mở tài liệu đó
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        // A nhờ chủ phòng gắn môn và thẻ dù chưa từng mở tài liệu
        let mut rx = a.set_meta_remote("sinh", &json!({"subject": "Sinh học", "add": ["ôn thi"]})).unwrap();
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(rx.try_recv().unwrap()["ok"], true);
        assert_eq!(library::meta_of(&b.room("sinh").doc).tags, ["ôn thi"]);
        assert_eq!(h.list()[0]["subject"], "Sinh học");
        // tìm bên chủ phòng và tìm trên máy mình
        let mut rx = a.search_remote("sinh hoc anh sang", None).unwrap();
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        assert_eq!(rx.try_recv().unwrap()["docs"][0]["id"], "sinh");
        assert_eq!(a.search_in("anh sang", false, None)[0]["id"], "rieng");
        // thẻ còn nguyên sau khi lưu và mở lại; file đổi thì tìm ra chữ mới
        h.save_all();
        let mut again = Hub::new(h.dir.clone(), "CHU".into()).unwrap();
        assert_eq!(again.search_in("on thi", false, None).len(), 1);
        put(&mut again, "sinh", "Quang hợp", "nội dung dài hơn hẳn: lục lạp");
        assert_eq!(again.search_in("luc lap", false, None).len(), 1);
        assert!(again.set_meta("khong-co", &json!({})).is_err() && again.set_meta("../x", &json!({})).is_err());
    }

    #[test]
    fn radio_tracks_the_current_link() {
        let mut a = hub("A");
        join(&mut a);
        assert_eq!(a.status()["radio"]["mtu"], 247);
        assert!(a.status()["radio"]["boost"].is_null());
        a.radio(Some(527), Some(11.25), Some(0), Some("2M"), Some("1M"), Some(true));
        assert_eq!(a.status()["radio"], json!({"mtu":527, "intervalMs":11.25, "latency":0, "txPhy":"2M", "rxPhy":"1M", "boost":true}));
        a.link_down();
        assert!(a.status()["radio"].is_null());
    }

    #[test]
    fn speed_stop_discards_pending_chunks_and_retries() {
        let mut a = hub("A");
        let sid = a.link.sid;
        let mut r = Run::new();
        r.feed = Some(Feed::new(r.meter.run, 0));
        a.speed.run = Some(r);
        a.speed_feed();
        let c = a.link.out.next_chunk(20).unwrap();
        let mid = u16::from_be_bytes([c[5], c[6]]);
        assert_eq!(a.link.out.waiting(sid, 0), 2);
        a.link.out.push(sid, FILES, vec![1; 3000]);
        a.speed_stop();
        assert_eq!(a.link.out.waiting(sid, 0), 0);
        assert!(a.link.out.progress.is_none() && a.link.out.has_files());
        assert!(!a.link.out.resend(sid, mid, &[(0, 10)]));

        let mut h = hub("CHU");
        h.set_role(Role::Host, "on");
        h.speed.serve = Some(Serve { sid, pings: 0, start: Instant::now(), feed: Some(Feed::new(17, 1)), meter: Meter::new(17), up: 1 });
        h.speed_feed();
        h.speed_ctrl(sid, "speedend", &json!({"run":18}));
        assert_eq!(h.out.waiting(sid, 0), 2);
        h.speed_ctrl(sid, "speedend", &json!({"run":17}));
        assert_eq!(h.out.waiting(sid, 0), 0);
    }

    #[test]
    fn speed_is_measured_without_stalling_typing() {
        for pass in ["", "phòng lớp 12"] {
            let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
            h.set_role(Role::Host, "on");
            h.lock_room(pass);
            assert!(a.speed_start().is_err() && h.speed_start().is_err());
            for k in [&mut a, &mut b] { join(k); k.unlock(pass) }
            let ua = ui(&mut a, "r");
            air(&mut h, &mut [&mut a, &mut b], |_| false);
            if !pass.is_empty() { for k in [&mut a, &mut b] { k.unlock(pass) } air(&mut h, &mut [&mut a, &mut b], |_| false) }
            a.speed_start().unwrap();
            for _ in 0..60 {
                a.typing_tick();
                if let Some(c) = a.next_chunk() { h.host_chunk(&c) }
                if let Some(c) = h.next_chunk() { a.link_chunk(&c); b.link_chunk(&c) }
            }
            assert_eq!(a.status()["measure"]["state"], "run");
            assert!(a.speed.run.as_ref().is_some_and(|r| r.step == Step::Move));
            assert!(a.status()["tx"].is_null() && a.link.out.waiting(a.link.sid, 0) <= 2);
            // đang đo mà gõ: chữ đi ngay mẩu sau
            typed(&mut a, "r", &ua, "chen ngang");
            let c = a.next_chunk().unwrap();
            assert!(!is_bulk(&c));
            h.host_chunk(&c);
            assert_eq!(text(&mut h, "r"), "chen ngang");
            // máy khác xin đo cùng lúc thì bị từ chối
            b.speed_start().unwrap();
            let c = b.next_chunk().unwrap();
            h.host_chunk(&c);
            air(&mut h, &mut [&mut a, &mut b], |_| false);
            assert_eq!(b.status()["measure"]["state"], "error");
            let s = a.status();
            let typing = &s["speed"]["typing"];
            assert!(typing["p90"].as_f64().unwrap() >= typing["median"].as_f64().unwrap());
            assert!(s["measure"].is_null() && s["speed"]["up"].as_u64() > Some(0) && s["speed"]["down"].as_u64() > Some(0), "{s}");
            assert_eq!((&h.status()["speed"]["up"], &h.status()["speed"]["down"]), (&s["speed"]["down"], &s["speed"]["up"]));
            assert_eq!(a.link.map.ping, h.sessions[&a.link.sid].map.ping);
            assert!(a.link.map.ping.is_some() && b.link.map.ping.is_none());
            assert!(h.speed.serve.is_none() && !a.heavy() && !h.heavy());
            // đo lại ngay thì phải chờ; huỷ thì cả hai phía sạch
            a.speed_start().unwrap();
            air(&mut h, &mut [&mut a, &mut b], |_| false);
            assert_eq!(a.status()["measure"]["state"], "error");
            h.speed.reserved = None;
            for s in h.sessions.values_mut() { s.measured = None }
            a.speed_start().unwrap();
            for _ in 0..40 { if let Some(c) = a.next_chunk() { h.host_chunk(&c) } if let Some(c) = h.next_chunk() { a.link_chunk(&c) } }
            assert!(h.speed.serve.is_some());
            a.speed_stop();
            air(&mut h, &mut [&mut a, &mut b], |_| false);
            assert!(h.speed.serve.is_none() && a.status()["measure"].is_null());
        }
    }

    #[test]
    fn subscriber_limit_changes_mid_message_without_truncating() {
        let mut h = hub("CHU");
        h.set_role(Role::Host, "on");
        let mut hello = Outbox::default();
        hello.push_plain(5, br#"{"t":"hello","protocol":3,"mtu":247}"#.to_vec());
        h.peer_chunk("A", 247, &hello.next_chunk(180).unwrap());
        while h.next_chunk().is_some() {}
        let msg = vec![42; 1000];
        h.out.push_plain(5, msg.clone());
        let mut inbox = Inbox::default();
        for limit in [244, 20, 182, 20, 244, 244, 244] {
            let c = h.next_chunk_limited(limit).unwrap();
            assert!(c.len() <= limit);
            match inbox.feed(0, &c) {
                Got::None => assert_eq!(c.len(), limit),
                Got::Message { msg: got, .. } => { assert_eq!(got, msg); return }
                _ => panic!("Mẩu bị hỏng"),
            }
        }
        panic!("Không nhận đủ thông điệp");
    }

    #[test]
    fn speed_requires_active_run_and_authenticated_bulk() {
        let mut h = hub("CHU");
        h.set_role(Role::Host, "on");
        let mut out = Outbox::default();
        out.push(5, 1, vec![7; 5000]);
        let chunk = out.next_chunk(20).unwrap();
        h.peer_chunk("A", 23, &chunk);
        assert!(h.inbox.progress().is_none());
        let mut hello = Outbox::default();
        hello.push_plain(5, br#"{"t":"hello","protocol":3,"mtu":517}"#.to_vec());
        h.peer_chunk("A", 23, &hello.next_chunk(180).unwrap());
        assert_eq!(h.sessions[&5].chunk, 20);
        h.peer_chunk("B", 247, &chunk);
        assert!(h.inbox.progress().is_none());
        let ask = json!({"run":17, "size":speed::SIZE});
        h.speed_ctrl(5, "speed", &ask);
        let start = h.speed.serve.as_ref().unwrap().start;
        h.speed_ctrl(5, "speed", &ask);
        assert_eq!(h.speed.serve.as_ref().unwrap().start, start);
        h.speed_ctrl(5, "speedping", &json!({"run":17, "n":[1,2]}));
        h.speed_ctrl(6, "speedping", &json!({"run":17, "n":0}));
        assert_eq!(h.speed.serve.as_ref().unwrap().pings, 0);
        h.speed.serve.as_mut().unwrap().feed = Some(Feed::new(17, 1));
        h.speed_feed();
        assert_eq!(h.out.waiting(5, 0), 2);
        h.speed.serve.as_mut().unwrap().start -= speed::QUIET;
        h.speed_tick();
        assert_eq!(h.out.waiting(5, 0), 0);
        assert!(h.speed.serve.is_none());
        h.speed_ctrl(6, "speed", &ask);
        assert!(h.speed.serve.is_none());
        h.lock_room("khoá");
        h.host_chunk(&chunk);
        assert!(h.inbox.progress().is_none());
    }

    #[test]
    fn speed_survives_loss() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        a.speed_start().unwrap();
        for _ in 0..8 {
            air(&mut h, &mut [&mut a], |n| n % 23 == 0);
            for _ in 0..=speed::SAMPLES {
                if !a.speed.run.as_ref().is_some_and(|r| r.step == Step::Typing) { break }
                a.typing_tick();
                air(&mut h, &mut [&mut a], |n| n % 23 == 0);
            }
            if a.speed.run.is_none() { break }
            std::thread::sleep(Duration::from_millis(1600));
            a.tick(1);
            h.tick(1);
        }
        assert!(a.status()["speed"]["down"].as_u64() > Some(0), "{}", a.status());
    }

    #[test]
    fn forged_replies_do_not_drop_the_lock() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        h.lock_room("phòng lớp 12");
        join(&mut a);
        let fake = |a: &mut Hub, t: &str| {
            let mut o = Outbox::default();
            o.push_plain(a.link.sid, json!({"t": t}).to_string().into_bytes());
            while let Some(c) = o.next_chunk(180) { a.link_chunk(&c) }
        };
        air(&mut h, &mut [&mut a], |_| false);
        fake(&mut a, "in");
        assert!(!a.link.connected, "chưa nhập mật khẩu thì lời cho vào giả không có tác dụng");
        a.unlock("phòng lớp 12");
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.link.connected);
        fake(&mut a, "denied");
        assert!(a.link.connected && a.link.out.key.is_some());
    }

    /// Cho thời gian trôi: vài giây thật kèm nhịp `tick` của mọi máy
    fn wait(host: &mut Hub, clients: &mut [&mut Hub], secs: u64, mut lose: impl FnMut(usize) -> bool) {
        for n in 1..=secs {
            std::thread::sleep(Duration::from_millis(1000));
            host.tick(n);
            clients.iter_mut().for_each(|c| c.tick(n));
            air(host, clients, &mut lose);
        }
    }
    fn noise(n: usize) -> Vec<u8> {
        let mut x = 7u32;
        (0..n).map(|_| { x = x.wrapping_mul(1664525).wrapping_add(1013904223); (x >> 24) as u8 }).collect()
    }

    #[test]
    fn lost_keystroke_recovers_before_next_file_chunk() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        let _guest = ui(&mut a, "r");
        let host = ui(&mut h, "r");
        air(&mut h, &mut [&mut a], |_| false);
        h.out.push(a.link.sid, FILES, noise(12_000));
        assert_eq!(address(&h.next_chunk().unwrap()).unwrap().1, FILES);
        typed(&mut h, "r", &host, "gõ");
        let lost = h.next_chunk().unwrap();
        assert_eq!(address(&lost), Some((BROADCAST, room_hash("r"))));
        a.link_chunk(&h.next_chunk().unwrap());
        assert_eq!(text(&mut a, "r"), "gõ");
        a.link_chunk(&lost); // bản đầu đến muộn
        assert_eq!(text(&mut a, "r"), "gõ");
        assert_eq!(address(&h.next_chunk().unwrap()).unwrap().1, FILES);
    }

    fn attach(h: &mut Hub, hash: &str, size: u64) {
        use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        {
            let mut t = d.transact_mut();
            let x = f.push_back(&mut t, XmlElementPrelim::empty("image"));
            x.insert_attribute(&mut t, "file", hash);
            x.insert_attribute(&mut t, "size", size as f64);
        }
        let u = ui(h, "r");
        h.handle("r", u.conn, &sync_msg(UPDATE, &d.transact().encode_state_as_update_v1(&StateVector::default())));
        h.ws_close("r", u.conn);
    }

    #[test]
    fn relay_respects_room_limit_before_password() {
        let mut h = opened("H", "secret");
        h.limit = 3;
        let mut a = joins("A", &mut h, "secret");
        h.tick(1);
        air(&mut h, &mut [&mut a], |_| false);
        assert!(a.can_relay());
        a.advertising = true;
        assert!(a.beacon().as_bytes()[18] == b'1');
        let mut b = hub("B");
        join(&mut b);
        b.unlock("secret");
        for _ in 0..500 {
            let up = b.take_chunk(true);
            let down = a.take_chunk(false);
            if up.is_none() && down.is_none() { break }
            if let Some(c) = up { a.host_chunk(&c) }
            if let Some(c) = down { b.link_chunk(&c) }
        }
        assert!(b.link.connected);
        assert_eq!(b.limit, 3);
        assert_eq!(a.status()["people"], 3);
        assert!(a.beacon().as_bytes()[18] == b'2');
        let mut c = hub("C");
        join(&mut c);
        while let Some(chunk) = c.take_chunk(true) { a.host_chunk(&chunk) }
        while let Some(chunk) = a.take_chunk(false) { c.link_chunk(&chunk) }
        assert_eq!(c.full, Some(3));
        assert!(c.link.salt.is_empty());
    }

    #[test]
    fn room_map_fits_normal_lane() {
        for name in ["\\".repeat(32), "ệ".repeat(32)] {
            let rows: RoomMap = (0..MAX_PEOPLE).map(|i| (
                mesh::new_mark(), map_name(&name), i.saturating_sub(1), Some(600_000), "x".repeat(12)
            )).collect();
            let msg = json!({"t":"roomMap", "rows":rows, "mark":u32::MAX});
            assert!(msg.to_string().len() + lock::EXTRA < BULK_MIN);
            assert_eq!(read_map(&msg["rows"]), Some(rows));
        }
    }

    #[test]
    fn room_map_rejects_invalid_or_stale_paths() {
        let (host, relay, leaf) = (mesh::new_mark(), mesh::new_mark(), mesh::new_mark());
        let mut rows = json!([[host, "H", 0, null, "linux"], [relay, "A", 0, 152, "windows"], [leaf, "B", 1, null, ""]]);
        let map = read_map(&rows).unwrap();
        assert_eq!(map[1].3, Some(152));
        assert_eq!(map[2].3, None);
        assert!(map_matches_path(&map, &leaf, &[host.clone(), relay]));
        assert!(!map_matches_path(&map, &leaf, std::slice::from_ref(&host)));
        rows[2][2] = json!(2);
        assert!(read_map(&rows).is_none());
        rows[2][2] = json!(1);
        rows[2][0] = json!(host);
        assert!(read_map(&rows).is_none());
    }

    #[test]
    fn relay_without_editor() {
        fn settle(root: &mut Hub, relay: &mut Hub, leaf: &mut Hub) {
            for _ in 0..5000 {
                let mut idle = true;
                if let Some(c) = root.take_chunk(false) { idle = false; relay.link_chunk(&c) }
                if let Some(c) = relay.take_chunk(true) { idle = false; root.host_chunk(&c) }
                if let Some(c) = relay.take_chunk(false) { idle = false; leaf.link_chunk(&c) }
                if let Some(c) = leaf.take_chunk(true) { idle = false; relay.host_chunk(&c) }
                if idle { return }
            }
            panic!("Nhánh không ngừng phát");
        }
        let mut h = opened("H", "");
        let mut a = joins("A", &mut h, "");
        let mut b = hub("B");
        join(&mut b);
        settle(&mut h, &mut a, &mut b);
        let u = ui(&mut h, "r");
        typed(&mut h, "r", &u, "chữ từ chủ");
        for n in 1..=5 {
            h.tick(n);
            a.tick(n);
            b.tick(n);
            settle(&mut h, &mut a, &mut b);
        }
        assert_eq!(text(&mut b, "r"), "chữ từ chủ");
        let map = b.room_map();
        assert_eq!(map, h.room_map());
        assert_eq!(map.len(), 3);
        assert_eq!(map[2], (b.me.id.clone(), b.me.name.clone(), 1, None, std::env::consts::OS.to_string()));
        let updates = a.link.map.updates;
        let v = ui(&mut b, "r");
        typed(&mut b, "r", &v, "từ lá");
        b.handle("r", v.conn, &awareness_msg(&[(8, 1, b"{}".to_vec())]));
        settle(&mut h, &mut a, &mut b);
        assert_eq!(text(&mut h, "r"), text(&mut b, "r"));
        assert_eq!(h.rooms["r"].aw[&8].0, 1);
        assert!(a.link.map.updates > updates);
        let bytes = noise(43000);
        let size = bytes.len() as u64;
        let hash = files::store(&h.files.root(), &bytes).unwrap();
        attach(&mut h, &hash, size);
        settle(&mut h, &mut a, &mut b);
        b.files.want(&hash, size, true, true).unwrap();
        b.pump_files();
        settle(&mut h, &mut a, &mut b);
        assert_eq!(std::fs::read(b.files.path(&hash).unwrap()).unwrap(), bytes);
        // Khi lá rời, chỉ còn chủ và máy chuyển tiếp trên cả hai sơ đồ.
        a.drop_session(b.link.sid);
        a.sync_map();
        air(&mut h, &mut [&mut a], |_| false);
        h.sync_map();
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(h.room_map(), map[..2]);
        assert_eq!(a.room_map(), h.room_map());
        // Lời chào chứa chính mình trong dãy tổ tiên phải bị từ chối.
        b.link_down();
        b.link_up(None);
        let id = b.me.id.clone();
        assert!(b.room_map().is_empty());
        let room = b.crew.room.clone();
        forged(&mut b, json!({"t":"hello","protocol":PROTOCOL,"room":room,"path":[id]}));
        assert!(!b.link.connected && b.link_over().is_some());
    }

    #[test]
    fn files_cross_a_lossy_room_with_a_password() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        h.lock_room("bi mat");
        join(&mut a);
        join(&mut b);
        let _u = (ui(&mut a, "r"), ui(&mut b, "r"));
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        a.unlock("bi mat");
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        let pic = noise(150_000);
        let hash = files::store(&h.files.root(), &pic).unwrap();
        let n = pic.len() as u64;
        attach(&mut h, &hash, n);
        // B chưa biết mật khẩu: xin cũng không được, và không thấy gì
        b.files.want(&hash, n, true, true).unwrap();
        b.send_up(0, json!({"t": "fileget", "f": hash, "s": n, "a": [0]}).to_string().into_bytes());
        a.files.want(&hash, n, true, true).unwrap();
        a.pump_files();
        wait(&mut h, &mut [&mut a, &mut b], 8, |n| n % 23 == 0);
        assert_eq!(std::fs::read(a.files.path(&hash).expect("mã")).unwrap(), pic);
        assert!(!b.files.has(&hash));
        assert!(a.files.rate().is_some());
    }

    #[test]
    fn host_fetches_from_a_guest_and_serves_the_others() {
        let (mut h, mut a, mut b) = (hub("CHU"), hub("A"), hub("B"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        join(&mut b);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        let pic = noise(60_000);
        let hash = files::store(&a.files.root(), &pic).unwrap();
        attach(&mut a, &hash, 60_000);
        air(&mut h, &mut [&mut a, &mut b], |_| false);
        b.files.want(&hash, 60_000, true, true).unwrap();
        b.pump_files();
        wait(&mut h, &mut [&mut a, &mut b], 4, |_| false);
        assert!(b.files.has(&hash) && h.files.has(&hash));
        // tài liệu nhắc tới tệp nào thì chủ phòng tự lấy về tệp đó, dù không ai hỏi
        let other = files::store(&a.files.root(), b"tep khac").unwrap();
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        {
            use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
            let mut t = d.transact_mut();
            let x = f.push_back(&mut t, XmlElementPrelim::empty("image"));
            x.insert_attribute(&mut t, "file", other.as_str());
            x.insert_attribute(&mut t, "size", 8.0);
        }
        let u = ui(&mut a, "r");
        a.handle("r", u.conn, &sync_msg(UPDATE, &d.transact().encode_state_as_update_v1(&StateVector::default())));
        wait(&mut h, &mut [&mut a, &mut b], 6, |_| false);
        assert!(h.files.has(&other) && !b.files.has(&other));
    }

    #[test]
    fn file_continues_after_the_link_drops() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        let pic = noise(200_000);
        let hash = files::store(&h.files.root(), &pic).unwrap();
        attach(&mut h, &hash, 200_000);
        a.files.want(&hash, 200_000, true, true).unwrap();
        a.pump_files();
        for _ in 0..700 {
            if let Some(c) = a.next_chunk() { h.host_chunk(&c) }
            if let Some(c) = h.next_chunk() { a.link_chunk(&c) }
        }
        let had = a.files.status()[0]["have"].as_u64().unwrap();
        assert!(had > 100_000 && had < 200_000, "{had}");
        a.link_down();
        a.link_up(Some(247));
        let mut sent = 0;
        for _ in 0..20_000 {
            if let Some(c) = a.next_chunk() { h.host_chunk(&c) }
            if let Some(c) = h.next_chunk() { sent += c.len(); a.link_chunk(&c) }
        }
        assert!(a.files.has(&hash) && sent < 120_000, "gửi lại {sent}");
    }

    #[test]
    fn migration_arrives_before_inline_image() {
        use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
        let mut b = hub("B");
        let c = b.add_conn("cu", Kind::Uplink);
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        let img = f.push_back(&mut d.transact_mut(), XmlElementPrelim::empty("image"));
        img.insert_attribute(&mut d.transact_mut(), "src", "data:image/png;base64,aGVsbG8=");
        let old = d.transact().encode_state_as_update_v1(&StateVector::default());
        let sv = d.transact().state_vector();
        let hash = files::hash_of(b"hello");
        {
            let mut t = d.transact_mut();
            img.insert_attribute(&mut t, "file", hash.as_str());
            img.remove_attribute(&mut t, &"src");
        }
        let change = d.transact().encode_state_as_update_v1(&sv);
        b.handle("cu", c, &sync_msg(UPDATE, &change));
        b.handle("cu", c, &sync_msg(STEP2, &old));
        assert!(library::inline_images(&b.room("cu").doc).is_empty());
        assert_eq!(std::fs::read(b.files.path(&hash).unwrap()).unwrap(), b"hello");
    }

    #[test]
    fn failed_storage_preserves_inline_image() {
        use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
        let mut h = hub("H");
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        let img = f.push_back(&mut d.transact_mut(), XmlElementPrelim::empty("image"));
        img.insert_attribute(&mut d.transact_mut(), "src", "data:image/png;base64,aGVsbG8=");
        let sv = d.transact().state_vector();
        std::fs::write(h.file("cu"), d.transact().encode_state_as_update_v1(&StateVector::default())).unwrap();
        std::fs::create_dir_all(h.files.root().parent().unwrap()).unwrap();
        std::fs::write(h.files.root(), b"x").unwrap();
        let c = h.add_conn("cu", Kind::Uplink);
        img.remove_attribute(&mut d.transact_mut(), &"src");
        h.handle("cu", c, &sync_msg(UPDATE, &d.transact().encode_state_as_update_v1(&sv)));
        assert_eq!(library::inline_images(&h.room("cu").doc).len(), 1);
        assert!(h.files.write_failed);
    }

    #[test]
    fn pin_survives_lost_confirmation() {
        let (mut h, mut a) = (hub("CHU"), hub("A"));
        h.set_role(Role::Host, "on");
        h.lock_room("phòng lớp 12");
        let u = ui(&mut h, "r");
        typed(&mut h, "r", &u, "bài");
        join(&mut a);
        air(&mut h, &mut [&mut a], |_| false);
        a.unlock("phòng lớp 12");
        air(&mut h, &mut [&mut a], |_| false);
        let mut rx = a.set_meta_remote("r", &json!({"pin": true})).unwrap();
        while let Some(c) = a.next_chunk() { h.host_chunk(&c) }
        assert_eq!(h.list()[0]["pin"], true);
        assert!(h.next_chunk().is_some()); // rơi xác nhận đầu tiên
        air(&mut h, &mut [&mut a], |_| false);
        assert_eq!(rx.try_recv().unwrap()["ok"], true);
    }

    #[test]
    fn unreferenced_file_is_private() {
        let mut h = opened("H", "");
        let hash = files::store(&h.files.root(), b"private").unwrap();
        h.file_ctrl(1, &json!({"t":"fileget","f":hash,"a":[0]}));
        assert!(!h.files.serving());
        assert!(h.files.known(&json!({"f":[hash]}), &h.shared_files).is_none());
    }

    #[test]
    fn invalid_inline_does_not_block_edits_or_delete() {
        use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
        let mut h = hub("H");
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        for src in ["data:image/png;base64,!!!", "data:text/plain;base64,YQ=="] {
            let mut txn = d.transact_mut();
            f.push_back(&mut txn, XmlElementPrelim::empty("image")).insert_attribute(&mut txn, "src", src);
        }
        std::fs::write(h.file("cu"), d.transact().encode_state_as_update_v1(&StateVector::default())).unwrap();
        std::fs::create_dir_all(h.files.root().parent().unwrap()).unwrap();
        std::fs::write(h.files.root(), b"blocked").unwrap();
        let c = h.add_conn("cu", Kind::Uplink);
        assert!(!h.room("cu").backup_pending);
        let sv = d.transact().state_vector();
        f.remove_range(&mut d.transact_mut(), 0, 2);
        library::set_meta(&d, &json!({"subject":"ok"}));
        h.handle("cu", c, &sync_msg(UPDATE, &d.transact().encode_state_as_update_v1(&sv)));
        h.save_all();
        let saved = load(&std::fs::read(h.file("cu")).unwrap()).unwrap();
        assert!(library::inline_images(&saved).is_empty());
        assert_eq!(library::meta_of(&saved).subject, "ok");
    }

    #[test]
    fn failed_backup_keeps_inline_until_retry() {
        use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
        let mut h = hub("H");
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        let img = f.push_back(&mut d.transact_mut(), XmlElementPrelim::empty("image"));
        img.insert_attribute(&mut d.transact_mut(), "src", "data:image/png;base64,aGVsbG8=");
        let old = d.transact().encode_state_as_update_v1(&StateVector::default());
        std::fs::write(h.file("cu"), &old).unwrap();
        std::fs::create_dir_all(h.files.root().parent().unwrap()).unwrap();
        std::fs::write(h.files.root(), b"blocked").unwrap();
        let c = h.add_conn("cu", Kind::Uplink);
        let sv = d.transact().state_vector();
        let hash = files::hash_of(b"hello");
        img.insert_attribute(&mut d.transact_mut(), "file", hash.as_str());
        img.remove_attribute(&mut d.transact_mut(), &"src");
        let change = sync_msg(UPDATE, &d.transact().encode_state_as_update_v1(&sv));
        h.handle("cu", c, &change);
        h.save_all();
        assert_eq!(std::fs::read(h.file("cu")).unwrap(), old);
        assert_eq!(library::inline_images(&h.room("cu").doc).len(), 1);
        assert_eq!(h.status()["backupError"], true);
        std::fs::remove_file(h.files.root()).unwrap();
        h.handle("cu", c, &change);
        assert!(library::inline_images(&h.room("cu").doc).is_empty() && h.files.has(&hash));
    }

    #[test]
    fn pin_survives_denial_and_reconnect() {
        let mut a = hub("A");
        join(&mut a);
        let salt = "01".repeat(16);
        forged(&mut a, json!({"t":"hello","protocol":PROTOCOL,"lock":salt}));
        a.unlock("wrong");
        forged(&mut a, json!({"t":"denied"}));
        assert!(a.link.password.is_empty() && a.link.out.key.is_none());
        a.link_down();
        a.link_up(None);
        for hello in [json!({"t":"hello","protocol":PROTOCOL}), json!({"t":"hello","protocol":PROTOCOL,"lock":"bad"}), json!({"t":"hello","protocol":PROTOCOL,"lock":"02".repeat(16)})] {
            forged(&mut a, hello);
            assert!(!a.link.connected && a.link.pinned);
            assert_eq!(lock::hex(&a.link.salt), salt);
        }
        a.set_role(Role::None, "off");
        join(&mut a);
        forged(&mut a, json!({"t":"hello","protocol":PROTOCOL}));
        assert!(a.link.connected);
    }

    #[test]
    fn promotion_keeps_private_pages_out_and_meet_is_only_a_hint() {
        let mut h = opened("H", "");
        let mut a = joins("A", &mut h, "");
        let _ui = ui(&mut a, "shared");
        air(&mut h, &mut [&mut a], |_| false);
        a.link_down();
        let u = ui(&mut a, "private");
        typed(&mut a, "private", &u, "secret");
        a.lead();
        a.host_ctrl(7, json!({"t":"heirmeet","id":"1234567890abcdef","name":"X","term":100}));
        assert!(a.yield_to.is_none() && a.hint);
        a.host_ctrl(7, json!({"t":"open","room":"private"}));
        assert!(a.sessions[&7].rooms.is_empty());
        a.host_ctrl(7, json!({"t":"open","room":"shared"}));
        assert_eq!(a.sessions[&7].rooms.len(), 1);
        assert!(a.search_in("secret", true, None).is_empty());
    }

    #[test]
    fn old_inline_images_go_to_the_store() {
        let mut h = hub("CHU");
        let d = Doc::new();
        let f = d.get_or_insert_xml_fragment("content");
        {
            use yrs::{types::xml::{Xml, XmlFragment}, XmlElementPrelim};
            let mut t = d.transact_mut();
            f.push_back(&mut t, XmlElementPrelim::empty("image")).insert_attribute(&mut t, "src", "data:image/png;base64,aGVsbG8=");
        }
        std::fs::write(h.file("cu"), d.transact().encode_state_as_update_v1(&StateVector::default())).unwrap();
        let _u = ui(&mut h, "cu");
        assert!(h.files.has(&files::hash_of(b"hello")));
    }
}
