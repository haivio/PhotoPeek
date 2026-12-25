# PhotoPeek

**Xem nhanh ảnh trong thư mục trên Windows, miễn phí, mã nguồn mở.**

Mở nhiều thư mục cùng lúc (cả thư mục Google Drive). Bấm vào ảnh là ảnh hiện ngay ở khung bên phải, không phải mở phần mềm khác. Xem được ảnh iPhone (HEIC, Live Photo) và ảnh RAW của máy ảnh mà không cần cài thêm gì.

> *Fast photo viewer for Windows folders: HEIC, RAW, Live Photo, batch convert & compress. Free and open source (MIT).*

![PhotoPeek](docs/anh-man-hinh.webp)

## Tải về

- **[Tải bộ cài PhotoPeek cho Windows](https://github.com/haivio/PhotoPeek/releases/latest)** (Windows 10, 11 bản 64-bit)
- Trang giới thiệu, hướng dẫn: [genio.vn/ung-dung/photopeek](https://genio.vn/ung-dung/photopeek)

Ứng dụng tự báo khi có bản mới, bấm một lần là cập nhật.

## Tính năng

- Xem ảnh tức thì, lưới ảnh hoặc danh sách, lọc theo tên file và định dạng.
- Mở nhiều thư mục, thư mục Google Drive trên máy.
- Ảnh iPhone: HEIC / HEIF, Live Photo (phát đoạn video đi kèm).
- Ảnh RAW: DNG (Apple ProRAW), CR2, NEF, ARW, ORF, RW2, RAF, PEF…
- Thông tin ảnh: kích thước, dung lượng, ngày chụp.
- Sao chép, chép tới thư mục khác, đưa vào Thùng rác, một ảnh hay nhiều ảnh cùng lúc.
- Chuyển đổi & nén ảnh hàng loạt sang JPG, WebP, PNG, xem trước dung lượng sau khi nén.
- Giao diện tiếng Việt, sáng / tối.

## Định dạng hỗ trợ

| Định dạng | Cách hiển thị |
|---|---|
| JPG, PNG, GIF, WebP, AVIF, BMP, ICO, SVG | Hiển thị trực tiếp |
| HEIC / HEIF | Giải mã trong luồng riêng, lưu bộ nhớ đệm JPEG |
| DNG, CR2, NEF, ARW, ORF, RW2, RAF, PEF… | Lấy ảnh JPEG xem trước nhúng sẵn trong file RAW |
| TIFF | Chuyển đổi bằng `sharp` |
| Live Photo | Ảnh HEIC/JPG có file `.MOV` cùng tên: hiện nút LIVE để phát |

## Build từ mã nguồn

Cần Node.js 20 trở lên.

```bash
npm install
npm start      # build tiến trình chính vào dist/ rồi chạy
npm run dist   # bộ cài Windows → release/PhotoPeek-Setup-<version>.exe
```

Chạy với thư mục dữ liệu riêng (không đụng cài đặt thật): `set PHOTOPEEK_DATA=D:\tmp\photopeek-test && npm start`

Thư mục `shared/` là phần dùng chung giữa các ứng dụng Genio: tự cập nhật, nhớ cỡ cửa sổ, biểu tượng shortcut khi cài.

## Giấy phép

[MIT](LICENSE). Một sản phẩm của [Genio](https://genio.vn).
