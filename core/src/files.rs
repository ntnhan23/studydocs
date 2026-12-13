//! Kho tệp đính kèm (ảnh, PDF...): mỗi tệp một file trong `.app/tep/`, tên là sha256 của nội dung, nên
//! cùng nội dung thì chỉ có một bản và nhận xong là kiểm được ngay có đúng không.
//!   <mã>      tệp đã đủ            <mã>.do   tệp đang tải dở: nội dung, rồi tới bảng đánh dấu mẩu đã có (mỗi mẩu 1 bit)
//!   <mã>.chu  chữ của từng trang PDF, để tìm kiếm
//! Cách truyền: bên cần tệp xin từng mẩu (`fileget`), nhận được mẩu này mới xin mẩu kế, nên không bao giờ dồn
//! hàng trên sóng và đứt ở đâu thì xin tiếp từ đó. Mẩu đi trong phòng FILES: [mã 32 byte][cỡ tệp u32][vị trí u32][dữ liệu].
//! Khách xin chủ phòng; chủ phòng chưa có thì hỏi (`filewho`) các khách, khách nào có thì đáp `filehave`.
//! Phải khớp với `src/client/files.js`.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

pub const PIECE: u64 = 12 * 1024;
pub const MAX: u64 = 64 << 20;
pub const HEAD: usize = 40;
const WINDOW: usize = 3; // số mẩu xin trước: một mẩu đang chờ gửi bù thì hai mẩu kia vẫn chạy
const COLD: Duration = Duration::from_secs(4); // xin mà chừng này chưa thấy gì thì cho tệp khác chen vào
const AGAIN: Duration = Duration::from_secs(8); // coi như mẩu đã rơi, xin lại
const BUSY_WAIT: Duration = AGAIN.saturating_mul(3); // giữ yêu cầu ít nhất bằng thời gian bên nhận chờ khi sóng bận
const RELAY: Duration = Duration::from_secs(60); // khách thôi xin chừng này thì chủ phòng thôi đi tìm hộ
const MONTH: Duration = Duration::from_secs(30 * 24 * 3600);
const TOTAL: u64 = 512 << 20;
const PER_PEER: u64 = 128 << 20;
const STALE: Duration = Duration::from_secs(3600);
const MOST: usize = 2000; // số tệp chờ tải tối đa

pub fn valid(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}
pub fn hash_of(bytes: &[u8]) -> String {
    crate::lock::hex(&Sha256::digest(bytes))
}
fn pieces(size: u64) -> u64 {
    size.div_ceil(PIECE)
}
fn piece_len(size: u64, at: u64) -> u64 {
    PIECE.min(size - at)
}

/// Đo tốc độ thật trong 8 giây gần nhất
#[derive(Default)]
struct Meter {
    from: Option<Instant>,
    recent: VecDeque<(Instant, u64)>,
    last: Option<u64>, // byte/giây, giữ lại để ước tính lần sau
}
impl Meter {
    /// Bắt đầu đo một lượt mới; đang đo dở thì thôi (false)
    fn start(&mut self, now: Instant) -> bool {
        let last = self.recent.back().map(|r| r.0).or(self.from);
        let fresh = last.is_none_or(|t| now - t > AGAIN);
        if fresh {
            self.recent.clear();
            self.from = Some(now);
        }
        fresh
    }
    fn add(&mut self, now: Instant, bytes: u64) {
        while self.recent.front().is_some_and(|(t, _)| now - *t > AGAIN) {
            self.from = self.recent.pop_front().map(|(t, _)| t);
        }
        self.recent.push_back((now, bytes));
        let secs = self.from.map_or(0.0, |f| (now - f).as_secs_f64());
        if secs > 0.02 {
            self.last = Some((self.recent.iter().map(|r| r.1).sum::<u64>() as f64 / secs) as u64);
        }
    }
}

struct Part {
    have: Vec<u8>, // 1 bit mỗi mẩu
    got: u64,
}
impl Part {
    fn has(&self, n: u64) -> bool {
        self.have[(n / 8) as usize] & (1 << (n % 8)) != 0
    }
}
struct Want {
    size: u64,
    now: bool,      // người dùng đang nhìn: đi trước
    stopped: bool,  // người dùng bấm dừng
    mine: bool,     // máy này cần (khác với đi tìm hộ một khách)
    part: Part,
    asked: Vec<(u64, Instant)>, // vị trí các mẩu đã xin mà chưa tới
    tried: Option<Instant>,
    rx: Option<Instant>, // lần cuối nhận được mẩu
    src: Vec<u16>,       // các khách nói là có tệp này (chỉ chủ phòng dùng)
    who: Option<Instant>,
    who_gap: Duration,
    relay: Option<Instant>, // lần cuối một khách hỏi tệp này
    bad: u8,
    absent: bool,
    timeouts: u8,
    auto: bool,
    since: Instant,
    requester: Option<u64>,
    limit: u64,
}
impl Want {
    fn idle(&self) -> bool {
        self.stopped && !self.relayed()
    }
    fn relayed(&self) -> bool {
        self.relay.is_some_and(|t| t.elapsed() < RELAY)
    }
    fn missing(&self, skip: usize) -> Option<u64> {
        (0..pieces(self.size)).filter(|n| !self.part.has(*n) && !self.asked.iter().any(|a| a.0 == n * PIECE)).nth(skip).map(|n| n * PIECE)
    }
}
pub struct Page {
    pub text: String,
    pub plain: String, // đã bỏ dấu, để lọc nhanh
}
type Pages = Arc<Vec<Page>>;
type Reservations = HashMap<String, (u64, Vec<u64>)>;

pub struct Files {
    pub damaged: HashSet<String>,
    root: PathBuf,
    wants: HashMap<String, Want>,
    retry: HashMap<String, Instant>,
    // Giữ cả phần đã hoàn tất trong hạn mức, kể cả sau khi khởi động lại.
    reserved: Reservations,
    quota_unreadable: bool,
    peers: HashMap<u16, u64>,
    paused: HashMap<String, (u64, u64)>,
    serve: VecDeque<(u16, String, u64, Instant)>, // ai đang chờ mẩu nào
    crowd: HashMap<String, HashMap<u16, Instant>>, // ai vừa xin tệp nào: từ hai máy trở lên thì phát chung một lần
    pages: HashMap<String, Option<Pages>>,
    down: Meter,
    up: Meter,
    pub write_failed: bool,
    pub air: Option<Instant>, // lần cuối có mẩu tệp trên sóng
}

impl Files {
    fn reservations(root: &Path) -> io::Result<Reservations> {
        let mut reserved = HashMap::new();
        let entries = match std::fs::read_dir(root) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(reserved),
            result => result?,
        };
        for e in entries {
            let e = e?;
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(h) = name.strip_suffix(".do").filter(|h| valid(h)) {
                reserved.entry(h.into()).or_insert((e.metadata()?.len(), vec![0]));
            }
            if let Some(h) = name.strip_suffix(".quota").filter(|h| valid(h)) {
                let record = serde_json::from_slice(&std::fs::read(e.path())?)?;
                reserved.insert(h.into(), record);
            }
            // Kho cũ ghi mã băm máy gửi trong .nguon. Bản ghi .quota mới luôn được ưu tiên.
            if let Some(h) = name.strip_suffix(".nguon").filter(|h| valid(h)) {
                if root.join(format!("{h}.quota")).try_exists()? { continue }
                let owner = std::fs::read_to_string(e.path())?;
                let peer = owner.get(..16).and_then(|v| u64::from_str_radix(v, 16).ok()).unwrap_or(0);
                for path in [root.join(format!("{h}.do")), root.join(h)] {
                    if path.try_exists()? {
                        reserved.insert(h.into(), (path.metadata()?.len(), vec![peer]));
                        break;
                    }
                }
            }
        }
        Ok(reserved)
    }
    pub fn new(data: &Path) -> Self {
        let root = data.join(".app").join("tep");
        let result = Self::reservations(&root);
        let quota_unreadable = result.is_err();
        if let Err(e) = &result { crate::log!("Không đọc được hạn mức tệp: {e}") }
        let reserved = result.unwrap_or_default();
        Self {
            damaged: HashSet::new(), quota_unreadable,
            root, reserved, retry: HashMap::new(), peers: HashMap::new(), paused: HashMap::new(),
            wants: HashMap::new(),
            serve: VecDeque::new(),
            crowd: HashMap::new(),
            pages: HashMap::new(),
            down: Meter::default(),
            up: Meter::default(),
            write_failed: quota_unreadable,
            air: None,
        }
    }
    /// Nơi để tệp; None nếu mã không hợp lệ (mã đi thẳng vào đường dẫn nên phải kiểm)
    pub fn path(&self, hash: &str) -> Option<PathBuf> {
        valid(hash).then(|| self.root.join(hash))
    }
    pub fn root(&self) -> PathBuf {
        self.root.clone()
    }
    pub fn size(&self, hash: &str) -> Option<u64> {
        if self.damaged.contains(hash) { return None }
        std::fs::metadata(self.path(hash)?).ok().filter(|m| m.is_file() && (1..=MAX).contains(&m.len())).map(|m| m.len())
    }
    pub fn has(&self, hash: &str) -> bool {
        self.size(hash).is_some()
    }
    fn partial(&self, hash: &str) -> PathBuf {
        self.root.join(format!("{hash}.do"))
    }
    // Đổi mã phiên trên cùng đường Bluetooth không làm mới hạn mức.
    pub fn peer(&mut self, sid: u16, address: &str) {
        self.peers.entry(sid).or_insert_with(|| {
            let digest = Sha256::digest(address.as_bytes());
            u64::from_be_bytes(digest[..8].try_into().unwrap())
        });
    }
    fn owner(&self, sid: u16) -> u64 { self.peers.get(&sid).copied().unwrap_or(sid.into()) }
    fn reserve(&mut self, hash: &str, from: u16) -> io::Result<()> {
        if self.quota_unreadable {
            self.reserved = Self::reservations(&self.root)?;
            self.quota_unreadable = false;
        }
        let w = &self.wants[hash];
        let size = w.size + w.part.have.len() as u64;
        let from = self.owner(from);
        let mut peers = vec![from];
        if let Some(p) = w.requester.filter(|p| *p != from) { peers.push(p) }
        let record = (size, peers);
        if self.reserved.get(hash) == Some(&record) { return Ok(()) }
        let used = |peer: Option<u64>| self.reserved.iter()
            .filter(|(h, (_, ids))| *h != hash && peer.is_none_or(|p| ids.contains(&p)))
            .map(|(_, (n, _))| (*n).max(4096)).fold(0u64, u64::saturating_add);
        if (self.reserved.len() >= MOST && !self.reserved.contains_key(hash)) || used(None).saturating_add(size.max(4096)) > TOTAL
            || record.1.iter().any(|p| used(Some(*p)).saturating_add(size.max(4096)) > PER_PEER) {
            return Err(io::Error::other("Đã hết chỗ dành cho tệp nhận qua Bluetooth"));
        }
        put(&self.root, &format!("{hash}.quota"), json!(record).to_string().as_bytes())?;
        self.reserved.insert(hash.into(), record);
        Ok(())
    }
    fn release(&mut self, hash: &str) {
        if self.partial(hash).try_exists().unwrap_or(true) || self.root.join(hash).try_exists().unwrap_or(true) { return }
        let _ = std::fs::remove_file(self.root.join(format!("{hash}.quota")));
        let _ = std::fs::remove_file(self.root.join(format!("{hash}.nguon")));
        self.reserved.remove(hash);
        self.paused.remove(hash);
    }
    pub fn expire(&mut self) {
        for hash in self.reserved.keys().cloned().collect::<Vec<_>>() {
            if self.wants.get(&hash).is_some_and(|w| !w.idle() && w.rx.is_some_and(|t| t.elapsed() < STALE)) { continue }
            let path = self.partial(&hash);
            if path.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age > STALE))
                && std::fs::remove_file(path).is_ok() {
                self.wants.remove(&hash);
            }
            self.release(&hash);
        }
    }
    pub fn serving(&self) -> bool { !self.serve.is_empty() }
    pub fn reconcile(&mut self, refs: &HashMap<String, u64>) {
        self.serve.retain(|s| refs.contains_key(&s.1));
        self.crowd.retain(|h, _| refs.contains_key(h));
        self.retry.retain(|h, until| refs.contains_key(h) && *until > Instant::now());
        self.wants.retain(|h, w| (w.mine && !w.auto) || refs.contains_key(h));
    }
    /// Máy này vừa có thêm một tệp bằng đường khác (người dùng chèn): thôi tải
    pub fn stored(&mut self, hash: &str) {
        self.damaged.remove(hash);
        self.write_failed = false;
        let paused = self.paused.remove(hash).is_some();
        if self.wants.remove(hash).is_some() || paused {
            let _ = std::fs::remove_file(self.partial(hash));
        }
    }

    // ---------------------------------------------------------------- tải về
    /// Cần tệp này. `mine` = máy này cần, không thì là tìm hộ khách.
    pub fn want(&mut self, hash: &str, size: u64, now: bool, mine: bool) -> Result<(), &'static str> {
        if !valid(hash) { return Err("Mã tệp không hợp lệ") }
        if size == 0 || size > MAX { return Err("Tệp rỗng hoặc lớn quá 64 MB") }
        if self.has(hash) { return Ok(()) }
        if !self.wants.contains_key(hash) {
            if self.wants.len() >= MOST && mine {
                if let Some(h) = self.wants.iter().find(|(_, w)| w.idle() || ((w.auto || !w.mine) && w.rx.is_none())).map(|(h, _)| h.clone()) { self.wants.remove(&h); }
            }
            if self.wants.len() >= MOST { return Err("Đang chờ quá nhiều tệp") }
            let part = self.load_part(hash, size);
            let w = Want { size, now: false, stopped: false, mine: false, part, asked: vec![], tried: None, rx: None, src: vec![], who: None, who_gap: Duration::from_secs(5), relay: None, bad: 0, absent: false, timeouts: 0, auto: false, since: Instant::now(), requester: None, limit: MAX };
            self.wants.insert(hash.into(), w);
        }
        self.paused.remove(hash);
        let w = self.wants.get_mut(hash).unwrap();
        if mine {
            w.auto = false;
            w.limit = MAX;
            if w.stopped || (now && w.rx.is_none()) {
                // bấm tải lại: thử ngay, đừng chờ tới lượt
                (w.tried, w.who, w.who_gap) = (None, None, Duration::from_secs(5));
                w.asked.clear();
            }
            (w.mine, w.stopped, w.now, w.bad) = (true, false, w.now || now, 0);
        } else {
            w.relay = Some(Instant::now());
        }
        Ok(())
    }
    pub fn request(&mut self, hash: &str, size: u64, now: bool, limit: u64) -> Result<(), &'static str> {
        self.want(hash, size, now, true)?;
        if let Some(w) = self.wants.get_mut(hash) {
            if !w.now { w.limit = limit.min(MAX) }
        }
        Ok(())
    }
    /// Chủ phòng tự giữ đủ mọi tệp mà tài liệu của nó nhắc tới
    pub fn keep(&mut self, hash: &str, size: u64) {
        if self.paused.contains_key(hash) || self.wants.len() >= MOST - 1 || self.retry.contains_key(hash) || self.wants.contains_key(hash) { return }
        if self.want(hash, size, false, true).is_ok() {
            if let Some(w) = self.wants.get_mut(hash) { w.auto = true; if size < 200 * 1024 { w.limit = 200 * 1024 - 1 } }
        }
    }
    /// Dừng tải. Trả về lệnh báo bên gửi bỏ các mẩu đã xin: (khách đang giữ tệp hoặc 0 = chủ phòng, lệnh)
    pub fn stop(&mut self, hash: &str) -> Option<(u16, Value)> {
        let w = self.wants.get_mut(hash)?;
        (w.stopped, w.now) = (true, false);
        if !w.idle() { w.mine = false; return None }
        let to = w.src.first().copied().unwrap_or(0);
        if self.paused.len() < MOST { self.paused.insert(hash.into(), (w.part.got, w.size)); }
        self.wants.remove(hash);
        self.retry.insert(hash.into(), Instant::now() + STALE);
        Some((to, json!({"t": "filestop", "f": hash})))
    }
    pub fn unask(&mut self, sid: u16, m: &Value) {
        self.serve.retain(|s| s.0 != sid || m["f"] != s.1);
    }
    pub fn background(&self, hash: &str) -> Option<bool> {
        self.wants.get(hash).filter(|w| !w.stopped).map(|w| !w.now)
    }
    /// Đang chờ tệp nào không (để biết có nên nghe các mẩu phát chung)
    pub fn wanting(&self) -> bool {
        self.wants.values().any(|w| !w.idle())
    }
    fn load_part(&self, hash: &str, size: u64) -> Part {
        let map = pieces(size).div_ceil(8) as usize;
        let mut have = vec![0; map];
        let read = || -> io::Result<Vec<u8>> {
            let mut f = std::fs::File::open(self.partial(hash))?;
            if f.metadata()?.len() != size + map as u64 { return Err(io::ErrorKind::InvalidData.into()) }
            f.seek(SeekFrom::Start(size))?;
            let mut b = vec![0; map];
            f.read_exact(&mut b)?;
            Ok(b)
        };
        if let Ok(b) = read() { have = b }
        let mut p = Part { have, got: 0 };
        if (0..pieces(size)).all(|n| p.has(n)) { p.have[0] &= !1 } // đủ mẩu mà lần trước chưa kịp kiểm mã: xin lại một mẩu để chốt
        p.got = (0..pieces(size)).filter(|n| p.has(*n)).map(|n| piece_len(size, n * PIECE)).sum();
        p
    }
    fn write_piece(&mut self, hash: &str, at: u64, data: &[u8]) -> io::Result<bool> {
        std::fs::create_dir_all(&self.root)?;
        let path = self.partial(hash);
        let w = self.wants.get_mut(hash).ok_or(io::ErrorKind::NotFound)?;
        let total = w.size + w.part.have.len() as u64;
        let mut f = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(&path)?;
        if f.metadata()?.len() != total { // file mới, hoặc file dở của lần trước không khớp
            f.set_len(0)?;
            f.set_len(total)?;
            w.part = Part { have: vec![0; w.part.have.len()], got: 0 };
        }
        f.seek(SeekFrom::Start(at))?;
        f.write_all(data)?;
        let n = at / PIECE;
        let byte = &mut w.part.have[(n / 8) as usize];
        let next = *byte | (1 << (n % 8));
        f.seek(SeekFrom::Start(w.size + n / 8))?;
        f.write_all(&[next])?;
        *byte = next;
        w.part.got += data.len() as u64;
        Ok(w.part.got == w.size)
    }
    /// Đủ mẩu: kiểm mã rồi mới đổi tên. false = nội dung sai, phải tải lại từ đầu.
    fn finish(&mut self, hash: &str) -> io::Result<bool> {
        let (path, size) = (self.partial(hash), self.wants[hash].size);
        let mut f = std::fs::OpenOptions::new().read(true).write(true).open(&path)?;
        let mut b = vec![0; size as usize];
        f.read_exact(&mut b)?;
        if hash_of(&b) != hash {
            drop(f);
            std::fs::remove_file(&path)?;
            return Ok(false);
        }
        f.set_len(size)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&path, self.root.join(hash))?;
        Ok(true)
    }
    /// Một mẩu vừa tới. Trả mã tệp nếu nhờ nó mà tệp đã đủ.
    pub fn on_piece(&mut self, from: u16, msg: &[u8]) -> Option<String> {
        let (head, data) = msg.split_first_chunk::<HEAD>()?;
        let hash = crate::lock::hex(&head[..32]);
        let num = |i: usize| u32::from_be_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]) as u64;
        let (size, at, now) = (num(32), num(36), Instant::now());
        let w = self.wants.get_mut(&hash)?;
        if w.idle() || size == 0 || size > MAX || at % PIECE != 0 || at >= size || data.len() as u64 != piece_len(size, at) { return None }
        if w.src.first().copied().unwrap_or(0) != from || !w.asked.iter().any(|a| a.0 == at) { return None }
        if size > w.limit {
            w.size = size;
            w.part = Part { have: vec![0; pieces(size).div_ceil(8) as usize], got: 0 };
            w.stopped = true;
            w.asked.clear();
            w.relay = None;
            self.retry.insert(hash.clone(), now + STALE);
            return None;
        }
        w.absent = false;
        w.timeouts = 0;
        if w.size != size {
            (w.size, w.part) = (size, Part { have: vec![0; pieces(size).div_ceil(8) as usize], got: 0 });
            w.asked.clear();
        }
        w.asked.retain(|a| a.0 != at);
        w.rx = Some(now);
        self.air = Some(now);
        if w.part.has(at / PIECE) { return None }
        self.down.add(now, data.len() as u64);
        let done = match self.reserve(&hash, from).and_then(|_| self.write_piece(&hash, at, data)) {
            Ok(false) => return None,
            Ok(true) => self.finish(&hash),
            Err(e) => Err(e),
        };
        match done {
            Ok(true) => {
                self.wants.remove(&hash);
                self.damaged.remove(&hash);
                self.write_failed = false;
                return Some(hash);
            }
            Ok(false) => {
                self.release(&hash);
                crate::log!("Tệp {hash} tải về sai mã, tải lại từ đầu");
                let w = self.wants.get_mut(&hash)?;
                w.part = Part { have: vec![0; w.part.have.len()], got: 0 };
                w.bad += 1;
                w.asked.clear();
                w.tried = None;
                if !w.src.is_empty() { w.src.remove(0); }
                if w.bad >= 3 { (w.stopped, w.relay) = (true, None) } // nguồn hỏng: đừng tải mãi
            }
            Err(e) => {
                self.write_failed = true;
                crate::log!("Không ghi được tệp {hash}: {e}");
                let part = self.load_part(&hash, size);
                let w = self.wants.get_mut(&hash)?;
                w.part = part;
                (w.stopped, w.relay) = (true, None);
            }
        }
        None
    }

    /// Các lệnh cần gửi lúc này: (máy nhận, lệnh). `guests` = các khách trong phòng khi làm chủ phòng; None = đang làm khách.
    /// Tệp đang chảy thì giữ đủ mẩu xin trước; tệp chưa ai trả lời chỉ được thăm dò vài cái một lúc để không chặn tệp khác.
    pub fn asks(&mut self, guests: Option<&[u16]>) -> Vec<(u16, Value)> {
        self.ask_neighbors(guests, false)
    }
    pub fn ask_neighbors(&mut self, guests: Option<&[u16]>, uplink: bool) -> Vec<(u16, Value)> {
        let (now, mut out, mut who) = (Instant::now(), vec![], vec![]);
        let recent = |t: Option<Instant>| t.is_some_and(|t| now - t < COLD);
        let patience = if recent(self.air) { BUSY_WAIT } else { AGAIN }; // sóng đang bận chở tệp: mẩu còn xếp hàng chứ chưa rơi
        self.wants.retain(|h, w| {
            if w.relayed() { return true }
            if !w.mine { return false }
            if (w.auto && w.stopped) || now - w.rx.unwrap_or(w.since) > RELAY * 3 {
                self.retry.insert(h.clone(), now + RELAY * 5);
                return false;
            }
            !w.stopped || now - w.rx.unwrap_or(w.since) < RELAY
        });
        let mut order: Vec<String> = self.wants.iter().filter(|(_, w)| !w.idle()).map(|(h, _)| h.clone()).collect();
        order.sort_by_key(|h| { let w = &self.wants[h]; (!w.now, w.size, h.clone()) }); // nhỏ trước: ảnh không phải chờ PDF
        for h in &order {
            let w = self.wants.get_mut(h).unwrap();
            if !recent(w.rx) && w.asked.iter().any(|a| now - a.1 > patience) {
                w.asked.clear();
                w.timeouts += 1;
                if w.timeouts >= 2 {
                    w.timeouts = 0;
                    w.part.have.fill(0);
                    w.part.got = 0;
                    let _ = std::fs::remove_file(self.root.join(format!("{h}.do")));
                }
                if !w.src.is_empty() { w.src.remove(0); } // máy này im: thử máy khác
            }
            let Some(g) = guests else { continue };
            if w.src.first().is_some_and(|s| !g.contains(s)) { w.asked.clear() }
            w.src.retain(|s| g.contains(s));
            if w.src.is_empty() && !g.is_empty() && who.len() < 16 && w.who.is_none_or(|t| now - t > w.who_gap) {
                (w.who, w.who_gap) = (Some(now), (w.who_gap * 2).min(Duration::from_secs(60)));
                who.push(h.clone());
            }
        }
        if !who.is_empty() { out.extend(guests.into_iter().flatten().map(|g| (*g, json!({"t": "filewho", "f": who})))) }
        let mut ask = |w: &mut Want, h: &str, meter: &mut Meter| {
            let Some(to) = (if guests.is_some() { w.src.first().copied().or_else(|| (uplink && (!w.auto || w.relayed())).then_some(0)) } else { Some(0) }) else { return false };
            let free = WINDOW.saturating_sub(w.asked.len());
            let at: Vec<u64> = (0..free).map_while(|i| w.missing(i)).collect();
            if !at.is_empty() {
                w.absent = false;
                w.asked.extend(at.iter().map(|a| (*a, now)));
                meter.start(now);
                out.push((to, json!({"t": "fileget", "f": h, "s": w.size, "a": at})));
            }
            true
        };
        let mut hot = order.len();
        for (i, h) in order.iter().enumerate() {
            let w = self.wants.get_mut(h).unwrap();
            if recent(w.rx) && ask(w, h, &mut self.down) && w.missing(0).is_some() {
                hot = i; // còn mẩu để xin thì tệp sau phải đợi
                break;
            }
        }
        let quiet = |w: &Want| !recent(w.rx);
        let mut room = if hot < order.len() { 1usize } else { 3 }.saturating_sub(self.wants.values().filter(|w| quiet(w) && !w.absent && !w.asked.is_empty()).count());
        let mut probe: Vec<&String> = order[..hot].iter().filter(|h| { let w = &self.wants[*h]; quiet(w) && w.asked.is_empty() && w.tried.is_none_or(|t| now - t > AGAIN) }).collect();
        probe.sort_by_key(|h| self.wants[*h].tried); // chưa thử bao giờ thì trước
        for h in probe {
            if room == 0 { break }
            let w = self.wants.get_mut(h).unwrap();
            if ask(w, h, &mut self.down) { (w.tried, room) = (Some(now), room - 1) }
        }
        out
    }
    /// Máy được xin nói chưa có tệp này
    pub fn absent(&mut self, m: &Value) {
        if let Some(w) = m["f"].as_str().and_then(|h| self.wants.get_mut(h)).filter(|w| w.rx.is_none_or(|t| t.elapsed() > COLD)) { w.absent = true }
    }
    /// Khách `sid` nói đang có các tệp này
    pub fn source(&mut self, sid: u16, m: &Value) {
        for h in m["f"].as_array().into_iter().flatten().take(32).filter_map(|h| h.as_str()) {
            if let Some(w) = self.wants.get_mut(h).filter(|w| !w.src.contains(&sid)) {
                if w.src.is_empty() { w.asked.clear() }
                w.src.push(sid);
                if w.asked.is_empty() { w.tried = None }
            }
        }
    }
    /// Trả lời `filewho`
    pub fn known(&self, m: &Value, refs: &HashMap<String, u64>) -> Option<Value> {
        let have: Vec<&str> = m["f"].as_array()?.iter().take(32).filter_map(|h| h.as_str()).filter(|h| refs.contains_key(*h) && self.has(h)).collect();
        (!have.is_empty()).then(|| json!({"t": "filehave", "f": have}))
    }

    // ---------------------------------------------------------------- gửi đi
    /// Máy `sid` xin các mẩu. Chủ phòng chưa có tệp thì đi tìm hộ. Trả về lời đáp "chưa có" nếu cần.
    pub fn asked(&mut self, sid: u16, m: &Value, host: bool) -> Option<Value> {
        let (h, now) = (m["f"].as_str().filter(|h| valid(h))?, Instant::now());
        let offsets = m["a"].as_array()?;
        let bound = self.size(h).or_else(|| m["s"].as_u64())?;
        if bound > MAX || !offsets.iter().take(8).filter_map(Value::as_u64).any(|at| at < bound && at % PIECE == 0) { return None }
        let (size, no) = match self.size(h) {
            Some(s) => (s, None),
            None => {
                let no = Some(json!({"t": "fileno", "f": h}));
                if !host || self.want(h, m["s"].as_u64().unwrap_or(0), false, false).is_err() { return no }
                let owner = self.owner(sid);
                let w = self.wants.get_mut(h)?;
                w.requester.get_or_insert(owner);
                (w.size, no.filter(|_| w.part.got == 0))
            }
        };
        self.crowd.entry(h.into()).or_default().insert(sid, now);
        for at in offsets.iter().take(8).filter_map(|a| a.as_u64()) {
            if at % PIECE != 0 || at >= size || self.serve.iter().filter(|s| s.0 == sid).count() >= 64 { continue }
            match self.serve.iter_mut().find(|s| s.0 == sid && s.1 == h && s.2 == at) {
                Some(s) => s.3 = now,
                None => self.serve.push_back((sid, h.into(), at, now)), // chưa có mẩu này thì nhận được là chuyền ngay
            }
        }
        no
    }
    fn read_piece(&self, hash: &str, at: u64) -> Option<(u64, Vec<u8>)> {
        let (path, size) = match self.size(hash) {
            Some(s) => (self.path(hash)?, s),
            // đang tải dở mà có đúng mẩu này thì chuyền tiếp luôn, máy nhận tự kiểm mã cả tệp
            None => self.wants.get(hash).filter(|w| at < w.size && w.part.has(at / PIECE)).map(|w| (self.partial(hash), w.size))?,
        };
        if at >= size { return None }
        let mut f = std::fs::File::open(path).ok()?;
        f.seek(SeekFrom::Start(at)).ok()?;
        let mut b = vec![0; piece_len(size, at) as usize];
        f.read_exact(&mut b).ok()?;
        Some((size, b))
    }
    /// Mẩu kế tiếp để phát: (máy nhận hoặc BROADCAST, thông điệp)
    pub fn next_piece(&mut self, host: bool) -> Option<(u16, Vec<u8>)> {
        let now = Instant::now();
        self.serve.retain(|s| now - s.3 < BUSY_WAIT);
        for i in 0..self.serve.len() {
            let (sid, hash, at, _) = self.serve[i].clone();
            if host != (sid != 0) { continue }
            let Some((size, data)) = self.read_piece(&hash, at) else { continue };
            let crowd = self.crowd.get(&hash).map_or(0, |c| c.values().filter(|t| now - **t < AGAIN * 2).count());
            let all = host && crowd > 1;
            self.serve.retain(|s| !(s.1 == hash && s.2 == at && ((all && s.0 != 0) || s.0 == sid)));
            if !self.up.start(now) { self.up.add(now, data.len() as u64) } // lượt lấy mẩu sau = mẩu trước đã phát xong
            let mut m = crate::lock::unhex(&hash)?;
            m.extend_from_slice(&(size as u32).to_be_bytes());
            m.extend_from_slice(&(at as u32).to_be_bytes());
            m.extend_from_slice(&data);
            return Some((if all { crate::wire::BROADCAST } else { sid }, m));
        }
        None
    }
    /// Máy `sid` đã rời
    pub fn forget(&mut self, sid: u16) {
        self.peers.remove(&sid);
        self.serve.retain(|s| s.0 != sid);
        self.crowd.values_mut().for_each(|c| { c.remove(&sid); });
        self.crowd.retain(|_, c| !c.is_empty());
        self.wants.values_mut().for_each(|w| { if w.src.first() == Some(&sid) { w.asked.clear() } w.src.retain(|s| *s != sid) });
    }
    /// Mất đường truyền: các mẩu đã xin coi như mất, nối lại sẽ xin tiếp
    pub fn cut(&mut self) {
        self.serve.clear();
        self.crowd.clear();
        self.peers.clear();
        self.wants.retain(|_, w| w.mine && !w.auto);
        self.wants.values_mut().for_each(|w| {
            w.asked.clear();
            w.src.clear();
            (w.tried, w.rx, w.who, w.who_gap) = (None, None, None, Duration::from_secs(5));
        });
    }
    /// Có người mới vào: có thể họ có tệp mình đang thiếu
    pub fn someone_came(&mut self) {
        self.wants.values_mut().for_each(|w| (w.who, w.who_gap) = (None, Duration::from_secs(5)));
    }

    pub fn rate(&self) -> Option<u64> {
        self.down.last.or(self.up.last)
    }
    /// Các tệp đang dở, cho giao diện
    pub fn status(&self) -> Vec<Value> {
        let mut l: Vec<_> = self.wants.iter().filter(|(_, w)| w.mine).collect();
        l.sort_by_key(|(h, w)| (!w.now, w.part.got == 0, *h));
        l.into_iter().take(200).map(|(h, w)| {
            let run = !w.stopped && w.rx.is_some_and(|t| t.elapsed() < Duration::from_secs(6));
            json!({"hash": h, "bad": w.bad > 0 || self.damaged.contains(h), "have": w.part.got, "size": w.size, "rate": if run { self.down.last.unwrap_or(0) } else { 0 }, "state": if run { "run" } else if w.stopped { "stop" } else { "wait" }})
        }).chain(self.paused.iter().map(|(hash, (have, size))| {
            json!({"hash":hash, "size":size, "have":have, "rate":0, "state":"stop"})
        })).take(200).collect()
    }

    // ---------------------------------------------------------------- chữ trong PDF
    pub fn indexed(&mut self, hash: String, pages: Pages) {
        if self.pages.len() > 200 { self.pages.clear() }
        self.pages.insert(hash, Some(pages));
    }
    pub fn pages(&mut self, hash: &str) -> Option<Pages> {
        if !self.has(hash) { return None }
        if self.pages.len() > 200 { self.pages.clear() } // đừng giữ mãi chữ của mọi cuốn sách
        let file = self.root.join(format!("{hash}.chu"));
        self.pages.entry(hash.into()).or_insert_with(|| {
            let all: Vec<String> = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
            Some(index_pages(all))
        }).clone()
    }
}

fn index_pages(all: Vec<String>) -> Pages {
    Arc::new(all.into_iter().map(|s| { let text = crate::library::tidy(&s); Page { plain: crate::library::plain(&text), text } }).collect())
}
/// Bỏ dấu và ghi ổ cứng ở luồng nền, không giữ khoá phòng trong lúc xử lý sách lớn.
pub fn save_text(root: &Path, hash: &str, pages: Vec<String>) -> io::Result<Pages> {
    if !valid(hash) || pages.len() > 10_000 { return Err(io::ErrorKind::InvalidInput.into()) }
    put(root, &format!("{hash}.chu"), &serde_json::to_vec(&pages)?)?;
    Ok(index_pages(pages))
}

/// Ghi chắc chắn xuống ổ cứng: file tạm, đồng bộ, rồi đổi tên
fn put(root: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    std::fs::create_dir_all(root)?;
    let tmp = root.join(format!("{}.tmp", uuid::Uuid::new_v4()));
    let write = || {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, root.join(name))
    };
    write().inspect_err(|_| { let _ = std::fs::remove_file(&tmp); })
}
/// Cất một tệp vào kho, trả về mã. Đã có rồi thì chỉ làm mới ngày (xem `sweep`).
pub fn store(root: &Path, bytes: &[u8]) -> io::Result<String> {
    if bytes.is_empty() || bytes.len() as u64 > MAX { return Err(io::ErrorKind::InvalidInput.into()) }
    let hash = hash_of(bytes);
    let path = root.join(&hash);
    if std::fs::metadata(&path).is_ok_and(|m| m.len() == bytes.len() as u64)
        && std::fs::read(&path).is_ok_and(|b| b == bytes) && touch(&path) { return Ok(hash) }
    put(root, &hash, bytes)?;
    Ok(hash)
}
fn touch(path: &Path) -> bool {
    std::fs::OpenOptions::new().write(true).open(path).and_then(|f| f.set_modified(SystemTime::now())).is_ok()
}
/// Nội dung của `data:...;base64,...`
pub fn from_data_url(s: &str) -> Option<Vec<u8>> {
    let (head, body) = s.strip_prefix("data:")?.split_once(',')?;
    if body.len() as u64 > MAX.div_ceil(3) * 4 || !head.ends_with(";base64") { return None }
    let raw = body.trim_end_matches('=');
    if raw.len() % 4 == 1 || body.len() - raw.len() > 2 || (body != raw && !body.len().is_multiple_of(4)) { return None }
    let (mut out, mut acc, mut bits) = (Vec::with_capacity(body.len() / 4 * 3), 0u32, 0);
    for c in raw.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        (acc, bits) = (acc << 6 | v as u32, bits + 6);
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    (!out.is_empty()).then_some(out)
}

// ---------------------------------------------------------------- dọn rác
/// Mọi chuỗi 64 ký tự hex trong `bytes`: tài liệu Yjs ghi thuộc tính thành chữ liền nên quét thô vẫn thấy, kể cả khi
/// sau này có thêm loại khối mới nhắc tới tệp theo cách khác.
fn mentions(bytes: &[u8], out: &mut std::collections::HashSet<String>) -> Result<(), String> {
    let mut from = 0;
    for i in 0..=bytes.len() {
        if i < bytes.len() && matches!(bytes[i], b'0'..=b'9' | b'a'..=b'f') { continue }
        if i - from > 4096 { return Err("Chuỗi hex quá dài, bỏ qua dọn tệp".into()) }
        for w in bytes[from..i].windows(64) {
            if out.len() >= 65536 { return Err("Quá nhiều mã, bỏ qua dọn tệp".into()) }
            out.insert(String::from_utf8_lossy(w).into_owned());
        }
        from = i + 1;
    }
    Ok(())
}
fn read_docs(dir: &Path, out: &mut std::collections::HashSet<String>) -> Result<(), String> {
    for e in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.contains(".ydoc") { continue } // gồm cả .ydoc.deleted-...; ".hong-" sẽ không đọc được và làm dừng việc dọn
        let b = std::fs::read(e.path()).map_err(|e| format!("{name}: {e}"))?;
        let ok = std::panic::catch_unwind(|| crate::hub::load(&b).is_ok());
        if !ok.unwrap_or(false) { return Err(format!("{name}: không đọc được")) }
        mentions(&b, out)?;
    }
    Ok(())
}
/// Tìm các tệp không còn tài liệu nào nhắc tới (kể cả lịch sử và tài liệu đã xoá) suốt 30 ngày. Tệp còn được nhắc
/// thì làm mới ngày, nên 30 ngày tính từ lần cuối thấy nó được dùng. Đọc lỗi bất kỳ tài liệu nào thì thôi, không xoá gì.
pub fn sweep(data: &Path) -> Result<Vec<String>, String> {
    let root = data.join(".app").join("tep");
    let mut used = std::collections::HashSet::new();
    read_docs(data, &mut used)?;
    let old = data.join(".app").join("lich-su");
    if old.try_exists().map_err(|e| e.to_string())? {
        for e in std::fs::read_dir(&old).map_err(|e| e.to_string())? {
            let p = e.map_err(|e| e.to_string())?.path();
            if p.metadata().map_err(|e| e.to_string())?.is_dir() { read_docs(&p, &mut used)? }
        }
    }
    let mut out = vec![];
    for e in std::fs::read_dir(&root).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let hash = name.split('.').next().unwrap_or("");
        if name.ends_with(".quota") || name.ends_with(".do") { continue }
        if valid(hash) && used.contains(hash) {
            touch(&e.path());
        } else if (valid(hash) || name.ends_with(".tmp")) && e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|d| d > MONTH)) {
            out.push(name);
        }
    }
    Ok(out)
}
impl Files {
    /// Xoá các file `sweep` tìm ra, trừ những tệp mà tài liệu đang mở (`open`) vừa nhắc tới
    pub fn remove(&mut self, names: &[String], open: &[Vec<u8>]) -> usize {
        let mut used = std::collections::HashSet::new();
        if open.iter().any(|b| mentions(b, &mut used).is_err()) { return 0 }
        names.iter().filter(|n| {
            let hash = n.split('.').next().unwrap_or("");
            let path = self.root.join(n);
            let still_old = std::fs::metadata(&path).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|d| d > MONTH));
            let ok = still_old && !used.contains(hash) && !self.wants.contains_key(hash) && std::fs::remove_file(path).is_ok();
            if ok { self.pages.remove(hash); self.release(hash); }
            ok
        }).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("studydocs-tep-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    pub fn noise(n: usize) -> Vec<u8> {
        let mut x = 7u32;
        (0..n).map(|_| { x = x.wrapping_mul(1664525).wrapping_add(1013904223); (x >> 24) as u8 }).collect()
    }
    fn piece(b: &[u8], at: u64) -> Vec<u8> {
        let mut m = crate::lock::unhex(&hash_of(b)).unwrap();
        m.extend((b.len() as u32).to_be_bytes());
        m.extend((at as u32).to_be_bytes());
        m.extend(&b[at as usize..(at + piece_len(b.len() as u64, at)) as usize]);
        m
    }

    #[test]
    fn pdf_text_survives_restart_but_requires_local_file() {
        let data = dir();
        let mut f = Files::new(&data);
        let hash = store(&f.root(), b"%PDF-test").unwrap();
        assert!(f.pages(&hash).is_none());
        let pages = save_text(&f.root(), &hash, vec![String::new(), "Điện trường".into()]).unwrap();
        f.indexed(hash.clone(), pages);
        assert_eq!(f.pages(&hash).unwrap()[1].plain, "dien truong");
        let mut reopened = Files::new(&data);
        assert_eq!(reopened.pages(&hash).unwrap()[1].text, "Điện trường");
        std::fs::remove_file(f.path(&hash).unwrap()).unwrap();
        assert!(reopened.pages(&hash).is_none());
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn only_clean_names_reach_the_disk() {
        let mut f = Files::new(&dir());
        for bad in ["../../x", "", "ABCDEF", &"g".repeat(64), &"A".repeat(64), &format!("../{}", "a".repeat(61))] {
            assert!(f.path(bad).is_none() && f.want(bad, 5, true, true).is_err() && save_text(&f.root(), bad, vec![]).is_err() && f.pages(bad).is_none());
            assert!(f.asked(1, &json!({"f": bad, "a": [0]}), true).is_none());
        }
        let h = "a".repeat(64);
        assert!(f.want(&h, 0, true, true).is_err() && f.want(&h, MAX + 1, true, true).is_err() && f.want(&h, MAX, true, true).is_ok());
    }

    #[test]
    fn resumes_after_a_restart_and_checks_the_hash() {
        let (d, b) = (dir(), noise(100_000));
        let h = hash_of(&b);
        let mut f = Files::new(&d);
        f.want(&h, b.len() as u64, true, true).unwrap();
        assert_eq!(f.asks(None)[0].1["a"], json!([0, PIECE, 2 * PIECE])); // chỉ xin trước ba mẩu
        assert!(f.asks(None).is_empty());
        for n in [0, 3, 4] { f.asks(None); assert_eq!(f.on_piece(0, &piece(&b, n * PIECE)), None) }
        // mở lại app: phần đã có vẫn còn, chỉ xin phần thiếu
        let mut f = Files::new(&d);
        f.want(&h, b.len() as u64, true, true).unwrap();
        assert_eq!(f.status()[0]["have"], 3 * PIECE);
        assert_eq!(f.asks(None)[0].1["a"], json!([PIECE, 2 * PIECE, 5 * PIECE]));
        // mẩu sai vị trí, sai cỡ, cụt: bỏ qua
        for junk in [&piece(&b, PIECE)[..900], &piece(&b, PIECE)[..30], &[][..]] { assert_eq!(f.on_piece(0, junk), None) }
        let mut off = piece(&b, PIECE);
        off[39] = 1;
        assert_eq!(f.on_piece(0, &off), None);
        for at in [u32::MAX, b.len() as u32] { off[36..40].copy_from_slice(&at.to_be_bytes()); assert_eq!(f.on_piece(0, &off), None) }
        let mut wrong = piece(&b, PIECE);
        wrong[50] ^= 1; // hỏng một byte
        f.on_piece(0, &wrong);
        for n in [2, 5, 6, 7, 8] { f.asks(None); assert_eq!(f.on_piece(0, &piece(&b, n * PIECE)), None) }
        assert!(!f.has(&h) && f.status()[0]["have"] == 0, "sai mã thì bỏ hết, tải lại");
        for n in 0..9 { f.asks(None); f.on_piece(0, &piece(&b, n * PIECE)); }
        assert_eq!(std::fs::read(f.path(&h).unwrap()).unwrap(), b);
        assert!(f.status().is_empty() && !f.partial(&h).exists());
    }

    #[test]
    fn damaged_copy_can_be_replaced_by_verified_pieces() {
        let mut f = Files::new(&dir());
        let b = noise(5000);
        let hash = store(&f.root(), &b).unwrap();
        std::fs::write(f.path(&hash).unwrap(), b"wrong").unwrap();
        f.damaged.insert(hash.clone());
        assert!(!f.has(&hash));
        f.want(&hash, 5000, true, true).unwrap();
        assert_eq!(f.status()[0]["bad"], true);
        assert!(!f.asks(None).is_empty());
        assert_eq!(f.on_piece(0, &piece(&b, 0)), Some(hash.clone()));
        assert!(f.has(&hash));
        assert_eq!(std::fs::read(f.path(&hash).unwrap()).unwrap(), b);
    }

    #[test]
    fn a_source_that_keeps_lying_is_given_up() {
        let (b, mut f) = (noise(5000), Files::new(&dir()));
        let h = hash_of(&b);
        f.want(&h, 5000, true, true).unwrap();
        let mut wrong = piece(&b, 0);
        wrong[60] ^= 1;
        for _ in 0..3 { f.asks(None); f.on_piece(0, &wrong); }
        assert_eq!(f.status()[0]["state"], "stop");
        assert_eq!(f.status()[0]["bad"], true);
        assert!(f.asks(None).is_empty());
        f.want(&h, 5000, true, true).unwrap(); // bấm tải lại
        assert!(!f.asks(None).is_empty());
        assert_eq!(f.on_piece(0, &piece(&b, 0)), Some(h));
    }

    #[test]
    fn wrong_size_in_the_document_is_corrected() {
        let (b, mut f) = (noise(30_000), Files::new(&dir()));
        f.want(&hash_of(&b), 999, true, true).unwrap();
        for n in 0..3 { f.asks(None); f.on_piece(0, &piece(&b, n * PIECE)); }
        assert!(f.has(&hash_of(&b)));
    }

    #[test]
    fn small_files_first_and_dead_ones_do_not_block() {
        let mut f = Files::new(&dir());
        let (big, small) = (noise(300_000), noise(20_000));
        f.want(&hash_of(&big), 300_000, false, true).unwrap();
        for i in 0..5 { f.want(&hash_of(&[i]), 1, false, true).unwrap() } // không máy nào có
        f.want(&hash_of(&small), 20_000, false, true).unwrap();
        let a = f.asks(None);
        assert_eq!(a.len(), 3);
        for (_, m) in &a { f.absent(m) }
        let a = f.asks(None);
        assert!(a.iter().any(|m| m.1["f"] == hash_of(&small)));
        for (_, m) in &a { if m["f"] != hash_of(&small) { f.absent(m) } }
        f.asks(None);
        f.on_piece(0, &piece(&small, 0));
        f.on_piece(0, &piece(&small, PIECE));
        f.on_piece(0, &piece(&big, 0));
        assert!(f.asks(None).iter().any(|m| m.1["f"] == hash_of(&big)));
    }

    #[test]
    fn keeps_queued_pieces_while_receiver_waits() {
        let d = dir();
        let mut f = Files::new(&d);
        let b = noise(30_000);
        let h = store(&f.root(), &b).unwrap();
        f.asked(5, &json!({"f": h, "a": [0, PIECE]}), true);
        f.serve[0].3 -= Duration::from_secs(25);
        f.serve[1].3 -= Duration::from_secs(20);
        assert_eq!(f.next_piece(true), Some((5, piece(&b, PIECE))));
        assert!(f.next_piece(true).is_none());
    }

    #[test]
    fn serves_only_valid_ranges_and_groups_a_crowd() {
        let d = dir();
        let mut f = Files::new(&d);
        let b = noise(30_000);
        let h = store(&f.root(), &b).unwrap();
        for at in [1, PIECE - 1, 10 * PIECE, u64::MAX] { f.asked(5, &json!({"f": h, "a": [at]}), true); }
        assert!(f.next_piece(true).is_none());
        f.asked(5, &json!({"f": h, "a": [0, PIECE, 0]}), true);
        let (to, m) = f.next_piece(true).unwrap();
        assert_eq!((to, m), (5, piece(&b, 0)));
        f.asked(6, &json!({"f": h, "a": [PIECE]}), true); // hai máy cùng xin: phát chung một lần
        assert_eq!(f.next_piece(true).unwrap(), (crate::wire::BROADCAST, piece(&b, PIECE)));
        assert!(f.next_piece(true).is_none());
        // không có tệp: khách thì nói không, chủ phòng thì nói không và đi tìm
        let none = hash_of(b"khong co");
        assert_eq!(f.asked(5, &json!({"f": none, "s": 8, "a": [0]}), false).unwrap()["t"], "fileno");
        assert!(!f.wanting());
        assert_eq!(f.asked(5, &json!({"f": none, "s": 8, "a": [0]}), true).unwrap()["t"], "fileno");
        assert_eq!(f.asks(Some(&[7]))[0], (7, json!({"t": "filewho", "f": [none]})));
        assert!(f.status().is_empty()); // tìm hộ thì không hiện ra giao diện
    }

    #[test]
    fn only_requested_offsets_from_selected_source_count() {
        let (b, mut f) = (noise(60000), Files::new(&dir()));
        let h = hash_of(&b);
        f.keep(&h, 60000);
        f.source(7, &json!({"f": [h]}));
        f.asks(Some(&[7, 8]));
        f.on_piece(8, &piece(&b, 0));
        f.on_piece(7, &piece(&b, PIECE * 3));
        assert!(!f.partial(&h).exists());
        f.on_piece(7, &piece(&b, 0));
        assert!(f.partial(&h).exists());
        f.reconcile(&HashMap::new());
        assert!(f.wants.is_empty() && f.partial(&h).exists());
        f.want(&h, 60000, true, true).unwrap();
        f.stop(&h);
        assert!(f.wants.is_empty());
    }

    #[test]
    fn unreadable_quota_blocks_new_reservations_until_retry() {
        let d = dir();
        let root = Files::new(&d).root();
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join(format!("{}.quota", hash_of(b"old")));
        std::fs::write(&path, b"[").unwrap();
        let mut f = Files::new(&d);
        let h = hash_of(b"next");
        f.want(&h, 4, true, true).unwrap();
        assert!(f.reserve(&h, 1).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"[");
        std::fs::write(path, b"[123,[1]]").unwrap();
        f.reserve(&h, 1).unwrap();
        assert_eq!(f.reserved.len(), 2);
    }

    #[test]
    fn limits_survive_restarts_and_stale_parts_are_removed() {
        let d = dir();
        let mut f = Files::new(&d);
        for i in 0..8u8 {
            let h = hash_of(&[i]);
            f.want(&h, MAX - 1024, false, true).unwrap();
            f.peer(i.into(), &format!("peer-{}", i / 2));
            f.reserve(&h, i.into()).unwrap();
            if i == 2 { assert!(f.reserve(&h, 0).is_err()); }
        }
        let extra = hash_of(b"extra");
        f.want(&extra, MAX, false, true).unwrap();
        assert!(f.reserve(&extra, 9).is_err());
        let h = hash_of(b"legacy");
        std::fs::write(f.root().join(format!("{h}.nguon")), hash_of(b"peer-0")).unwrap();
        let part = std::fs::File::create(f.partial(&h)).unwrap();
        part.set_len(123).unwrap();
        let mut f = Files::new(&d);
        f.peer(15, "peer-0");
        assert_eq!(f.reserved[&h], (123, vec![f.owner(15)]));
        part.set_modified(SystemTime::now() - STALE * 2).unwrap();
        drop(part);
        f.expire();
        assert!(!f.partial(&h).exists() && !f.reserved.contains_key(&h));
    }

    #[test]
    fn reservations_survive_restart_and_bound_total_and_peer() {
        let d = dir();
        let mut f = Files::new(&d);
        for i in 0..8u8 {
            let h = hash_of(&[i]);
            f.want(&h, MAX - 1024, false, true).unwrap();
            f.reserve(&h, (i / 2).into()).unwrap();
            if i == 2 { assert!(f.reserve(&h, 0).is_err()); }
        }
        let mut f = Files::new(&d);
        let h = hash_of(b"more");
        f.want(&h, MAX, false, true).unwrap();
        assert!(f.reserve(&h, 9).is_err());
        assert!(!f.partial(&h).exists());
        f.expire();
        assert!(f.reserve(&h, 9).is_ok());
    }

    #[test]
    fn quota_counts_completed_and_expires_only_stale_parts() {
        let d = dir();
        let mut f = Files::new(&d);
        let b = noise(5000);
        let h = hash_of(&b);
        f.want(&h, 5000, false, true).unwrap();
        f.asks(None);
        assert_eq!(f.on_piece(0, &piece(&b, 0)), Some(h.clone()));
        let b = noise(50000);
        let other = hash_of(&b);
        f.want(&other, 50000, false, true).unwrap();
        f.asks(None);
        f.on_piece(0, &piece(&b, 0));
        let mut f = Files::new(&d);
        assert_eq!(f.reserved.len(), 2);
        std::fs::OpenOptions::new().write(true).open(f.partial(&other)).unwrap().set_modified(SystemTime::now() - STALE * 2).unwrap();
        f.expire();
        assert!(f.has(&h) && f.reserved.contains_key(&h));
        assert!(!f.partial(&other).exists() && !f.reserved.contains_key(&other));
    }

    #[test]
    fn automatic_download_cannot_expand_past_consent() {
        let mut f = Files::new(&dir());
        let b = noise(250000);
        let h = hash_of(&b);
        f.request(&h, 100, false, 204799).unwrap();
        f.asks(None);
        f.on_piece(0, &piece(&b, 0));
        assert!(!f.partial(&h).exists() && f.wants[&h].stopped);
        f.request(&h, 100, true, MAX).unwrap();
        f.asks(None);
        f.on_piece(0, &piece(&b, 0));
        assert_eq!(f.wants[&h].part.got, PIECE);
        f.wants.get_mut(&h).unwrap().rx = Some(Instant::now() - RELAY * 4);
        f.asks(None);
        assert!(f.wants.is_empty());
    }

    #[test]
    fn gc_aborts_on_long_hex() {
        let mut used = std::collections::HashSet::new();
        assert!(mentions(&vec![b'a'; 2_000_000], &mut used).is_err());
        assert!(used.is_empty());
    }

    #[test]
    fn reads_data_urls() {
        assert_eq!(from_data_url("data:image/png;base64,aGVsbG8=").unwrap(), b"hello");
        assert_eq!(from_data_url("data:;base64,aGVsbG8h").unwrap(), b"hello!");
        for bad in ["data:image/png,abc", "http://x", "data:a;base64,", "data:a;base64,a b", "data:image/png;base64,YQ==x", "data:image/png;base64,abcde"] { assert!(from_data_url(bad).is_none()) }
    }

    #[test]
    fn sweeps_only_old_files_nobody_mentions() {
        use yrs::{Doc, Map, ReadTxn, Transact};
        let d = dir();
        let mut f = Files::new(&d);
        let put = |s: &str| store(&f.root(), s.as_bytes()).unwrap();
        let (live, gone, past, trash, new, open) = (put("live"), put("gone"), put("past"), put("trash"), put("new"), put("open"));
        let age = |h: &str| std::fs::OpenOptions::new().write(true).open(d.join(".app/tep").join(h)).unwrap().set_modified(SystemTime::now() - MONTH * 2).unwrap();
        [&live, &gone, &past, &trash, &open].into_iter().for_each(|h| age(h));
        let doc = |h: &str| { let y = Doc::new(); let m = y.get_or_insert_map("m"); m.insert(&mut y.transact_mut(), "file", h); let b = y.transact().encode_state_as_update_v1(&Default::default()); b };
        std::fs::write(d.join("a.ydoc"), doc(&live)).unwrap();
        std::fs::write(d.join("b.ydoc.deleted-123"), doc(&trash)).unwrap();
        std::fs::create_dir_all(d.join(".app/lich-su/a")).unwrap();
        std::fs::write(d.join(".app/lich-su/a/55.ydoc"), doc(&past)).unwrap();
        let mut names = sweep(&d).unwrap();
        names.sort();
        let mut want = vec![gone.clone(), open.clone()];
        want.sort();
        assert_eq!(names, want);
        // một tài liệu đọc không được: thôi, không xoá gì
        std::fs::write(d.join("c.ydoc"), [0xff; 40]).unwrap();
        assert!(sweep(&d).is_err());
        std::fs::remove_file(d.join("c.ydoc")).unwrap();
        age(&live); // vừa được làm mới ngày nên phải già lại từ đầu mới bị xoá
        assert_eq!(f.remove(&names, &[doc(&open)]), 1);
        assert!(!f.has(&gone) && [&live, &past, &trash, &new, &open].into_iter().all(|h| f.has(h)));
    }
}
