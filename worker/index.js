/**
 * VNPunchFlix Enterprise Streaming Platform â€” Full-Stack Cloudflare Edge Worker
 * Features:
 *  - Cloudflare D1 SQLite (7 tables: users, profiles, movies, episodes, watch_history, watchlist, comments)
 *  - Web Crypto PBKDF2-HMAC-SHA256 passwords + HMAC-SHA256 JWT (Bearer + HttpOnly cookie)
 *  - Multi-Profile (max 4/account) + Server-Side Kids Mode (is_kids hides 16+/18+)
 *  - Admin RBAC (/api/v1/admin/*) + TMDB API v3 Auto-Fill (+ public fallback)
 *  - Dynamic SEO Meta Tag Injection for /watch/:slug & /movie/:slug
 *  - Edge WAF-Lite + OWASP Security Headers + Cloudflare Edge Cache (SWR)
 *  - Preserves Watch Party WebSocket (/ws/party), /sports/, /api/sports/*, /gym/
 */

const SITE_MODE = "cinema";
const REALTIME_ORIGIN = "136.85.54.204.sslip.io";
const STATIC_ORIGIN_PRIMARY = "https://raw.githubusercontent.com/123okmen/vnpunchflix/4a2f23340ecb317c511ff334591ef23efc59c8de";
const STATIC_ORIGIN_FALLBACK = "https://123okmen.github.io/vnpunchflix";
const TV_APK_RELEASE_URL = "https://github.com/123okmen/vnpunchflix/releases/download/tv-v2.1.0/VNPunchFlix-TV-v2.1.apk";
const TV_APK_FILENAME = "VNPunchFlix-TV-v2.1.apk";
const TV_APK_VERSION = "2.1.0";
const TV_APK_VERSION_CODE = 3;
const TV_APK_SHA256 = "989e8115294b9f6404a6b5f99816413acc5d1096659de49953b575534c9624b4";
const TV_APK_SIZE = 33361;
const TV_UI_VERSION = "2.4.0";
const CACHE_VER = "v43";

const BLOCKED_PATH_RE = /(\/\.env|\/\.git|\/wp-admin|\/wp-login|\/xmlrpc\.php|\/phpmyadmin|\/cgi-bin|\/etc\/passwd)/i;
const BAD_QUERY_RE = /(<script|union\s+select|drop\s+table|sleep\(|benchmark\(|eval\()/i;

const MIME_MAP = {
  html: "text/html; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  vtt: "text/vtt; charset=utf-8",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon"
};

function guessMime(pathname) {
  const ext = (pathname.split(".").pop() || "").toLowerCase();
  return MIME_MAP[ext] || "application/octet-stream";
}

function escapeAttr(str) {
  return String(str || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function slugify(str) {
  return String(str || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/Ä‘/g, "d").replace(/Ä/g, "d")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96) || ("movie-" + Date.now());
}

function parseGenres(raw) {
  if (Array.isArray(raw)) return raw.map(x => String(x).trim()).filter(Boolean);
  try {
    const p = JSON.parse(raw || "[]");
    return Array.isArray(p) ? p.map(x => String(x).trim()).filter(Boolean) : [];
  } catch {
    return String(raw || "").split(",").map(s => s.trim()).filter(Boolean);
  }
}

function formatMovieRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    tmdbId: r.tmdb_id,
    title: r.title,
    slug: r.slug,
    description: r.description,
    poster: r.poster,
    backdrop: r.backdrop,
    trailerUrl: r.trailer_url,
    releaseYear: r.release_year,
    genres: parseGenres(r.genres),
    ageRating: r.age_rating,
    type: r.type,
    views: r.views || 0,
    createdAt: r.created_at
  };
}

function buildSecurityHeaders(pathname, baseHeaders = {}, extra = {}) {
  const h = new Headers(baseHeaders);
  h.delete("server");
  h.delete("x-powered-by");
  h.delete("x-github-request-id");
  h.delete("x-fastly-request-id");

  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("X-Edge-Shield", "VNPunchFlix-Cloudflare-Free");

  if (pathname.startsWith("/gym") || pathname.startsWith("/sports")) {
    h.set("Referrer-Policy", "strict-origin-when-cross-origin");
    h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    h.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; " +
      "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:; " +
      "img-src 'self' data: https:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; " +
      "connect-src 'self' https:; frame-ancestors 'none'; base-uri 'self';"
    );
  } else {
    h.set("Referrer-Policy", "strict-origin-when-cross-origin");
    h.set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(), payment=()");
    h.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com https://www.gstatic.com https://*.gstatic.com; " +
      "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://fonts.googleapis.com; " +
      "font-src 'self' https://cdnjs.cloudflare.com https://fonts.gstatic.com data:; " +
      "img-src 'self' data: blob: https:; media-src 'self' blob: https:; worker-src 'self' blob:; " +
      "connect-src 'self' https: wss:; frame-src 'self' https:; frame-ancestors 'none'; base-uri 'self';"
    );
  }

  for (const [k, v] of Object.entries(extra)) {
    h.set(k, v);
  }
  return h;
}

function jsonResp(data, status = 200, extraHeaders = {}, pathname = "/api/v1") {
  return new Response(JSON.stringify(data), {
    status,
    headers: buildSecurityHeaders(pathname, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, extraHeaders)
  });
}

// ==================== CRYPTO: PBKDF2-SHA256 + HMAC-SHA256 JWT ====================
function toHex(buf) {
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return arr;
}

function b64urlEncode(strOrBytes) {
  const bytes = typeof strOrBytes === "string" ? new TextEncoder().encode(strOrBytes) : new Uint8Array(strOrBytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  const pad = str.length % 4 ? "=".repeat(4 - (str.length % 4)) : "";
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return `pbkdf2:100000:${toHex(salt)}:${toHex(bits)}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split(":");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iters = parseInt(parts[1], 10);
  const salt = fromHex(parts[2]);
  const expected = parts[3];
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iters }, key, 256);
  const actual = toHex(bits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function getJwtSecret(env) {
  return (env && env.JWT_SECRET) || "vnpunchflix-dev-fallback-secret-change-me";
}

async function signJwt(payload, env, ttlSec = 60 * 60 * 24 * 7) {
  const header = b64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64urlEncode(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec }));
  const data = `${header}.${body}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(getJwtSecret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return `${data}.${b64urlEncode(sig)}`;
}

async function verifyJwt(token, env) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const data = `${parts[0]}.${parts[1]}`;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(getJwtSecret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const sigBytes = b64urlDecode(parts[2]);
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(data));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function extractToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)vnpf_token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function getAuthUser(request, env) {
  const token = extractToken(request);
  if (!token) return null;
  const claims = await verifyJwt(token, env);
  if (!claims || !claims.sub) return null;
  const user = await env.DB.prepare("SELECT id, email, role, is_locked, created_at FROM users WHERE id = ?").bind(claims.sub).first();
  if (!user || user.is_locked) return null;
  return user;
}

function sessionCookie(token, maxAge = 60 * 60 * 24 * 7) {
  return `vnpf_token=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

// ==================== API v1 HANDLER ====================
async function handleApiV1(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;
  const colo = (request.cf && request.cf.colo) || "EDGE";

  if (!env || !env.DB) {
    return jsonResp({ ok: false, error: "Cloudflare D1 binding DB chÆ°a sáºµn sÃ ng" }, 503);
  }

  // ---- AUTH ----
  if (path === "/api/v1/auth/register" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const name = String(body.name || email.split("@")[0] || "ThÃ nh viÃªn").trim().slice(0, 32);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResp({ ok: false, error: "Email khÃ´ng há»£p lá»‡" }, 400);
    if (password.length < 6) return jsonResp({ ok: false, error: "Máº­t kháº©u tá»‘i thiá»ƒu 6 kÃ½ tá»±" }, 400);

    const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
    if (exists) return jsonResp({ ok: false, error: "Email nÃ y Ä‘Ã£ Ä‘Æ°á»£c Ä‘Äƒng kÃ½" }, 409);

    const pwHash = await hashPassword(password);
    const ins = await env.DB.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'USER')").bind(email, pwHash).run();
    const userId = ins.meta.last_row_id;
    await env.DB.prepare("INSERT INTO profiles (user_id, name, avatar, is_kids) VALUES (?, ?, 'ðŸŽ¬', 0)").bind(userId, name).run();

    const profiles = (await env.DB.prepare("SELECT id, user_id AS userId, name, avatar, is_kids AS isKids FROM profiles WHERE user_id = ? ORDER BY id ASC").bind(userId).all()).results;
    const token = await signJwt({ sub: userId, email, role: "USER" }, env);
    return jsonResp({
      ok: true,
      token,
      user: { id: userId, email, role: "USER" },
      profiles: profiles.map(p => ({ ...p, isKids: Boolean(p.isKids) }))
    }, 201, { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/api/v1/auth/login" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = await env.DB.prepare("SELECT id, email, password_hash, role, is_locked FROM users WHERE email = ?").bind(email).first();
    if (!user) return jsonResp({ ok: false, error: "Sai email hoáº·c máº­t kháº©u" }, 401);
    if (user.is_locked) return jsonResp({ ok: false, error: "TÃ i khoáº£n nÃ y Ä‘Ã£ bá»‹ quáº£n trá»‹ viÃªn khÃ³a" }, 403);
    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) return jsonResp({ ok: false, error: "Sai email hoáº·c máº­t kháº©u" }, 401);

    const profiles = (await env.DB.prepare("SELECT id, user_id AS userId, name, avatar, is_kids AS isKids FROM profiles WHERE user_id = ? ORDER BY id ASC").bind(user.id).all()).results;
    const token = await signJwt({ sub: user.id, email: user.email, role: user.role }, env);
    return jsonResp({
      ok: true,
      token,
      user: { id: user.id, email: user.email, role: user.role },
      profiles: profiles.map(p => ({ ...p, isKids: Boolean(p.isKids) }))
    }, 200, { "Set-Cookie": sessionCookie(token) });
  }

  if (path === "/api/v1/auth/logout" && method === "POST") {
    return jsonResp({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }

  if (path === "/api/v1/auth/me" && method === "GET") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, authenticated: false }, 200);
    const profiles = (await env.DB.prepare("SELECT id, user_id AS userId, name, avatar, is_kids AS isKids FROM profiles WHERE user_id = ? ORDER BY id ASC").bind(user.id).all()).results;
    return jsonResp({
      ok: true,
      authenticated: true,
      user: { id: user.id, email: user.email, role: user.role },
      profiles: profiles.map(p => ({ ...p, isKids: Boolean(p.isKids) }))
    });
  }

  // ---- PROFILES (MAX 4 PER ACCOUNT) ----
  if (path === "/api/v1/profiles" && method === "GET") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const rows = (await env.DB.prepare("SELECT id, user_id AS userId, name, avatar, is_kids AS isKids FROM profiles WHERE user_id = ? ORDER BY id ASC").bind(user.id).all()).results;
    return jsonResp({ ok: true, profiles: rows.map(p => ({ ...p, isKids: Boolean(p.isKids) })) });
  }

  if (path === "/api/v1/profiles" && method === "POST") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM profiles WHERE user_id = ?").bind(user.id).first();
    if ((cnt?.c || 0) >= 4) {
      return jsonResp({ ok: false, error: "Má»—i tÃ i khoáº£n chá»‰ Ä‘Æ°á»£c táº¡o tá»‘i Ä‘a 4 há»“ sÆ¡ (Profile)!" }, 400);
    }
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim().slice(0, 32);
    if (!name) return jsonResp({ ok: false, error: "Vui lÃ²ng nháº­p tÃªn há»“ sÆ¡" }, 400);
    const avatar = String(body.avatar || "ðŸŽ¬").slice(0, 8);
    const isKids = body.isKids ? 1 : 0;
    const ins = await env.DB.prepare("INSERT INTO profiles (user_id, name, avatar, is_kids) VALUES (?, ?, ?, ?)").bind(user.id, name, avatar, isKids).run();
    return jsonResp({
      ok: true,
      profile: { id: ins.meta.last_row_id, userId: user.id, name, avatar, isKids: Boolean(isKids) }
    }, 201);
  }

  const profMatch = path.match(/^\/api\/v1\/profiles\/(\d+)$/);
  if (profMatch) {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const pid = parseInt(profMatch[1], 10);
    const existing = await env.DB.prepare("SELECT * FROM profiles WHERE id = ? AND user_id = ?").bind(pid, user.id).first();
    if (!existing) return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y há»“ sÆ¡" }, 404);

    if (method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name || existing.name).trim().slice(0, 32);
      const avatar = String(body.avatar || existing.avatar).slice(0, 8);
      const isKids = body.isKids !== undefined ? (body.isKids ? 1 : 0) : existing.is_kids;
      await env.DB.prepare("UPDATE profiles SET name = ?, avatar = ?, is_kids = ? WHERE id = ?").bind(name, avatar, isKids, pid).run();
      return jsonResp({ ok: true, profile: { id: pid, userId: user.id, name, avatar, isKids: Boolean(isKids) } });
    }
    if (method === "DELETE") {
      const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM profiles WHERE user_id = ?").bind(user.id).first();
      if ((cnt?.c || 0) <= 1) return jsonResp({ ok: false, error: "Pháº£i giá»¯ láº¡i Ã­t nháº¥t 1 há»“ sÆ¡" }, 400);
      await env.DB.prepare("DELETE FROM profiles WHERE id = ? AND user_id = ?").bind(pid, user.id).run();
      return jsonResp({ ok: true });
    }
  }

  // ---- SMART TV OTA & IN-APP APK AUTO-UPDATE MANIFEST (/api/v1/tv-update) ----
  if (path === "/api/v1/tv-update" && method === "GET") {
    return jsonResp({
      ok: true,
      versionCode: TV_APK_VERSION_CODE,
      versionName: TV_APK_VERSION,
      uiVersion: TV_UI_VERSION,
      minRequiredCode: 1,
      apkUrl: `${url.origin}/VNPunchFlix-TV.apk`,
      mirrorUrl: TV_APK_RELEASE_URL,
      sha256: TV_APK_SHA256,
      sizeBytes: TV_APK_SIZE,
      downloaderCode: "2385583",
      releaseDate: "2026-12-01",
      changelog: [
        "Cháº¿ Äá»™ SiÃªu MÆ°á»£t cho Smart TV & MÃ¡y Chiáº¿u cáº¥u hÃ¬nh yáº¿u (tá»‘i Æ°u bá»™ nhá»› Ä‘á»‡m video HLS)",
        "LÆ°u Ä‘á»‡m danh má»¥c vÃ  táº­p phim trá»±c tiáº¿p trÃªn bá»™ nhá»› TV giÃºp má»Ÿ trang nhanh vÃ  giáº£m táº£i mÃ¡y chá»§",
        "NÃºt 3 gáº¡ch (â˜° Bá»™ Lá»c) gá»n gÃ ng: lá»c káº¿t há»£p Thá»ƒ loáº¡i, Quá»‘c gia, NÄƒm phÃ¡t hÃ nh vÃ  NgÃ´n ngá»¯",
        "Há»£p nháº¥t Ä‘a nguá»“n phim KKPhim + NguonC, tá»± Ä‘á»™ng chuyá»ƒn sang mÃ¡y chá»§ dá»± phÃ²ng khi cáº§n",
        "Cáº£i thiá»‡n tá»‘c Ä‘á»™ pháº£n há»“i phÃ­m Ä‘iá»u hÆ°á»›ng Remote TV 4 chiá»u"
      ]
    }, 200, { "Cache-Control": "public, max-age=120, s-maxage=120" });
  }

  // ---- EDGE-CACHED EXTERNAL CATALOG PROXY (SHIELD UPSTREAM APIs + 15m CLOUDFLARE EDGE RAM) ----
  if (path === "/api/v1/edge-catalog" && method === "GET") {
    const provider = (url.searchParams.get("provider") || "kkphim").toLowerCase();
    const rawTarget = (url.searchParams.get("path") || "").trim();
    if (!rawTarget || rawTarget.includes("..") || rawTarget.includes("://") || !rawTarget.startsWith("/")) {
      return jsonResp({ ok: false, error: "Invalid catalog path" }, 400);
    }
    let upstreamUrl = "";
    if (provider === "kkphim") {
      if (!/^\/(danh-sach|v1\/api\/|phim\/|the-loai|quoc-gia)[A-Za-z0-9\-_\/.?=&%+]*$/.test(rawTarget)) {
        return jsonResp({ ok: false, error: "Blocked provider path" }, 400);
      }
      upstreamUrl = `https://phimapi.com${rawTarget}`;
    } else if (provider === "nguonc") {
      if (!/^\/api\/(films\/|film\/)[A-Za-z0-9\-_\/.?=&%+]+$/.test(rawTarget)) {
        return jsonResp({ ok: false, error: "Blocked provider path" }, 400);
      }
      upstreamUrl = `https://phim.nguonc.com${rawTarget}`;
    } else if (provider === "ophim") {
      if (!/^\/(danh-sach|v1\/api\/|phim\/)[A-Za-z0-9\-_\/.?=&%+]*$/.test(rawTarget)) {
        return jsonResp({ ok: false, error: "Blocked provider path" }, 400);
      }
      upstreamUrl = `https://ophim1.com${rawTarget}`;
    } else {
      return jsonResp({ ok: false, error: "Unsupported provider" }, 400);
    }

    const cache = caches.default;
    const edgeKey = new Request(`${url.origin}/api/v1/edge-catalog?provider=${provider}&path=${encodeURIComponent(rawTarget)}&cv=${CACHE_VER}`, { method: "GET" });
    const cached = await cache.match(edgeKey);
    if (cached) {
      return new Response(cached.body, {
        status: cached.status,
        headers: buildSecurityHeaders(path, cached.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
      });
    }

    try {
      const up = await fetch(upstreamUrl, {
        headers: { "User-Agent": "VNPunchFlix-EdgeProxy/3.0", "Accept": "application/json" }
      });
      const bodyBuf = await up.arrayBuffer();
      const ttl = rawTarget.includes("tim-kiem") || rawTarget.includes("search") ? 300 : 900;
      const resp = new Response(bodyBuf, {
        status: up.status,
        headers: buildSecurityHeaders(path, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${ttl}, s-maxage=${ttl}, stale-while-revalidate=3600`
        }, { "X-CF-Edge-Cache": "MISS", "X-CF-Colo": colo })
      });
      if (up.status === 200) ctx.waitUntil(cache.put(edgeKey, resp.clone()));
      return resp;
    } catch (e) {
      return jsonResp({ ok: false, error: "Upstream catalog timeout" }, 502);
    }
  }

  // ---- CLOUDFLARE EDGE AD-FREE M3U8 CLEANER (/api/v1/clean-m3u8) ----
  // Tá»± Ä‘á»™ng lá»c bá» cÃ¡c Ä‘oáº¡n quáº£ng cÃ¡o chÃ¨n giá»¯a phim (#EXT-X-DISCONTINUITY / adjump / ad_)
  // vÃ  giá»¯ nguyÃªn luá»“ng segment trá»±c tiáº¿p tá»« CDN tá»‘c Ä‘á»™ cao!
  if (path === "/api/v1/clean-m3u8" && method === "GET") {
    const target = (url.searchParams.get("url") || "").trim();
    if (!/^https:\/\/[A-Za-z0-9.\-]+\/.+\.m3u8(\?.*)?$/i.test(target)) {
      return jsonResp({ ok: false, error: "Invalid M3U8 URL" }, 400);
    }
    try {
      const targetUrl = new URL(target);
      const up = await fetch(target, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          "Referer": `${targetUrl.origin}/`,
          "Accept": "*/*"
        }
      });
      if (!up.ok) return new Response("Upstream M3U8 error", { status: up.status });
      const rawText = await up.text();
      const baseOrigin = targetUrl.origin;
      const baseDir = target.slice(0, target.lastIndexOf("/") + 1);

      const toAbs = (line) => {
        if (/^https?:\/\//i.test(line)) return line;
        if (line.startsWith("/")) return baseOrigin + line;
        return baseDir + line;
      };

      const lines = rawText.split(/\r?\n/);
      const isMaster = rawText.includes("#EXT-X-STREAM-INF");
      const out = [];

      if (isMaster) {
        for (let i = 0; i < lines.length; i++) {
          const ln = lines[i].trim();
          if (!ln) continue;
          if (ln.startsWith("#")) {
            // Rewrite URI="..." inside tags if relative
            out.push(ln.replace(/URI="([^"]+)"/g, (_, u) => `URI="${toAbs(u)}"`));
          } else {
            const absSub = toAbs(ln);
            out.push(`${url.origin}/api/v1/clean-m3u8?url=${encodeURIComponent(absSub)}`);
          }
        }
      } else {
        // Media playlist: split into discontinuity blocks & drop injected ad blocks
        const AD_URL_RE = /(adjump|\/ad[s]?\/|quangcao|banner|bet|casino|v5\/ad|promo|sponsor|convertv7\/ad)/i;
        const blocks = [];
        let cur = { header: [], segs: [], hasDisc: false };
        let headerDone = false;
        let pendingMeta = [];

        for (let i = 0; i < lines.length; i++) {
          const ln = lines[i].trim();
          if (!ln) continue;
          if (ln === "#EXT-X-DISCONTINUITY") {
            blocks.push(cur);
            cur = { header: [], segs: [], hasDisc: true };
            headerDone = true;
            continue;
          }
          if (!headerDone && !ln.startsWith("#EXTINF") && !ln.startsWith("#EXT-X-KEY") && !ln.startsWith("#EXT-X-BYTERANGE") && ln.startsWith("#")) {
            cur.header.push(ln);
          } else if (ln.startsWith("#")) {
            headerDone = true;
            pendingMeta.push(ln.replace(/URI="([^"]+)"/g, (_, u) => `URI="${toAbs(u)}"`));
          } else {
            headerDone = true;
            const absSeg = toAbs(ln);
            cur.segs.push({ meta: pendingMeta, uri: absSeg });
            pendingMeta = [];
          }
        }
        if (pendingMeta.length) cur.header.push(...pendingMeta);
        blocks.push(cur);

        // Emit header from first block
        if (blocks.length) out.push(...blocks[0].header);

        const totalSegs = blocks.reduce((acc, b) => acc + b.segs.length, 0);
        for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
          const b = blocks[bIdx];
          if (!b.segs.length) continue;
          const isAdByUrl = b.segs.some((s) => AD_URL_RE.test(s.uri));
          // Heuristic: short discontinuity block (<= 14 segments) embedded inside a full movie (>= 30 segments)
          const isShortInjectedAd = b.hasDisc && totalSegs >= 30 && b.segs.length <= 14 && bIdx > 0;
          if (isAdByUrl || isShortInjectedAd) continue;

          if (b.hasDisc && out.length > 0 && out[out.length - 1] !== "#EXT-X-DISCONTINUITY") {
            out.push("#EXT-X-DISCONTINUITY");
          }
          for (const s of b.segs) {
            out.push(...s.meta, s.uri);
          }
        }
        if (!out.includes("#EXT-X-ENDLIST") && rawText.includes("#EXT-X-ENDLIST")) {
          out.push("#EXT-X-ENDLIST");
        }
      }

      return new Response(out.join("\n") + "\n", {
        status: 200,
        headers: buildSecurityHeaders(path, {
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=180, s-maxage=180",
          "X-VNPF-AdFree": "CLEANED"
        })
      });
    } catch (e) {
      return new Response("Clean M3U8 proxy error", { status: 502 });
    }
  }

  // ---- MOVIES CATALOG & SMART SEARCH (WITH KIDS FILTER & CLOUDFLARE EDGE CACHE) ----
  if (path === "/api/v1/movies" && method === "GET") {
    const cache = caches.default;
    const edgeKey = new Request(`${url.origin}${path}${url.search}&cv=${CACHE_VER}`, { method: "GET" });
    if (url.searchParams.get("nocache") !== "1") {
      const cached = await cache.match(edgeKey);
      if (cached) {
        return new Response(cached.body, {
          status: cached.status,
          headers: buildSecurityHeaders(path, cached.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
        });
      }
    }

    const q = (url.searchParams.get("q") || "").trim();
    const genre = (url.searchParams.get("genre") || "").trim();
    const year = parseInt(url.searchParams.get("year") || "0", 10);
    const type = (url.searchParams.get("type") || "").toUpperCase();
    const sort = url.searchParams.get("sort") || "trending";
    const kids = url.searchParams.get("kids") === "1";
    const limit = Math.min(60, Math.max(1, parseInt(url.searchParams.get("limit") || "40", 10)));

    const where = [];
    const params = [];
    if (kids) {
      where.push("age_rating NOT IN ('16+', '18+')");
    }
    if (q) {
      where.push("(title LIKE ? OR description LIKE ? OR genres LIKE ?)");
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    if (genre) {
      where.push("genres LIKE ?");
      params.push(`%${genre}%`);
    }
    if (year > 1900) {
      where.push("release_year = ?");
      params.push(year);
    }
    if (type === "MOVIE" || type === "SERIES") {
      where.push("type = ?");
      params.push(type);
    }

    const orderBy = sort === "newest" ? "release_year DESC, id DESC" : "views DESC, id DESC";
    const sql = `SELECT * FROM movies ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${orderBy} LIMIT ?`;
    params.push(limit);

    const rows = (await env.DB.prepare(sql).bind(...params).all()).results || [];
    const movies = rows.map(formatMovieRow);
    const allGenres = [...new Set(movies.flatMap(m => m.genres))].sort();
    const allYears = [...new Set(movies.map(m => m.releaseYear))].sort((a, b) => b - a);

    const resp = jsonResp(
      { ok: true, count: movies.length, kidsFiltered: kids, movies, filters: { genres: allGenres, years: allYears } },
      200,
      { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300", "X-CF-Edge-Cache": "MISS", "X-CF-Colo": colo }
    );
    ctx.waitUntil(cache.put(edgeKey, resp.clone()));
    return resp;
  }

  const movieSlugMatch = path.match(/^\/api\/v1\/movies\/([a-z0-9-]+)$/);
  if (movieSlugMatch && method === "GET") {
    const slug = movieSlugMatch[1];
    const kids = url.searchParams.get("kids") === "1";
    const cache = caches.default;
    const edgeKey = new Request(`${url.origin}${path}?kids=${kids ? 1 : 0}&cv=${CACHE_VER}`, { method: "GET" });
    if (url.searchParams.get("nocache") !== "1") {
      const cached = await cache.match(edgeKey);
      if (cached) {
        return new Response(cached.body, {
          status: cached.status,
          headers: buildSecurityHeaders(path, cached.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
        });
      }
    }

    const row = await env.DB.prepare("SELECT * FROM movies WHERE slug = ?").bind(slug).first();
    if (!row) return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y phim" }, 404);
    if (kids && (row.age_rating === "16+" || row.age_rating === "18+")) {
      return jsonResp({ ok: false, error: "Ná»™i dung bá»‹ giá»›i háº¡n trong Cháº¿ Ä‘á»™ Tráº» em (Kids Mode)" }, 403);
    }

    // Sampled batched view counter (cuts D1 writes by >95% under viral traffic)
    if (Math.random() < 0.25) {
      ctx.waitUntil(env.DB.prepare("UPDATE movies SET views = views + 4 WHERE id = ?").bind(row.id).run());
    }

    const eps = (await env.DB.prepare(
      "SELECT id, movie_id AS movieId, season_number AS seasonNumber, episode_number AS episodeNumber, title, video_url AS videoUrl, subtitle_url AS subtitleUrl, intro_start AS introStart, intro_end AS introEnd FROM episodes WHERE movie_id = ? ORDER BY season_number ASC, episode_number ASC"
    ).bind(row.id).all()).results || [];

    const genres = parseGenres(row.genres);
    const firstGenre = genres[0] || "";
    const simSql = kids
      ? "SELECT * FROM movies WHERE id != ? AND age_rating NOT IN ('16+', '18+') AND (? = '' OR genres LIKE ?) ORDER BY views DESC LIMIT 8"
      : "SELECT * FROM movies WHERE id != ? AND (? = '' OR genres LIKE ?) ORDER BY views DESC LIMIT 8";
    const similarRows = (await env.DB.prepare(simSql).bind(row.id, firstGenre, `%${firstGenre}%`).all()).results || [];

    const resp = jsonResp({
      ok: true,
      movie: formatMovieRow({ ...row, views: (row.views || 0) + 1 }),
      episodes: eps,
      similar: similarRows.map(formatMovieRow)
    }, 200, { "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300", "X-CF-Edge-Cache": "MISS", "X-CF-Colo": colo });
    ctx.waitUntil(cache.put(edgeKey, resp.clone()));
    return resp;
  }

  // ---- SYNC EXTERNAL LIVE MOVIE (KKPhim/NguonC) INTO D1 FOR HISTORY / WATCHLIST / COMMENTS ----
  if (path === "/api/v1/movies/sync-external" && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const rawSlug = String(b.slug || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 110);
    const title = String(b.title || "").trim().slice(0, 160);
    if (!rawSlug || !title) return jsonResp({ ok: false, error: "Thiáº¿u slug hoáº·c title" }, 400);

    const existing = await env.DB.prepare("SELECT * FROM movies WHERE slug = ?").bind(rawSlug).first();
    if (existing) {
      return jsonResp({ ok: true, movie: formatMovieRow(existing) });
    }
    const desc = String(b.description || "").trim().slice(0, 1800);
    const poster = String(b.poster || "").trim().slice(0, 500);
    const backdrop = String(b.backdrop || poster).trim().slice(0, 500);
    const year = parseInt(b.releaseYear || "2026", 10) || 2026;
    const genres = JSON.stringify(parseGenres(b.genres));
    const ageRating = ["P", "13+", "16+", "18+"].includes(b.ageRating) ? b.ageRating : "13+";
    const type = b.type === "SERIES" ? "SERIES" : "MOVIE";

    const ins = await env.DB.prepare(
      `INSERT OR IGNORE INTO movies (title, slug, description, poster, backdrop, release_year, genres, age_rating, type, views)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).bind(title, rawSlug, desc, poster, backdrop, year, genres, ageRating, type).run();
    const row = await env.DB.prepare("SELECT * FROM movies WHERE slug = ?").bind(rawSlug).first();
    return jsonResp({ ok: true, movie: formatMovieRow(row) }, ins.meta?.last_row_id ? 201 : 200);
  }

  // ---- DYNAMIC WEBVTT SUBTITLES (.vtt) ----
  const subMatch = path.match(/^\/api\/v1\/subtitles\/(\d+)$/);
  if (subMatch && method === "GET") {
    const epId = parseInt(subMatch[1], 10);
    const ep = await env.DB.prepare("SELECT e.title AS ep_title, m.title AS movie_title, e.intro_start, e.intro_end FROM episodes e JOIN movies m ON m.id = e.movie_id WHERE e.id = ?").bind(epId).first();
    const title = ep ? `${ep.movie_title} â€” ${ep.ep_title}` : "VNPunchFlix Vietsub";
    const vtt = [
      "WEBVTT",
      "",
      "00:00:01.000 --> 00:00:05.000",
      `[VNPunchFlix Vietsub] ${title}`,
      "",
      "00:00:05.500 --> 00:00:12.000",
      "Äang phÃ¡t pháº§n giá»›i thiá»‡u má»Ÿ Ä‘áº§u â€” Báº¥m 'Bá» qua giá»›i thiá»‡u' Ä‘á»ƒ xem ngay!",
      "",
      "00:00:13.000 --> 00:00:22.000",
      "Luá»“ng HLS Adaptive Bitrate tá»‘i Æ°u trÃªn háº¡ táº§ng Cloudflare Edge Free.",
      "",
      "00:00:24.000 --> 00:00:35.000",
      "ChÃºc báº¡n cÃ³ tráº£i nghiá»‡m Ä‘iá»‡n áº£nh mÆ°á»£t mÃ , khÃ´ng giáº­t lag cÃ¹ng VNPunchFlix!",
      "",
      "00:00:36.000 --> 00:00:48.000",
      "Tiáº¿n Ä‘á»™ xem phim Ä‘Æ°á»£c tá»± Ä‘á»™ng lÆ°u má»—i 10 giÃ¢y theo tá»«ng há»“ sÆ¡ (Profile).",
      ""
    ].join("\n");
    return new Response(vtt, {
      status: 200,
      headers: buildSecurityHeaders(path, {
        "Content-Type": "text/vtt; charset=utf-8",
        "Cache-Control": "public, max-age=3600"
      })
    });
  }

  // ---- WATCH HISTORY (PER PROFILE) ----
  if (path === "/api/v1/history" && method === "GET") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const profileId = parseInt(url.searchParams.get("profileId") || "0", 10);
    const prof = await env.DB.prepare("SELECT id, is_kids FROM profiles WHERE id = ? AND user_id = ?").bind(profileId, user.id).first();
    if (!prof) return jsonResp({ ok: false, error: "Há»“ sÆ¡ khÃ´ng há»£p lá»‡" }, 403);

    const sql = prof.is_kids
      ? `SELECT h.id, h.profile_id AS profileId, h.movie_id AS movieId, h.episode_id AS episodeId, h.progress_seconds AS progressSeconds, h.duration_seconds AS durationSeconds, h.updated_at AS updatedAt,
                m.title, m.slug, m.poster, m.backdrop, m.release_year AS releaseYear, m.age_rating AS ageRating, m.type, m.genres,
                e.season_number AS seasonNumber, e.episode_number AS episodeNumber, e.title AS episodeTitle
         FROM watch_history h
         JOIN movies m ON m.id = h.movie_id
         LEFT JOIN episodes e ON e.id = h.episode_id
         WHERE h.profile_id = ? AND m.age_rating NOT IN ('16+', '18+')
         ORDER BY h.updated_at DESC LIMIT 20`
      : `SELECT h.id, h.profile_id AS profileId, h.movie_id AS movieId, h.episode_id AS episodeId, h.progress_seconds AS progressSeconds, h.duration_seconds AS durationSeconds, h.updated_at AS updatedAt,
                m.title, m.slug, m.poster, m.backdrop, m.release_year AS releaseYear, m.age_rating AS ageRating, m.type, m.genres,
                e.season_number AS seasonNumber, e.episode_number AS episodeNumber, e.title AS episodeTitle
         FROM watch_history h
         JOIN movies m ON m.id = h.movie_id
         LEFT JOIN episodes e ON e.id = h.episode_id
         WHERE h.profile_id = ?
         ORDER BY h.updated_at DESC LIMIT 20`;
    const items = (await env.DB.prepare(sql).bind(profileId).all()).results || [];
    return jsonResp({ ok: true, history: items.map(x => ({ ...x, genres: parseGenres(x.genres) })) });
  }

  if (path === "/api/v1/history" && method === "POST") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const body = await request.json().catch(() => ({}));
    const profileId = parseInt(body.profileId || "0", 10);
    const movieId = parseInt(body.movieId || "0", 10);
    const episodeId = body.episodeId ? parseInt(body.episodeId, 10) : null;
    const progressSeconds = Math.max(0, Number(body.progressSeconds || 0));
    const durationSeconds = Math.max(0, Number(body.durationSeconds || 0));

    const prof = await env.DB.prepare("SELECT id FROM profiles WHERE id = ? AND user_id = ?").bind(profileId, user.id).first();
    if (!prof) return jsonResp({ ok: false, error: "Há»“ sÆ¡ khÃ´ng há»£p lá»‡" }, 403);
    if (!movieId) return jsonResp({ ok: false, error: "Thiáº¿u movieId" }, 400);

    await env.DB.prepare(
      `INSERT INTO watch_history (profile_id, movie_id, episode_id, progress_seconds, duration_seconds, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(profile_id, movie_id) DO UPDATE SET
         episode_id = excluded.episode_id,
         progress_seconds = excluded.progress_seconds,
         duration_seconds = excluded.duration_seconds,
         updated_at = datetime('now')`
    ).bind(profileId, movieId, episodeId, progressSeconds, durationSeconds).run();
    return jsonResp({ ok: true, saved: true, progressSeconds });
  }

  // ---- WATCHLIST (PER PROFILE) ----
  if (path === "/api/v1/watchlist" && method === "GET") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const profileId = parseInt(url.searchParams.get("profileId") || "0", 10);
    const prof = await env.DB.prepare("SELECT id, is_kids FROM profiles WHERE id = ? AND user_id = ?").bind(profileId, user.id).first();
    if (!prof) return jsonResp({ ok: false, error: "Há»“ sÆ¡ khÃ´ng há»£p lá»‡" }, 403);

    const sql = prof.is_kids
      ? `SELECT m.* FROM watchlist w JOIN movies m ON m.id = w.movie_id WHERE w.profile_id = ? AND m.age_rating NOT IN ('16+', '18+') ORDER BY w.created_at DESC`
      : `SELECT m.* FROM watchlist w JOIN movies m ON m.id = w.movie_id WHERE w.profile_id = ? ORDER BY w.created_at DESC`;
    const rows = (await env.DB.prepare(sql).bind(profileId).all()).results || [];
    return jsonResp({ ok: true, watchlist: rows.map(formatMovieRow) });
  }

  if (path === "/api/v1/watchlist/toggle" && method === "POST") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const body = await request.json().catch(() => ({}));
    const profileId = parseInt(body.profileId || "0", 10);
    const movieId = parseInt(body.movieId || "0", 10);
    const prof = await env.DB.prepare("SELECT id FROM profiles WHERE id = ? AND user_id = ?").bind(profileId, user.id).first();
    if (!prof || !movieId) return jsonResp({ ok: false, error: "Dá»¯ liá»‡u khÃ´ng há»£p lá»‡" }, 400);

    const exists = await env.DB.prepare("SELECT id FROM watchlist WHERE profile_id = ? AND movie_id = ?").bind(profileId, movieId).first();
    if (exists) {
      await env.DB.prepare("DELETE FROM watchlist WHERE id = ?").bind(exists.id).run();
      return jsonResp({ ok: true, inWatchlist: false });
    } else {
      await env.DB.prepare("INSERT INTO watchlist (profile_id, movie_id) VALUES (?, ?)").bind(profileId, movieId).run();
      return jsonResp({ ok: true, inWatchlist: true });
    }
  }

  // ---- COMMENTS (NESTED REPLIES + SPOILER BLUR + 15s EDGE CACHE) ----
  if (path === "/api/v1/comments" && method === "GET") {
    const movieId = parseInt(url.searchParams.get("movieId") || "0", 10);
    if (!movieId) return jsonResp({ ok: false, error: "Thiáº¿u movieId" }, 400);
    const cache = caches.default;
    const bypass = url.searchParams.has("t") || url.searchParams.get("nocache") === "1";
    const edgeKey = new Request(`${url.origin}/api/v1/comments?movieId=${movieId}&cv=${CACHE_VER}`, { method: "GET" });
    if (!bypass) {
      const cached = await cache.match(edgeKey);
      if (cached) {
        return new Response(cached.body, {
          status: cached.status,
          headers: buildSecurityHeaders(path, cached.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
        });
      }
    }
    const rows = (await env.DB.prepare(
      `SELECT c.id, c.profile_id AS profileId, c.movie_id AS movieId, c.parent_id AS parentId, c.content, c.is_spoiler AS isSpoiler, c.created_at AS createdAt,
              p.name AS profileName, p.avatar AS profileAvatar, p.user_id AS ownerUserId
       FROM comments c JOIN profiles p ON p.id = c.profile_id
       WHERE c.movie_id = ?
       ORDER BY c.created_at ASC`
    ).bind(movieId).all()).results || [];
    const resp = jsonResp(
      { ok: true, comments: rows.map(r => ({ ...r, isSpoiler: Boolean(r.isSpoiler) })) },
      200,
      { "Cache-Control": "public, max-age=15, s-maxage=15", "X-CF-Edge-Cache": "MISS", "X-CF-Colo": colo }
    );
    ctx.waitUntil(cache.put(edgeKey, resp.clone()));
    return resp;
  }

  if (path === "/api/v1/comments" && method === "POST") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Vui lÃ²ng Ä‘Äƒng nháº­p Ä‘á»ƒ bÃ¬nh luáº­n" }, 401);
    const body = await request.json().catch(() => ({}));
    const profileId = parseInt(body.profileId || "0", 10);
    const movieId = parseInt(body.movieId || "0", 10);
    const parentId = body.parentId ? parseInt(body.parentId, 10) : null;
    const content = String(body.content || "").trim().slice(0, 600);
    const isSpoiler = body.isSpoiler ? 1 : 0;

    if (!content) return jsonResp({ ok: false, error: "Ná»™i dung bÃ¬nh luáº­n trá»‘ng" }, 400);
    const prof = await env.DB.prepare("SELECT id, name, avatar FROM profiles WHERE id = ? AND user_id = ?").bind(profileId, user.id).first();
    if (!prof) return jsonResp({ ok: false, error: "Há»“ sÆ¡ khÃ´ng há»£p lá»‡" }, 403);

    const ins = await env.DB.prepare(
      "INSERT INTO comments (profile_id, movie_id, parent_id, content, is_spoiler) VALUES (?, ?, ?, ?, ?)"
    ).bind(profileId, movieId, parentId, content, isSpoiler).run();
    return jsonResp({
      ok: true,
      comment: {
        id: ins.meta.last_row_id,
        profileId, movieId, parentId, content,
        isSpoiler: Boolean(isSpoiler),
        profileName: prof.name,
        profileAvatar: prof.avatar,
        createdAt: new Date().toISOString()
      }
    }, 201);
  }

  const cmtDelMatch = path.match(/^\/api\/v1\/comments\/(\d+)$/);
  if (cmtDelMatch && method === "DELETE") {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "Cáº§n Ä‘Äƒng nháº­p" }, 401);
    const cid = parseInt(cmtDelMatch[1], 10);
    const row = await env.DB.prepare("SELECT c.id, p.user_id FROM comments c JOIN profiles p ON p.id = c.profile_id WHERE c.id = ?").bind(cid).first();
    if (!row) return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y bÃ¬nh luáº­n" }, 404);
    if (user.role !== "ADMIN" && row.user_id !== user.id) return jsonResp({ ok: false, error: "KhÃ´ng cÃ³ quyá»n xÃ³a" }, 403);
    await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(cid).run();
    return jsonResp({ ok: true });
  }

  // ==================== ADMIN RBAC ROUTES (/api/v1/admin/*) ====================
  if (path.startsWith("/api/v1/admin/")) {
    const user = await getAuthUser(request, env);
    if (!user) return jsonResp({ ok: false, error: "YÃªu cáº§u Ä‘Äƒng nháº­p Quáº£n trá»‹ viÃªn" }, 401);
    if (user.role !== "ADMIN") return jsonResp({ ok: false, error: "403 Forbidden â€” Chá»‰ tÃ i khoáº£n ADMIN má»›i Ä‘Æ°á»£c truy cáº­p" }, 403);

    if (path === "/api/v1/admin/stats" && method === "GET") {
      const summary = await env.DB.prepare(
        `SELECT
          (SELECT COUNT(*) FROM movies) AS totalMovies,
          (SELECT COUNT(*) FROM episodes) AS totalEpisodes,
          (SELECT COUNT(*) FROM users) AS totalUsers,
          (SELECT COUNT(*) FROM profiles) AS totalProfiles,
          (SELECT COUNT(*) FROM comments) AS totalComments,
          (SELECT COALESCE(SUM(views), 0) FROM movies) AS totalViews`
      ).first();
      const topMovies = (await env.DB.prepare("SELECT id, title, slug, type, age_rating AS ageRating, release_year AS releaseYear, views FROM movies ORDER BY views DESC LIMIT 6").all()).results || [];
      return jsonResp({ ok: true, summary, topMovies });
    }

    // Movie CRUD
    if (path === "/api/v1/admin/movies" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const title = String(b.title || "").trim().slice(0, 160);
      if (!title) return jsonResp({ ok: false, error: "Thiáº¿u tiÃªu Ä‘á» phim" }, 400);
      const slug = slugify(b.slug || title);
      const tmdbId = b.tmdbId ? parseInt(b.tmdbId, 10) : null;
      const description = String(b.description || "").trim().slice(0, 2000);
      const poster = String(b.poster || "").trim().slice(0, 500);
      const backdrop = String(b.backdrop || "").trim().slice(0, 500);
      const trailerUrl = String(b.trailerUrl || "").trim().slice(0, 500);
      const releaseYear = parseInt(b.releaseYear || "2026", 10);
      const genres = JSON.stringify(parseGenres(b.genres));
      const ageRating = ["P", "13+", "16+", "18+"].includes(b.ageRating) ? b.ageRating : "13+";
      const type = b.type === "SERIES" ? "SERIES" : "MOVIE";

      try {
        const ins = await env.DB.prepare(
          `INSERT INTO movies (tmdb_id, title, slug, description, poster, backdrop, trailer_url, release_year, genres, age_rating, type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(tmdbId, title, slug, description, poster, backdrop, trailerUrl, releaseYear, genres, ageRating, type).run();
        const movieId = ins.meta.last_row_id;
        // Optional initial episode if videoUrl supplied
        if (b.videoUrl) {
          await env.DB.prepare(
            `INSERT INTO episodes (movie_id, season_number, episode_number, title, video_url, subtitle_url, intro_start, intro_end)
             VALUES (?, 1, 1, ?, ?, ?, ?, ?)`
          ).bind(movieId, type === "SERIES" ? "Táº­p 1" : "Full HD", String(b.videoUrl).trim(), String(b.subtitleUrl || `/api/v1/subtitles/${movieId}`), parseInt(b.introStart || "5", 10), parseInt(b.introEnd || "30", 10)).run();
        }
        return jsonResp({ ok: true, id: movieId, slug }, 201);
      } catch (e) {
        return jsonResp({ ok: false, error: "Slug phim Ä‘Ã£ tá»“n táº¡i hoáº·c lá»—i DB: " + String(e).slice(0, 100) }, 400);
      }
    }

    const admMovieMatch = path.match(/^\/api\/v1\/admin\/movies\/(\d+)$/);
    if (admMovieMatch) {
      const mid = parseInt(admMovieMatch[1], 10);
      if (method === "PUT") {
        const b = await request.json().catch(() => ({}));
        const cur = await env.DB.prepare("SELECT * FROM movies WHERE id = ?").bind(mid).first();
        if (!cur) return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y phim" }, 404);
        await env.DB.prepare(
          `UPDATE movies SET title=?, description=?, poster=?, backdrop=?, trailer_url=?, release_year=?, genres=?, age_rating=?, type=?, updated_at=datetime('now') WHERE id=?`
        ).bind(
          String(b.title || cur.title).trim(),
          String(b.description ?? cur.description),
          String(b.poster ?? cur.poster),
          String(b.backdrop ?? cur.backdrop),
          String(b.trailerUrl ?? cur.trailer_url),
          parseInt(b.releaseYear || cur.release_year, 10),
          JSON.stringify(b.genres !== undefined ? parseGenres(b.genres) : parseGenres(cur.genres)),
          ["P", "13+", "16+", "18+"].includes(b.ageRating) ? b.ageRating : cur.age_rating,
          b.type === "SERIES" ? "SERIES" : (b.type === "MOVIE" ? "MOVIE" : cur.type),
          mid
        ).run();
        return jsonResp({ ok: true, id: mid });
      }
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM movies WHERE id = ?").bind(mid).run();
        return jsonResp({ ok: true });
      }
    }

    // Episode CRUD
    if (path === "/api/v1/admin/episodes" && method === "POST") {
      const b = await request.json().catch(() => ({}));
      const movieId = parseInt(b.movieId || "0", 10);
      const seasonNumber = Math.max(1, parseInt(b.seasonNumber || "1", 10));
      const episodeNumber = Math.max(1, parseInt(b.episodeNumber || "1", 10));
      const title = String(b.title || `Táº­p ${episodeNumber}`).trim().slice(0, 140);
      const videoUrl = String(b.videoUrl || "").trim();
      const subtitleUrl = String(b.subtitleUrl || "").trim();
      const introStart = Math.max(0, parseInt(b.introStart || "0", 10));
      const introEnd = Math.max(0, parseInt(b.introEnd || "0", 10));
      if (!movieId || !videoUrl) return jsonResp({ ok: false, error: "Thiáº¿u movieId hoáº·c videoUrl" }, 400);

      try {
        const ins = await env.DB.prepare(
          `INSERT INTO episodes (movie_id, season_number, episode_number, title, video_url, subtitle_url, intro_start, intro_end)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(movieId, seasonNumber, episodeNumber, title, videoUrl, subtitleUrl, introStart, introEnd).run();
        return jsonResp({ ok: true, id: ins.meta.last_row_id }, 201);
      } catch (e) {
        return jsonResp({ ok: false, error: "Táº­p nÃ y Ä‘Ã£ tá»“n táº¡i trong Season hoáº·c lá»—i DB" }, 400);
      }
    }

    const admEpMatch = path.match(/^\/api\/v1\/admin\/episodes\/(\d+)$/);
    if (admEpMatch && method === "DELETE") {
      await env.DB.prepare("DELETE FROM episodes WHERE id = ?").bind(parseInt(admEpMatch[1], 10)).run();
      return jsonResp({ ok: true });
    }

    // User Management
    if (path === "/api/v1/admin/users" && method === "GET") {
      const rows = (await env.DB.prepare(
        `SELECT u.id, u.email, u.role, u.is_locked AS isLocked, u.created_at AS createdAt,
                (SELECT COUNT(*) FROM profiles p WHERE p.user_id = u.id) AS profileCount
         FROM users u ORDER BY u.id ASC`
      ).all()).results || [];
      return jsonResp({ ok: true, users: rows.map(u => ({ ...u, isLocked: Boolean(u.isLocked) })) });
    }

    const admUserMatch = path.match(/^\/api\/v1\/admin\/users\/(\d+)$/);
    if (admUserMatch && method === "PATCH") {
      const uid = parseInt(admUserMatch[1], 10);
      const b = await request.json().catch(() => ({}));
      if (uid === user.id && (b.isLocked === true || b.role === "USER")) {
        return jsonResp({ ok: false, error: "KhÃ´ng thá»ƒ tá»± khÃ³a hoáº·c háº¡ quyá»n chÃ­nh mÃ¬nh!" }, 400);
      }
      const cur = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first();
      if (!cur) return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y ngÆ°á»i dÃ¹ng" }, 404);
      const nextRole = b.role === "ADMIN" ? "ADMIN" : (b.role === "USER" ? "USER" : cur.role);
      const nextLock = b.isLocked !== undefined ? (b.isLocked ? 1 : 0) : cur.is_locked;
      await env.DB.prepare("UPDATE users SET role = ?, is_locked = ? WHERE id = ?").bind(nextRole, nextLock, uid).run();
      return jsonResp({ ok: true, user: { id: uid, email: cur.email, role: nextRole, isLocked: Boolean(nextLock) } });
    }

    // TMDB API v3 Search & Auto-Fill (+ Live KKPhim/iTunes Fallback if TMDB key not set yet)
    if (path === "/api/v1/admin/tmdb/search" && method === "GET") {
      const q = (url.searchParams.get("q") || "").trim();
      if (!q) return jsonResp({ ok: true, source: "none", results: [] });
      const tmdbKey = request.headers.get("X-TMDB-Key") || env.TMDB_API_KEY || "";

      if (tmdbKey) {
        const isBearer = tmdbKey.length > 60;
        const tmdbUrl = isBearer
          ? `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(q)}&language=vi-VN&include_adult=false`
          : `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(tmdbKey)}&query=${encodeURIComponent(q)}&language=vi-VN&include_adult=false`;
        const tRes = await fetch(tmdbUrl, {
          headers: isBearer ? { Authorization: `Bearer ${tmdbKey}`, Accept: "application/json" } : { Accept: "application/json" }
        });
        if (tRes.ok) {
          const td = await tRes.json();
          const items = (td.results || []).filter(x => x.media_type === "movie" || x.media_type === "tv").slice(0, 10).map(x => ({
            tmdbId: x.id,
            mediaType: x.media_type,
            type: x.media_type === "tv" ? "SERIES" : "MOVIE",
            title: x.title || x.name || "",
            description: x.overview || "",
            releaseYear: parseInt((x.release_date || x.first_air_date || "2026").slice(0, 4), 10) || 2026,
            poster: x.poster_path ? `https://image.tmdb.org/t/p/w500${x.poster_path}` : "",
            backdrop: x.backdrop_path ? `https://image.tmdb.org/t/p/w1280${x.backdrop_path}` : "",
            ageRating: x.adult ? "18+" : "13+"
          }));
          return jsonResp({ ok: true, source: "tmdb-v3", results: items });
        }
      }

      // Graceful zero-key public metadata fallback (KKPhim live API) so Admin Auto-Fill works immediately
      try {
        const kRes = await fetch(`https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(q)}&limit=10`);
        const kd = await kRes.json();
        const items = (kd?.data?.items || []).map(x => ({
          tmdbId: x.tmdb?.id ? parseInt(x.tmdb.id, 10) : null,
          mediaType: x.type === "series" ? "tv" : "movie",
          type: x.type === "series" ? "SERIES" : "MOVIE",
          title: x.name || "",
          slug: x.slug || "",
          description: x.origin_name ? `${x.name} (${x.origin_name}) â€” ${x.quality || "FHD"} ${x.lang || "Vietsub"}` : "",
          releaseYear: parseInt(x.year || "2025", 10) || 2025,
          poster: x.poster_url ? (x.poster_url.startsWith("http") ? x.poster_url : `https://phimimg.com/${x.poster_url.replace(/^\//, "")}`) : "",
          backdrop: x.thumb_url ? (x.thumb_url.startsWith("http") ? x.thumb_url : `https://phimimg.com/${x.thumb_url.replace(/^\//, "")}`) : "",
          genres: (x.category || []).map(c => c.name),
          ageRating: "13+",
          kkSlug: x.slug
        }));
        return jsonResp({ ok: true, source: "kkphim-fallback", note: "ChÆ°a cáº¥u hÃ¬nh TMDB_API_KEY â€” Ä‘ang dÃ¹ng dá»¯ liá»‡u cÃ´ng khai tá»± Ä‘iá»n (cÃ³ thá»ƒ nháº­p TMDB API Key v3 Ä‘á»ƒ láº¥y trá»±c tiáº¿p tá»« TMDB)", results: items });
      } catch (e) {
        return jsonResp({ ok: false, error: "Lá»—i tÃ¬m kiáº¿m metadata: " + String(e).slice(0, 100) }, 502);
      }
    }

    if (path === "/api/v1/admin/tmdb/details" && method === "GET") {
      const id = url.searchParams.get("id") || "";
      const mediaType = url.searchParams.get("mediaType") === "tv" ? "tv" : "movie";
      const kkSlug = url.searchParams.get("kkSlug") || "";
      const tmdbKey = request.headers.get("X-TMDB-Key") || env.TMDB_API_KEY || "";

      if (tmdbKey && id) {
        const isBearer = tmdbKey.length > 60;
        const detUrl = isBearer
          ? `https://api.themoviedb.org/3/${mediaType}/${id}?language=vi-VN&append_to_response=videos`
          : `https://api.themoviedb.org/3/${mediaType}/${id}?api_key=${encodeURIComponent(tmdbKey)}&language=vi-VN&append_to_response=videos`;
        const r = await fetch(detUrl, {
          headers: isBearer ? { Authorization: `Bearer ${tmdbKey}`, Accept: "application/json" } : { Accept: "application/json" }
        });
        if (r.ok) {
          const d = await r.json();
          const yt = (d.videos?.results || []).find(v => v.site === "YouTube" && v.type === "Trailer") || (d.videos?.results || [])[0];
          return jsonResp({
            ok: true,
            source: "tmdb-v3",
            movie: {
              tmdbId: d.id,
              title: d.title || d.name || "",
              slug: slugify(d.title || d.name || ""),
              description: d.overview || "",
              poster: d.poster_path ? `https://image.tmdb.org/t/p/w500${d.poster_path}` : "",
              backdrop: d.backdrop_path ? `https://image.tmdb.org/t/p/w1280${d.backdrop_path}` : "",
              trailerUrl: yt ? `https://www.youtube.com/watch?v=${yt.key}` : "",
              releaseYear: parseInt((d.release_date || d.first_air_date || "2026").slice(0, 4), 10) || 2026,
              genres: (d.genres || []).map(g => g.name),
              ageRating: d.adult ? "18+" : "13+",
              type: mediaType === "tv" ? "SERIES" : "MOVIE"
            }
          });
        }
      }

      if (kkSlug) {
        const r = await fetch(`https://phimapi.com/phim/${encodeURIComponent(kkSlug)}`);
        if (r.ok) {
          const d = await r.json();
          const m = d.movie || {};
          const firstEp = d.episodes?.[0]?.server_data?.[0] || {};
          return jsonResp({
            ok: true,
            source: "kkphim-fallback",
            movie: {
              tmdbId: m.tmdb?.id ? parseInt(m.tmdb.id, 10) : null,
              title: m.name || "",
              slug: slugify(m.slug || m.name || ""),
              description: String(m.content || "").replace(/<[^>]*>/g, " ").trim(),
              poster: m.poster_url || "",
              backdrop: m.thumb_url || "",
              trailerUrl: m.trailer_url || "",
              releaseYear: parseInt(m.year || "2025", 10) || 2025,
              genres: (m.category || []).map(c => c.name),
              ageRating: "13+",
              type: m.type === "series" ? "SERIES" : "MOVIE",
              videoUrl: firstEp.link_m3u8 || firstEp.link_embed || ""
            }
          });
        }
      }
      return jsonResp({ ok: false, error: "KhÃ´ng tÃ¬m tháº¥y chi tiáº¿t phim" }, 404);
    }
  }

  return jsonResp({ ok: false, error: "Endpoint khÃ´ng tá»“n táº¡i" }, 404);
}

// ==================== STATIC FETCH + DYNAMIC SEO INJECTION ====================
async function fetchStaticFile(assetPath) {
  let upstream = await fetch(`${STATIC_ORIGIN_PRIMARY}${assetPath}`, {
    headers: { "User-Agent": "VNPunchFlix-Cloudflare-Edge/2.0" }
  });
  let usedOrigin = "github-pages";
  if (!upstream.ok) {
    upstream = await fetch(`${STATIC_ORIGIN_FALLBACK}${assetPath}`, {
      headers: { "User-Agent": "VNPunchFlix-Cloudflare-Edge/2.0" }
    });
    usedOrigin = "github-raw";
  }
  return { upstream, usedOrigin };
}

async function injectSeoMeta(html, slug, env) {
  if (!slug) return html;
  try {
    let m = null;
    if (env && env.DB) {
      m = await env.DB.prepare("SELECT title, description, poster, backdrop, release_year, type FROM movies WHERE slug = ?").bind(slug).first();
    }
    // Dynamic OG support for KKPhim (kk-*) & NguonC (nc-*) live slugs so EVERY shared link goes viral with real poster!
    if (!m && slug.startsWith("kk-")) {
      const rawSlug = slug.slice(3);
      try {
        const r = await fetch(`https://phimapi.com/phim/${encodeURIComponent(rawSlug)}`, {
          headers: { "User-Agent": "VNPunchFlix-SEO/3.0", "Accept": "application/json" }
        });
        if (r.ok) {
          const d = await r.json();
          const km = d?.movie;
          if (km && km.name) {
            m = {
              title: km.name,
              release_year: km.year || 2026,
              description: String(km.content || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
              backdrop: km.thumb_url || km.poster_url || "",
              poster: km.poster_url || km.thumb_url || ""
            };
          }
        }
      } catch {}
    } else if (!m && slug.startsWith("nc-")) {
      const rawSlug = slug.slice(3);
      try {
        const r = await fetch(`https://phim.nguonc.com/api/film/${encodeURIComponent(rawSlug)}`, {
          headers: { "User-Agent": "VNPunchFlix-SEO/3.0", "Accept": "application/json" }
        });
        if (r.ok) {
          const d = await r.json();
          const nm = d?.movie;
          if (nm && nm.name) {
            m = {
              title: nm.name,
              release_year: (nm.category && nm.category["3"] && nm.category["3"].list?.[0]?.name) || 2026,
              description: String(nm.description || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
              backdrop: nm.poster_url || nm.thumb_url || "",
              poster: nm.thumb_url || nm.poster_url || ""
            };
          }
        }
      } catch {}
    }
    if (!m) return html;
    const seoTitle = escapeAttr(`${m.title}${m.release_year ? ` (${m.release_year})` : ""} â€” Xem Phim Full HD & Watch Party | VNPunchFlix`);
    const seoDesc = escapeAttr((m.description || "Xem phim Full HD Vietsub/Thuyáº¿t minh miá»…n phÃ­ + Xem Chung gá»i Video cÃ¹ng báº¡n bÃ¨ táº¡i VNPunchFlix.").slice(0, 160));
    const seoImg = escapeAttr(m.backdrop || m.poster || "");
    return html
      .replace(/<title>.*?<\/title>/i, `<title>${seoTitle}</title>`)
      .replace(/<meta name="description" content=".*?"\s*\/?>/i, `<meta name="description" content="${seoDesc}" />`)
      .replace(/<meta property="og:title" content=".*?"\s*\/?>/i, `<meta property="og:title" content="${seoTitle}" />`)
      .replace(/<meta property="og:description" content=".*?"\s*\/?>/i, `<meta property="og:description" content="${seoDesc}" />`)
      .replace(/<meta property="og:image" content=".*?"\s*\/?>/i, `<meta property="og:image" content="${seoImg}" />`);
  } catch {
    return html;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    let rawQuery = "";
    try { rawQuery = decodeURIComponent(url.search || ""); } catch { rawQuery = url.search || ""; }

    // 1. Cloudflare Edge WAF-Lite
    if (path.includes("..") || BLOCKED_PATH_RE.test(path) || BAD_QUERY_RE.test(rawQuery)) {
      return jsonResp({ ok: false, error: "Blocked by VNPunchFlix Cloudflare Edge WAF" }, 403);
    }

    if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(request.method)) {
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: buildSecurityHeaders(path) });
    }

    const colo = (request.cf && request.cf.colo) || "EDGE";

    // Strict Site Isolation: Public Cinema site NEVER serves Admin/Hub/Sports/Gym routes
    if (SITE_MODE === "cinema") {
      if (
        path === "/admin" || path.startsWith("/admin/") ||
        path === "/hub" || path.startsWith("/hub/") ||
        path === "/movies-admin" || path.startsWith("/movies-admin/") ||
        path.startsWith("/api/v1/admin") ||
        path.startsWith("/api/auth/") ||
        path.startsWith("/api/factory/") ||
        path === "/api/hub/snapshot" ||
        path === "/sports" || path.startsWith("/sports/") || path.startsWith("/api/sports/") ||
        path === "/gym" || path.startsWith("/gym/") || path.startsWith("/api/gym/")
      ) {
        return new Response("404 Not Found", {
          status: 404,
          headers: buildSecurityHeaders(path, { "Content-Type": "text/plain; charset=utf-8" })
        });
      }
    }

    // 2. Edge Health & Architecture Telemetry
    if (path === "/edge-health") {
      const cf = request.cf || {};
      let dbReady = false;
      try {
        const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM movies").first();
        dbReady = (r?.c || 0) >= 0;
      } catch {}
      return jsonResp({
        ok: true,
        service: "VNPunchFlix Enterprise Streaming Platform v2.0",
        host: url.hostname,
        plan: "Cloudflare Free (D1 SQLite + Global CDN + Edge WAF + SWR Cache)",
        d1_connected: dbReady,
        edge_colo: colo,
        visitor_country: cf.country || "UNKNOWN",
        http_protocol: cf.httpProtocol || "HTTP/2",
        tls_version: cf.tlsVersion || "TLSv1.3",
        origin_ip_hidden: true,
        routes: {
          home: "/",
          hub: "/hub",
          profile: "/profile",
          admin: "/admin",
          watch: "/watch/:slug",
          api_v1: "/api/v1/movies",
          api_hub: "/api/hub/live-config",
          watch_party_ws: "/ws/party",
          sports: "/sports/",
          gym: "/gym/"
        }
      }, 200, { "X-CF-Colo": colo });
    }

    // 3. Full-Stack REST API v1 (Cloudflare D1)
    if (path.startsWith("/api/v1/")) {
      return handleApiV1(request, env, ctx, url);
    }

    // 3b. Unified Master Control Hub, Auth, Factory & Gym Leads Proxy
    // HIGH-CAPACITY OPTIMIZATION: Edge-cache GET /api/hub/live-config for 60s so 50,000+ CCU hit Cloudflare RAM instead of VPS!
    if (path === "/api/hub/live-config" && request.method === "GET") {
      const cache = caches.default;
      const edgeKey = new Request(`${url.origin}/api/hub/live-config?cv=${CACHE_VER}`, { method: "GET" });
      if (url.searchParams.get("nocache") !== "1") {
        const hit = await cache.match(edgeKey);
        if (hit) {
          return new Response(hit.body, {
            status: hit.status,
            headers: buildSecurityHeaders(path, hit.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
          });
        }
      }
      const targetUrl = new URL(request.url);
      targetUrl.protocol = "https:";
      targetUrl.hostname = REALTIME_ORIGIN;
      targetUrl.port = "";
      try {
        const originResp = await fetch(targetUrl.toString(), {
          method: "GET",
          headers: { Accept: "application/json", Origin: `https://${REALTIME_ORIGIN}` }
        });
        const buf = await originResp.arrayBuffer();
        const resp = new Response(buf, {
          status: originResp.status,
          headers: buildSecurityHeaders(path, {
            "Content-Type": originResp.headers.get("Content-Type") || "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=600"
          }, { "X-CF-Edge-Cache": "MISS", "X-CF-Colo": colo })
        });
        if (originResp.status === 200) ctx.waitUntil(cache.put(edgeKey, resp.clone()));
        return resp;
      } catch {
        return jsonResp({ ok: true, config: { announcement_active: false, maintenance_mode: false, monetization: { ads_enabled: true, donate_enabled: true } } }, 200, { "Cache-Control": "public, max-age=30" });
      }
    }

    if (path.startsWith("/api/hub/") || path.startsWith("/api/auth/") || path.startsWith("/api/factory/") || path.startsWith("/api/gym/")) {
      const targetUrl = new URL(request.url);
      targetUrl.protocol = "https:";
      targetUrl.hostname = REALTIME_ORIGIN;
      targetUrl.port = "";

      const fwdHeaders = new Headers();
      for (const hName of ["Content-Type", "Accept", "Authorization", "Cookie", "X-CSRF-Token", "X-Factory-Token"]) {
        const v = request.headers.get(hName);
        if (v) fwdHeaders.set(hName, v);
      }
      const cfIp = request.headers.get("CF-Connecting-IP");
      if (cfIp) fwdHeaders.set("X-Forwarded-For", cfIp);
      fwdHeaders.set("Origin", `https://${REALTIME_ORIGIN}`);

      const originResp = await fetch(targetUrl.toString(), {
        method: request.method,
        headers: fwdHeaders,
        body: ["POST", "PUT", "PATCH", "DELETE"].includes(request.method) ? request.body : undefined
      });
      const respHeaders = buildSecurityHeaders(path, {
        "Content-Type": originResp.headers.get("Content-Type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate"
      }, { "X-CF-Colo": colo });
      const setCookies = typeof originResp.headers.getSetCookie === "function"
        ? originResp.headers.getSetCookie()
        : (originResp.headers.get("Set-Cookie") ? [originResp.headers.get("Set-Cookie")] : []);
      for (const sc of setCookies) {
        respHeaders.append("Set-Cookie", sc);
      }
      return new Response(originResp.body, {
        status: originResp.status,
        headers: respHeaders
      });
    }

    // 4. WebSocket Watch Party Proxy (/ws/party)
    if (path.startsWith("/ws/")) {
      const upgradeHeader = request.headers.get("Upgrade");
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket Upgrade", { status: 426 });
      }
      const targetUrl = new URL(request.url);
      targetUrl.protocol = "https:";
      targetUrl.hostname = REALTIME_ORIGIN;
      targetUrl.port = "";
      return fetch(new Request(targetUrl.toString(), request));
    }

    // 5. Live Sports API Proxy + 25s Cloudflare Edge Cache (/api/sports/*)
    if (path.startsWith("/api/sports/")) {
      const targetUrl = new URL(request.url);
      targetUrl.protocol = "https:";
      targetUrl.hostname = REALTIME_ORIGIN;
      targetUrl.port = "";

      if (request.method === "GET" && path === "/api/sports/matches") {
        const cache = caches.default;
        const cacheKey = new Request(url.toString(), { method: "GET" });
        const cached = await cache.match(cacheKey);
        if (cached) {
          return new Response(cached.body, {
            status: cached.status,
            headers: buildSecurityHeaders(path, cached.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
          });
        }
        const originResp = await fetch(targetUrl.toString(), { method: "GET", headers: { Accept: "application/json" } });
        const body = await originResp.arrayBuffer();
        const respToCache = new Response(body, {
          status: originResp.status,
          headers: buildSecurityHeaders(path, { "Content-Type": "application/json; charset=utf-8" }, {
            "Cache-Control": "public, max-age=25, s-maxage=25",
            "X-CF-Edge-Cache": "MISS",
            "X-CF-Colo": colo
          })
        });
        if (originResp.status === 200) ctx.waitUntil(cache.put(cacheKey, respToCache.clone()));
        return respToCache;
      }

      const fwdHeaders = new Headers();
      fwdHeaders.set("Content-Type", request.headers.get("Content-Type") || "application/json");
      fwdHeaders.set("Accept", "application/json");
      fwdHeaders.set("Origin", `https://${REALTIME_ORIGIN}`);
      const originResp = await fetch(targetUrl.toString(), {
        method: request.method,
        headers: fwdHeaders,
        body: request.method === "POST" ? request.body : undefined
      });
      return new Response(originResp.body, {
        status: originResp.status,
        headers: buildSecurityHeaders(path, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, { "X-CF-Colo": colo })
      });
    }

    // 5.5. Direct Edge-Cached Android TV APK Download (/VNPunchFlix-TV.apk, /apk, /tv.apk)
    const lowerPath = path.toLowerCase();
    if (lowerPath === "/vnpunchflix-tv.apk" || lowerPath === "/apk" || lowerPath === "/apk/" || lowerPath === "/tv.apk" || lowerPath === "/app.apk") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method Not Allowed", { status: 405 });
      }
      const apkCache = caches.default;
      const apkCacheKey = new Request(`${url.origin}/VNPunchFlix-TV.apk?v=${TV_APK_VERSION}&cv=${CACHE_VER}`, { method: "GET" });
      const bypassApk = url.searchParams.get("nocache") === "1";
      let apkResp = !bypassApk ? await apkCache.match(apkCacheKey) : null;
      let cacheStatus = "HIT";
      if (!apkResp) {
        cacheStatus = "MISS";
        const ghResp = await fetch(TV_APK_RELEASE_URL, {
          method: "GET",
          redirect: "follow",
          headers: { "User-Agent": "VNPunchFlix-Edge/1.0" }
        });
        if (!ghResp.ok) {
          return Response.redirect(TV_APK_RELEASE_URL, 302);
        }
        const apkBuf = await ghResp.arrayBuffer();
        apkResp = new Response(apkBuf, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.android.package-archive",
            "Content-Disposition": `attachment; filename="${TV_APK_FILENAME}"`,
            "Content-Length": String(apkBuf.byteLength),
            "Cache-Control": "public, max-age=3600, s-maxage=3600",
            "Accept-Ranges": "bytes",
            "X-APK-Version": TV_APK_VERSION
          }
        });
        ctx.waitUntil(apkCache.put(apkCacheKey, apkResp.clone()));
      }
      const outHeaders = buildSecurityHeaders(path, apkResp.headers, {
        "X-CF-Edge-Cache": cacheStatus,
        "X-CF-Colo": colo
      });
      return new Response(request.method === "HEAD" ? null : apkResp.body, {
        status: 200,
        headers: outHeaders
      });
    }

    // 6. Frontend SPA & Sub-Apps Serving + Dynamic Edge SEO
    let assetPath = path;
    let seoSlug = "";

    const watchMatch = path.match(/^\/(?:watch|movie)\/([a-z0-9-]+)\/?$/);
    if (watchMatch) {
      assetPath = "/public/index.html";
      seoSlug = watchMatch[1];
    } else if (path === "/" || path === "/flix" || path === "/flix/" || path === "/profile" || path === "/profile/" || path === "/login" || path === "/register") {
      assetPath = "/public/index.html";
    } else if (path === "/tv" || path === "/tv/") {
      assetPath = "/public/tv.html";
    } else if (path === "/admin" || path === "/admin/") {
      assetPath = "/public/admin.html";
    } else if (path === "/hub" || path === "/hub/") {
      assetPath = "/public/hub.html";
    } else if (/^\/(?:ag-boost\.(?:css|js)|ios-pwa\.js|manifest\.json|sw\.js|apple-touch-icon\.png|icon-512\.png)$/.test(path)) {
      assetPath = `/public${path}`;
    } else if (path === "/classic" || path === "/classic/") {
      return Response.redirect(`${url.origin}/`, 302);
    } else if (path === "/sports/") {
      assetPath = "/sports/index.html";
    } else if (path === "/gym/") {
      assetPath = "/gym/index.html";
    }

    const ALLOWED_STATIC_RE = SITE_MODE === "cinema"
      ? /^\/(public\/(?:index\.html|tv\.html|app\.js|styles\.css|ag-boost\.css|ag-boost\.js|ios-pwa\.js|manifest\.json|sw\.js|apple-touch-icon\.png|icon-512\.png)|index\.html|flix\/index\.html)$/
      : /^\/(public\/(?:index\.html|tv\.html|admin\.html|hub\.html|app\.js|styles\.css|ag-boost\.css|ag-boost\.js|ios-pwa\.js|manifest\.json|sw\.js|apple-touch-icon\.png|icon-512\.png)|index\.html|flix\/index\.html|sports\/index\.html|gym\/index\.html|gym\/img\/[A-Za-z0-9_\-]+\.(?:jpg|jpeg|png|webp|avif))$/;
    if (!ALLOWED_STATIC_RE.test(assetPath)) {
      return new Response("404 Not Found", { status: 404, headers: buildSecurityHeaders(path, { "Content-Type": "text/plain; charset=utf-8" }) });
    }

    const isImmutableMedia = assetPath.startsWith("/gym/img/");
    const bypassCache = url.searchParams.get("nocache") === "1";
    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}${seoSlug ? `/watch/${seoSlug}` : assetPath}?cv=${CACHE_VER}`, { method: "GET" });

    if (!bypassCache && request.method === "GET") {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return new Response(hit.body, {
          status: hit.status,
          headers: buildSecurityHeaders(path, hit.headers, { "X-CF-Edge-Cache": "HIT", "X-CF-Colo": colo })
        });
      }
    }

    const { upstream, usedOrigin } = await fetchStaticFile(assetPath);
    if (!upstream.ok) {
      return new Response("502 Static Origin Unavailable", { status: 502 });
    }

    const mime = guessMime(assetPath);
    const cacheHeader = isImmutableMedia
      ? "public, max-age=2592000, s-maxage=2592000, immutable"
      : "public, max-age=120, s-maxage=300, stale-while-revalidate=600";

    let bodyOut;
    if (seoSlug && mime.startsWith("text/html")) {
      const htmlText = await upstream.text();
      bodyOut = await injectSeoMeta(htmlText, seoSlug, env);
    } else {
      bodyOut = await upstream.arrayBuffer();
    }

    const resp = new Response(bodyOut, {
      status: 200,
      headers: buildSecurityHeaders(path, { "Content-Type": mime, "Cache-Control": cacheHeader }, {
        "X-CF-Edge-Cache": "MISS",
        "X-CF-Colo": colo,
        "X-Static-Origin": usedOrigin
      })
    });
    if (request.method === "GET") ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  }
};
