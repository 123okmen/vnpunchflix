/* Antigravity Web Boost Pack: Adaptive Lag-Guard + Safe Links + Lazy Decode */
(function () {
  var d = document, de = d.documentElement, nav = navigator || {};
  var lowCpu = nav.hardwareConcurrency && nav.hardwareConcurrency <= 4;
  var lowMem = nav.deviceMemory && nav.deviceMemory <= 4;
  var saveData = nav.connection && nav.connection.saveData;
  if ((lowCpu && lowMem) || saveData) de.classList.add("ag-lite-perf");

  function hardenAndOptimize(root) {
    var scope = root || d;
    scope.querySelectorAll('a[target="_blank"]').forEach(function (a) {
      var rel = (a.getAttribute("rel") || "").toLowerCase();
      if (rel.indexOf("noopener") === -1) a.setAttribute("rel", (rel + " noopener noreferrer").trim());
    });
    var imgs = scope.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (!img.hasAttribute("decoding")) img.setAttribute("decoding", "async");
      if (i > 2 && !img.hasAttribute("loading")) img.setAttribute("loading", "lazy");
    }
  }

  function initReveal() {
    var els = d.querySelectorAll("section, .product-card, .movie-card, .menu-card");
    if (!("IntersectionObserver" in window) || de.classList.contains("ag-lite-perf")) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("ag-in"); io.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -40px 0px", threshold: 0.04 });
    els.forEach(function (el, idx) {
      if (idx > 0 && el.getBoundingClientRect().top > window.innerHeight * 0.9) {
        el.classList.add("ag-reveal");
        io.observe(el);
      }
    });
  }

  function boot() {
    hardenAndOptimize(d);
    initReveal();
    if ("MutationObserver" in window) {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          if (muts[i].addedNodes && muts[i].addedNodes.length) { hardenAndOptimize(d); break; }
        }
      });
      mo.observe(d.body, { childList: true, subtree: true });
    }
  }
  if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
