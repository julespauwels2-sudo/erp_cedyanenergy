/* QG : les repères communs à toutes les pages.
   Un univers = une couleur + une icône, les mêmes partout (menu, titres, recherche, Ma journée).
   Cedyan = bleu (la vente), ENR Pose = vert d'eau (la pose et le SAV), Stock = or. */
window.QGNav = (function () {
  "use strict";
  var svg = function (d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; };
  var ICONES = {
    cedyan: svg('<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8M10 20v-5h4v5"/>'),
    enr: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.8-.7-.7-2.8z"/>'),
    stock: svg('<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
    demandes: svg('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>'),
    devis: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
    paiements: svg('<path d="M18 7a7 7 0 1 0 0 10"/><path d="M4 10h10M4 14h10"/>'),
    tableau: svg('<path d="M3 3v18h18"/><path d="M8 16v-4M13 16V8M18 16v-6"/>'),
    agenda: svg('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
    sav: svg('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>'),
    chantiers: svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10M10 20v-6h4v6"/>'),
    terrain: svg('<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>'),
    livraisons: svg('<path d="M1 5h13v11H1zM14 9h4l4 4v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>'),
    inventaire: svg('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
    commandes: svg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12h11L21 7H6"/>'),
    chercher: svg('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>'),
    journee: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    missions: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>'),
    cloche: svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>'),
    sortir: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
    menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  };
  var UNIVERS = {
    cedyan: { nom: "Cedyan Energy", role: "La vente", pages: [
      { k: "demandes", nom: "Demandes du site", zone: "site" }, { k: "devis", nom: "Devis", href: "devis.html" },
      { k: "paiements", nom: "Paiements", href: "paiements.html" }, { k: "tableau", nom: "Tableau de bord", href: "https://cedyan-energy.net/dashboard.html", dehors: true }] },
    enr: { nom: "ENR Pose", role: "La pose et le SAV", pages: [
      { k: "agenda", nom: "Agenda", href: "agenda.html" }, { k: "sav", nom: "SAV", href: "sav.html" },
      { k: "chantiers", nom: "Chantiers", href: "chantiers.html" }, { k: "terrain", nom: "Équipe terrain", href: "terrain.html" }] },
    stock: { nom: "Stock", role: "Le dépôt", pages: [
      { k: "stock", nom: "Produits", href: "stock.html" }, { k: "livraisons", nom: "Livraisons", href: "stock.html?v=reception" },
      { k: "commandes", nom: "À commander", href: "stock.html?v=commandes" }, { k: "inventaire", nom: "Inventaire", href: "stock.html?v=inventaire" }] },
  };
  var esc = function (t) { return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  // Page ouverte -> son univers et son nom (sert au titre de la fenêtre et au menu)
  function trouver(page) {
    var u = new URL(page, location.href), f = u.pathname.split("/").pop(), v = u.searchParams.get("v"), r = null;
    Object.keys(UNIVERS).forEach(function (z) { UNIVERS[z].pages.forEach(function (p) {
      if (!p.href || p.dehors) return; var q = new URL(p.href, location.href);
      if (q.pathname.split("/").pop() !== f) return;
      if (q.searchParams.get("v") === v || (!r && !q.search)) r = { zone: z, k: p.k, nom: p.nom };
    }); });
    return r;
  }
  function menu() {
    return Object.keys(UNIVERS).map(function (z) { var u = UNIVERS[z];
      return '<div class="mu" data-zone="' + z + '"><button type="button" class="mu-t" data-univers="' + z + '"><i>' + ICONES[z] + "</i><span>" + u.nom + "<small>" + u.role + '</small></span></button>' +
        u.pages.map(function (p) { var c = ICONES[p.k] + "<span>" + p.nom + "</span>" + (p.dehors ? '<em aria-hidden="true">↗</em>' : '<b data-nb="' + p.k + '" hidden></b>');
          return p.zone ? '<button type="button" class="mu-l" data-k="' + p.k + '" data-univers="' + z + '" data-etape="' + p.zone + '">' + c + "</button>"
            : '<a class="mu-l" data-k="' + p.k + '" href="' + p.href + '"' + (p.dehors ? ' target="_blank" rel="noopener"' : "") + ">" + c + "</a>"; }).join("") + "</div>"; }).join("");
  }
  /* ---- Pages ouvertes seules (lien d'une notification) : la même navigation, en haut ---- */
  function barre() {
    var nav = document.querySelector(".hero-qg__haut nav"); if (!nav || document.documentElement.classList.contains("embed")) return;
    var ici = trouver(location.href) || {};
    nav.classList.add("nav-u"); nav.setAttribute("aria-label", "Pages du QG");
    nav.innerHTML = '<a href="/">QG</a><a href="/?chercher" class="nav-u__ch">' + ICONES.chercher + "Chercher</a>" +
      ["devis", "paiements", "agenda", "sav", "chantiers", "stock"].map(function (k) { var z, p; Object.keys(UNIVERS).forEach(function (x) { UNIVERS[x].pages.forEach(function (y) { if (y.k === k) { z = x; p = y; } }); });
        return '<a data-zone="' + z + '" href="' + p.href + '"' + (ici.zone === z && location.pathname.indexOf(p.href) > -1 ? ' aria-current="page"' : "") + ">" + ICONES[k] + (k === "stock" ? "Stock" : p.nom) + "</a>"; }).join("");
    var act = nav.querySelector("[aria-current]"); if (act) nav.scrollLeft = act.offsetLeft - nav.offsetLeft - 60;
  }
  // Ctrl K (ou Cmd K) : la recherche, depuis n'importe quelle page
  document.addEventListener("keydown", function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== "k") return;
    e.preventDefault();
    if (window.top !== window) parent.postMessage("qg-chercher", location.origin);
    else if (window.QGChercher) QGChercher.ouvrir(); else location.href = "/?chercher";
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", barre); else barre();
  return { ICONES: ICONES, UNIVERS: UNIVERS, menu: menu, trouver: trouver, esc: esc };
})();
