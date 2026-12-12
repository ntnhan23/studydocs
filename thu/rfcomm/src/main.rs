//! Bản thử Bluetooth Classic RFCOMM trên Windows, xem docs/lan-nhanh-rfcomm.md. Không thuộc app chính.
//! Không bao giờ gọi ghép đôi; chỉ nối tới địa chỉ do người dùng gõ vào.
#![cfg_attr(not(windows), allow(dead_code))]
mod khung;
#[cfg(windows)]
mod win;

const CACH_DUNG: &str = "thu-rfcomm: đo thử Bluetooth Classic RFCOMM giữa hai máy Windows

  thu-rfcomm card                        xem card Bluetooth của máy này
  thu-rfcomm nghe [--muc M] [--hien] [--giay N]
                                         phát dịch vụ và trả lời bài đo; Enter để dừng
  thu-rfcomm noi                         liệt kê máy tính thấy quanh đây (không nối)
  thu-rfcomm noi <địa chỉ> [--muc M]     nối và đo độ trễ; không có --muc thì thử cả hai mức
  thu-rfcomm do <địa chỉ> [--mb 1..5] [--muc M]
                                         đo KB/giây hai chiều, có kiểm CRC

  M = thuong (PlainSocket) hoặc mahoa (BluetoothEncryptionAllowNullAuthentication)
  --hien  cho máy khác quét thấy trong lúc nghe";

fn main() {
    #[cfg(windows)]
    let kq = win::chay(&std::env::args().skip(1).collect::<Vec<_>>());
    #[cfg(not(windows))]
    let kq: Result<(), String> = Err("bản thử này chỉ chạy trên Windows".into());
    if let Err(e) = kq {
        eprintln!("LỖI: {e}");
        std::process::exit(1)
    }
}
