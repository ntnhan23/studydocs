use crate::{khung, CACH_DUNG};
use std::io::{self, Read, Write};
use std::sync::mpsc;
use std::time::Duration;
use windows::core::{Interface, Result as KqWin, RuntimeType, GUID, HSTRING};
use windows::Devices::Bluetooth::{BluetoothAdapter, BluetoothCacheMode, BluetoothDevice, BluetoothError, BluetoothMajorClass, Rfcomm::*};
use windows::Devices::Enumeration::DeviceInformation;
use windows::Foundation::TypedEventHandler;
use windows::Networking::Sockets::*;
use windows::Storage::Streams::{DataReader, DataWriter, InputStreamOptions};
use windows_future::{AsyncStatus, IAsyncAction, IAsyncInfo, IAsyncOperation};

const DICH_VU: GUID = GUID::from_u128(0x7d1f6a52_3c0e_4b7b_9a41_52f0c8e3d601); // UUID riêng của bản thử
const TEN_DICH_VU: u32 = 0x0100; // thuộc tính SDP "Service Name"
type Kq<T = ()> = Result<T, String>;

fn loi(buoc: &str) -> impl Fn(windows::core::Error) -> String + '_ {
    move |e| format!("{buoc}: 0x{:08X} {}", e.code().0, e.message())
}

// Chờ có hạn: gọi WinRT treo thì huỷ, không treo cả chương trình.
fn cho<T: Send + 'static>(op: &impl Interface, dang_ky: impl FnOnce(mpsc::Sender<KqWin<T>>) -> KqWin<()>, giay: u64) -> KqWin<T> {
    let (g, n) = mpsc::channel();
    dang_ky(g)?;
    n.recv_timeout(Duration::from_secs(giay)).unwrap_or_else(|_| {
        let i: IAsyncInfo = op.cast()?;
        if i.Status()? == AsyncStatus::Started { i.Cancel()? }
        Err(windows::core::Error::new(windows::core::HRESULT(0x800705B4u32 as i32), format!("quá {giay} giây không xong (bản thử tự dừng chờ)")))
    })
}
fn viec(op: KqWin<IAsyncAction>, giay: u64) -> KqWin<()> { let op = op?; cho(&op, |g| op.when(move |r| { let _ = g.send(r); }), giay) }
fn hoi<T: RuntimeType + Send + 'static>(op: KqWin<IAsyncOperation<T>>, giay: u64) -> KqWin<T> { let op = op?; cho(&op, |g| op.when(move |r| { let _ = g.send(r); }), giay) }

struct Kenh { s: StreamSocket, doc: DataReader, viet: DataWriter }
impl Kenh {
    fn moi(s: StreamSocket) -> KqWin<Self> {
        let doc = DataReader::CreateDataReader(&s.InputStream()?)?;
        doc.SetInputStreamOptions(InputStreamOptions::Partial)?;
        Ok(Kenh { viet: DataWriter::CreateDataWriter(&s.OutputStream()?)?, doc, s })
    }
}
impl Drop for Kenh { fn drop(&mut self) { let _ = self.s.Close(); } }
impl Read for Kenh {
    fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
        if self.doc.UnconsumedBufferLength()? == 0 && hoi(self.doc.LoadAsync(khung::KHUNG as u32), 30)? == 0 { return Ok(0) }
        let n = b.len().min(self.doc.UnconsumedBufferLength()? as usize);
        self.doc.ReadBytes(&mut b[..n])?;
        Ok(n)
    }
}
impl Write for Kenh {
    fn write(&mut self, b: &[u8]) -> io::Result<usize> {
        self.viet.WriteBytes(b)?;
        Ok(hoi(self.viet.StoreAsync(), 30)? as usize)
    }
    fn flush(&mut self) -> io::Result<()> { Ok(()) }
}

fn ten_muc(m: SocketProtectionLevel) -> &'static str {
    match m {
        SocketProtectionLevel::PlainSocket => "PlainSocket",
        SocketProtectionLevel::BluetoothEncryptionAllowNullAuthentication => "BluetoothEncryptionAllowNullAuthentication",
        SocketProtectionLevel::BluetoothEncryptionWithAuthentication => "BluetoothEncryptionWithAuthentication",
        _ => "khác",
    }
}
fn doi_muc(s: &str) -> Kq<SocketProtectionLevel> {
    match s { "thuong" => Ok(SocketProtectionLevel::PlainSocket), "mahoa" => Ok(SocketProtectionLevel::BluetoothEncryptionAllowNullAuthentication), _ => Err(format!("--muc {s}: chỉ nhận thuong hoặc mahoa")) }
}
fn chu_dia_chi(a: u64) -> String { a.to_be_bytes()[2..].iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":") }
fn doi_dia_chi(s: &str) -> Kq<u64> {
    let h: String = s.chars().filter(|c| !matches!(c, ':' | '-')).collect();
    if h.len() != 12 || !h.bytes().all(|b| b.is_ascii_hexdigit()) { return Err("địa chỉ phải có dạng AA:BB:CC:DD:EE:FF".into()) }
    u64::from_str_radix(&h, 16).map_err(|e| e.to_string())
}

pub fn chay(a: &[String]) -> Kq {
    let (mut muc, mut mb, mut giay, mut hien, mut dia_chi) = (None, 1u32, None, false, None);
    let mut it = a.iter().skip(1);
    while let Some(x) = it.next() {
        let mut sau = || it.next().ok_or(format!("{x} thiếu giá trị"));
        match x.as_str() {
            "--muc" => muc = Some(doi_muc(sau()?)?),
            "--mb" => mb = sau()?.parse().ok().filter(|n| (1..=5).contains(n)).ok_or("--mb nhận số nguyên từ 1 đến 5")?,
            "--giay" => giay = Some(sau()?.parse().ok().filter(|n| (1..=86400).contains(n)).ok_or("--giay nhận từ 1 đến 86400")?),
            "--hien" => hien = true,
            x if !x.starts_with('-') && dia_chi.is_none() => dia_chi = Some(doi_dia_chi(x)?),
            x => return Err(format!("không hiểu {x}\n\n{CACH_DUNG}")),
        }
    }
    let thuong = SocketProtectionLevel::PlainSocket;
    match (a.first().map(String::as_str), dia_chi) {
        (Some("card"), _) => card().map(|_| ()),
        (Some("nghe"), _) => nghe(muc.unwrap_or(thuong), hien, giay),
        (Some("noi"), None) => tim(),
        (Some("noi"), Some(d)) => {
            let cac_muc = muc.map_or(vec![thuong, SocketProtectionLevel::BluetoothEncryptionAllowNullAuthentication], |m| vec![m]);
            let hong = cac_muc.iter().filter(|m| noi(d, **m).and_then(|mut k| in_tre(&mut k)).map_err(|e| println!("{}: KHÔNG ĐƯỢC, {e}", ten_muc(**m))).is_err()).count();
            if hong == cac_muc.len() { Err("không nối được ở mức nào".into()) } else { Ok(()) }
        }
        (Some("do"), Some(d)) => {
            let mut k = noi(d, muc.unwrap_or(thuong))?;
            in_tre(&mut k)?;
            let n = mb * 1024 * 1024;
            let (len, ve) = khung::do_toc(&mut k, n).map_err(|e| format!("đo tốc độ: {e}"))?;
            let kb = |t: Duration| n as f64 / 1024.0 / t.as_secs_f64();
            println!("gửi đi {mb} MB: {:.1} giây, {:.0} KB/giây, CRC đúng\ntải về {mb} MB: {:.1} giây, {:.0} KB/giây, CRC đúng", len.as_secs_f64(), kb(len), ve.as_secs_f64(), kb(ve));
            Ok(())
        }
        (Some("do"), None) => Err("do cần địa chỉ máy đang chạy nghe".into()),
        _ => Err(CACH_DUNG.into()),
    }
}

fn in_tre(k: &mut Kenh) -> Kq {
    let t = khung::do_tre(k, 20).map_err(|e| format!("đo độ trễ: {e}"))?;
    let ms = |d: Duration| d.as_secs_f64() * 1000.0;
    println!("độ trễ đi về (20 lần): nhỏ nhất {:.1} ms, giữa {:.1} ms, lớn nhất {:.1} ms", ms(t[0]), ms(t[t.len() / 2]), ms(t[t.len() - 1]));
    Ok(())
}

fn card() -> Kq<BluetoothAdapter> {
    let b = loi("đọc card Bluetooth");
    let c = hoi(BluetoothAdapter::GetDefaultAsync(), 10).map_err(|e| format!("không thấy card Bluetooth ({})", b(e)))?;
    let co = |r: KqWin<bool>| r.map(|x| if x { "có" } else { "không" }.to_string()).unwrap_or_else(|e| loi("không đọc được")(e));
    println!("địa chỉ máy này: {}\nClassic (BR/EDR): {}\nBLE: {}\nBLE làm máy chủ: {}", chu_dia_chi(c.BluetoothAddress().map_err(&b)?), co(c.IsClassicSupported()), co(c.IsLowEnergySupported()), co(c.IsPeripheralRoleSupported()));
    println!("BLE 2M PHY: {}", co(c.IsLowEnergyUncoded2MPhySupported()));
    println!("sóng: {}", hoi(c.GetRadioAsync(), 10).and_then(|r| r.State()).map(|s| if s.0 == 1 { "đang bật".into() } else { format!("không bật (RadioState {})", s.0) }).map_err(&b)?);
    if !c.IsClassicSupported().map_err(&b)? { return Err("card này không hỗ trợ Bluetooth Classic".into()) }
    Ok(c)
}

// Dừng sạch kể cả khi lỗi giữa chừng: gỡ bản ghi SDP rồi đóng cổng.
struct DangPhat(RfcommServiceProvider, StreamSocketListener, bool);
impl DangPhat {
    fn dung(&mut self) -> KqWin<()> {
        if std::mem::replace(&mut self.2, false) { self.0.StopAdvertising()? }
        self.1.Close()
    }
}
impl Drop for DangPhat { fn drop(&mut self) { let _ = self.dung(); } }

fn nghe(muc: SocketProtectionLevel, hien: bool, giay: Option<u64>) -> Kq {
    card()?;
    let id = RfcommServiceId::FromUuid(DICH_VU).map_err(loi("tạo mã dịch vụ"))?;
    let p = hoi(RfcommServiceProvider::CreateAsync(&id), 10).map_err(loi("RfcommServiceProvider.CreateAsync"))?;
    let mut ph = DangPhat(p, StreamSocketListener::new().map_err(loi("StreamSocketListener"))?, false);
    enum Tin { Khach(StreamSocket), Dung }
    let (g, n) = mpsc::channel();
    let g2 = g.clone();
    ph.1.ConnectionReceived(&TypedEventHandler::new(move |_, a: windows::core::Ref<StreamSocketListenerConnectionReceivedEventArgs>| {
        let _ = g2.send(Tin::Khach(a.ok()?.Socket()?));
        Ok(())
    })).map_err(loi("đăng ký nhận khách"))?;
    viec(ph.1.BindServiceNameWithProtectionLevelAsync(&ph.0.ServiceId().and_then(|i| i.AsString()).map_err(loi("ServiceId"))?, muc), 10).map_err(loi("BindServiceNameAsync"))?;
    let w = DataWriter::new().map_err(loi("DataWriter"))?;
    let ten = "StudyDocs RFCOMM thu";
    // SDP: 0x25 = chuỗi, một byte độ dài, rồi UTF-8
    w.WriteBytes(&[0x25, ten.len() as u8]).and_then(|_| w.WriteBytes(ten.as_bytes())).and_then(|_| ph.0.SdpRawAttributes()?.Insert(TEN_DICH_VU, &w.DetachBuffer()?)).map_err(loi("thuộc tính SDP"))?;
    if hien { ph.0.StartAdvertisingWithRadioDiscoverability(&ph.1, true) } else { ph.0.StartAdvertising(&ph.1) }.map_err(loi("StartAdvertising"))?;
    ph.2 = true;
    println!("đang phát dịch vụ, mức {}, {}. {}", ten_muc(muc), if hien { "máy khác quét thấy được" } else { "không tự hiện khi quét" }, if giay.is_some() { "Tự dừng khi hết giờ." } else { "Nhấn Enter để dừng." });
    std::thread::spawn(move || {
        match giay { Some(s) => std::thread::sleep(Duration::from_secs(s)), None => { let _ = io::stdin().read_line(&mut String::new()); } }
        let _ = g.send(Tin::Dung);
    });
    // Từng khách một; khách im lặng 30 giây thì Kenh tự báo lỗi và nhường chỗ.
    while let Ok(Tin::Khach(s)) = n.recv() {
        if let Ok(i) = s.Information() { println!("có máy nối vào, mức thật: {}", i.ProtectionLevel().map(ten_muc).unwrap_or("không đọc được")) }
        match Kenh::moi(s).map_err(loi("mở luồng")).and_then(|mut k| khung::phuc_vu(&mut k).map_err(|e| e.to_string())) {
            Ok(b) => println!("máy kia đóng kết nối, đã nhận đúng {} KB", b / 1024),
            Err(e) => println!("đứt giữa chừng: {e}"),
        }
    }
    ph.dung().map_err(loi("dừng phát"))?;
    println!("đã gỡ dịch vụ và đóng cổng");
    Ok(())
}

// Chỉ quét và liệt kê, không hỏi dịch vụ từng máy: hỏi SDP là đã nối vào máy người lạ.
fn tim() -> Kq {
    let buoc = "quét thiết bị";
    for (nhan, ghep) in [("đã ghép đôi", true), ("chưa ghép đôi", false)] {
        println!("máy tính {nhan}:");
        let sel = BluetoothDevice::GetDeviceSelectorFromPairingState(ghep).map_err(loi(buoc))?;
        let ds = hoi(DeviceInformation::FindAllAsyncAqsFilter(&sel), 60).map_err(loi(buoc))?;
        let (mut tong, mut may) = (0, 0);
        for d in &ds {
            tong += 1;
            let Ok(b) = d.Id().and_then(|i| hoi(BluetoothDevice::FromIdAsync(&i), 10)) else { continue };
            if b.ClassOfDevice().and_then(|c| c.MajorClass()).ok() != Some(BluetoothMajorClass::Computer) { continue }
            may += 1;
            println!("  {}  {}", chu_dia_chi(b.BluetoothAddress().map_err(loi(buoc))?), d.Name().unwrap_or_default());
        }
        println!("  ({may} máy tính trong {tong} thiết bị Classic)");
    }
    println!("Nối bằng: thu-rfcomm noi <địa chỉ của máy đang chạy nghe>");
    Ok(())
}

fn noi(dia_chi: u64, muc: SocketProtectionLevel) -> Kq<Kenh> {
    let t = std::time::Instant::now();
    let m = hoi(BluetoothDevice::FromBluetoothAddressAsync(dia_chi), 30).map_err(loi("FromBluetoothAddressAsync"))?;
    let da_ghep = || m.DeviceInformation().and_then(|d| d.Pairing()?.IsPaired()).map(|x| if x { "đã ghép đôi" } else { "chưa ghép đôi" }).unwrap_or("không rõ ghép đôi chưa");
    println!("\nmức xin: {}, trước khi nối: {}", ten_muc(muc), da_ghep());
    let id = RfcommServiceId::FromUuid(DICH_VU).map_err(loi("tạo mã dịch vụ"))?;
    let r = hoi(m.GetRfcommServicesForIdWithCacheModeAsync(&id, BluetoothCacheMode::Uncached), 30).map_err(loi("hỏi dịch vụ (SDP)"))?;
    let e = r.Error().map_err(loi("hỏi dịch vụ (SDP)"))?;
    if e != BluetoothError::Success { return Err(format!("hỏi dịch vụ (SDP): BluetoothError {}", e.0)) }
    let dv = r.Services().map_err(loi("hỏi dịch vụ (SDP)"))?;
    if dv.Size().map_err(loi("hỏi dịch vụ (SDP)"))? == 0 { return Err("không thấy dịch vụ của bản thử: máy kia ngoài tầm, chưa chạy nghe, hoặc không nhận nối (Windows không cho biết vì sao)".into()) }
    let dv = dv.GetAt(0).map_err(loi("hỏi dịch vụ (SDP)"))?;
    let s = StreamSocket::new().map_err(loi("StreamSocket"))?;
    let (may, cong): (_, HSTRING) = (dv.ConnectionHostName().map_err(loi("ConnectionHostName"))?, dv.ConnectionServiceName().map_err(loi("ConnectionServiceName"))?);
    viec(s.ConnectWithProtectionLevelAsync(&may, &cong, muc), 60).map_err(loi("StreamSocket.ConnectAsync"))?;
    println!("đã nối sau {:.1} giây, mức thật: {}, sau khi nối: {}", t.elapsed().as_secs_f64(), s.Information().and_then(|i| i.ProtectionLevel()).map(ten_muc).unwrap_or("không đọc được"), da_ghep());
    Kenh::moi(s).map_err(loi("mở luồng"))
}

#[cfg(test)]
mod thu {
    use super::*;

    #[test]
    fn dia_chi() {
        assert_eq!(doi_dia_chi("00:11:22:AA:bb:FF").map(chu_dia_chi).unwrap(), "00:11:22:AA:BB:FF");
        for s in ["", "00:11", "00:11:22:AA:BB:GG", "+0:11:22:AA:BB:FF", "é0:11:22:AA:BB:F"] { assert!(doi_dia_chi(s).is_err()) }
    }

    // Cả bài đo qua StreamSocket thật, trên 127.0.0.1 thay cho sóng: thử luồng WinRT, không nói gì về tốc độ Bluetooth.
    #[test]
    fn bai_do_qua_streamsocket() {
        let l = StreamSocketListener::new().unwrap();
        let (g, n) = mpsc::channel();
        l.ConnectionReceived(&TypedEventHandler::new(move |_, a: windows::core::Ref<StreamSocketListenerConnectionReceivedEventArgs>| { let _ = g.send(a.ok()?.Socket()?); Ok(()) })).unwrap();
        let may = windows::Networking::HostName::CreateHostName(&"127.0.0.1".into()).unwrap();
        viec(l.BindEndpointAsync(&may, &HSTRING::new()), 5).unwrap();
        let cong = l.Information().unwrap().LocalPort().unwrap();
        let chu = std::thread::spawn(move || khung::phuc_vu(&mut Kenh::moi(n.recv().unwrap()).unwrap()).unwrap());
        let s = StreamSocket::new().unwrap();
        viec(s.ConnectWithProtectionLevelAsync(&may, &cong, SocketProtectionLevel::PlainSocket), 5).unwrap();
        let mut k = Kenh::moi(s).unwrap();
        assert_eq!(khung::do_tre(&mut k, 5).unwrap().len(), 5);
        khung::do_toc(&mut k, khung::TONG).unwrap();
        drop(k);
        assert_eq!(chu.join().unwrap(), khung::TONG as u64);
    }
}
