//! Định dạng trên đường Bluetooth: cắt thông điệp thành mẩu nhỏ, ghép lại, kiểm CRC, xếp hàng gửi.
//! Phải khớp với `src/client/net.js`.
//! Mẩu: [id u16 BE][phòng u16 BE][cờ u8][dữ liệu]. Cuối mỗi thông điệp có CRC32 (BE).
//! Làn nặng (BULK, thông điệp >= 2 KB): sau 5 byte đầu, mỗi mẩu mang thêm [mã u16][vị trí u32][tổng u32].
//! Nó được gửi xen kẽ với làn thường để mọi người vẫn gõ được trong lúc một tấm ảnh đang đi, và nhờ có
//! vị trí nên bên nhận chỉ xin lại đúng các đoạn bị mất (lệnh `miss`) thay vì cả tấm ảnh.
//! Cờ Z trên mọi mẩu của một thông điệp nặng = nội dung đã nén deflate trước khi niêm phong.
use crate::lock::{Key, EXTRA};
use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

pub const PROTOCOL: u8 = 3;
pub const WRONG_PROTOCOL: &str = "Phòng này dùng bản StudyDocs khác. Mọi người cần cùng một bản (tải ở trang Releases).";
pub const BROADCAST: u16 = 0xffff;
pub const FILES: u16 = 0xfffe; // phòng dành riêng cho các mẩu tệp đính kèm, không phải tài liệu nào
const FIRST: u8 = 1;
const LAST: u8 = 2;
const BULK: u8 = 4;
const Z: u8 = 8;
pub const BULK_MIN: usize = 2048;
const HEAD: usize = 5;
const BULK_HEAD: usize = 10;
const KEEP_SENT: usize = 12; // số thông điệp nặng giữ lại để gửi bù; cái vừa gửi thì giữ thêm vài giây, cho máy kia kịp xin
const KEEP_FOR: Duration = Duration::from_secs(10);
const ASK_AGAIN: Duration = Duration::from_millis(1500);
pub type Ranges = Vec<(usize, usize)>;
pub const MAX_MSG: usize = 64 * 1024 * 1024;
// Trần cho các thông điệp nặng đang dở: một máy lạ không chiếm được hết bộ nhớ
const OPEN_MAX: usize = 64; // mỗi bên gửi
const HOLD_MAX: usize = MAX_MSG; // byte giữ chỗ, mỗi bên gửi
const HOLD_ALL: usize = 3 * MAX_MSG;
const HOLES_MAX: usize = 4096; // số đoạn rời của một thông điệp

pub const CHUNK_DEFAULT: usize = 20; // chưa biết MTU
/// Cỡ mẩu cho một MTU. Gói LE chở tối đa 251 byte, mẩu đầu mất 7 byte đầu đề (L2CAP 4 + ATT 3), nên mẩu vừa khít
/// k gói dài 251k - 7: 244 hoặc 495. Mẩu 512 phải thêm gói thứ ba chỉ chở 17 byte, chậm hơn 495 khoảng 8%.
/// Không bao giờ vượt MTU - 3: Windows cắt cụt mà không báo.
pub fn chunk_for(mtu: usize) -> usize {
    match mtu.saturating_sub(3) {
        495.. => 495,
        244.. => 244,
        n => n.max(20),
    }
}
pub fn is_first(c: &[u8]) -> bool {
    c.get(4).is_some_and(|b| b & FIRST != 0)
}
/// Mẩu của làn nặng: mất thì xin bù được, tới lệch thứ tự cũng không sao
pub fn is_bulk(c: &[u8]) -> bool {
    c.len() > HEAD && c[4] & BULK != 0
}
/// mẩu cuối của thông điệp nặng: bên nhận thấy nó thì biết còn thiếu gì
pub fn is_bulk_end(c: &[u8]) -> bool {
    is_bulk(c) && c[4] & LAST != 0
}

pub const MSG_SYNC: u64 = 0;
pub const MSG_AWARENESS: u64 = 1;
pub const STEP1: u64 = 0;
pub const STEP2: u64 = 1;
pub const UPDATE: u64 = 2;

pub fn room_hash(name: &str) -> u16 {
    let h = name.bytes().fold(0x811c9dc5u32, |h, c| (h ^ c as u32).wrapping_mul(0x01000193));
    match (h ^ (h >> 16)) as u16 {
        0 | BROADCAST | FILES => 1,
        h => h,
    }
}

// ---------- varint của lib0 ----------
pub fn put_uint(out: &mut Vec<u8>, mut n: u64) {
    while n > 0x7f {
        out.push(0x80 | (n & 0x7f) as u8);
        n >>= 7;
    }
    out.push(n as u8);
}
pub fn put_bytes(out: &mut Vec<u8>, b: &[u8]) {
    put_uint(out, b.len() as u64);
    out.extend_from_slice(b);
}
pub fn get_uint(b: &mut &[u8]) -> Option<u64> {
    let (mut n, mut shift) = (0u64, 0);
    loop {
        let (&x, rest) = b.split_first()?;
        *b = rest;
        n |= ((x & 0x7f) as u64).checked_shl(shift)?;
        if x < 0x80 {
            return Some(n);
        }
        shift += 7;
    }
}
pub fn get_bytes<'a>(b: &mut &'a [u8]) -> Option<&'a [u8]> {
    let n = get_uint(b)? as usize;
    if n > b.len() {
        return None;
    }
    let (a, rest) = b.split_at(n);
    *b = rest;
    Some(a)
}
pub fn sync_msg(kind: u64, payload: &[u8]) -> Vec<u8> {
    let mut m = vec![MSG_SYNC as u8, kind as u8];
    put_bytes(&mut m, payload);
    m
}

// ---------- Hàng đợi gửi ----------
struct Item {
    small_mtu: bool,
    speed: Option<u32>,
    id: u16,
    room: u16,
    msg: Vec<u8>,
    plain: bool,        // lúc bắt tay thì chưa mã hoá
    bulk: Option<Bulk>, // có giá trị = thông điệp nặng đã bắt đầu gửi
    preparing: Option<tokio::sync::oneshot::Receiver<(bool, Vec<u8>)>>,
    pos: usize,
}
impl Item {
    /// đi làn thường? (đã gửi dở thì giữ nguyên làn, vì CRC vừa nối thêm có thể làm nó vượt ngưỡng)
    fn light(&self) -> bool {
        self.room != FILES && self.preparing.is_none() && self.bulk.is_none() && (self.pos > 0 || self.msg.len() < BULK_MIN)
    }
}
struct Bulk {
    mid: u16,
    zip: bool,
    body: std::sync::Arc<Vec<u8>>,
    todo: VecDeque<(usize, usize)>,
}

struct Sent {
    speed: Option<u32>,
    budget: usize,
    retry: Option<Instant>,
    at: Instant,
    mid: u16,
    id: u16, // gửi cho ai
    room: u16,
    zip: bool,
    body: std::sync::Arc<Vec<u8>>,
}

#[derive(Default)]
pub struct Outbox {
    // 8 byte đầu nội dung tài liệu (trước nén) là mã lượt mở, dùng chung khi phát cho nhiều máy.
    pub generations: HashMap<u16, [u8; 8]>,
    items: VecDeque<Item>,
    repeat: Option<Vec<u8>>,
    sent: VecDeque<Sent>,
    next_mid: u16,
    pub key: Option<(std::sync::Arc<Key>, u8)>, // phòng có mật khẩu: khoá và hướng gửi
    pub progress: Option<(usize, usize)>,
}

fn tagged(gen_id: Option<&[u8; 8]>, msg: Vec<u8>) -> Vec<u8> {
    match gen_id { Some(g) => [g.as_slice(), &msg].concat(), None => msg }
}
fn pack(key: &Option<(std::sync::Arc<Key>, u8)>, room: u16, plain: bool, msg: &[u8]) -> Vec<u8> {
    let mut b = match key {
        Some((k, dir)) if !plain => k.seal(*dir, room, msg),
        _ => msg.to_vec(),
    };
    b.extend_from_slice(&crc32fast::hash(&b).to_be_bytes());
    b
}
fn update_of(msg: &[u8]) -> Option<&[u8]> {
    let mut b = msg;
    (get_uint(&mut b)? == MSG_SYNC && get_uint(&mut b)? == UPDATE).then(|| get_bytes(&mut b))?
}

fn prepare_body(key: &Option<(std::sync::Arc<Key>, u8)>, room: u16, plain: bool, msg: &[u8]) -> (bool, Vec<u8>) {
    let small = if plain { None } else { crate::zip::deflate(msg) };
    (small.is_some(), pack(key, room, plain, small.as_deref().unwrap_or(msg)))
}

pub fn message_limit(room: u16) -> usize {
    if room == FILES { 16 * 1024 } else { MAX_MSG }
}

impl Outbox {
    pub fn push_up(&mut self, id: u16, room: u16, msg: Vec<u8>) {
        self.enqueue(id, room, msg, true);
    }

    pub fn push(&mut self, id: u16, room: u16, msg: Vec<u8>) {
        self.enqueue(id, room, msg, false);
    }

    fn enqueue(&mut self, id: u16, room: u16, msg: Vec<u8>, up: bool) {
        if room != 0 && room != FILES {
            // Chiều xuống vẫn chỉ xét cuối hàng. Chiều lên trong lúc chờ phản hồi
            // có thể xen phòng khác, con trỏ và chữ. Không vượt qua bước đồng bộ.
            let client = cursor(&msg).map(|(k, _)| k);
            let update = update_of(&msg).filter(|_| msg.len() < BULK_MIN);
            let limit = if up { self.items.len() } else { 1 };
            for i in self.items.iter_mut().rev().take(limit).filter(|i| i.id == id && i.room == room) {
                if i.pos != 0 || i.preparing.is_some() || i.bulk.is_some() || i.plain { break }
                if let Some(k) = client {
                    // Hub giãn nhịp 100 ms/người. Chỉ thay vị trí của chính người đó.
                    if let Some((other, _)) = cursor(&i.msg) {
                        if other != k { continue }
                        i.msg = msg;
                        return;
                    }
                    if update_of(&i.msg).is_some() { continue }
                } else if let Some(b) = update {
                    if i.msg.starts_with(&[MSG_AWARENESS as u8]) { continue }
                    if let Some(a) = update_of(&i.msg).filter(|_| i.light()) {
                        if let Ok(m) = yrs::merge_updates_v1([a, b]) {
                            i.msg = sync_msg(UPDATE, &m);
                            return;
                        }
                    }
                }
                break;
            }
        }
        self.items.push_back(Item { small_mtu: false, speed: None, id, room, msg, plain: false, bulk: None, preparing: None, pos: 0 });
    }
    // Chưa biết MTU của máy bị từ chối. Giới hạn cả hàng chờ khi nhiều máy cùng gọi.
    pub fn refuse(&mut self, id: u16, msg: Vec<u8>) {
        if self.items.iter().filter(|it| it.small_mtu).count() < 32 && !self.items.iter().any(|it| it.id == id) {
            self.push_plain(id, msg);
            if let Some(it) = self.items.back_mut() { it.small_mtu = true }
        }
    }
    /// Lời bắt tay, gửi nguyên văn kể cả khi phòng có khoá
    pub fn push_plain(&mut self, id: u16, msg: Vec<u8>) {
        self.items.push_back(Item { small_mtu: false, speed: None, id, room: 0, msg, plain: true, bulk: None, preparing: None, pos: 0 });
    }

    /// Đang có hàng nặng riêng cho máy này trong phòng này (đừng gửi lặp lại khi nó hỏi đồng bộ lần nữa)
    pub fn queued(&self, id: u16, room: u16) -> bool {
        self.items.iter().any(|i| i.id == id && i.room == room)
    }
    pub fn has_bulk(&self, id: u16, room: u16) -> bool {
        self.waiting(id, room) > 0
    }
    /// Số thông điệp nặng đang chờ cho máy này trong phòng này
    pub fn waiting(&self, id: u16, room: u16) -> usize {
        self.items.iter().filter(|i| i.id == id && i.room == room && !i.light()).count()
    }
    /// Còn mẩu tệp đang chờ phát (chỉ lấy mẩu kế khi hết, để tệp không bao giờ xếp hàng dài)
    pub fn has_files(&self) -> bool {
        self.items.iter().any(|i| i.room == FILES)
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
    pub fn clear(&mut self) {
        *self = Self { key: self.key.take(), ..Self::default() };
    }
    pub fn push_speed(&mut self, id: u16, run: u32, msg: Vec<u8>) {
        self.items.push_back(Item { small_mtu: false, speed: Some(run), id, room: 0, msg, plain: false, bulk: None, preparing: None, pos: 0 });
    }
    pub fn drop_speed(&mut self, id: u16, run: u32) {
        self.items.retain(|i| i.id != id || i.speed != Some(run));
        self.sent.retain(|s| s.id != id || s.speed != Some(run));
        self.clear_idle_progress();
    }
    pub fn drop_files(&mut self) {
        self.items.retain(|i| i.room != FILES);
        self.sent.retain(|s| s.room != FILES);
    }
    pub fn drop_doc(&mut self, id: u16, room: u16) {
        self.items.retain(|i| i.id != id || i.room != room);
        self.sent.retain(|s| s.id != id || s.room != room);
        if self.repeat.as_ref().and_then(|b| address(b)) == Some((id, room)) { self.repeat = None }
        self.clear_idle_progress();
    }
    pub fn drop_for(&mut self, id: u16) {
        self.items.retain(|i| i.id != id);
        self.sent.retain(|s| s.id != id);
        self.clear_idle_progress();
    }
    fn clear_idle_progress(&mut self) {
        if !self.items.iter().any(|i| i.bulk.is_some() && i.room != FILES) {
            self.progress = None;
        }
    }

    /// Máy `id` xin lại các đoạn bị mất. false = không còn giữ thông điệp đó nữa.
    pub fn resend(&mut self, id: u16, mid: u16, missing: &[(usize, usize)]) -> bool {
        self.resend_loss(id, mid, missing).is_some()
    }

    /// Phần trăm thông điệp thực sự xếp hàng gửi bù, sau khi kiểm quyền và gộp đoạn trùng.
    pub fn resend_loss(&mut self, id: u16, mid: u16, missing: &[(usize, usize)]) -> Option<u64> {
        if self.items.iter().any(|i| (i.id == id || i.id == BROADCAST) && i.bulk.as_ref().is_some_and(|b| b.mid == mid)) {
            return Some(0); // vẫn đang gửi, chưa cần bù
        }
        // chỉ bù cho đúng máy đã được gửi, không đưa thư của máy này cho máy khác
        let s = self.sent.iter_mut().rev().find(|s| s.mid == mid && (s.id == id || s.id == BROADCAST))?;
        if missing.len() > 40 || s.retry.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) { return Some(0) }
        let mut ranges = missing.to_vec();
        ranges.sort_unstable();
        let mut todo = VecDeque::<(usize, usize)>::new();
        for (a, b) in ranges {
            if a >= b || b > s.body.len() { continue }
            if let Some(last) = todo.back_mut().filter(|r| r.1 >= a) {
                last.1 = last.1.max(b);
            } else { todo.push_back((a, b)) }
        }
        let cost = todo.iter().map(|(a, b)| b - a).sum::<usize>();
        if cost > s.budget { return None }
        if cost > 0 {
            s.retry = Some(Instant::now());
            s.budget -= cost;
            let at = self.items.iter().position(|i| s.room == FILES && i.room == FILES).unwrap_or(self.items.len());
            self.items.insert(at, Item { small_mtu: false, speed: s.speed, id, room: s.room, msg: vec![], plain: false, bulk: Some(Bulk { mid, zip: s.zip, body: s.body.clone(), todo }), preparing: None, pos: 0 });
        }
        Some(cost as u64 * 100 / s.body.len() as u64)
    }

    // Chữ, con trỏ, lệnh trước, rồi tài liệu nặng, tệp đính kèm sau cùng.
    fn next_index(&self) -> usize {
        self.items.iter().position(Item::light).or_else(|| self.items.iter().position(|i| i.room != FILES)).unwrap_or(0)
    }

    // Khi chờ, mẩu chữ vẫn đi ngay và không phải giữ khoá Hub để nén.
    pub fn prepare(&mut self, wake: std::sync::Arc<tokio::sync::Notify>) {
        let at = self.next_index();
        let Some(it) = self.items.get_mut(at) else { return };
        if it.light() || it.bulk.is_some() || it.preparing.is_some() { return }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else { return };
        let (tx, rx) = tokio::sync::oneshot::channel();
        it.preparing = Some(rx);
        let (msg, key, room, plain) = (std::mem::take(&mut it.msg), self.key.clone(), it.room, it.plain);
        let msg = tagged(self.generations.get(&room), msg);
        runtime.spawn_blocking(move || {
            let _ = tx.send(prepare_body(&key, room, plain, &msg));
            wake.notify_one();
        });
    }

    pub fn next_chunk(&mut self, size: usize) -> Option<Vec<u8>> {
        self.next_frame(size).map(|(c, _)| c)
    }

    // Cờ nội bộ cho con trỏ một mẩu, nhận diện trước khi niêm phong.
    pub fn next_frame(&mut self, size: usize) -> Option<(Vec<u8>, bool)> {
        let size = size.max(20);
        if let Some(c) = self.repeat.take().filter(|c| c.len() <= size) { return Some((c, false)) }
        let at = self.next_index();
        let it = self.items.get_mut(at)?;
        let size = if it.small_mtu { CHUNK_DEFAULT } else { size };
        let mut c = Vec::with_capacity(size);
        c.extend_from_slice(&it.id.to_be_bytes());
        c.extend_from_slice(&it.room.to_be_bytes());
        if it.light() {
            // làn thường
            // Chủ phòng phát không có xác nhận. Mất một lần gõ có thể chặn cả
            // các lần sau của cùng người cho tới nhịp đồng bộ. Chỉ lặp UPDATE
            // vừa một mẩu sau khi gộp, Yjs áp dụng hai bản giống nhau như một.
            let repeat = it.pos == 0 && it.id == BROADCAST && it.room != 0 && update_of(&it.msg).is_some();
            let position = it.pos == 0 && it.room != 0 && cursor(&it.msg).is_some_and(|(_, state)| state != b"null");
            if it.pos == 0 {
                it.msg = tagged(self.generations.get(&it.room), std::mem::take(&mut it.msg));
                it.msg = pack(&self.key, it.room, it.plain, &it.msg);
            }
            let end = (it.pos + size - HEAD).min(it.msg.len());
            let done = end == it.msg.len();
            c.push(if it.pos == 0 { FIRST } else { 0 } | if done { LAST } else { 0 });
            c.extend_from_slice(&it.msg[it.pos..end]);
            it.pos = end;
            if done {
                if repeat { self.repeat = Some(c.clone()) }
                self.items.remove(at);
            }
            return Some((c, position && done));
        }
        if it.bulk.is_none() {
            let (zip, body) = match &mut it.preparing {
                Some(rx) => rx.try_recv().ok()?,
                None => prepare_body(&self.key, it.room, it.plain, &tagged(self.generations.get(&it.room), std::mem::take(&mut it.msg))),
            };
            let body = std::sync::Arc::new(body);
            it.msg = vec![];
            self.next_mid = self.next_mid.wrapping_add(1);
            self.sent.push_back(Sent { speed: it.speed, budget: body.len() * 2, retry: None, at: Instant::now(), mid: self.next_mid, id: it.id, room: it.room, zip, body: body.clone() });
            // Giữ riêng phần gửi bù của tệp và tài liệu.
            let same = |s: &Sent| (s.room == FILES) == (it.room == FILES);
            let mut count = self.sent.iter().filter(|s| same(s)).count();
            while count > KEEP_SENT {
                let Some(old) = self.sent.iter().position(same) else { break };
                if count <= 400 && self.sent[old].at.elapsed() <= KEEP_FOR { break }
                self.sent.remove(old);
                count -= 1;
            }
            it.bulk = Some(Bulk { mid: self.next_mid, zip, todo: [(0, body.len())].into(), body });
        }
        let b = it.bulk.as_mut()?;
        let (from, to) = b.todo.pop_front()?;
        let end = (from + size - HEAD - BULK_HEAD).min(to);
        if end < to {
            b.todo.push_front((end, to));
        }
        let done = b.todo.is_empty();
        c.push(BULK | if b.zip { Z } else { 0 } | if from == 0 { FIRST } else { 0 } | if done { LAST } else { 0 });
        c.extend_from_slice(&b.mid.to_be_bytes());
        c.extend_from_slice(&(from as u32).to_be_bytes());
        c.extend_from_slice(&(b.body.len() as u32).to_be_bytes());
        c.extend_from_slice(&b.body[from..end]);
        if it.room != FILES { self.progress = (!done).then_some((end, b.body.len())) }
        if done {
            self.items.remove(at);
        }
        Some((c, false))
    }
}

fn cursor(mut m: &[u8]) -> Option<(u64, &[u8])> {
    if get_uint(&mut m)? != MSG_AWARENESS { return None }
    let mut u = get_bytes(&mut m)?;
    if !m.is_empty() || get_uint(&mut u)? != 1 { return None }
    let client = get_uint(&mut u)?;
    get_uint(&mut u)?;
    let state = get_bytes(&mut u)?;
    u.is_empty().then_some((client, state))
}

// ---------- Ghép mẩu ----------
struct Partial {
    started: Instant,
    room: u16,
    buf: Vec<u8>,
}
struct BulkIn {
    room: u16,
    zip: bool,
    buf: Vec<u8>,
    have: Ranges, // các đoạn đã nhận, xếp tăng dần, không chồng nhau
    touched: Instant,
    asked: Instant,
}
/// `from` = bên gửi: mã phiên của khách (khi là chủ phòng), hoặc 0 (khi là khách, chỉ có một chủ phòng)
#[derive(Default)]
pub struct Inbox {
    parts: HashMap<(u16, u16), Partial>,
    bulk: HashMap<(u16, u16), BulkIn>,
    done: VecDeque<(u16, u16)>,
}
#[derive(Debug, PartialEq)]
pub enum Got {
    None,
    Message { id: u16, room: u16, msg: Vec<u8>, zip: bool }, // zip: mở niêm phong rồi phải giải nén
    Broken { id: u16, room: u16 },
    Missing { from: u16, mid: u16, ranges: Ranges },
}

pub fn address(c: &[u8]) -> Option<(u16, u16)> {
    (c.len() >= HEAD).then(|| (u16::from_be_bytes([c[0], c[1]]), u16::from_be_bytes([c[2], c[3]])))
}
fn open_sealed(id: u16, room: u16, zip: bool, mut msg: Vec<u8>) -> Got {
    if msg.len() > 4 {
        let crc = msg.split_off(msg.len() - 4);
        if crc32fast::hash(&msg).to_be_bytes()[..] == crc[..] {
            return Got::Message { id, room, msg, zip };
        }
    }
    Got::Broken { id, room }
}
impl BulkIn {
    fn add(&mut self, mut a: usize, mut b: usize) {
        // mọi đoạn chạm vào [a, b] gộp lại làm một
        let i = self.have.partition_point(|r| r.1 < a);
        if self.have.get(i).is_some_and(|r| r.0 <= a && r.1 >= b) { return }
        self.touched = Instant::now();
        let j = self.have.partition_point(|r| r.0 <= b);
        if i < j {
            (a, b) = (a.min(self.have[i].0), b.max(self.have[j - 1].1));
        }
        self.have.splice(i..j, [(a, b)]);
    }
    fn missing(&self) -> Ranges {
        let mut at = 0;
        let mut out = vec![];
        for &(a, b) in &self.have {
            if a > at {
                out.push((at, a));
            }
            at = b;
        }
        if at < self.buf.len() {
            out.push((at, self.buf.len()));
        }
        out.truncate(40); // đủ nhỏ để lệnh xin bù đi theo làn thường
        out
    }
}

impl Inbox {
    pub fn feed(&mut self, from: u16, c: &[u8]) -> Got {
        let Some((id, room)) = address(c) else { return Got::None };
        let (flags, data) = (c[4], &c[HEAD..]);
        if flags & BULK != 0 {
            return self.feed_bulk(from, id, room, flags, data);
        }
        if data.is_empty() { return Got::None }
        let key = (from, id);
        if flags & FIRST != 0 {
            if self.parts.len() >= OPEN_MAX * 3 && !self.parts.contains_key(&key) { return Got::None }
            self.parts.insert(key, Partial { started: Instant::now(), room, buf: vec![] });
        }
        let Some(p) = self.parts.get_mut(&key) else { return Got::None };
        // mẩu của phòng khác chen vào = mất mẩu đầu/cuối ở giữa
        if p.room != room || p.buf.len().saturating_add(data.len()) > BULK_MIN + 8 + 4 + EXTRA {
            self.parts.remove(&key);
            return Got::Broken { id, room };
        }
        p.buf.extend_from_slice(data);
        if flags & LAST == 0 {
            return Got::None;
        }
        open_sealed(id, room, false, self.parts.remove(&key).unwrap().buf)
    }

    fn feed_bulk(&mut self, from: u16, id: u16, room: u16, flags: u8, data: &[u8]) -> Got {
        let Some((h, data)) = data.split_first_chunk::<BULK_HEAD>() else { return Got::None };
        let mid = u16::from_be_bytes([h[0], h[1]]);
        let at = u32::from_be_bytes([h[2], h[3], h[4], h[5]]) as usize;
        let total = u32::from_be_bytes([h[6], h[7], h[8], h[9]]) as usize;
        let key = (from, mid);
        let Some(end) = at.checked_add(data.len()).filter(|e| *e <= total && total <= message_limit(room) && !data.is_empty()) else { return Got::None };
        if self.done.contains(&key) {
            return Got::None;
        }
        let now = Instant::now();
        let zip = flags & Z != 0;
        if self.bulk.get(&key).is_some_and(|b| b.buf.len() != total || b.room != room || b.zip != zip) {
            self.bulk.remove(&key); // mã bị dùng lại
        }
        if !self.bulk.contains_key(&key) {
            let held = |all: bool| self.bulk.iter().filter(|(k, _)| all || k.0 == from).fold((0, 0), |(n, sum), (_, b)| (n + 1, sum + b.buf.len()));
            let (mine, all) = (held(false), held(true));
            if all.0 >= 3 * OPEN_MAX || mine.0 >= OPEN_MAX || mine.1 + total > HOLD_MAX || all.1 + total > HOLD_ALL {
                return Got::None; // quá nhiều thứ đang dở; hỏi đồng bộ định kỳ sẽ lấy lại sau
            }
            self.bulk.insert(key, BulkIn { room, zip, buf: vec![0; total], have: vec![], touched: now, asked: now.checked_sub(ASK_AGAIN).unwrap_or(now) });
        }
        let Some(b) = self.bulk.get_mut(&key) else { return Got::None };
        b.buf[at..end].copy_from_slice(data);
        b.add(at, end);
        if b.have.len() > HOLES_MAX {
            self.bulk.remove(&key);
            return Got::Broken { id, room };
        }
        if b.have == [(0, total)] {
            let b = self.bulk.remove(&key).unwrap();
            self.done.push_back(key);
            if self.done.len() > 32 {
                self.done.pop_front();
            }
            return open_sealed(id, room, b.zip, b.buf);
        }
        if flags & LAST != 0 && b.asked.elapsed() >= ASK_AGAIN {
            b.asked = now;
            return Got::Missing { from, mid, ranges: b.missing() };
        }
        Got::None
    }

    /// Gọi đều đặn: những thông điệp nặng im lặng quá lâu mà chưa đủ thì xin bù
    pub fn stalled(&mut self) -> Vec<(u16, u16, Ranges)> {
        self.parts.retain(|_, p| p.started.elapsed() < Duration::from_secs(30));
        self.bulk.retain(|_, b| b.touched.elapsed() < Duration::from_secs(30));
        let late = self.bulk.iter_mut().filter(|(_, b)| b.touched.elapsed() >= ASK_AGAIN && b.asked.elapsed() >= ASK_AGAIN);
        late.map(|((from, mid), b)| {
            b.asked = Instant::now();
            (*from, *mid, b.missing())
        })
        .collect()
    }
    /// Bên gửi không còn giữ: bỏ, trả về phòng để hỏi đồng bộ lại
    pub fn give_up(&mut self, from: u16, mid: u16) -> Option<u16> {
        self.bulk.remove(&(from, mid)).map(|b| b.room)
    }
    pub fn receiving(&self, from: u16, room: u16) -> bool {
        self.bulk.iter().any(|(&(sid, _), b)| sid == from && b.room == room)
    }
    pub fn has_bulk(&self) -> bool { !self.bulk.is_empty() }
    pub fn progress(&self) -> Option<(usize, usize)> {
        self.bulk.values().find(|b| b.room != FILES).map(|b| (b.have.iter().map(|(a, b)| b - a).sum(), b.buf.len()))
    }
    pub fn drop_doc(&mut self, from: u16, room: u16) {
        self.parts.retain(|(f, _), p| *f != from || p.room != room);
        self.bulk.retain(|(f, _), p| *f != from || p.room != room);
    }
    pub fn drop_for(&mut self, from: u16) {
        self.parts.retain(|k, _| k.0 != from);
        self.bulk.retain(|k, _| k.0 != from);
        self.done.retain(|k| k.0 != from);
    }
    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drain(o: &mut Outbox, size: usize) -> Vec<Vec<u8>> {
        std::iter::from_fn(|| o.next_chunk(size)).collect()
    }

    /// byte trông như ngẫu nhiên (không nén được), luôn giống nhau, không có byte 0/1 ở đầu
    fn noise(len: usize) -> Vec<u8> {
        let mut x = 0x2545_f491_4f6c_dd1du64;
        (0..len).map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; 2 + (x >> 32) as u8 % 250 }).collect()
    }

    #[test]
    fn hash_matches_js() {
        // giá trị lấy từ roomHash() trong net.js
        assert_eq!(room_hash("dbg1"), 52760);
        assert_eq!(room_hash("abc-XYZ_09"), 54880);
    }

    #[test]
    fn roundtrip_every_size() {
        for size in [20, 180, 244, 495] {
            for len in [1, 228, 229, 230, 480, 481, 490, 491, 14, 15, 16, 171, 175, 2047, 2048, 2049, 100_000] {
                let msg = noise(len);
                let mut o = Outbox::default();
                o.push(9, 77, msg.clone());
                let mut i = Inbox::default();
                let chunks = drain(&mut o, size);
                assert!(chunks.iter().all(|c| c.len() <= size));
                let got: Vec<Got> = chunks.iter().map(|c| i.feed(0, c)).filter(|g| *g != Got::None).collect();
                assert_eq!(got, vec![Got::Message { id: 9, room: 77, msg, zip: false }], "size {size} len {len}");
            }
        }
    }

    #[test]
    fn typing_passes_an_image_in_flight() {
        let mut o = Outbox::default();
        let mut i = Inbox::default();
        let image = noise(50_000);
        o.push(BROADCAST, 5, image.clone());
        for _ in 0..10 {
            assert_eq!(i.feed(0, &o.next_chunk(180).unwrap()), Got::None);
        }
        assert!(i.progress().unwrap().1 > 50_000);
        o.push(BROADCAST, 5, b"\x02go".to_vec());
        assert_eq!(i.feed(0, &o.next_chunk(180).unwrap()), Got::Message { id: BROADCAST, room: 5, msg: b"\x02go".to_vec(), zip: false });
        let rest: Vec<Got> = drain(&mut o, 180).iter().map(|c| i.feed(0, c)).filter(|g| *g != Got::None).collect();
        assert_eq!(rest, vec![Got::Message { id: BROADCAST, room: 5, msg: image, zip: false }]);
    }

    #[test]
    fn only_lost_pieces_are_sent_again() {
        let msg = noise(60_000);
        let mut o = Outbox::default();
        o.push(BROADCAST, 2, msg.clone());
        let mut i = Inbox::default();
        let (mut total, mut got) = (0, Got::None);
        for (n, c) in drain(&mut o, 180).iter().enumerate() {
            total += 1;
            if n % 50 != 3 {
                got = i.feed(0, c);
            }
        }
        let Got::Missing { mid, ranges, .. } = got else { panic!("{got:?}") };
        assert!(o.resend(7, mid, &ranges));
        let again = drain(&mut o, 180);
        assert!(again.len() < total / 20, "gửi bù {} / {total}", again.len());
        let got = again.iter().map(|c| i.feed(0, c)).last().unwrap();
        assert_eq!(got, Got::Message { id: 7, room: 2, msg, zip: false });
        assert_eq!(i.feed(0, &again[0]), Got::None); // mẩu trùng sau khi đã xong
        assert!(!o.resend(7, mid.wrapping_add(9), &[(0, 5)]));
        assert!(o.resend(7, mid, &[(5, 1), (0, usize::MAX)]));
        assert!(o.next_chunk(180).is_none());
    }

    #[test]
    fn garbage_does_not_panic() {
        let mut i = Inbox::default();
        for n in 0..40u8 {
            for f in 0..32 {
                let mut c = vec![0, 1, 0, 2, f];
                c.extend(std::iter::repeat_n(n, n as usize));
                i.feed(0, &c);
            }
        }
        assert_eq!(get_uint(&mut &[0xff; 12][..]), None);
        assert_eq!(get_bytes(&mut &[200, 1, 5][..]), None);
    }

    #[test]
    fn chunk_fits_le_packets_and_never_exceeds_mtu() {
        for (mtu, size) in [(0, 20), (23, 20), (185, 182), (246, 243), (247, 244), (256, 244), (497, 244), (498, 495), (515, 495), (527, 495), (65535, 495)] {
            assert_eq!(chunk_for(mtu), size);
        }
        assert!((23..600).all(|m| chunk_for(m) <= m - 3));
    }

    #[test]
    fn squeezed_message_survives_loss_and_mixing() {
        let key = std::sync::Arc::new(crate::lock::Key::derive("mật khẩu", b"muoi"));
        let text = "Quang hợp là quá trình cây xanh dùng ánh sáng. ".repeat(4000).into_bytes();
        for sealed in [false, true] {
            let (mut o, mut i) = (Outbox::default(), Inbox::default());
            if sealed { o.key = Some((key.clone(), crate::lock::DOWN)) }
            o.push(BROADCAST, 5, text.clone());
            o.push(BROADCAST, 6, noise(9000)); // không nén được, đi sau
            let mut got = vec![];
            let mut take = |g: Got| if let Got::Message { room, msg, zip, .. } = g {
                let msg = if sealed { key.open(crate::lock::DOWN, room, &msg).unwrap() } else { msg };
                got.push((room, if zip { crate::zip::inflate(&msg, MAX_MSG).unwrap() } else { msg }));
            };
            let (mut n, mut mids) = (0, vec![]);
            while let Some(c) = o.next_chunk(495) {
                n += 1;
                assert_eq!(c[4] & Z != 0, is_bulk(&c) && c[3] == 5);
                if n == 2 { o.push(BROADCAST, 7, b"\x02go".to_vec()) }
                if n == 4 { continue } // mất một mẩu
                let g = i.feed(0, &c);
                if let Got::Missing { mid, ranges, .. } = g { mids.push((mid, ranges)) } else { take(g) }
            }
            for (mid, ranges) in mids { assert!(o.resend(9, mid, &ranges)) }
            while let Some(c) = o.next_chunk(244) { take(i.feed(0, &c)) }
            got.sort();
            assert_eq!(got, vec![(5, text.clone()), (6, noise(9000)), (7, b"\x02go".to_vec())]);
            assert!(n < 60, "đã nén: {n} mẩu");
        }
    }

    #[test]
    fn strangers_cannot_exhaust_memory() {
        let mut i = Inbox::default();
        let piece = |mid: u16, at: u32, total: u32, data: &[u8]| [&[0, 1, 0, 2, BULK][..], &mid.to_be_bytes(), &at.to_be_bytes(), &total.to_be_bytes(), data].concat();
        for mid in 0..500 { i.feed(1, &piece(mid, 0, 1 << 20, b"x")); }
        assert_eq!(i.bulk.len(), OPEN_MAX);
        for from in 2..500 { for mid in 0..3 { i.feed(from, &piece(mid, 0, MAX_MSG as u32, b"x")); } }
        assert!(i.bulk.values().map(|b| b.buf.len()).sum::<usize>() <= HOLD_ALL);
        i.drop_for(1);
        assert!(i.bulk.keys().all(|k| k.0 != 1));
        // vị trí vượt tổng, mẩu rỗng, tổng quá lớn
        let mut i = Inbox::default();
        for c in [piece(1, u32::MAX, u32::MAX, b"xy"), piece(1, 9, 10, b"xy"), piece(1, 0, 10, b""), piece(1, 0, 0, b""), piece(1, 0, MAX_MSG as u32 + 1, b"x")] {
            assert_eq!(i.feed(1, &c), Got::None);
        }
        assert!(i.bulk.is_empty());
        i.feed(1, &piece(2, 0, 100, b"x"));
        i.bulk.get_mut(&(1, 2)).unwrap().touched -= Duration::from_secs(601);
        i.feed(1, &piece(2, 1, 100, b"y"));
        i.stalled();
        assert_eq!(i.bulk[&(1, 2)].have, [(0, 2)]);
        i.bulk.get_mut(&(1, 2)).unwrap().touched -= Duration::from_secs(31);
        i.feed(1, &piece(2, 0, 100, b"xy"));
        i.feed(1, &[0, 1, 0, 2, FIRST, 1]);
        i.parts.get_mut(&(1, 1)).unwrap().started -= Duration::from_secs(31);
        i.stalled();
        assert!(i.bulk.is_empty() && i.parts.is_empty());
        // mẩu li ti rời rạc
        let r = (0..).map(|n| i.feed(1, &piece(1, n * 2, 1 << 20, b"x"))).take(HOLES_MAX + 1).last().unwrap();
        assert_eq!(r, Got::Broken { id: 1, room: 2 });
        assert!(i.bulk.is_empty());
    }

    #[test]
    fn ranges_merge_in_any_order() {
        let mut b = BulkIn { room: 1, zip: false, buf: vec![0; 100], have: vec![], touched: Instant::now(), asked: Instant::now() };
        for (x, y) in [(50, 60), (10, 20), (70, 80), (20, 30), (55, 75), (0, 5)] { b.add(x, y) }
        assert_eq!(b.have, [(0, 5), (10, 30), (50, 80)]);
        assert_eq!(b.missing(), [(5, 10), (30, 50), (80, 100)]);
        b.add(0, 100);
        assert_eq!(b.have, [(0, 100)]);
    }

    #[test]
    fn resend_only_to_the_addressee() {
        let mut o = Outbox::default();
        o.push(3, 2, noise(5000));
        let mid = { let c = drain(&mut o, 180); u16::from_be_bytes([c[0][5], c[0][6]]) };
        assert!(!o.resend(4, mid, &[(0, 10)]) && o.next_chunk(180).is_none());
        assert!(o.resend(3, mid, &[(0, 10)]) && o.next_chunk(180).is_some());
    }

    #[tokio::test]
    async fn typing_during_background_preparation() {
        let wake = std::sync::Arc::new(tokio::sync::Notify::new());
        let mut o = Outbox::default();
        o.push(3, 2, vec![7; 100_000]);
        o.prepare(wake.clone());
        assert!(o.items[0].preparing.is_some());
        o.push(3, 2, vec![9]);
        assert!(!is_bulk(&o.next_chunk(20).unwrap()));
        tokio::time::timeout(Duration::from_secs(5), wake.notified()).await.unwrap();
        assert_ne!(o.next_chunk(20).unwrap()[4] & Z, 0);
    }

    #[test]
    fn light_fragments_are_separate_by_sender() {
        let mut i = Inbox::default();
        let mut o = Outbox::default();
        o.push(7, 2, vec![3; 19]);
        let chunks = drain(&mut o, 20);
        i.feed(1, &chunks[0]);
        i.feed(2, &chunks[0]);
        i.drop_for(1);
        assert_eq!(i.feed(1, &chunks[1]), Got::None);
        assert!(matches!(i.feed(2, &chunks[1]), Got::Message { room: 2, .. }));
    }

    #[test]
    fn repair_counts_only_queued_bytes() {
        let mut o = Outbox::default();
        o.push(3, FILES, noise(12_288));
        drain(&mut o, 244);
        let mid = o.next_mid;
        assert_eq!(o.resend_loss(4, mid, &[(0, 1000)]), None);
        assert_eq!(o.resend_loss(3, mid, &[(0, 229), (0, 229), (500, 729), (0, usize::MAX)]), Some(3));
        assert_eq!(o.resend_loss(3, mid, &[(0, 1000)]), Some(0));
        drain(&mut o, 244);
        o.sent[0].retry = None;
        assert_eq!(o.resend_loss(3, mid, &[(0, 1000)]), Some(8));
    }

    #[test]
    fn bounded_repair() {
        let mut o = Outbox::default();
        o.push(3, 2, noise(5000));
        drain(&mut o, 180);
        let mid = o.next_mid;
        assert!(o.resend(3, mid, &[(0, 5); 41]));
        assert!(o.next_chunk(180).is_none());
        assert!(o.resend(3, mid, &[(4, 10), (0, 8), (0, 8)]));
        assert_eq!(o.next_chunk(180).unwrap().len(), 25);
        assert!(o.resend(3, mid, &[(0, 9)]) && o.next_chunk(180).is_none());
        o.sent[0].retry = None;
        o.sent[0].budget = 1;
        assert!(!o.resend(3, mid, &[(0, 9)]));
    }

    fn shared_key() -> std::sync::Arc<crate::lock::Key> {
        std::sync::Arc::new(crate::lock::Key::derive("bí mật 123", &(0..16).collect::<Vec<u8>>()))
    }
    fn sample_text() -> Vec<u8> {
        (0..400u64).map(|i| format!("Câu {}: quang hợp là quá trình cây xanh dùng ánh sáng. ", i * i * 7919)).collect::<String>().into_bytes()
    }
    #[test]
    fn squeezed_chunks_match_js() {
        // tạo bằng net.js: node test/nen.mjs --ghi
        let mut i = Inbox::default();
        let got = include_str!("../../test/nen-js.hex").lines().map(|l| i.feed(777, &crate::lock::unhex(l.trim()).unwrap())).last().unwrap();
        let Got::Message { id: 777, room: 258, msg, zip: true } = got else { panic!("{got:?}") };
        assert_eq!(crate::zip::inflate(&shared_key().open(crate::lock::UP, 258, &msg).unwrap(), MAX_MSG).unwrap(), sample_text());
    }
    #[test]
    #[ignore = "chỉ chạy khi đổi định dạng: tạo mẫu cho test/nen.mjs"]
    fn write_samples() {
        let mut o = Outbox { key: Some((shared_key(), crate::lock::DOWN)), ..Default::default() };
        o.push(777, 258, sample_text());
        o.push(777, 258, b"ab".repeat(1500));
        let hex: String = drain(&mut o, 495).iter().map(|c| crate::lock::hex(c) + "\n").collect();
        std::fs::write("../test/nen-rust.hex", hex).unwrap();
    }

    #[test]
    fn files_go_last() {
        let mut o = Outbox::default();
        let room = |c: Vec<u8>| address(&c).unwrap().1;
        o.push(1, FILES, vec![1; 100]); // mẩu ngắn cũng không được chen vào làn thường
        o.push(1, FILES, vec![1; 12_000]);
        assert_eq!(o.items.len(), 2, "mẩu tệp không bị hiểu nhầm là con trỏ rồi gộp mất");
        assert_eq!(room(o.next_chunk(60).unwrap()), FILES);
        o.push(1, 5, noise(5000));
        o.push(1, 5, b"\x02go".to_vec());
        assert_eq!(room(o.next_chunk(60).unwrap()), 5);
        while o.items.iter().any(|i| i.room == 5) { assert_eq!(room(o.next_chunk(60).unwrap()), 5) }
        assert!(o.progress.is_none() && o.has_files());
        for _ in 0..40 { o.push(1, FILES, vec![1; 3000]) }
        while o.next_chunk(244).is_some() {}
        assert!(o.resend(1, 2, &[(0, 50)]), "mẩu tệp không đẩy mất tài liệu đang chờ gửi bù");
        assert_eq!(room(o.next_chunk(60).unwrap()), 5);
    }
}
