/* VNPunchFlix iOS PWA Helper: Registers SW & shows 1-tap Install Hint on iOS Safari */
(function () {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/sw.js").catch(function () {});
    });
  }
  var ua = navigator.userAgent || "";
  var isIOS = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
  var isStandalone = window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
  var dismissed = false;
  try { dismissed = localStorage.getItem("vnpf_ios_pwa_dismissed") === "1"; } catch (e) {}

  if (!isIOS || isStandalone || dismissed) return;

  window.addEventListener("DOMContentLoaded", function () {
    var bar = document.createElement("div");
    bar.id = "vnpf-ios-install-bar";
    bar.setAttribute("role", "dialog");
    bar.style.cssText =
      "position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;" +
      "background:rgba(16,16,24,0.96);border:1px solid rgba(229,9,20,0.45);border-radius:16px;" +
      "padding:12px 14px;display:flex;align-items:center;gap:10px;color:#f4f4f5;" +
      "box-shadow:0 12px 32px rgba(0,0,0,0.65);font-family:inherit;font-size:13px;";
    bar.innerHTML =
      '<img src="/apple-touch-icon.png" alt="VNPunchFlix" style="width:40px;height:40px;border-radius:10px;flex-shrink:0">' +
      '<div style="flex:1;line-height:1.35"><strong style="color:#fff">Cài App VNPunchFlix cho iOS</strong><br>' +
      '<span style="color:#a1a1aa">Bấm nút <b>Chia sẻ (↑)</b> ở Safari → <b>Thêm vào MH chính</b> để xem phim toàn màn hình.</span></div>' +
      '<button type="button" aria-label="Đóng" style="background:rgba(255,255,255,0.1);border:none;color:#fff;width:28px;height:28px;border-radius:8px;cursor:pointer;flex-shrink:0">✕</button>';
    bar.querySelector("button").addEventListener("click", function () {
      bar.remove();
      try { localStorage.setItem("vnpf_ios_pwa_dismissed", "1"); } catch (e) {}
    });
    document.body.appendChild(bar);
  });
})();
