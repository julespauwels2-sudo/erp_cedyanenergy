// Identité ENR Pose : tout ce qui touche à la main-d'œuvre (SAV, chantiers) part au nom d'ENR Pose, pas de Cedyan Energy.
// Réglable sans toucher au code : table « reglages », clé « enr_pose ».
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { esc } from "./courrier.ts";

export type ENR = { nom: string; de: string; repondreA?: string; tel: string; adresse: string; mentions: string };
export async function identiteENR(sb: SupabaseClient): Promise<ENR> {
  const { data } = await sb.from("reglages").select("valeur").eq("cle", "enr_pose").maybeSingle();
  // deno-lint-ignore no-explicit-any
  const v: any = data?.valeur || {};
  return {
    nom: v.nom || "ENR Pose",
    de: Deno.env.get("ENR_EMAIL_FROM") || v.expediteur || "ENR Pose <sav@cedyan-energy.net>",
    repondreA: v.reponse_a || Deno.env.get("PATRON_EMAIL") || undefined,
    tel: v.telephone || "0590 32 15 20",
    adresse: v.adresse || "",
    mentions: v.mentions || "",
  };
}
export const gabaritENR = (enr: ENR, titre: string, contenu: string) => `<div style="font-family:Arial,Helvetica,sans-serif;max-width:580px;margin:0 auto;color:#16241a">
<div style="background:#062a27;padding:20px 24px;border-radius:14px 14px 0 0;color:#ffffff"><div style="font-size:24px;font-weight:bold;letter-spacing:-.5px">ENR <span style="color:#fbbb10">Pose</span></div><div style="font-size:13px;color:#cde9e5;margin-top:2px">Installation et SAV photovoltaïque en Guadeloupe</div></div>
<div style="border:1px solid #dfe7e0;border-top:0;padding:24px;border-radius:0 0 14px 14px;background:#fff">
<h1 style="margin:0 0 14px;font-size:22px;color:#0b7a70">${titre}</h1>${contenu}
<p style="margin:22px 0 0;font-size:13px;color:#56665b">${esc(enr.nom)}${enr.adresse ? ", " + esc(enr.adresse) : ""} · ${esc(enr.tel)}${enr.mentions ? "<br>" + esc(enr.mentions) : ""}</p></div></div>`;
export const boutonENR = (lien: string, texte: string) => `<p style="margin:20px 0"><a href="${lien}" style="display:inline-block;background:#0E9C8F;color:#ffffff;padding:13px 22px;border-radius:999px;text-decoration:none;font-weight:bold">${texte}</a></p>`;
