// Pilotage : le récap du matin (jours de semaine, 7 h 30) et le bilan de la semaine (vendredi, 17 h), envoyés à Yann.
// Lancée par le robot de la base (clé secrète), comme les relances.
import { createClient } from "npm:@supabase/supabase-js@2";
import { envoyerEmail, envoyerWhatsApp, gabarit, bouton, esc, euro } from "./courrier.ts";

const TZ = "America/Guadeloupe";
const QG = "https://qg.cedyan-energy.net";
const jourLocal = (d: Date | string = new Date()) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
// Minuit en Guadeloupe (UTC-4, pas d'heure d'été) exprimé en UTC
const minuitLocal = (jour: string) => new Date(jour + "T04:00:00Z");
const heure = (d: string) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const pl = (n: number, s: string, p?: string) => `${n} ${n > 1 ? (p || s + "s") : s}`;
const somme = (l: any[]) => l.reduce((a, d) => a + (Number(d.total_ttc) || 0), 0);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405 });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: ok } = await sb.rpc("verifier_cle_cron", { cle: req.headers.get("x-cle-cron") || "" });
  if (ok !== true) return new Response("Accès refusé", { status: 403 });
  const p = await req.json().catch(() => ({}));
  const destinataire = p.test_email || Deno.env.get("PATRON_EMAIL") || "";
  const auj = jourLocal(), debut = minuitLocal(auj), fin = new Date(debut.getTime() + 86400000);
  const ligne = (t: string, n: number, detail = "") => n ? `<tr><td style="padding:6px 12px 6px 0;font-size:22px;font-weight:bold;color:#14551f;text-align:right;width:44px">${n}</td><td style="padding:6px 0">${t}${detail ? `<br><span style="color:#56665b;font-size:13px">${detail}</span>` : ""}</td></tr>` : "";
  const bloc = (titre: string, lignes: string) => lignes ? `<p style="margin:18px 0 4px;font-weight:bold">${titre}</p><table style="border-collapse:collapse">${lignes}</table>` : "";

  /* ---------- Récap du matin ---------- */
  if (p.type === "matin") {
    const [dv, kb, sv, ch, rc, st, agd, sf, fi] = await Promise.all([
      sb.from("devis").select("statut,a_appeler,total_ttc,demande:demandes(contact)").in("statut", ["brouillon", "valide", "envoye"]),
      sb.from("comptes_pro").select("entreprise,nom").eq("statut", "en_attente"),
      sb.from("sav").select("numero,nom,priorite,statut,creneau,diagnostic").in("statut", ["nouveau", "planifie", "en_cours"]),
      sb.from("chantiers").select("numero,client_nom,commune,etape,date_visite,date_pose,demarches").neq("etape", "annule").neq("etape", "termine"),
      sb.from("stock_receptions").select("id", { count: "exact", head: true }).eq("statut", "a_valider"),
      sb.from("stock_vue").select("libelle,disponible,seuil_alerte,en_alerte").eq("en_alerte", true).not("seuil_alerte", "is", null),
      sb.from("agenda").select("type,titre,jour,heure_debut,lieu,fait").or(`jour.eq.${auj},and(type.eq.tache,fait.eq.false,jour.lte.${auj}),and(type.eq.tache,fait.eq.false,jour.is.null)`),
      sb.from("sav").select("facture").not("facture", "is", null),
      sb.from("factures").select("client_nom,reste_a_payer,echeance").eq("statut", "impayee").lt("echeance", auj).order("echeance"),
    ]);
    const AG = agd.data || [], rdvs = AG.filter((x) => x.type === "rdv" && x.jour === auj), taches = AG.filter((x) => x.type === "tache" && !x.fait);
    const aFacturer = (sf.data || []).filter((x: any) => x.facture?.prise_en_charge === "payant" && (x.facture?.statut || "a_facturer") === "a_facturer");
    const retard = fi.error ? [] : (fi.data || []);
    const totalRetard = retard.reduce((a: number, f: any) => a + (Number(f.reste_a_payer) || 0), 0);
    const D = dv.data || [], S = sv.data || [], C = ch.data || [];
    const aValider = D.filter((d) => d.statut === "brouillon"), aEnvoyer = D.filter((d) => d.statut === "valide"), aAppeler = D.filter((d) => d.statut === "envoye" && d.a_appeler);
    const savUrg = S.filter((s) => s.statut === "nouveau" && s.priorite === "urgent"), savNouv = S.filter((s) => s.statut === "nouveau" && s.priorite !== "urgent");
    const savJour = S.filter((s) => s.creneau && new Date(s.creneau) >= debut && new Date(s.creneau) < fin);
    const visites = C.filter((c) => c.date_visite && new Date(c.date_visite) >= debut && new Date(c.date_visite) < fin);
    const poses = C.filter((c) => c.date_pose === auj);
    const demarches = C.flatMap((c) => (c.demarches || []).filter((d: any) => d.statut === "envoye" && d.date && (Date.parse(auj) - Date.parse(String(d.date).slice(0, 10))) / 86400000 >= 21).map((d: any) => `${c.client_nom} : ${d.nom}`));
    const alertes = st.data || [];
    const nomC = (d: any) => d.demande?.contact?.entreprise || d.demande?.contact?.nom || "client";
    const agenda = [...savJour.map((s) => `${heure(s.creneau)} · SAV chez ${s.nom || "client"}${s.diagnostic?.resume ? " (" + s.diagnostic.resume + ")" : ""}`),
      ...rdvs.map((r) => `${r.heure_debut ? String(r.heure_debut).slice(0, 5).replace(":", "h") + " · " : ""}${r.titre}${r.lieu ? " (" + r.lieu + ")" : ""}`),
      ...visites.map((c) => `Visite technique chez ${c.client_nom}${c.commune ? ", " + c.commune : ""}`),
      ...poses.map((c) => `Pose chez ${c.client_nom}${c.commune ? ", " + c.commune : ""}`)];
    const urgent = bloc("🔴 D'abord",
      ligne("SAV urgent" + (savUrg.length > 1 ? "s" : "") + " à rappeler", savUrg.length, esc(savUrg.map((s) => s.nom || s.numero).join(", "))) +
      ligne("paiement" + (retard.length > 1 ? "s" : "") + " en retard (" + euro(totalRetard) + ")", retard.length, esc(retard.slice(0, 4).map((f: any) => f.client_nom || "client").join(", "))));
    const faire = bloc("À faire aujourd'hui",
      ligne("devis à valider (préparés automatiquement)", aValider.length) + ligne("devis validés à envoyer", aEnvoyer.length) +
      ligne("client(s) à appeler (devis sans réponse)", aAppeler.length, esc(aAppeler.slice(0, 4).map(nomC).join(", "))) +
      ligne("Kbis à valider", (kb.data || []).length, esc((kb.data || []).map((k: any) => k.entreprise || k.nom).join(", "))) +
      ligne("demande(s) SAV à traiter", savNouv.length) + ligne("livraison(s) à valider en stock", rc.count || 0) +
      ligne("produit(s) sous le seuil d'alerte", alertes.length, esc(alertes.slice(0, 4).map((a: any) => a.libelle).join(", "))) +
      ligne("démarche(s) de chantier à relancer", demarches.length, esc(demarches.slice(0, 3).join(" · "))) +
      ligne("tâche(s) de l'agenda", taches.length, esc(taches.slice(0, 4).map((t) => t.titre).join(" · "))) +
      ligne("SAV payant(s) à facturer", aFacturer.length));
    const ag = agenda.length ? `<p style="margin:18px 0 4px;font-weight:bold">📅 Au programme</p><ul style="margin:0;padding-left:18px">${agenda.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : "";
    const rien = !urgent && !faire && !ag;
    const titre = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: TZ });
    const html = gabarit(`Bonjour Yann, voici ta journée`, `<p style="color:#56665b;margin-top:-8px">${esc(titre.charAt(0).toUpperCase() + titre.slice(1))}</p>${rien ? "<p>Rien d'urgent ce matin : tout est à jour. Bonne journée !</p>" : urgent + ag + faire}${bouton(QG, "Ouvrir le QG", "#14551f", "#ffffff")}${retard.length ? bouton(QG + "/paiements.html", "Voir les paiements en retard") : ""}`);
    const nbTaches = aValider.length + aEnvoyer.length + aAppeler.length + (kb.data || []).length + savUrg.length + savNouv.length + (rc.count || 0) + retard.length;
    await envoyerEmail({ a: destinataire, sujet: savUrg.length ? `🔴 Ta journée : ${pl(savUrg.length, "SAV urgent", "SAV urgents")}, ${pl(nbTaches, "chose")} à faire` : `Ta journée : ${pl(nbTaches, "chose")} à faire${agenda.length ? ", " + pl(agenda.length, "rendez-vous", "rendez-vous") : ""}`, html });
    if (!p.test_email && (savUrg.length || nbTaches)) await envoyerWhatsApp(`QG : ${savUrg.length ? pl(savUrg.length, "SAV urgent", "SAV urgents") + ", " : ""}${retard.length ? pl(retard.length, "paiement") + " en retard, " : ""}${pl(aValider.length, "devis")} à valider, ${pl(aAppeler.length, "client")} à appeler${agenda.length ? ", " + pl(agenda.length, "rendez-vous", "rendez-vous") + " aujourd'hui" : ""}.\n${QG}`);
    return Response.json({ ok: true, taches: nbTaches, agenda: agenda.length, retards: retard.length });
  }

  /* ---------- Bilan de la semaine ---------- */
  if (p.type === "semaine") {
    const lundi = new Date(debut.getTime() - (((new Date(auj + "T12:00:00Z").getUTCDay() + 6) % 7) * 86400000));
    const avant = new Date(lundi.getTime() - 7 * 86400000);
    const [dm, dv, ch, sv, fp] = await Promise.all([
      sb.from("demandes").select("created_at,type").gte("created_at", avant.toISOString()),
      sb.from("devis").select("statut,total_ttc,envoye_le,accepte_le").or(`envoye_le.gte.${avant.toISOString()},accepte_le.gte.${avant.toISOString()}`),
      sb.from("chantiers").select("etape,kwc,date_mise_en_service").eq("etape", "termine").gte("date_mise_en_service", avant.toISOString().slice(0, 10)),
      sb.from("sav").select("statut,rapport,created_at").or(`created_at.gte.${avant.toISOString()},statut.eq.resolu`),
      sb.from("factures").select("total_ttc,statut,maj_le").eq("statut", "payee").gte("maj_le", lundi.toISOString()),
    ]);
    const dans = (d: any, a: Date, b: Date) => d && new Date(d) >= a && new Date(d) < b;
    const sem = (champ: string, l: any[], a: Date, b: Date) => l.filter((x) => dans(x[champ], a, b));
    const D = dv.data || [], fin2 = new Date(debut.getTime() + 86400000);
    const signes = sem("accepte_le", D.filter((d) => d.statut === "accepte"), lundi, fin2), signesAv = sem("accepte_le", D.filter((d) => d.statut === "accepte"), avant, lundi);
    const envoyes = sem("envoye_le", D, lundi, fin2);
    const demandes = sem("created_at", dm.data || [], lundi, fin2), demandesAv = sem("created_at", dm.data || [], avant, lundi);
    const finis = (ch.data || []).filter((c) => c.date_mise_en_service >= lundi.toISOString().slice(0, 10));
    const savTraites = (sv.data || []).filter((s) => s.statut === "resolu" && dans(s.rapport?.termine_le, lundi, fin2));
    const encaisse = fp.error ? 0 : somme(fp.data || []);
    const tendance = (a: number, b: number) => b ? (a >= b ? `↗ ${a > b ? "+" : ""}${Math.round((a - b) / b * 100)} % vs semaine dernière` : `↘ ${Math.round((a - b) / b * 100)} % vs semaine dernière`) : "";
    const carte = (t: string, v: string, s = "") => `<td style="background:#f3f6f2;border-radius:12px;padding:12px 14px;vertical-align:top"><div style="color:#56665b;font-size:13px">${t}</div><div style="font-size:22px;font-weight:bold;color:#14551f">${v}</div><div style="color:#56665b;font-size:12px">${s}</div></td>`;
    const html = gabarit("Le bilan de la semaine", `<table style="border-collapse:separate;border-spacing:8px;margin:0 -8px"><tr>${carte("Signé", euro(somme(signes)), `${pl(signes.length, "devis")} · ${tendance(somme(signes), somme(signesAv))}`)}${carte("Devis envoyés", String(envoyes.length), signes.length && envoyes.length ? `taux de signature ~${Math.round(signes.length / envoyes.length * 100)} %` : "")}</tr>
<tr>${carte("Demandes reçues", String(demandes.length), tendance(demandes.length, demandesAv.length))}${carte("Chantiers terminés", String(finis.length), finis.length ? `${finis.reduce((a, c) => a + (+c.kwc || 0), 0).toLocaleString("fr-FR")} kWc posés` : "")}</tr>
<tr>${carte("SAV réglés", String(savTraites.length))}${carte("Nouveaux SAV", String(sem("created_at", sv.data || [], lundi, fin2).length))}</tr>
<tr>${carte("Encaissé (Dolibarr)", euro(encaisse))}<td></td></tr></table>${bouton(QG, "Ouvrir le QG", "#14551f", "#ffffff")}<p>Bon week-end !</p>`);
    await envoyerEmail({ a: destinataire, sujet: `Bilan de la semaine : ${euro(somme(signes))} signés, ${pl(finis.length, "chantier")} terminé${finis.length > 1 ? "s" : ""}`, html });
    return Response.json({ ok: true, signe: somme(signes), envoyes: envoyes.length, demandes: demandes.length });
  }
  return Response.json({ erreur: "Type inconnu" }, { status: 400 });
});
