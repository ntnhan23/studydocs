//! Khung tin và bài đo, không biết gì về Bluetooth: [loại 1][dài u32 BE][crc32 u32 BE][thân].
//! Mọi con số từ máy kia đều bị chặn trần TRƯỚC khi cấp bộ nhớ.
use std::io::{self, Error, ErrorKind, Read, Write};
use std::time::{Duration, Instant};

pub const KHUNG: usize = 32 * 1024; // trần thân một khung
pub const TONG: u32 = 5 * 1024 * 1024; // trần một lượt đo
const VONG: u8 = 1; // thân 8 byte, máy kia trả nguyên
const GUI: u8 = 2; // thân = tổng số byte sắp gửi
const DU_LIEU: u8 = 3;
const XONG: u8 = 4; // thân = crc32 của cả lượt
const NHAN: u8 = 5; // thân = số byte đã nhận đúng
const XIN: u8 = 6; // thân = tổng số byte muốn máy kia gửi lại

fn sai(s: impl Into<String>) -> Error { Error::new(ErrorKind::InvalidData, s.into()) }

fn viet(k: &mut impl Write, loai: u8, than: &[u8]) -> io::Result<()> {
    let mut b = Vec::with_capacity(9 + than.len());
    b.push(loai);
    b.extend((than.len() as u32).to_be_bytes());
    b.extend(crc32fast::hash(than).to_be_bytes());
    b.extend(than);
    k.write_all(&b)
}

fn u32be(b: &[u8]) -> u32 { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) }

fn doc(k: &mut impl Read, dem: &mut Vec<u8>) -> io::Result<u8> {
    let mut d = [0; 9];
    k.read_exact(&mut d)?;
    let (dai, crc) = (u32be(&d[1..]) as usize, u32be(&d[5..]));
    let hop = match d[0] { VONG => dai == 8, DU_LIEU => dai > 0 && dai <= KHUNG, GUI | XONG | NHAN | XIN => dai == 4, l => return Err(sai(format!("loại khung lạ {l}"))) };
    if !hop { return Err(sai(format!("khung loại {} dài {dai} byte, không hợp lệ", d[0]))) }
    dem.resize(dai, 0);
    k.read_exact(dem)?;
    if crc32fast::hash(dem) != crc { return Err(sai("sai CRC của khung")) }
    Ok(d[0])
}

fn doc_so(k: &mut impl Read, loai: u8) -> io::Result<u32> {
    let mut b = vec![];
    match doc(k, &mut b)? { l if l == loai => Ok(u32be(&b)), l => Err(sai(format!("chờ khung {loai}, nhận khung {l}"))) }
}

fn chan_tong(n: u32) -> io::Result<u32> { if (1..=TONG).contains(&n) { Ok(n) } else { Err(sai(format!("lượt đo {n} byte, ngoài khoảng 1..{TONG}"))) } }

// dữ liệu giả ngẫu nhiên, để sóng hay driver không nén được
fn gui(k: &mut impl Write, tong: u32) -> io::Result<()> {
    let (mut x, mut con, mut crc, mut b) = (0x9e37_79b9_7f4a_7c15u64, tong as usize, crc32fast::Hasher::new(), vec![0; KHUNG]);
    viet(k, GUI, &tong.to_be_bytes())?;
    while con > 0 {
        let n = con.min(KHUNG);
        for c in b[..n].chunks_mut(8) { x ^= x << 13; x ^= x >> 7; x ^= x << 17; c.copy_from_slice(&x.to_le_bytes()[..c.len()]) }
        crc.update(&b[..n]);
        viet(k, DU_LIEU, &b[..n])?;
        con -= n;
    }
    viet(k, XONG, &crc.finalize().to_be_bytes())
}

fn nhan(k: &mut impl Read, tong: u32) -> io::Result<u32> {
    let (mut co, mut crc, mut b) = (0usize, crc32fast::Hasher::new(), vec![]);
    while co < tong as usize {
        if doc(k, &mut b)? != DU_LIEU { return Err(sai("lượt đo bị cắt ngang")) }
        co += b.len();
        if co > tong as usize { return Err(sai("máy kia gửi nhiều hơn đã báo")) }
        crc.update(&b);
    }
    if doc_so(k, XONG)? != crc.finalize() { return Err(sai("sai CRC của cả lượt")) }
    Ok(co as u32)
}

/// Bên `nghe`: trả lời tới khi máy kia đóng. Trả về tổng số byte đã nhận đúng.
pub fn phuc_vu(k: &mut (impl Read + Write)) -> io::Result<u64> {
    let (mut b, mut tong) = (vec![], 0);
    loop {
        match doc(k, &mut b) {
            Ok(VONG) => viet(k, VONG, &b)?,
            Ok(GUI) => {
                let n = nhan(k, chan_tong(u32be(&b))?)?;
                viet(k, NHAN, &n.to_be_bytes())?;
                tong += n as u64;
            }
            Ok(XIN) => gui(k, chan_tong(u32be(&b))?)?,
            Ok(l) => return Err(sai(format!("khung {l} không đúng lúc"))),
            Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(tong),
            Err(e) => return Err(e),
        }
    }
}

/// Độ trễ đi về của `lan` gói 8 byte, đã xếp tăng dần.
pub fn do_tre(k: &mut (impl Read + Write), lan: u64) -> io::Result<Vec<Duration>> {
    let (mut kq, mut b) = (vec![], vec![]);
    for i in 0..lan {
        let t = Instant::now();
        viet(k, VONG, &i.to_be_bytes())?;
        if doc(k, &mut b)? != VONG || b != i.to_be_bytes() { return Err(sai("trả lời vòng không khớp")) }
        kq.push(t.elapsed());
    }
    kq.sort();
    Ok(kq)
}

/// (thời gian gửi đi tính tới lúc máy kia xác nhận đủ, thời gian tải về). Dữ liệu cả hai chiều đều qua CRC.
pub fn do_toc(k: &mut (impl Read + Write), tong: u32) -> io::Result<(Duration, Duration)> {
    chan_tong(tong)?;
    let t = Instant::now();
    gui(k, tong)?;
    if doc_so(k, NHAN)? != tong { return Err(sai("máy kia nhận thiếu")) }
    let len = t.elapsed();
    let t = Instant::now();
    viet(k, XIN, &tong.to_be_bytes())?;
    if doc_so(k, GUI)? != tong { return Err(sai("máy kia gửi sai cỡ đã xin")) }
    nhan(k, tong)?;
    Ok((len, t.elapsed()))
}

#[cfg(test)]
mod thu {
    use super::*;
    use std::io::Cursor;

    fn khung(loai: u8, dai: u32, crc: u32, than: &[u8]) -> Vec<u8> { [&[loai][..], &dai.to_be_bytes(), &crc.to_be_bytes(), than].concat() }

    #[test]
    fn di_ve() {
        let mut b = vec![];
        gui(&mut b, 100_001).unwrap();
        let mut c = Cursor::new(b);
        assert_eq!(doc_so(&mut c, GUI).unwrap(), 100_001);
        assert_eq!(nhan(&mut c, 100_001).unwrap(), 100_001);
    }

    #[test]
    fn chan_do_dai_va_crc() {
        let loi = |b: Vec<u8>| phuc_vu(&mut Cursor::new(b)).unwrap_err().to_string();
        let mut dem = vec![];
        assert!(doc(&mut Cursor::new(khung(DU_LIEU, u32::MAX, 0, b"")), &mut dem).is_err());
        assert_eq!(dem.capacity(), 0); // từ chối trước khi cấp bộ nhớ
        assert!(loi(khung(DU_LIEU, KHUNG as u32 + 1, 0, b"")).contains("không hợp lệ"));
        assert!(loi(khung(99, 0, 0, b"")).contains("lạ"));
        assert!(loi(khung(VONG, 8, 1, &[0; 8])).contains("CRC"));
        for n in [0, TONG + 1, u32::MAX] { assert!(loi(khung(XIN, 4, crc32fast::hash(&n.to_be_bytes()), &n.to_be_bytes())).contains("ngoài khoảng")) }
    }

    #[test]
    fn gui_lo_bi_tu_choi() {
        let mut b = vec![];
        viet(&mut b, DU_LIEU, &[0; 20]).unwrap();
        assert!(nhan(&mut Cursor::new(b), 10).unwrap_err().to_string().contains("nhiều hơn"));
    }
}
