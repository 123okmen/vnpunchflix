/**
 * VNPunchFlix v2.1 Full-Stack Streaming Engine (Unified Hybrid: KKPhim HLS + NguonC + Cloudflare D1)
 * - Full Live Movie Library right on Homepage (8 carousels + paginated full catalog across 26 genres)
 * - SWR In-Memory Cache for instant navigation
 * - Multi-Profile (max 4) + Kids Mode (strictly hides 16+/18+/horror/adult across D1 & Live sources)
 * - Real-time Parallel 3-Source Search (Debounce 300ms: D1 + KKPhim + NguonC)
 * - RAM-Safe Hover Trailer Preview (1.5s delay, immediate teardown on leave)
 * - HLS.js Anti-Lag Engine (enableWorker, ABR, 30s/60s buffer cap, auto-recover) + Embed fallback
 * - Skip Intro (introStart..introEnd), Auto-Save Progress (10s), Auto-Next (5s), Server Switcher
 * - Keyboard Shortcuts (Space, Left/Right 10s, F, M), Nested Spoiler Comments & Quick Watch Party Sync
 */

const KK_API = "https://phimapi.com";
const KK_IMG = "https://phimimg.com/";
const OP_API = "https://ophim1.com";
const OP_IMG = "https://img.ophim.live/uploads/movies/";
const NC_API = "https://phim.nguonc.com/api";
const UNSAFE_RE = /(?:18\+|phim-18|nguoi-lon|adult|jav|hentai|sex|porn|xxx|ecchi|nsfw)/i;
const KIDS_BLOCK_RE = /(?:16\+|18\+|kinh-di|kinh dị|hinh-su|hình sự|chien-tranh|chiến tranh|bao-luc|bạo lực|ma-ca-rong|chém giết)/i;

const state = {
  user: null,
  profiles: [],
  activeProfile: null,
  token: localStorage.getItem("vnpf_token") || "",
  d1Movies: [],
  watchlistIds: new Set(),
  historyMap: new Map(),
  currentMovie: null,
  currentServers: [],
  activeServerIdx: 0,
  currentEpisodes: [],
  currentEpIndex: 0,
  hls: null,
  plyr: null,
  playerEngine: (["hls", "plyr", "native", "embed"].includes(localStorage.getItem("vnpf_player_engine")) ? localStorage.getItem("vnpf_player_engine") : "hls"),
  hlsRecoveries: 0,
  progressTimer: null,
  nextEpTimer: null,
  nextEpCancelled: false,
  subtitlesEnabled: true,
  replyParentId: null,
  authMode: "login",
  activeHoverVideo: null,
  hoverTimer: null,
  partyWs: null,
  partyRoom: "",
  partyApplying: false,
  swrCache: new Map(),
  gridState: { mode: "", slug: "", title: "", page: 1, genre: "", country: "", year: "" }
};

// ==================== HELPERS & NORMALIZERS ====================
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function stripTags(s) {
  return String(s ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

const DEFAULT_POSTER = "https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=480&q=80&fm=webp";
const DEFAULT_BACKDROP = "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1280&q=80&fm=webp";

function fixKkImg(url) {
  if (!url) return DEFAULT_POSTER;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  const clean = url.replace(/^\//, "");
  return clean.startsWith("upload") ? (KK_IMG + clean) : (KK_IMG + "uploads/movies/" + clean);
}

function fixSafePoster(url) {
  const s = String(url || "").trim();
  if (!s || s === "null" || s === "undefined") return DEFAULT_POSTER;
  if (s.startsWith("http://") || s.startsWith("https://")) return s;
  return fixKkImg(s);
}

function showToast(msg) {
  const c = document.getElementById("toast-container");
  if (!c) return;
  // Giữ tối đa 1 toast để không chồng tầng đè lên nút tập phim / trình phát
  c.innerHTML = "";
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = msg;
  c.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 220);
  }, 2400);
}

async function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers["Authorization"] = "Bearer " + state.token;
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { ...opts, headers, credentials: "same-origin" });
  const data = await res.json().catch(() => ({ ok: false, error: "Invalid JSON" }));
  return { status: res.status, data };
}

function toEdgeCatalogUrl(url) {
  if (url.startsWith(KK_API + "/")) {
    const rel = url.slice(KK_API.length);
    return `/api/v1/edge-catalog?provider=kkphim&path=${encodeURIComponent(rel)}`;
  }
  if (url.startsWith("https://phim.nguonc.com/")) {
    const rel = url.slice("https://phim.nguonc.com".length);
    return `/api/v1/edge-catalog?provider=nguonc&path=${encodeURIComponent(rel)}`;
  }
  if (url.startsWith(OP_API + "/")) {
    const rel = url.slice(OP_API.length);
    return `/api/v1/edge-catalog?provider=ophim&path=${encodeURIComponent(rel)}`;
  }
  return url;
}

function fixOpImg(u) {
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  return OP_IMG + String(u).replace(/^\/+/, "");
}

function normalizeOpMovie(x) {
  const rawSlug = x.slug || "";
  const genres = (x.category || []).map(c => c.name || c).filter(Boolean);
  const countries = (x.country || []).map(c => c.name || c).filter(Boolean);
  const isSeries = x.type === "series" || x.type === "hoathinh" || /tập/i.test(x.episode_current || "");
  return {
    id: null,
    source: "ophim",
    rawSlug,
    slug: "op-" + rawSlug,
    title: x.name || "Không rõ tên",
    originName: x.origin_name || "",
    description: x.origin_name ? `${x.name} (${x.origin_name}) — CloudStream OPhim ${x.quality || "FHD"}` : "",
    poster: fixOpImg(x.thumb_url || x.poster_url),
    backdrop: fixOpImg(x.poster_url || x.thumb_url),
    trailerUrl: "",
    releaseYear: parseInt(x.year || "2026", 10) || 2026,
    genres: genres.length ? genres : ["CloudStream", x.lang || "Vietsub"],
    countries,
    ageRating: /hoạt hình|gia đình|thiếu nhi/i.test(genres.join(" ")) ? "P" : "13+",
    type: isSeries ? "SERIES" : "MOVIE",
    quality: x.quality || "FHD",
    lang: x.lang || "Vietsub",
    epStatus: x.episode_current || "Full HD",
    views: 0
  };
}

async function fetchOpList(page = 1) {
  try {
    // CloudStream Phim Chiếu Rạp Full HD sạch QC (KKPhim + fallback NguonC)
    const list = await fetchKkList("phim-chieu-rap", page, 24);
    if (list && list.length) return list.filter(m => !/(cam|hdcam)/i.test(m.quality || ""));
    return await fetchNcList(page);
  } catch {
    return await fetchNcList(page).catch(() => []);
  }
}

state.adFreeM3u8 = localStorage.getItem("vnpf_adfree_m3u8") !== "0";

function stripAdsFromM3u8(rawText) {
  if (!rawText || rawText.includes("#EXT-X-STREAM-INF")) return rawText;
  const AD_URL_RE = /(adjump|\/ad[s]?\/|quangcao|banner|bet|casino|v5\/ad|promo|sponsor|convertv7\/ad)/i;
  const lines = rawText.split(/\r?\n/);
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
      pendingMeta.push(ln);
    } else {
      headerDone = true;
      cur.segs.push({ meta: pendingMeta, uri: ln });
      pendingMeta = [];
    }
  }
  if (pendingMeta.length) cur.header.push(...pendingMeta);
  blocks.push(cur);
  const out = [];
  if (blocks.length) out.push(...blocks[0].header);
  const totalSegs = blocks.reduce((acc, b) => acc + b.segs.length, 0);
  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const b = blocks[bIdx];
    if (!b.segs.length) continue;
    const isAdByUrl = b.segs.some((s) => AD_URL_RE.test(s.uri));
    const isShortInjectedAd = b.hasDisc && totalSegs >= 30 && b.segs.length <= 14 && bIdx > 0;
    if (isAdByUrl || isShortInjectedAd) continue;
    if (b.hasDisc && out.length > 0 && out[out.length - 1] !== "#EXT-X-DISCONTINUITY") out.push("#EXT-X-DISCONTINUITY");
    for (const s of b.segs) out.push(...s.meta, s.uri);
  }
  if (!out.includes("#EXT-X-ENDLIST") && rawText.includes("#EXT-X-ENDLIST")) out.push("#EXT-X-ENDLIST");
  return out.join("\n") + "\n";
}

function createAdFreePlaylistLoader() {
  if (!window.Hls || !Hls.DefaultConfig || !Hls.DefaultConfig.loader) return undefined;
  const BaseLoader = Hls.DefaultConfig.loader;
  return class AdFreePlaylistLoader extends BaseLoader {
    load(context, config, callbacks) {
      const origSuccess = callbacks.onSuccess;
      callbacks.onSuccess = (response, stats, ctx, networkDetails) => {
        if (state.adFreeM3u8 && response && typeof response.data === "string" && response.data.includes("#EXTM3U")) {
          try { response.data = stripAdsFromM3u8(response.data); } catch {}
        }
        origSuccess(response, stats, ctx, networkDetails);
      };
      super.load(context, config, callbacks);
    }
  };
}

function toCleanM3u8Url(rawUrl) {
  return rawUrl;
}

function updateAdFreeBtnUi() {
  const btn = document.getElementById("adfree-m3u8-btn");
  if (!btn) return;
  if (state.adFreeM3u8) {
    btn.textContent = "🛡️ Lọc QC: BẬT";
    btn.className = "px-2.5 py-1.5 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/50 text-[11px] font-extrabold text-emerald-300";
  } else {
    btn.textContent = "🛡️ Lọc QC: TẮT";
    btn.className = "px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-[11px] font-bold text-zinc-400";
  }
}

function toggleAdFreeM3u8() {
  state.adFreeM3u8 = !state.adFreeM3u8;
  try { localStorage.setItem("vnpf_adfree_m3u8", state.adFreeM3u8 ? "1" : "0"); } catch {}
  updateAdFreeBtnUi();
  showToast(state.adFreeM3u8 ? "🛡️ Đã BẬT lọc quảng cáo M3U8 sạch 100%!" : "ℹ️ Đã TẮT lọc QC M3U8 (phát luồng gốc)");
  if (state.currentEpisodes && state.currentEpisodes.length) {
    const vid = document.getElementById("watch-video");
    const sec = (vid && Number.isFinite(vid.currentTime) && vid.currentTime > 2) ? Math.floor(vid.currentTime) : 0;
    playEpisodeAtIndex(state.currentEpIndex, sec);
  }
}

function renderNetflixTop10(movies) {
  const el = document.getElementById("row-netflix-top10");
  if (!el) return;
  el.innerHTML = "";
  const list = (movies || []).slice(0, 10);
  if (!list.length) return;
  list.forEach((m, i) => {
    const card = document.createElement("div");
    card.className = "nf-top10-card";
    card.onclick = () => navigateTo(`/watch/${m.slug}`);
    card.innerHTML = `
      <div class="nf-top10-rank">${i + 1}</div>
      <div class="nf-top10-poster">
        <img src="${esc(m.poster)}" alt="${esc(m.title)}" loading="${i < 4 ? "eager" : "lazy"}" decoding="async" onerror="this.src='https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=400&q=70'">
        <span class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#e50914] text-white text-[9px] font-black uppercase shadow">${esc(m.quality || "FHD")}</span>
        <div class="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black via-black/75 to-transparent">
          <div class="text-[11px] font-extrabold text-white line-clamp-1">${esc(m.title)}</div>
          <div class="text-[9px] text-emerald-300 font-bold">${m.releaseYear || 2026} · ${esc(m.epStatus || "Full HD")}</div>
        </div>
      </div>
    `;
    el.appendChild(card);
  });
}

window.addEventListener("scroll", () => {
  const nav = document.getElementById("main-navbar");
  if (nav) nav.classList.toggle("nf-scrolled", window.scrollY > 36);
}, { passive: true });

async function swrFetchJson(url, ttlMs = 90000) {
  const cached = state.swrCache.get(url);
  if (cached && (Date.now() - cached.ts < ttlMs)) return cached.data;
  const edgeUrl = toEdgeCatalogUrl(url);
  let r;
  try {
    r = await fetch(edgeUrl);
    if (!r.ok && edgeUrl !== url) r = await fetch(url);
  } catch {
    r = await fetch(url);
  }
  const d = await r.json();
  state.swrCache.set(url, { data: d, ts: Date.now() });
  return d;
}

function isKidsActive() {
  return Boolean(state.activeProfile && state.activeProfile.isKids);
}

function isMovieAllowed(m) {
  if (!m) return false;
  const blob = [m.title, m.slug, m.ageRating, ...(m.genres || [])].join(" ");
  if (UNSAFE_RE.test(blob)) return false;
  if (isKidsActive()) {
    if (m.ageRating === "16+" || m.ageRating === "18+") return false;
    if (KIDS_BLOCK_RE.test(blob)) return false;
  }
  return true;
}

function normalizeKkMovie(x) {
  const genres = (x.category || []).map(c => c.name || c).filter(Boolean);
  const countries = (x.country || []).map(c => c.name || c).filter(Boolean);
  const rawSlug = x.slug || "";
  const isSeries = x.type === "series" || x.type === "hoathinh" || /tập/i.test(x.episode_current || "");
  return {
    id: null,
    source: "kkphim",
    rawSlug,
    slug: "kk-" + rawSlug,
    title: x.name || "Không rõ tên",
    originName: x.origin_name || "",
    description: x.origin_name ? `${x.name} (${x.origin_name}) — ${x.quality || "FHD"} ${x.lang || "Vietsub"}` : "",
    poster: fixKkImg(x.poster_url || x.thumb_url),
    backdrop: fixKkImg(x.thumb_url || x.poster_url),
    trailerUrl: "",
    releaseYear: parseInt(x.year || "2026", 10) || 2026,
    genres: genres.length ? genres : [x.lang || "Vietsub"],
    countries,
    ageRating: /hoạt hình|gia đình|thiếu nhi/i.test(genres.join(" ")) ? "P" : "13+",
    type: isSeries ? "SERIES" : "MOVIE",
    quality: x.quality || "FHD",
    lang: x.lang || "Vietsub",
    epStatus: x.episode_current || "Full HD",
    views: 0
  };
}

function normalizeNcMovie(x) {
  const rawSlug = x.slug || "";
  return {
    id: null,
    source: "nguonc",
    rawSlug,
    slug: "nc-" + rawSlug,
    title: x.name || "Không rõ tên",
    originName: x.original_name || "",
    description: x.description || (x.original_name ? `${x.name} (${x.original_name})` : ""),
    poster: fixSafePoster(x.poster_url || x.thumb_url),
    backdrop: fixSafePoster(x.thumb_url || x.poster_url),
    trailerUrl: "",
    releaseYear: parseInt(x.year || "2026", 10) || 2026,
    genres: [x.language || "Vietsub", "Nguồn 2"],
    ageRating: "13+",
    type: Number(x.total_episodes || 1) > 1 ? "SERIES" : "MOVIE",
    quality: x.quality || "FHD",
    lang: x.language || "Vietsub",
    epStatus: x.current_episode || "Full",
    views: 0
  };
}

// Ensure external KKPhim/NguonC movie has a D1 movie.id when user bookmarks, comments, or tracks history
async function ensureMovieD1Id(movie) {
  if (!movie) return null;
  if (movie.id) return movie.id;
  const { data } = await apiFetch("/api/v1/movies/sync-external", {
    method: "POST",
    body: JSON.stringify({
      slug: movie.slug,
      title: movie.title,
      description: movie.description || "",
      poster: movie.poster || "",
      backdrop: movie.backdrop || movie.poster || "",
      releaseYear: movie.releaseYear || 2026,
      genres: movie.genres || [],
      ageRating: movie.ageRating || "13+",
      type: movie.type || "MOVIE"
    })
  });
  if (data && data.ok && data.movie) {
    movie.id = data.movie.id;
    return movie.id;
  }
  return null;
}

// ==================== ROUTING & SEO ====================
function navigateTo(path, push = true) {
  const isWatchTarget = /^\/(?:watch|movie)\//.test(path);
  cleanupWatchPlayer(!isWatchTarget);
  cleanupHoverPreview();
  if (typeof toggleMobileNav === "function") toggleMobileNav(false);
  if (typeof toggleMobileSearch === "function") toggleMobileSearch(false);
  if (typeof toggleLightsOff === "function") toggleLightsOff(false);
  if (push && (location.pathname + location.search) !== path) {
    history.pushState({}, "", path);
  }
  renderRoute(path.split("?")[0]);
}

window.addEventListener("popstate", () => {
  cleanupWatchPlayer();
  renderRoute(location.pathname);
});

async function renderRoute(path) {
  document.getElementById("view-home").classList.add("hidden");
  document.getElementById("view-profile").classList.add("hidden");
  document.getElementById("view-watch").classList.add("hidden");
  document.getElementById("search-suggestions").classList.add("hidden");

  if (path === "/profile" || path === "/profile/") {
    if (!state.user) {
      openAuthModal("login");
      document.getElementById("view-home").classList.remove("hidden");
      showToast("🔐 Vui lòng đăng nhập để chọn hoặc quản lý hồ sơ!");
      return;
    }
    document.title = "Ai đang xem? — Chọn Hồ Sơ | VNPunchFlix";
    document.getElementById("view-profile").classList.remove("hidden");
    renderProfileGrid();
    return;
  }

  const watchMatch = path.match(/^\/(?:watch|movie)\/([a-z0-9-]+)\/?$/);
  if (watchMatch) {
    document.getElementById("view-watch").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "instant" });
    await loadWatchPage(watchMatch[1]);
    return;
  }

  document.title = "VNPunchFlix — Kho Phim Full HD Trực Tuyến Chuẩn Netflix";
  document.getElementById("view-home").classList.remove("hidden");
  await loadHomeData();
}

// ==================== AUTH & MULTI-PROFILE ====================
async function initSession() {
  const { data } = await apiFetch("/api/v1/auth/me");
  if (data && data.authenticated) {
    state.user = data.user;
    state.profiles = data.profiles || [];
    const savedPid = parseInt(localStorage.getItem("vnpf_profile_id") || "0", 10);
    state.activeProfile = state.profiles.find(p => p.id === savedPid) || state.profiles[0] || null;
  } else {
    state.user = null;
    state.profiles = [];
    state.activeProfile = null;
  }
  updateNavbarAuthUI();
}

function updateNavbarAuthUI() {
  const loginBtn = document.getElementById("nav-login-btn");
  const logoutBtn = document.getElementById("nav-logout-btn");
  const profBtn = document.getElementById("nav-profile-btn");
  const adminBtn = document.getElementById("nav-admin-btn");
  const kidsBanner = document.getElementById("kids-mode-banner");

  if (state.user) {
    loginBtn.classList.add("hidden");
    logoutBtn.classList.remove("hidden");
    logoutBtn.classList.add("flex");
    profBtn.classList.remove("hidden");
    profBtn.classList.add("flex");
    if (adminBtn) {
      if (state.user.role === "ADMIN") {
        adminBtn.classList.remove("hidden");
        adminBtn.classList.add("flex");
      } else {
        adminBtn.classList.add("hidden");
      }
    }
    if (state.activeProfile) {
      document.getElementById("nav-profile-avatar").textContent = state.activeProfile.avatar || "🎬";
      document.getElementById("nav-profile-name").textContent = state.activeProfile.name;
      const kp = document.getElementById("nav-kids-pill");
      if (state.activeProfile.isKids) {
        kp.classList.remove("hidden");
        kidsBanner?.classList.remove("hidden");
      } else {
        kp.classList.add("hidden");
        kidsBanner?.classList.add("hidden");
      }
    }
  } else {
    loginBtn.classList.remove("hidden");
    logoutBtn.classList.add("hidden");
    profBtn.classList.add("hidden");
    adminBtn?.classList.add("hidden");
    kidsBanner?.classList.add("hidden");
  }
}

function openAuthModal(mode = "login") {
  switchAuthTab(mode);
  document.getElementById("auth-modal").classList.remove("hidden");
}
function closeAuthModal() {
  document.getElementById("auth-modal").classList.add("hidden");
}
function switchAuthTab(mode) {
  state.authMode = mode;
  const isReg = mode === "register";
  document.getElementById("auth-name-wrap").classList.toggle("hidden", !isReg);
  document.getElementById("auth-submit-btn").textContent = isReg ? "Tạo Tài Khoản" : "Đăng Nhập";
  if (isReg) {
    const pw = document.getElementById("auth-password");
    if (pw) pw.value = "";
  }
  document.getElementById("auth-tab-login").className = isReg
    ? "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold"
    : "flex-1 py-2 rounded-lg bg-[#e50914] text-white text-xs font-extrabold";
  document.getElementById("auth-tab-register").className = isReg
    ? "flex-1 py-2 rounded-lg bg-[#e50914] text-white text-xs font-extrabold"
    : "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold";
}
function fillDemoLogin(email, pass) {
  switchAuthTab("login");
  document.getElementById("auth-email").value = email;
  document.getElementById("auth-password").value = pass;
}

async function submitAuthForm(e) {
  e.preventDefault();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const name = document.getElementById("auth-name").value.trim();
  const ep = state.authMode === "register" ? "/api/v1/auth/register" : "/api/v1/auth/login";
  const { data } = await apiFetch(ep, {
    method: "POST",
    body: JSON.stringify({ email, password, name })
  });
  if (!data.ok) {
    showToast("❌ " + (data.error || "Đăng nhập thất bại"));
    return;
  }
  state.token = data.token;
  localStorage.setItem("vnpf_token", data.token);
  state.user = data.user;
  state.profiles = data.profiles || [];
  state.activeProfile = state.profiles[0] || null;
  state.swrCache.clear();
  closeAuthModal();
  updateNavbarAuthUI();
  showToast(`✅ Chào mừng ${data.user.email}! Hãy chọn hồ sơ đang xem.`);
  navigateTo("/profile");
}

async function logoutAccount() {
  await apiFetch("/api/v1/auth/logout", { method: "POST" });
  state.token = "";
  state.user = null;
  state.profiles = [];
  state.activeProfile = null;
  state.watchlistIds.clear();
  state.historyMap.clear();
  state.swrCache.clear();
  localStorage.removeItem("vnpf_token");
  localStorage.removeItem("vnpf_profile_id");
  updateNavbarAuthUI();
  showToast("👋 Đã đăng xuất tài khoản");
  navigateTo("/");
}

function renderProfileGrid() {
  const grid = document.getElementById("profile-cards-grid");
  const addBtn = document.getElementById("btn-add-profile");
  if (!grid) return;
  addBtn.disabled = state.profiles.length >= 4;
  addBtn.classList.toggle("opacity-40", state.profiles.length >= 4);

  grid.innerHTML = state.profiles.map(p => {
    const active = state.activeProfile && state.activeProfile.id === p.id;
    return `
      <div class="group bg-[#12121b] border ${active ? "border-[#e50914]" : "border-white/10"} hover:border-[#e50914] rounded-2xl p-5 flex flex-col items-center gap-3 transition-transform hover:-translate-y-1 cursor-pointer relative" onclick="selectProfile(${p.id})">
        <div class="w-20 h-20 rounded-2xl bg-gradient-to-tr ${p.isKids ? "from-sky-500 to-emerald-400" : "from-[#e50914] to-purple-600"} flex items-center justify-center text-4xl shadow-xl">
          ${esc(p.avatar || "🎬")}
        </div>
        <div class="font-extrabold text-sm text-white truncate max-w-full">${esc(p.name)}</div>
        ${p.isKids ? '<span class="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 text-[10px] font-extrabold">🧸 TRẺ EM (Ẩn 16+/18+)</span>' : '<span class="text-[10px] text-zinc-500 font-bold">Mọi độ tuổi</span>'}
        ${state.profiles.length > 1 ? `<button type="button" onclick="event.stopPropagation(); deleteProfile(${p.id})" class="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-zinc-900/90 hover:bg-red-600 text-zinc-400 hover:text-white text-[11px]" title="Xóa hồ sơ"><i class="fa-solid fa-trash"></i></button>` : ""}
      </div>
    `;
  }).join("");
}

function selectProfile(pid) {
  const prof = state.profiles.find(p => p.id === pid);
  if (!prof) return;
  state.activeProfile = prof;
  localStorage.setItem("vnpf_profile_id", String(pid));
  state.swrCache.clear();
  updateNavbarAuthUI();
  showToast(prof.isKids ? `🧸 Đã bật Chế độ Trẻ em (${prof.name}) — Chỉ hiển thị nội dung an toàn` : `🎬 Đang xem với hồ sơ: ${prof.name}`);
  navigateTo("/");
}

function openProfileFormModal() {
  if (state.profiles.length >= 4) return showToast("⚠️ Mỗi tài khoản tối đa 4 hồ sơ!");
  document.getElementById("pf-name").value = "";
  document.getElementById("pf-avatar").value = "🎬";
  document.getElementById("pf-is-kids").checked = false;
  document.getElementById("profile-form-modal").classList.remove("hidden");
}
function closeProfileFormModal() { document.getElementById("profile-form-modal").classList.add("hidden"); }
function pickAvatar(em) { document.getElementById("pf-avatar").value = em; showToast("Đã chọn avatar " + em); }

async function submitProfileForm(e) {
  e.preventDefault();
  const { data } = await apiFetch("/api/v1/profiles", {
    method: "POST",
    body: JSON.stringify({
      name: document.getElementById("pf-name").value.trim(),
      avatar: document.getElementById("pf-avatar").value || "🎬",
      isKids: document.getElementById("pf-is-kids").checked
    })
  });
  if (!data.ok) return showToast("❌ " + (data.error || "Không tạo được hồ sơ"));
  state.profiles.push(data.profile);
  closeProfileFormModal();
  renderProfileGrid();
  showToast(`✅ Đã tạo hồ sơ "${data.profile.name}"`);
}
async function deleteProfile(pid) {
  if (!confirm("Xóa hồ sơ này cùng lịch sử xem của nó?")) return;
  const { data } = await apiFetch(`/api/v1/profiles/${pid}`, { method: "DELETE" });
  if (!data.ok) return showToast("❌ " + (data.error || "Lỗi xóa"));
  state.profiles = state.profiles.filter(p => p.id !== pid);
  if (state.activeProfile && state.activeProfile.id === pid) state.activeProfile = state.profiles[0] || null;
  renderProfileGrid();
  updateNavbarAuthUI();
  showToast("🗑️ Đã xóa hồ sơ");
}

// ==================== HOME, FULL LIVE CAROUSELS & HOVER PREVIEW ====================
function renderSkeletonRow(containerId, count = 6) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = Array.from({ length: count }, () => `<div class="movie-card skeleton-card"></div>`).join("");
}

function cleanupHoverPreview() {
  clearTimeout(state.hoverTimer);
  state.hoverTimer = null;
  if (state.activeHoverVideo) {
    try {
      state.activeHoverVideo.pause();
      state.activeHoverVideo.removeAttribute("src");
      state.activeHoverVideo.load();
      state.activeHoverVideo.remove();
    } catch {}
    state.activeHoverVideo = null;
  }
}

function attachHoverPreview(cardEl, trailerUrl) {
  if (!trailerUrl || window.matchMedia("(max-width: 768px)").matches) return;
  if (!/\.(mp4|webm)(\?|$)/i.test(trailerUrl)) return;
  cardEl.addEventListener("mouseenter", () => {
    clearTimeout(state.hoverTimer);
    state.hoverTimer = setTimeout(() => {
      cleanupHoverPreview();
      const box = cardEl.querySelector(".poster-box");
      if (!box) return;
      const vid = document.createElement("video");
      vid.className = "hover-preview-video";
      vid.muted = true;
      vid.loop = true;
      vid.playsInline = true;
      vid.preload = "metadata";
      vid.src = trailerUrl;
      vid.addEventListener("playing", () => vid.classList.add("ready"), { once: true });
      box.appendChild(vid);
      state.activeHoverVideo = vid;
      vid.play().catch(() => {});
    }, 1500);
  });
  cardEl.addEventListener("mouseleave", cleanupHoverPreview);
}

function createMovieCard(movie, opts = {}) {
  const card = document.createElement("div");
  card.className = `movie-card ${opts.grid ? "movie-card-grid" : ""}`;
  card.onclick = () => openMovieDetail(movie);

  const badgeLeft = movie.source === "nguonc"
    ? `<span class="bg-emerald-600 text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded">SERVER 2</span>`
    : movie.source === "kkphim"
      ? `<span class="bg-[#e50914] text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded">${esc(movie.quality || "FHD")}</span>`
      : `<span class="bg-amber-600 text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded">${esc(movie.ageRating || "13+")}</span>`;

  const badgeRight = movie.epStatus
    ? `<span class="bg-black/80 text-emerald-300 text-[9px] font-bold px-1.5 py-0.5 rounded truncate max-w-[90px]">${esc(movie.epStatus)}</span>`
    : `<span class="bg-black/80 text-zinc-100 text-[9px] font-bold px-1.5 py-0.5 rounded">${movie.type === "SERIES" ? "BỘ" : "LẺ"}</span>`;

  const pct = opts.progressPct || 0;
  const loadAttr = opts.eager ? "eager" : "lazy";

  card.innerHTML = `
    <div class="poster-box">
      <img src="${esc(fixSafePoster(movie.poster))}" alt="${esc(movie.title)}" loading="${loadAttr}" decoding="async" onerror="this.onerror=null;this.src='${DEFAULT_POSTER}'" />
      <div class="absolute top-2 left-2 flex gap-1 z-10">${badgeLeft}</div>
      <button type="button" class="card-party-btn absolute top-2 right-2 z-20 w-7 h-7 rounded-lg bg-purple-600/90 hover:bg-purple-500 text-white text-[11px] flex items-center justify-center shadow-lg transition-transform hover:scale-110" title="Xem Chung (Gọi Video) phim này" aria-label="Xem chung phim ${esc(movie.title)}">
        <i class="fa-solid fa-video"></i>
      </button>
      <div class="absolute bottom-2 right-2 z-10">${badgeRight}</div>
      ${pct > 0 ? `<div class="absolute inset-x-0 bottom-0 h-1.5 bg-zinc-800 z-20"><div class="h-full bg-[#e50914]" style="width:${Math.min(100, pct)}%"></div></div>` : ""}
    </div>
    <div class="p-2.5 space-y-1">
      <div class="text-xs font-extrabold text-white truncate">${esc(movie.title)}</div>
      <div class="flex items-center justify-between text-[10px] text-zinc-400 font-semibold">
        <span>${esc(movie.releaseYear || 2026)}</span>
        <span class="truncate ml-2">${esc(opts.subLabel || movie.lang || (movie.genres || [])[0] || "")}</span>
      </div>
    </div>
  `;
  card.querySelector(".card-party-btn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    openPartyModalForMovie(movie);
  });
  attachHoverPreview(card, movie.trailerUrl);
  return card;
}

function fillRow(id, movies, opts = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = "";
  if (!movies || !movies.length) {
    el.innerHTML = `<div class="text-xs text-zinc-500 py-6">Chưa có phim phù hợp trong danh mục này.</div>`;
    return;
  }
  const eagerCount = opts.eagerCount || 0;
  movies.forEach((m, idx) => el.appendChild(createMovieCard(m, { eager: idx < eagerCount })));
}

async function fetchKkList(slug, page = 1, limit = 18) {
  const url = slug === "phim-moi-cap-nhat"
    ? `${KK_API}/danh-sach/phim-moi-cap-nhat-v3?page=${page}`
    : `${KK_API}/v1/api/danh-sach/${slug}?page=${page}&limit=${limit}`;
  const d = await swrFetchJson(url, 90000);
  const raw = d.items || d.data?.items || [];
  return raw.map(normalizeKkMovie).filter(isMovieAllowed);
}

async function fetchNcList(page = 1) {
  const d = await swrFetchJson(`${NC_API}/films/phim-moi-cap-nhat?page=${page}`, 90000);
  return (d.items || []).map(normalizeNcMovie).filter(isMovieAllowed);
}

const FALLBACK_GENRES = [
  { slug: "hanh-dong", name: "Hành Động" }, { slug: "tinh-cam", name: "Tình Cảm" },
  { slug: "hai-huoc", name: "Hài Hước" }, { slug: "co-trang", name: "Cổ Trang" },
  { slug: "tam-ly", name: "Tâm Lý" }, { slug: "hinh-su", name: "Hình Sự" },
  { slug: "chien-tranh", name: "Chiến Tranh" }, { slug: "the-thao", name: "Thể Thao" },
  { slug: "vo-thuat", name: "Võ Thuật" }, { slug: "vien-tuong", name: "Viễn Tưởng" },
  { slug: "phieu-luu", name: "Phiêu Lưu" }, { slug: "khoa-hoc", name: "Khoa Học" },
  { slug: "kinh-di", name: "Kinh Dị" }, { slug: "am-nhac", name: "Âm Nhạc" },
  { slug: "than-thoai", name: "Thần Thoại" }, { slug: "tai-lieu", name: "Tài Liệu" },
  { slug: "gia-dinh", name: "Gia Đình" }, { slug: "chinh-kich", name: "Chính Kịch" },
  { slug: "bi-an", name: "Bí Ẩn" }, { slug: "hoc-duong", name: "Học Đường" },
  { slug: "kinh-dien", name: "Kinh Điển" }, { slug: "hoat-hinh", name: "Hoạt Hình" }
];

const FALLBACK_COUNTRIES = [
  { slug: "viet-nam", name: "Việt Nam" }, { slug: "han-quoc", name: "Hàn Quốc" },
  { slug: "trung-quoc", name: "Trung Quốc" }, { slug: "au-my", name: "Âu Mỹ" },
  { slug: "nhat-ban", name: "Nhật Bản" }, { slug: "thai-lan", name: "Thái Lan" },
  { slug: "dai-loan", name: "Đài Loan" }, { slug: "hong-kong", name: "Hồng Kông" },
  { slug: "anh", name: "Anh" }, { slug: "phap", name: "Pháp" },
  { slug: "an-do", name: "Ấn Độ" }, { slug: "duc", name: "Đức" },
  { slug: "nga", name: "Nga" }, { slug: "uc", name: "Úc" },
  { slug: "canada", name: "Canada" }, { slug: "tay-ban-nha", name: "Tây Ban Nha" },
  { slug: "y", name: "Ý" }, { slug: "indonesia", name: "Indonesia" },
  { slug: "philippines", name: "Philippines" }, { slug: "tho-nhi-ky", name: "Thổ Nhĩ Kỳ" },
  { slug: "brazil", name: "Brazil" }, { slug: "mexico", name: "Mexico" },
  { slug: "malaysia", name: "Malaysia" }, { slug: "quoc-gia-khac", name: "Quốc Gia Khác" }
];

const POPULAR_COUNTRY_ORDER = [
  "viet-nam", "han-quoc", "trung-quoc", "au-my", "nhat-ban",
  "thai-lan", "dai-loan", "hong-kong", "an-do", "anh", "phap"
];

async function populateGlobalFilters() {
  const gSel = document.getElementById("filter-genre");
  const cSel = document.getElementById("filter-country");
  const ySel = document.getElementById("filter-year");
  if (gSel && gSel.options.length <= 1) {
    let list = [];
    try {
      const genres = await swrFetchJson(`${KK_API}/the-loai`, 3600000);
      const raw = Array.isArray(genres) ? genres : (genres?.data?.items || genres?.items || []);
      list = raw.filter(g => g && g.slug && g.name && !UNSAFE_RE.test(g.slug + " " + g.name));
    } catch {}
    if (!list.length) list = FALLBACK_GENRES;
    gSel.innerHTML = `<option value="">Tất cả ${list.length} thể loại</option>` +
      list.map(g => `<option value="${esc(g.slug)}">${esc(g.name)}</option>`).join("");
  }
  if (cSel && cSel.options.length <= 1) {
    let list = [];
    try {
      const countries = await swrFetchJson(`${KK_API}/quoc-gia`, 3600000);
      const raw = Array.isArray(countries) ? countries : (countries?.data?.items || countries?.items || []);
      list = raw.filter(c => c && c.slug && c.name);
    } catch {}
    if (!list.length) list = FALLBACK_COUNTRIES;
    list.sort((a, b) => {
      const ia = POPULAR_COUNTRY_ORDER.indexOf(a.slug);
      const ib = POPULAR_COUNTRY_ORDER.indexOf(b.slug);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.name.localeCompare(b.name, "vi");
    });
    cSel.innerHTML = `<option value="">🌍 Tất cả ${list.length} quốc gia</option>` +
      list.map(c => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("");
  }
  if (ySel && ySel.options.length <= 1) {
    let opts = `<option value="">Tất cả năm</option>`;
    for (let y = 2026; y >= 2015; y--) opts += `<option value="${y}">Năm ${y}</option>`;
    ySel.innerHTML = opts;
  }
}

async function loadHomeData() {
  ["row-live-ophim", "row-live-new", "row-live-series", "row-live-movies", "row-live-dub", "row-live-anime", "row-live-tvshows", "row-live-nguonc", "row-d1-featured"]
    .forEach(id => renderSkeletonRow(id, 6));

  populateGlobalFilters();
  updateAdFreeBtnUi();
  const kidsParam = isKidsActive() ? "&kids=1" : "";

  // Stage 1 (Instant First Paint): Chỉ tải 2 nguồn ưu tiên trên màn hình đầu (Hero + Top 10 + Chiếu Rạp + Phim Mới)
  const [liveNew, liveOp] = await Promise.allSettled([
    isKidsActive() ? fetchKkList("hoat-hinh", 1, 20) : fetchKkList("phim-moi-cap-nhat", 1, 24),
    fetchOpList(1)
  ]);

  const newList = liveNew.status === "fulfilled" ? liveNew.value : [];
  const opList = liveOp.status === "fulfilled" ? liveOp.value : [];

  // Hero Banner: showcase freshest live full HD film (prioritize non-CAM FHD)
  const heroPool = newList.filter(m => !/cam/i.test(m.quality || "")).length ? newList.filter(m => !/cam/i.test(m.quality || "")) : opList;
  if (heroPool.length) renderHeroBanner(heroPool[0]);

  renderNetflixTop10(heroPool.length ? heroPool : opList);
  fillRow("row-live-ophim", opList);
  fillRow("row-live-new", newList);

  // Stage 2 (Deferred 120ms): Tải ngầm 7 hàng dưới màn hình để không làm nghẽn CPU/mạng lúc mở app!
  setTimeout(async () => {
    const [liveSeries, liveMovies, liveDub, liveAnime, liveTv, liveNc, d1Res] = await Promise.allSettled([
      isKidsActive() ? fetchKkList("hoat-hinh", 2, 18) : fetchKkList("phim-bo", 1, 18),
      fetchKkList("phim-le", 1, 18),
      fetchKkList("phim-thuyet-minh", 1, 18),
      fetchKkList("hoat-hinh", 1, 18),
      fetchKkList("tv-shows", 1, 18),
      fetchNcList(1),
      apiFetch(`/api/v1/movies?sort=trending${kidsParam}`)
    ]);
    const d1List = (d1Res.status === "fulfilled" && d1Res.value.data?.ok) ? (d1Res.value.data.movies || []) : [];
    state.d1Movies = d1List;
    if (!heroPool.length && d1List.length) renderHeroBanner(d1List[0]);
    fillRow("row-live-series", liveSeries.status === "fulfilled" ? liveSeries.value : []);
    fillRow("row-live-movies", liveMovies.status === "fulfilled" ? liveMovies.value : []);
    fillRow("row-live-dub", liveDub.status === "fulfilled" ? liveDub.value : []);
    fillRow("row-live-anime", liveAnime.status === "fulfilled" ? liveAnime.value : []);
    fillRow("row-live-tvshows", liveTv.status === "fulfilled" ? liveTv.value : []);
    fillRow("row-live-nguonc", liveNc.status === "fulfilled" ? liveNc.value : []);
    fillRow("row-d1-featured", d1List);
  }, 120);

  // Profile-scoped WatchHistory & Watchlist (D1)
  if (state.user && state.activeProfile) {
    const pid = state.activeProfile.id;
    const [hRes, wRes] = await Promise.all([
      apiFetch(`/api/v1/history?profileId=${pid}`),
      apiFetch(`/api/v1/watchlist?profileId=${pid}`)
    ]);

    const histWrap = document.getElementById("row-wrap-history");
    const histEl = document.getElementById("row-history");
    state.historyMap.clear();
    if (hRes.data.ok && (hRes.data.history || []).length) {
      histWrap.classList.remove("hidden");
      histEl.innerHTML = "";
      hRes.data.history.forEach(item => {
        state.historyMap.set(item.movieId, item);
        const pct = item.durationSeconds > 0 ? Math.round((item.progressSeconds / item.durationSeconds) * 100) : 25;
        const m = {
          id: item.movieId, title: item.title, slug: item.slug, poster: item.poster,
          backdrop: item.backdrop, releaseYear: item.releaseYear, ageRating: item.ageRating,
          type: item.type, genres: item.genres
        };
        const card = createMovieCard(m, { progressPct: pct, subLabel: `Đã xem ${Math.floor((item.progressSeconds || 0) / 60)}p` });
        card.onclick = () => navigateTo(`/watch/${item.slug}`);
        histEl.appendChild(card);
      });
    } else {
      histWrap.classList.add("hidden");
    }

    const wlWrap = document.getElementById("row-wrap-watchlist");
    state.watchlistIds.clear();
    if (wRes.data.ok && (wRes.data.watchlist || []).length) {
      wlWrap.classList.remove("hidden");
      wRes.data.watchlist.forEach(m => state.watchlistIds.add(m.id));
      fillRow("row-watchlist", wRes.data.watchlist);
    } else {
      wlWrap.classList.add("hidden");
    }
  } else {
    document.getElementById("row-wrap-history").classList.add("hidden");
    document.getElementById("row-wrap-watchlist").classList.add("hidden");
  }
}

function renderHeroBanner(movie) {
  const bgUrl = fixSafePoster(movie.backdrop || movie.poster || DEFAULT_BACKDROP);
  document.getElementById("hero-banner").style.backgroundImage = `url('${bgUrl}')`;
  const bgImg = document.getElementById("hero-bg-img");
  if (bgImg) {
    bgImg.onerror = () => { bgImg.onerror = null; bgImg.src = DEFAULT_BACKDROP; };
    bgImg.src = bgUrl;
  }
  document.getElementById("hero-title").textContent = movie.title;
  document.getElementById("hero-desc").textContent = movie.description || `${movie.title} (${movie.releaseYear}) — Phát Full HD Vietsub siêu mượt trên Cloudflare Edge.`;
  document.getElementById("hero-age").textContent = movie.quality || movie.ageRating || "FHD";
  document.getElementById("hero-year").textContent = movie.releaseYear || 2026;
  document.getElementById("hero-type").textContent = movie.epStatus || (movie.type === "SERIES" ? "PHIM BỘ" : "PHIM LẺ");
  document.getElementById("hero-genres").innerHTML = (movie.genres || []).slice(0, 4).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");
  document.getElementById("hero-play-btn").onclick = () => navigateTo(`/watch/${movie.slug}`);
  const heroPartyBtn = document.getElementById("hero-party-btn");
  if (heroPartyBtn) heroPartyBtn.onclick = () => openPartyModalForMovie(movie);
  document.getElementById("hero-detail-btn").onclick = () => openMovieDetail(movie);
  document.getElementById("hero-watchlist-btn").onclick = () => toggleWatchlistForMovie(movie);
}

// ==================== PAGINATED FULL CATALOG & COMBINED FILTERS ====================
function syncCountryQuickChips(selectedSlug) {
  document.querySelectorAll(".country-quick-chip").forEach(btn => {
    const active = Boolean(selectedSlug) && btn.dataset.country === selectedSlug;
    btn.classList.toggle("bg-[#e50914]", active);
    btn.classList.toggle("border-[#e50914]", active);
    btn.classList.toggle("text-white", active);
    btn.classList.toggle("bg-zinc-900", !active);
    btn.classList.toggle("border-white/10", !active);
    btn.classList.toggle("text-zinc-300", !active);
  });
}

function selectCountryChip(slug) {
  const cSel = document.getElementById("filter-country");
  if (!cSel) return;
  const nextVal = cSel.value === slug ? "" : slug;
  if (nextVal && !cSel.querySelector(`option[value="${nextVal}"]`)) {
    const fallback = FALLBACK_COUNTRIES.find(c => c.slug === nextVal);
    if (fallback) {
      const opt = document.createElement("option");
      opt.value = fallback.slug;
      opt.textContent = fallback.name;
      cSel.appendChild(opt);
    }
  }
  cSel.value = nextVal;
  applyFilters(1);
}

function openCatalogGrid(slug, title, page = 1) {
  // Avoid redundant loadHomeData() background refetch when already on home view
  const homeVisible = !document.getElementById("view-home")?.classList.contains("hidden");
  if (!homeVisible) {
    cleanupWatchPlayer(false);
    document.getElementById("view-home")?.classList.remove("hidden");
    document.getElementById("view-profile")?.classList.add("hidden");
    document.getElementById("view-watch")?.classList.add("hidden");
    if (location.pathname !== "/") history.pushState({}, "", "/");
  }
  document.getElementById("filter-type").value = slug;
  document.getElementById("filter-genre").value = "";
  const cSel = document.getElementById("filter-country");
  if (cSel) cSel.value = "";
  document.getElementById("filter-year").value = "";
  syncCountryQuickChips("");
  state.gridState = { mode: "catalog", slug, title, page, genre: "", country: "", year: "" };
  loadFilteredGrid();
}

function applyFilters(page = 1) {
  clearTimeout(searchDebounceTimer);
  document.getElementById("search-suggestions")?.classList.add("hidden");
  document.getElementById("mobile-search-suggestions")?.classList.add("hidden");
  const genre = document.getElementById("filter-genre").value;
  const country = document.getElementById("filter-country")?.value || "";
  const year = document.getElementById("filter-year").value;
  const cat = document.getElementById("filter-type").value;
  const lang = document.getElementById("filter-lang")?.value || "";
  const quality = document.getElementById("filter-quality")?.value || "";
  const sort = document.getElementById("filter-sort")?.value || "newest";
  const hasFilter = Boolean(genre || country || year || cat || lang || quality || (sort && sort !== "newest"));

  syncCountryQuickChips(country);
  document.getElementById("filter-reset-btn").classList.toggle("hidden", !hasFilter);
  document.getElementById("filtered-grid-section").classList.toggle("hidden", !hasFilter);
  document.getElementById("home-rows-section").classList.toggle("hidden", hasFilter);
  if (!hasFilter) return;

  const titleParts = [];
  if (cat) titleParts.push(document.querySelector(`#filter-type option[value="${cat}"]`)?.textContent || cat);
  if (genre) titleParts.push(document.querySelector(`#filter-genre option[value="${genre}"]`)?.textContent || genre);
  if (country) titleParts.push("🌍 " + (document.querySelector(`#filter-country option[value="${country}"]`)?.textContent || country));
  if (year) titleParts.push("Năm " + year);
  if (lang) titleParts.push(document.querySelector(`#filter-lang option[value="${lang}"]`)?.textContent || lang);
  if (quality === "fhd") titleParts.push("💎 Full HD (Bỏ CAM)");

  state.gridState = { mode: "filter", slug: cat, title: titleParts.join(" · ") || "Kho Phim CloudStream", page, genre, country, year, lang, quality, sort };
  loadFilteredGrid();
}

function changeGridPage(delta) {
  const next = Math.max(1, (state.gridState.page || 1) + delta);
  state.gridState.page = next;
  loadFilteredGrid();
}

async function loadFilteredGrid() {
  const { slug, title, page, genre, country, year } = state.gridState;
  document.getElementById("filter-reset-btn").classList.remove("hidden");
  document.getElementById("filtered-grid-section").classList.remove("hidden");
  document.getElementById("home-rows-section").classList.add("hidden");
  // Always restore pagination bar (fixes post-search hidden pagination bug!)
  const pagEl = document.getElementById("grid-pagination");
  if (pagEl) pagEl.classList.toggle("hidden", slug === "d1");
  document.getElementById("filtered-grid-title").textContent = title || "Kho Phim Đầy Đủ";
  document.getElementById("grid-page-label").textContent = `Trang ${page}`;
  document.getElementById("grid-prev-btn").disabled = page <= 1;

  const grid = document.getElementById("filtered-grid");
  grid.innerHTML = Array.from({ length: 12 }, () => `<div class="skeleton-card"></div>`).join("");
  document.getElementById("filtered-grid-section")?.scrollIntoView({ behavior: "smooth", block: "start" });

  let movies = [];
  const yr = year ? `&year=${encodeURIComponent(year)}` : "";
  const cn = country ? `&country=${encodeURIComponent(country)}` : "";
  const gn = genre ? `&category=${encodeURIComponent(genre)}` : "";
  try {
    if (slug === "d1") {
      const qs = new URLSearchParams();
      if (year) qs.set("year", year);
      if (isKidsActive()) qs.set("kids", "1");
      const { data } = await apiFetch(`/api/v1/movies?${qs.toString()}`);
      movies = data.movies || [];
      if (country) {
        const cName = (document.querySelector(`#filter-country option[value="${country}"]`)?.textContent || country).toLowerCase();
        movies = movies.filter(m => {
          const blob = [m.country, ...(m.countries || []), m.description, m.title].join(" ").toLowerCase();
          return blob.includes(cName) || blob.includes(country);
        });
      }
    } else if (slug === "ophim") {
      movies = await fetchOpList(page);
    } else if (slug === "nguonc") {
      if (country) {
        const d = await swrFetchJson(`${NC_API}/films/quoc-gia/${encodeURIComponent(country)}?page=${page}`, 90000);
        movies = (d.items || []).map(normalizeNcMovie).filter(isMovieAllowed);
      } else {
        movies = await fetchNcList(page);
      }
    } else if (slug) {
      const url = (slug === "phim-moi-cap-nhat" && !country && !genre && !year)
        ? `${KK_API}/danh-sach/phim-moi-cap-nhat-v3?page=${page}`
        : `${KK_API}/v1/api/danh-sach/${encodeURIComponent(slug)}?page=${page}&limit=24${gn}${cn}${yr}`;
      const d = await swrFetchJson(url, 90000);
      movies = (d.items || d.data?.items || []).map(normalizeKkMovie).filter(isMovieAllowed);
    } else if (genre) {
      const d = await swrFetchJson(`${KK_API}/v1/api/the-loai/${encodeURIComponent(genre)}?page=${page}&limit=24${cn}${yr}`, 90000);
      movies = (d.data?.items || d.items || []).map(normalizeKkMovie).filter(isMovieAllowed);
    } else if (country) {
      const d = await swrFetchJson(`${KK_API}/v1/api/quoc-gia/${encodeURIComponent(country)}?page=${page}&limit=24${yr}`, 90000);
      movies = (d.data?.items || d.items || []).map(normalizeKkMovie).filter(isMovieAllowed);
    } else if (year) {
      const d = await swrFetchJson(`${KK_API}/v1/api/nam/${encodeURIComponent(year)}?page=${page}&limit=24`, 90000);
      movies = (d.data?.items || d.items || []).map(normalizeKkMovie).filter(isMovieAllowed);
    } else {
      const d = await swrFetchJson(`${KK_API}/danh-sach/phim-moi-cap-nhat-v3?page=${page}`, 90000);
      movies = (d.items || d.data?.items || []).map(normalizeKkMovie).filter(isMovieAllowed);
    }
  } catch (e) {
    console.warn("Filter error:", e);
  }

  // Post-filter by Language, Quality (No-CAM FHD) & Sort
  const { lang, quality, sort } = state.gridState;
  if (lang) {
    const langRe = lang === "vietsub" ? /vietsub/i : (lang === "thuyet-minh" ? /thuyết minh/i : /lồng tiếng/i);
    movies = movies.filter(m => langRe.test([m.lang, m.epStatus, ...(m.genres || [])].join(" ")));
  }
  if (quality === "fhd") {
    movies = movies.filter(m => !/(cam|hdcam|ts|telesync)/i.test(m.quality || ""));
  }
  if (sort === "year") {
    movies.sort((a, b) => (b.releaseYear || 0) - (a.releaseYear || 0));
  } else if (sort === "az") {
    movies.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "vi"));
  }

  document.getElementById("filtered-grid-count").textContent = `${movies.length} phim · Trang ${page}`;
  const nextBtn = document.getElementById("grid-next-btn");
  if (nextBtn) nextBtn.disabled = movies.length < 10;
  grid.innerHTML = "";
  if (!movies.length) {
    grid.innerHTML = `<div class="col-span-full py-14 text-center text-sm text-zinc-400">Không có phim phù hợp ở trang này.</div>`;
    return;
  }
  movies.forEach((m, idx) => grid.appendChild(createMovieCard(m, { grid: true, eager: idx < 6 })));
}

function resetFilters() {
  document.getElementById("filter-genre").value = "";
  const cSel = document.getElementById("filter-country");
  if (cSel) cSel.value = "";
  document.getElementById("filter-year").value = "";
  document.getElementById("filter-type").value = "";
  const lSel = document.getElementById("filter-lang");
  if (lSel) lSel.value = "";
  const qSel = document.getElementById("filter-quality");
  if (qSel) qSel.value = "";
  const sSel = document.getElementById("filter-sort");
  if (sSel) sSel.value = "newest";
  syncCountryQuickChips("");
  document.getElementById("filter-reset-btn").classList.add("hidden");
  document.getElementById("filtered-grid-section").classList.add("hidden");
  document.getElementById("home-rows-section").classList.remove("hidden");
}

// ==================== REAL-TIME PARALLEL 3-SOURCE SEARCH (DEBOUNCE 300ms) ====================
let searchDebounceTimer = null;
async function runParallelSearch(q) {
  const kidsParam = isKidsActive() ? "&kids=1" : "";
  const [rD1, rKk, rNc] = await Promise.allSettled([
    apiFetch(`/api/v1/movies?q=${encodeURIComponent(q)}${kidsParam}&limit=6`).then(x => x.data?.movies || []),
    swrFetchJson(`${KK_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(q)}&limit=18`, 45000).then(d => (d.data?.items || d.items || []).map(normalizeKkMovie)),
    swrFetchJson(`${NC_API}/films/search?keyword=${encodeURIComponent(q)}`, 45000).then(d => (d.items || []).map(normalizeNcMovie))
  ]);
  const seen = new Set();
  const merged = [];
  for (const bucket of [rD1, rKk, rNc]) {
    if (bucket.status !== "fulfilled") continue;
    for (const m of bucket.value) {
      const k = m.rawSlug || m.slug;
      if (!m || !k || seen.has(k) || !isMovieAllowed(m)) continue;
      seen.add(k);
      merged.push(m);
    }
  }
  return merged;
}

function updateMobileScrim() {
  const drawerOpen = !document.getElementById("mobile-nav-drawer")?.classList.contains("hidden");
  const searchOpen = !document.getElementById("mobile-search-bar")?.classList.contains("hidden");
  document.getElementById("mobile-drawer-scrim")?.classList.toggle("hidden", !(drawerOpen || searchOpen));
}

function toggleMobileNav(forceState) {
  const drawer = document.getElementById("mobile-nav-drawer");
  const searchBar = document.getElementById("mobile-search-bar");
  if (!drawer) return;
  const open = typeof forceState === "boolean" ? forceState : drawer.classList.contains("hidden");
  drawer.classList.toggle("hidden", !open);
  if (open && searchBar) searchBar.classList.add("hidden");
  updateMobileScrim();
}

function toggleMobileSearch(forceState) {
  const searchBar = document.getElementById("mobile-search-bar");
  const drawer = document.getElementById("mobile-nav-drawer");
  if (!searchBar) return;
  const open = typeof forceState === "boolean" ? forceState : searchBar.classList.contains("hidden");
  searchBar.classList.toggle("hidden", !open);
  if (open) {
    if (drawer) drawer.classList.add("hidden");
    setTimeout(() => document.getElementById("mobile-search-input")?.focus(), 40);
  }
  updateMobileScrim();
}

let searchEpoch = 0;
function bindLiveSearchBox(inputId, sugId) {
  const inp = document.getElementById(inputId);
  const sug = document.getElementById(sugId);
  if (!inp || !sug) return;
  inp.addEventListener("input", (e) => {
    clearTimeout(searchDebounceTimer);
    const myEpoch = ++searchEpoch;
    const q = e.target.value.trim();
    if (!q) { sug.classList.add("hidden"); return; }
    searchDebounceTimer = setTimeout(async () => {
      const list = await runParallelSearch(q);
      if (myEpoch !== searchEpoch) return;
      if (!list.length) {
        sug.innerHTML = `<div class="p-4 text-xs text-zinc-400">Không tìm thấy phim cho "${esc(q)}"</div>`;
      } else {
        sug.innerHTML = list.slice(0, 10).map(m => `
          <div onclick="document.getElementById('${sugId}').classList.add('hidden'); toggleMobileSearch(false); navigateTo('/watch/${esc(m.slug)}')" class="flex items-center gap-3 p-2.5 hover:bg-white/5 cursor-pointer border-b border-white/5 last:border-0">
            <img src="${esc(fixSafePoster(m.poster))}" class="w-10 h-14 object-cover rounded-lg flex-shrink-0" loading="lazy" onerror="this.onerror=null;this.src='${DEFAULT_POSTER}'" />
            <div class="min-w-0 flex-1">
              <div class="text-xs font-extrabold text-white truncate">${esc(m.title)}</div>
              <div class="text-[10px] text-zinc-400 truncate">${m.releaseYear} · ${esc(m.epStatus || m.ageRating)} · ${m.source === "nguonc" ? "Server 2" : m.source === "kkphim" ? "Full HD" : "Tuyển Chọn"}</div>
            </div>
          </div>
        `).join("") + `<button type="button" onclick="submitFullSearch('${esc(q)}')" class="w-full py-2.5 text-center text-xs font-extrabold text-[#e50914] bg-zinc-950/90 hover:bg-zinc-900 border-t border-white/10">Xem tất cả ${list.length} kết quả cho "${esc(q)}" →</button>`;
      }
      sug.classList.remove("hidden");
    }, 300);
  });

  inp.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    searchEpoch++;
    clearTimeout(searchDebounceTimer);
    const q = inp.value.trim();
    if (!q) return;
    sug.classList.add("hidden");
    inp.blur();
    toggleMobileSearch(false);
    await submitFullSearch(q);
  });
}

async function submitFullSearch(q) {
  const query = String(q || "").trim();
  if (!query) return;
  searchEpoch++;
  clearTimeout(searchDebounceTimer);
  document.getElementById("search-suggestions")?.classList.add("hidden");
  document.getElementById("mobile-search-suggestions")?.classList.add("hidden");
  document.getElementById("global-search-input")?.blur();
  document.getElementById("mobile-search-input")?.blur();
  toggleMobileSearch(false);
  toggleMobileNav(false);
  if (location.pathname !== "/") history.pushState({}, "", "/");
  cleanupWatchPlayer(false);
  document.getElementById("view-home").classList.remove("hidden");
  document.getElementById("view-watch").classList.add("hidden");
  document.getElementById("view-profile").classList.add("hidden");
  document.getElementById("filter-reset-btn").classList.remove("hidden");
  document.getElementById("filtered-grid-section").classList.remove("hidden");
  document.getElementById("home-rows-section").classList.add("hidden");
  document.getElementById("grid-pagination").classList.add("hidden");
  document.getElementById("filtered-grid-title").textContent = `🔍 Kết quả tìm kiếm: "${query}"`;
  const grid = document.getElementById("filtered-grid");
  grid.innerHTML = Array.from({ length: 8 }, () => `<div class="skeleton-card"></div>`).join("");
  document.getElementById("filtered-grid-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const list = await runParallelSearch(query);
  document.getElementById("filtered-grid-count").textContent = `${list.length} phim phù hợp`;
  grid.innerHTML = "";
  if (!list.length) grid.innerHTML = `<div class="col-span-full py-12 text-center text-sm text-zinc-400">Không tìm thấy phim phù hợp cho "${esc(query)}".</div>`;
  else list.forEach((m, idx) => grid.appendChild(createMovieCard(m, { grid: true, eager: idx < 6 })));
}

bindLiveSearchBox("global-search-input", "search-suggestions");
bindLiveSearchBox("mobile-search-input", "mobile-search-suggestions");

document.addEventListener("click", (e) => {
  if (!e.target.closest("#global-search-input") && !e.target.closest("#search-suggestions")) {
    document.getElementById("search-suggestions")?.classList.add("hidden");
  }
  if (!e.target.closest("#mobile-search-bar") && !e.target.closest("#mobile-search-toggle")) {
    document.getElementById("mobile-search-suggestions")?.classList.add("hidden");
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeAuthModal();
  closeDetailModal();
  closeProfileFormModal();
  if (typeof closePartyModal === "function") closePartyModal();
  if (typeof closeDonateModal === "function") closeDonateModal();
  if (typeof closeCastModal === "function") closeCastModal();
  if (typeof toggleLightsOff === "function") toggleLightsOff(false);
  toggleMobileNav(false);
  toggleMobileSearch(false);
  document.getElementById("search-suggestions")?.classList.add("hidden");
});

// ==================== DETAIL MODAL & WATCHLIST ====================
function openMovieDetail(movie) {
  cleanupHoverPreview();
  document.getElementById("dm-backdrop").style.backgroundImage = `url('${movie.backdrop || movie.poster}')`;
  document.getElementById("dm-title").textContent = movie.title;
  document.getElementById("dm-age").textContent = movie.quality || movie.ageRating || "FHD";
  document.getElementById("dm-year").textContent = movie.releaseYear || 2026;
  document.getElementById("dm-type").textContent = movie.epStatus || (movie.type === "SERIES" ? "PHIM BỘ" : "PHIM LẺ");
  document.getElementById("dm-desc").textContent = movie.description || `${movie.title} — Xem trực tuyến Full HD siêu mượt trên VNPunchFlix.`;
  document.getElementById("dm-genres").innerHTML = (movie.genres || []).slice(0, 5).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");
  if (typeof renderStarRating === "function") renderStarRating("dm-star-rating", movie.slug);
  document.getElementById("dm-watch-btn").onclick = () => { closeDetailModal(); navigateTo(`/watch/${movie.slug}`); };
  const dmPartyBtn = document.getElementById("dm-party-btn");
  if (dmPartyBtn) dmPartyBtn.onclick = () => { closeDetailModal(); openPartyModalForMovie(movie); };
  document.getElementById("dm-list-btn").onclick = () => toggleWatchlistForMovie(movie);
  document.getElementById("detail-modal").classList.remove("hidden");
  document.body.classList.add("modal-open");
}
function closeDetailModal() {
  document.getElementById("detail-modal")?.classList.add("hidden");
  if (typeof syncModalBodyLock === "function") syncModalBodyLock();
}

async function toggleWatchlistForMovie(movie) {
  if (!state.user || !state.activeProfile) {
    openAuthModal("login");
    showToast("🔐 Đăng nhập để lưu vào Danh sách của tôi!");
    return;
  }
  const movieId = await ensureMovieD1Id(movie);
  if (!movieId) return showToast("❌ Không thể đồng bộ phim vào danh sách");
  const { data } = await apiFetch("/api/v1/watchlist/toggle", {
    method: "POST",
    body: JSON.stringify({ profileId: state.activeProfile.id, movieId })
  });
  if (!data.ok) return showToast("❌ " + (data.error || "Lỗi cập nhật"));
  if (data.inWatchlist) { state.watchlistIds.add(movieId); showToast("❤️ Đã thêm vào Danh sách của tôi"); }
  else { state.watchlistIds.delete(movieId); showToast("Đã xóa khỏi Danh sách của tôi"); }
}

function toggleCurrentWatchlist() {
  if (state.currentMovie) toggleWatchlistForMovie(state.currentMovie);
}

// ==================== PRO WATCH PAGE (D1 + KKPHIM HLS + NGUONC EMBED) ====================
function cleanupWatchPlayer(closeParty = true) {
  clearInterval(state.progressTimer);
  clearInterval(state.nextEpTimer);
  state.progressTimer = null;
  state.nextEpTimer = null;
  if (closeParty) leaveQuickWatchParty(true);
  destroyPlyrInstance();
  if (state.hls) { try { state.hls.destroy(); } catch {} state.hls = null; }
  const vid = document.getElementById("watch-video");
  if (vid) {
    vid.pause();
    vid.removeAttribute("src");
    vid.querySelectorAll("track").forEach(t => t.remove());
    vid.load();
  }
  const ifr = document.getElementById("watch-iframe");
  if (ifr) { ifr.src = "about:blank"; ifr.classList.add("hidden"); }
  if (vid) vid.classList.remove("hidden");
}

async function loadWatchPage(slug) {
  let movie = null;
  let servers = [];
  let similar = [];

  // Instant loading skeleton on the REAL episode container (#watch-episodes-list)
  const wt = document.getElementById("watch-title");
  if (wt) wt.textContent = "Đang nạp rạp phim Full HD...";
  const wd = document.getElementById("watch-desc");
  if (wd) wd.textContent = "Đang kết nối luồng phát siêu mượt và danh sách tập phim...";
  const weg = document.getElementById("watch-episodes-list");
  if (weg) weg.innerHTML = Array.from({ length: 6 }, () => `<div class="h-10 rounded-xl bg-zinc-800/80 animate-pulse"></div>`).join("");
  const epSearchEl = document.getElementById("watch-ep-search");
  if (epSearchEl) { epSearchEl.value = ""; epSearchEl.classList.add("hidden"); }

  if (slug.startsWith("kk-")) {
    const rawSlug = slug.slice(3);
    try {
      const d = await swrFetchJson(`${KK_API}/phim/${encodeURIComponent(rawSlug)}`, 120000);
      const m = d.movie;
      if (!m || !m.slug) throw new Error("Not found");
      movie = {
        id: null,
        source: "kkphim",
        rawSlug,
        slug,
        title: m.name,
        description: stripTags(m.content || ""),
        poster: fixKkImg(m.poster_url || m.thumb_url),
        backdrop: fixKkImg(m.thumb_url || m.poster_url),
        releaseYear: parseInt(m.year || "2026", 10) || 2026,
        genres: (m.category || []).map(c => c.name),
        ageRating: /hoạt hình|gia đình/i.test((m.category || []).map(c => c.name).join(" ")) ? "P" : "13+",
        type: m.type === "series" ? "SERIES" : "MOVIE",
        quality: m.quality || "FHD",
        views: 0
      };
      if (!isMovieAllowed(movie)) {
        showToast("🧸 Nội dung bị giới hạn trong Chế độ Trẻ em!");
        return navigateTo("/");
      }
      servers = (d.episodes || []).map((sv, sIdx) => ({
        name: sv.server_name || `Server ${sIdx + 1}`,
        episodes: (sv.server_data || []).map((ep, i) => ({
          id: null,
          seasonNumber: 1,
          episodeNumber: i + 1,
          title: ep.name || `Tập ${i + 1}`,
          videoUrl: ep.link_m3u8 || "",
          embedUrl: ep.link_embed || "",
          subtitleUrl: "",
          introStart: 0,
          introEnd: 0
        }))
      }));
      similar = await fetchKkList(movie.type === "SERIES" ? "phim-bo" : "phim-le", 1, 14).catch(() => []);
    } catch {
      showToast("❌ Không tải được phim từ Server 1");
      return navigateTo("/");
    }
  } else if (slug.startsWith("op-")) {
    const rawSlug = slug.slice(3);
    try {
      const d = await swrFetchJson(`${OP_API}/phim/${encodeURIComponent(rawSlug)}`, 120000);
      const m = d.movie;
      if (!m || !m.slug) throw new Error("Not found");
      movie = {
        id: null,
        source: "ophim",
        rawSlug,
        slug,
        title: m.name,
        description: stripTags(m.content || ""),
        poster: fixOpImg(m.thumb_url || m.poster_url),
        backdrop: fixOpImg(m.poster_url || m.thumb_url),
        releaseYear: parseInt(m.year || "2026", 10) || 2026,
        genres: (m.category || []).map(c => c.name),
        ageRating: "13+",
        type: (m.type === "series" || m.type === "hoathinh") ? "SERIES" : "MOVIE",
        quality: m.quality || "FHD",
        views: 0
      };
      if (!isMovieAllowed(movie)) {
        showToast("🧸 Nội dung bị giới hạn trong Chế độ Trẻ em!");
        return navigateTo("/");
      }
      servers = (d.episodes || []).map((sv, sIdx) => ({
        name: (sv.server_name || `Server ${sIdx + 1}`) + " (CloudStream)",
        episodes: (sv.server_data || []).map((ep, i) => ({
          id: null,
          seasonNumber: 1,
          episodeNumber: i + 1,
          title: ep.name || `Tập ${i + 1}`,
          videoUrl: ep.link_m3u8 || "",
          embedUrl: ep.link_embed || "",
          subtitleUrl: "",
          introStart: 0,
          introEnd: 0
        }))
      }));
      similar = await fetchOpList(1).catch(() => []);
    } catch {
      showToast("❌ Không tải được phim từ CloudStream OPhim");
      return navigateTo("/");
    }
  } else if (slug.startsWith("nc-")) {
    const rawSlug = slug.slice(3);
    try {
      const d = await swrFetchJson(`${NC_API}/film/${encodeURIComponent(rawSlug)}`, 120000);
      const m = d.movie;
      if (!m || !m.slug) throw new Error("Not found");
      const cats = [];
      if (m.category && typeof m.category === "object") {
        Object.values(m.category).forEach(g => (g?.list || []).forEach(x => cats.push(x.name)));
      }
      movie = {
        id: null,
        source: "nguonc",
        rawSlug,
        slug,
        title: m.name,
        description: stripTags(m.description || ""),
        poster: m.poster_url || m.thumb_url || "",
        backdrop: m.thumb_url || m.poster_url || "",
        releaseYear: parseInt(m.year || "2026", 10) || 2026,
        genres: cats.length ? cats : ["Server 2"],
        ageRating: "13+",
        type: Number(m.total_episodes || 1) > 1 ? "SERIES" : "MOVIE",
        quality: m.quality || "FHD",
        views: 0
      };
      servers = (m.episodes || []).map((sv, sIdx) => ({
        name: (sv.server_name || `Server ${sIdx + 1}`) + " (Server 2)",
        episodes: (sv.items || []).map((it, i) => ({
          id: null,
          seasonNumber: 1,
          episodeNumber: i + 1,
          title: it.name || `Tập ${i + 1}`,
          videoUrl: it.m3u8 || "",
          embedUrl: it.embed || "",
          subtitleUrl: "",
          introStart: 0,
          introEnd: 0
        }))
      }));
      similar = await fetchNcList(1).catch(() => []);
    } catch {
      showToast("❌ Không tải được phim từ Server 2");
      return navigateTo("/");
    }
  } else {
    // Internal Cloudflare D1 movie
    const kidsParam = isKidsActive() ? "?kids=1" : "";
    const { status, data } = await apiFetch(`/api/v1/movies/${encodeURIComponent(slug)}${kidsParam}`);
    if (!data.ok) {
      showToast(status === 403 ? "🧸 Phim bị ẩn trong Chế độ Trẻ em!" : "❌ Không tìm thấy phim");
      return navigateTo("/");
    }
    movie = { ...data.movie, source: "d1" };
    servers = [{ name: "Server Độc Quyền Full HD (Skip Intro)", episodes: data.episodes || [] }];
    similar = data.similar || [];
  }

  state.currentMovie = movie;
  state.currentServers = servers;
  state.activeServerIdx = 0;
  state.currentEpisodes = servers[0]?.episodes || [];

  document.title = `${movie.title} (${movie.releaseYear}) — Xem Phim Full HD | VNPunchFlix`;
  document.getElementById("watch-title").textContent = movie.title;
  document.getElementById("watch-age").textContent = movie.quality || movie.ageRating || "FHD";
  document.getElementById("watch-year").textContent = movie.releaseYear || 2026;
  document.getElementById("watch-views").textContent = movie.views ? `${movie.views.toLocaleString("vi-VN")} lượt xem` : (movie.source === "kkphim" ? "Server 1 · Full HD" : "Server 2 · HD");
  document.getElementById("watch-desc").textContent = movie.description || "";
  document.getElementById("watch-genres").innerHTML = (movie.genres || []).slice(0, 6).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");
  if (typeof renderStarRating === "function") renderStarRating("watch-star-rating", movie.slug, "watch-rating-label");

  // Start playback IMMEDIATELY — do NOT block anonymous viewers with D1 write sync!
  let startEpIdx = 0;
  let resumeSec = 0;
  renderServerTabs();
  renderEpisodesList(startEpIdx);
  if (epSearchEl && state.currentEpisodes.length > 12) epSearchEl.classList.remove("hidden");
  if (state.currentEpisodes.length) {
    playEpisodeAtIndex(startEpIdx, resumeSec);
  }

  // Filter out self-recommendation so currently watched movie NEVER appears first in Similar row!
  const curTitleNorm = (movie.title || "").trim().toLowerCase();
  const cleanSimilar = (similar || []).filter(m =>
    m && m.slug !== movie.slug && (m.title || "").trim().toLowerCase() !== curTitleNorm
  );
  fillRow("watch-similar-row", cleanSimilar, { eagerCount: 4 });

  // Non-blocking background sync ONLY for logged-in users (or D1 movies) -> 95% fewer D1 writes & instant playback!
  if (movie.id) {
    loadComments(movie.id);
    if (state.user && state.activeProfile) {
      apiFetch(`/api/v1/history?profileId=${state.activeProfile.id}`).then(({ data }) => {
        const found = (data.history || []).find(x => x.movieId === movie.id);
        const vid = document.getElementById("watch-video");
        if (found && found.progressSeconds > 8 && vid && vid.currentTime < 6) {
          vid.currentTime = Number(found.progressSeconds);
          showToast(`⏩ Đã phát tiếp từ ${Math.floor(found.progressSeconds / 60)}p${Math.floor(found.progressSeconds % 60)}s`);
        }
      }).catch(() => {});
    }
  } else {
    const cntEl = document.getElementById("comment-count");
    const treeEl = document.getElementById("comments-tree");
    if (cntEl) cntEl.textContent = "0";
    if (treeEl) treeEl.innerHTML = `<div class="text-xs text-zinc-500">Chưa có bình luận nào. Hãy là người đầu tiên chia sẻ cảm nhận!</div>`;
    if (state.user && state.activeProfile) {
      ensureMovieD1Id(movie).then(mid => { if (mid) loadComments(mid); }).catch(() => {});
    }
  }

  const qp = new URLSearchParams(location.search);
  const urlRoom = (qp.get("room") || "").trim().toUpperCase();
  if (urlRoom && (!party.active || party.room !== urlRoom)) {
    const isHost = qp.get("host") === "1";
    const savedName = localStorage.getItem("vnpf_party_name") || state.activeProfile?.name || state.user?.email?.split("@")[0] || "Khách";
    startWatchPartySession(urlRoom, savedName, isHost, party.password || "");
  } else if (party.active && party.isHost && movie && party.ws && party.ws.readyState === WebSocket.OPEN) {
    syncMovieStateToRoom();
  }
}

function renderServerTabs() {
  const box = document.getElementById("watch-servers-tabs");
  if (!box) return;
  box.innerHTML = state.currentServers.map((sv, i) => `
    <button onclick="switchServer(${i})" class="px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition-colors ${i === state.activeServerIdx ? "bg-[#e50914] border-[#e50914] text-white" : "bg-zinc-900 border-white/10 text-zinc-300 hover:border-white/30"}">
      ${esc(sv.name)}
    </button>
  `).join("");
}

function switchServer(sIdx) {
  if (!state.currentServers[sIdx]) return;
  state.activeServerIdx = sIdx;
  state.currentEpisodes = state.currentServers[sIdx].episodes || [];
  renderServerTabs();
  const nextEp = Math.min(state.currentEpIndex, Math.max(0, state.currentEpisodes.length - 1));
  playEpisodeAtIndex(nextEp, 0);
}

function renderEpisodesList(activeIdx, filterQuery = "") {
  const list = document.getElementById("watch-episodes-list");
  const cnt = document.getElementById("watch-ep-count");
  if (cnt) cnt.textContent = String(state.currentEpisodes.length);
  if (!list) return;
  const q = String(filterQuery || "").trim().toLowerCase();
  const html = state.currentEpisodes.map((ep, idx) => {
    const label = ep.title || ("Tập " + (idx + 1));
    if (q && !label.toLowerCase().includes(q) && !String(idx + 1).includes(q)) return "";
    return `
      <button type="button" onclick="playEpisodeAtIndex(${idx}, 0)" class="text-left px-3 py-2 rounded-xl border text-xs font-extrabold truncate transition-colors ${idx === activeIdx ? "bg-[#e50914]/25 border-[#e50914] text-white" : "bg-zinc-900/80 border-white/5 hover:border-white/25 text-zinc-300"}">
        ${esc(label)}
      </button>
    `;
  }).filter(Boolean).join("");
  list.innerHTML = html || `<div class="col-span-full py-4 text-center text-xs text-zinc-500">Không tìm thấy tập phù hợp.</div>`;
}

function filterEpisodesList(q) {
  renderEpisodesList(state.currentEpIndex, q);
}

function unmuteWatchVideoNow() {
  const vid = document.getElementById("watch-video");
  const btn = document.getElementById("watch-unmute-btn");
  if (vid) {
    vid.muted = false;
    if (!Number.isFinite(vid.volume) || vid.volume < 0.2) vid.volume = 1.0;
    if (state.plyr) {
      try { state.plyr.muted = false; state.plyr.volume = 1; } catch {}
    }
    vid.play().catch(() => {});
  }
  if (btn) btn.classList.add("hidden");
  showToast("🔊 Đã bật âm thanh!");
}

function safeAutoPlayWithAudio(vid) {
  if (!vid) return;
  const unmuteBtn = document.getElementById("watch-unmute-btn");
  if (unmuteBtn) unmuteBtn.classList.add("hidden");
  vid.muted = false;
  if (!Number.isFinite(vid.volume) || vid.volume < 0.1) vid.volume = 1.0;
  const p = vid.play();
  if (p && typeof p.catch === "function") {
    p.catch(() => {
      // Trình duyệt chặn tự phát có tiếng -> phát tạm không tiếng & hiện nút 1 chạm BẬT TIẾNG
      vid.muted = true;
      if (unmuteBtn) unmuteBtn.classList.remove("hidden");
      vid.play().catch(() => {});
    });
  }
}

function destroyPlyrInstance() {
  if (state.plyr) {
    try { state.plyr.destroy(); } catch {}
    state.plyr = null;
  }
}

function updatePlayerEngineBarUi() {
  const bar = document.getElementById("player-engine-bar");
  if (!bar) return;
  bar.querySelectorAll(".player-eng-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.engine === state.playerEngine);
  });
  const rec = document.getElementById("player-engine-rec");
  if (rec) {
    const ua = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
    const isMobile = /Android|Mobile/i.test(ua);
    if (isIOS || isSafari) rec.textContent = "Gợi ý Safari/iOS: 📱 Gốc Native";
    else if (isMobile) rec.textContent = "Gợi ý Mobile: ⚡ HLS Pro";
    else rec.textContent = "Gợi ý PC: 🎬 Plyr / ⚡ HLS Pro";
  }
}

function switchPlayerEngine(engine) {
  if (!["hls", "plyr", "native", "embed"].includes(engine)) return;
  const vid = document.getElementById("watch-video");
  let resumeSec = 0;
  if (vid && !vid.classList.contains("hidden") && Number.isFinite(vid.currentTime) && vid.currentTime > 2) {
    resumeSec = Math.floor(vid.currentTime);
  }
  state.playerEngine = engine;
  try { localStorage.setItem("vnpf_player_engine", engine); } catch {}
  updatePlayerEngineBarUi();

  const labels = {
    hls: "⚡ HLS Pro (Tốc độ cao, tối ưu buffer)",
    plyr: "🎬 Plyr Cinema (Giao diện rạp phim)",
    native: "📱 Gốc Native (Siêu nhẹ, AirPlay / Safari)",
    embed: "🌐 Dự Phòng Embed (Sandbox chặn quảng cáo)"
  };
  showToast(`🔄 Đã chuyển trình phát: ${labels[engine]}`);
  if (state.currentEpisodes && state.currentEpisodes.length) {
    playEpisodeAtIndex(state.currentEpIndex, resumeSec);
  }
}

async function toggleVideoPiP() {
  const vid = document.getElementById("watch-video");
  if (!vid || vid.classList.contains("hidden")) {
    showToast("ℹ️ Chế độ PiP chỉ hỗ trợ trên trình phát HLS Pro, Plyr hoặc Native.");
    return;
  }
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (document.pictureInPictureEnabled && vid.requestPictureInPicture) {
      await vid.requestPictureInPicture();
    } else if (typeof vid.webkitSetPresentationMode === "function") {
      vid.webkitSetPresentationMode(vid.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
    } else {
      showToast("⚠️ Trình duyệt này không hỗ trợ thu nhỏ PiP.");
    }
  } catch {
    showToast("⚠️ Hãy bấm phát video trước khi bật PiP.");
  }
}

function quickSwitchBackupServer() {
  if (state.currentServers.length > 1) {
    const nextIdx = (state.activeServerIdx + 1) % state.currentServers.length;
    switchServer(nextIdx);
    showToast(`🔄 Đã chuyển sang ${state.currentServers[nextIdx]?.name || "Server dự phòng"}`);
    return;
  }
  const ep = state.currentEpisodes[state.currentEpIndex];
  const ifr = document.getElementById("watch-iframe");
  if (ep && ep.embedUrl && ifr && ifr.classList.contains("hidden")) {
    switchPlayerEngine("embed");
  } else if (ep) {
    if (state.playerEngine === "embed") switchPlayerEngine("hls");
    else {
      playEpisodeAtIndex(state.currentEpIndex, 0);
      showToast("🔄 Đã tải lại luồng phát chính!");
    }
  }
}

function playEpisodeAtIndex(idx, resumeSeconds = 0) {
  const ep = state.currentEpisodes[idx];
  if (!ep) return;
  state.currentEpIndex = idx;
  state.nextEpCancelled = false;
  clearInterval(state.nextEpTimer);
  document.getElementById("next-ep-overlay").classList.add("hidden");
  document.getElementById("skip-intro-btn").classList.add("hidden");
  document.getElementById("watch-ep-badge").textContent = ep.title || `Tập ${idx + 1}`;
  renderEpisodesList(idx);
  updatePlayerEngineBarUi();

  destroyPlyrInstance();
  if (state.hls) { try { state.hls.destroy(); } catch {} state.hls = null; }

  const vid = document.getElementById("watch-video");
  const ifr = document.getElementById("watch-iframe");
  const qSel = document.getElementById("player-quality-select");
  const statusBadge = document.getElementById("watch-hls-status");
  const unmuteBtn = document.getElementById("watch-unmute-btn");
  if (unmuteBtn) unmuteBtn.classList.add("hidden");

  vid.querySelectorAll("track").forEach(t => t.remove());

  const engine = state.playerEngine || "hls";
  const engineInitLabels = {
    hls: "⚡ HLS Pro · Đang tải...",
    plyr: "🎬 Plyr Cinema · Đang tải...",
    native: "📱 Gốc Native · Đang tải...",
    embed: "🌐 Dự Phòng Embed · Đang tải..."
  };
  if (statusBadge) statusBadge.textContent = engineInitLabels[engine] || "Đang tải...";

  // Mode 1: Embed Player (user-chosen or fallback when no direct .m3u8/.mp4)
  if ((engine === "embed" && ep.embedUrl) || (!ep.videoUrl && ep.embedUrl)) {
    vid.pause();
    vid.removeAttribute("src");
    try { vid.load(); } catch {}
    vid.classList.add("hidden");
    ifr.classList.remove("hidden");
    ifr.src = ep.embedUrl;
    qSel.innerHTML = `<option value="-1">Auto (Dự Phòng Embed)</option>`;
    statusBadge.textContent = engine === "embed" ? "🌐 Dự Phòng Embed" : "Embed Stream · Nguồn 2";
    return;
  }

  ifr.src = "about:blank";
  ifr.classList.add("hidden");
  vid.classList.remove("hidden");
  vid.muted = false;
  if (!Number.isFinite(vid.volume) || vid.volume < 0.1) vid.volume = 1.0;

  if (ep.subtitleUrl) {
    const tr = document.createElement("track");
    tr.kind = "subtitles";
    tr.label = "Tiếng Việt";
    tr.srclang = "vi";
    tr.src = ep.subtitleUrl;
    tr.default = state.subtitlesEnabled;
    vid.appendChild(tr);
  }

  const ua = navigator.userAgent || "";
  const isSafariOrIOS = /iPhone|iPad|iPod/i.test(ua) || /^((?!chrome|android).)*safari/i.test(ua);
  const isHls = /\.m3u8(\?|$)/i.test(ep.videoUrl);
  const streamUrl = isHls ? toCleanM3u8Url(ep.videoUrl) : ep.videoUrl;
  updateAdFreeBtnUi();
  // Chỉ dùng Native .m3u8 trên Safari/iOS thật (Chromium desktop trả về "maybe" nhưng không giải mã được HLS -> đen màn hình + mất tiếng!)
  const canNativeHls = !isHls || (isSafariOrIOS && Boolean(vid.canPlayType && vid.canPlayType("application/vnd.apple.mpegurl")));
  state.hlsRecoveries = 0;

  // Mode 2: Native Hardware Player (Zero-JS overhead on Safari/iOS/AirPlay/MP4)
  if (engine === "native" && canNativeHls) {
    qSel.innerHTML = `<option value="-1">Auto (Native Phần Cứng)</option>`;
    statusBadge.textContent = state.adFreeM3u8 ? "📱 Native · 🛡️ Sạch QC" : "📱 Gốc Native · Siêu Nhẹ";
    vid.src = streamUrl;
    vid.addEventListener("loadedmetadata", () => {
      if (resumeSeconds > 5 && resumeSeconds < (vid.duration || 99999) - 10) {
        vid.currentTime = resumeSeconds;
        showToast(`⏩ Đã phát tiếp từ ${Math.floor(resumeSeconds / 60)}p${Math.floor(resumeSeconds % 60)}s`);
      }
      safeAutoPlayWithAudio(vid);
    }, { once: true });
  } else if (isHls && window.Hls && Hls.isSupported()) {
    // Mode 3 & 4: Tuned HLS.js Pro (and optional Plyr Cinema wrapper)
    const hls = new Hls({
      enableWorker: true,
      startLevel: -1,
      abrEwmaDefaultEstimate: 600000,
      maxBufferLength: 25,
      maxMaxBufferLength: 50,
      backBufferLength: 15,
      capLevelToPlayerSize: true,
      lowLatencyMode: false,
      pLoader: createAdFreePlaylistLoader()
    });
    state.hls = hls;
    hls.loadSource(streamUrl);
    hls.attachMedia(vid);

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (hls.audioTracks && hls.audioTracks.length > 0 && hls.audioTrack < 0) {
        hls.audioTrack = 0;
      }
    });

    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
      if (hls.audioTracks && hls.audioTracks.length > 0 && hls.audioTrack < 0) {
        hls.audioTrack = 0;
      }
      qSel.innerHTML = `<option value="-1">Tự động (HD)</option>` +
        (data.levels || []).map((lvl, i) => `<option value="${i}">${lvl.height ? lvl.height + "p" : "Mức " + (i + 1)}</option>`).join("");
      statusBadge.textContent = engine === "plyr"
        ? "🎬 Plyr Cinema · Full HD"
        : (engine === "native" ? "📱 Native (Auto-HLS) · Full HD" : "⚡ HLS Pro · Full HD");
      if (resumeSeconds > 5) {
        vid.currentTime = resumeSeconds;
        showToast(`⏩ Đã phát tiếp từ ${Math.floor(resumeSeconds / 60)}p${Math.floor(resumeSeconds % 60)}s`);
      }
      safeAutoPlayWithAudio(vid);
    });

    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      state.hlsRecoveries++;
      if (state.hlsRecoveries > 3) {
        if (ep.embedUrl) {
          destroyPlyrInstance();
          hls.destroy();
          state.hls = null;
          vid.pause();
          vid.removeAttribute("src");
          try { vid.load(); } catch {}
          vid.classList.add("hidden");
          ifr.classList.remove("hidden");
          ifr.src = ep.embedUrl;
          statusBadge.textContent = "🌐 Dự Phòng Embed · Tự động";
          showToast("🔄 Đã tự động chuyển sang trình phát dự phòng!");
        }
        return;
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (state.hlsRecoveries === 1 && streamUrl !== ep.videoUrl) {
          statusBadge.textContent = "Đang chuyển luồng gốc...";
          hls.loadSource(ep.videoUrl);
          return;
        }
        statusBadge.textContent = "Đang khôi phục mạng...";
        hls.startLoad();
      } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        statusBadge.textContent = "Đang khôi phục hình ảnh & âm thanh...";
        if (state.hlsRecoveries === 2) {
          try { hls.swapAudioCodec(); } catch {}
        }
        hls.recoverMediaError();
      }
    });
  } else {
    qSel.innerHTML = `<option value="-1">Tự động (HD)</option>`;
    statusBadge.textContent = engine === "plyr" ? "🎬 Plyr Cinema · Trực tiếp" : "⚡ Full HD · Trực tiếp";
    vid.src = ep.videoUrl;
    vid.addEventListener("loadedmetadata", () => {
      if (resumeSeconds > 5 && resumeSeconds < (vid.duration || 99999) - 10) {
        vid.currentTime = resumeSeconds;
        showToast(`⏩ Đã phát tiếp từ ${Math.floor(resumeSeconds / 60)}p${Math.floor(resumeSeconds % 60)}s`);
      }
      safeAutoPlayWithAudio(vid);
    }, { once: true });
  }

  // Initialize Plyr Cinema UI wrapper if selected and loaded (responsive controls to prevent mobile overflow!)
  if (engine === "plyr" && typeof window.Plyr === "function") {
    try {
      const isNarrow = window.innerWidth < 640;
      const plyrControls = isNarrow
        ? ["play-large", "play", "progress", "current-time", "mute", "settings", "fullscreen"]
        : ["play-large", "rewind", "play", "fast-forward", "progress", "current-time", "duration", "mute", "volume", "settings", "pip", "fullscreen"];
      state.plyr = new window.Plyr(vid, {
        controls: plyrControls,
        settings: ["captions", "speed"],
        speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] },
        seekTime: 10,
        muted: false,
        volume: 1,
        storage: { enabled: false },
        keyboard: { focused: true, global: false },
        tooltips: { controls: !isNarrow, seek: true }
      });
    } catch {}
  }

  applySubtitleMode();
  startProgressAutoSave();

  // Sync episode switch to Watch Party room if active
  if (party.active && !party.applyingRemote && party.ws && party.ws.readyState === WebSocket.OPEN) {
    party.ws.send(JSON.stringify({
      action: "change_ep",
      room: party.room,
      slug: state.currentMovie?.slug || "",
      ep_idx: idx,
      ep_name: ep.title || `Tập ${idx + 1}`
    }));
  }
}

function setHlsQuality(val) {
  if (!state.hls) return;
  const lvl = parseInt(val, 10);
  state.hls.currentLevel = isNaN(lvl) ? -1 : lvl;
  showToast(lvl === -1 ? "⚡ Đã chuyển sang chế độ Auto (ABR)" : "📺 Đã đổi độ phân giải luồng HLS");
}
function setPlaybackSpeed(rate) {
  const vid = document.getElementById("watch-video");
  const r = Number(rate) || 1.0;
  if (vid) vid.playbackRate = r;
  party.baseRate = r;
  if (party.active && !party.applyingRemote && party.ws && party.ws.readyState === WebSocket.OPEN) {
    party.ws.send(JSON.stringify({ action: "rate", room: party.room, rate: r, time: vid ? vid.currentTime : 0 }));
  }
}
function applySubtitleMode() {
  const vid = document.getElementById("watch-video");
  const btn = document.getElementById("player-sub-btn");
  if (vid && vid.textTracks) {
    for (let i = 0; i < vid.textTracks.length; i++) {
      vid.textTracks[i].mode = state.subtitlesEnabled ? "showing" : "hidden";
    }
  }
  if (btn) {
    btn.innerHTML = `<i class="fa-solid fa-closed-captioning mr-1"></i>Phụ đề VI: ${state.subtitlesEnabled ? "BẬT" : "TẮT"}`;
    btn.className = state.subtitlesEnabled
      ? "px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-extrabold"
      : "px-3 py-1.5 rounded-lg bg-zinc-900 border border-white/10 text-zinc-400 text-xs font-bold";
  }
}
function toggleSubtitles() { state.subtitlesEnabled = !state.subtitlesEnabled; applySubtitleMode(); }

async function saveCurrentProgress() {
  if (!state.user || !state.activeProfile || !state.currentMovie || !state.currentMovie.id) return;
  const vid = document.getElementById("watch-video");
  const ep = state.currentEpisodes[state.currentEpIndex];
  if (!vid || vid.classList.contains("hidden") || !ep || isNaN(vid.currentTime) || vid.currentTime < 2) return;
  await apiFetch("/api/v1/history", {
    method: "POST",
    body: JSON.stringify({
      profileId: state.activeProfile.id,
      movieId: state.currentMovie.id,
      episodeId: ep.id || null,
      progressSeconds: Math.floor(vid.currentTime),
      durationSeconds: Math.floor(vid.duration || 0)
    })
  });
}
function startProgressAutoSave() {
  clearInterval(state.progressTimer);
  state.progressTimer = setInterval(saveCurrentProgress, 10000);
}
function skipIntroNow() {
  const vid = document.getElementById("watch-video");
  const ep = state.currentEpisodes[state.currentEpIndex];
  if (vid && ep && ep.introEnd > 0) {
    vid.currentTime = ep.introEnd + 0.5;
    document.getElementById("skip-intro-btn").classList.add("hidden");
    showToast("⏭ Đã bỏ qua phần giới thiệu");
  }
}
function startNextEpisodeCountdown() {
  const nextEp = state.currentEpisodes[state.currentEpIndex + 1];
  if (!nextEp || state.nextEpCancelled || state.nextEpTimer) return;
  const overlay = document.getElementById("next-ep-overlay");
  const cdEl = document.getElementById("next-ep-countdown");
  document.getElementById("next-ep-title").textContent = nextEp.title || `Tập ${state.currentEpIndex + 2}`;
  let sec = 5;
  cdEl.textContent = String(sec);
  overlay.classList.remove("hidden");
  state.nextEpTimer = setInterval(() => {
    sec--;
    cdEl.textContent = String(Math.max(0, sec));
    if (sec <= 0) playNextEpisodeNow();
  }, 1000);
}
function playNextEpisodeNow() {
  clearInterval(state.nextEpTimer);
  state.nextEpTimer = null;
  document.getElementById("next-ep-overlay").classList.add("hidden");
  if (state.currentEpIndex + 1 < state.currentEpisodes.length) playEpisodeAtIndex(state.currentEpIndex + 1, 0);
}
function cancelNextEpisode() {
  clearInterval(state.nextEpTimer);
  state.nextEpTimer = null;
  state.nextEpCancelled = true;
  document.getElementById("next-ep-overlay").classList.add("hidden");
}

const watchVideoEl = document.getElementById("watch-video");
if (watchVideoEl) {
  watchVideoEl.addEventListener("timeupdate", () => {
    const ep = state.currentEpisodes[state.currentEpIndex];
    const skipBtn = document.getElementById("skip-intro-btn");
    if (ep && ep.introEnd > ep.introStart && watchVideoEl.currentTime >= ep.introStart && watchVideoEl.currentTime <= ep.introEnd) {
      skipBtn.classList.remove("hidden");
    } else {
      skipBtn.classList.add("hidden");
    }
    if (watchVideoEl.duration > 20 && (watchVideoEl.duration - watchVideoEl.currentTime) <= 6) {
      startNextEpisodeCountdown();
    }
  });
  watchVideoEl.addEventListener("ended", () => { saveCurrentProgress(); startNextEpisodeCountdown(); });
  watchVideoEl.addEventListener("volumechange", () => {
    const ub = document.getElementById("watch-unmute-btn");
    if (ub && !watchVideoEl.muted && watchVideoEl.volume > 0) ub.classList.add("hidden");
  });
  watchVideoEl.addEventListener("pause", () => { saveCurrentProgress(); sendQuickPartyEvent("pause", watchVideoEl.currentTime); });
  watchVideoEl.addEventListener("play", () => sendQuickPartyEvent("play", watchVideoEl.currentTime));
  watchVideoEl.addEventListener("seeked", () => sendQuickPartyEvent("seek", watchVideoEl.currentTime));
}

window.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (document.getElementById("view-watch").classList.contains("hidden")) return;
  const vid = document.getElementById("watch-video");
  if (!vid || vid.classList.contains("hidden")) return;
  if (e.code === "Space") { e.preventDefault(); vid.paused ? vid.play() : vid.pause(); }
  else if (e.key === "ArrowRight") { e.preventDefault(); vid.currentTime = Math.min(vid.duration || 99999, vid.currentTime + 10); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); vid.currentTime = Math.max(0, vid.currentTime - 10); }
  else if (e.key.toLowerCase() === "f") {
    e.preventDefault();
    const wrap = document.getElementById("watch-player-wrap");
    if (!document.fullscreenElement) wrap.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.();
  }
  else if (e.key.toLowerCase() === "m") { e.preventDefault(); vid.muted = !vid.muted; showToast(vid.muted ? "🔇 Đã tắt tiếng" : "🔊 Đã bật tiếng"); }
});

// ==================== NESTED COMMENTS + SPOILER BLUR ====================
async function loadComments(movieId, bustCache = false) {
  const { data } = await apiFetch(`/api/v1/comments?movieId=${movieId}${bustCache ? `&t=${Date.now()}` : ""}`);
  const list = data.comments || [];
  document.getElementById("comment-count").textContent = String(list.length);
  const treeEl = document.getElementById("comments-tree");
  if (!list.length) {
    treeEl.innerHTML = `<div class="text-xs text-zinc-500 italic">Chưa có bình luận nào. Hãy là người đầu tiên chia sẻ cảm nhận!</div>`;
    return;
  }
  const byParent = new Map();
  list.forEach(c => {
    const key = c.parentId || 0;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(c);
  });
  function renderNode(c, depth = 0) {
    const children = byParent.get(c.id) || [];
    const canDel = state.user && (state.user.role === "ADMIN" || state.user.id === c.ownerUserId);
    return `
      <div class="${depth > 0 ? "ml-6 sm:ml-10 border-l-2 border-white/10 pl-3" : ""} bg-zinc-900/70 border border-white/5 rounded-xl p-3 space-y-1.5">
        <div class="flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 font-extrabold">
            <span>${esc(c.profileAvatar || "🎬")}</span>
            <span class="text-white">${esc(c.profileName)}</span>
            ${c.isSpoiler ? '<span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px]">SPOILER</span>' : ""}
            <span class="text-[10px] font-normal text-zinc-500">${esc(String(c.createdAt || "").slice(0, 16).replace("T", " "))}</span>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="setReplyTo(${c.id})" class="text-[11px] text-purple-300 hover:text-white font-bold">Trả lời</button>
            ${canDel ? `<button onclick="deleteComment(${c.id})" class="text-[11px] text-red-400 hover:text-red-300">Xóa</button>` : ""}
          </div>
        </div>
        <p class="text-xs sm:text-sm text-zinc-200 leading-relaxed ${c.isSpoiler ? "spoiler-hidden" : ""}" ${c.isSpoiler ? `onclick="this.classList.remove('spoiler-hidden')" title="Bấm để hiển thị nội dung Spoiler"` : ""}>${esc(c.content)}</p>
        ${children.length ? `<div class="pt-2 space-y-2">${children.map(ch => renderNode(ch, depth + 1)).join("")}</div>` : ""}
      </div>
    `;
  }
  treeEl.innerHTML = (byParent.get(0) || []).map(c => renderNode(c, 0)).join("");
}

function setReplyTo(cid) {
  state.replyParentId = cid;
  document.getElementById("replying-indicator").classList.remove("hidden");
  document.getElementById("comment-input").focus();
}
function cancelReply() {
  state.replyParentId = null;
  document.getElementById("replying-indicator").classList.add("hidden");
}
async function submitComment(e) {
  e.preventDefault();
  if (!state.user || !state.activeProfile) {
    openAuthModal("login");
    return showToast("🔐 Vui lòng đăng nhập để bình luận!");
  }
  const input = document.getElementById("comment-input");
  const content = input.value.trim();
  if (!content || !state.currentMovie) return;
  const movieId = await ensureMovieD1Id(state.currentMovie);
  if (!movieId) return showToast("❌ Không thể gửi bình luận");
  const isSpoiler = document.getElementById("comment-spoiler-toggle").checked;
  const { data } = await apiFetch("/api/v1/comments", {
    method: "POST",
    body: JSON.stringify({ profileId: state.activeProfile.id, movieId, parentId: state.replyParentId, content, isSpoiler })
  });
  if (!data.ok) return showToast("❌ " + (data.error || "Lỗi gửi bình luận"));
  input.value = "";
  document.getElementById("comment-spoiler-toggle").checked = false;
  cancelReply();
  await loadComments(movieId, true);
  showToast("💬 Đã đăng bình luận!");
}
async function deleteComment(cid) {
  const { data } = await apiFetch(`/api/v1/comments/${cid}`, { method: "DELETE" });
  if (data.ok && state.currentMovie?.id) {
    await loadComments(state.currentMovie.id, true);
    showToast("🗑️ Đã xóa bình luận");
  }
}

// ==================== PRO WATCH PARTY ENGINE v2.2 (NATIVE WEBRTC FACE-TO-FACE + ANTI-LAG) ====================
const PARTY_RTC_CONFIG = {
  iceServers: [
    { urls: "stun:136.85.54.204:3478" },
    {
      urls: [
        "turn:136.85.54.204:3478?transport=udp",
        "turn:136.85.54.204:3478?transport=tcp"
      ],
      username: "puchflix",
      credential: "PuchTurn2026SG!"
    },
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" }
  ],
  iceCandidatePoolSize: 6
};

const party = {
  active: false,
  room: "",
  user: "",
  password: "",
  isHost: false,
  hostOnly: false,
  clientId: "",
  ws: null,
  localStream: null,
  micEnabled: true,
  camEnabled: true,
  facingMode: "user",
  peers: {},          // peerId -> RTCPeerConnection
  pendingIce: {},     // peerId -> RTCIceCandidateInit[]
  peerNames: {},      // peerId -> name
  remoteStreams: {},  // peerId -> MediaStream
  applyingRemote: false,
  baseRate: 1.0,
  heartbeatTimer: null,
  pingTimer: null,
  reconnectTimer: null,
  driftResetTimer: null,
  pendingMovie: null
};

function getDefaultPartyName() {
  return localStorage.getItem("vnpf_party_name") || state.activeProfile?.name || state.user?.email?.split("@")[0] || "Bạn";
}

function openPartyModalForMovie(movie) {
  party.pendingMovie = movie || null;
  document.getElementById("pm-movie-title").textContent = movie ? `Xem Chung: ${movie.title}` : "Tạo hoặc Vào Phòng Xem Chung";
  document.getElementById("pm-create-name").value = getDefaultPartyName();
  document.getElementById("pm-join-name").value = getDefaultPartyName();
  document.getElementById("pm-create-pass").value = "";
  document.getElementById("pm-join-code").value = "";
  document.getElementById("pm-join-pass").value = "";
  switchPartyModalTab("create");
  document.getElementById("party-modal").classList.remove("hidden");
}

function openPartyModalForCurrent() {
  if (party.active) {
    copyQuickPartyLink();
    return;
  }
  openPartyModalForMovie(state.currentMovie);
}

function openPartyJoinModal() {
  party.pendingMovie = state.currentMovie || null;
  document.getElementById("pm-movie-title").textContent = "Tham Gia / Tạo Phòng Xem Chung";
  document.getElementById("pm-create-name").value = getDefaultPartyName();
  document.getElementById("pm-join-name").value = getDefaultPartyName();
  switchPartyModalTab(state.currentMovie ? "create" : "join");
  document.getElementById("party-modal").classList.remove("hidden");
}

function closePartyModal() {
  document.getElementById("party-modal").classList.add("hidden");
}

function switchPartyModalTab(tab) {
  const isJoin = tab === "join";
  document.getElementById("pm-form-create").classList.toggle("hidden", isJoin);
  document.getElementById("pm-form-join").classList.toggle("hidden", !isJoin);
  document.getElementById("pm-tab-create").className = isJoin
    ? "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold"
    : "flex-1 py-2 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 text-white text-xs font-extrabold";
  document.getElementById("pm-tab-join").className = isJoin
    ? "flex-1 py-2 rounded-lg bg-emerald-600 text-white text-xs font-extrabold"
    : "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold";
}

async function submitCreateParty(e) {
  e.preventDefault();
  const name = document.getElementById("pm-create-name").value.trim() || "Chủ phòng";
  const pass = document.getElementById("pm-create-pass").value.trim();
  localStorage.setItem("vnpf_party_name", name);
  const room = "VNPF" + Math.floor(1000 + Math.random() * 9000);
  closePartyModal();

  const targetMovie = party.pendingMovie || state.currentMovie || state.d1Movies[0];
  party.password = pass;
  if (targetMovie && targetMovie.slug) {
    const targetUrl = `/watch/${targetMovie.slug}?room=${room}&host=1`;
    if (location.pathname !== `/watch/${targetMovie.slug}`) {
      navigateTo(targetUrl);
      return;
    }
    history.replaceState({}, "", targetUrl);
  }
  await startWatchPartySession(room, name, true, pass);
}

async function submitJoinParty(e) {
  e.preventDefault();
  const code = document.getElementById("pm-join-code").value.trim().toUpperCase();
  const name = document.getElementById("pm-join-name").value.trim() || "Thành viên";
  const pass = document.getElementById("pm-join-pass").value.trim();
  if (!code) return showToast("⚠️ Vui lòng nhập mã phòng!");
  localStorage.setItem("vnpf_party_name", name);
  closePartyModal();

  party.password = pass;
  // Make sure watch view is visible even before host syncs movie slug
  if (document.getElementById("view-watch").classList.contains("hidden")) {
    document.getElementById("view-home").classList.add("hidden");
    document.getElementById("view-profile").classList.add("hidden");
    document.getElementById("view-watch").classList.remove("hidden");
  }
  await startWatchPartySession(code, name, false, pass);
}

// Lightweight Low-CPU Camera + Echo-Cancelled Audio Capture
async function acquireLocalMedia(facingMode = "user") {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    document.getElementById("local-cam-placeholder")?.classList.remove("hidden");
    showToast("ℹ️ Trình duyệt không hỗ trợ Camera/Mic — bạn vẫn xem được mặt bạn bè!");
    return null;
  }
  const attempts = [
    {
      video: { width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 360 }, frameRate: { ideal: 20, max: 24 }, facingMode },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    },
    { video: true, audio: true },
    { video: true, audio: false },
    { video: false, audio: true }
  ];
  let stream = null;
  for (const c of attempts) {
    try {
      stream = await navigator.mediaDevices.getUserMedia(c);
      if (stream) break;
    } catch {}
  }
  party.localStream = stream;
  const lv = document.getElementById("party-local-video");
  const ph = document.getElementById("local-cam-placeholder");
  if (stream && lv) {
    lv.srcObject = stream;
    lv.muted = true;
    lv.play().catch(() => {});
    const hasVid = stream.getVideoTracks().length > 0;
    party.camEnabled = hasVid;
    party.micEnabled = stream.getAudioTracks().length > 0;
    ph?.classList.toggle("hidden", hasVid);
  } else {
    party.camEnabled = false;
    party.micEnabled = false;
    ph?.classList.remove("hidden");
  }
  updatePartyMediaButtons();
  return stream;
}

function updatePartyMediaButtons() {
  const micIcon = document.getElementById("qp-mic-icon");
  const micBtn = document.getElementById("qp-mic-btn");
  const micDot = document.getElementById("party-local-mic-dot");
  const camIcon = document.getElementById("qp-cam-icon");
  const camBtn = document.getElementById("qp-cam-btn");

  if (micIcon && micBtn) {
    micIcon.className = party.micEnabled ? "fa-solid fa-microphone" : "fa-solid fa-microphone-slash";
    micBtn.className = party.micEnabled
      ? "px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-emerald-400 text-xs font-extrabold flex items-center gap-1.5"
      : "px-2.5 py-1.5 rounded-xl bg-red-600/30 hover:bg-red-600/50 border border-red-500/40 text-red-300 text-xs font-extrabold flex items-center gap-1.5";
  }
  if (micDot) micDot.className = party.micEnabled ? "fa-solid fa-microphone text-emerald-400" : "fa-solid fa-microphone-slash text-red-400";
  if (camIcon && camBtn) {
    camIcon.className = party.camEnabled ? "fa-solid fa-video" : "fa-solid fa-video-slash";
    camBtn.className = party.camEnabled
      ? "px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-purple-300 text-xs font-extrabold flex items-center gap-1.5"
      : "px-2.5 py-1.5 rounded-xl bg-red-600/30 hover:bg-red-600/50 border border-red-500/40 text-red-300 text-xs font-extrabold flex items-center gap-1.5";
  }
}

async function togglePartyMic() {
  if (!party.localStream || !party.localStream.getAudioTracks().length) {
    await acquireLocalMedia(party.facingMode);
    if (party.localStream) await renegotiateAllPeers();
    return;
  }
  party.micEnabled = !party.micEnabled;
  party.localStream.getAudioTracks().forEach(t => { t.enabled = party.micEnabled; });
  updatePartyMediaButtons();
}

async function togglePartyCam() {
  if (!party.localStream || !party.localStream.getVideoTracks().length) {
    await acquireLocalMedia(party.facingMode);
    if (party.localStream) await renegotiateAllPeers();
    return;
  }
  party.camEnabled = !party.camEnabled;
  party.localStream.getVideoTracks().forEach(t => { t.enabled = party.camEnabled; });
  document.getElementById("local-cam-placeholder")?.classList.toggle("hidden", party.camEnabled);
  updatePartyMediaButtons();
}

async function flipPartyCamera() {
  if (!party.localStream) return;
  const nextMode = party.facingMode === "user" ? "environment" : "user";
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 360 }, frameRate: { ideal: 20, max: 24 }, facingMode: nextMode },
      audio: false
    });
    const newTrack = newStream.getVideoTracks()[0];
    if (!newTrack) return;
    party.localStream.getVideoTracks().forEach(t => { t.stop(); party.localStream.removeTrack(t); });
    party.localStream.addTrack(newTrack);
    party.facingMode = nextMode;
    document.getElementById("local-cam-tile")?.classList.toggle("local-mirror", nextMode === "user");
    const lv = document.getElementById("party-local-video");
    if (lv) lv.srcObject = party.localStream;

    for (const pc of Object.values(party.peers)) {
      const sender = pc.getSenders().find(s => s.track && s.track.kind === "video");
      if (sender) await sender.replaceTrack(newTrack).catch(() => {});
    }
    showToast(nextMode === "user" ? "📷 Đã chuyển Camera trước" : "📷 Đã chuyển Camera sau");
  } catch {
    showToast("ℹ️ Thiết bị chỉ có 1 camera.");
  }
}

// Cap outgoing video bitrate to 320 kbps so facecams NEVER lag 1080p HLS movie playback
async function applyLowLagBitrateCap(pc) {
  try {
    for (const sender of pc.getSenders()) {
      if (sender.track && sender.track.kind === "video") {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = 320000;
        params.encodings[0].maxFramerate = 24;
        await sender.setParameters(params);
      }
    }
  } catch {}
}

function ensureRemoteCamTile(peerId, name) {
  const grid = document.getElementById("party-cams-grid");
  if (!grid || !peerId) return null;
  const safeId = String(peerId).replace(/[^a-zA-Z0-9_-]/g, "");
  if (name) party.peerNames[safeId] = name;
  const displayName = party.peerNames[safeId] || "Thành viên";

  let tile = document.getElementById(`cam-tile-${safeId}`);
  if (!tile) {
    tile = document.createElement("div");
    tile.id = `cam-tile-${safeId}`;
    tile.className = "cam-tile";
    tile.innerHTML = `
      <video id="cam-vid-${safeId}" autoplay playsinline></video>
      <div id="cam-wait-${safeId}" class="absolute inset-0 bg-zinc-900/95 flex flex-col items-center justify-center gap-1 text-zinc-400">
        <span class="text-2xl">👤</span>
        <span class="text-[10px] font-bold">Đang nối hình...</span>
      </div>
      <button type="button" id="cam-mute-${safeId}" onclick="toggleRemoteAudio('${safeId}')" class="absolute top-1.5 right-1.5 z-20 w-7 h-7 rounded-full bg-black/75 hover:bg-purple-600 text-white text-xs flex items-center justify-center border border-white/15" title="Bật/Tắt tiếng người này">🔊</button>
      <div class="absolute bottom-1.5 inset-x-1.5 flex items-center justify-between bg-black/70 px-2 py-0.5 rounded-lg text-[10px] font-extrabold text-white">
        <span id="cam-name-${safeId}" class="truncate">${esc(displayName)}</span>
        <span id="cam-state-${safeId}" class="text-emerald-400 text-[9px]">HD</span>
      </div>
    `;
    grid.appendChild(tile);
  } else {
    const nm = document.getElementById(`cam-name-${safeId}`);
    if (nm) nm.textContent = displayName;
  }
  return tile;
}

function toggleRemoteAudio(safeId) {
  const v = document.getElementById(`cam-vid-${safeId}`);
  const b = document.getElementById(`cam-mute-${safeId}`);
  if (!v || !b) return;
  v.muted = !v.muted;
  if (!v.muted) v.play().catch(() => {});
  b.textContent = v.muted ? "🔇" : "🔊";
}

function attachRemoteStream(peerId, stream) {
  const safeId = String(peerId).replace(/[^a-zA-Z0-9_-]/g, "");
  ensureRemoteCamTile(safeId, party.peerNames[safeId]);
  const v = document.getElementById(`cam-vid-${safeId}`);
  const wait = document.getElementById(`cam-wait-${safeId}`);
  const btn = document.getElementById(`cam-mute-${safeId}`);
  if (!v) return;
  if (v.srcObject !== stream) v.srcObject = stream;
  v.playsInline = true;
  v.autoplay = true;
  if (wait) wait.classList.add("hidden");

  v.muted = false;
  v.play().then(() => {
    if (btn) btn.textContent = "🔊";
  }).catch(() => {
    // Autoplay policy fallback on mobile Safari/Chrome: start muted & highlight audio button
    v.muted = true;
    if (btn) btn.textContent = "🔇";
    v.play().catch(() => {});
    showToast(`🔊 Bấm nút 🔇 trên ô camera ${party.peerNames[safeId] || "bạn bè"} để bật tiếng!`);
  });
}

function createPeerConnection(peerId, peerName) {
  const safeId = String(peerId).replace(/[^a-zA-Z0-9_-]/g, "");
  closePeerConnection(safeId, false);
  ensureRemoteCamTile(safeId, peerName);

  const pc = new RTCPeerConnection(PARTY_RTC_CONFIG);
  party.peers[safeId] = pc;
  party.pendingIce[safeId] = [];

  if (party.localStream) {
    party.localStream.getTracks().forEach(track => pc.addTrack(track, party.localStream));
    // Ensure receive capability even if local user only has audio or only video
    if (!party.localStream.getVideoTracks().length) pc.addTransceiver("video", { direction: "recvonly" });
    if (!party.localStream.getAudioTracks().length) pc.addTransceiver("audio", { direction: "recvonly" });
  } else {
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.addTransceiver("audio", { direction: "recvonly" });
  }

  pc.ontrack = (ev) => {
    let stream = ev.streams && ev.streams[0];
    if (!stream) {
      if (!party.remoteStreams[safeId]) party.remoteStreams[safeId] = new MediaStream();
      party.remoteStreams[safeId].addTrack(ev.track);
      stream = party.remoteStreams[safeId];
    }
    attachRemoteStream(safeId, stream);
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate && party.ws && party.ws.readyState === WebSocket.OPEN) {
      party.ws.send(JSON.stringify({ action: "rtc_ice", room: party.room, to: safeId, candidate: ev.candidate }));
    }
  };

  pc.oniceconnectionstatechange = () => {
    const stEl = document.getElementById(`cam-state-${safeId}`);
    const st = pc.iceConnectionState;
    if (stEl) {
      stEl.textContent = (st === "connected" || st === "completed") ? "🟢 HD" : (st === "failed" ? "🔴 Lỗi" : "🟡 ...");
    }
    if (st === "connected" || st === "completed") {
      applyLowLagBitrateCap(pc);
    } else if (st === "failed" && party.active) {
      // Automatic ICE restart on WiFi <-> 4G switch
      pc.restartIce?.();
    }
  };

  return pc;
}

async function sendRtcOffer(peerId, peerName) {
  const pc = createPeerConnection(peerId, peerName);
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (party.ws && party.ws.readyState === WebSocket.OPEN) {
      party.ws.send(JSON.stringify({ action: "rtc_offer", room: party.room, to: peerId, sdp: pc.localDescription }));
    }
  } catch (e) { console.warn("RTC offer error:", e); }
}

async function handleRtcOffer(fromId, fromName, sdp) {
  const pc = createPeerConnection(fromId, fromName);
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushPendingIce(fromId);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (party.ws && party.ws.readyState === WebSocket.OPEN) {
      party.ws.send(JSON.stringify({ action: "rtc_answer", room: party.room, to: fromId, sdp: pc.localDescription }));
    }
  } catch (e) { console.warn("RTC answer error:", e); }
}

async function handleRtcAnswer(fromId, sdp) {
  const pc = party.peers[fromId];
  if (!pc) return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushPendingIce(fromId);
  } catch (e) { console.warn("RTC setRemoteAnswer error:", e); }
}

async function handleRtcIce(fromId, candidate) {
  if (!candidate) return;
  const pc = party.peers[fromId];
  if (!pc || !pc.remoteDescription) {
    if (!party.pendingIce[fromId]) party.pendingIce[fromId] = [];
    party.pendingIce[fromId].push(candidate);
    return;
  }
  try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
}

async function flushPendingIce(peerId) {
  const pc = party.peers[peerId];
  const list = party.pendingIce[peerId] || [];
  party.pendingIce[peerId] = [];
  if (!pc) return;
  for (const c of list) {
    try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
  }
}

async function renegotiateAllPeers() {
  for (const pid of Object.keys(party.peers)) {
    await sendRtcOffer(pid, party.peerNames[pid]);
  }
}

function closePeerConnection(peerId, removeTile = true) {
  const safeId = String(peerId).replace(/[^a-zA-Z0-9_-]/g, "");
  if (party.peers[safeId]) {
    try { party.peers[safeId].close(); } catch {}
    delete party.peers[safeId];
  }
  delete party.pendingIce[safeId];
  delete party.remoteStreams[safeId];
  if (removeTile) {
    document.getElementById(`cam-tile-${safeId}`)?.remove();
  }
}

// ==================== WATCH PARTY SESSION, DRIFT SYNC, CHAT & EMOJI ====================
function enablePartyTheaterUI(room, user, isHost) {
  document.getElementById("watch-stage-grid")?.classList.add("party-theater-active");
  document.getElementById("party-sidebar")?.classList.remove("hidden");
  document.getElementById("quick-party-bar")?.classList.remove("hidden");
  document.getElementById("qp-room-code").textContent = room;
  document.getElementById("party-local-name").textContent = `${user}${isHost ? " (Host)" : ""}`;
  document.getElementById("watch-party-btn-label").textContent = `Phòng ${room} (Copy Link)`;
  updatePartyHostLockUI();
}

function updatePartyHostLockUI() {
  const btn = document.getElementById("qp-host-lock-btn");
  const lbl = document.getElementById("qp-host-lock-lbl");
  if (!btn) return;
  btn.classList.toggle("hidden", !party.isHost);
  btn.classList.toggle("flex", party.isHost);
  if (lbl) lbl.textContent = party.hostOnly ? "Chỉ Host" : "Tự do";
  btn.className = party.isHost
    ? (party.hostOnly
        ? "px-2.5 py-2 rounded-xl bg-amber-600/35 border border-amber-400/60 text-amber-200 text-[11px] font-extrabold flex items-center justify-center gap-1.5"
        : "px-2.5 py-2 rounded-xl bg-zinc-800 hover:bg-amber-600/40 border border-zinc-700 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1.5")
    : "hidden";
}

function updatePartyPingBadge(ms) {
  const el = document.getElementById("qp-ping-badge");
  if (!el) return;
  el.textContent = `${ms} ms`;
  el.className = ms < 90
    ? "text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-emerald-300"
    : ms < 220
      ? "text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-300"
      : "text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-red-950/80 border border-red-500/40 text-red-300";
}

function syncMovieStateToRoom() {
  if (!party.active || !party.ws || party.ws.readyState !== WebSocket.OPEN || !state.currentMovie) return;
  const vid = document.getElementById("watch-video");
  party.ws.send(JSON.stringify({
    action: "update_movie_state",
    room: party.room,
    state: {
      slug: state.currentMovie.slug,
      title: state.currentMovie.title,
      ep_idx: state.currentEpIndex || 0,
      time: vid ? (vid.currentTime || 0) : 0,
      rate: vid ? (vid.playbackRate || 1.0) : 1.0,
      playing: vid ? !vid.paused : false
    }
  }));
}

function applySmartDriftSync(targetTime, isPlaying, targetRate = 1.0, forceSnap = false) {
  const vid = document.getElementById("watch-video");
  if (!vid || vid.classList.contains("hidden")) return;
  party.applyingRemote = true;
  const safeRate = Math.min(2.0, Math.max(0.5, Number(targetRate) || 1.0));
  party.baseRate = safeRate;
  const drift = Number(targetTime || 0) - Number(vid.currentTime || 0);
  const absDrift = Math.abs(drift);

  if (forceSnap || absDrift > 2.5) {
    vid.currentTime = Number(targetTime || 0);
    vid.playbackRate = safeRate;
  } else if (absDrift >= 0.65 && isPlaying) {
    // Gentle playbackRate catch-up: zero stutter!
    vid.playbackRate = Math.min(2.0, Math.max(0.5, safeRate * (drift > 0 ? 1.08 : 0.92)));
    clearTimeout(party.driftResetTimer);
    party.driftResetTimer = setTimeout(() => {
      if (vid) vid.playbackRate = party.baseRate || 1.0;
    }, 2000);
  } else {
    vid.playbackRate = safeRate;
  }
  if (isPlaying && vid.paused) vid.play().catch(() => {});
  if (!isPlaying && !vid.paused) vid.pause();
  setTimeout(() => { party.applyingRemote = false; }, 500);
}

async function startWatchPartySession(room, user, isHost, password = "") {
  leaveQuickWatchParty(true);
  party.active = true;
  party.room = room;
  party.user = user;
  party.isHost = isHost;
  party.password = password;

  enablePartyTheaterUI(room, user, isHost);
  appendPartyChatLine("", `Đang bật camera & kết nối phòng ${room}...`, "", true);

  // Acquire lightweight facecam BEFORE opening WS so tracks are ready for first WebRTC Offer/Answer!
  await acquireLocalMedia(party.facingMode);
  connectPartyWebSocket();
}

function connectPartyWebSocket() {
  clearInterval(party.pingTimer);
  clearInterval(party.heartbeatTimer);
  clearTimeout(party.reconnectTimer);
  if (party.ws) { try { party.ws.onclose = null; party.ws.close(); } catch {} }

  const passQ = party.password ? `&pass=${encodeURIComponent(party.password)}` : "";
  const wsUrl = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/party?room=${encodeURIComponent(party.room)}&user=${encodeURIComponent(party.user)}&host=${party.isHost ? "1" : "0"}${passQ}`;
  const ws = new WebSocket(wsUrl);
  party.ws = ws;

  ws.onopen = () => {
    if (party.isHost && party.password) {
      ws.send(JSON.stringify({ action: "set_password", room: party.room, password: party.password }));
    }
    if (party.isHost && state.currentMovie) syncMovieStateToRoom();

    party.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: "ping", t: Date.now() }));
    }, 8000);
    ws.send(JSON.stringify({ action: "ping", t: Date.now() }));

    if (party.isHost) {
      party.heartbeatTimer = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN || !party.active) return;
        const vid = document.getElementById("watch-video");
        if (!vid || vid.classList.contains("hidden")) return;
        ws.send(JSON.stringify({
          action: "heartbeat",
          room: party.room,
          time: vid.currentTime || 0,
          playing: !vid.paused,
          rate: vid.playbackRate || 1.0
        }));
      }, 5000);
    }
  };

  ws.onmessage = async (ev) => {
    try {
      const d = JSON.parse(ev.data);
      if (d.type === "pong") {
        if (d.t) updatePartyPingBadge(Math.max(1, Date.now() - Number(d.t)));
        return;
      }
      if (d.type === "password_required") {
        const pw = prompt(d.msg || "Phòng có mật khẩu. Nhập mật khẩu để vào:");
        if (pw !== null) {
          party.password = pw.trim();
          ws.send(JSON.stringify({ action: "join", room_id: party.room, password: party.password, user: party.user, is_host: false }));
        } else {
          leaveQuickWatchParty();
        }
        return;
      }
      if (d.type === "error") { showToast("❌ " + (d.msg || "Lỗi phòng")); return; }

      if (d.type === "welcome") {
        party.clientId = d.client_id || "";
        party.hostOnly = Boolean(d.host_only);
        updatePartyHostLockUI();
        document.getElementById("qp-status").textContent = `${d.members || 1} người trong phòng`;
        appendPartyChatLine("", `Đã vào phòng ${party.room} (${d.members || 1} người)`, "", true);

        // Auto-open Host's movie & episode if guest joined via room code or different URL
        if (!party.isHost && d.state && d.state.slug) {
          if (!state.currentMovie || state.currentMovie.slug !== d.state.slug) {
            history.replaceState({}, "", `/watch/${d.state.slug}?room=${party.room}`);
            await loadWatchPage(d.state.slug);
          }
          setTimeout(() => {
            if (d.state.ep_idx !== undefined && state.currentEpisodes[d.state.ep_idx] && state.currentEpIndex !== d.state.ep_idx) {
              party.applyingRemote = true;
              playEpisodeAtIndex(d.state.ep_idx, d.state.time || 0);
              setTimeout(() => { party.applyingRemote = false; }, 700);
            } else {
              applySmartDriftSync(d.state.time, d.state.playing, d.state.rate, true);
            }
          }, 500);
        }

        // Zero-Glare WebRTC Mesh: newly joined peer initiates Offers to all existing peers
        if (Array.isArray(d.peers)) {
          for (const p of d.peers) {
            if (p.peer_id && p.peer_id !== party.clientId) {
              await sendRtcOffer(p.peer_id, p.user);
            }
          }
        }
        return;
      }

      if (d.type === "member_joined") {
        document.getElementById("qp-status").textContent = `${d.members || 2} người trong phòng`;
        if (d.peer_id) ensureRemoteCamTile(d.peer_id, d.user);
        appendPartyChatLine("", `${d.user || "Bạn mới"} đã vào phòng`, "", true);
        showToast(`👋 ${d.user || "Bạn mới"} vừa vào phòng Xem Chung!`);
        if (party.isHost && state.currentMovie) syncMovieStateToRoom();
        return;
      }

      if (d.type === "member_left") {
        document.getElementById("qp-status").textContent = `${d.members || 1} người trong phòng`;
        if (d.peer_id) closePeerConnection(d.peer_id, true);
        appendPartyChatLine("", `${d.user || "Thành viên"} đã rời phòng`, "", true);
        return;
      }

      if (d.type === "rtc_offer") { await handleRtcOffer(d.from, d.user, d.sdp); return; }
      if (d.type === "rtc_answer") { await handleRtcAnswer(d.from, d.sdp); return; }
      if (d.type === "rtc_ice") { await handleRtcIce(d.from, d.candidate); return; }

      if (d.type === "chat") {
        appendPartyChatLine(d.user, d.text, d.ts, false);
        return;
      }
      if (d.type === "reaction") {
        spawnPartyEmoji(d.emoji);
        return;
      }
      if (d.type === "heartbeat") {
        if (!party.isHost) applySmartDriftSync(d.time, d.playing, d.rate, false);
        return;
      }
      if (d.type === "sync_snapshot" && d.state) {
        if (d.state.slug && (!state.currentMovie || state.currentMovie.slug !== d.state.slug)) {
          history.replaceState({}, "", `/watch/${d.state.slug}?room=${party.room}`);
          await loadWatchPage(d.state.slug);
        }
        applySmartDriftSync(d.state.time, d.state.playing, d.state.rate, true);
        showToast("⚡ Đã đồng bộ chính xác từng giây với phòng!");
        return;
      }
      if (d.type === "host_only_updated") {
        party.hostOnly = Boolean(d.enabled);
        updatePartyHostLockUI();
        showToast(party.hostOnly ? "🔒 Chỉ Chủ phòng được tua/tạm dừng" : "🔓 Đã mở quyền điều khiển cho cả phòng");
        return;
      }
      if (d.action === "room_state_updated" && d.state && d.state.slug) {
        if (!state.currentMovie || state.currentMovie.slug !== d.state.slug) {
          showToast(`🎬 ${d.user || "Phòng"} đổi sang phim: ${d.state.title || d.state.slug}`);
          history.replaceState({}, "", `/watch/${d.state.slug}?room=${party.room}`);
          await loadWatchPage(d.state.slug);
        }
        return;
      }

      // Playback sync events
      const vid = document.getElementById("watch-video");
      if (d.action === "play" && vid) {
        applySmartDriftSync(d.time, true, party.baseRate, Math.abs(vid.currentTime - (d.time || 0)) > 1.5);
      } else if (d.action === "pause" && vid) {
        applySmartDriftSync(d.time, false, party.baseRate, true);
      } else if (d.action === "seek" && vid) {
        party.applyingRemote = true;
        vid.currentTime = Number(d.time || 0);
        setTimeout(() => { party.applyingRemote = false; }, 450);
      } else if (d.action === "rate" && vid) {
        party.applyingRemote = true;
        party.baseRate = Number(d.rate || 1.0);
        vid.playbackRate = party.baseRate;
        const sp = document.getElementById("player-speed-select");
        if (sp) sp.value = String(party.baseRate);
        showToast(`⏩ ${d.user || "Phòng"} đổi tốc độ: ${party.baseRate}x`);
        setTimeout(() => { party.applyingRemote = false; }, 450);
      } else if (d.action === "change_ep" && d.ep_idx !== undefined) {
        if (state.currentEpisodes[d.ep_idx] && state.currentEpIndex !== d.ep_idx) {
          party.applyingRemote = true;
          playEpisodeAtIndex(d.ep_idx, 0);
          showToast(`🎬 ${d.user || "Phòng"} chuyển sang ${d.ep_name || ("Tập " + (d.ep_idx + 1))}`);
          setTimeout(() => { party.applyingRemote = false; }, 750);
        }
      }
    } catch (e) { console.warn("WS msg err:", e); }
  };

  ws.onclose = () => {
    clearInterval(party.pingTimer);
    clearInterval(party.heartbeatTimer);
    if (party.active) {
      document.getElementById("qp-status").textContent = "🟡 Đang nối lại...";
      party.reconnectTimer = setTimeout(() => { if (party.active) connectPartyWebSocket(); }, 2500);
    }
  };
}

function sendQuickPartyEvent(action, time) {
  if (!party.active || !party.ws || party.ws.readyState !== WebSocket.OPEN || party.applyingRemote) return;
  if (party.hostOnly && !party.isHost) return;
  party.ws.send(JSON.stringify({ action, time: time || 0, room: party.room, user: party.user }));
}

function requestPartySyncNow() {
  if (!party.active || !party.ws || party.ws.readyState !== WebSocket.OPEN) return;
  const vid = document.getElementById("watch-video");
  if (party.isHost) {
    party.ws.send(JSON.stringify({
      action: "heartbeat",
      room: party.room,
      time: vid ? vid.currentTime : 0,
      playing: vid ? !vid.paused : false,
      rate: vid ? vid.playbackRate : 1.0
    }));
    showToast("⚡ Đã đẩy tín hiệu đồng bộ tới tất cả thành viên!");
  } else {
    party.ws.send(JSON.stringify({ action: "sync_request", room: party.room }));
  }
}

function togglePartyHostLock() {
  if (!party.active || !party.isHost || !party.ws || party.ws.readyState !== WebSocket.OPEN) return;
  party.hostOnly = !party.hostOnly;
  party.ws.send(JSON.stringify({ action: "set_host_only", room: party.room, enabled: party.hostOnly }));
  updatePartyHostLockUI();
}

function sendPartyChatMsg(e) {
  e.preventDefault();
  const inp = document.getElementById("party-chat-input");
  const text = (inp?.value || "").trim();
  if (!text || !party.ws || party.ws.readyState !== WebSocket.OPEN) return;
  party.ws.send(JSON.stringify({ action: "chat", room: party.room, user: party.user, text }));
  inp.value = "";
}

function appendPartyChatLine(user, text, ts, isSys = false) {
  const box = document.getElementById("party-chat-box");
  if (!box) return;
  const row = document.createElement("div");
  if (isSys) {
    row.className = "text-[11px] text-purple-300/90 italic";
    row.textContent = "• " + text;
  } else {
    row.className = "bg-zinc-900/90 border border-white/5 rounded-xl px-2.5 py-1.5 leading-snug";
    row.innerHTML = `<span class="font-extrabold text-purple-300">${esc(user)}</span> <span class="text-[10px] text-zinc-500">${esc(ts || "")}</span>: <span class="text-zinc-100">${esc(text)}</span>`;
  }
  box.appendChild(row);
  while (box.children.length > 80) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function sendPartyReaction(emoji) {
  if (!party.active || !party.ws || party.ws.readyState !== WebSocket.OPEN) return;
  party.ws.send(JSON.stringify({ action: "reaction", room: party.room, user: party.user, emoji }));
}

function spawnPartyEmoji(emoji) {
  const layer = document.getElementById("party-reactions-layer");
  if (!layer) return;
  if (layer.children.length > 14) layer.removeChild(layer.firstChild);
  const el = document.createElement("div");
  el.className = "floating-emoji";
  el.textContent = emoji;
  el.style.left = (12 + Math.random() * 76) + "%";
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

function copyQuickPartyLink() {
  const slugPath = state.currentMovie ? `/watch/${state.currentMovie.slug}` : location.pathname;
  const link = `${location.origin}${slugPath}?room=${encodeURIComponent(party.room)}`;
  navigator.clipboard?.writeText(link).then(() => showToast(`📋 Đã copy link phòng ${party.room}! Gửi cho bạn bè để gọi video & xem chung.`));
}

function leaveQuickWatchParty(silent = false) {
  party.active = false;
  clearInterval(party.pingTimer);
  clearInterval(party.heartbeatTimer);
  clearTimeout(party.reconnectTimer);
  clearTimeout(party.driftResetTimer);

  if (party.ws) { try { party.ws.onclose = null; party.ws.close(); } catch {} party.ws = null; }
  Object.keys(party.peers).forEach(pid => closePeerConnection(pid, true));
  if (party.localStream) {
    party.localStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
    party.localStream = null;
  }
  const lv = document.getElementById("party-local-video");
  if (lv) lv.srcObject = null;

  party.room = "";
  party.isHost = false;
  party.hostOnly = false;
  document.getElementById("watch-stage-grid")?.classList.remove("party-theater-active");
  document.getElementById("party-sidebar")?.classList.add("hidden");
  document.getElementById("quick-party-bar")?.classList.add("hidden");
  const lbl = document.getElementById("watch-party-btn-label");
  if (lbl) lbl.textContent = "Xem Chung (Gọi Video)";
  // Clean ?room=&host=&pass= from browser URL so refreshing NEVER accidentally rejoins!
  try {
    const cleanUrl = new URL(location.href);
    if (cleanUrl.searchParams.has("room") || cleanUrl.searchParams.has("host") || cleanUrl.searchParams.has("pass")) {
      cleanUrl.searchParams.delete("room");
      cleanUrl.searchParams.delete("host");
      cleanUrl.searchParams.delete("pass");
      history.replaceState({}, "", cleanUrl.pathname + (cleanUrl.search || ""));
    }
  } catch {}
  if (!silent) showToast("📞 Đã rời phòng Xem Chung & tắt Camera/Mic");
}

// ==================== CAROUSEL ARROWS, LIGHTS-OFF, STAR RATING & VIRAL SHARE ====================
function scrollCarousel(rowId, dir = 1) {
  const el = document.getElementById(rowId);
  if (!el) return;
  const delta = Math.max(320, Math.floor(el.clientWidth * 0.78));
  el.scrollBy({ left: dir * delta, behavior: "smooth" });
}

function toggleLightsOff(force) {
  const next = typeof force === "boolean" ? force : !document.body.classList.contains("lights-off");
  document.body.classList.toggle("lights-off", next);
  const btn = document.getElementById("player-lights-btn");
  if (btn) {
    btn.innerHTML = next
      ? `<i class="fa-solid fa-sun mr-1 text-amber-300"></i><span>Bật Đèn</span>`
      : `<i class="fa-solid fa-moon mr-1 text-amber-300"></i><span>Tắt Đèn</span>`;
  }
}

function syncModalBodyLock() {
  const anyOpen = ["auth-modal", "profile-form-modal", "detail-modal", "party-modal", "donate-modal", "cast-modal"].some(
    id => !document.getElementById(id)?.classList.contains("hidden")
  );
  document.body.classList.toggle("modal-open", anyOpen);
}

function getStoredRating(slug) {
  try {
    const map = JSON.parse(localStorage.getItem("vnpf_ratings") || "{}");
    return Number(map[slug] || 0);
  } catch { return 0; }
}

function renderStarRating(containerId, slug, labelId = "") {
  const el = document.getElementById(containerId);
  if (!el || !slug) return;
  const mine = getStoredRating(slug);
  const baseScore = mine ? ((4.8 * 24 + mine) / 25).toFixed(1) : "4.8";
  el.innerHTML = [1, 2, 3, 4, 5].map(n => `
    <button type="button" onclick="rateMovie('${esc(slug)}', ${n})" aria-label="Đánh giá ${n} sao" class="star-btn ${n <= (mine || 5) ? "text-amber-400" : "text-zinc-600"}">
      <i class="${n <= (mine || 5) ? "fa-solid" : "fa-regular"} fa-star"></i>
    </button>
  `).join("");
  if (labelId) {
    const lbl = document.getElementById(labelId);
    if (lbl) lbl.textContent = mine ? `${baseScore}/5 (Bạn chọn ${mine}★)` : `${baseScore}/5`;
  }
}

function rateMovie(slug, stars) {
  try {
    const map = JSON.parse(localStorage.getItem("vnpf_ratings") || "{}");
    map[slug] = stars;
    localStorage.setItem("vnpf_ratings", JSON.stringify(map));
  } catch {}
  renderStarRating("watch-star-rating", slug, "watch-rating-label");
  renderStarRating("dm-star-rating", slug);
  showToast(`⭐ Cảm ơn bạn đã đánh giá ${stars}/5 sao!`);
}

function shareCurrentMovie(platform) {
  const m = state.currentMovie;
  const shareUrl = m ? `${location.origin}/watch/${m.slug}` : location.href;
  const shareText = m
    ? `Đang xem "${m.title}" Full HD siêu mượt trên VNPunchFlix — Vào xem chung nhé!`
    : "Xem phim Full HD & Watch Party miễn phí trên VNPunchFlix!";
  if (platform === "copy") {
    navigator.clipboard?.writeText(shareUrl).then(() => showToast("📋 Đã sao chép link phim (có sẵn ảnh poster xem trước)!"));
    return;
  }
  if (platform === "facebook") {
    window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`, "_blank", "noopener,noreferrer,width=640,height=520");
    return;
  }
  if (platform === "telegram") {
    window.open(`https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareText)}`, "_blank", "noopener,noreferrer");
    return;
  }
  if (platform === "zalo") {
    navigator.clipboard?.writeText(`${shareText}\n${shareUrl}`).catch(() => {});
    window.open(`https://zalo.me/share?url=${encodeURIComponent(shareUrl)}`, "_blank", "noopener,noreferrer");
    showToast("💬 Đã mở Zalo & sao chép link phim!");
  }
}

// ==================== CLEAN MONETIZATION (NATIVE ADS + ANONYMOUS USDT / SEPAY VIETQR) ====================
const monetizationState = {
  config: {
    ads_enabled: true,
    donate_enabled: true,
    donate_sepay_prefix: "VNP",
    donate_sepay_alias: "Quỹ Server VNPunchFlix (Ẩn Danh)"
  },
  tab: "usdt",
  usdtNet: "trc20",
  sepayAmount: 50000,
  sepayCode: "VNP" + Math.random().toString(36).slice(2, 7).toUpperCase()
};

function applyMonetizationConfig(mon) {
  if (!mon || typeof mon !== "object") return;
  monetizationState.config = { ...monetizationState.config, ...mon };
  const c = monetizationState.config;

  // Toggle Donate triggers (keep hidden on <640px mobile so brand logo NEVER clips!)
  const donEn = c.donate_enabled !== false;
  const navDon = document.getElementById("nav-donate-btn");
  if (navDon) {
    navDon.classList.add("hidden");
    navDon.classList.toggle("sm:flex", donEn);
  }
  if (c.donate_title) {
    const t = document.getElementById("donate-modal-title");
    if (t) t.textContent = c.donate_title;
  }
  if (c.donate_note) {
    const n = document.getElementById("donate-modal-note");
    if (n) n.textContent = c.donate_note;
  }

  // Toggle & hydrate Non-Intrusive Native Sponsor Slots
  const adsEn = c.ads_enabled !== false;
  const watchSlot = document.getElementById("watch-sponsor-slot");
  const homeSlot = document.getElementById("home-sponsor-slot");
  if (watchSlot) {
    watchSlot.classList.toggle("hidden", !adsEn);
    const titleEl = document.getElementById("watch-ads-title");
    const descEl = document.getElementById("watch-ads-desc");
    const ctaEl = document.getElementById("watch-ads-cta");
    const imgWrap = document.getElementById("watch-ads-img-wrap");
    const imgEl = document.getElementById("watch-ads-img");
    const bodyEl = document.getElementById("watch-ads-native-body");
    if (titleEl && c.ads_banner_title) titleEl.textContent = c.ads_banner_title;
    if (descEl && c.ads_banner_desc) descEl.textContent = c.ads_banner_desc;
    const adUrl = c.ads_banner_url || c.ads_direct_link || "";
    if (ctaEl) {
      ctaEl.textContent = c.ads_banner_cta || (adUrl ? "Xem Ưu Đãi ↗" : "Ủng Hộ / Tài Trợ");
      ctaEl.href = adUrl || "#donate";
    }
    if (c.ads_banner_img && imgWrap && imgEl && bodyEl) {
      imgEl.src = c.ads_banner_img;
      imgWrap.href = adUrl || "#donate";
      imgWrap.classList.remove("hidden");
      bodyEl.classList.add("hidden");
    } else if (imgWrap && bodyEl) {
      imgWrap.classList.add("hidden");
      bodyEl.classList.remove("hidden");
    }
  }
  if (homeSlot) {
    homeSlot.classList.toggle("hidden", !adsEn);
    const hTitle = document.getElementById("home-ads-title");
    const hDesc = document.getElementById("home-ads-desc");
    const hCta = document.getElementById("home-ads-cta-link");
    if (hTitle && c.ads_infeed_title) hTitle.textContent = c.ads_infeed_title;
    if (hDesc && c.ads_infeed_desc) hDesc.textContent = c.ads_infeed_desc;
    const infeedUrl = c.ads_infeed_url || c.ads_banner_url || c.ads_direct_link || "";
    if (hCta) {
      if (infeedUrl) {
        hCta.href = infeedUrl;
        hCta.classList.remove("hidden");
      } else {
        hCta.classList.add("hidden");
      }
    }
  }

  // Refresh modal contents if already open
  if (!document.getElementById("donate-modal")?.classList.contains("hidden")) {
    renderUsdtPanel();
    refreshSepayQr();
  }
}

function handleWatchAdsClick(e) {
  const c = monetizationState.config;
  const adUrl = c.ads_banner_url || c.ads_direct_link || "";
  if (!adUrl) {
    e.preventDefault();
    openDonateModal();
  }
}

function openDonateModal(initialTab = "usdt") {
  document.getElementById("donate-modal")?.classList.remove("hidden");
  document.body.classList.add("modal-open");
  switchDonateTab(initialTab);
  renderUsdtPanel();
  refreshSepayQr();
}

function closeDonateModal() {
  document.getElementById("donate-modal")?.classList.add("hidden");
  syncModalBodyLock();
}

function switchDonateTab(tab) {
  monetizationState.tab = tab;
  document.getElementById("don-panel-usdt")?.classList.toggle("hidden", tab !== "usdt");
  document.getElementById("don-panel-sepay")?.classList.toggle("hidden", tab !== "sepay");
  const uBtn = document.getElementById("don-tab-usdt");
  const sBtn = document.getElementById("don-tab-sepay");
  if (uBtn) uBtn.className = tab === "usdt" ? "flex-1 py-2 rounded-lg bg-emerald-600 text-white text-xs font-extrabold" : "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold";
  if (sBtn) sBtn.className = tab === "sepay" ? "flex-1 py-2 rounded-lg bg-amber-500 text-black text-xs font-extrabold" : "flex-1 py-2 rounded-lg text-zinc-400 text-xs font-extrabold";
  if (tab === "usdt") renderUsdtPanel();
  else refreshSepayQr();
}

function selectUsdtNetwork(net) {
  monetizationState.usdtNet = net;
  document.querySelectorAll(".usdt-net-btn").forEach(btn => {
    const active = btn.dataset.net === net;
    btn.className = active
      ? "usdt-net-btn py-2 rounded-xl bg-emerald-600/25 border border-emerald-400 text-emerald-200 text-xs font-extrabold"
      : "usdt-net-btn py-2 rounded-xl bg-zinc-900 border border-white/10 text-zinc-300 text-xs font-extrabold";
  });
  renderUsdtPanel();
}

function renderUsdtPanel() {
  const c = monetizationState.config;
  const net = monetizationState.usdtNet;
  const addrMap = { trc20: c.donate_usdt_trc20, bep20: c.donate_usdt_bep20, ton: c.donate_usdt_ton };
  const labelMap = { trc20: "TRC20 (Tron)", bep20: "BEP20 (BNB Smart Chain)", ton: "TON (Telegram)" };
  const addr = String(addrMap[net] || "").trim();
  const ready = document.getElementById("don-usdt-ready");
  const empty = document.getElementById("don-usdt-empty");
  if (!ready || !empty) return;
  if (!addr) {
    ready.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");
  ready.classList.remove("hidden");
  document.getElementById("don-usdt-net-label").textContent = labelMap[net] || net.toUpperCase();
  document.getElementById("don-usdt-net-warn").textContent = labelMap[net] || net.toUpperCase();
  document.getElementById("don-usdt-addr").textContent = addr;
  document.getElementById("don-usdt-qr").src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=6&data=${encodeURIComponent(addr)}`;
}

function setSepayAmount(amt) {
  monetizationState.sepayAmount = amt;
  const inp = document.getElementById("don-sepay-custom-amt");
  if (inp) inp.value = String(amt);
  document.querySelectorAll(".sepay-amt-btn").forEach(btn => {
    const val = parseInt(btn.textContent, 10) * 1000;
    const active = val === amt;
    btn.className = active
      ? "sepay-amt-btn py-2 rounded-xl bg-amber-500/25 border border-amber-400 text-xs font-extrabold text-amber-200"
      : "sepay-amt-btn py-2 rounded-xl bg-zinc-900 hover:bg-amber-500/20 border border-white/10 text-xs font-extrabold text-zinc-200";
  });
  refreshSepayQr();
}

function regenerateSepayCode() {
  const prefix = (monetizationState.config.donate_sepay_prefix || "VNP").replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "VNP";
  monetizationState.sepayCode = prefix + Math.random().toString(36).slice(2, 7).toUpperCase();
  refreshSepayQr();
}

function refreshSepayQr() {
  const c = monetizationState.config;
  const bank = String(c.donate_sepay_bank || "").trim();
  const acc = String(c.donate_sepay_acc || "").trim();
  const ready = document.getElementById("don-sepay-ready");
  const empty = document.getElementById("don-sepay-empty");
  if (!ready || !empty) return;
  if (!bank || !acc) {
    ready.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");
  ready.classList.remove("hidden");
  const amtInput = parseInt(document.getElementById("don-sepay-custom-amt")?.value || "50000", 10);
  const amt = Number.isFinite(amtInput) && amtInput >= 10000 ? amtInput : 50000;
  monetizationState.sepayAmount = amt;
  const prefix = (c.donate_sepay_prefix || "VNP").replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "VNP";
  if (!monetizationState.sepayCode.startsWith(prefix)) {
    monetizationState.sepayCode = prefix + Math.random().toString(36).slice(2, 7).toUpperCase();
  }
  const des = monetizationState.sepayCode;
  document.getElementById("don-sepay-alias").textContent = c.donate_sepay_alias || "Quỹ Server VNPunchFlix (Ẩn Danh)";
  document.getElementById("don-sepay-bank-acc").textContent = `${bank} · ${acc}`;
  document.getElementById("don-sepay-des").textContent = des;
  document.getElementById("don-sepay-qr").src =
    `https://qr.sepay.vn/img?acc=${encodeURIComponent(acc)}&bank=${encodeURIComponent(bank)}&amount=${amt}&des=${encodeURIComponent(des)}&template=compact`;
}

function copyDonateValue(kind) {
  let val = "";
  let label = "";
  if (kind === "usdt") {
    val = document.getElementById("don-usdt-addr")?.textContent || "";
    label = "địa chỉ ví USDT";
  } else if (kind === "sepay_acc") {
    val = monetizationState.config.donate_sepay_acc || "";
    label = "số tài khoản SePay";
  } else if (kind === "sepay_des") {
    val = monetizationState.sepayCode || "";
    label = "nội dung chuyển khoản ẩn danh";
  }
  if (!val) return;
  navigator.clipboard?.writeText(val).then(() => showToast(`✅ Đã sao chép ${label}! Cảm ơn bạn đã ủng hộ rạp phim.`));
}

// ==================== REAL-TIME MASTER HUB SYNC (EDGE-CACHED 60s · 5-MIN CLIENT POLL) ====================
let lastGlobalBannerKey = "";
function dismissGlobalBanner() {
  document.getElementById("global-sync-banner")?.classList.add("hidden");
  if (lastGlobalBannerKey) {
    try { sessionStorage.setItem("vnpf_dismissed_banner", lastGlobalBannerKey); } catch {}
  }
}

async function syncUnifiedLiveConfig() {
  try {
    // Uses Cloudflare Edge Cache (60s s-maxage) so 50,000+ CCU hit Edge RAM instead of VPS!
    const r = await fetch("/api/hub/live-config");
    if (!r.ok) return;
    const d = await r.json();
    const cfg = d && d.config;
    if (!cfg) return;
    if (cfg.monetization) applyMonetizationConfig(cfg.monetization);

    const banner = document.getElementById("global-sync-banner");
    const txt = document.getElementById("global-sync-text");
    if (!banner || !txt) return;
    if (cfg.maintenance_mode) {
      txt.textContent = "🛠️ HỆ THỐNG ĐANG BẢO TRÌ NÂNG CẤP — " + (cfg.global_announcement || "Vui lòng quay lại sau ít phút.");
      banner.classList.remove("hidden");
      return;
    }
    const msg = String(cfg.global_announcement || "").trim();
    const active = Boolean(cfg.announcement_active && msg);
    const key = active ? (msg + "|" + (cfg.updated_at || "")) : "";
    const dismissed = (() => { try { return sessionStorage.getItem("vnpf_dismissed_banner") || ""; } catch { return ""; } })();
    if (active && key !== dismissed && key !== lastGlobalBannerKey) {
      lastGlobalBannerKey = key;
      txt.textContent = msg;
      banner.classList.remove("hidden");
    } else if (!active || key === dismissed) {
      lastGlobalBannerKey = key;
      banner.classList.add("hidden");
    }
  } catch {}
}

// Back-to-Top button visibility listener (passive for 60 FPS scroll)
window.addEventListener("scroll", () => {
  const b = document.getElementById("back-to-top-btn");
  if (b) b.classList.toggle("visible", window.scrollY > 480);
}, { passive: true });

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncUnifiedLiveConfig();
});

// ==================== UNIVERSAL SMART TV CAST ENGINE (WIFI CHROMECAST + AIRPLAY 2 + WEB BLUETOOTH + 100% TV CODE/QR) ====================
const tvCast = {
  tab: "tvcode",
  gcastReady: false,
  airplayAvailable: false,
  pairedCode: "",
  ws: null,
  pingTimer: null,
  pingSentAt: 0,
  lastPingMs: null,
  lastTvStatus: null
};

window.__onGCastApiAvailable = function (isAvailable) {
  tvCast.gcastReady = Boolean(isAvailable && window.cast && window.cast.framework && window.chrome && window.chrome.cast);
  if (tvCast.gcastReady) {
    try {
      const ctx = cast.framework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
        autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
      });
    } catch {}
  }
  const el = document.getElementById("cast-gcast-status");
  if (el && tvCast.gcastReady) {
    el.textContent = "✅ Sẵn sàng Google Cast (Chromecast · Android TV · Google TV cùng WiFi)";
  }
};

function fmtSecClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

function openCastModal(initialTab) {
  document.getElementById("cast-modal")?.classList.remove("hidden");
  document.body.classList.add("modal-open");
  const targetTab = initialTab || (tvCast.pairedCode ? "tvcode" : "tvcode");
  switchCastTab(targetTab);
  refreshCastRemoteButtonLabel();
  updateDirectCastBadges();
}

function closeCastModal() {
  document.getElementById("cast-modal")?.classList.add("hidden");
  syncModalBodyLock();
}

function switchCastTab(tab) {
  tvCast.tab = tab;
  ["tvcode", "apk", "wifi", "bt", "diag"].forEach(t => {
    document.getElementById("cast-panel-" + t)?.classList.toggle("hidden", t !== tab);
    const btn = document.getElementById("cast-tab-" + t);
    if (btn) {
      const extraCol = t === "diag" ? " col-span-2 sm:col-span-1" : "";
      const activeColor = t === "apk" ? "bg-emerald-600 text-white" : "bg-sky-600 text-white";
      const idleColor = t === "apk" ? "text-emerald-300 hover:text-white" : "text-zinc-400 hover:text-white";
      btn.className = "py-2 px-2 rounded-lg text-[11px] font-extrabold " + (t === tab ? activeColor : idleColor) + extraCol;
    }
  });
  if (tab === "apk") syncTvDownloaderCodeUi();
  if (tab === "diag") runCastDiagnostics();
}

function copyTextWithToast(text, msg) {
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast(msg || "Đã copy!", "success")).catch(() => showToast(text, "info"));
  } else {
    showToast(text, "info");
  }
}

const DEFAULT_TV_DOWNLOADER_CODE = "2385583";

function syncTvDownloaderCodeUi() {
  const code = String(window.VNPF_DOWNLOADER_CODE || state.hubConfig?.tv_downloader_code || DEFAULT_TV_DOWNLOADER_CODE).replace(/[^0-9]/g, "");
  const box = document.getElementById("tv-apk-code-box");
  const codeEl = document.getElementById("tv-apk-downloader-code");
  if (code && box && codeEl) {
    codeEl.textContent = code;
    box.classList.remove("hidden");
  }
}

function refreshCastRemoteButtonLabel() {
  const btn = document.getElementById("remote-cast-current-btn");
  if (!btn) return;
  if (state.currentMovie) {
    const ep = state.currentEpisodes[state.currentEpIndex];
    btn.textContent = `🚀 Chiếu "${state.currentMovie.title}"${ep?.title ? " (" + ep.title + ")" : ""} Lên TV Ngay`;
    btn.disabled = false;
  } else {
    btn.textContent = "💡 Mở bất kỳ bộ phim nào trên web rồi bấm nút này để chiếu lên TV";
  }
}

function updateDirectCastBadges() {
  const vid = document.getElementById("watch-video");
  const hasAirPlay = Boolean(vid && typeof vid.webkitShowPlaybackTargetPicker === "function");
  const airEl = document.getElementById("cast-airplay-status");
  if (airEl) {
    airEl.textContent = hasAirPlay
      ? "✅ Trình duyệt Safari hỗ trợ Apple AirPlay 2 trực tiếp (Apple TV · Samsung · LG · Sony)"
      : "Dành cho Safari trên iPhone / iPad / Mac (trên Chrome/Android hãy dùng Google Cast hoặc Mã TV)";
  }
  const gcEl = document.getElementById("cast-gcast-status");
  const hasRemoteApi = Boolean(vid && vid.remote && typeof vid.remote.prompt === "function");
  if (gcEl) {
    if (tvCast.gcastReady) {
      gcEl.textContent = "✅ Google Cast SDK đã sẵn sàng — bấm để chọn Chromecast / Android TV cùng WiFi";
    } else if (hasRemoteApi) {
      gcEl.textContent = "✅ Hỗ trợ W3C Remote Playback — bấm để tìm TV Chromecast / Android TV cùng WiFi";
    } else {
      gcEl.textContent = "Dùng Chrome / Edge cùng mạng WiFi với Chromecast · Android TV (hoặc dùng Mã TV 100%)";
    }
  }
}

// --- Protocol 1: Universal Smart TV Pairing by 6-char Code / QR (/tv) ---
function connectPairedTvForm(e) {
  e.preventDefault();
  const raw = document.getElementById("cast-tv-code-input")?.value || "";
  const code = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  if (code.length < 4) return showToast("⚠️ Vui lòng nhập mã TV hợp lệ (VD: TV4829)");
  connectPairedTv(code, true);
}

function connectPairedTv(code, autoCastIfWatching = false) {
  const cleanCode = String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  if (!cleanCode) return;
  disconnectPairedTv(true);
  tvCast.pairedCode = cleanCode;
  try { sessionStorage.setItem("vnpf_paired_tv", cleanCode); } catch {}

  const wsProto = location.protocol === "https:" ? "wss:" : "ws:";
  const myName = state.activeProfile?.name || "Điều Khiển Điện Thoại";
  const ws = new WebSocket(`${wsProto}//${location.host}/ws/party?room=${encodeURIComponent(cleanCode)}&user=${encodeURIComponent(myName)}&host=0`);
  tvCast.ws = ws;

  ws.onopen = () => {
    document.getElementById("tv-paired-bar")?.classList.remove("hidden");
    const barCode = document.getElementById("tv-bar-code");
    if (barCode) barCode.textContent = cleanCode;
    const remCode = document.getElementById("remote-tv-code");
    if (remCode) remCode.textContent = cleanCode;
    document.getElementById("cast-tvcode-connect-box")?.classList.add("hidden");
    document.getElementById("cast-tv-remote-panel")?.classList.remove("hidden");
    refreshCastRemoteButtonLabel();
    showToast(`📺 Đã kết nối Smart TV ${cleanCode}!`);

    // Measure live ping
    tvCast.pingSentAt = Date.now();
    ws.send(JSON.stringify({ action: "ping", t: tvCast.pingSentAt }));
    tvCast.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        tvCast.pingSentAt = Date.now();
        ws.send(JSON.stringify({ action: "ping", t: tvCast.pingSentAt }));
      }
    }, 8000);

    if (autoCastIfWatching && state.currentMovie) {
      setTimeout(() => castCurrentMovieToPairedTv(), 250);
    }
  };

  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "pong" && msg.t) {
      tvCast.lastPingMs = Math.max(1, Date.now() - Number(msg.t));
      const pEl = document.getElementById("remote-tv-ping");
      if (pEl) pEl.textContent = `${tvCast.lastPingMs} ms`;
    } else if (msg.type === "tv_status") {
      tvCast.lastTvStatus = msg;
      const nowTxt = msg.title
        ? `${msg.playing ? "▶️" : "⏸️"} ${msg.title}${msg.ep_name ? " · " + msg.ep_name : ""} (${fmtSecClock(msg.time)}${msg.duration > 0 ? " / " + fmtSecClock(msg.duration) : ""}) · ${msg.muted ? "🔇" : "🔊" + Math.round((msg.volume ?? 1) * 100) + "%"}`
        : `✅ ${msg.tv_name || "Smart TV"} đang chờ nhận phim`;
      const npEl = document.getElementById("remote-tv-nowplaying");
      const barSt = document.getElementById("tv-bar-status");
      if (npEl) npEl.textContent = nowTxt;
      if (barSt) barSt.textContent = nowTxt;
    }
  };

  ws.onclose = () => {
    clearInterval(tvCast.pingTimer);
  };
}

function disconnectPairedTv(silent = false) {
  clearInterval(tvCast.pingTimer);
  if (tvCast.ws) { try { tvCast.ws.onclose = null; tvCast.ws.close(); } catch {} tvCast.ws = null; }
  tvCast.pairedCode = "";
  tvCast.lastTvStatus = null;
  try { sessionStorage.removeItem("vnpf_paired_tv"); } catch {}
  document.getElementById("tv-paired-bar")?.classList.add("hidden");
  document.getElementById("cast-tvcode-connect-box")?.classList.remove("hidden");
  document.getElementById("cast-tv-remote-panel")?.classList.add("hidden");
  if (!silent) showToast("📺 Đã ngắt kết nối với Smart TV");
}

function castCurrentMovieToPairedTv() {
  if (!tvCast.pairedCode || !tvCast.ws || tvCast.ws.readyState !== WebSocket.OPEN) {
    return showToast("⚠️ Chưa kết nối với mã Smart TV nào!");
  }
  if (!state.currentMovie) {
    return showToast("💡 Hãy chọn mở một bộ phim trước rồi bấm Chiếu Lên TV!");
  }
  const ep = state.currentEpisodes[state.currentEpIndex] || {};
  const vid = document.getElementById("watch-video");
  const curSec = vid ? Number(vid.currentTime || 0) : 0;
  tvCast.ws.send(JSON.stringify({
    action: "tv_cast",
    room: tvCast.pairedCode,
    slug: state.currentMovie.slug || "",
    source: state.currentMovie.source || "kkphim",
    title: state.currentMovie.title || "",
    poster: state.currentMovie.poster || "",
    ep_idx: state.currentEpIndex || 0,
    server_idx: state.activeServerIdx || 0,
    ep_name: ep.title || `Tập ${(state.currentEpIndex || 0) + 1}`,
    video_url: ep.videoUrl || "",
    embed_url: ep.embedUrl || "",
    time: curSec,
    rate: vid ? Number(vid.playbackRate || 1) : 1
  }));
  // Pause local video so audio plays only on the TV
  if (vid && !vid.paused) vid.pause();
  showToast(`📺 Đã gửi "${state.currentMovie.title}" lên TV ${tvCast.pairedCode}!`);
}

function sendTvRemoteCmd(cmd, value) {
  if (!tvCast.pairedCode || !tvCast.ws || tvCast.ws.readyState !== WebSocket.OPEN) {
    return showToast("⚠️ Chưa kết nối Smart TV!");
  }
  tvCast.ws.send(JSON.stringify({ action: "tv_cmd", room: tvCast.pairedCode, cmd, value }));
}

// --- Protocol 2: Direct WiFi Cast (Google Cast SDK + W3C Remote Playback + Apple AirPlay 2 + DLNA .m3u8) ---
async function castViaGoogleCast() {
  const ep = state.currentEpisodes[state.currentEpIndex];
  const vid = document.getElementById("watch-video");

  if (tvCast.gcastReady && window.cast && window.cast.framework) {
    try {
      const ctx = cast.framework.CastContext.getInstance();
      await ctx.requestSession();
      const session = ctx.getCurrentSession();
      if (session && ep && ep.videoUrl) {
        const isHls = /\.m3u8(\?|$)/i.test(ep.videoUrl);
        const mediaInfo = new chrome.cast.media.MediaInfo(ep.videoUrl, isHls ? "application/x-mpegurl" : "video/mp4");
        mediaInfo.metadata = new chrome.cast.media.GenericMediaMetadata();
        mediaInfo.metadata.title = `${state.currentMovie?.title || "VNPunchFlix"}${ep.title ? " — " + ep.title : ""}`;
        if (state.currentMovie?.poster) {
          mediaInfo.metadata.images = [new chrome.cast.Image(fixSafePoster(state.currentMovie.poster))];
        }
        const req = new chrome.cast.media.LoadRequest(mediaInfo);
        req.currentTime = vid ? Number(vid.currentTime || 0) : 0;
        await session.loadMedia(req);
        if (vid && !vid.paused) vid.pause();
        showToast("📡 Đã chiếu phim qua Google Cast lên TV!");
        return;
      }
      showToast("✅ Đã nối Chromecast! Hãy mở phim để phát lên TV.");
      return;
    } catch (err) {
      const msg = String(err || "");
      if (!/cancel/i.test(msg)) {
        showToast("⚠️ Không tìm thấy Chromecast cùng WiFi — đang thử Remote Playback...");
      } else {
        return;
      }
    }
  }

  // Fallback to W3C Remote Playback API (Chrome/Edge/Android native cast dialog)
  if (vid && vid.remote && typeof vid.remote.prompt === "function") {
    try {
      await vid.remote.prompt();
      showToast("📡 Đã mở trình chọn TV WiFi của trình duyệt!");
      return;
    } catch (e) {
      showToast("💡 Không tìm thấy Chromecast/Android TV cùng WiFi. Hãy dùng tab '📺 Mã TV (100%)' cho mọi dòng TV!");
      return;
    }
  }

  showToast("💡 Trình duyệt này không có sẵn Chromecast. Hãy chuyển sang tab '📺 Mã TV (100%)' để chiếu mọi Smart TV!");
  switchCastTab("tvcode");
}

function castViaAirPlay() {
  const vid = document.getElementById("watch-video");
  if (vid && typeof vid.webkitShowPlaybackTargetPicker === "function") {
    try {
      vid.webkitShowPlaybackTargetPicker();
      showToast("🍎 Đang mở danh sách Apple TV / TV AirPlay 2...");
      return;
    } catch {}
  }
  showToast("🍎 AirPlay 2 chỉ hoạt động trên Safari (iPhone / iPad / Mac). Trên thiết bị khác, hãy dùng tab '📺 Mã TV (100%)'!");
}

function copyCurrentStreamM3u8() {
  const ep = state.currentEpisodes[state.currentEpIndex];
  const url = ep?.videoUrl || ep?.embedUrl || "";
  if (!url) return showToast("⚠️ Hãy mở một bộ phim trước khi copy luồng video (.m3u8)!");
  navigator.clipboard?.writeText(url).then(() => {
    showToast("📋 Đã sao chép link video trực tiếp! Dán vào Web Video Caster / VLC TV / DLNA để chiếu.");
  });
}

// --- Protocol 3: Real Web Bluetooth TV / Soundbar Scanner ---
function classifyBtBrand(name) {
  const n = String(name || "").toLowerCase();
  if (/samsung|qled|crystal|tizen|hw-q|hw-s/.test(n)) return { brand: "Samsung Smart TV / Soundbar", tip: "Dùng Mã TV (/tv), AirPlay 2 (iPhone) hoặc Smart View (Android)." };
  if (/lg|webos|oled|nanocell/.test(n)) return { brand: "LG Smart TV (webOS)", tip: "Dùng Mã TV (/tv) trên trình duyệt LG hoặc AirPlay 2." };
  if (/sony|bravia/.test(n)) return { brand: "Sony Bravia (Android/Google TV)", tip: "Hỗ trợ đồng thời Google Cast WiFi, AirPlay 2 và Mã TV (/tv)." };
  if (/tcl|xiaomi|mi tv|casper|hisense|philips|sharp|coocaa|chromecast/.test(n)) return { brand: "Android / Google TV", tip: "Dùng Google Cast (tab WiFi) hoặc Mã TV (/tv) cực mượt." };
  if (/apple|homepod|airpods/.test(n)) return { brand: "Hệ sinh thái Apple", tip: "Dùng Apple AirPlay 2 (Safari) hoặc Mã TV (/tv)." };
  return { brand: "Thiết bị TV / Loa Bluetooth", tip: "Đã nhận diện qua Bluetooth! Để chiếu hình Full HD/4K lên màn hình TV, hãy bấm nút tab Mã TV (/tv) hoặc WiFi Cast." };
}

async function scanBluetoothTvDevices() {
  const resBox = document.getElementById("cast-bt-result");
  if (!navigator.bluetooth || typeof navigator.bluetooth.requestDevice !== "function") {
    if (resBox) {
      resBox.classList.remove("hidden");
      resBox.innerHTML = `
        <div class="font-extrabold text-amber-300">⚠️ Trình duyệt hiện tại không hỗ trợ Web Bluetooth API</div>
        <p class="text-zinc-400">Web Bluetooth hoạt động trên <strong>Chrome / Edge (Android, Windows, macOS)</strong>. Safari iOS không cấp quyền Web Bluetooth cho web — hãy dùng <strong>AirPlay 2</strong> hoặc <strong>📺 Mã TV (/tv)</strong>!</p>
        <button type="button" onclick="switchCastTab('tvcode')" class="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-extrabold">Chuyển sang 📺 Mã TV (100% TV) →</button>
      `;
    }
    return;
  }
  try {
    const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
    const info = classifyBtBrand(dev.name);
    if (resBox) {
      resBox.classList.remove("hidden");
      resBox.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="font-extrabold text-emerald-300">✅ Đã tìm thấy qua Bluetooth: ${esc(dev.name || "Thiết bị Bluetooth không tên")}</span>
          <span class="text-[10px] font-mono text-zinc-500">${esc((dev.id || "").slice(0, 12))}</span>
        </div>
        <div class="text-zinc-200 font-bold">Nhận diện: ${esc(info.brand)}</div>
        <p class="text-zinc-400">${esc(info.tip)}</p>
        <div class="flex flex-wrap gap-2 pt-1">
          <button type="button" onclick="switchCastTab('tvcode')" class="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-extrabold">📺 Chiếu Bằng Mã TV</button>
          <button type="button" onclick="switchCastTab('wifi')" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold">📡 Chiếu WiFi Cast</button>
        </div>
      `;
    }
    showToast(`🔵 Đã phát hiện ${dev.name || "thiết bị Bluetooth"}!`);
  } catch (err) {
    if (resBox) {
      resBox.classList.remove("hidden");
      const cancelled = /cancel|NotFoundError/i.test(String(err));
      resBox.innerHTML = `
        <div class="font-bold text-zinc-300">${cancelled ? "ℹ️ Bạn đã đóng hộp chọn Bluetooth (hoặc chưa bật Bluetooth trên máy)." : "⚠️ Không quét được Bluetooth: " + esc(err?.message || err)}</div>
        <p class="text-zinc-400">Để chiếu phim lên mọi Smart TV ổn định nhất, hãy dùng <button type="button" onclick="switchCastTab('tvcode')" class="text-sky-400 underline font-bold">📺 Mã TV / QR (/tv)</button>.</p>
      `;
    }
  }
}

// --- Protocol 4: Live Automated 7-Point Compatibility Diagnostics ---
async function runCastDiagnostics() {
  const box = document.getElementById("cast-diag-list");
  if (!box) return;
  box.innerHTML = `<div class="p-3 rounded-xl bg-zinc-900 text-zinc-400 animate-pulse">🔍 Đang kiểm thử trực tiếp 7 chuẩn chiếu TV &amp; đo độ trễ WebSocket...</div>`;

  const vid = document.getElementById("watch-video");
  const hasRemoteApi = Boolean(vid && vid.remote && typeof vid.remote.prompt === "function");
  const hasAirPlay = Boolean(vid && typeof vid.webkitShowPlaybackTargetPicker === "function");
  const hasPresentation = Boolean(navigator.presentation);
  const hasBt = Boolean(navigator.bluetooth && typeof navigator.bluetooth.requestDevice === "function");
  let btRadioAvailable = false;
  if (hasBt && typeof navigator.bluetooth.getAvailability === "function") {
    try { btRadioAvailable = await navigator.bluetooth.getAvailability(); } catch {}
  }
  const hasHls = Boolean(window.Hls && window.Hls.isSupported()) || Boolean(vid && vid.canPlayType("application/vnd.apple.mpegurl"));

  // Live WebSocket round-trip ping test to /ws/party
  let wsOk = false;
  let wsMs = 0;
  try {
    const t0 = performance.now();
    await new Promise((resolve, reject) => {
      const wsProto = location.protocol === "https:" ? "wss:" : "ws:";
      const testWs = new WebSocket(`${wsProto}//${location.host}/ws/party?room=DIAG${Math.floor(Math.random()*9000+1000)}&user=DiagCheck&host=0`);
      const timer = setTimeout(() => { try { testWs.close(); } catch {} reject(new Error("timeout")); }, 5000);
      testWs.onopen = () => testWs.send(JSON.stringify({ action: "ping", t: Date.now() }));
      testWs.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data);
          if (d.type === "pong" || d.type === "welcome") {
            wsMs = Math.max(1, Math.round(performance.now() - t0));
            wsOk = true;
            clearTimeout(timer);
            testWs.close();
            resolve();
          }
        } catch {}
      };
      testWs.onerror = () => { clearTimeout(timer); reject(new Error("ws error")); };
    });
  } catch {}

  const rows = [
    {
      name: "1. Chiếu Mọi Smart TV bằng Mã / QR (/tv)",
      ok: wsOk,
      badge: wsOk ? `SẴN SÀNG · ${wsMs}ms` : "LỖI KẾT NỐI",
      desc: "Hoạt động 100% trên Samsung Tizen, LG webOS, Sony, TCL, Xiaomi, Casper, Apple TV, TV Box — kể cả khác mạng WiFi/4G."
    },
    {
      name: "2. Google Cast SDK (Chromecast / Android TV)",
      ok: tvCast.gcastReady,
      badge: tvCast.gcastReady ? "SDK ĐÃ NẠP" : "CẦN CHROME / WIFI",
      desc: tvCast.gcastReady ? "Đã nạp sẵn Google Cast Framework không bị CSP chặn." : "Khả dụng tự động trên trình duyệt Google Chrome cùng WiFi với TV Chromecast/Google TV."
    },
    {
      name: "3. W3C Remote Playback API (video.remote)",
      ok: hasRemoteApi,
      badge: hasRemoteApi ? "HỖ TRỢ" : "KHÔNG CÓ",
      desc: hasRemoteApi ? "Trình duyệt hỗ trợ hộp thoại chiếu TV WiFi gốc (Chrome/Edge/Android)." : "Trình duyệt hiện tại không bật Remote Playback — dùng Mã TV (/tv)."
    },
    {
      name: "4. Apple AirPlay 2 (Safari iOS / macOS)",
      ok: hasAirPlay,
      badge: hasAirPlay ? "HỖ TRỢ" : "CHỈ SAFARI APPLE",
      desc: "Thẻ video đã gắn sẵn x-webkit-airplay='allow' cho iPhone, iPad, MacBook."
    },
    {
      name: "5. Web Bluetooth API (Quét TV & Loa Bluetooth)",
      ok: hasBt,
      badge: hasBt ? (btRadioAvailable ? "PHẦN CỨNG BT BẬT" : "API SẴN SÀNG") : "KHÔNG HỖ TRỢ",
      desc: hasBt ? "Quét được TV/Loa Bluetooth lân cận (Chrome/Edge). Video HD vẫn truyền qua WiFi để không lag." : "Trình duyệt không hỗ trợ Web Bluetooth (VD: Safari/Firefox)."
    },
    {
      name: "6. Presentation API (Màn hình không dây)",
      ok: hasPresentation,
      badge: hasPresentation ? "HỖ TRỢ" : "KHÔNG CÓ",
      desc: "Hỗ trợ xuất trình duyệt sang màn hình thứ 2 / Miracast / HDMI không dây."
    },
    {
      name: "7. Trình phát HLS Full HD (.m3u8)",
      ok: hasHls,
      badge: hasHls ? "SẴN SÀNG" : "LỖI",
      desc: "Hỗ trợ phát adaptive bitrate mượt trên cả điện thoại lẫn trình duyệt Smart TV."
    }
  ];

  box.innerHTML = rows.map(r => `
    <div class="p-3 rounded-xl bg-zinc-950 border ${r.ok ? "border-emerald-500/30" : "border-white/10"} flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="font-extrabold text-white">${esc(r.name)}</div>
        <div class="text-[11px] text-zinc-400 mt-0.5">${esc(r.desc)}</div>
      </div>
      <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold whitespace-nowrap shrink-0 ${r.ok ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-800 text-zinc-400"}">${esc(r.badge)}</span>
    </div>
  `).join("");
}

// ==================== BOOT ====================
(async function boot() {
  syncUnifiedLiveConfig();
  // Reduced from 30s -> 300s (5 min) + Edge Cache 60s => 100x+ origin scaling capacity!
  setInterval(syncUnifiedLiveConfig, 300000);
  await initSession();
  const qp = new URLSearchParams(location.search);
  const tvCodeParam = (qp.get("tv") || sessionStorage.getItem("vnpf_paired_tv") || "").trim().toUpperCase();
  if (tvCodeParam && tvCodeParam.length >= 4) {
    connectPairedTv(tvCodeParam, false);
  }
  const inviteRoom = (qp.get("room") || "").trim().toUpperCase();
  if (inviteRoom && !/^\/(?:watch|movie)\//.test(location.pathname)) {
    document.getElementById("view-home").classList.add("hidden");
    document.getElementById("view-watch").classList.remove("hidden");
    await startWatchPartySession(inviteRoom, getDefaultPartyName(), qp.get("host") === "1", "");
    return;
  }
  await renderRoute(location.pathname);
})();
