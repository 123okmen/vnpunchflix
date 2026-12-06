# Hướng Dẫn Đưa VNPunchFlix Lên iOS (3 Cách Từ Dễ Đến TestFlight)

## Cách 1: Cài Ngay Hôm Nay (0đ, Không Cần Mac, Không Cần Apple Developer)
1. Mở Safari trên iPhone/iPad truy cập `https://vnpunchflix-cinema.pages.dev/`.
2. Bấm nút **Chia sẻ (↑)** ở thanh dưới → chọn **Thêm vào MH chính (Add to Home Screen)**.
3. App **VNPunchFlix** sẽ hiện icon đỏ-đen riêng, mở toàn màn hình không thanh địa chỉ Safari và tự lưu cache vỏ ứng dụng (`sw.js`).

---

## Cách 2: Xuất File `.ipa` Miễn Phí Trên GitHub Actions (Cài Qua Sideloadly / AltStore)
1. Vào GitHub Repo `https://github.com/123okmen/vnpunchflix/actions`.
2. Chọn workflow **Build & Upload VNPunchFlix iOS (TestFlight / IPA)** → bấm **Run workflow**.
3. Giữ `build_mode = unsigned_ipa` → bấm **Run workflow** (~5 phút).
4. Tải file `VNPunchFlix-iOS-unsigned.ipa` ở mục **Artifacts**, kéo thả vào **Sideloadly** (Windows) hoặc **AltStore** để cài trực tiếp lên iPhone bằng Apple ID thường.

---

## Cách 3: Tự Động Upload Lên Apple TestFlight (Khi Đã Có Apple Developer $99/năm)
> **Lưu ý quan trọng**: Dùng **Internal Testing** trong TestFlight (mời tối đa 100 Apple ID) sẽ có link tải ngay sau 5–15 phút mà **không bị Apple Beta Review từ chối** app phim.

### Bước 1 — Tạo App & Key trên Apple Developer / App Store Connect
1. Tạo App ID `com.vnpunchflix.cinema` trong **Certificates, Identifiers & Profiles**.
2. Tạo **Apple Distribution Certificate** (xuất file `.p12` kèm mật khẩu) và **App Store Provisioning Profile** (`.mobileprovision`) cho `com.vnpunchflix.cinema`.
3. Tạo App mới trong **App Store Connect** với Bundle ID `com.vnpunchflix.cinema`.
4. Vào **App Store Connect → Users and Access → Integrations → App Store Connect API** → tạo API Key quyền **App Manager** → tải file `.p8` và lưu lại `Key ID`, `Issuer ID`.

### Bước 2 — Điền 7 Secrets vào GitHub Repo
Vào `Settings → Secrets and variables → Actions → New repository secret` và thêm:
- `APPLE_TEAM_ID`: Mã Team ID 10 ký tự trong Apple Developer.
- `APPLE_CERT_P12_BASE64`: Nội dung base64 của file `.p12`.
- `APPLE_CERT_PASSWORD`: Mật khẩu file `.p12`.
- `APPLE_PROVISION_PROFILE_BASE64`: Nội dung base64 của file `.mobileprovision`.
- `ASC_KEY_ID`: Key ID của API Key.
- `ASC_ISSUER_ID`: Issuer ID của App Store Connect.
- `ASC_API_KEY_P8_BASE64`: Nội dung base64 của file `AuthKey_XXXX.p8`.

*(Mẹo đổi file sang Base64 trên PowerShell Windows)*:
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\file.p12")) | Set-Clipboard
```

### Bước 3 — Bấm 1 Nút Tự Build & Up TestFlight
Vào tab **Actions** → **Build & Upload VNPunchFlix iOS (TestFlight / IPA)** → chọn `build_mode = testflight` → **Run workflow** (hoặc đẩy tag `git tag ios-v2.3.0 && git push origin ios-v2.3.0`). Sau ~8 phút bản build sẽ tự hiện trong **App Store Connect → TestFlight** để mời iPhone tải về!
