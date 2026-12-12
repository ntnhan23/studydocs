//! Nén deflate cho thông điệp nặng (chữ dài, bảng vẽ, ảnh cũ dạng base64). Khớp với zip/unzip trong net.js (deflate-raw).
use flate2::{read::DeflateDecoder, write::DeflateEncoder, Compression};
use std::io::{Read, Write};

const PROBE: usize = 64; // số lát cắt thử
const SLICE: usize = 256;

fn pack(b: &[u8], level: u32) -> Vec<u8> {
    let mut e = DeflateEncoder::new(Vec::with_capacity(b.len() / 2), Compression::new(level));
    e.write_all(b).and_then(|_| e.finish()).unwrap_or_else(|_| b.to_vec()) // ghi vào bộ nhớ, không hỏng được
}
/// nhỏ hơn ít nhất 5% thì mới đáng
fn worth(small: usize, big: usize) -> bool {
    small < big - big / 20
}
/// None = không đáng nén. Ảnh webp, PDF: nén thử vài lát rải đều (16 KB) là biết, khỏi nén cả khối.
pub fn deflate(b: &[u8]) -> Option<Vec<u8>> {
    if b.len() > 4 * PROBE * SLICE {
        let step = b.len() / PROBE;
        let probe: Vec<u8> = (0..PROBE).flat_map(|i| &b[i * step..i * step + SLICE]).copied().collect();
        if !worth(pack(&probe, 1).len(), probe.len()) { return None }
    }
    Some(pack(b, 6)).filter(|z| worth(z.len(), b.len()))
}
/// None = dữ liệu hỏng, hoặc bung ra quá `max` byte (bom nén)
pub fn inflate(z: &[u8], max: usize) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    DeflateDecoder::new(z).take(max as u64 + 1).read_to_end(&mut out).ok()?;
    (out.len() <= max).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shrinks_text_skips_noise_and_stops_bombs() {
        let text = "Định luật bảo toàn động lượng. ".repeat(3000);
        let z = deflate(text.as_bytes()).unwrap();
        assert!(z.len() < text.len() / 10);
        assert_eq!(inflate(&z, text.len()).unwrap(), text.as_bytes());
        assert!(inflate(&z, text.len() - 1).is_none());
        let noise: Vec<u8> = (0..6000).flat_map(|_| *uuid::Uuid::new_v4().as_bytes()).collect();
        assert!(deflate(&noise).is_none() && deflate(&noise[..3000]).is_none());
        // nửa chữ nửa ảnh vẫn được nén
        assert!(deflate(&[text.as_bytes(), &noise].concat()).is_some());
        let bomb = deflate(&vec![0; 30_000_000]).unwrap();
        assert!(bomb.len() < 100_000 && inflate(&bomb, 1 << 20).is_none());
        assert!(inflate(&[0xff, 1, 2, 3], 100).is_none() && inflate(&z[..z.len() / 2], 1 << 20).is_none());
    }
}
