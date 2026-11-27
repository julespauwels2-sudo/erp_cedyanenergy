// E-mails (Resend). Cedyan part de devis@, ENR Pose part de son identité réglée dans « reglages » (clé enr_pose).
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
export const euro = (n: unknown) => (Number(n) || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const dateFr = (d: unknown) => d ? new Date(String(d)).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guadeloupe" }) : "";
const site = () => (Deno.env.get("SITE_URL") || "https://cedyan-energy.net").replace(/\/$/, "");

export type Identite = { nom: string; expediteur: string; reponse_a?: string; pied: string; logo: boolean };

export async function identite(sb: any, entite: "cedyan" | "enr"): Promise<Identite> {
  if (entite === "cedyan") return {
    nom: "Cedyan Energy", expediteur: Deno.env.get("EMAIL_FROM") || "Cedyan Energy <devis@cedyan-energy.net>", logo: true,
    pied: "Cedyan Energy, AC Moudong, Immeuble Point Plomberie, 97122 Baie-Mahault. 0590 32 15 20.",
  };
  const { data } = await sb.from("reglages").select("valeur").eq("cle", "enr_pose").maybeSingle();
  const v = data?.valeur || {};
  return {
    nom: v.nom || "ENR Pose", expediteur: v.expediteur || "ENR Pose <sav@cedyan-energy.net>", reponse_a: v.reponse_a || "enrpose971@gmail.com", logo: false,
    pied: [v.nom || "ENR Pose", v.adresse, v.telephone, v.mentions].filter(Boolean).join(". ") + ".",
  };
}

export const gabarit = (id: Identite, titre: string, contenu: string) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:580px;margin:0 auto;color:#16241a">
<div style="background:#08170d;padding:20px 24px;border-radius:14px 14px 0 0">${id.logo ? `<img src="${site()}/logo-cedyan.png" alt="Cedyan Energy" width="170" style="display:block;height:auto">` : `<span style="color:#fff;font-size:22px;font-weight:bold">${esc(id.nom)}</span>`}</div>
<div style="border:1px solid #dfe7e0;border-top:0;padding:24px;border-radius:0 0 14px 14px;background:#fff">
<h1 style="margin:0 0 14px;font-size:22px;color:#14551f">${titre}</h1>${contenu}
<p style="margin:22px 0 0;font-size:13px;color:#56665b">${esc(id.pied)}</p></div></div>`;

export async function envoyerEmail(id: Identite, o: { a: string; sujet: string; html: string; pieces?: { filename: string; content: string }[] }) {
  const cle = Deno.env.get("RESEND_API_KEY");
  if (!cle || !o.a) return { ok: false, detail: "RESEND_API_KEY ou destinataire manquant" };
  const corps: Record<string, unknown> = { from: id.expediteur, to: [o.a], subject: o.sujet, html: o.html };
  if (id.reponse_a) corps.reply_to = id.reponse_a;
  if (o.pieces?.length) corps.attachments = o.pieces;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  const t = await r.text(); if (!r.ok) console.error("Resend", r.status, t);
  return { ok: r.ok, detail: r.ok ? undefined : t.slice(0, 300) };
}
