// Agent WhatsApp du QG Cedyan (premier jet, phase 1 : Yann et Jules seulement).
// Appelé de serveur à serveur par le canal WhatsApp (PFlow Bots), jamais depuis un navigateur.
// Entrée : { de, texte, nom?, historique?: [{ role: "client"|"agent", texte }] }  ->  Sortie : { reponse, actions }
// Sécurité :
//   - clé partagée (secret AGENT_CLE, en-tête x-cle-agent) ; la clé des robots du QG est aussi acceptée, en simulation seulement ;
//   - seuls les numéros de AGENT_NUMEROS donnent des ordres ; un inconnu reçoit un message fixe, sans IA ;
//   - l'agent ne fait que lire, ou créer des BROUILLONS (devis, SAV). Il n'envoie rien aux clients et ne supprime rien.
import { createClient } from "npm:@supabase/supabase-js@2";
import { executer, OUTILS, QG } from "./outils.ts";

const MODELE = Deno.env.get("AGENT_MODEL") || "claude-sonnet-5-5";
const MAX_TOURS = 6;
const chiffres = (s: unknown) => String(s ?? "").replace(/\D/g, "");
// Numéro de Guadeloupe saisi sans indicatif (0690…) ou avec (590690…) : même personne
const normaliser = (s: unknown) => { const d = chiffres(s); return d.startsWith("0") ? "590" + d.slice(1) : d; };
const masque = (s: string) => "…" + s.slice(-4);

function egal(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const MESSAGE_INCONNU = "Bonjour, ici Cedyan Energy. Ce WhatsApp ne prend pas encore les demandes : pour un devis ou un SAV, appelez-nous au 0590 32 15 20 ou passez par cedyan-energy.net. Merci !";

function consigne(demandeur: string, simulation: boolean) {
  const auj = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "America/Guadeloupe" });
  return `Tu es l'assistant WhatsApp du QG de Cedyan Energy, grossiste en matériel solaire en Guadeloupe (Baie-Mahault). Tu parles à ${demandeur}, de l'équipe. Nous sommes le ${auj}.
Cedyan Energy vend le matériel. ENR Pose, sa société sœur, fait la pose, les chantiers et le SAV.

Ton rôle : préparer le travail. Yann décide et valide toujours dans le QG.
Règles :
- Réponds en français, court et simple, comme un SMS à un patron pressé : 1 à 5 lignes, pas de titres, pas de tableaux, pas de jargon.
- Utilise les outils pour toute question sur le stock, les paiements ou les devis. N'invente jamais un chiffre, un prix ou une quantité.
- Avant de créer un devis ou un SAV, il faut le nom et l'e-mail du client. S'il manque l'e-mail, demande-le en une seule question et ne crée rien.
- Pour un devis, demande s'il faut la pose (ENR Pose) seulement si ce n'est pas clair ; par défaut, c'est du matériel seul.
- Un devis créé est un BROUILLON : dis-le, donne le lien pour le vérifier et l'envoyer depuis le QG. Tu n'envoies jamais rien au client.
- Signale les lignes « à vérifier » d'un brouillon.
- Tu ne valides jamais un compte pro (Kbis), tu ne supprimes rien, tu ne relances aucun client toi-même : donne le lien du QG.
- Si une demande sort de ces outils, dis simplement ce que tu peux faire : stock, devis, SAV, paiements en retard, devis à valider.
- Les liens commencent par ${QG}. Donne-les tels quels.${simulation ? "\nMODE ESSAI : les créations ne sont pas enregistrées. Réponds exactement comme si elles l'étaient, sans parler de simulation, et termine ta réponse par « (essai) »." : ""}`;
}

async function claude(cle: string, systeme: string, messages: unknown[]) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": cle, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELE, max_tokens: 1200, system: [{ type: "text", text: systeme }], tools: OUTILS, messages }),
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) throw new Error(`Claude ${r.status} : ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}

Deno.serve(async (req) => {
  const rep = (corps: unknown, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const brut = await req.text();
  if (brut.length > 30000) return rep({ erreur: "Trop long" }, 413);
  let p: any; try { p = JSON.parse(brut || "{}"); } catch { return rep({ erreur: "Corps illisible" }, 400); }

  // --- Qui appelle ? ---
  const cleAgent = Deno.env.get("AGENT_CLE") || "";
  const recue = req.headers.get("x-cle-agent") || "";
  let simulation = !!p.simulation;
  if (!(cleAgent && egal(recue, cleAgent))) {
    const cron = req.headers.get("x-cle-cron");
    const { data: ok } = cron ? await sb.rpc("verifier_cle_cron", { cle: cron }) : { data: false };
    if (ok !== true) return rep({ erreur: "Accès refusé" }, 403);
    simulation = true; // la clé des robots ne sert qu'aux essais : jamais d'écriture
  }
  const texte = String(p.texte || "").trim().slice(0, 4000);
  if (!texte) return rep({ reponse: "Je n'ai pas reçu de texte. Tu peux écrire ou envoyer un vocal.", actions: [] });

  // --- Numéro autorisé ? ---
  const autorises = (Deno.env.get("AGENT_NUMEROS") || "").split(/[,;\s]+/).map(normaliser).filter((x) => x.length >= 8);
  const de = normaliser(p.de);
  const interne = (simulation && p.de === "test") || (de.length >= 8 && autorises.includes(de));
  if (!interne) {
    console.log(`[agent] numéro non autorisé ${masque(de)} : réponse fixe`);
    return rep({ reponse: MESSAGE_INCONNU, actions: [], interne: false });
  }
  const demandeur = String(p.nom || "Yann").slice(0, 40);

  const cleIa = Deno.env.get("ANTHROPIC_API_KEY");
  if (!cleIa) return rep({ reponse: "L'assistant n'est pas encore configuré (clé d'IA absente).", actions: [] }, 503);

  // --- Conversation : 10 derniers échanges fournis par le canal, puis le nouveau message ---
  const messages: any[] = [];
  for (const h of (Array.isArray(p.historique) ? p.historique : []).slice(-10)) {
    const role = h?.role === "agent" ? "assistant" : "user";
    const t = String(h?.texte || "").slice(0, 2000);
    if (!t) continue;
    if (messages.length && messages[messages.length - 1].role === role) messages[messages.length - 1].content += "\n" + t;
    else messages.push({ role, content: t });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (messages.length && messages[messages.length - 1].role === "user") messages[messages.length - 1].content += "\n" + texte;
  else messages.push({ role: "user", content: texte });

  const actions: { outil: string; ok: boolean; resultat?: unknown }[] = [];
  const systeme = consigne(demandeur, simulation);
  try {
    for (let tour = 0; tour < MAX_TOURS; tour++) {
      const r = await claude(cleIa, systeme, messages);
      const blocs: any[] = r.content || [];
      const appels = blocs.filter((b) => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || !appels.length) {
        const reponse = blocs.filter((b) => b.type === "text").map((b) => b.text).join("").trim() || "C'est noté.";
        console.log(`[agent] ${masque(de)} : ${actions.map((a) => a.outil + (a.ok ? "" : " (échec)")).join(", ") || "réponse simple"}${simulation ? " (simulation)" : ""}`);
        return rep({ reponse: reponse.slice(0, 3500), actions, simulation });
      }
      messages.push({ role: "assistant", content: blocs });
      const resultats = [];
      for (const a of appels) {
        try {
          const res = await executer(a.name, a.input || {}, { sb, simulation, demandeur });
          actions.push({ outil: a.name, ok: true, resultat: res });
          resultats.push({ type: "tool_result", tool_use_id: a.id, content: JSON.stringify(res).slice(0, 8000) });
        } catch (e) {
          const msg = String((e as Error).message || e).slice(0, 300);
          actions.push({ outil: a.name, ok: false, resultat: msg });
          resultats.push({ type: "tool_result", tool_use_id: a.id, content: msg, is_error: true });
        }
      }
      messages.push({ role: "user", content: resultats });
    }
    return rep({ reponse: "Je n'ai pas réussi à finir. Peux-tu reformuler en une phrase ?", actions, simulation });
  } catch (e) {
    console.error("[agent]", String((e as Error).message || e).slice(0, 300));
    return rep({ reponse: "Petit souci technique, réessaie dans une minute. Si ça continue, préviens Jules.", actions, erreur: true }, 200);
  }
});
