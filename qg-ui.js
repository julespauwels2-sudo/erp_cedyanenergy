/* QG : retire les emojis décoratifs des boutons, titres et messages (look plus sobre et plus fiable).
   Le texte reste identique ; seules les pictos en tête de texte disparaissent. */
(function () {
  "use strict";
  var RE = /^(\s*)(?:(?:\p{Extended_Pictographic}|[\u2600-\u27BF])\uFE0F?\s*)+/u;
  var CIBLES = "button,a,h1,h2,h3,h4,summary,label,.vide,.meta,.badge,.puce,.onglet,.kpi span,.etat,p";
  function nettoyer(racine) {
    if (!racine || !racine.querySelectorAll) return;
    var els = racine.matches && racine.matches(CIBLES) ? [racine] : [];
    els = els.concat(Array.prototype.slice.call(racine.querySelectorAll(CIBLES)));
    els.forEach(function (el) {
      var n = el.firstChild;
      while (n && n.nodeType === 3 && !n.textContent.trim()) n = n.nextSibling;
      if (n && n.nodeType === 3 && RE.test(n.textContent)) n.textContent = n.textContent.replace(RE, "$1");
    });
  }
  function go() {
    nettoyer(document.body);
    new MutationObserver(function (ms) { ms.forEach(function (m) { m.addedNodes.forEach(function (x) { if (x.nodeType === 1) nettoyer(x); else if (x.nodeType === 3 && x.parentElement) nettoyer(x.parentElement); }); }); })
      .observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
