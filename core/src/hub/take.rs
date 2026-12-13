//! Lưu phòng trên máy khách. Chỉ giữ một trang hoặc một lượt xin tệp nền mỗi lần.
use super::*;
use std::{collections::VecDeque, fs, io, path::Path};

// Không ghi nguồn vào Yjs hay gửi nó trong danh mục của chủ phòng.
pub(super) type Origins = HashMap<String, (String, String)>;

// Trên Windows hai cách viết hoa có thể mở đúng cùng một tệp .ydoc.
pub(super) fn key(id: &str) -> String {
    if cfg!(windows) { id.to_ascii_lowercase() } else { id.into() }
}

pub(super) fn read(dir: &Path) -> io::Result<Origins> {
    match fs::read(dir.join(".app/nguon.json")) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(e) => Err(e),
    }
}

#[derive(Default)]
pub(super) struct Batch {
    pages: VecDeque<String>,
    total: usize,
    files: HashMap<String, u64>,
    done: usize,
    fetching: Option<(String, bool)>,
    state: &'static str,
    since: Option<Instant>,
}

impl Batch {
    pub(super) fn current(&self) -> Option<&str> { self.pages.front().map(String::as_str) }
    pub(super) fn status(&self, listed: bool, marked: bool) -> Value {
        json!({"listed": listed, "marked": marked, "state": self.state,
            "pages": self.total - self.pages.len(), "total": self.total,
            "files": self.done, "count": self.done + self.files.len()})
    }
}

impl Hub {
    pub(super) fn write_origins(&mut self) {
        let dir = self.dir.join(".app");
        let tmp = dir.join("nguon.tmp");
        let save = || -> io::Result<()> {
            fs::create_dir_all(&dir)?;
            fs::write(&tmp, serde_json::to_vec(&self.origins)?)?;
            fs::rename(&tmp, dir.join("nguon.json"))
        };
        self.origin_error = match save() {
            Ok(()) => false,
            Err(e) => { crate::log!("Không lưu được nguồn trang: {e}"); true }
        };
    }

    pub(super) fn foreign(&self, id: &str) -> bool {
        self.origins.get(&key(id)).is_some_and(|(room, _)| *room != self.crew.room)
    }

    pub(super) fn note_origin(&mut self, id: &str) {
        if id.starts_with('_') || self.crew.room.is_empty() || self.origins.contains_key(&key(id)) { return }
        let name = if self.crew.host.name.is_empty() { self.peer_name.clone().unwrap_or_default() } else { self.room_name() };
        self.origins.insert(key(id), (self.crew.room.clone(), name));
        self.write_origins();
    }

    pub(super) fn receive_list(&mut self, docs: &[Value]) {
        self.link.docs = docs.to_vec();
        if !std::mem::replace(&mut self.link.listed, true) {
            self.begin_batch(false);
        }
    }

    pub fn start_batch(&mut self) {
        if !self.link.connected || !self.link.listed || self.link.take.state == "run" { return }
        self.stop_batch();
        self.begin_batch(true);
    }

    fn begin_batch(&mut self, all: bool) {
        if self.crew.room.is_empty() { return }
        let mut seen = HashSet::new();
        let mut pages = VecDeque::new();
        for d in &self.link.docs {
            let Some(id) = d["id"].as_str().filter(|s| valid_id(s) && !s.starts_with('_')) else { continue };
            if !seen.insert(key(id)) { continue }
            if all || (self.origins.contains_key(&key(id)) && !self.foreign(id) && self.file(id).is_file()) {
                pages.push_back(id.to_string());
            }
        }
        if !all && pages.is_empty() { return }
        self.link.take = Batch { total: pages.len(), pages, state: if all { "run" } else { "merge" }, ..Batch::default() };
        if self.origin_error { self.write_origins() }
    }

    pub fn stop_batch(&mut self) {
        let b = std::mem::take(&mut self.link.take);
        if let Some((ref hash, true)) = b.fetching {
            if self.files.background(hash) == Some(true) { self.stop_file(hash) }
        }
        if let Some(id) = b.current() { self.close_if_unused(id) }
    }

    fn batch_error(&mut self, state: &'static str) {
        self.stop_batch();
        self.link.take.state = state;
    }

    pub(super) fn batch_tick(&mut self, n: u64) {
        let all = self.link.take.state == "run";
        if !self.link.connected || !(all || self.link.take.state == "merge") { return }
        if self.origin_error { return self.batch_error("disk") }
        if let Some(id) = self.link.take.current().map(String::from) {
            // Một danh mục từ xa không được phép tự kéo lên trang riêng cùng mã.
            let conflict = self.foreign(&id) || self.link.private.contains(&id)
                || (!self.shared(&id) && !self.origins.contains_key(&key(&id))
                    && (self.file(&id).try_exists().unwrap_or(true) || self.rooms.keys().any(|k| k.eq_ignore_ascii_case(&id))));
            if conflict || self.link.clash.contains(&id) || !self.at_host(&id) {
                if all { return self.batch_error("conflict") }
                self.link.take.pages.pop_front();
                self.link.take.since = None;
                self.close_if_unused(&id);
                return
            }
            if self.inbox.progress().is_some() || self.link.out.progress.is_some() {
                self.link.take.since = None;
                return
            }
            if self.link.take.since.get_or_insert_with(Instant::now).elapsed() > Duration::from_secs(60) {
                return self.batch_error("error")
            }
            let Some(c) = self.uplink_of(&id) else {
                if !self.link.out.is_empty() { return }
                if !self.link.opening.contains_key(&room_hash(&id)) || n.is_multiple_of(5) { self.uplink_open(&id) }
                return
            };
            let r = &self.rooms[&id];
            let conn = &r.conns[&c];
            if !conn.synced || !conn.confirmed || self.link.out.queued(self.link.sid, r.hash)
                || r.doc.transact().state_vector() == StateVector::default() || r.doc.transact().store().pending_update().is_some() {
                return
            }
            self.save(&id);
            let r = &self.rooms[&id];
            if r.dirty || !r.savable || !self.file(&id).is_file() { return self.batch_error("disk") }
            if all {
                for f in library::info_of(&r.doc).files { self.link.take.files.insert(f.hash, f.size); }
                self.link.cached.remove(&id);
            }
            self.link.take.pages.pop_front();
            self.link.take.since = None;
            self.close_if_unused(&id);
            return
        }
        if let Some((hash, _)) = &self.link.take.fetching {
            if !self.files.has(hash) {
                if self.files.background(hash).is_some() { return }
                return self.batch_error(if self.files.write_failed { "disk" } else { "error" })
            }
            self.link.take.files.remove(hash);
            self.link.take.done += 1;
            self.link.take.fetching = None;
        }
        while let Some((hash, &size)) = self.link.take.files.iter().next() {
            let hash = hash.clone();
            if !self.files.has(&hash) {
                let own = self.files.background(&hash).is_none();
                if own && self.files.want(&hash, size, false, true).is_err() { return self.batch_error("error") }
                self.link.take.fetching = Some((hash, own));
                return
            }
            self.link.take.files.remove(&hash);
            self.link.take.done += 1;
        }
        self.link.take.state = if all { "done" } else { "" };
    }
}
