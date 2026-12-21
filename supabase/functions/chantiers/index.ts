// Chantiers ENR Pose (réservé à l'équipe).
// "bienvenue" : e-mail au client quand le chantier démarre (étapes, acompte).
// "dossier_fin" : à la mise en service, crée la fiche installation (avec son QR code SAV) et envoie au client
//   un e-mail COURT : « votre chantier est terminé, voici votre QR code et votre lien en cas de souci ».
//   Pas de photos ni de liste de matériel (retour de Yann, déc. 2026) : les photos restent dans le QG.
import { createClient } from "npm:@supabase/supabase-js@2";
import QRCode from "npm:qrcode@1.5.4";
import { cors } from "./cors.ts";
import { envoyerEmail, esc, euro, dateFr } from "./courrier.ts";
import { identiteENR, gabaritENR, boutonENR } from "./enr.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
const typeDe = (l: string) => /onduleur|inverter|sun2000|multiplus|quattro/i.test(l) ? "Onduleur" : /batter|luna|pylontech|byd|lithium/i.test(l) ? "Batterie" : /panneau|module|\bwc\b|kwc/i.test(l) ? "Panneaux" : /r[ée]gulateur|mppt/i.test(l) ? "Régulateur" : "Autre";

Deno.serve(async (req) => {
  const CORS = cors(req);
  const rep = (corps: unknown, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const utilisateur = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("authorization") || "" } } });
    const { data: eq } = await utilisateur.from("staff").select("email").limit(1);
    if (!eq || !eq.length) return rep({ erreur: "Réservé à l'équipe" }, 403);
    const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const p = await req.json().catch(() => ({}));
    const { data: c } = await sb.from("chantiers").select("*, devis:devis(numero,total_ttc)").eq("id", String(p.chantier_id || "")).single();
    if (!c) return rep({ erreur: "Chantier introuvable" }, 404);
    const enr = await identiteENR(sb), repondreA = enr.repondreA, TEL = enr.tel;

    if (p.action === "bienvenue") {
      if (!c.email) return rep({ erreur: "Pas d'e-mail pour ce client : appelez-le." }, 400);
      const total = Number(c.devis?.total_ttc) || 0, acompte = total && c.acompte_pct ? Math.round(total * c.acompte_pct) / 100 : 0;
      const html = gabaritENR(enr, "Votre projet solaire démarre", `<p>Bonjour ${esc(c.client_nom)},</p><p>Merci pour votre confiance ! Votre chantier <b>${esc(c.numero)}</b> est lancé. Voici comment ça va se passer :</p>
<ol style="padding-left:20px;line-height:1.7"><li><b>Visite technique</b> : nous passons voir votre toiture, votre compteur et votre tableau électrique. Nous vous appelons pour fixer le rendez-vous.</li>
<li><b>Démarches administratives</b> : nous nous occupons de tout (mairie, raccordement EDF, attestation de conformité, contrat de vente du surplus).</li>
<li><b>Pose</b> de votre installation.</li><li><b>Mise en service</b> : nous vous expliquons tout et vous remettons votre dossier complet.</li></ol>
${acompte ? `<p><b>Acompte :</b> ${c.acompte_pct} % du devis${c.devis?.numero ? " " + esc(c.devis.numero) : ""}, soit <b>${euro(acompte)}</b>. La facture d'acompte vous est envoyée séparément.</p>` : ""}
<p>Une question à n'importe quelle étape ? Répondez à cet e-mail ou appelez le ${esc(TEL)}.</p><p>L'équipe ${esc(enr.nom)}</p>`);
      const r = await envoyerEmail({ a: c.email, de: enr.de, sujet: `Votre chantier ${c.numero} démarre`, html, repondreA });
      if (!r.ok) return rep({ erreur: "E-mail non parti : " + (r.detail || "") }, 502);
      await sb.from("chantiers").update({ notes: [c.notes, `Message de bienvenue envoyé le ${new Date().toLocaleDateString("fr-FR")}`].filter(Boolean).join("\n") }).eq("id", c.id);
      return rep({ ok: true });
    }

    if (p.action === "dossier_fin") {
      // 1. Fiche installation (et son QR code SAV) créée à partir du matériel posé
      let instId = c.installation_id;
      if (!instId) {
        const materiel = (c.materiel || []).filter((m: Any) => +m.quantite > 0).map((m: Any) => ({ type: typeDe(m.libelle || ""), marque: "", modele: m.libelle, numero_serie: m.numero_serie || "" }));
        const { data: inst, error } = await sb.from("installations").insert({ client_nom: c.client_nom, telephone: c.telephone, email: c.email, adresse: c.adresse, commune: c.commune,
          date_pose: c.date_pose || new Date().toISOString().slice(0, 10), puissance_kwc: c.kwc, materiel, notes: `Créée depuis le chantier ${c.numero}` }).select("id,code").single();
        if (error) throw error;
        instId = inst.id;
        await sb.from("chantiers").update({ installation_id: instId }).eq("id", c.id);
      }
      const { data: inst } = await sb.from("installations").select("code").eq("id", instId).single();
      const lienSav = `https://cedyan-energy.net/sav.html?i=${inst?.code}`;
      if (!c.email) return rep({ ok: true, sans_email: true, installation_id: instId });
      // 2. QR code SAV en image dans l'e-mail (et en pièce jointe, à imprimer ou garder dans le téléphone)
      let pieces: { filename: string; content: string; content_id?: string }[] = [];
      try {
        const dataUrl: string = await QRCode.toDataURL(lienSav, { width: 360, margin: 2, color: { dark: "#062a27", light: "#ffffff" } });
        pieces = [{ filename: "qr-code-sav.png", content: dataUrl.split(",")[1], content_id: "qrsav" }];
      } catch (e) { console.error("QR", e); }
      const html = gabaritENR(enr, "Votre chantier est terminé ✅", `<p>Bonjour ${esc(c.client_nom)},</p>
<p>C'est bon : votre installation${c.kwc ? ` de ${esc(c.kwc)} kWc` : ""} est terminée et en service depuis le ${esc(dateFr(c.date_mise_en_service || new Date().toISOString()))}. Merci pour votre confiance !</p>
<p><b>En cas de problème</b>, scannez ce QR code (il est aussi collé sur votre onduleur) ou cliquez sur le bouton. Votre demande arrive directement chez nous, avec la fiche de votre installation.</p>
${pieces.length ? `<p style="text-align:center;margin:18px 0"><img src="cid:qrsav" alt="QR code SAV" width="180" height="180" style="display:inline-block"></p>` : ""}
${boutonENR(lienSav, "Signaler un problème")}
<p style="color:#56665b;font-size:14px">Gardez ce message : c'est votre accès SAV. Une question ? Répondez simplement à cet e-mail ou appelez le ${esc(TEL)}.</p>
<p>L'équipe ${esc(enr.nom)}</p>`);
      const r = await envoyerEmail({ a: c.email, de: enr.de, sujet: `Votre chantier est terminé (${c.numero})`, html, repondreA, pieces });
      if (!r.ok) return rep({ erreur: "E-mail non parti : " + (r.detail || "") }, 502);
      await sb.from("chantiers").update({ dossier_envoye_le: new Date().toISOString() }).eq("id", c.id);
      return rep({ ok: true, installation_id: instId });
    }
    return rep({ erreur: "Action inconnue" }, 400);
  } catch (e) {
    console.error(e);
    return rep({ erreur: String((e as Error).message || e) }, 500);
  }
});
