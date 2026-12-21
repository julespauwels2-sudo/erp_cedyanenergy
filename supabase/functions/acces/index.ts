// Accès par e-mail (pros validés, équipe Cedyan, équipe terrain) SANS lien à usage unique cliquable.
//
// Pourquoi : les messageries pro (Microsoft 365, Outlook, antivirus) « ouvrent » chaque lien reçu pour le
// vérifier. Un lien de connexion Supabase classique est grillé par ce robot avant que la personne clique,
// et elle retombe sur la page de connexion (cas Calypso, 19/12/2026).
//
// Ici, l'e-mail contient :
//   1. un code à 6 chiffres à taper sur la page de connexion ;
//   2. un bouton vers la page du site avec ?acces=<jeton> : la page affiche « Me connecter » et ne
//      consomme le jeton qu'au clic d'un humain (un robot qui charge la page ne clique pas).
//
// Appel : POST { email, espace: "pro" | "equipe", retour?: URL de la page où revenir }
// Réponse : toujours { ok: true } (on ne révèle jamais si l'adresse a un accès ou non).
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINES = new Set([
  "https://www.cedyan-energy.net",
  "https://cedyan-energy.net",
  "https://qg.cedyan-energy.net",
  "https://site-ceydanenergy.vercel.app",
  "https://cedyanenergytrade.com",
  "https://www.cedyanenergytrade.com",
]);
function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINES.has(o) ? o : "https://www.cedyan-energy.net",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

// Anti-abus simple : une demande par adresse toutes les 45 s, 8 par adresse IP toutes les 10 min.
const parEmail = new Map<string, number>();
const parIp = new Map<string, number[]>();
function tropTot(email: string, ip: string) {
  const t = Date.now();
  if (t - (parEmail.get(email) || 0) < 45_000) return true;
  const l = (parIp.get(ip) || []).filter((x) => t - x < 600_000);
  if (l.length >= 8) return true;
  l.push(t); parIp.set(ip, l); parEmail.set(email, t);
  return false;
}

async function envoyerEmail(a: string, sujet: string, html: string) {
  const cle = Deno.env.get("RESEND_API_KEY");
  if (!cle) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("EMAIL_FROM") || "Cedyan Energy <onboarding@resend.dev>", to: [a], subject: sujet, html }),
  });
  if (!r.ok) console.error("Resend", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

export function mailCode(o: { titre: string; intro: string; code: string; lien: string; bouton: string }) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px">
<div style="background:#0d3a16;color:#fff;padding:18px 22px;border-radius:12px 12px 0 0"><b style="font-size:18px">${esc(o.titre)}</b></div>
<div style="border:1px solid #d9e3da;border-top:0;padding:18px 22px;border-radius:0 0 12px 12px;color:#16241a">
<p>${o.intro}</p>
<p style="margin:18px 0 6px">Votre code de connexion :</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:bold;margin:0 0 18px;color:#0d3a16">${esc(o.code)}</p>
<p>Tapez ce code sur la page de connexion, ou cliquez sur le bouton :</p>
<p><a href="${esc(o.lien)}" style="display:inline-block;background:#fbbb10;color:#16241a;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:bold">${esc(o.bouton)}</a></p>
<p style="color:#56665b;font-size:13px">Le code et le bouton sont valables 1 heure. Vous pourrez ensuite choisir un mot de passe pour ne plus avoir besoin de code.<br>Vous n'avez rien demandé ? Ignorez simplement ce message.</p>
<p style="color:#56665b;font-size:13px">Cedyan Energy, AC Moudong, 97122 Baie-Mahault. 0590 32 15 20</p>
</div></div>`;
}

Deno.serve(async (req) => {
  const CORS = cors(req);
  const ok = () => new Response(JSON.stringify({ ok: true }), { headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405, headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return ok();
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";
    if (tropTot(email, ip)) return ok();

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const site = (Deno.env.get("SITE_URL") || "https://www.cedyan-energy.net").replace(/\/$/, "");
    const espace = b.espace === "equipe" ? "equipe" : "pro";

    // Qui a le droit de recevoir un code ?
    const { data: staff } = await admin.from("staff").select("email").eq("email", email).maybeSingle();
    let autorise = !!staff, nom = "";
    if (!autorise && espace === "equipe") {
      const { data: t } = await admin.from("equipe_terrain").select("email, nom, actif").eq("email", email).maybeSingle();
      autorise = !!(t && t.actif !== false); nom = t?.nom || "";
    }
    if (!autorise && espace === "pro") {
      const { data: c } = await admin.from("comptes_pro").select("statut, nom").ilike("email", email).order("created_at", { ascending: false }).limit(1);
      autorise = c?.[0]?.statut === "valide"; nom = c?.[0]?.nom || "";
    }
    if (!autorise) return ok();

    // Page de retour : uniquement nos domaines
    let retour = espace === "pro" ? `${site}/pro.html` : `${site}/dashboard.html`;
    try { const u = new URL(String(b.retour || "")); if (ORIGINES.has(u.origin)) retour = u.origin + u.pathname; } catch (_) { /* défaut */ }

    await admin.auth.admin.createUser({ email, email_confirm: true }).catch(() => null);
    const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
    const p = data?.properties;
    if (error || !p?.email_otp || !p?.hashed_token) { console.error("generateLink", error); return ok(); }
    const lien = `${retour}?acces=${encodeURIComponent(p.hashed_token)}`;
    await envoyerEmail(email, `${p.email_otp} : votre code de connexion Cedyan Energy`, mailCode({
      titre: espace === "pro" ? "Connexion à votre espace pro" : "Connexion à l'espace Cedyan",
      intro: `Bonjour${nom ? " " + esc(nom) : ""},`,
      code: p.email_otp, lien, bouton: "Me connecter",
    }));
    return ok();
  } catch (e) {
    console.error(e);
    return ok();
  }
});
