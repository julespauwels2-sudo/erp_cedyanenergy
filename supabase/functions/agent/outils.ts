// Outils de l'agent WhatsApp : ce que Claude peut faire dans le QG.
// Lecture : stock, paiements en retard, devis à valider. Écriture : seulement des BROUILLONS (devis, SAV),
// que Yann vérifie dans le QG. Rien n'est jamais envoyé à un client d'ici, rien n'est supprimé.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { genererBrouillon } from "./brouillon.ts";

export const QG = (Deno.env.get("QG_URL") || "https://qg.cedyan-energy.net").replace(/\/$/, "");
const EMAIL_OK = /^[^@\s'"]+@[^@\s'"]+\.[^@\s'"]+$/;
const txt = (v: unknown, max = 300) => (v == null ? "" : String(v).trim().slice(0, max));
const mot = (s: string) => s.replace(/[^\p{L}\p{N}\-.]/gu, "").slice(0, 40);
const jourGp = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guadeloupe" });

export const OUTILS = [
  {
    name: "chercher_stock",
    description: "Cherche un article dans le stock (Dolibarr, mis à jour toutes les heures). Renvoie le stock réel, la quantité réservée par des devis acceptés et le disponible.",
    input_schema: { type: "object", properties: { recherche: { type: "string", description: "Mots-clés : marque, modèle, puissance, référence. Ex. « huawei 10 ktl »" } }, required: ["recherche"] },
  },
  {
    name: "paiements_en_retard",
    description: "Liste les factures impayées dont l'échéance est dépassée (Cedyan et ENR Pose), avec le total.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "devis_a_valider",
    description: "Liste les brouillons de devis qui attendent la validation de Yann dans le QG.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "creer_devis",
    description: "Crée une demande de devis et son BROUILLON dans le QG (prix du catalogue, rien n'est envoyé au client). L'e-mail du client est obligatoire.",
    input_schema: {
      type: "object",
      properties: {
        nom: { type: "string", description: "Nom du client" },
        email: { type: "string", description: "E-mail du client (obligatoire)" },
        telephone: { type: "string" },
        commune: { type: "string" },
        entreprise: { type: "string", description: "Si le client est une entreprise" },
        demande: { type: "string", description: "Ce que veut le client, avec les quantités, tel que Yann l'a dit" },
        avec_pose: { type: "boolean", description: "true si ENR Pose doit faire la pose, false pour du matériel seul" },
      },
      required: ["nom", "email", "demande", "avec_pose"],
    },
  },
  {
    name: "creer_sav",
    description: "Crée une demande de SAV dans le QG (ENR Pose). L'e-mail du client est obligatoire.",
    input_schema: {
      type: "object",
      properties: {
        nom: { type: "string" },
        email: { type: "string", description: "E-mail du client (obligatoire)" },
        telephone: { type: "string" },
        commune: { type: "string" },
        adresse: { type: "string" },
        description: { type: "string", description: "Le problème, tel que décrit" },
        priorite: { type: "string", enum: ["urgent", "normal", "faible"], description: "urgent : plus de courant, risque de sécurité ; faible : simple question" },
      },
      required: ["nom", "email", "description", "priorite"],
    },
  },
];

export type Contexte = { sb: SupabaseClient; simulation: boolean; demandeur: string };

export async function executer(nom: string, e: Record<string, unknown>, ctx: Contexte): Promise<unknown> {
  switch (nom) {
    case "chercher_stock": return chercherStock(ctx.sb, txt(e.recherche, 120));
    case "paiements_en_retard": return paiementsEnRetard(ctx.sb);
    case "devis_a_valider": return devisAValider(ctx.sb);
    case "creer_devis": return creerDevis(ctx, e);
    case "creer_sav": return creerSav(ctx, e);
    default: return { erreur: "Outil inconnu" };
  }
}

async function chercherStock(sb: SupabaseClient, recherche: string) {
  const mots = recherche.split(/\s+/).map(mot).filter((m) => m.length >= 2).slice(0, 5);
  if (!mots.length) return { erreur: "Précise la marque ou le modèle." };
  let q = sb.from("stock_vue").select("ref,libelle,reel,reserve,disponible,en_alerte,maj_le").eq("actif", true);
  for (const m of mots) q = q.or(`libelle.ilike.%${m}%,ref.ilike.%${m}%`);
  let { data, error } = await q.order("disponible", { ascending: false }).limit(8);
  if (error) {
    // Vue sans colonne « actif » renseignée : on retente sans ce filtre
    let q2 = sb.from("stock_vue").select("ref,libelle,reel,reserve,disponible,en_alerte,maj_le");
    for (const m of mots) q2 = q2.or(`libelle.ilike.%${m}%,ref.ilike.%${m}%`);
    ({ data, error } = await q2.order("disponible", { ascending: false }).limit(8));
    if (error) throw new Error("Lecture du stock : " + error.message);
  }
  return { articles: data || [], note: (data || []).length ? undefined : "Aucun article trouvé avec ces mots." };
}

async function paiementsEnRetard(sb: SupabaseClient) {
  const auj = jourGp();
  const { data, error } = await sb.from("factures").select("ref,client_nom,telephone,reste_a_payer,echeance,entite,relances")
    .eq("statut", "impayee").lt("echeance", auj).not("ref", "like", "TEST-%").order("echeance", { ascending: true }).limit(200);
  if (error) throw new Error("Lecture des factures : " + error.message);
  const l = data || [];
  const total = Math.round(l.reduce((s, f) => s + (Number(f.reste_a_payer) || 0), 0) * 100) / 100;
  const jours = (d: string) => Math.floor((Date.parse(auj) - Date.parse(d)) / 86400000);
  return {
    nombre: l.length, total_euros: total, lien: `${QG}/paiements.html`,
    plus_anciennes: l.slice(0, 10).map((f) => ({ client: f.client_nom, facture: f.ref, reste: f.reste_a_payer, jours_de_retard: jours(f.echeance), societe: f.entite === "enr" ? "ENR Pose" : "Cedyan", relances: f.relances || 0 })),
  };
}

async function devisAValider(sb: SupabaseClient) {
  const { data, error } = await sb.from("devis").select("id,total_ttc,created_at,source,demande:demandes(contact)")
    .eq("statut", "brouillon").neq("source", "test").order("created_at", { ascending: false }).limit(30);
  if (error) throw new Error("Lecture des devis : " + error.message);
  return {
    nombre: (data || []).length,
    devis: (data || []).slice(0, 8).map((d: any) => ({ client: d.demande?.contact?.nom || d.demande?.contact?.entreprise || "?", total: d.total_ttc, lien: `${QG}/devis.html?d=${d.id}` })),
  };
}

function contactValide(e: Record<string, unknown>) {
  const email = txt(e.email, 120).toLowerCase();
  if (!EMAIL_OK.test(email)) return { erreur: "E-mail du client manquant ou invalide : demande-le à Yann avant de créer quoi que ce soit." };
  const nom = txt(e.nom, 120);
  if (nom.length < 2) return { erreur: "Nom du client manquant." };
  return { email, nom };
}

async function creerDevis(ctx: Contexte, e: Record<string, unknown>) {
  const c = contactValide(e);
  if ("erreur" in c) return c;
  const demande = txt(e.demande, 4000);
  if (demande.length < 5) return { erreur: "Il manque ce que veut le client (produits et quantités)." };
  const contact = { nom: c.nom, email: c.email, telephone: txt(e.telephone, 40) || null, commune: txt(e.commune, 80) || null, entreprise: txt(e.entreprise, 120) || null };
  if (ctx.simulation) return { simulation: true, aurait_cree: { contact, demande, avec_pose: !!e.avec_pose }, lien: `${QG}/devis.html?d=(simulation)` };
  const { data: d, error } = await ctx.sb.from("demandes").insert({
    type: "devis", sujet: "Demande prise par WhatsApp", pour_quand: "Non précisé", priorite: "moyenne",
    contact, message: demande, page: "whatsapp", installateur: e.avec_pose ? "pose_enr" : "materiel_seul",
    note: `Créée par l'agent WhatsApp à la demande de ${ctx.demandeur}.`,
  }).select("id").single();
  if (error) throw new Error("Création de la demande : " + error.message);
  const b: any = await genererBrouillon(ctx.sb, d.id);
  if (!b?.devis_id) return { demande_creee: true, note: b?.ignore || "Brouillon non créé", lien: `${QG}/` };
  return { devis_id: b.devis_id, lignes: b.nb_lignes, lignes_a_verifier: b.a_verifier, total_ttc: b.total, grille: b.grille, lien: `${QG}/devis.html?d=${b.devis_id}` };
}

async function creerSav(ctx: Contexte, e: Record<string, unknown>) {
  const c = contactValide(e);
  if ("erreur" in c) return c;
  const description = txt(e.description, 2000);
  if (description.length < 5) return { erreur: "Il manque la description du problème." };
  const priorite = ["urgent", "normal", "faible"].includes(String(e.priorite)) ? String(e.priorite) : "normal";
  const fiche = { nom: c.nom, email: c.email, telephone: txt(e.telephone, 40) || null, commune: txt(e.commune, 80) || null, adresse: txt(e.adresse, 200) || null, description, priorite, canal: "whatsapp" };
  if (ctx.simulation) return { simulation: true, aurait_cree: fiche };
  const { data, error } = await ctx.sb.from("sav").insert({ ...fiche, reponses: { source: "agent WhatsApp", demande_par: ctx.demandeur } }).select("id,numero").single();
  if (error) throw new Error("Création du SAV : " + error.message);
  return { numero: data.numero, priorite, lien: `${QG}/sav.html?s=${data.id}` };
}
