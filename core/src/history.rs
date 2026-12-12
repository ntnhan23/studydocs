//! Lịch sử phiên bản: mỗi trang giữ các bản chụp trong `.app/lich-su/<mã trang>/<mili giây>.ydoc` (thêm `-giu` nếu người dùng tự đánh dấu).
//! Chụp bản CŨ ngay trước khi ghi đè, cách nhau ít nhất 10 phút, nên mốc nào cũng là lúc người ta ngừng tay.
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

const MINUTE: u64 = 60_000;
const DAY: u64 = 24 * 60 * MINUTE;
const EVERY: u64 = 10 * MINUTE;
const MOST: usize = 80;

pub struct History {
    root: PathBuf,
    last: HashMap<String, u64>,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Shot {
    pub at: u64,
    pub keep: bool,
    pub size: u64,
}
fn millis(t: SystemTime) -> u64 {
    t.duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl History {
    pub fn new(data: &Path) -> Self {
        Self { root: data.join(".app").join("lich-su"), last: HashMap::new() }
    }
    fn file(&self, id: &str, at: u64, keep: bool) -> PathBuf {
        self.root.join(id).join(format!("{at}{}.ydoc", if keep { "-giu" } else { "" }))
    }
    /// Mới nhất trước
    pub fn list(&self, id: &str) -> Vec<Shot> {
        let mut out: Vec<Shot> = std::fs::read_dir(self.root.join(id)).into_iter().flatten().flatten().filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let stem = name.strip_suffix(".ydoc")?;
            let keep = stem.ends_with("-giu");
            Some(Shot { at: stem.trim_end_matches("-giu").parse().ok()?, keep, size: e.metadata().ok()?.len() })
        }).collect();
        out.sort_by_key(|s| std::cmp::Reverse(s.at));
        out
    }
    pub fn read(&self, id: &str, at: u64) -> Option<Vec<u8>> {
        [true, false].into_iter().find_map(|k| std::fs::read(self.file(id, at, k)).ok())
    }
    /// Gọi trước khi ghi đè `path`: giữ lại bản đang có nếu mốc gần nhất đã đủ xa
    pub fn before_save(&mut self, id: &str, path: &Path) {
        let Ok(at) = std::fs::metadata(path).and_then(|m| m.modified()).map(millis) else { return }; // trang mới tinh
        let last = match self.last.get(id) {
            Some(l) => *l,
            None => self.list(id).first().map_or(0, |s| s.at),
        };
        if at < last + EVERY {
            self.last.insert(id.into(), last);
            return;
        }
        if self.copy(id, path, at, false) {
            self.prune(id, millis(SystemTime::now()));
        }
    }
    /// Chụp ngay bản hiện tại (người dùng bấm, hoặc trước khi khôi phục)
    pub fn mark(&mut self, id: &str, path: &Path, keep: bool) -> bool {
        self.copy(id, path, millis(SystemTime::now()), keep)
    }
    fn copy(&mut self, id: &str, path: &Path, mut at: u64, keep: bool) -> bool {
        let dir = self.root.join(id);
        let tmp = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
        let r = (|| -> std::io::Result<()> {
            std::fs::create_dir_all(&dir)?;
            std::fs::copy(path, &tmp)?;
            while self.file(id, at, false).try_exists()? || self.file(id, at, true).try_exists()? {
                at = at.checked_add(1).ok_or_else(|| std::io::Error::other("Hết mốc thời gian"))?;
            }
            std::fs::rename(&tmp, self.file(id, at, keep))
        })();
        if let Err(e) = r {
            let _ = std::fs::remove_file(&tmp);
            crate::log!("Không chụp được lịch sử {}: {e}", self.file(id, at, keep).display());
            return false;
        }
        self.last.insert(id.into(), at);
        true
    }
    fn prune(&self, id: &str, now: u64) {
        let all = self.list(id);
        for s in &all {
            if !stays(&all, s, now) {
                let _ = std::fs::remove_file(self.file(id, s.at, s.keep));
            }
        }
    }
}
/// Một ngày gần đây giữ hết, trong tháng giữ mỗi ngày một bản, xa hơn thì mỗi tuần một bản. Bản tự đánh dấu giữ mãi.
fn stays(all: &[Shot], s: &Shot, now: u64) -> bool {
    if s.keep { return true }
    let slot = |at: u64| match now.saturating_sub(at) { a if a < DAY => (0, at), a if a < 30 * DAY => (1, at / DAY), _ => (2, at / (7 * DAY)) };
    let newer: HashSet<_> = all.iter().filter(|o| !o.keep && o.at > s.at).map(|o| slot(o.at)).collect();
    !newer.contains(&slot(s.at)) && newer.len() < MOST
}

#[cfg(test)]
mod tests {
    use super::*;
    fn shot(at: u64, keep: bool) -> Shot { Shot { at, keep, size: 1 } }

    #[test]
    fn thins_out_old_versions() {
        let now = 1000 * DAY;
        let all = vec![shot(now - MINUTE, false), shot(now - 20 * MINUTE, false), shot(now - 3 * DAY + 5 * MINUTE, false), shot(now - 3 * DAY + 2 * MINUTE, true), shot(now - 3 * DAY + MINUTE, false), shot(now - 100 * DAY + DAY, false), shot(now - 100 * DAY, false)];
        let left: Vec<bool> = all.iter().map(|s| stays(&all, s, now)).collect();
        assert_eq!(left, [true, true, true, true, false, true, false]);
    }

    #[test]
    fn caps_only_surviving_unmarked_versions() {
        let now = 1000 * DAY;
        let old = shot(now - 100 * DAY, false);
        let mut all: Vec<_> = (0..MOST as u64).map(|i| shot(now - 3 * DAY + i, false)).collect();
        all.extend((0..MOST as u64).map(|i| shot(now - i, true)));
        all.push(old.clone());
        assert!(stays(&all, &old, now));
        assert_eq!(all.iter().filter(|s| !s.keep && stays(&all, s, now)).count(), 2);
        all.extend((1..MOST as u64).map(|i| shot(now - i * MINUTE, false)));
        assert!(!stays(&all, &old, now));
        assert_eq!(all.iter().filter(|s| !s.keep && stays(&all, s, now)).count(), MOST);
        assert!(all.iter().filter(|s| s.keep).all(|s| stays(&all, s, now)));
    }

    #[test]
    fn bumps_colliding_timestamps_for_both_names() {
        let dir = std::env::temp_dir().join(format!("studydocs-his-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.ydoc");
        let mut h = History::new(&dir);
        for (i, keep) in [false, false, true, false].into_iter().enumerate() {
            std::fs::write(&f, [i as u8]).unwrap();
            assert!(h.copy("a", &f, 42, keep));
        }
        assert_eq!(h.list("a"), [shot(45, false), shot(44, true), shot(43, false), shot(42, false)]);
        for i in 0..4 {
            assert_eq!(h.read("a", 42 + i).unwrap(), [i as u8]);
        }
        assert_eq!(h.last.get("a"), Some(&45));
        assert_eq!(std::fs::read_dir(h.root.join("a")).unwrap().count(), 4);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn failed_copy_skips_pruning_and_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("studydocs-his-{}", uuid::Uuid::new_v4()));
        let mut h = History::new(&dir);
        std::fs::create_dir_all(h.root.join("a")).unwrap();
        std::fs::write(h.file("a", 1, false), "a").unwrap();
        std::fs::write(h.file("a", 2, false), "b").unwrap();
        h.before_save("a", &dir); // thư mục có mốc sửa đổi nhưng không sao chép được như tệp
        assert_eq!(h.list("a"), [shot(2, false), shot(1, false)]);
        assert!(!h.last.contains_key("a"));
        assert_eq!(std::fs::read_dir(h.root.join("a")).unwrap().count(), 2);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_the_version_before_an_overwrite() {
        let dir = std::env::temp_dir().join(format!("studydocs-his-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.ydoc");
        let mut h = History::new(&dir);
        h.before_save("a", &f);
        assert!(h.list("a").is_empty());
        std::fs::write(&f, "cũ").unwrap();
        h.before_save("a", &f);
        std::fs::write(&f, "mới").unwrap();
        h.before_save("a", &f); // quá gần mốc trước: thôi
        let l = h.list("a");
        assert_eq!(l.len(), 1);
        assert_eq!(h.read("a", l[0].at).unwrap(), "cũ".as_bytes());
        assert!(h.mark("a", &f, true));
        assert_eq!(h.list("a").iter().filter(|s| s.keep).count(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }
}
