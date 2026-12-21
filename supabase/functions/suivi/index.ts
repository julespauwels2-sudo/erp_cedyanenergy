// Suivi des demandes du site (les gens qui se renseignent, les projets « d'ici 3 mois »).
//
// Équipe (connectée) :
//   { action: "infos", demande_id }    → e-mail d'infos au client, demande passée « en cours »,
//                                         tâche « Relancer » dans l'agenda à J+10 (relance automatique).
//   { action: "relancer", demande_id } → e-mail de relance tout de suite, tâche « Appeler » à J+7.
// Robot du matin (en-tête x-cle-cron, appelé par la fonction « relances ») :
//   { action: "quotidien" } → envoie les relances automatiques prévues aujourd'hui, puis prévoit un appel à J+7.
// Tout le suivi est visible dans l'agenda du QG (tâches avec « demande:<id> » dans les notes).
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors } from "./cors.ts";
import { envoyerEmail, gabarit, bouton, esc, dateFr, site } from "./courrier.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
const TZ = "America/Guadeloupe";
const jourLocal = (d: Date = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const dansJours = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); let j = new Date(jourLocal(d) + "T12:00:00Z"); while ([0, 6].includes(j.getUTCDay())) j = new Date(j.getTime() + 864e5); return j.toISOString().slice(0, 10); };
const UUID = /^[0-9a-f-]{36}$/i;
const ajouterNote = (note: string | null, ligne: string) => [note, `${new Date().toLocaleDateString("fr-FR", { timeZone: TZ })} : ${ligne}`].filter(Boolean).join("\n");

// Ce que la personne cherche, en une phrase
function sonProjet(d: Any) {
  const r = d.reponses || {}, p = Array.isArray(d.panier) ? d.panier : [];
  if (p.length) return p.slice(0, 2).map((x: Any) => String(x.nom || "").replace(/\s*\([^)]*\)\s*$/, "")).join(" et ");
  if (/facture/i.test(r.besoin || "")) return "baisser votre facture d'électricité";
  if (/coupure/i.test(r.besoin || "")) return "ne plus subir les coupures de courant";
  if (/chantier/i.test(r.besoin || "")) return "du matériel pour votre chantier";
  if (d.type === "pack-cyclone") return "un pack de secours pour les cyclones";
  return "votre projet solaire";
}

function mailInfos(d: Any, signature: string) {
  const c = d.contact || {}, projet = sonProjet(d), S = site();
  const r = d.reponses || {};
  const conseil = /coupure/i.test(r.besoin || "") || d.type === "pack-cyclone"
    ? `<p>Pour ne plus subir les coupures, le plus simple est un kit avec batterie : il prend le relais tout seul quand EDF coupe. On a des kits prêts à poser, en stock à Baie-Mahault.</p>${bouton(S + "/pack-cyclone.html", "Voir les packs de secours")}`
    : /facture/i.test(r.besoin || "")
    ? `<p>Pour baisser la facture, on part de votre consommation : avec quelques panneaux et un onduleur, beaucoup de foyers divisent leur facture par deux. Et EDF verse une prime à l'installation en Guadeloupe.</p>${bouton(S + "/kits.html", "Voir les kits et la prime EDF")}`
    : `<p>Tout notre matériel (panneaux, onduleurs, batteries, fixations) est en stock à Baie-Mahault, et on peut vous conseiller sur le bon dimensionnement.</p>${bouton(S + "/catalogue.html", "Voir le catalogue")}`;
  return {
    sujet: "Votre demande chez Cedyan Energy",
    html: gabarit("Merci pour votre demande", `<p>Bonjour${c.nom ? " " + esc(c.nom) : ""},</p>
<p>Merci de nous avoir contactés pour ${esc(projet)}. Voici de quoi y voir plus clair, sans engagement.</p>
${conseil}
<p>Quand vous êtes prêt à avancer, répondez simplement à cet e-mail (une photo de votre facture EDF ou de votre toit nous aide beaucoup) ou appelez le 0590 32 15 20 : on vous fait un devis gratuit, en général sous 48 h.</p>
<p>Vous pouvez aussi passer nous voir au magasin, AC Moudong à Baie-Mahault, du lundi au vendredi.</p>
<p>Bonne journée,<br>${esc(signature)}</p>`),
  };
}
function mailRelance(d: Any, signature: string) {
  const c = d.contact || {};
  return {
    sujet: "Votre projet solaire, vous en êtes où ?",
    html: gabarit("Vous en êtes où ?", `<p>Bonjour${c.nom ? " " + esc(c.nom) : ""},</p>
<p>Je reviens vers vous suite à votre demande du ${esc(dateFr(d.created_at))} pour ${esc(sonProjet(d))}. Votre projet avance ?</p>
<p>Si vous voulez un devis, il suffit de répondre à cet e-mail avec ce que vous avez en tête (ou une photo de votre facture EDF), ou de m'appeler au 0590 32 15 20. Et si ce n'est plus d'actualité, pas de souci, dites-le-moi et je ne vous relancerai plus.</p>
<p>Bonne journée,<br>${esc(signature)}</p>`),
  };
}

Deno.serve(async (req) => {
  const CORS = cors(req);
  const rep = (corps: unknown, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const p = await req.json().catch(() => ({}));
    const { data: regl } = await sb.from("reglages").select("valeur").eq("cle", "relances").maybeSingle();
    const R: Any = regl?.valeur || {};
    const signature = R.signature || "Yann, de Cedyan Energy";
    const repondreA = Deno.env.get("PATRON_EMAIL") || undefined;

    // ---------- Robot du matin ----------
    const cleCron = req.headers.get("x-cle-cron");
    if (cleCron) {
      const { data: ok } = await sb.rpc("verifier_cle_cron", { cle: cleCron });
      if (ok !== true) return rep({ erreur: "Accès refusé" }, 403);
      const bilan = { relances: [] as string[], erreurs: [] as string[] };
      if (R.demandes_auto === false) return rep({ ok: true, inactif: true, ...bilan });
      const { data: taches } = await sb.from("agenda").select("id,titre,jour,notes").eq("type", "tache").eq("fait", false).lte("jour", jourLocal()).like("notes", "relance-auto demande:%").limit(100);
      for (const t of taches || []) {
        const id = String(t.notes || "").match(/demande:([0-9a-f-]{36})/i)?.[1];
        const { data: d } = id ? await sb.from("demandes").select("*").eq("id", id).maybeSingle() : { data: null };
        if (!d || !["en_cours", "nouveau"].includes(d.statut) || !d.contact?.email) { await sb.from("agenda").update({ fait: true }).eq("id", t.id); continue; }
        const m = mailRelance(d, signature);
        const r = await envoyerEmail({ a: d.contact.email, sujet: m.sujet, html: m.html, repondreA });
        const nom = d.contact.nom || d.contact.telephone || "client";
        if (!r.ok) { bilan.erreurs.push(`${nom} : relance non partie`); continue; }
        await sb.from("agenda").update({ fait: true }).eq("id", t.id);
        await sb.from("demandes").update({ note: ajouterNote(d.note, "✉️ relance automatique envoyée"), updated_at: new Date().toISOString() }).eq("id", d.id);
        await sb.from("agenda").insert({ type: "tache", titre: `Appeler ${nom}${d.contact.telephone ? " (" + d.contact.telephone + ")" : ""} : relancé par e-mail, pas de réponse ?`, jour: dansJours(7), notes: `demande:${d.id}`, cree_par: "robot" });
        bilan.relances.push(`${nom} (${sonProjet(d)})`);
      }
      return rep({ ok: true, ...bilan });
    }

    // ---------- Équipe ----------
    const utilisateur = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("authorization") || "" } } });
    const { data: eq } = await utilisateur.from("staff").select("email").limit(1);
    if (!eq || !eq.length) return rep({ erreur: "Réservé à l'équipe" }, 403);
    const { data: u } = await sb.auth.getUser((req.headers.get("authorization") || "").replace(/^Bearer /i, ""));
    const moi = u?.user?.email || eq[0].email;
    if (!UUID.test(String(p.demande_id || ""))) return rep({ erreur: "Demande invalide" }, 400);
    const { data: d } = await sb.from("demandes").select("*").eq("id", p.demande_id).single();
    if (!d) return rep({ erreur: "Demande introuvable" }, 404);
    const c = d.contact || {};
    if (!c.email) return rep({ erreur: "Pas d'e-mail pour ce client : appelez-le." }, 400);
    const nom = c.nom || c.telephone || "client";

    if (p.action === "infos" || p.action === "relancer") {
      const m = p.action === "infos" ? mailInfos(d, signature) : mailRelance(d, signature);
      const r = await envoyerEmail({ a: c.email, sujet: m.sujet, html: m.html, repondreA });
      if (!r.ok) return rep({ erreur: "E-mail non parti : " + (r.detail || "") }, 502);
      const ligne = p.action === "infos" ? "✉️ infos envoyées par e-mail" : "✉️ relance envoyée par e-mail";
      await sb.from("demandes").update({ statut: "en_cours", note: ajouterNote(d.note, ligne), traite_par: moi, updated_at: new Date().toISOString() }).eq("id", d.id);
      // On retire les anciennes tâches de suivi de cette demande, puis on prévoit la suivante
      await sb.from("agenda").update({ fait: true }).eq("fait", false).like("notes", `%demande:${d.id}%`);
      const suivante = p.action === "infos"
        ? { titre: `Relance auto de ${nom} (infos envoyées)`, jour: dansJours(10), notes: `relance-auto demande:${d.id}` }
        : { titre: `Appeler ${nom}${c.telephone ? " (" + c.telephone + ")" : ""} : relancé par e-mail, pas de réponse ?`, jour: dansJours(7), notes: `demande:${d.id}` };
      await sb.from("agenda").insert({ type: "tache", ...suivante, cree_par: moi });
      return rep({ ok: true, prochaine: suivante.jour });
    }
    return rep({ erreur: "Action inconnue" }, 400);
  } catch (e) {
    console.error(e);
    return rep({ erreur: String((e as Error).message || e) }, 500);
  }
});
