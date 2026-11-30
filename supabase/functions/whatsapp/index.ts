// Numéro WhatsApp de l'agent du QG Cedyan (WhatsApp Cloud API de Meta, app et numéro au nom de Cedyan).
// Adapté du webhook de PayFlowBot : vérification de l'adresse (GET), signature X-Hub-Signature-256 sur le corps exact,
// réponse 200 immédiate, puis traitement en arrière-plan : le texte part à la fonction « agent », sa réponse est envoyée.
// Secrets : WHATSAPP_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN (Meta) et AGENT_CLE (partagée avec « agent »).
// Mémoire : table agent_messages (10 derniers échanges, un message renvoyé par Meta n'est jamais retraité).
// Sans cette table, l'agent marche quand même, sans mémoire de la conversation.
import { createClient } from "npm:@supabase/supabase-js@2";

const GRAPH = `https://graph.facebook.com/${Deno.env.get("WHATSAPP_GRAPH_VERSION") || "v24.0"}`;
const MAX_CORPS = 512 * 1024;
const env = (n: string) => (Deno.env.get(n) || "").trim();
const masque = (s: string) => "…" + String(s).slice(-4);
const enFond = (t: Promise<unknown>) => { const er = (globalThis as any).EdgeRuntime; if (er?.waitUntil) er.waitUntil(t); else return t; };

function egal(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function signatureOk(brut: string, entete: string | null, secret: string) {
  if (!entete || !secret) return false;
  const cle = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", cle, new TextEncoder().encode(brut)));
  const attendu = "sha256=" + [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  return egal(entete.trim(), attendu);
}

type Recu = { wamid: string; de: string; nom?: string; phoneId: string; texte: string | null; type: string };

// Notification de Meta -> messages reçus (les statuts d'envoi sont ignorés)
export function lire(payload: any): Recu[] {
  const out: Recu[] = [];
  if (payload?.object !== "whatsapp_business_account") return out;
  for (const entry of payload.entry || []) for (const ch of entry.changes || []) {
    const v = ch.value || {};
    if (ch.field !== "messages" || !Array.isArray(v.messages)) continue;
    const noms = new Map((v.contacts || []).map((c: any) => [String(c.wa_id), c.profile?.name]));
    for (const m of v.messages) {
      const type = String(m.type || "");
      let texte: string | null = null;
      if (type === "text") texte = String(m.text?.body || "");
      else if (type === "interactive") texte = String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "");
      else if (type === "button") texte = String(m.button?.text || "");
      if (type === "reaction" || type === "system" || type === "unsupported") continue;
      out.push({ wamid: String(m.id), de: String(m.from), nom: noms.get(String(m.from)) as string | undefined, phoneId: String(v.metadata?.phone_number_id || ""), texte: texte?.trim() || null, type });
    }
  }
  return out;
}

async function graph(chemin: string, corps: unknown) {
  const r = await fetch(`${GRAPH}/${chemin}`, {
    method: "POST", headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify(corps), signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Meta ${r.status} : ${String(j?.error?.message || "").slice(0, 200)}`);
  return j;
}

async function traiter(sb: any, m: Recu) {
  // Idempotence et mémoire (table absente : on continue sans)
  let memoire = true;
  const { error: e0 } = await sb.from("agent_messages").insert({ wamid: m.wamid, numero: m.de, sens: "entrant", texte: m.texte ?? `(${m.type})` });
  if (e0) {
    if (e0.code === "23505") { console.log(`[whatsapp] ${masque(m.de)} : déjà reçu`); return; }
    memoire = false;
  }
  await graph(`${m.phoneId}/messages`, { messaging_product: "whatsapp", status: "read", message_id: m.wamid }).catch(() => undefined);

  let reponse: string;
  if (!m.texte) {
    reponse = m.type === "audio" ? "Je ne lis pas encore les vocaux : écris-moi ta demande, même en quelques mots." : "Je lis seulement les messages écrits pour l'instant. Écris-moi ta demande.";
  } else {
    let historique: { role: string; texte: string }[] = [];
    if (memoire) {
      const { data } = await sb.from("agent_messages").select("sens,texte,wamid").eq("numero", m.de).gte("created_at", new Date(Date.now() - 24 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(11);
      historique = (data || []).filter((x: any) => x.wamid !== m.wamid).reverse().slice(-10).map((x: any) => ({ role: x.sens === "entrant" ? "client" : "agent", texte: x.texte }));
    }
    try {
      const r = await fetch(`${env("SUPABASE_URL")}/functions/v1/agent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-cle-agent": env("AGENT_CLE") },
        body: JSON.stringify({ de: m.de, nom: m.nom, texte: m.texte, historique }), signal: AbortSignal.timeout(90000),
      });
      const j = await r.json().catch(() => ({}));
      reponse = String(j?.reponse || "").trim() || "Petit souci technique, réessaie dans une minute.";
    } catch (e) {
      console.error("[whatsapp] agent :", String((e as Error).message).slice(0, 200));
      reponse = "Petit souci technique, réessaie dans une minute.";
    }
  }
  const envoi = await graph(`${m.phoneId}/messages`, { messaging_product: "whatsapp", to: m.de, type: "text", text: { body: reponse.slice(0, 4000), preview_url: false } });
  if (memoire) await sb.from("agent_messages").insert({ wamid: envoi?.messages?.[0]?.id || null, numero: m.de, sens: "sortant", texte: reponse.slice(0, 4000) });
  console.log(`[whatsapp] ${masque(m.de)} : réponse envoyée`);
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const jeton = env("WHATSAPP_VERIFY_TOKEN");
    if (jeton && url.searchParams.get("hub.mode") === "subscribe" && egal(url.searchParams.get("hub.verify_token") || "", jeton)) {
      return new Response(url.searchParams.get("hub.challenge") || "", { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Vérification refusée", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405 });
  if (!env("WHATSAPP_TOKEN") || !env("WHATSAPP_APP_SECRET") || !env("AGENT_CLE")) return Response.json({ erreur: "Canal non configuré" }, { status: 503 });
  if (+(req.headers.get("content-length") || 0) > MAX_CORPS) return Response.json({ erreur: "Corps trop gros" }, { status: 413 });
  const brut = await req.text();
  if (brut.length > MAX_CORPS) return Response.json({ erreur: "Corps trop gros" }, { status: 413 });
  if (!(await signatureOk(brut, req.headers.get("x-hub-signature-256"), env("WHATSAPP_APP_SECRET")))) {
    console.warn("[whatsapp] signature invalide (vérifier WHATSAPP_APP_SECRET)");
    return Response.json({ erreur: "Signature invalide" }, { status: 401 });
  }
  let payload: unknown; try { payload = JSON.parse(brut); } catch { return Response.json({ erreur: "Corps illisible" }, { status: 400 }); }
  const recus = lire(payload);
  if (recus.length) {
    const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
    await enFond((async () => { for (const m of recus) { try { await traiter(sb, m); } catch (e) { console.error("[whatsapp]", masque(m.de), String((e as Error).message).slice(0, 200)); } } })());
  }
  return Response.json({ ok: true });
});
