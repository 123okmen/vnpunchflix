/**
 * VNPunchFlix Cloudflare Edge Security Shield & Realtime Proxy
 * - Unlimited Free Static CDN via Cloudflare Pages (_routes.json bypasses Worker for static files)
 * - Hides Origin VPS IP completely behind Cloudflare Edge
 * - Edge WAF-Lite: blocks scanner paths, path traversal, and SQLi/XSS probes at Edge
 * - WebSocket passthrough for PUCHFLIX Watch Party v18.0 (/ws/party)
 * - Cloudflare Edge Cache (caches.default, 25s TTL) for Live Sports Scoreboard (/api/sports/matches)
 */

const ORIGIN_HOST = "136.85.54.204.sslip.io";
const BLOCKED_PATH_RE = /(\.\.|\/\.env|\/\.git|\/wp-admin|\/wp-login|\/xmlrpc\.php|\/phpmyadmin|\/cgi-bin|\/etc\/passwd)/i;
const BAD_QUERY_RE = /(<script|union\s+select|drop\s+table|sleep\(|benchmark\(|eval\()/i;

function addEdgeSecurityHeaders(headers, extra = {}) {
  const h = new Headers(headers);
  h.delete("server");
  h.delete("x-powered-by");
  h.set("X-Edge-Shield", "VNPunchFlix-Cloudflare-Free");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  for (const [k, v] of Object.entries(extra)) {
    h.set(k, v);
  }
  return h;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const rawQuery = decodeURIComponent(url.search || "");

    // 1. Edge WAF-Lite: Drop probes & bad methods at Cloudflare Edge
    if (BLOCKED_PATH_RE.test(path) || BAD_QUERY_RE.test(rawQuery)) {
      return new Response(
        JSON.stringify({ ok: false, error: "Blocked by VNPunchFlix Cloudflare Edge WAF" }),
        {
          status: 403,
          headers: addEdgeSecurityHeaders({ "Content-Type": "application/json; charset=utf-8" })
        }
      );
    }

    if (!["GET", "POST", "HEAD", "OPTIONS"].includes(request.method)) {
      return new Response("Method Not Allowed", { status: 405 });
    }

    // 2. Live Cloudflare Edge Telemetry Endpoint
    if (path === "/edge-health") {
      const cf = request.cf || {};
      return new Response(
        JSON.stringify({
          ok: true,
          service: "VNPunchFlix Cloudflare Edge Shield",
          plan: "Cloudflare Free (Unlimited Static Bandwidth + DDoS + Edge WAF)",
          edge_colo: cf.colo || "UNKNOWN",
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
          headers: addEdgeSecurityHeaders({
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store"
          })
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
      targetUrl.hostname = ORIGIN_HOST;
      targetUrl.port = "";

      const wsReq = new Request(targetUrl.toString(), request);
      return fetch(wsReq);
    }

    // 4. Live Sports API Proxy + Cloudflare Edge Cache (/api/sports/*)
    if (path.startsWith("/api/sports/")) {
      const targetUrl = new URL(request.url);
      targetUrl.protocol = "https:";
      targetUrl.hostname = ORIGIN_HOST;
      targetUrl.port = "";

      // Edge-cache GET /api/sports/matches for 25s across Cloudflare global PoPs
      if (request.method === "GET" && path === "/api/sports/matches") {
        const cache = caches.default;
        const cacheKey = new Request(url.toString(), { method: "GET" });
        const cached = await cache.match(cacheKey);
        if (cached) {
          return new Response(cached.body, {
            status: cached.status,
            headers: addEdgeSecurityHeaders(cached.headers, {
              "X-CF-Edge-Cache": "HIT",
              "X-CF-Colo": request.cf?.colo || "EDGE"
            })
          });
        }

        const originResp = await fetch(targetUrl.toString(), {
          method: "GET",
          headers: {
            "Accept": "application/json",
            "User-Agent": "VNPunchFlix-Cloudflare-Edge/1.0"
          }
        });
        const body = await originResp.arrayBuffer();
        const respToCache = new Response(body, {
          status: originResp.status,
          headers: addEdgeSecurityHeaders(originResp.headers, {
            "Cache-Control": "public, max-age=25, s-maxage=25",
            "X-CF-Edge-Cache": "MISS",
            "X-CF-Colo": request.cf?.colo || "EDGE"
          })
        });
        if (originResp.status === 200) {
          ctx.waitUntil(cache.put(cacheKey, respToCache.clone()));
        }
        return respToCache;
      }

      // POST /api/sports/commentate passthrough
      const fwdHeaders = new Headers();
      fwdHeaders.set("Content-Type", request.headers.get("Content-Type") || "application/json");
      fwdHeaders.set("Accept", "application/json");
      fwdHeaders.set("Origin", `https://${ORIGIN_HOST}`);

      const originResp = await fetch(targetUrl.toString(), {
        method: request.method,
        headers: fwdHeaders,
        body: request.method === "POST" ? request.body : undefined
      });
      return new Response(originResp.body, {
        status: originResp.status,
        headers: addEdgeSecurityHeaders(originResp.headers, {
          "Cache-Control": "no-store",
          "X-CF-Colo": request.cf?.colo || "EDGE"
        })
      });
    }

    // 5. Fallback to Cloudflare Pages Unlimited Static Assets
    return env.ASSETS.fetch(request);
  }
};
