/**
 * VNPunchFlix — Cloudflare Free Edge Security Shield, CDN Cache & Realtime Proxy
 * Deployed on:
 *   1. Cloudflare Pages:  https://vnpunchflix.pages.dev
 *   2. Cloudflare Worker: https://live.vnpunchflix.workers.dev
 * Origin Static: GitHub Pages (123okmen.github.io/vnpunchflix) + Raw Failover
 * Origin Realtime (WS & Sports AI): Singapore VPS (IP hidden behind Cloudflare Edge)
 */

const REALTIME_ORIGIN = "136.85.54.204.sslip.io";
const STATIC_ORIGIN_PRIMARY = "https://123okmen.github.io/vnpunchflix";
const STATIC_ORIGIN_FALLBACK = "https://raw.githubusercontent.com/123okmen/vnpunchflix/main";

const BLOCKED_PATH_RE = /(\/\.env|\/\.git|\/wp-admin|\/wp-login|\/xmlrpc\.php|\/phpmyadmin|\/cgi-bin|\/etc\/passwd)/i;
const BAD_QUERY_RE = /(<script|union\s+select|drop\s+table|sleep\(|benchmark\(|eval\()/i;

const MIME_MAP = {
  html: "text/html; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon"
};

function guessMime(pathname) {
  const ext = (pathname.split(".").pop() || "").toLowerCase();
  return MIME_MAP[ext] || "application/octet-stream";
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
    h.set("Referrer-Policy", "no-referrer");
    h.set("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(), payment=()");
    h.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com; " +
      "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://fonts.googleapis.com; " +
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    let rawQuery = "";
    try { rawQuery = decodeURIComponent(url.search || ""); } catch { rawQuery = url.search || ""; }

    // 1. Cloudflare Edge WAF-Lite
    if (path.includes("..") || BLOCKED_PATH_RE.test(path) || BAD_QUERY_RE.test(rawQuery)) {
      return new Response(
        JSON.stringify({ ok: false, error: "Blocked by VNPunchFlix Cloudflare Edge WAF" }),
        {
          status: 403,
          headers: buildSecurityHeaders(path, { "Content-Type": "application/json; charset=utf-8" })
        }
      );
    }

    if (!["GET", "POST", "HEAD", "OPTIONS"].includes(request.method)) {
      return new Response("Method Not Allowed", { status: 405 });
    }

    // Canonical directory redirects so relative img/ paths always resolve
    if (path === "/gym" || path === "/sports" || path === "/flix") {
      return Response.redirect(`${url.origin}${path}/${url.search}`, 301);
    }

    const colo = request.cf?.colo || "EDGE";

    // 2. Live Cloudflare Edge Health & Security Telemetry
    if (path === "/edge-health") {
      const cf = request.cf || {};
      return new Response(
        JSON.stringify({
          ok: true,
          service: "VNPunchFlix Cloudflare Edge Shield",
          host: url.hostname,
          plan: "Cloudflare Free (Global CDN + DDoS Protection + Edge WAF + Edge Cache)",
          edge_colo: colo,
          visitor_country: cf.country || "UNKNOWN",
          http_protocol: cf.httpProtocol || "HTTP/2",
          tls_version: cf.tlsVersion || "TLSv1.3",
          origin_ip_hidden: true,
          routes: {
            flix: "/",
            watch_party_ws: "/ws/party",
            sports: "/sports/",
            sports_api: "/api/sports/matches?league=eng.1",
            gym: "/gym/"
          }
        }, null, 2),
        {
          status: 200,
          headers: buildSecurityHeaders(path, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
          }, { "X-CF-Colo": colo })
        }
      );
    }

    // 3. WebSocket Proxy for PUCHFLIX Watch Party v18.0 (/ws/party)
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

    // 4. Live Sports API Proxy + 25s Cloudflare Edge Cache (/api/sports/*)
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
            headers: buildSecurityHeaders(path, cached.headers, {
              "X-CF-Edge-Cache": "HIT",
              "X-CF-Colo": colo
            })
          });
        }

        const originResp = await fetch(targetUrl.toString(), {
          method: "GET",
          headers: { "Accept": "application/json", "User-Agent": "VNPunchFlix-Cloudflare-Edge/1.0" }
        });
        const body = await originResp.arrayBuffer();
        const respToCache = new Response(body, {
          status: originResp.status,
          headers: buildSecurityHeaders(path, { "Content-Type": "application/json; charset=utf-8" }, {
            "Cache-Control": "public, max-age=25, s-maxage=25",
            "X-CF-Edge-Cache": "MISS",
            "X-CF-Colo": colo
          })
        });
        if (originResp.status === 200) {
          ctx.waitUntil(cache.put(cacheKey, respToCache.clone()));
        }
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
        headers: buildSecurityHeaders(path, {
          "Content-Type": originResp.headers.get("Content-Type") || "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        }, { "X-CF-Colo": colo })
      });
    }

    // 5. Static Site Serving via Cloudflare Global Edge Cache (Free Bandwidth)
    let assetPath = path;
    if (assetPath === "/" || assetPath === "/flix/") assetPath = "/index.html";
    else if (assetPath === "/sports/") assetPath = "/sports/index.html";
    else if (assetPath === "/gym/") assetPath = "/gym/index.html";

    // Restrict served static paths to known app files only (zero open proxy)
    const ALLOWED_STATIC_RE = /^\/(index\.html|flix\/index\.html|sports\/index\.html|gym\/index\.html|gym\/img\/[A-Za-z0-9_\-]+\.(?:jpg|jpeg|png|webp))$/;
    if (!ALLOWED_STATIC_RE.test(assetPath)) {
      return new Response("404 Not Found", {
        status: 404,
        headers: buildSecurityHeaders(path, { "Content-Type": "text/plain; charset=utf-8" })
      });
    }

    const isImmutableMedia = assetPath.startsWith("/gym/img/");
    const ttl = isImmutableMedia ? 2592000 : 300;
    const bypassCache = url.searchParams.get("nocache") === "1";

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}${assetPath}`, { method: "GET" });
    if (!bypassCache && request.method === "GET") {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return new Response(hit.body, {
          status: hit.status,
          headers: buildSecurityHeaders(path, hit.headers, {
            "X-CF-Edge-Cache": "HIT",
            "X-CF-Colo": colo
          })
        });
      }
    }

    // Fetch from Free GitHub Pages primary origin, fail over to GitHub Raw if GH Pages is still warming up
    let upstream = await fetch(`${STATIC_ORIGIN_PRIMARY}${assetPath}`, {
      headers: { "User-Agent": "VNPunchFlix-Cloudflare-Edge/1.0" }
    });
    let usedOrigin = "github-pages";
    if (!upstream.ok) {
      upstream = await fetch(`${STATIC_ORIGIN_FALLBACK}${assetPath}`, {
        headers: { "User-Agent": "VNPunchFlix-Cloudflare-Edge/1.0" }
      });
      usedOrigin = "github-raw";
    }
    if (!upstream.ok) {
      return new Response("502 Static Origin Unavailable", { status: 502 });
    }

    const data = await upstream.arrayBuffer();
    const mime = guessMime(assetPath);
    const cacheHeader = isImmutableMedia
      ? "public, max-age=2592000, s-maxage=2592000, immutable"
      : "public, max-age=300, s-maxage=600, stale-while-revalidate=600";

    const resp = new Response(data, {
      status: 200,
      headers: buildSecurityHeaders(path, {
        "Content-Type": mime,
        "Cache-Control": cacheHeader
      }, {
        "X-CF-Edge-Cache": "MISS",
        "X-CF-Colo": colo,
        "X-Static-Origin": usedOrigin
      })
    });

    if (request.method === "GET") {
      ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    }
    return resp;
  }
};
