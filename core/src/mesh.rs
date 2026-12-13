//! Phần không dính tới Bluetooth của "lưới": ai giữ phòng tiếp khi chủ phòng rời đi (đang dùng trong app),
//! và lưới nhiều chặng (mới chỉ chạy trong giả lập, nằm ở cuối file trong cfg(test)). Thiết kế: docs/luoi.md.
use serde_json::{json, Value};
use std::time::Duration;

/// Mất chủ phòng đột ngột thì máy đứng đầu đợi chừng này rồi mới lên thay. Một vòng nối lại trên Bluetooth thật
/// = nghỉ 2 giây + quét 4 giây + nối và đọc tên vài giây, nên chủ phòng chỉ chập chờn vẫn còn kịp quay lại.
pub const PATIENCE: Duration = Duration::from_secs(10);
/// Máy sau đợi thêm chừng này so với máy trước: đủ để máy trước bật phát (tới 8 giây) và bị quét thấy (4 giây).
pub const EACH: Duration = Duration::from_secs(15);
const MAX_HEIRS: usize = 5; // danh sách phải vừa một hai mẩu Bluetooth
const NAME_MAX: usize = 32;
/// Nhiệm kỳ của phòng mới mở. Máy lên thay giữ số lẻ ngay dưới chủ cũ cho tới khi có người vào, rồi mới vượt lên trên.
pub const FIRST_TERM: u32 = 2;

#[derive(Clone, Default, PartialEq, Debug)]
pub struct Who {
    pub id: String,
    pub name: String,
}
impl Who {
    /// Tên và mã do máy khác tự khai: cắt ngắn, bỏ ký tự điều khiển, mã phải đúng dạng
    pub fn read(id: &Value, name: &Value) -> Option<Self> {
        let id = id.as_str().filter(|i| valid_mark(i))?.to_string();
        Some(Self { id, name: clean_name(name.as_str()?) })
    }
}
pub fn clean_name(s: &str) -> String {
    let s: String = s.chars().filter(|c| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}')).take(NAME_MAX).collect();
    s.trim().to_string()
}
/// Mã ngẫu nhiên của một máy hoặc một phòng: 16 chữ số hex
pub fn new_mark() -> String {
    uuid::Uuid::new_v4().simple().to_string()[16..].to_string()
}
pub fn valid_salt(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|c| c.is_ascii_hexdigit())
}
pub fn valid_mark(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|c| c.is_ascii_hexdigit())
}

/// Hai chủ phòng của cùng một phòng: ai giữ? Nhiệm kỳ cao hơn thắng, bằng nhau thì mã nhỏ hơn. Hai bên luôn tính ra cùng một kết quả.
pub fn wins(a: (u32, &str), b: (u32, &str)) -> bool {
    a.0 > b.0 || (a.0 == b.0 && a.1 < b.1)
}
/// Máy lên thay chưa có ai theo: thua chủ cũ (có khi chỉ mình nó lạc sóng)
pub fn heir_term(old: u32) -> u32 {
    old.saturating_sub(1) | 1
}
/// Có người vào phòng của máy lên thay: từ giờ thắng chủ cũ
pub fn joined_term(term: u32) -> u32 {
    if term % 2 == 1 { term.saturating_add(3) } else { term }
}
/// Tên đọc được lúc quét có thể bị gói quảng bá cắt ngắn
#[cfg(test)]
pub fn same_name(seen: &str, want: &str) -> bool {
    !seen.is_empty() && !want.is_empty() && (want.starts_with(seen) || seen.starts_with(want))
}

/// Những gì một máy biết về phòng đang ở: ai là chủ, ai lần lượt lên thay
#[derive(Clone, Default, PartialEq, Debug)]
pub struct Crew {
    pub room: String,
    pub term: u32,
    pub host: Who,
    pub heirs: Vec<Who>,
}
impl Crew {
    pub fn to_json(&self) -> Value {
        let list: Vec<_> = self.heirs.iter().take(MAX_HEIRS).map(|h| json!([h.id, h.name])).collect();
        json!({"t": "heirs", "room": self.room, "term": self.term, "id": self.host.id, "name": self.host.name, "list": list})
    }
    pub fn read(m: &Value) -> Option<Self> {
        let heirs = m["list"].as_array()?.iter().take(MAX_HEIRS).filter_map(|h| Who::read(&h[0], &h[1])).collect();
        let room = m["room"].as_str().filter(|r| valid_mark(r))?.to_string();
        Some(Self { room, term: u32::try_from(m["term"].as_u64()?).ok()?, host: Who::read(&m["id"], &m["name"])?, heirs })
    }
    /// Đến lượt máy `me` lên giữ phòng chưa? `told` = chủ phòng có báo trước khi đi
    pub fn due(&self, me: &str, waited: Duration, told: bool) -> bool {
        let first = if told { Duration::ZERO } else { PATIENCE };
        self.heirs.iter().take(MAX_HEIRS).position(|h| h.id == me).is_some_and(|rank| waited >= first + EACH * rank as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn who(n: u8) -> Who {
        Who { id: format!("{n:016x}"), name: format!("MAY-{n}") }
    }

    #[test]
    fn heirs_take_turns() {
        let c = Crew { room: new_mark(), term: 2, host: who(0), heirs: vec![who(1), who(2)] };
        let at = |n: u8, s: u64, told| c.due(&who(n).id, Duration::from_secs(s), told);
        assert!(at(1, 0, true) && !at(2, 0, true) && at(2, 15, true));
        assert!(!at(1, 9, false) && at(1, 10, false) && !at(2, 24, false) && at(2, 25, false));
        assert!(!at(9, 9999, true)); // không có tên trong danh sách (bản web, người chưa vào phòng): không bao giờ lên
        assert_eq!(Crew::read(&c.to_json()), Some(c));
    }
    #[test]
    fn two_hosts_agree_on_who_yields() {
        let (a, b, c) = (who(1).id, who(2).id, who(3).id);
        let lone = heir_term(FIRST_TERM);
        assert!(wins((FIRST_TERM, &b), (lone, &a))); // máy lên thay một mình: nhường chủ cũ
        assert!(wins((joined_term(lone), &b), (FIRST_TERM, &a))); // đã có người theo: chủ cũ nhường
        assert_eq!(joined_term(joined_term(lone)), joined_term(lone));
        let second = joined_term(heir_term(joined_term(lone)));
        assert!(second > joined_term(lone));
        for (x, y) in [((4, &a), (4, &b)), ((1, &a), (4, &c)), ((u32::MAX, &a), (0, &b))] {
            assert_ne!(wins((x.0, x.1), (y.0, y.1)), wins((y.0, y.1), (x.0, x.1)));
        }
        assert_eq!((heir_term(0), joined_term(u32::MAX)), (1, u32::MAX));
    }
    #[test]
    fn strangers_words_are_cleaned() {
        assert_eq!(clean_name("  MÁY\n\u{202e}của\u{0} An  "), "MÁYcủa An");
        assert_eq!(clean_name(&"x".repeat(500)).len(), NAME_MAX);
        let junk = json!({"room": "../x", "term": 1, "id": "1", "name": "x", "list": []});
        assert_eq!(Crew::read(&junk), None);
        assert_eq!(Crew::read(&json!({"room": new_mark(), "term": u64::MAX, "id": new_mark(), "name": "x", "list": []})), None);
        assert!(same_name("LAPTOP-CUA-NGUY", "LAPTOP-CUA-NGUYEN-AN") && !same_name("", "A") && !same_name("B", "A"));
    }
}

// ============================================================ LƯỚI NHIỀU CHẶNG (chỉ trong giả lập)
/// Mỗi máy nối với vài hàng xóm và chuyển tiếp. Phần `Node` không biết gì về giờ giấc hay sóng: giả lập đưa thư tới
/// và chở thư đi, nên khi làm thật chỉ phải thay lớp chở thư.
#[cfg(test)]
mod lattice {
    use crate::wire::{get_bytes, get_uint, put_bytes, put_uint};
    use std::collections::{BTreeMap, BTreeSet};
    use std::sync::{Arc, Mutex};
    use yrs::updates::{decoder::Decode, encoder::Encode};
    use yrs::{Doc, GetString, ReadTxn, StateVector, Text, Transact, Update};

    pub const CURSOR_TTL: u8 = 5; // đủ cho lưới 10 máy, mỗi máy 3 đường nối
    const ALIVE_GONE: u64 = 7000;
    const START: u64 = 10_000; // bắt đầu gõ, sau khi lưới đã nối xong

    #[derive(Clone)]
    pub enum Msg {
        Update(Vec<u8>),
        Digest(u32),        // mã kiểm của toàn bộ trạng thái: giống nhau thì khỏi đối chiếu
        Ask(Vec<u8>, bool), // vector trạng thái; true = hỏi ngược lại luôn
        Give(Vec<u8>),
        Alive(u8, u32), // máy nào còn trong lưới, số thứ tự
        Cursor(u8, u32, u8, Vec<u8>),
    }
    impl Msg {
        /// Số byte trên sóng: nội dung + 1 byte loại + đầu mẩu 5 byte + CRC 4 byte, cắt theo mẩu 244
        pub fn size(&self) -> usize {
            let n = match self {
                Msg::Update(b) | Msg::Ask(b, _) | Msg::Give(b) => b.len() + 3,
                Msg::Digest(_) => 5,
                Msg::Alive(..) => 4,
                Msg::Cursor(_, _, _, b) => b.len() + 5,
            } + 4;
            n + n.div_ceil(239) * 5
        }
        pub fn upkeep(&self) -> bool {
            matches!(self, Msg::Digest(_) | Msg::Alive(..))
        }
    }

    /// Chọn thêm một hàng xóm để nối, hoặc None. `seen` = (máy, số chỗ trống của nó) đang thấy trên sóng.
    /// 1. Máy thấy trên sóng mà trong lưới không nghe nhắc tới = đang ở mảnh khác: phải nối, để các mảnh liền lại.
    /// 2. Còn dư chỗ thì thêm một đường dự phòng, nhưng luôn chừa một chỗ cho việc (1).
    pub fn choose(links: &BTreeSet<u8>, seen: &[(u8, usize)], inside: &BTreeSet<u8>, cap: usize) -> Option<u8> {
        let free = cap.saturating_sub(links.len());
        let open = || seen.iter().filter(|(v, room)| *room > 0 && !links.contains(v));
        let best = |it: &mut dyn Iterator<Item = &(u8, usize)>| it.max_by_key(|(v, room)| (*room, u8::MAX - v)).map(|x| x.0);
        if free > 0 {
            if let Some(v) = best(&mut open().filter(|(v, _)| !inside.contains(v))) { return Some(v) }
        }
        if free > 1 && links.len() < 2 { return best(&mut open().filter(|(_, room)| *room > 1)) }
        None
    }
    /// Hết chỗ mà lại thấy một máy lạc bên ngoài, và không ai trong mảnh của mình còn chỗ cho nó: bỏ một đường thừa.
    /// `spare` = các hàng xóm mà mình vẫn nghe được qua ngả khác, tức bỏ đường nối thẳng thì lưới vẫn liền.
    pub fn shed(links: &BTreeSet<u8>, seen: &[(u8, usize)], inside: &BTreeSet<u8>, spare: &BTreeSet<u8>, cap: usize) -> Option<u8> {
        let lost = seen.iter().any(|(v, _)| !inside.contains(v) && !links.contains(v));
        let helped = seen.iter().any(|(v, room)| *room > 0 && inside.contains(v));
        if links.len() < cap || !lost || helped { return None }
        links.intersection(spare).next().copied()
    }

    pub struct Node {
        pub id: u8,
        pub doc: Doc,
        delta: Arc<Mutex<Vec<Vec<u8>>>>,
        pub links: BTreeSet<u8>,
        alive: BTreeMap<u8, (u32, u64)>,
        via: BTreeMap<(u8, u8), u64>, // (máy, nghe qua hàng xóm nào) -> lúc nào
        cursors: BTreeMap<u8, u32>,
        asked: BTreeMap<u8, u32>, // lần trước hỏi hàng xóm này thì bản của mình có mã kiểm nào
        seq: u32,
        pub out: Vec<(u8, Msg)>,
        pub dupes: usize,
    }
    impl Node {
        pub fn new(id: u8) -> Self {
            let doc = Doc::with_client_id(id as u64 + 1);
            let delta = Arc::new(Mutex::new(vec![]));
            let d = delta.clone();
            doc.observe_update_v1("mesh", move |_, e| d.lock().unwrap().push(e.update.clone())).unwrap();
            Self { id, doc, delta, links: BTreeSet::new(), alive: BTreeMap::new(), via: BTreeMap::new(), asked: BTreeMap::new(), cursors: BTreeMap::new(), seq: 0, out: vec![], dupes: 0 }
        }
        pub fn text(&self) -> String {
            self.doc.get_or_insert_text("t").get_string(&self.doc.transact())
        }
        pub fn vector(&self) -> StateVector {
            self.doc.transact().state_vector()
        }
        pub fn digest(&self) -> u32 {
            let s = self.doc.transact().snapshot();
            let mut b = vec![];
            for (c, k) in s.state_map.iter().map(|(c, k)| (c.to_string(), *k)).collect::<BTreeMap<_, _>>() {
                b.extend(c.bytes());
                put_uint(&mut b, k as u64);
            }
            put_bytes(&mut b, &s.delete_set.encode_v1());
            crc32fast::hash(&b)
        }
        fn flood(&mut self, m: Msg, except: Option<u8>) {
            for &n in self.links.iter().filter(|n| Some(**n) != except) {
                self.out.push((n, m.clone()));
            }
        }
        fn ask(&mut self, to: u8, back: bool) {
            let sv = self.vector().encode_v1();
            self.out.push((to, Msg::Ask(sv, back)));
        }
        pub fn link_up(&mut self, n: u8) {
            self.links.insert(n);
            self.ask(n, false);
        }
        pub fn link_down(&mut self, n: u8) {
            self.links.remove(&n);
        }
        /// Người dùng gõ/xoá một chữ
        pub fn type_at(&mut self, pos: f64, ch: char, delete: bool) {
            let t = self.doc.get_or_insert_text("t");
            {
                let mut tx = self.doc.transact_mut();
                let len = t.len(&tx);
                let at = (pos * len as f64) as u32;
                if delete && len > 0 { t.remove_range(&mut tx, at.min(len - 1), 1) } else { t.insert(&mut tx, at, &ch.to_string()) }
            }
            self.pass_on(None);
        }
        pub fn move_cursor(&mut self) {
            self.seq += 1;
            self.cursors.insert(self.id, self.seq);
            self.flood(Msg::Cursor(self.id, self.seq, CURSOR_TTL, vec![0; 60]), None);
        }
        /// Chuyển tiếp đúng phần vừa làm thay đổi bản của mình. Thư trùng không đổi gì nên dừng ở đây, không chạy vòng quanh.
        fn pass_on(&mut self, except: Option<u8>) -> bool {
            let news = std::mem::take(&mut *self.delta.lock().unwrap());
            for d in &news {
                self.flood(Msg::Update(d.clone()), except);
            }
            !news.is_empty()
        }
        fn apply(&mut self, from: u8, b: &[u8]) -> bool {
            let Ok(u) = Update::decode_v1(b) else { return false };
            let before = self.doc.transact().snapshot();
            if self.doc.transact_mut().apply_update(u).is_err() { return false }
            if before == self.doc.transact().snapshot() {
                self.delta.lock().unwrap().clear();
                return false;
            }
            self.pass_on(Some(from))
        }
        pub fn receive(&mut self, from: u8, m: Msg, now: u64) {
            match m {
                Msg::Update(b) => {
                    // hụt một cập nhật ở giữa: xin phần thiếu từ chính máy vừa gửi
                    let fresh = self.apply(from, &b);
                    let gap = self.doc.transact().has_missing_updates();
                    if gap { self.ask(from, false) } else if !fresh { self.dupes += 1 }
                }
                Msg::Give(b) => { self.apply(from, &b); }
                Msg::Ask(sv, back) => {
                    let Ok(sv) = StateVector::decode_v1(&sv) else { return };
                    let diff = self.doc.transact().encode_state_as_update_v1(&sv);
                    self.out.push((from, Msg::Give(diff)));
                    if back { self.ask(from, false) }
                }
                // Hỏi rồi mà bản của mình không nhích, vẫn khác nhau: một cập nhật đã mất hẳn cùng người viết ra nó để lại
                // lỗ hổng trong vector trạng thái, và phần chênh tính theo vector đó bị thiếu. Xin trọn bản của hàng xóm.
                Msg::Digest(h) => {
                    let mine = self.digest();
                    if h == mine { self.asked.remove(&from); return }
                    if self.asked.insert(from, mine) == Some(mine) {
                        self.out.push((from, Msg::Ask(StateVector::default().encode_v1(), true)));
                    } else { self.ask(from, true) }
                }
                Msg::Alive(id, seq) => {
                    self.via.insert((id, from), now);
                    if id != self.id && self.alive.get(&id).is_none_or(|(s, _)| seq > *s) {
                        self.alive.insert(id, (seq, now));
                        self.flood(Msg::Alive(id, seq), Some(from));
                    }
                }
                Msg::Cursor(id, seq, ttl, b) => {
                    if id != self.id && self.cursors.get(&id).is_none_or(|s| seq > *s) {
                        self.cursors.insert(id, seq);
                        if ttl > 1 { self.flood(Msg::Cursor(id, seq, ttl - 1, b), Some(from)) }
                    }
                }
            }
        }
        /// Các máy còn nghe thấy qua lưới
        pub fn inside(&self, now: u64) -> BTreeSet<u8> {
            self.alive.iter().filter(|(_, (_, at))| at + ALIVE_GONE > now).map(|(i, _)| *i).collect()
        }
        /// Hàng xóm vẫn nghe được qua ngả khác
        pub fn spare(&self, now: u64) -> BTreeSet<u8> {
            self.via.iter().filter(|((id, by), at)| id != by && self.links.contains(id) && self.links.contains(by) && **at + 5000 > now).map(|((id, _), _)| *id).collect()
        }
        pub fn beat(&mut self) {
            self.seq += 1;
            self.flood(Msg::Alive(self.id, self.seq), None);
        }
        pub fn compare(&mut self) {
            let h = self.digest();
            self.flood(Msg::Digest(h), None);
        }
    }

    // ------------------------------------------------------------ giả lập tất định
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn unit(&mut self) -> f64 { (self.next() >> 11) as f64 / (1u64 << 53) as f64 }
        fn within(&mut self, a: u64, b: u64) -> u64 { a + self.next() % (b - a) }
    }
    #[derive(Default, PartialEq, Debug, Clone)]
    pub struct Stats { total: usize, bytes: usize, upkeep: usize, sync: usize, cursor: usize, dupes: usize, busiest: usize, spread: Vec<u64>, healed: u64, degree: usize, sheds: usize }
    pub struct Plan { n: u8, star: bool, cap: usize, seed: u64, typists: u8, loss: f64, leave: &'static [(u64, u8)], split: Option<(u64, u64)>, typing: u64 }

    /// Chạy theo từng mili giây. Mỗi máy có một bộ thu phát: 30 KB/giây, thư sau chờ thư trước; mỗi chặng trễ 15-45 ms.
    /// Trả về số đo, và khẳng định mọi máy còn lại giống hệt nhau.
    pub fn run(p: &Plan) -> Stats {
        let mut rng = Rng(p.seed * 7919 + 13);
        // Cùng lịch gõ cho cả hình sao và lưới, bất kể số lần gieo số trên đường truyền.
        let mut keys = Rng(p.seed * 3571 + 1);
        let mut nodes: Vec<Node> = (0..p.n).map(Node::new).collect();
        let mut on: BTreeSet<u8> = (0..p.n).collect();
        let mut air: BTreeMap<(u64, u64), (u8, u8, Msg)> = BTreeMap::new();
        let (mut radio, mut order) = (vec![0u64; p.n as usize], 0u64);
        let mut last = BTreeMap::new(); // mỗi đường nối giữ đúng thứ tự thư
        let mut sent = vec![0usize; p.n as usize];
        let mut dialing: Vec<(u64, u8, u8)> = vec![];
        let mut marks: Vec<(u8, u32, u64, BTreeSet<u8>)> = vec![];
        let mut st = Stats::default();
        let end = p.typing + 60_000;
        let mut now = 0;
        while now < end {
            let cut = |a: u8, b: u8| p.split.is_some_and(|(x, y)| (x..y).contains(&now) && (a < p.n / 2) != (b < p.n / 2));
            for &(_, who) in p.leave.iter().filter(|l| l.0 == now) {
                on.remove(&who); // rời đột ngột, không chào
            }
            // Chỉ có thể mất đường lúc máy rời hoặc bắt đầu chia mạng.
            if p.leave.iter().any(|l| l.0 == now) || p.split.is_some_and(|s| s.0 == now) {
                for a in 0..p.n {
                    for b in nodes[a as usize].links.clone() {
                        if !on.contains(&a) || !on.contains(&b) || cut(a, b) {
                            nodes[a as usize].link_down(b);
                            nodes[b as usize].link_down(a);
                        }
                    }
                }
            }
            // tìm hàng xóm
            for &a in &on {
                if !(now + a as u64 * 97).is_multiple_of(1000) || dialing.iter().any(|d| d.1 == a || d.2 == a) { continue }
                if !p.star {
                    let seen: Vec<_> = on.iter().filter(|b| **b != a && !cut(a, **b)).map(|b| (*b, p.cap - nodes[*b as usize].links.len())).collect();
                    let me = &nodes[a as usize];
                    if let Some(b) = shed(&me.links, &seen, &me.inside(now), &me.spare(now), p.cap) {
                        nodes[a as usize].link_down(b);
                        nodes[b as usize].link_down(a);
                        st.sheds += 1;
                    }
                }
                let pick = if p.star { (a != 0 && nodes[a as usize].links.is_empty()).then_some(0) } else {
                    let seen: Vec<_> = on.iter().filter(|b| **b != a && !cut(a, **b)).map(|b| (*b, p.cap - nodes[*b as usize].links.len())).collect();
                    choose(&nodes[a as usize].links, &seen, &nodes[a as usize].inside(now), p.cap)
                };
                if let Some(b) = pick { dialing.push((now + rng.within(1000, 2500), a, b)) }
            }
            for (_, a, b) in dialing.extract_if(.., |d| d.0 <= now) {
                let full = |x: u8| nodes[x as usize].links.len() >= if p.star { usize::MAX } else { p.cap };
                if !on.contains(&a) || !on.contains(&b) || cut(a, b) || full(a) || full(b) { continue }
                nodes[a as usize].link_up(b);
                nodes[b as usize].link_up(a);
            }
            // gõ
            for &a in on.iter().filter(|a| **a < p.typists) {
                if (START..START + p.typing).contains(&now) && keys.next().is_multiple_of(250) {
                    let (pos, del) = (keys.unit(), keys.unit() < 0.1);
                    let before = nodes[a as usize].vector().get(&nodes[a as usize].doc.client_id());
                    nodes[a as usize].type_at(pos, (b'a' + a) as char, del);
                    let after = nodes[a as usize].vector().get(&nodes[a as usize].doc.client_id());
                    if after > before { marks.push((a, after, now, [a].into())) }
                    if keys.next().is_multiple_of(3) { nodes[a as usize].move_cursor() }
                }
            }
            for &a in &on {
                if !p.star && (now + a as u64 * 211).is_multiple_of(2000) { nodes[a as usize].beat() }
                if (now + a as u64 * 503).is_multiple_of(5000) { nodes[a as usize].compare() }
            }
            // chở thư
            while air.first_key_value().is_some_and(|((at, _), _)| *at <= now) {
                let (_, (from, to, m)) = air.pop_first().unwrap();
                if !nodes[to as usize].links.contains(&from) { continue }
                let changes = matches!(m, Msg::Update(_) | Msg::Give(_));
                nodes[to as usize].receive(from, m, now);
                if changes {
                    let v = nodes[to as usize].vector();
                    for k in marks.iter_mut().filter(|k| !k.3.contains(&to)) {
                        if v.get(&nodes[k.0 as usize].doc.client_id()) >= k.1 {
                            k.3.insert(to);
                            st.spread.push(now - k.2);
                        }
                    }
                }
            }
            for a in 0..p.n {
                for (to, m) in std::mem::take(&mut nodes[a as usize].out) {
                    let size = m.size();
                    st.total += 1;
                    if m.upkeep() { st.upkeep += size } else {
                        match m { Msg::Update(_) => { st.bytes += size } Msg::Cursor(..) => st.cursor += size, _ => st.sync += size }
                    }
                    sent[a as usize] += size;
                    let free = &mut radio[a as usize];
                    *free = (*free).max(now) + 1 + size as u64 / 30;
                    let arrive = (*free + rng.within(15, 45)).max(*last.get(&(a, to)).unwrap_or(&0));
                    last.insert((a, to), arrive);
                    order += 1;
                    // Rơi một mẩu là mất cả thư. Vector sẽ bù phần thiếu.
                    if (0..size.div_ceil(244)).all(|_| rng.unit() >= p.loss) { air.insert((arrive, order), (a, to, m)); }
                }
            }
            st.degree = st.degree.max(on.iter().map(|a| nodes[*a as usize].links.len()).max().unwrap_or(0));
            let same = || { let f = nodes[*on.first().unwrap() as usize].digest(); on.iter().all(|a| nodes[*a as usize].digest() == f) };
            if now > START + p.typing && now.is_multiple_of(50) && st.healed == 0 && same() { st.healed = now - START - p.typing }
            now += 1;
        }
        let first = &nodes[*on.first().unwrap() as usize];
        let map: Vec<_> = on.iter().map(|a| (a, &nodes[*a as usize].links)).collect();
        for a in &on {
            let x = &nodes[*a as usize];
            assert_eq!(x.text(), first.text(), "máy {a} khác, hạt giống {}, {} máy, {map:?}", p.seed, p.n);
            assert!(x.doc.transact().snapshot() == first.doc.transact().snapshot());
            // chữ của máy còn lại không được mất
            let c = x.doc.client_id();
            assert_eq!(first.vector().get(&c), x.vector().get(&c));
        }
        st.dupes = nodes.iter().map(|n| n.dupes).sum();
        st.busiest = *sent.iter().max().unwrap();
        st.spread.sort_unstable();
        st
    }
    impl Stats {
        fn line(&self, name: &str) -> String {
            let q = |f: f64| self.spread.get(((self.spread.len() as f64 - 1.0) * f) as usize).copied().unwrap_or(0);
            format!("{name:<30} {:>6} {:>8.1} {:>8.1} {:>8.1} {:>8.1} {:>6} {:>10.1} {:>6} {:>6} {:>8} {:>8}", self.total, (self.bytes + self.cursor + self.sync + self.upkeep) as f64 / 1e3, self.cursor as f64 / 1e3, self.sync as f64 / 1e3,
                self.upkeep as f64 / 1e3, self.dupes, self.busiest as f64 / 1e3, q(0.5), q(0.95), self.spread.last().unwrap_or(&0), self.healed)
        }
    }
    const HEAD: &str = "                                  thư   KB tổng   KB trỏ    KB bù  KB nhịp  trùng KB máy bận   giữa    95% lâu nhất  yên sau";

    #[test]
    fn mesh_against_star() {
        println!("3 người gõ 30 giây, không mất thư (thời gian: ms)\n{HEAD}");
        for n in [5, 7, 10] {
            for star in [true, false] {
                let p = Plan { n, star, cap: 3, seed: n as u64, typists: 3, loss: 0.0, leave: &[], split: None, typing: 30_000 };
                let s = run(&p);
                println!("{}", s.line(&format!("{n} máy, {}", if star { "hình sao" } else { "lưới" })));
                assert!(star || s.degree <= 3);
                assert_eq!(s, run(&p), "cùng hạt giống phải ra cùng kết quả");
            }
        }
    }
    #[test]
    fn mesh_survives_rough_air() {
        println!("mọi máy cùng gõ 30 giây, lưới, mỗi máy tối đa 3 đường nối (thời gian: ms)\n{HEAD}");
        for n in [5, 7, 10] {
            for seed in 1..=8 {
                let base = || Plan { n, star: false, cap: 3, seed, typists: n, loss: 0.0, leave: &[], split: None, typing: 30_000 };
                for (name, p) in [
                    ("mất 5% mẩu", Plan { loss: 0.05, ..base() }),
                    ("2 máy rời giữa chừng", Plan { leave: &[(12_000, 1), (20_000, 3)], ..base() }),
                    ("tách đôi 10 giây", Plan { split: Some((15_000, 25_000)), ..base() }),
                    ("cả ba thứ trên", Plan { loss: 0.05, leave: &[(12_000, 1), (28_000, 3)], split: Some((15_000, 25_000)), ..base() }),
                ] {
                    let s = run(&p);
                    if seed == 1 { println!("{}", s.line(&format!("{n} máy, {name}"))) }
                    assert!(s.degree <= 3 && s.healed > 0 && s.healed < 30_000, "{n} {name} {seed}: {}", s.healed);
                }
            }
        }
    }
    #[test]
    fn neighbours_join_islands_first() {
        let set = |v: &[u8]| v.iter().copied().collect::<BTreeSet<u8>>();
        assert_eq!(choose(&set(&[1]), &[(1, 2), (2, 3), (3, 1)], &set(&[1, 2]), 3), Some(3)); // 3 ở mảnh khác
        assert_eq!(choose(&set(&[1]), &[(1, 2), (2, 3)], &set(&[1, 2]), 3), Some(2)); // đường dự phòng
        assert_eq!(choose(&set(&[1, 2]), &[(1, 2), (2, 3), (4, 3)], &set(&[1, 2, 4]), 3), None); // chừa một chỗ
        assert_eq!(choose(&set(&[1, 2, 4]), &[(3, 1)], &set(&[1, 2, 4]), 3), None);
        // 3 đứng ngoài, ai cũng hết chỗ: bỏ đường nối với 2 vì vẫn nghe được 2 qua ngả khác
        let (links, inside) = (set(&[1, 2, 4]), set(&[1, 2, 4, 5]));
        assert_eq!(shed(&links, &[(3, 2), (5, 0)], &inside, &set(&[2, 5]), 3), Some(2));
        assert_eq!(shed(&links, &[(3, 2), (5, 1)], &inside, &set(&[2, 5]), 3), None); // 5 còn chỗ, để 5 lo
        assert_eq!(shed(&links, &[(3, 2), (5, 0)], &inside, &set(&[]), 3), None); // không có đường thừa
    }
    #[test]
    fn wire_sizes_are_honest() {
        let mut b = vec![];
        put_bytes(&mut b, b"abc");
        assert_eq!(get_bytes(&mut &b[..]), Some(&b"abc"[..]));
        assert_eq!(get_uint(&mut &b[..]), Some(3));
        assert_eq!(Msg::Update(vec![0; 20]).size(), 32);
        assert_eq!(Msg::Update(vec![0; 500]).size(), 507 + 15);
    }
}
