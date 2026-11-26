# VNPunchFlix — Cloudflare Free Edge Infrastructure

- **Primary Free Domain & Unlimited Bandwidth CDN**: `https://vnpunchflix.pages.dev`
- **Backup Edge Gateway Worker**: `https://live.vnpunchflix.workers.dev`
- **Routes**:
  - `/` & `/flix/` — PUCHFLIX v18.0 (Multi-Source Movie Hub + Watch Party v18.0)
  - `/ws/party` — Cloudflare Edge WebSocket Proxy (hides Singapore VPS origin IP)
  - `/sports/` — SPORT AI LIVE (ESPN Live Scoreboard + Vietnamese AI Commentator)
  - `/api/sports/matches` — Edge-Cached Live Sports API (25s Cloudflare PoP Cache)
  - `/gym/` — Quyền PV Fitness & Anya Fitness Center
  - `/edge-health` — Live Cloudflare Edge PoP / TLS / Security Shield status
