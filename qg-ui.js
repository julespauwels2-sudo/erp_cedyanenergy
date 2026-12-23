/* QG : retire les emojis décoratifs en tête des boutons, titres et messages.
   Un bouton qui ne contient QUE un symbole (supprimer, notifications…) n'est jamais vidé :
   son symbole devient une vraie icône. Les coches et les croix dans un texte sont gardées. */
(function () {
  "use strict";
  var RE = /^(\s*)(?:(?![\u2713-\u2718])(?:\p{Extended_Pictographic}|[\u2600-\u27BF])\uFE0F?\s*)+/u;
  var CIBLES = "button,a,h1,h2,h3,h4,summary,label,.vide,.meta,.badge,.puce,.onglet,.kpi span,.etat,p,.ev b,.diag small,.diag span,dt,small";
  var svg = function (d) { return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;margin:auto">' + d + "</svg>"; };
  var CROIX = svg('<path d="M18 6L6 18M6 6l12 12"/>');
  var CORBEILLE = svg('<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/>');
  var SEULS = { "\u2715": CROIX, "\u2716": CROIX, "\u274C": CROIX, "\u{1F5D1}": CORBEILLE };
  function nettoyer(racine) {
    if (!racine || !racine.querySelectorAll) return;
    var els = racine.matches && racine.matches(CIBLES) ? [racine] : [];
    els = els.concat(Array.prototype.slice.call(racine.querySelectorAll(CIBLES)));
    els.forEach(function (el) {
      var seul = el.children.length ? "" : el.textContent.trim().replace(/\uFE0F/g, "");
      if (SEULS[seul] && /^(BUTTON|A)$/.test(el.tagName)) {
        if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", "Supprimer");
        el.innerHTML = SEULS[seul]; return;
      }
      var n = el.firstChild;
      while (n && n.nodeType === 3 && !n.textContent.trim()) n = n.nextSibling;
      if (!n || n.nodeType !== 3 || !RE.test(n.textContent)) return;
      var reste = n.textContent.replace(RE, "$1");
      if (!reste.trim() && el.textContent.trim() === n.textContent.trim()) return; // il ne resterait rien : on n'y touche pas
      n.textContent = reste;
    });
  }
  function go() {
    nettoyer(document.body);
    new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (x) { if (x.nodeType === 1) nettoyer(x); else if (x.nodeType === 3 && x.parentElement) nettoyer(x.parentElement); }); }); })
      .observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
