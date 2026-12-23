/* QG : la recherche rapide. On tape un nom, un téléphone, un numéro de devis ou une référence,
   tout ce qui s'y rapporte sort d'un coup, rangé par univers et par couleur. Lecture seule. */
window.QGChercher = (function () {
  "use strict";
  var I = QGNav.ICONES, esc = QGNav.esc, conf = null, z, champ, liste, res = [], pos = 0, avant = null, plus = { sav: null, factures: null }, charge = false;
  var plat = function (t) { return String(t == null ? "" : t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); };
  var chiffres = function (t) { return String(t || "").replace(/\D/g, ""); };
  var euro = function (n) { return (Number(n) || 0).toLocaleString("fr-FR", { maximumFractionDigits: 0 }) + " €"; };
  var STD = { brouillon: "à valider", valide: "à envoyer", envoye: "envoyé", accepte: "signé", refuse: "refusé", expire: "expiré", annule: "annulé" };
  var STS = { nouveau: "à planifier", planifie: "planifié", en_cours: "en cours", resolu: "réglé", annule: "annulé" };
  var STC = { visite: "visite technique", demarches: "démarches", pose: "pose", mise_en_service: "mise en service", termine: "terminé" };
  var RACC = [
    { zone: "cedyan", ico: "plus", t: "Faire un devis", mots: "nouveau creer", go: { page: "devis.html?nouveau" } },
    { zone: "cedyan", ico: "demandes", t: "Demandes du site", mots: "clients appeler rappeler prospects", go: { zone: "cedyan", etape: "site" } },
    { zone: "cedyan", ico: "devis", t: "Devis", mots: "valider envoyer", go: { page: "devis.html" } },
    { zone: "cedyan", ico: "paiements", t: "Paiements", mots: "factures impayes retard argent", go: { page: "paiements.html" } },
    { zone: "enr", ico: "agenda", t: "Agenda", mots: "rendez-vous rdv semaine tache", go: { page: "agenda.html" } },
    { zone: "enr", ico: "sav", t: "SAV", mots: "planifier panne depannage intervention", go: { page: "sav.html" } },
    { zone: "enr", ico: "chantiers", t: "Chantiers", mots: "pose visite maison", go: { page: "chantiers.html" } },
    { zone: "enr", ico: "terrain", t: "Équipe terrain", mots: "poseur technicien", go: { page: "terrain.html" } },
    { zone: "stock", ico: "stock", t: "Produits en stock", mots: "quantite materiel", go: { page: "stock.html" } },
    { zone: "stock", ico: "livraisons", t: "Ranger une livraison", mots: "reception bon photo", go: { page: "stock.html?v=reception" } },
    { zone: "stock", ico: "commandes", t: "À commander", mots: "fournisseur alerte", go: { page: "stock.html?v=commandes" } },
    { zone: "stock", ico: "inventaire", t: "Inventaire", mots: "compter", go: { page: "stock.html?v=inventaire" } },
  ];
  function index() {
    var D = conf.donnees(), L = [];
    var tel = function (c) { return chiffres((c || {}).telephone); };
    D.demandes.forEach(function (d) { var c = d.contact || {}; if (d.type === "compte-pro") return;
      var dv = D.devis.find(function (v) { return v.demande_id === d.id && v.statut !== "annule"; }); if (dv) return; // son devis sort déjà
      L.push({ zone: "cedyan", ico: "demandes", type: "Demande", t: c.nom || c.entreprise || c.telephone || "Client", s: [c.commune, c.telephone].filter(Boolean).join(" · "), x: [c.entreprise, c.email], n: tel(c), d: d.created_at,
        go: d.statut === "nouveau" || d.statut === "en_cours" || d.statut === "a_valider" ? { zone: "cedyan", etape: "site", demande: d.id } : { dehors: conf.site + "/dashboard.html#demandes" } }); });
    D.devis.forEach(function (v) { var dem = D.demandes.find(function (d) { return d.id === v.demande_id; }) || {}, c = Object.assign({}, dem.contact, (v.demande || {}).contact || v.contact);
      L.push({ zone: "cedyan", ico: "devis", type: "Devis", t: c.nom || c.entreprise || "Client", s: [v.numero || "brouillon", STD[v.statut] || v.statut, +v.total_ttc ? euro(v.total_ttc) : ""].filter(Boolean).join(" · "), x: [c.entreprise, c.email, c.commune, v.numero], n: tel(c), d: v.created_at, go: { page: "devis.html?d=" + encodeURIComponent(v.id) } }); });
    (plus.factures || D.impayes).forEach(function (f) {
      L.push({ zone: "cedyan", ico: "paiements", type: "Facture", t: f.client_nom || "Client", s: [f.ref, f.statut === "payee" ? "payée" : euro(f.reste_a_payer) + " à encaisser"].filter(Boolean).join(" · "), x: [f.email], n: tel(f), d: f.echeance, go: { page: "paiements.html?q=" + encodeURIComponent(f.client_nom || "") } }); });
    (plus.sav || D.sav).forEach(function (s) {
      L.push({ zone: "enr", ico: "sav", type: "SAV", t: s.nom || "Client", s: [s.numero, STS[s.statut] || s.statut, s.commune].filter(Boolean).join(" · "), x: [s.email], n: tel(s), d: s.created_at, go: { page: "sav.html?s=" + encodeURIComponent(s.id) } }); });
    D.chantiers.forEach(function (c) {
      L.push({ zone: "enr", ico: "chantiers", type: "Chantier", t: c.client_nom || "Client", s: [c.numero, STC[c.etape] || c.etape, c.commune].filter(Boolean).join(" · "), x: [], n: tel(c), d: c.created_at, go: { page: "chantiers.html?c=" + encodeURIComponent(c.id) } }); });
    D.stock.forEach(function (s) {
      L.push({ zone: "stock", ico: "stock", type: "Produit", t: s.libelle || s.ref, s: s.ref + " · " + (Number(s.disponible) || 0).toLocaleString("fr-FR") + " dispo", x: [], n: "", go: { page: "stock.html?q=" + encodeURIComponent(s.ref) } }); });
    L.forEach(function (e) { e.p = plat([e.t, e.s, e.type].concat(e.x).join(" ")); e.pt = plat(e.t); });
    return L;
  }
  var IDX = [];
  function filtrer(q) {
    var mots = plat(q).split(/\s+/).filter(Boolean), num = /^[\d\s.+-]+$/.test(q.trim()) ? chiffres(q).replace(/^(?:00)?590(?=\d{6})/, "").replace(/^0/, "") : "";
    if (!mots.length) return RACC.map(function (r) { return Object.assign({ type: "Aller à" }, r); });
    var pages = RACC.filter(function (r) { var p = plat(r.t + " " + r.mots); return mots.every(function (m) { return p.split(/[\s-]+/).some(function (w) { return w.indexOf(m) === 0; }); }); }).slice(0, 4).map(function (r) { return Object.assign({ type: "Aller à" }, r); });
    var note = function (e) {
      if (num.length >= 4 && e.n && e.n.indexOf(num) > -1) return 100;
      if (!mots.every(function (m) { return e.p.indexOf(m) > -1; })) return 0;
      return 10 + (e.pt.indexOf(mots[0]) === 0 ? 20 : 0) + (mots.every(function (m) { return (" " + e.pt).indexOf(" " + m) > -1; }) ? 20 : 0); };
    var par = {};
    IDX.map(function (e) { return { e: e, n: note(e) }; }).filter(function (o) { return o.n; })
      .sort(function (a, b) { return b.n - a.n || String(b.e.d || "").localeCompare(String(a.e.d || "")); })
      .forEach(function (o) { var g = par[o.e.zone] = par[o.e.zone] || { max: 0, l: [], tot: 0 }; g.max = Math.max(g.max, o.n); g.tot++; if (g.l.length < 7) g.l.push(o.e); });
    var out = pages;
    ["cedyan", "enr", "stock"].filter(function (k) { return par[k]; }).sort(function (a, b) { return par[b].max - par[a].max; }).forEach(function (k) { if (par[k].tot > par[k].l.length) par[k].l[par[k].l.length - 1].reste = par[k].tot - par[k].l.length; out = out.concat(par[k].l); });
    return out;
  }
  function dessiner() {
    IDX.forEach(function (e) { delete e.reste; });
    var q = champ.value; res = filtrer(q); pos = Math.min(pos, Math.max(0, res.length - 1)); var grp = null;
    liste.innerHTML = res.length ? res.map(function (e, i) { var cle = (e.type === "Aller à" && q.trim() ? "a" : "") + e.zone, tete = "";
      if (cle !== grp) { grp = cle; tete = '<p class="ch-g" data-zone="' + e.zone + '"><i>' + I[e.zone] + "</i>" + QGNav.UNIVERS[e.zone].nom + "</p>"; }
      return tete + '<button type="button" role="option" class="ch-l" data-zone="' + e.zone + '" data-i="' + i + '" id="ch-' + i + '" aria-selected="' + (i === pos) + '"><i>' + I[e.ico] + "</i><span>" + esc(e.t) + (e.s ? "<small>" + esc(e.s) + "</small>" : "") + "</span><em>" + esc(e.type) + "</em></button>" +
        (e.reste ? '<p class="ch-r">et ' + e.reste + " de plus : précise ta recherche</p>" : ""); }).join("")
      : '<p class="ch-v">Rien trouvé pour « ' + esc(q) + " ».<br>Essaie un nom, un téléphone, un numéro de devis ou une référence.</p>";
    champ.setAttribute("aria-activedescendant", res.length ? "ch-" + pos : "");
  }
  function bouger(d) { if (!res.length) return; pos = (pos + d + res.length) % res.length;
    liste.querySelectorAll(".ch-l").forEach(function (b, i) { b.setAttribute("aria-selected", String(i === pos)); if (i === pos) b.scrollIntoView({ block: "nearest" }); }); champ.setAttribute("aria-activedescendant", "ch-" + pos); }
  function choisir(i) { var e = res[i]; if (!e) return; avant = null; fermer(); champ.blur(); if (e.go.dehors) window.open(e.go.dehors, "_blank", "noopener"); else conf.aller(e.go); }
  function fermer() { z.hidden = true; if (avant && avant.focus) avant.focus({ preventScroll: true }); }
  async function archives() { // SAV réglés et factures payées : lus une fois, à la première recherche
    if (charge) return; charge = true;
    var r = await Promise.all([
      conf.sb.from("sav").select("id,numero,nom,email,telephone,commune,statut,created_at").order("created_at", { ascending: false }).limit(1000),
      conf.sb.from("factures").select("id,ref,client_nom,email,telephone,reste_a_payer,echeance,statut").neq("statut", "annulee").order("echeance", { ascending: false }).limit(1000)]).catch(function () { return []; });
    if (r[0] && !r[0].error) plus.sav = r[0].data; if (r[1] && !r[1].error) plus.factures = r[1].data;
    if (!r[0] || r[0].error || r[1].error) charge = false;
    if (!z.hidden) { IDX = index(); dessiner(); }
  }
  function ouvrir() {
    if (!conf || !conf.pret()) return; if (z.hidden) avant = document.activeElement;
    IDX = index(); pos = 0; champ.value = ""; z.hidden = false; dessiner(); liste.scrollTop = 0; champ.focus(); archives();
  }
  function installer(c) {
    conf = c; z = document.createElement("section"); z.id = "chercher"; z.hidden = true; z.setAttribute("role", "dialog"); z.setAttribute("aria-modal", "true"); z.setAttribute("aria-label", "Rechercher dans le QG");
    z.innerHTML = '<div class="ch-c"><div class="ch-t">' + I.chercher + '<input id="ch-q" type="text" inputmode="search" enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="ch-liste" aria-label="Rechercher" placeholder="Un client, un téléphone, un devis, un produit"><button type="button" class="ch-x">Fermer</button></div><div id="ch-liste" role="listbox" aria-label="Résultats"></div></div>';
    document.body.appendChild(z); champ = z.querySelector("input"); liste = z.querySelector("#ch-liste");
    champ.addEventListener("input", function () { pos = 0; dessiner(); liste.scrollTop = 0; });
    z.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); bouger(1); } else if (e.key === "ArrowUp") { e.preventDefault(); bouger(-1); }
      else if (e.key === "Enter" && e.target === champ) { e.preventDefault(); choisir(pos); }
      else if (e.key === "Escape") { e.stopPropagation(); fermer(); }
      else if (e.key === "Tab") { e.preventDefault(); champ.focus(); } });
    z.addEventListener("click", function (e) { var b = e.target.closest("[data-i]"); if (b) choisir(+b.dataset.i); else if (e.target === z || e.target.closest(".ch-x")) fermer(); });
  }
  return { installer: installer, ouvrir: ouvrir };
})();
