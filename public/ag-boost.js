/* Antigravity Web Boost Pack v2: Zero-Overhead Adaptive Lag-Guard + Incremental DOM Optimizer */
(function () {
  var d = document, de = d.documentElement, nav = navigator || {};
  var lowCpu = nav.hardwareConcurrency && nav.hardwareConcurrency <= 4;
  var lowMem = nav.deviceMemory && nav.deviceMemory <= 4;
  var saveData = nav.connection && nav.connection.saveData;
  if ((lowCpu && lowMem) || saveData) de.classList.add("ag-lite-perf");

  function optimizeNode(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === "IMG") {
      if (!node.hasAttribute("decoding")) node.setAttribute("decoding", "async");
      if (!node.hasAttribute("loading")) node.setAttribute("loading", "lazy");
      return;
    }
    if (node.tagName === "A" && node.getAttribute("target") === "_blank") {
      var rel = (node.getAttribute("rel") || "").toLowerCase();
      if (rel.indexOf("noopener") === -1) node.setAttribute("rel", (rel + " noopener noreferrer").trim());
      return;
    }
    if (!node.querySelectorAll) return;
    var links = node.querySelectorAll('a[target="_blank"]');
    for (var j = 0; j < links.length; j++) {
      var r = (links[j].getAttribute("rel") || "").toLowerCase();
      if (r.indexOf("noopener") === -1) links[j].setAttribute("rel", (r + " noopener noreferrer").trim());
    }
    var imgs = node.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) {
      if (!imgs[i].hasAttribute("decoding")) imgs[i].setAttribute("decoding", "async");
      if (i > 2 && !imgs[i].hasAttribute("loading")) imgs[i].setAttribute("loading", "lazy");
    }
  }

  function boot() {
    optimizeNode(d.body);
    if (!("MutationObserver" in window)) return;
    var pending = [];
    var timer = null;
    function flush() {
      timer = null;
      var batch = pending.splice(0, 60);
      for (var i = 0; i < batch.length; i++) optimizeNode(batch[i]);
      if (pending.length) timer = setTimeout(flush, 250);
    }
    var mo = new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1) pending.push(added[j]);
        }
      }
      if (pending.length && !timer) timer = setTimeout(flush, 350);
    });
    mo.observe(d.body, { childList: true, subtree: true });
  }

  if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
