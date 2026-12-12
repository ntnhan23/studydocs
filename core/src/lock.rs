//! Khoá phòng: mật khẩu -> scrypt -> khoá ChaCha20-Poly1305. Mọi thông điệp trong phòng có mật khẩu đều được mã hoá.
//! Mật khẩu không bao giờ đi qua sóng. Giới hạn: người ghi lại được lúc vào phòng có thể thử mật khẩu ngắn trên máy họ,
//! nên mật khẩu càng dài càng tốt. Khớp với phần tương ứng trong net.js.
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use unicode_normalization::UnicodeNormalization;

/// Hướng đi của thông điệp; trộn vào mã kiểm để không ai dội ngược tin về phía người gửi
pub const DOWN: u8 = 0; // chủ phòng -> khách
pub const UP: u8 = 1;
const PROOF: u8 = 2;
/// Số byte thêm vào mỗi thông điệp
pub const EXTRA: usize = 12 + 16;

pub struct Key(ChaCha20Poly1305);

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
pub fn unhex(s: &str) -> Option<Vec<u8>> {
    if !s.is_ascii() || !s.len().is_multiple_of(2) { return None }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}
pub fn new_salt() -> Vec<u8> {
    uuid::Uuid::new_v4().as_bytes().to_vec()
}

impl Key {
    pub fn derive(password: &str, salt: &[u8]) -> Self {
        let clean: String = password.trim().nfc().collect(); // "ế" gõ từ máy Mac và máy Windows phải ra cùng một khoá
        let mut k = [0u8; 32];
        scrypt::scrypt(clean.as_bytes(), salt, &scrypt::Params::new(15, 8, 1, 32).expect("scrypt"), &mut k).expect("scrypt");
        Self(ChaCha20Poly1305::new(&k.into()))
    }
    pub fn seal(&self, dir: u8, room: u16, msg: &[u8]) -> Vec<u8> {
        let (a, b) = (uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
        // uuid v4 có vài bit cố định ở byte 6 và 8: chỉ lấy các byte ngẫu nhiên hoàn toàn
        let n: Vec<u8> = a.as_bytes()[..6].iter().chain(&b.as_bytes()[..6]).copied().collect();
        let r = room.to_be_bytes();
        let ct = self.0.encrypt(Nonce::from_slice(&n), Payload { msg, aad: &[dir, r[0], r[1]] }).expect("seal");
        [n, ct].concat()
    }
    pub fn open(&self, dir: u8, room: u16, sealed: &[u8]) -> Option<Vec<u8>> {
        if sealed.len() < EXTRA { return None }
        let (n, msg) = sealed.split_at(12);
        let r = room.to_be_bytes();
        self.0.decrypt(Nonce::from_slice(n), Payload { msg, aad: &[dir, r[0], r[1]] }).ok()
    }
    /// Bằng chứng biết mật khẩu, gắn với mã phiên của khách
    pub fn proof(&self, sid: u16) -> String {
        hex(&self.seal(PROOF, sid, b"studydocs"))
    }
    pub fn check(&self, sid: u16, proof: &str) -> bool {
        unhex(proof).and_then(|p| self.open(PROOF, sid, &p)).is_some_and(|m| m == b"studydocs")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_password_opens() {
        let k = Key::derive(" mật khẩu dài ", b"muoi");
        let same = Key::derive("mật khẩu dài", b"muoi");
        let other = Key::derive("mat khau dai", b"muoi");
        let c = k.seal(UP, 7, "xin chào".as_bytes());
        assert_eq!(c.len(), "xin chào".len() + EXTRA);
        assert_eq!(same.open(UP, 7, &c).unwrap(), "xin chào".as_bytes());
        assert!(other.open(UP, 7, &c).is_none() && same.open(DOWN, 7, &c).is_none() && same.open(UP, 8, &c).is_none());
        assert!(same.check(9, &k.proof(9)) && !same.check(8, &k.proof(9)) && !other.check(9, &k.proof(9)) && !k.check(9, "zz") && !k.check(9, "é"));
    }
    #[test]
    fn matches_js() {
        // tạo bằng net.js: khoá từ "bí mật 123" + muối 00..0f, hướng UP, phòng 258, nội dung "ok"
        let k = Key::derive("bí mật 123", &(0..16).collect::<Vec<u8>>());
        assert_eq!(k.open(UP, 258, &unhex(include_str!("../../test/khoa-js.hex").trim()).unwrap()).unwrap(), b"ok");
    }
}
