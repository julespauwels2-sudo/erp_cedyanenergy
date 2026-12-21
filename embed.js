/* Mode « fenêtre » : quand une page du QG est ouverte dans le QG (?embed=1),
   on cache la grande bande du haut et on reste dans la fenêtre en changeant de page. */
(function () {
  if (!/[?&]embed=1/.test(location.search) || window.top === window) return;
  document.documentElement.classList.add("embed");
  // Pas de grande bande : on garde seulement les chiffres utiles, sur fond clair
  var st = document.createElement("style");
  st.textContent = ".embed .hero-qg{display:block!important;background:transparent!important;color:inherit!important;padding:14px 0 2px!important;overflow:visible}"
    + ".embed .hero-qg::after,.embed .hero-qg__logo,.embed .hero-qg__haut nav,.embed .hero-qg__titre{display:none!important}"
    + ".embed .hero-qg__haut{min-height:0}.embed .kpis{margin-top:0}.embed .kpi{box-shadow:none!important;border:1px solid #e3e8ef}"
    + ".embed .hero-qg .etat{position:fixed;top:10px;right:12px;z-index:30;background:#14213D}";
  document.head.appendChild(st);
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]"); if (!a || a.target === "_blank") return;
    var u = new URL(a.getAttribute("href"), location.href); if (u.origin !== location.origin) return;
    if (u.pathname === "/" || /index\.html$/.test(u.pathname)) { e.preventDefault(); parent.postMessage("qg-fermer", location.origin); return; }
    if (/\.html$/.test(u.pathname) && !u.searchParams.has("embed")) { u.searchParams.set("embed", "1"); a.setAttribute("href", u.pathname + u.search + u.hash); }
  }, true);
})();
