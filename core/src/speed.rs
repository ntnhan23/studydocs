//! Đo tốc độ giữa một khách và chủ phòng. Khách hỏi ("speed"), chủ phòng cho phép ("speedgo") hoặc từ chối ("speedno"),
//! khách đo độ trễ ("speedping"/"speedpong"), gửi các khối ngẫu nhiên lên, rồi chủ phòng gửi các khối như thế xuống.
//! Bên nhận là bên tính tốc độ, nên độ trễ không lẫn vào. Khối đi theo làn nặng, mỗi lúc chỉ xếp hàng hai khối:
//! chữ luôn chen lên trước, và dữ liệu thật chỉ phải chờ tối đa hai khối.
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub const SIZE: usize = 200_000;
const PIECE: usize = 8_000;
pub const PINGS: usize = 5;
pub const SAMPLES: usize = 30;
const COUNT: usize = SIZE / PIECE;
pub const QUIET: Duration = Duration::from_secs(15); // im lặng quá lâu = hỏng
pub const REST: Duration = Duration::from_secs(8); // mỗi khách nghỉ chừng này giữa hai lần đo
pub const HOST_MAX: Duration = Duration::from_secs(60);
const HEAD: usize = 11; // 'S', chỉ số, số khối, mã lần đo u32, tốc độ gửi lên u32

pub fn is_piece(m: &[u8]) -> bool {
    m.first() == Some(&b'S')
}

pub struct Feed {
    left: usize,
    run: u32,
    up: u32,
    seed: u64,
}
impl Feed {
    pub fn new(run: u32, up: u32) -> Self {
        Self { left: SIZE, run, up, seed: uuid::Uuid::new_v4().as_u128() as u64 | 1 }
    }
    /// Khối tiếp theo, byte ngẫu nhiên để không nén được
    pub fn next(&mut self) -> Option<Vec<u8>> {
        if self.left == 0 { return None }
        let mut m = vec![b'S', ((SIZE - self.left) / PIECE) as u8, COUNT as u8];
        self.left -= PIECE;
        m.extend(self.run.to_be_bytes());
        m.extend(self.up.to_be_bytes());
        while m.len() < HEAD + PIECE {
            self.seed ^= self.seed << 13;
            self.seed ^= self.seed >> 7;
            self.seed ^= self.seed << 17;
            m.extend(self.seed.to_le_bytes());
        }
        m.truncate(HEAD + PIECE);
        Some(m)
    }
}

pub struct Meter {
    pub run: u32,
    first: Option<Instant>,
    seen: [bool; COUNT],
    pub bytes: usize,
    pub up: Option<u32>,
}
impl Meter {
    pub fn new(run: u32) -> Self {
        Self { run, first: None, seen: [false; COUNT], bytes: 0, up: None }
    }
    // Đếm đúng một lần từng khối, kể cả khi khối bù tới sau khối cuối.
    pub fn add(&mut self, m: &[u8]) -> Option<u32> {
        if m.len() != HEAD + PIECE || !is_piece(m) || m[2] as usize != COUNT || m[3..7] != self.run.to_be_bytes() { return None }
        let up = u32::from_be_bytes(m[7..11].try_into().ok()?);
        let seen = self.seen.get_mut(m[1] as usize)?;
        if *seen || self.up.is_some_and(|n| n != up) { return None }
        self.up = Some(up);
        *seen = true;
        self.bytes += PIECE;
        let secs = self.first.get_or_insert_with(Instant::now).elapsed().as_secs_f64();
        (self.bytes == SIZE).then(|| ((SIZE - PIECE) as f64 / secs.max(0.001)).clamp(1.0, 1e8) as u32)
    }
}

#[test]
fn must_receive_every_piece() {
    let mut meter = Meter::new(17);
    let mut f = Feed::new(17, 0);
    assert!(meter.add(b"S\x01xxxxx").is_none());
    assert!(meter.add(&Feed::new(18, 0).next().unwrap()).is_none());
    let first = f.next().unwrap();
    while let Some(piece) = f.next() {
        assert!(meter.add(&piece).is_none());
        assert!(meter.add(&piece).is_none());
    }
    assert_eq!(meter.bytes, SIZE - PIECE);
    assert!(meter.add(&first).is_some());
}

#[derive(PartialEq, Clone, Copy)]
pub enum Step {
    Ask,
    Ping,
    Typing,
    Move, // đang gửi lên rồi nhận xuống
}
/// Phía khách
pub struct Run {
    pub started: Instant,
    pub step: Step,
    pub rtt: Vec<f64>,
    pub probes: Vec<Option<Instant>>,
    pub samples: Vec<f64>,
    pub asked: Instant, // lần hỏi gần nhất
    pub heard: Instant, // lần cuối có tiến triển
    pub feed: Option<Feed>,
    pub meter: Meter,
}
impl Run {
    pub fn new() -> Self {
        let now = Instant::now();
        Self { started: now, step: Step::Ask, rtt: vec![], probes: vec![], samples: vec![], asked: now, heard: now, feed: None, meter: Meter::new(uuid::Uuid::new_v4().as_u128() as u32) }
    }
    pub fn pct(&self) -> usize {
        let sent = self.feed.as_ref().map_or(0, |f| SIZE - f.left);
        (self.rtt.len() + self.probes.len() / 3 + (sent + self.meter.bytes) * 85 / (2 * SIZE)).min(99)
    }
    pub fn echo(&mut self, run: u32, now: Instant) {
        let i = run.wrapping_sub(self.meter.run).wrapping_sub(1) as usize;
        if let Some(at) = self.probes.get_mut(i).and_then(Option::take) {
            self.samples.push(now.duration_since(at).as_secs_f64() * 1000.0);
            self.heard = now;
        }
    }
    pub fn typing(&mut self) -> Option<(f64, f64)> {
        let n = self.samples.len();
        if n < 10 { return None }
        self.samples.sort_by(f64::total_cmp);
        let median = (self.samples[(n - 1) / 2] + self.samples[n / 2]) / 2.0;
        let p90 = self.samples[(9 * n).div_ceil(10) - 1];
        Some(((median * 10.0).round() / 10.0, (p90 * 10.0).round() / 10.0))
    }
    pub fn ping(&mut self) -> f64 {
        self.rtt.sort_by(f64::total_cmp);
        self.rtt.get(self.rtt.len() / 2).map_or(0.0, |ms| (ms * 10.0).round() / 10.0)
    }
}
#[test]
fn typing_echo_matches_only_once_even_across_wraparound() {
    let mut r = Run::new();
    r.meter.run = u32::MAX - 2;
    let at = Instant::now();
    r.probes = vec![Some(at); SAMPLES];
    r.echo(r.meter.run, at);
    r.echo(r.meter.run.wrapping_add(31), at);
    assert!(r.samples.is_empty());
    for n in (1..=30).rev() {
        let id = r.meter.run.wrapping_add(n);
        r.echo(id, at + Duration::from_millis(n.into()));
        r.echo(id, at);
    }
    assert_eq!(r.samples.len(), SAMPLES);
    assert_eq!(r.typing(), Some((15.5, 27.0)));
}

/// Phía chủ phòng: mỗi lúc chỉ phục vụ một khách
pub struct Serve {
    pub sid: u16,
    pub pings: usize,
    pub start: Instant,
    pub feed: Option<Feed>,
    pub meter: Meter,
    pub up: u32,
}

impl Serve {
    pub fn expired(&self) -> bool {
        self.start.elapsed() > HOST_MAX || (self.meter.bytes == 0 && self.start.elapsed() > QUIET)
    }
}

#[derive(Default)]
pub struct Speed {
    pub run: Option<Run>,
    pub serve: Option<Serve>,
    pub reserved: Option<Instant>,
    pub error: Option<&'static str>,
    pub last: Option<(u32, u32, f64)>, // (gửi đi, nhận về) byte/giây, độ trễ ms; nhìn từ máy này
    pub typing: Option<(f64, f64)>,
}
impl Speed {
    pub fn fail(&mut self, e: &'static str) {
        if self.run.take().is_some() { self.error = Some(e) }
    }
    pub fn status(&self) -> (Value, Value) {
        let m = match (&self.run, self.error) {
            (Some(r), _) => json!({"state": "run", "pct": r.pct()}),
            (None, Some(e)) => json!({"state": "error", "error": e}),
            _ => Value::Null,
        };
        let typing = self.typing.map(|(median, p90)| json!({"median":median, "p90":p90}));
        (m, self.last.map_or(Value::Null, |(up, down, ping)| json!({"up": up, "down": down, "ping": ping, "typing":typing})))
    }
    pub fn busy(&self) -> bool {
        self.run.is_some() || self.serve.is_some()
    }
}
