// Pont vers Dolibarr depuis les pages du QG (la clé Dolibarr reste côté serveur, jamais ici).
// Cedyan Energy = matériel. ENR Pose = main-d'œuvre (chantiers, SAV).
window.QGDoli = (() => {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const eur = (n) => (Number(n) || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
  const date = (d) => d ? new Date(d + (String(d).length === 10 ? "T12:00:00" : "")).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "";
  const STATUT = { impayee: "À payer", payee: "Payée ✓", annulee: "Annulée", brouillon: "Brouillon" };
  const TYPE = { acompte: "Acompte", solde: "Solde", sav: "SAV", vente: "Vente" };

  async function appeler(sb, action, corps = {}) {
    try {
      const { data, error } = await sb.functions.invoke("dolibarr", { body: { action, ...corps } });
      if (data && data.ok) return data;
      let msg = data?.erreur;
      if (!msg && error?.context?.json) { try { msg = (await error.context.json()).erreur; } catch { /* rien */ } }
      return { ok: false, erreur: msg || error?.message || "Dolibarr ne répond pas pour le moment." };
    } catch (e) { return { ok: false, erreur: e.message || String(e) }; }
  }

  const enRetard = (f) => f.statut === "impayee" && f.echeance && f.echeance < new Date().toISOString().slice(0, 10);
  const joursRetard = (f) => Math.max(0, Math.floor((Date.now() - Date.parse(f.echeance + "T12:00:00")) / 86400000));

  // Petite ligne lisible pour une facture
  const ligne = (f) => `<li style="display:flex;justify-content:space-between;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #eef2ee">
    <span><b>${esc(TYPE[f.type] || "Facture")} ${esc(f.ref || "")}</b><br><span class="meta">${eur(f.total_ttc)}${f.statut === "impayee" ? " · reste " + eur(f.reste_a_payer) : ""}${f.echeance && f.statut === "impayee" ? " · échéance " + date(f.echeance) : ""}</span></span>
    <span style="font-weight:700;color:${f.statut === "payee" ? "#218034" : enRetard(f) ? "#c0392b" : "#56665b"}">${enRetard(f) ? "En retard (" + joursRetard(f) + " j)" : STATUT[f.statut] || f.statut}</span></li>`;

  return { appeler, ligne, enRetard, joursRetard, eur, date, esc, TYPE, STATUT };
})();
