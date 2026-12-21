// Actions réservées à l'équipe Cedyan (connexion obligatoire, e-mail confirmé, membre de l'équipe).
import { createClient } from "npm:@supabase/supabase-js@2";
import { envoyerEmail, envoyerWhatsApp } from "./alertes.ts";
import { cors } from "./cors.ts";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const gabarit = (titre: string, corps: string, bouton?: [string, string]) => `<div style="font-family:Arial,sans-serif;max-width:560px"><div style="background:#0d3a16;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><b style="font-size:18px">${titre}</b></div><div style="border:1px solid #d9e3da;border-top:0;padding:18px 22px;border-radius:0 0 12px 12px;color:#16241a">${corps}${bouton ? `<p><a href="${bouton[1]}" style="display:inline-block;background:#fbbb10;color:#16241a;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">${bouton[0]}</a></p>` : ""}<p style="color:#56665b;font-size:13px">Cedyan Energy, AC Moudong, 97122 Baie-Mahault. 0590 32 15 20</p></div></div>`;
const UUID = /^[0-9a-f-]{36}$/i;

// Accès d'un pro validé : crée son compte de connexion s'il n'existe pas encore, puis prépare
// un CODE à 6 chiffres et un bouton vers pro.html?acces=<jeton>.
// Le jeton n'est utilisé qu'au clic sur « Me connecter » dans la page : les robots des messageries
// (Microsoft 365, antivirus) qui ouvrent les liens pour les vérifier ne le grillent plus.
// deno-lint-ignore no-explicit-any
async function acces(admin: any, emailPro: string, site: string) {
  const e = emailPro.trim().toLowerCase();
  await admin.auth.admin.createUser({ email: e, email_confirm: true }).catch(() => null);
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: e });
  const p = data?.properties;
  if (error || !p?.hashed_token) { console.error("lien", error); return { code: "", lien: `${site}/pro.html#connexion` }; }
  return { code: String(p.email_otp || ""), lien: `${site}/pro.html?acces=${encodeURIComponent(p.hashed_token)}&bienvenue=1` };
}
const mailAcces = (c: Record<string, unknown>, a: { code: string; lien: string }, site: string) => gabarit("Votre compte pro est validé",
  `<p>Bonjour ${esc(c.nom || "")},</p><p>Le compte professionnel de <b>${esc(c.entreprise || c.siren)}</b> est validé : vos tarifs pro sont visibles sur tout le catalogue.</p>
  <p><b>Première connexion :</b> cliquez sur le bouton ci-dessous, puis sur « Me connecter ». Vous choisirez ensuite votre mot de passe.</p>
  ${a.code ? `<p>Ou tapez ce code sur <a href="${site}/pro.html#connexion">${site.replace(/^https?:\/\//, "")}/pro</a> :</p><p style="font-size:30px;letter-spacing:8px;font-weight:bold;margin:4px 0 14px;color:#0d3a16">${esc(a.code)}</p>` : ""}
  <p style="color:#56665b;font-size:13px">Le bouton et le code sont valables 1 heure. Passé ce délai, allez sur ${site.replace(/^https?:\/\//, "")}/pro, saisissez votre e-mail et cliquez sur « Recevoir un code ».</p>`,
  ["Accéder à mon espace pro", a.lien]);

Deno.serve(async (req) => {
  const CORS = cors(req);
  const rep = (corps: unknown, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jeton = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: u } = await admin.auth.getUser(jeton);
    const email = (u?.user?.email || "").toLowerCase();
    if (!email) return rep({ erreur: "Non connecté" }, 401);
    if (!u?.user?.email_confirmed_at) return rep({ erreur: "Adresse e-mail non confirmée" }, 403);
    const { data: membre } = await admin.from("staff").select("email, nom, role").eq("email", email).maybeSingle();
    if (!membre) return rep({ erreur: "Accès réservé à l'équipe Cedyan" }, 403);
    const site = (Deno.env.get("SITE_URL") || "https://www.cedyan-energy.net").replace(/\/$/, "");
    const b = await req.json().catch(() => ({}));
    if (b.id !== undefined && !UUID.test(String(b.id))) return rep({ erreur: "Identifiant invalide" }, 400);

    if (b.action === "kbis_url") {
      const { data: c } = await admin.from("comptes_pro").select("kbis_path").eq("id", b.id).single();
      if (!c?.kbis_path) return rep({ erreur: "Aucun Kbis" }, 404);
      const { data: s, error } = await admin.storage.from("kbis").createSignedUrl(c.kbis_path, 120);
      if (error) throw error;
      return rep({ url: s.signedUrl });
    }

    if (b.action === "decision_pro") {
      if (!["valide", "refuse"].includes(b.decision)) return rep({ erreur: "Décision invalide" }, 400);
      const { data: avant } = await admin.from("comptes_pro").select("kbis_path").eq("id", b.id).single();
      const maj: Record<string, unknown> = { statut: b.decision, decision_le: new Date().toISOString(), decision_par: email };
      if (b.decision === "refuse" && avant?.kbis_path) { await admin.storage.from("kbis").remove([avant.kbis_path]); maj.kbis_path = null; }
      const { data: c, error } = await admin.from("comptes_pro").update(maj).eq("id", b.id).select("*").single();
      if (error) throw error;
      if (c.demande_id) await admin.from("demandes").update({ statut: b.decision === "valide" ? "gagne" : "perdu", traite_par: email, updated_at: new Date().toISOString() }).eq("id", c.demande_id);
      if (b.decision === "valide") {
        const a = await acces(admin, c.email, site);
        const envoi = await envoyerEmail(c.email, "Cedyan Energy : vos tarifs pro sont débloqués", mailAcces(c, a, site));
        return rep({ ok: true, email: envoi });
      }
      const envoi = await envoyerEmail(c.email, "Cedyan Energy : votre demande de compte pro", gabarit("Votre demande de compte pro", `<p>Bonjour ${esc(c.nom || "")},</p><p>Nous n'avons pas pu valider votre compte professionnel en l'état. Appelez-nous au 0590 32 15 20 : nous regarderons ensemble ce qu'il manque.</p>`));
      return rep({ ok: true, email: envoi });
    }

    if (b.action === "renvoyer_acces") {
      const { data: c } = await admin.from("comptes_pro").select("*").eq("id", b.id).single();
      if (!c) return rep({ erreur: "Compte introuvable" }, 404);
      if (c.statut !== "valide") return rep({ erreur: "Ce compte n'est pas validé" }, 400);
      const a = await acces(admin, c.email, site);
      const envoi = await envoyerEmail(c.email, "Cedyan Energy : accès à votre espace pro", mailAcces(c, a, site));
      return rep({ ok: true, email: envoi });
    }

    if (b.action === "supprimer_pro") {
      if (membre.role !== "patron") return rep({ erreur: "Seul le patron peut supprimer un compte" }, 403);
      const { data: c } = await admin.from("comptes_pro").select("id, kbis_path, demande_id").eq("id", b.id).single();
      if (!c) return rep({ erreur: "Compte introuvable" }, 404);
      if (c.kbis_path) await admin.storage.from("kbis").remove([c.kbis_path]);
      await admin.from("comptes_pro").delete().eq("id", c.id);
      if (c.demande_id) await admin.from("demandes").delete().eq("id", c.demande_id);
      return rep({ ok: true });
    }

    if (b.action === "inviter") {
      if (membre.role !== "patron") return rep({ erreur: "Seul le patron peut ajouter quelqu'un" }, 403);
      const e = String(b.email || "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return rep({ erreur: "E-mail invalide" }, 400);
      const { error } = await admin.from("staff").upsert({ email: e, nom: b.nom || null, role: b.role === "patron" ? "patron" : "employe" });
      if (error) throw error;
      await admin.auth.admin.createUser({ email: e, email_confirm: true }).catch(() => null);
      const envoi = await envoyerEmail(e, "Accès au dashboard Cedyan Energy", gabarit("Bienvenue dans l'équipe", `<p>${esc(membre.nom || "Le patron")} vous a donné accès au dashboard de Cedyan Energy.</p><p>Ouvrez le dashboard, saisissez cette adresse e-mail et cliquez sur « Recevoir un code » : vous recevrez un code de connexion, puis vous choisirez votre mot de passe.</p>`, ["Ouvrir le dashboard", `${site}/dashboard.html`]));
      return rep({ ok: true, email: envoi });
    }

    if (b.action === "test_alertes") {
      const e = await envoyerEmail(Deno.env.get("PATRON_EMAIL") || email, "Test des alertes Cedyan Energy", gabarit("Les alertes fonctionnent", "<p>Si vous lisez ce message, les e-mails d'alerte du site sont bien configurés.</p>"));
      const w = await envoyerWhatsApp("Cedyan Energy : test des alertes WhatsApp réussi.");
      return rep({ email: e, whatsapp: w });
    }

    return rep({ erreur: "Action inconnue" }, 400);
  } catch (e) {
    console.error(e);
    return rep({ erreur: "Erreur serveur" }, 500);
  }
});
