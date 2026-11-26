# VNPunchFlix — Full-Stack Streaming Platform (Netflix/VieON Architecture on Cloudflare Free)

Nền tảng xem phim trực tuyến Full-stack siêu nhẹ chạy trên **Cloudflare Edge (Pages + Workers + D1 SQLite)** với chi phí **0đ/tháng**, tối ưu chống giật lag trên cả thiết bị di động cấu hình yếu.

## Live Production URLs
- **Trang chủ & Xem phim:** https://vnpunchflix.pages.dev/
- **Chọn hồ sơ (Multi-Profile / Kids Mode):** https://vnpunchflix.pages.dev/profile
- **Trang quản trị (Admin RBAC + TMDB Auto-Fill):** https://vnpunchflix.pages.dev/admin
- **Cloudflare Edge Mirror:** https://live.vnpunchflix.workers.dev/
- **Edge Health & D1 Telemetry:** https://vnpunchflix.pages.dev/edge-health
- **Kho phim Classic & Watch Party Video Call:** https://vnpunchflix.pages.dev/classic
- **Thể thao AI Live:** https://vnpunchflix.pages.dev/sports/

## Tài khoản Demo (đã seed sẵn trong Cloudflare D1)
- **Admin:** `admin@vnpunchflix.dev` / `Admin@123456` *(có sẵn 2 profile: Admin Khanh & Bé Mây Kids)*
- **User:** `demo@vnpunchflix.dev` / `Demo@123456` *(có sẵn 2 profile: Tài Khoản VIP & Thiếu Nhi Kids)*

## Cấu trúc thư mục
```
vnpunchflix/
├── db/
│   ├── schema.sql          # 7 bảng chuẩn hóa (users, profiles, movies, episodes, watch_history, watchlist, comments)
│   └── seed.sql            # Dữ liệu mẫu (10 phim, 16 tập HLS/MP4, 2 tài khoản, 4 hồ sơ, bình luận)
├── worker/
│   └── index.js            # Full-Stack API v1 + PBKDF2/JWT Auth + RBAC + TMDB v3 + Dynamic SEO + Edge WAF + WS Proxy
├── public/
│   ├── index.html          # Giao diện chính Dark Mode (Home, Search, Profile Gate, Watch Page, Comments)
│   ├── admin.html          # Trang quản trị /admin (KPI Stats, CRUD Phim/Tập, TMDB Auto-Fill, User RBAC)
│   ├── app.js              # SPA siêu nhẹ (SWR Cache, Hover Trailer 1.5s, HLS.js Anti-Lag, Skip Intro, Auto-Next)
│   └── styles.css          # GPU-accelerated CSS (transform/opacity, tắt backdrop-filter trên mobile)
├── wrangler.jsonc          # Cấu hình Cloudflare Worker + D1 binding
├── .env.example            # Mẫu biến môi trường (JWT_SECRET, TMDB_API_KEY)
└── README.md
```

## Hướng dẫn chạy Local & Deploy

### 1. Cài đặt môi trường
```bash
git clone https://github.com/123okmen/vnpunchflix.git
cd vnpunchflix
cp .env.example .dev.vars
```

### 2. Khởi tạo Database SQLite (Local D1) & Seed dữ liệu
```bash
npx wrangler d1 execute vnpunchflix-db --local --file=./db/schema.sql
npx wrangler d1 execute vnpunchflix-db --local --file=./db/seed.sql
```

### 3. Chạy Local Development Server
```bash
npx wrangler dev
```

### 4. Deploy lên Production (Cloudflare Free)
```bash
npx wrangler d1 execute vnpunchflix-db --remote --file=./db/schema.sql
npx wrangler secret put JWT_SECRET
npx wrangler secret put TMDB_API_KEY
npx wrangler deploy
```
