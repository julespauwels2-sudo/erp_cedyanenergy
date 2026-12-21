// Envois d'e-mails (Resend) et de WhatsApp (CallMeBot) pour les devis.
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
export const euro = (n: unknown) => (Number(n) || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const dateFr = (d: unknown) => d ? new Date(String(d)).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guadeloupe" }) : "";
export const site = () => (Deno.env.get("SITE_URL") || "https://cedyan-energy.net").replace(/\/$/, "");

export async function envoyerEmail(o: { a: string; sujet: string; html: string; repondreA?: string; de?: string; pieces?: { filename: string; content: string; content_id?: string }[] }) {
  const cle = Deno.env.get("RESEND_API_KEY");
  if (!cle || !o.a) return { ok: false, detail: "RESEND_API_KEY ou destinataire manquant" };
  const corps: Record<string, unknown> = { from: o.de || Deno.env.get("EMAIL_FROM") || "Cedyan Energy <onboarding@resend.dev>", to: [o.a], subject: o.sujet, html: o.html };
  if (o.repondreA) corps.reply_to = o.repondreA;
  if (o.pieces?.length) corps.attachments = o.pieces;
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  const t = await r.text(); if (!r.ok) console.error("Resend", r.status, t);
  return { ok: r.ok, detail: r.ok ? undefined : t.slice(0, 300) };
}

export async function envoyerWhatsApp(texte: string) {
  const tel = Deno.env.get("CALLMEBOT_PHONE"), cle = Deno.env.get("CALLMEBOT_APIKEY");
  if (!tel || !cle) return { ok: false };
  const r = await fetch(`https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(tel)}&text=${encodeURIComponent(texte)}&apikey=${encodeURIComponent(cle)}`);
  return { ok: r.ok };
}

// Gabarit commun des e-mails Cedyan
export const gabarit = (titre: string, contenu: string) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:580px;margin:0 auto;color:#16241a">
<div style="background:#08170d;padding:20px 24px;border-radius:14px 14px 0 0"><img src="${site()}/logo-cedyan.png" alt="Cedyan Energy" width="170" style="display:block;height:auto"></div>
<div style="border:1px solid #dfe7e0;border-top:0;padding:24px;border-radius:0 0 14px 14px;background:#fff">
<h1 style="margin:0 0 14px;font-size:22px;color:#14551f">${titre}</h1>${contenu}
<p style="margin:22px 0 0;font-size:13px;color:#56665b">Cedyan Energy, AC Moudong, Immeuble Point Plomberie, 97122 Baie-Mahault. 0590 32 15 20.</p></div></div>`;
export const bouton = (lien: string, texte: string, fond = "#fbbb10", couleur = "#16241a") => `<p style="margin:20px 0"><a href="${lien}" style="display:inline-block;background:${fond};color:${couleur};padding:13px 22px;border-radius:999px;text-decoration:none;font-weight:bold">${texte}</a></p>`;
