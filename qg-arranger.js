/* QG : arranger le menu. Chacun range ses blocs et ses pages, cache ce qui ne lui sert pas.
   Une page cachée reste trouvable avec la recherche. Le choix suit le compte (ordinateur et téléphone). */
window.QGArranger = (function () {
  "use strict";
  var U = QGNav.UNIVERS, I = QGNav.ICONES, sb = null, cle = "", zone = null, pref = null, avant = null;
  var svg = function (d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; };
  var POIGNEE = svg('<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3"/>');
  var OEIL = svg('<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>');
  var BARRE = svg('<path d="M3 3l18 18M10.6 5.1A11 11 0 0 1 12 5c7 0 11 7 11 7a18 18 0 0 1-3.2 3.9M6.2 6.2A18 18 0 0 0 1 12s4 7 11 7a10.6 10.6 0 0 0 5.2-1.4M9.9 9.9a3 3 0 0 0 4.2 4.2"/>');
  var REGLAGES = svg('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>');
  // Garde les choix connus et ajoute à la fin ce qui est nouveau : une page ajoutée au QG n'est jamais perdue
  function ordre(voulu, tous) { var l = (Array.isArray(voulu) ? voulu : []).filter(function (k, i, t) { return tous.indexOf(k) > -1 && t.indexOf(k) === i; }); return l.concat(tous.filter(function (k) { return l.indexOf(k) < 0; })); }
  function propre(p) { p = p && typeof p === "object" ? p : {}; var r = { t: +p.t || 0, z: ordre(p.z, Object.keys(U)), p: {}, c: [] };
    Object.keys(U).forEach(function (z) { var t = U[z].pages.map(function (x) { return x.k; }); r.p[z] = ordre((p.p || {})[z], t); r.c = r.c.concat(t.filter(function (k) { return Array.isArray(p.c) && p.c.indexOf(k) > -1; })); });
    return r; }
  function appliquer() {
    var m = document.getElementById("menu-univers");
    pref.z.forEach(function (z) { var b = m.querySelector('.mu[data-zone="' + z + '"]'); m.appendChild(b);
      pref.p[z].forEach(function (k) { var l = b.querySelector('.mu-l[data-k="' + k + '"]'); l.classList.toggle("cachee", pref.c.indexOf(k) > -1); b.appendChild(l); }); });
    // Téléphone : la barre du bas suit le même ordre, la recherche reste au milieu
    var bas = document.querySelector(".nav-bas"), b = pref.z.map(function (z) { return bas.querySelector('[data-univers="' + z + '"]'); });
    [bas.querySelector('[data-bas="journee"]'), b[0], bas.querySelector('[data-bas="chercher"]'), b[1], b[2]].forEach(function (x) { bas.appendChild(x); });
  }
  function ligne(z, k) { var p = U[z].pages.find(function (x) { return x.k === k; }), c = pref.c.indexOf(k) > -1;
    return '<li class="ar-l' + (c ? " cachee" : "") + '" data-k="' + k + '"><button type="button" class="ar-p" aria-label="Déplacer ' + p.nom + ' (flèches haut et bas)">' + POIGNEE + "</button>" + I[k] + "<span>" + p.nom + '</span><button type="button" class="ar-o" aria-pressed="' + c + '" aria-label="' + (c ? "Afficher " : "Cacher ") + p.nom + '">' + (c ? BARRE : OEIL) + "</button></li>"; }
  function dessiner() {
    zone.innerHTML = '<p class="ar-aide">Glisse les points pour déplacer. L\'œil cache une page.</p><ul class="ar-z">' + pref.z.map(function (z) {
      return '<li class="ar-b" data-zone="' + z + '"><div class="ar-t"><button type="button" class="ar-p" aria-label="Déplacer ' + U[z].nom + ' (flèches haut et bas)">' + POIGNEE + "</button><i>" + I[z] + "</i><span>" + U[z].nom + "</span></div><ul>" + pref.p[z].map(function (k) { return ligne(z, k); }).join("") + "</ul></li>"; }).join("") +
      '</ul><div class="ar-bas"><button type="button" class="ar-ok">Terminé</button><button type="button" class="ar-annuler">Annuler</button><button type="button" class="ar-zero">Remettre comme au début</button></div>';
  }
  function lire() { pref.z = []; zone.querySelectorAll(".ar-b").forEach(function (b) { var z = b.dataset.zone; pref.z.push(z); pref.p[z] = Array.prototype.map.call(b.querySelectorAll(".ar-l"), function (l) { return l.dataset.k; }); }); }
  function ouvrir() { if (!pref) return; avant = JSON.stringify(pref); dessiner(); document.getElementById("menu-actions").classList.add("arrange"); zone.hidden = false; document.getElementById("menu-actions").scrollTop = 0; zone.querySelector(".ar-p").focus({ preventScroll: true }); }
  function fermer() { zone.hidden = true; zone.innerHTML = ""; document.getElementById("menu-actions").classList.remove("arrange"); document.getElementById("menu-actions").scrollTop = 0; document.getElementById("btnArranger").focus({ preventScroll: true }); }
  function garder() { try { localStorage.setItem(cle, JSON.stringify(pref)); } catch (e) {} }
  async function terminer() {
    lire(); if (JSON.stringify(pref) === avant) return fermer();
    pref.t = Date.now(); garder(); appliquer(); fermer();
    var r = await sb.auth.updateUser({ data: { qg_menu: pref } }).catch(function (e) { return { error: e }; });
    if (r.error) conf.dire("Menu rangé", "Seulement sur cet appareil pour l'instant"); else conf.dire("Menu rangé", "Pareil sur tes autres appareils");
  }
  var conf = null;
  function installer(c) {
    conf = c; sb = c.sb; zone = document.createElement("div"); zone.id = "menu-arranger"; zone.hidden = true;
    document.getElementById("menu-univers").after(zone);
    var btn = document.getElementById("btnArranger"); btn.insertAdjacentHTML("afterbegin", REGLAGES); btn.addEventListener("click", ouvrir);
    // stopPropagation : une ligne redessinée ne doit pas passer pour un clic hors du menu
    zone.addEventListener("click", function (e) { e.stopPropagation();
      var o = e.target.closest(".ar-o"); if (o) { lire(); var l = o.closest(".ar-l"), k = l.dataset.k, i = pref.c.indexOf(k); if (i > -1) pref.c.splice(i, 1); else pref.c.push(k);
        l.outerHTML = ligne(l.closest(".ar-b").dataset.zone, k); zone.querySelector('.ar-l[data-k="' + k + '"] .ar-o').focus(); return; }
      if (e.target.closest(".ar-ok")) return terminer();
      if (e.target.closest(".ar-annuler")) { pref = JSON.parse(avant); return fermer(); }
      if (e.target.closest(".ar-zero")) { pref = propre({ t: pref.t }); dessiner(); } });
    zone.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.stopPropagation(); pref = JSON.parse(avant); return fermer(); }
      var p = e.target.closest(".ar-p"); if (!p || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return; e.preventDefault();
      var l = p.closest("li"), v = e.key === "ArrowUp" ? l.previousElementSibling : l.nextElementSibling; if (!v) return;
      if (e.key === "ArrowUp") v.before(l); else v.after(l); p.focus(); });
    // Glisser, à la souris ou au doigt : la ligne prend la place de celle qu'elle dépasse
    zone.addEventListener("pointerdown", function (e) {
      var p = e.target.closest(".ar-p"); if (!p || e.button) return; e.preventDefault(); p.focus({ preventScroll: true });
      var l = p.closest("li"), menu = document.getElementById("menu-actions"); l.classList.add("bouge");
      var bouge = function (ev) { if (ev.pointerId !== e.pointerId) return; var y = ev.clientY, m = menu.getBoundingClientRect();
        if (y < m.top + 40) menu.scrollTop -= 10; else if (y > m.bottom - 40) menu.scrollTop += 10;
        var a = l.previousElementSibling, b = l.nextElementSibling, r;
        if (a && (r = a.getBoundingClientRect(), y < r.top + r.height / 2)) a.before(l); else if (b && (r = b.getBoundingClientRect(), y > r.top + r.height / 2)) b.after(l); };
      var fin = function (ev) { if (ev.pointerId !== e.pointerId) return; l.classList.remove("bouge"); removeEventListener("pointermove", bouge); removeEventListener("pointerup", fin); removeEventListener("pointercancel", fin); };
      addEventListener("pointermove", bouge); addEventListener("pointerup", fin); addEventListener("pointercancel", fin); });
  }
  // Au démarrage : le rangement de cet appareil tout de suite, puis celui du compte s'il est plus récent
  async function charger(email) {
    cle = "qg-menu:" + email; var l = null; try { l = JSON.parse(localStorage.getItem(cle)); } catch (e) {}
    pref = propre(l); appliquer();
    var r = await sb.auth.getUser().catch(function () { return {}; }), d = r.data && r.data.user && (r.data.user.user_metadata || {}).qg_menu;
    if (d && +d.t > pref.t && zone.hidden) { pref = propre(d); garder(); appliquer(); }
  }
  return { installer: installer, charger: charger };
})();
