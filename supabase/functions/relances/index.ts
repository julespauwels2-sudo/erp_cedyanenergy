// Relances automatiques des devis envoyés (lancée chaque matin de semaine à 9 h par le robot de la base).
// Règles : 1re relance à J+3, 2e à J+7, tâche « à appeler » pour Yann à J+14, rappel 3 jours avant la fin de validité,
// devis expiré le lendemain de sa date limite. Tout s'arrête dès que le client accepte, refuse, ou que Yann stoppe les relances.
// Un seul e-mail par devis et par jour, jamais le week-end.
// Déc. 2026 : la fonction lance aussi le suivi des DEMANDES (fonction « suivi ») et met dans le récap
// les clients à rappeler aujourd'hui (tâches de l'agenda liées à une demande).
import { createClient } from "npm:@supabase/supabase-js@2";
import { envoyerEmail, gabarit, bouton, esc, euro, dateFr, site } from "./courrier.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
const TZ = "America/Guadeloupe";
const jourLocal = (d: Date | string = new Date()) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }); // AAAA-MM-JJ
const ecart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000); // jours de a à b

// Textes par défaut. Variables : {nom} {numero} {total} {date} {date_envoi} {produits} {projet} {recup} {signature}
// r1 a deux versions : le client a déjà ouvert son devis (vu) ou pas encore (non_vu).
const DEFAUTS = {
  actif: true, jour1: 3, jour2: 7, jour_appel: 14, jours_avant_fin: 3, signature: "Yann, de Cedyan Energy",
  r1_sujet: "Une question sur votre devis {numero} ?",
  r1_texte_vu: "Vous avez pu consulter votre devis pour {produits} ({total} TTC). Avez-vous des questions, ou souhaitez-vous ajuster quelque chose ? Une autre quantité, un autre modèle, un délai différent : nous adaptons le devis en quelques minutes.",
  r1_texte_non_vu: "Je reviens vers vous au sujet de votre devis pour {produits} ({total} TTC), envoyé le {date_envoi}. Il s'est peut-être glissé dans vos courriers indésirables : vous le retrouvez en un clic ci-dessous.",
  r2_sujet: "Votre devis {numero} est toujours valable",
  r2_texte: "Votre devis pour {produits} reste valable jusqu'au {date}. Dès votre accord, nous réservons le matériel{recup}. Si votre {projet} a évolué ou si vous avez reçu une autre proposition, dites-le-nous simplement en répondant à cet e-mail : nous ferons au mieux.",
  r3_sujet: "Dernier rappel : votre devis {numero} expire le {date}",
  r3_texte: "Votre devis pour {produits} ({total} TTC) arrive à échéance le {date}. Après cette date, les prix et la disponibilité peuvent évoluer. Pour le valider, un simple clic suffit. Et si vous avez besoin d'un peu plus de temps, répondez-moi : je peux le prolonger.",
};

// « 2 × Onduleur Huawei 6 kW et 4 × Batterie US5000, et 3 autres produits » : les lignes les plus importantes du devis
function resumeProduits(lignes: Any[]) {
  const propre = (t: string) => String(t || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const tri = [...lignes].filter((l) => l.libelle).sort((a, b) => (b.prix_unitaire || 0) * b.quantite - (a.prix_unitaire || 0) * a.quantite);
  if (!tri.length) return "votre matériel";
  const tete = tri.slice(0, 2).map((l) => (l.quantite > 1 ? `${l.quantite} × ` : "") + propre(l.libelle));
  const reste = tri.length - tete.length;
  return tete.join(" et ") + (reste > 0 ? `, et ${reste} autre${reste > 1 ? "s" : ""} produit${reste > 1 ? "s" : ""}` : "");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405 });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: ok } = await sb.rpc("verifier_cle_cron", { cle: req.headers.get("x-cle-cron") || "" });
  if (ok !== true) return new Response("Accès refusé", { status: 403 });

  const { data: regl } = await sb.from("reglages").select("valeur").eq("cle", "relances").maybeSingle();
  const R = { ...DEFAUTS, ...((regl?.valeur as Record<string, unknown>) || {}) } as typeof DEFAUTS;
  if (!R.actif) return Response.json({ ok: true, inactif: true });

  const auj = jourLocal();
  const { data: liste, error } = await sb.from("devis")
    .select("id,numero,total_ttc,valide_jusqu,envoye_le,envoye_a,jeton_acceptation,relance1_le,relance2_le,relance_exp_le,a_appeler,appel_fait_le,demande_id,vu_le,demande:demandes(contact,profil,livraison)")
    .eq("statut", "envoye").eq("relances_stop", false).limit(500);
  if (error) return Response.json({ erreur: error.message }, { status: 500 });

  const bilan = { relances: [] as string[], appels: [] as string[], expires: [] as string[], erreurs: [] as string[], demarches: [] as string[] };
  const maintenant = new Date().toISOString();

  for (const d of liste || []) {
    const c = (d as Any).demande?.contact || {};
    const client = c.entreprise || c.nom || d.envoye_a || "Client";
    const ligne = `${d.numero || "Devis"}, ${client} (${euro(d.total_ttc)})`;
    // 1. Expiré : on le classe, plus de relance
    if (d.valide_jusqu && d.valide_jusqu < auj) {
      await sb.from("devis").update({ statut: "expire", a_appeler: false, updated_at: maintenant }).eq("id", d.id).eq("statut", "envoye");
      await sb.from("demandes").update({ statut: "expire", updated_at: maintenant }).eq("id", d.demande_id);
      bilan.expires.push(ligne); continue;
    }
    const jours = d.envoye_le ? ecart(jourLocal(d.envoye_le), auj) : 0;
    const avantFin = d.valide_jusqu ? ecart(auj, d.valide_jusqu) : 99;
    const dejaAujourdhui = [d.relance1_le, d.relance2_le, d.relance_exp_le].some((x) => x && jourLocal(x) === auj);

    // 2. Quel e-mail envoyer aujourd'hui (un seul au maximum)
    let quoi: "r1" | "r2" | "r3" | null = null;
    if (!dejaAujourdhui) {
      if (!d.relance_exp_le && avantFin <= R.jours_avant_fin && jours >= R.jour1) quoi = "r3";
      else if (!d.relance1_le && jours >= R.jour1) quoi = "r1";
      else if (d.relance1_le && !d.relance2_le && jours >= R.jour2 && ecart(jourLocal(d.relance1_le), auj) >= 2) quoi = "r2";
    }
    if (quoi && d.envoye_a) {
      const dem = (d as Any).demande || {};
      const { data: lignes } = await sb.from("devis_lignes").select("libelle,quantite,prix_unitaire").eq("devis_id", d.id);
      const liv = dem.livraison || {};
      const recup = liv.mode === "retrait" ? ", prêt à être retiré à notre magasin de Baie-Mahault" : liv.mode === "livraison" ? `, et nous organisons la livraison${liv.commune ? " à " + liv.commune : ""}` : "";
      const vars: Record<string, string> = {
        nom: c.nom || "", numero: d.numero || "", total: euro(d.total_ttc), date: dateFr(d.valide_jusqu), date_envoi: dateFr(d.envoye_le),
        produits: resumeProduits(lignes || []), projet: dem.profil === "pro" ? "chantier" : "projet", recup, signature: R.signature,
      };
      const remplir = (t: string) => String(t || "").replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
      const cleTexte = quoi === "r1" ? (d.vu_le ? "r1_texte_vu" : "r1_texte_non_vu") : quoi + "_texte";
      const sujet = remplir((R as Any)[quoi + "_sujet"]);
      const lien = `${site()}/accepter.html?t=${d.jeton_acceptation}`;
      const html = gabarit(esc(sujet), `<p>Bonjour${c.nom ? " " + esc(c.nom) : ""},</p><p>${esc(remplir((R as Any)[cleTexte]))}</p>${bouton(lien, "Voir et accepter mon devis")}<p>Une question ? Répondez simplement à cet e-mail ou appelez-nous au 0590 32 15 20.</p><p>Bien à vous,<br>${esc(R.signature)}</p>`);
      const r = await envoyerEmail({ a: d.envoye_a, sujet, html, repondreA: Deno.env.get("PATRON_EMAIL") || undefined });
      if (r.ok) {
        const champ = quoi === "r1" ? "relance1_le" : quoi === "r2" ? "relance2_le" : "relance_exp_le";
        await sb.from("devis").update({ [champ]: maintenant, updated_at: maintenant }).eq("id", d.id);
        bilan.relances.push(`${ligne} : ${quoi === "r1" ? "1re relance" : quoi === "r2" ? "2e relance" : "rappel avant expiration"}`);
      } else bilan.erreurs.push(`${ligne} : e-mail non parti (${r.detail || "erreur"})`);
    }

    // 3. Toujours pas de réponse après J+14 : Yann appelle
    if (!d.a_appeler && !d.appel_fait_le && jours >= R.jour_appel) {
      await sb.from("devis").update({ a_appeler: true, updated_at: maintenant }).eq("id", d.id);
      bilan.appels.push(`${ligne}${c.telephone ? ", tél. " + c.telephone : ""}`);
    }
  }

  // 4. Suivi des demandes (gens qui se renseignent) : relances automatiques prévues aujourd'hui
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/suivi`, { method: "POST", headers: { "Content-Type": "application/json", "x-cle-cron": req.headers.get("x-cle-cron") || "" }, body: JSON.stringify({ action: "quotidien" }) });
    const j = await r.json().catch(() => ({}));
    (j.relances || []).forEach((x: string) => bilan.relances.push(`${x} : relance de sa demande (il se renseignait)`));
    (j.erreurs || []).forEach((x: string) => bilan.erreurs.push(x));
  } catch (e) { bilan.erreurs.push("Suivi des demandes : " + (e as Error).message); }
  // 5. Clients à rappeler aujourd'hui (tâches de l'agenda liées à une demande)
  const { data: rappels } = await sb.from("agenda").select("titre").eq("type", "tache").eq("fait", false).lte("jour", auj).like("notes", "demande:%").limit(50);
  (rappels || []).forEach((t) => bilan.appels.push(t.titre));

  // Démarches des chantiers envoyées depuis plus de 3 semaines sans réponse : à relancer
  const { data: ch } = await sb.from("chantiers").select("numero,client_nom,demarches").in("etape", ["visite", "demarches", "pose", "mise_en_service"]).limit(500);
  for (const c of ch || []) for (const d of (c.demarches || []) as Any[]) {
    if (d.statut === "envoye" && d.date && ecart(String(d.date).slice(0, 10), auj) >= 21) bilan.demarches.push(`${c.numero}, ${c.client_nom} : ${d.nom} (envoyée le ${dateFr(d.date)})`);
  }
  // Un récapitulatif à Yann, seulement s'il s'est passé quelque chose (et au plus une fois par semaine pour les démarches seules, le lundi)
  const lundi = new Date(new Date().toLocaleString("en-US", { timeZone: TZ })).getDay() === 1;
  if (!lundi && !(bilan.relances.length + bilan.appels.length + bilan.expires.length + bilan.erreurs.length)) bilan.demarches.length = 0;
  const total = bilan.relances.length + bilan.appels.length + bilan.expires.length + bilan.erreurs.length + bilan.demarches.length;
  if (total) {
    const bloc = (titre: string, l: string[]) => l.length ? `<p style="margin:16px 0 6px"><b>${titre}</b></p><ul style="margin:0;padding-left:18px">${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
    await envoyerEmail({ a: Deno.env.get("PATRON_EMAIL") || "", sujet: `Relances du jour : ${bilan.relances.length} envoyée(s)${bilan.appels.length ? `, ${bilan.appels.length} client(s) à appeler` : ""}`,
      html: gabarit("Relances du jour", `${bloc("📞 À appeler aujourd'hui", bilan.appels)}${bloc("✉️ Relances envoyées automatiquement", bilan.relances)}${bloc("⌛ Devis expirés", bilan.expires)}${bloc("📂 Démarches à relancer (mairie, EDF, Consuel…)", bilan.demarches)}${bloc("⚠️ Problèmes", bilan.erreurs)}${bouton(site() + "/dashboard.html", "Ouvrir le tableau de bord", "#14551f", "#ffffff")}`) });
  }
  return Response.json({ ok: true, ...bilan });
});
