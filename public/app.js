/**
 * VNPunchFlix Full-Stack Frontend Engine (Ultra-Light, Zero-Framework Overhead)
 * - SWR In-Memory Cache for instant navigation
 * - Multi-Profile (max 4) + Kids Mode (hides 16+/18+)
 * - Real-time Debounced Search (300ms) + Combined Filters
 * - RAM-Safe Hover Trailer Preview (1.5s delay, immediate teardown on leave)
 * - HLS.js Anti-Lag Config (enableWorker, ABR, 30s/60s buffer cap, auto-recover)
 * - Skip Intro (introStart..introEnd), Auto-Save Progress (10s), Auto-Next (5s)
 * - Keyboard Shortcuts (Space, Left/Right 10s, F, M)
 * - Nested Comments + Spoiler Blur + Quick Watch Party Sync
 */

const state = {
  user: null,
  profiles: [],
  activeProfile: null,
  token: localStorage.getItem("vnpf_token") || "",
  movies: [],
  watchlistIds: new Set(),
  historyMap: new Map(),
  currentMovie: null,
  currentEpisodes: [],
  currentEpIndex: 0,
  hls: null,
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
  swrCache: new Map()
};

// ==================== HELPERS & TOAST ====================
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function showToast(msg) {
  const c = document.getElementById("toast-container");
  if (!c) return;
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = msg;
  c.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

async function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers["Authorization"] = "Bearer " + state.token;
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(url, { ...opts, headers, credentials: "same-origin" });
  const data = await res.json().catch(() => ({ ok: false, error: "Invalid JSON" }));
  return { status: res.status, data };
}

// Client-Side SWR Cache (instant stale render + background refresh)
async function swrFetch(url, onUpdate, ttlMs = 45000) {
  const cached = state.swrCache.get(url);
  if (cached) {
    onUpdate(cached.data, true);
    if (Date.now() - cached.ts < ttlMs) return cached.data;
  }
  const { data } = await apiFetch(url);
  if (data && data.ok) {
    state.swrCache.set(url, { data, ts: Date.now() });
    onUpdate(data, false);
  }
  return data;
}

function isKidsActive() {
  return Boolean(state.activeProfile && state.activeProfile.isKids);
}

// ==================== ROUTING & SEO ====================
function navigateTo(path, push = true) {
  cleanupWatchPlayer();
  cleanupHoverPreview();
  if (push && location.pathname !== path) {
    history.pushState({}, "", path);
  }
  renderRoute(path);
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

  document.title = "VNPunchFlix — Nền Tảng Xem Phim Streaming Full HD Chuẩn Netflix";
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
    if (state.user.role === "ADMIN") {
      adminBtn.classList.remove("hidden");
      adminBtn.classList.add("flex");
    } else {
      adminBtn.classList.add("hidden");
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
    adminBtn.classList.add("hidden");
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
  showToast(prof.isKids ? `🧸 Đã bật Chế độ Trẻ em (${prof.name}) — Ẩn toàn bộ phim 16+/18+` : `🎬 Đang xem với hồ sơ: ${prof.name}`);
  navigateTo("/");
}

function openProfileFormModal() {
  if (state.profiles.length >= 4) {
    showToast("⚠️ Mỗi tài khoản tối đa 4 hồ sơ (Profile)!");
    return;
  }
  document.getElementById("pf-name").value = "";
  document.getElementById("pf-avatar").value = "🎬";
  document.getElementById("pf-is-kids").checked = false;
  document.getElementById("profile-form-modal").classList.remove("hidden");
}
function closeProfileFormModal() {
  document.getElementById("profile-form-modal").classList.add("hidden");
}
function pickAvatar(em) {
  document.getElementById("pf-avatar").value = em;
  showToast("Đã chọn avatar " + em);
}
async function submitProfileForm(e) {
  e.preventDefault();
  const name = document.getElementById("pf-name").value.trim();
  const avatar = document.getElementById("pf-avatar").value || "🎬";
  const isKids = document.getElementById("pf-is-kids").checked;
  const { data } = await apiFetch("/api/v1/profiles", {
    method: "POST",
    body: JSON.stringify({ name, avatar, isKids })
  });
  if (!data.ok) {
    showToast("❌ " + (data.error || "Không tạo được hồ sơ"));
    return;
  }
  state.profiles.push(data.profile);
  closeProfileFormModal();
  renderProfileGrid();
  showToast(`✅ Đã tạo hồ sơ "${data.profile.name}"`);
}
async function deleteProfile(pid) {
  if (!confirm("Xóa hồ sơ này cùng lịch sử xem của nó?")) return;
  const { data } = await apiFetch(`/api/v1/profiles/${pid}`, { method: "DELETE" });
  if (!data.ok) { showToast("❌ " + (data.error || "Lỗi xóa")); return; }
  state.profiles = state.profiles.filter(p => p.id !== pid);
  if (state.activeProfile && state.activeProfile.id === pid) {
    state.activeProfile = state.profiles[0] || null;
  }
  renderProfileGrid();
  updateNavbarAuthUI();
  showToast("🗑️ Đã xóa hồ sơ");
}

// ==================== HOME, CAROUSELS, SKELETON & HOVER PREVIEW ====================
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

  cardEl.addEventListener("mouseleave", () => {
    cleanupHoverPreview();
  });
}

function createMovieCard(movie, opts = {}) {
  const card = document.createElement("div");
  card.className = `movie-card ${opts.grid ? "movie-card-grid" : ""}`;
  card.onclick = () => openMovieDetail(movie);

  const ageColor = movie.ageRating === "P" ? "bg-emerald-600" : movie.ageRating === "13+" ? "bg-sky-600" : movie.ageRating === "16+" ? "bg-amber-600" : "bg-red-600";
  const pct = opts.progressPct || 0;

  card.innerHTML = `
    <div class="poster-box">
      <img src="${esc(movie.poster)}" alt="${esc(movie.title)}" loading="lazy" decoding="async" />
      <div class="absolute top-2 left-2 flex gap-1 z-10">
        <span class="${ageColor} text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded">${esc(movie.ageRating || "13+")}</span>
        <span class="bg-black/80 text-zinc-100 text-[9px] font-bold px-1.5 py-0.5 rounded">${movie.type === "SERIES" ? "BỘ" : "LẺ"}</span>
      </div>
      ${pct > 0 ? `<div class="absolute inset-x-0 bottom-0 h-1.5 bg-zinc-800 z-10"><div class="h-full bg-[#e50914]" style="width:${Math.min(100, pct)}%"></div></div>` : ""}
    </div>
    <div class="p-2.5 space-y-1">
      <div class="text-xs font-extrabold text-white truncate">${esc(movie.title)}</div>
      <div class="flex items-center justify-between text-[10px] text-zinc-400 font-semibold">
        <span>${esc(movie.releaseYear || 2026)}</span>
        <span class="truncate ml-2">${esc(opts.subLabel || (movie.genres || []).slice(0, 1).join(""))}</span>
      </div>
    </div>
  `;

  attachHoverPreview(card, movie.trailerUrl);
  return card;
}

async function loadHomeData() {
  renderSkeletonRow("row-trending");
  renderSkeletonRow("row-newest");
  renderSkeletonRow("row-series");
  renderSkeletonRow("row-movies");

  const kidsParam = isKidsActive() ? "&kids=1" : "";
  await swrFetch(`/api/v1/movies?sort=trending${kidsParam}`, (data) => {
    state.movies = data.movies || [];
    populateFilterDropdowns(data.filters);
    if (state.movies.length) renderHeroBanner(state.movies[0]);

    const trending = [...state.movies].sort((a, b) => (b.views || 0) - (a.views || 0));
    const newest = [...state.movies].sort((a, b) => (b.releaseYear || 0) - (a.releaseYear || 0) || b.id - a.id);
    const series = state.movies.filter(m => m.type === "SERIES");
    const singles = state.movies.filter(m => m.type === "MOVIE");

    fillRow("row-trending", trending);
    fillRow("row-newest", newest);
    fillRow("row-series", series);
    fillRow("row-movies", singles);
  });

  // Profile-scoped WatchHistory & Watchlist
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
        const card = createMovieCard(m, {
          progressPct: pct,
          subLabel: `Đã xem ${Math.floor((item.progressSeconds || 0) / 60)}p`
        });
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

function fillRow(id, movies) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = "";
  if (!movies.length) {
    el.innerHTML = `<div class="text-xs text-zinc-500 py-6">Chưa có phim phù hợp trong danh mục này.</div>`;
    return;
  }
  movies.forEach(m => el.appendChild(createMovieCard(m)));
}

function renderHeroBanner(movie) {
  document.getElementById("hero-banner").style.backgroundImage = `url('${movie.backdrop || movie.poster}')`;
  document.getElementById("hero-title").textContent = movie.title;
  document.getElementById("hero-desc").textContent = movie.description;
  document.getElementById("hero-age").textContent = movie.ageRating || "13+";
  document.getElementById("hero-year").textContent = movie.releaseYear || 2026;
  document.getElementById("hero-type").textContent = movie.type === "SERIES" ? "PHIM BỘ" : "PHIM LẺ";
  document.getElementById("hero-genres").innerHTML = (movie.genres || []).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");
  document.getElementById("hero-play-btn").onclick = () => navigateTo(`/watch/${movie.slug}`);
  document.getElementById("hero-detail-btn").onclick = () => openMovieDetail(movie);
  document.getElementById("hero-watchlist-btn").onclick = () => toggleWatchlistById(movie.id);
}

function populateFilterDropdowns(filters) {
  if (!filters) return;
  const gSel = document.getElementById("filter-genre");
  const ySel = document.getElementById("filter-year");
  const curG = gSel.value;
  const curY = ySel.value;
  gSel.innerHTML = `<option value="">Tất cả thể loại</option>` + (filters.genres || []).map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join("");
  ySel.innerHTML = `<option value="">Tất cả năm</option>` + (filters.years || []).map(y => `<option value="${y}">${y}</option>`).join("");
  gSel.value = curG;
  ySel.value = curY;
}

// ==================== REAL-TIME DEBOUNCED SEARCH (300ms) & FILTERS ====================
let searchDebounceTimer = null;
document.getElementById("global-search-input")?.addEventListener("input", (e) => {
  clearTimeout(searchDebounceTimer);
  const q = e.target.value.trim();
  const sug = document.getElementById("search-suggestions");
  if (!q) {
    sug.classList.add("hidden");
    return;
  }
  searchDebounceTimer = setTimeout(async () => {
    const kidsParam = isKidsActive() ? "&kids=1" : "";
    const { data } = await apiFetch(`/api/v1/movies?q=${encodeURIComponent(q)}${kidsParam}&limit=8`);
    const list = data.movies || [];
    if (!list.length) {
      sug.innerHTML = `<div class="p-4 text-xs text-zinc-400">Không tìm thấy phim cho "${esc(q)}"</div>`;
    } else {
      sug.innerHTML = list.map(m => `
        <div onclick="navigateTo('/watch/${esc(m.slug)}')" class="flex items-center gap-3 p-2.5 hover:bg-white/5 cursor-pointer border-b border-white/5 last:border-0">
          <img src="${esc(m.poster)}" class="w-10 h-14 object-cover rounded-lg flex-shrink-0" loading="lazy" />
          <div class="min-w-0 flex-1">
            <div class="text-xs font-extrabold text-white truncate">${esc(m.title)}</div>
            <div class="text-[10px] text-zinc-400">${m.releaseYear} · ${esc(m.ageRating)} · ${m.type === "SERIES" ? "Phim bộ" : "Phim lẻ"}</div>
          </div>
        </div>
      `).join("");
    }
    sug.classList.remove("hidden");
  }, 300);
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#global-search-input") && !e.target.closest("#search-suggestions")) {
    document.getElementById("search-suggestions")?.classList.add("hidden");
  }
});

function applyQuickFilter(type) {
  navigateTo("/");
  document.getElementById("filter-type").value = type;
  applyFilters();
}

async function applyFilters() {
  const genre = document.getElementById("filter-genre").value;
  const year = document.getElementById("filter-year").value;
  const type = document.getElementById("filter-type").value;
  const hasFilter = Boolean(genre || year || type);

  document.getElementById("filter-reset-btn").classList.toggle("hidden", !hasFilter);
  document.getElementById("filtered-grid-section").classList.toggle("hidden", !hasFilter);
  document.getElementById("home-rows-section").classList.toggle("hidden", hasFilter);
  if (!hasFilter) return;

  const qs = new URLSearchParams();
  if (genre) qs.set("genre", genre);
  if (year) qs.set("year", year);
  if (type) qs.set("type", type);
  if (isKidsActive()) qs.set("kids", "1");

  const grid = document.getElementById("filtered-grid");
  grid.innerHTML = Array.from({ length: 5 }, () => `<div class="skeleton-card"></div>`).join("");
  const { data } = await apiFetch(`/api/v1/movies?${qs.toString()}`);
  const movies = data.movies || [];
  document.getElementById("filtered-grid-count").textContent = `${movies.length} phim`;
  grid.innerHTML = "";
  if (!movies.length) {
    grid.innerHTML = `<div class="col-span-full py-12 text-center text-sm text-zinc-400">Không có phim nào khớp bộ lọc đã chọn.</div>`;
    return;
  }
  movies.forEach(m => grid.appendChild(createMovieCard(m, { grid: true })));
}

function resetFilters() {
  document.getElementById("filter-genre").value = "";
  document.getElementById("filter-year").value = "";
  document.getElementById("filter-type").value = "";
  applyFilters();
}

// ==================== DETAIL MODAL & WATCHLIST ====================
function openMovieDetail(movie) {
  cleanupHoverPreview();
  document.getElementById("dm-backdrop").style.backgroundImage = `url('${movie.backdrop || movie.poster}')`;
  document.getElementById("dm-title").textContent = movie.title;
  document.getElementById("dm-age").textContent = movie.ageRating || "13+";
  document.getElementById("dm-year").textContent = movie.releaseYear || 2026;
  document.getElementById("dm-type").textContent = movie.type === "SERIES" ? "PHIM BỘ" : "PHIM LẺ";
  document.getElementById("dm-desc").textContent = movie.description || "";
  document.getElementById("dm-genres").innerHTML = (movie.genres || []).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");
  document.getElementById("dm-watch-btn").onclick = () => { closeDetailModal(); navigateTo(`/watch/${movie.slug}`); };
  document.getElementById("dm-list-btn").onclick = () => toggleWatchlistById(movie.id);
  document.getElementById("detail-modal").classList.remove("hidden");
}
function closeDetailModal() {
  document.getElementById("detail-modal").classList.add("hidden");
}

async function toggleWatchlistById(movieId) {
  if (!state.user || !state.activeProfile) {
    openAuthModal("login");
    showToast("🔐 Đăng nhập để lưu vào Danh sách của tôi!");
    return;
  }
  const { data } = await apiFetch("/api/v1/watchlist/toggle", {
    method: "POST",
    body: JSON.stringify({ profileId: state.activeProfile.id, movieId })
  });
  if (!data.ok) return showToast("❌ " + (data.error || "Lỗi cập nhật"));
  if (data.inWatchlist) {
    state.watchlistIds.add(movieId);
    showToast("❤️ Đã thêm vào Danh sách của tôi");
  } else {
    state.watchlistIds.delete(movieId);
    showToast("Đã xóa khỏi Danh sách của tôi");
  }
}

function toggleCurrentWatchlist() {
  if (state.currentMovie) toggleWatchlistById(state.currentMovie.id);
}

// ==================== WATCH PAGE & HLS.JS ANTI-LAG PLAYER ====================
function cleanupWatchPlayer() {
  clearInterval(state.progressTimer);
  clearInterval(state.nextEpTimer);
  state.progressTimer = null;
  state.nextEpTimer = null;
  leaveQuickWatchParty(true);
  if (state.hls) {
    try { state.hls.destroy(); } catch {}
    state.hls = null;
  }
  const vid = document.getElementById("watch-video");
  if (vid) {
    vid.pause();
    vid.removeAttribute("src");
    vid.querySelectorAll("track").forEach(t => t.remove());
    vid.load();
  }
}

async function loadWatchPage(slug) {
  const kidsParam = isKidsActive() ? "?kids=1" : "";
  const { status, data } = await apiFetch(`/api/v1/movies/${encodeURIComponent(slug)}${kidsParam}`);
  if (!data.ok) {
    showToast(status === 403 ? "🧸 Phim bị ẩn trong Chế độ Trẻ em!" : "❌ Không tìm thấy phim");
    navigateTo("/");
    return;
  }

  const m = data.movie;
  state.currentMovie = m;
  state.currentEpisodes = data.episodes || [];
  document.title = `${m.title} (${m.releaseYear}) — Xem Phim Full HD | VNPunchFlix`;

  document.getElementById("watch-title").textContent = m.title;
  document.getElementById("watch-age").textContent = m.ageRating || "13+";
  document.getElementById("watch-year").textContent = m.releaseYear || 2026;
  document.getElementById("watch-views").textContent = `${(m.views || 0).toLocaleString("vi-VN")} lượt xem`;
  document.getElementById("watch-desc").textContent = m.description || "";
  document.getElementById("watch-genres").innerHTML = (m.genres || []).map(g => `<span class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold">${esc(g)}</span>`).join("");

  // Check saved watch history for auto-resume
  let startEpIdx = 0;
  let resumeSec = 0;
  if (state.user && state.activeProfile) {
    const hRes = await apiFetch(`/api/v1/history?profileId=${state.activeProfile.id}`);
    const found = (hRes.data.history || []).find(x => x.movieId === m.id);
    if (found) {
      const idx = state.currentEpisodes.findIndex(e => e.id === found.episodeId);
      if (idx >= 0) startEpIdx = idx;
      resumeSec = Number(found.progressSeconds || 0);
    }
  }

  renderEpisodesList(startEpIdx);
  if (state.currentEpisodes.length) {
    playEpisodeAtIndex(startEpIdx, resumeSec);
  }
  fillRow("watch-similar-row", data.similar || []);
  await loadComments(m.id);

  // Auto-join Watch Party if ?room= in URL
  const qp = new URLSearchParams(location.search);
  if (qp.get("room")) joinQuickWatchParty(qp.get("room").toUpperCase(), false);
}

function renderEpisodesList(activeIdx) {
  const list = document.getElementById("watch-episodes-list");
  if (!list) return;
  list.innerHTML = state.currentEpisodes.map((ep, idx) => `
    <button onclick="playEpisodeAtIndex(${idx}, 0)" class="w-full text-left p-3 rounded-xl border transition-colors ${idx === activeIdx ? "bg-[#e50914]/20 border-[#e50914] text-white" : "bg-zinc-900/80 border-white/5 hover:border-white/20 text-zinc-300"}">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-extrabold truncate">S${ep.seasonNumber}·Tập ${ep.episodeNumber}: ${esc(ep.title)}</span>
        ${ep.introEnd > ep.introStart ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 flex-shrink-0">Skip ${ep.introStart}-${ep.introEnd}s</span>` : ""}
      </div>
    </button>
  `).join("");
}

function playEpisodeAtIndex(idx, resumeSeconds = 0) {
  const ep = state.currentEpisodes[idx];
  if (!ep) return;
  state.currentEpIndex = idx;
  state.nextEpCancelled = false;
  clearInterval(state.nextEpTimer);
  document.getElementById("next-ep-overlay").classList.add("hidden");
  document.getElementById("skip-intro-btn").classList.add("hidden");
  document.getElementById("watch-ep-badge").textContent = `S${ep.seasonNumber} · Tập ${ep.episodeNumber}`;
  renderEpisodesList(idx);

  const vid = document.getElementById("watch-video");
  const qSel = document.getElementById("player-quality-select");
  const statusBadge = document.getElementById("watch-hls-status");

  if (state.hls) { try { state.hls.destroy(); } catch {} state.hls = null; }
  vid.querySelectorAll("track").forEach(t => t.remove());

  // Attach WebVTT Subtitle track
  if (ep.subtitleUrl) {
    const tr = document.createElement("track");
    tr.kind = "subtitles";
    tr.label = "Tiếng Việt";
    tr.srclang = "vi";
    tr.src = ep.subtitleUrl;
    tr.default = state.subtitlesEnabled;
    vid.appendChild(tr);
  }

  const isHls = /\.m3u8(\?|$)/i.test(ep.videoUrl);
  state.hlsRecoveries = 0;

  if (isHls && window.Hls && Hls.isSupported()) {
    // EXACT Anti-Lag & Low-Resource HLS.js Configuration
    const hls = new Hls({
      enableWorker: true,
      startLevel: -1,
      abrEwmaDefaultEstimate: 500000,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: 30,
      capLevelToPlayerSize: true,
      lowLatencyMode: false
    });
    state.hls = hls;
    hls.loadSource(ep.videoUrl);
    hls.attachMedia(vid);

    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
      qSel.innerHTML = `<option value="-1">Auto (ABR)</option>` +
        (data.levels || []).map((lvl, i) => `<option value="${i}">${lvl.height ? lvl.height + "p" : "Mức " + (i + 1)} (${Math.round((lvl.bitrate || 0) / 1000)} kbps)</option>`).join("");
      statusBadge.textContent = "HLS WebWorker · ABR Active";
      if (resumeSeconds > 5) {
        vid.currentTime = resumeSeconds;
        showToast(`⏩ Đã phát tiếp từ ${Math.floor(resumeSeconds / 60)}p${Math.floor(resumeSeconds % 60)}s`);
      }
      vid.play().catch(() => {});
    });

    // Auto Network & Media Recovery without page reload
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (!data.fatal) return;
      state.hlsRecoveries++;
      if (state.hlsRecoveries > 4) {
        statusBadge.textContent = "Lỗi luồng phát";
        return;
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        statusBadge.textContent = "Đang khôi phục mạng...";
        hls.startLoad();
      } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        statusBadge.textContent = "Đang khôi phục media...";
        hls.recoverMediaError();
      }
    });
  } else {
    qSel.innerHTML = `<option value="-1">Auto (MP4 / Native)</option>`;
    statusBadge.textContent = isHls ? "Native HLS (Safari)" : "Direct MP4 Stream";
    vid.src = ep.videoUrl;
    vid.addEventListener("loadedmetadata", () => {
      if (resumeSeconds > 5 && resumeSeconds < (vid.duration || 99999) - 10) {
        vid.currentTime = resumeSeconds;
        showToast(`⏩ Đã phát tiếp từ ${Math.floor(resumeSeconds / 60)}p${Math.floor(resumeSeconds % 60)}s`);
      }
      vid.play().catch(() => {});
    }, { once: true });
  }

  applySubtitleMode();
  startProgressAutoSave();
}

function setHlsQuality(levelVal) {
  if (!state.hls) return;
  const lvl = parseInt(levelVal, 10);
  state.hls.currentLevel = isNaN(lvl) ? -1 : lvl;
  showToast(lvl === -1 ? "⚡ Đã chuyển sang chế độ Auto (ABR)" : "📺 Đã đổi độ phân giải luồng HLS");
}

function setPlaybackSpeed(rate) {
  const vid = document.getElementById("watch-video");
  if (vid) vid.playbackRate = Number(rate) || 1.0;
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
function toggleSubtitles() {
  state.subtitlesEnabled = !state.subtitlesEnabled;
  applySubtitleMode();
}

// Skip Intro + Auto-Play Next Episode + Auto-Save Progress every 10s
async function saveCurrentProgress() {
  if (!state.user || !state.activeProfile || !state.currentMovie) return;
  const vid = document.getElementById("watch-video");
  const ep = state.currentEpisodes[state.currentEpIndex];
  if (!vid || !ep || isNaN(vid.currentTime) || vid.currentTime < 2) return;
  await apiFetch("/api/v1/history", {
    method: "POST",
    body: JSON.stringify({
      profileId: state.activeProfile.id,
      movieId: state.currentMovie.id,
      episodeId: ep.id,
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
  document.getElementById("next-ep-title").textContent = `S${nextEp.seasonNumber}·Tập ${nextEp.episodeNumber}: ${nextEp.title}`;
  let sec = 5;
  cdEl.textContent = String(sec);
  overlay.classList.remove("hidden");
  state.nextEpTimer = setInterval(() => {
    sec--;
    cdEl.textContent = String(Math.max(0, sec));
    if (sec <= 0) {
      playNextEpisodeNow();
    }
  }, 1000);
}

function playNextEpisodeNow() {
  clearInterval(state.nextEpTimer);
  state.nextEpTimer = null;
  document.getElementById("next-ep-overlay").classList.add("hidden");
  if (state.currentEpIndex + 1 < state.currentEpisodes.length) {
    playEpisodeAtIndex(state.currentEpIndex + 1, 0);
  }
}
function cancelNextEpisode() {
  clearInterval(state.nextEpTimer);
  state.nextEpTimer = null;
  state.nextEpCancelled = true;
  document.getElementById("next-ep-overlay").classList.add("hidden");
}

// Hook video events (Skip Intro, Progress, Auto-Next, Watch Party Sync)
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
  watchVideoEl.addEventListener("ended", () => {
    saveCurrentProgress();
    startNextEpisodeCountdown();
  });
  watchVideoEl.addEventListener("pause", () => {
    saveCurrentProgress();
    sendQuickPartyEvent("pause", watchVideoEl.currentTime);
  });
  watchVideoEl.addEventListener("play", () => sendQuickPartyEvent("play", watchVideoEl.currentTime));
  watchVideoEl.addEventListener("seeked", () => sendQuickPartyEvent("seek", watchVideoEl.currentTime));
}

// Keyboard Shortcuts (Space, ArrowLeft/Right 10s, F, M)
window.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (document.getElementById("view-watch").classList.contains("hidden")) return;
  const vid = document.getElementById("watch-video");
  if (!vid) return;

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
async function loadComments(movieId) {
  const { data } = await apiFetch(`/api/v1/comments?movieId=${movieId}`);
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
    showToast("🔐 Vui lòng đăng nhập để bình luận!");
    return;
  }
  const input = document.getElementById("comment-input");
  const content = input.value.trim();
  if (!content || !state.currentMovie) return;
  const isSpoiler = document.getElementById("comment-spoiler-toggle").checked;
  const { data } = await apiFetch("/api/v1/comments", {
    method: "POST",
    body: JSON.stringify({
      profileId: state.activeProfile.id,
      movieId: state.currentMovie.id,
      parentId: state.replyParentId,
      content,
      isSpoiler
    })
  });
  if (!data.ok) return showToast("❌ " + (data.error || "Lỗi gửi bình luận"));
  input.value = "";
  document.getElementById("comment-spoiler-toggle").checked = false;
  cancelReply();
  await loadComments(state.currentMovie.id);
  showToast("💬 Đã đăng bình luận!");
}
async function deleteComment(cid) {
  const { data } = await apiFetch(`/api/v1/comments/${cid}`, { method: "DELETE" });
  if (data.ok && state.currentMovie) {
    await loadComments(state.currentMovie.id);
    showToast("🗑️ Đã xóa bình luận");
  }
}

// ==================== QUICK WATCH PARTY SYNC OVER /ws/party ====================
function toggleQuickWatchParty() {
  if (state.partyWs) return leaveQuickWatchParty();
  const code = "VNPF" + Math.floor(1000 + Math.random() * 9000);
  joinQuickWatchParty(code, true);
}
function joinQuickWatchParty(room, isHost) {
  leaveQuickWatchParty(true);
  const user = state.activeProfile?.name || state.user?.email?.split("@")[0] || "Khách";
  const wsUrl = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/party?room=${encodeURIComponent(room)}&user=${encodeURIComponent(user)}&host=${isHost ? "1" : "0"}`;
  const ws = new WebSocket(wsUrl);
  state.partyWs = ws;
  state.partyRoom = room;
  document.getElementById("quick-party-bar").classList.remove("hidden");
  document.getElementById("qp-room-code").textContent = room;
  document.getElementById("watch-party-btn-label").textContent = `Phòng ${room}`;

  ws.onmessage = (ev) => {
    try {
      const d = JSON.parse(ev.data);
      const vid = document.getElementById("watch-video");
      if (d.type === "welcome" || d.type === "member_joined" || d.type === "member_left") {
        document.getElementById("qp-status").textContent = `🟢 ${d.members || 1} người đang xem chung`;
      } else if (d.action === "play" && vid) {
        state.partyApplying = true;
        if (Math.abs(vid.currentTime - d.time) > 1.5) vid.currentTime = d.time;
        vid.play().catch(() => {});
        setTimeout(() => { state.partyApplying = false; }, 450);
      } else if (d.action === "pause" && vid) {
        state.partyApplying = true;
        vid.currentTime = d.time;
        vid.pause();
        setTimeout(() => { state.partyApplying = false; }, 450);
      } else if (d.action === "seek" && vid) {
        state.partyApplying = true;
        vid.currentTime = d.time;
        setTimeout(() => { state.partyApplying = false; }, 450);
      }
    } catch {}
  };
}
function sendQuickPartyEvent(action, time) {
  if (!state.partyWs || state.partyWs.readyState !== WebSocket.OPEN || state.partyApplying) return;
  state.partyWs.send(JSON.stringify({ action, time: time || 0, room: state.partyRoom }));
}
function copyQuickPartyLink() {
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(state.partyRoom)}`;
  navigator.clipboard?.writeText(link).then(() => showToast("📋 Đã copy link mời Xem Chung!"));
}
function leaveQuickWatchParty(silent = false) {
  if (state.partyWs) { try { state.partyWs.close(); } catch {} state.partyWs = null; }
  state.partyRoom = "";
  document.getElementById("quick-party-bar")?.classList.add("hidden");
  const lbl = document.getElementById("watch-party-btn-label");
  if (lbl) lbl.textContent = "Xem Chung (Sync)";
  if (!silent) showToast("Đã rời phòng Xem Chung");
}

// ==================== BOOT ====================
(async function boot() {
  await initSession();
  await renderRoute(location.pathname);
})();
