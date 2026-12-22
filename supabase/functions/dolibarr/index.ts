// Pont QG <-> Dolibarr.
// Appelée par le QG (connexion de l'équipe obligatoire) ou par les robots de la base (clé secrète).
//
// Règle d'or : MATÉRIEL = Cedyan Energy, MAIN-D'ŒUVRE = ENR Pose.
//   - devis matériel seul (particulier ou pro)  -> Dolibarr Cedyan
//   - devis avec pose ENR (ou devenu chantier)  -> Dolibarr ENR Pose
//   - factures d'acompte / de solde de chantier -> ENR Pose
//   - factures de SAV                           -> ENR Pose
//
// Actions :
//   etat                 : teste la connexion, repère les entités Cedyan / ENR Pose
//   synchro_stock        : envoie les mouvements du QG à Dolibarr, puis recopie les quantités de Dolibarr
//   rapprocher_produits  : relie les produits du catalogue aux références Dolibarr identiques
//   envoyer_devis        : recopie un devis du QG dans Dolibarr (même référence, dans « Réf. client »)
//   facture_chantier     : facture d'acompte ou de solde d'un chantier (ENR Pose)
//   facture_sav          : facture d'une intervention SAV payante (ENR Pose)
//   synchro_factures     : met à jour les impayés, les devis signés, rattrape les devis pas encore recopiés
//   relancer_facture     : envoie un rappel de paiement au client (au nom de la bonne société)
//   appliquer_prix       : Yann valide des prix publics lus dans Dolibarr -> tarifs du QG (Dolibarr n'est jamais modifié)
//   ignorer_prix         : Yann écarte un prix Dolibarr (il ne sera reproposé que si Dolibarr change encore)
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors } from "./cors.ts";
import { client, DEFAUT, ErreurDoli, filtre, jour, ts, acces, type Config, type Doli, type Entite } from "./client.ts";
import { identite, gabarit, envoyerEmail, esc, euro, dateFr } from "./courrier.ts";

const ACTIONS_ROBOT = new Set(["synchro_stock", "synchro_factures", "etat", "test_brouillon", "lire_test"]);
// Une ligne sans produit du catalogue qui parle de pose, d'intervention ou de déplacement = main-d'œuvre
const MAIN_OEUVRE = /pose|install|main.d|d[ée]placement|intervention|mise en service|raccordement|diagnostic|forfait|heure/i;
const estMainOeuvre = (l: any) => !l.produit_id && MAIN_OEUVRE.test(String(l.libelle || ""));
const EMAIL_OK = /^[^@\s'"]+@[^@\s'"]+\.[^@\s'"]+$/;

Deno.serve(async (req) => {
  const CORS = cors(req);
  const rep = (corps: unknown, statut = 200) => new Response(JSON.stringify(corps), { status: statut, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const p = await req.json().catch(() => ({}));
  let qui = "robot";

  // --- Qui appelle ? ---
  const cleCron = req.headers.get("x-cle-cron");
  if (cleCron) {
    const { data: ok } = await sb.rpc("verifier_cle_cron", { cle: cleCron });
    if (ok !== true || !ACTIONS_ROBOT.has(p.action)) return rep({ erreur: "Accès refusé" }, 403);
  } else {
    const utilisateur = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("authorization") || "" } } });
    const { data: u } = await utilisateur.auth.getUser();
    const { data: equipe } = await utilisateur.from("staff").select("email").limit(1);
    if (!u?.user || !equipe?.length) return rep({ erreur: "Réservé à l'équipe Cedyan" }, 403);
    qui = u.user.email || "équipe";
  }

  const cfg = await lireConfig(sb);
  try {
    if (p.action === "etat") return rep(await etat(sb, cfg));
    const doli = client(cfg);
    let res: unknown;
    switch (p.action) {
      case "synchro_stock": res = await synchroStock(sb, doli, cfg, cleCron); break;
      case "rapprocher_produits": res = await rapprocherProduits(sb, doli); break;
      case "envoyer_devis": res = await envoyerDevis(sb, doli, cfg, String(p.devis_id || "")); break;
      case "facture_chantier": res = await factureChantier(sb, doli, cfg, String(p.chantier_id || ""), p.type === "solde" ? "solde" : "acompte", !!p.envoyer, p.pct); break;
      case "facture_sav": res = await factureSav(sb, doli, cfg, String(p.sav_id || ""), !!p.envoyer); break;
      case "synchro_factures": res = await synchroFactures(sb, doli, cfg); break;
      case "relancer_facture": res = await relancerFacture(sb, String(p.facture_id || "")); break;
      case "appliquer_prix": res = await traiterPrix(sb, p.produits, "applique", qui); break;
      case "ignorer_prix": res = await traiterPrix(sb, p.produits, "ignore", qui); break;
      case "test_brouillon": res = await testBrouillon(doli, cfg, p.entite === "cedyan" ? "cedyan" : "enr", Number(p.devis_id) || 0); break;
      case "lire_test": res = await lireTest(doli, p.entite === "cedyan" ? "cedyan" : "enr", Number(p.devis_id) || 0); break;
      default: return rep({ erreur: "Action inconnue" }, 400);
    }
    await journal(sb, p.action, true, `${qui} : ${JSON.stringify(res).slice(0, 400)}`);
    return rep({ ok: true, ...(res as object) });
  } catch (e) {
    const msg = String((e as Error).message || e);
    console.error(p.action, msg);
    await journal(sb, String(p.action || "?"), false, `${qui} : ${msg}`);
    return rep({ ok: false, erreur: msg }, e instanceof ErreurDoli ? 502 : 500);
  }
});

/* ------------------------------------------------------------------ outils */

async function lireConfig(sb: any): Promise<Config> {
  const { data } = await sb.from("reglages").select("valeur").eq("cle", "dolibarr").maybeSingle();
  return { ...DEFAUT, ...(data?.valeur || {}) };
}
async function sauverConfig(sb: any, cfg: Config) {
  await sb.from("reglages").upsert({ cle: "dolibarr", valeur: cfg, updated_at: new Date().toISOString() });
}
async function journal(sb: any, action: string, ok: boolean, detail: string) {
  await sb.from("dolibarr_journal").insert({ action, ok, detail: detail.slice(0, 1000) });
}
const lien = async (sb: any, objet: string, cle: string, entite: Entite) =>
  (await sb.from("dolibarr_liens").select("dolibarr_id,dolibarr_ref").eq("objet", objet).eq("cle_locale", cle).eq("entite", entite).maybeSingle()).data;
const lier = (sb: any, objet: string, cle: string, entite: Entite, id: number, ref?: string | null) =>
  sb.from("dolibarr_liens").upsert({ objet, cle_locale: cle, entite, dolibarr_id: id, dolibarr_ref: ref || null, maj_le: new Date().toISOString() }, { onConflict: "objet,cle_locale,entite" });

// Matériel -> Cedyan ; pose -> ENR Pose
async function entiteDuDevis(sb: any, d: any): Promise<Entite> {
  if (d.demande?.installateur === "pose_enr") return "enr";
  const { count } = await sb.from("chantiers").select("id", { count: "exact", head: true }).eq("devis_id", d.id);
  return count ? "enr" : "cedyan";
}

/* ------------------------------------------------------------------ état */

async function etat(sb: any, cfg: Config) {
  const { url, cle } = acces();
  if (!url || !cle) return { ok: false, connecte: false, message: "Adresse ou clé Dolibarr absente des secrets Supabase.", config: cfg };
  const doli = client({ ...cfg, multi_societe: false });
  const t0 = Date.now();
  const st = await doli.get("status");
  const duree = Date.now() - t0;
  // Module multi-société : on repère les entités par leur nom
  let entites: any[] = [], diag = "";
  try { entites = await doli.liste("multicompany?limit=50"); } catch (e) { diag = (e as Error).message; entites = []; }
  // Repli : si la liste n'est pas exposée par l'API, on interroge chaque entité (1 à 6) par son en-tête
  if (!Array.isArray(entites) || entites.length < 2) {
    const trouvees: any[] = [];
    for (let n = 1; n <= 6; n++) {
      try {
        const r = await fetch(`${url}/setup/company`, { headers: { DOLAPIKEY: cle, DOLAPIENTITY: String(n), Accept: "application/json" }, signal: AbortSignal.timeout(10000) });
        if (!r.ok) { if (n === 1) diag += ` | setup/company ${r.status}`; continue; }
        const j = await r.json();
        const nom = j?.name || j?.nom || "";
        if (nom && !trouvees.some((x) => x.label === nom)) trouvees.push({ id: n, label: nom });
      } catch { /* entité absente */ }
    }
    if (trouvees.length > 1) entites = trouvees;
    else diag += ` | entités vues : ${trouvees.map((x) => x.id + "=" + x.label).join(", ") || "aucune"}`;
  }
  if (Array.isArray(entites) && entites.length > 1) {
    const nom = (x: any) => String(x.label || x.name || "").toUpperCase();
    const ced = entites.find((x) => nom(x).includes("CEDYAN"));
    const enr = entites.find((x) => nom(x).includes("ENR"));
    const neuf = { ...cfg, multi_societe: true, entite_cedyan: ced ? +ced.id : cfg.entite_cedyan, entite_enr: enr ? +enr.id : cfg.entite_enr };
    if (JSON.stringify(neuf) !== JSON.stringify(cfg)) { await sauverConfig(sb, neuf); cfg = neuf; }
  }
  await journal(sb, "etat", true, `Dolibarr ${st?.success?.dolibarr_version || "?"} en ${duree} ms`);
  return {
    ok: true, connecte: true, version: st?.success?.dolibarr_version || null, duree_ms: duree, lent: duree > 4000,
    entites: (Array.isArray(entites) ? entites : []).map((x: any) => ({ id: +x.id, nom: x.label || x.name })), config: cfg, diag: diag || undefined,
  };
}

/* ------------------------------------------------------------------ stock */

async function idProduit(sb: any, doli: Doli, ref: string): Promise<number | null> {
  const l = await lien(sb, "produit", ref, "cedyan");
  if (l) return l.dolibarr_id;
  try {
    const p = await doli.get(`products/ref/${encodeURIComponent(ref)}`);
    if (p?.id) { await lier(sb, "produit", ref, "cedyan", +p.id, p.ref); return +p.id; }
  } catch (e) { if (!(e instanceof ErreurDoli) || e.statut !== 404) throw e; }
  return null;
}

async function entrepot(sb: any, doli: Doli, cfg: Config): Promise<number> {
  if (cfg.entrepot_id) return cfg.entrepot_id;
  const l = await doli.liste("warehouses?limit=20&sortfield=t.rowid&sortorder=ASC");
  if (!l.length) throw new ErreurDoli(0, "Aucun entrepôt dans Dolibarr : créez-en un (Produits > Entrepôts).");
  cfg.entrepot_id = +l[0].id; await sauverConfig(sb, cfg);
  return cfg.entrepot_id;
}

async function synchroStock(sb: any, doli: Doli, cfg: Config, cleCron: string | null = null) {
  // 1) Mouvements faits dans le QG (ventes, chantiers, réceptions, corrections) -> Dolibarr
  const { data: mvts } = await sb.from("stock_mouvements").select("*").or("envoye_dolibarr.is.null,envoye_dolibarr.eq.false").order("created_at").limit(200);
  const bloques = new Set<string>();
  let envoyes = 0;
  if (mvts?.length) {
    const ent = await entrepot(sb, doli, cfg);
    for (const m of mvts) {
      if (!Number(m.quantite)) { await sb.from("stock_mouvements").update({ envoye_dolibarr: true }).eq("id", m.id); continue; }
      try {
        const pid = await idProduit(sb, doli, m.ref);
        if (!pid) { bloques.add(m.ref); continue; }
        const id = await doli.post("stockmovements", { product_id: pid, warehouse_id: ent, qty: Number(m.quantite), movementlabel: `QG : ${m.motif || "mouvement"} ${m.document || ""}`.trim().slice(0, 120) });
        await sb.from("stock_mouvements").update({ envoye_dolibarr: true, dolibarr_id: String(id) }).eq("id", m.id);
        envoyes++;
      } catch (e) { bloques.add(m.ref); console.error("mouvement", m.ref, (e as Error).message); }
    }
  }
  // 2) Quantités de Dolibarr -> QG (Dolibarr fait référence)
  const { data: prods } = await sb.from("produits").select("id,ref_dolibarr").not("ref_dolibarr", "is", null).limit(5000);
  const produitDe = new Map<string, string>((prods || []).map((x: any) => [String(x.ref_dolibarr), x.id]));
  let page = 0, lus = 0;
  const lignes: any[] = [];
  const prixLus = new Map<string, { ttc: number; libelle: string }>();
  while (page < 30) {
    const l = await doli.liste(`products?limit=200&page=${page}&mode=1&includestockdata=1&sortfield=t.rowid&sortorder=ASC`);
    if (!l.length) break;
    for (const p of l) {
      lus++;
      if (!p.ref || bloques.has(p.ref) || String(p.status ?? p.tosell ?? "1") === "0" && String(p.status_buy ?? p.tobuy ?? "1") === "0") continue;
      lignes.push({
        ref: String(p.ref), libelle: String(p.label || p.ref).slice(0, 200), produit_id: produitDe.get(String(p.ref)) || null,
        quantite: Number(p.stock_reel) || 0,
        seuil_alerte: p.seuil_stock_alerte != null && p.seuil_stock_alerte !== "" ? Number(p.seuil_stock_alerte) : null,
        stock_desire: p.desiredstock != null && p.desiredstock !== "" ? Number(p.desiredstock) : null,
        source: "dolibarr", maj_le: new Date().toISOString(),
      });
      const ttc = prixPublic(p);
      if (ttc > 0) prixLus.set(String(p.ref), { ttc, libelle: String(p.label || p.ref).slice(0, 200) });
      if (!(await lien(sb, "produit", String(p.ref), "cedyan"))) await lier(sb, "produit", String(p.ref), "cedyan", +p.id, p.ref);
    }
    if (l.length < 200) break;
    page++;
  }
  // Ne pas écraser les seuils réglés dans le QG si Dolibarr n'en a pas
  for (let i = 0; i < lignes.length; i += 300) {
    const bloc = lignes.slice(i, i + 300);
    const { data: exist } = await sb.from("stock_articles").select("ref,seuil_alerte,stock_desire").in("ref", bloc.map((x) => x.ref));
    const ex = new Map((exist || []).map((x: any) => [x.ref, x]));
    bloc.forEach((x) => { const e: any = ex.get(x.ref); if (e) { if (x.seuil_alerte == null) x.seuil_alerte = e.seuil_alerte; if (x.stock_desire == null) x.stock_desire = e.stock_desire; } });
    const { error } = await sb.from("stock_articles").upsert(bloc, { onConflict: "ref" });
    if (error) throw new Error("Enregistrement du stock : " + error.message);
  }
  // 3) Prix publics : lecture seule, chaque écart est proposé à Yann (rien ne change tout seul)
  let prix: unknown = null;
  try { prix = await comparerPrix(sb, prixLus, produitDe, cleCron); }
  catch (e) { prix = { erreur: (e as Error).message }; console.error("prix", (e as Error).message); }
  return { mouvements_envoyes: envoyes, references_bloquees: [...bloques].slice(0, 20), produits_lus: lus, articles_mis_a_jour: lignes.length, prix };
}

/* ------------------------------------------------------------------ prix publics (Dolibarr fait foi, Yann valide) */

// Prix de vente TTC affiché dans Dolibarr (niveau 1 si les prix multiples sont activés)
function prixPublic(p: any): number {
  const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? Math.round(x * 100) / 100 : 0; };
  const mp = p.multiprices_ttc;
  if (mp && typeof mp === "object") { const v = n(mp["1"] ?? mp[1]); if (v > 0) return v; }
  return n(p.price_ttc) || n(p.price);
}

async function comparerPrix(sb: any, prixLus: Map<string, { ttc: number; libelle: string }>, produitDe: Map<string, string>, cleCron: string | null) {
  const ids = [...produitDe.values()];
  if (!ids.length || !prixLus.size) return { ecarts: 0, nouveaux: 0 };
  const { data: tar, error: e1 } = await sb.from("tarifs").select("produit_id,prix_public").in("produit_id", ids);
  if (e1) throw new Error("Lecture des tarifs : " + e1.message);
  const { data: deja, error: e2 } = await sb.from("prix_dolibarr").select("produit_id,prix_dolibarr,statut");
  if (e2) throw new Error("Table prix_dolibarr : " + e2.message);
  const qg = new Map<string, number | null>((tar || []).map((t: any) => [t.produit_id, t.prix_public == null ? null : Number(t.prix_public)]));
  const vu = new Map<string, any>((deja || []).map((x: any) => [x.produit_id, x]));
  const aEcrire: any[] = [], aEffacer: string[] = [];
  let ecarts = 0, nouveaux = 0;
  for (const [ref, pid] of produitDe) {
    const d = prixLus.get(ref);
    if (!d) continue;
    const actuel = qg.has(pid) ? qg.get(pid)! : null;
    const avant = vu.get(pid);
    const egal = actuel != null && Math.abs(actuel - d.ttc) < 0.005;
    if (egal) { if (avant?.statut === "a_valider") aEffacer.push(pid); continue; }
    ecarts++;
    const memePrix = avant && Math.abs(Number(avant.prix_dolibarr) - d.ttc) < 0.005;
    // Déjà proposé (ou écarté par Yann) pour ce même prix Dolibarr : on ne redemande pas
    if (memePrix && (avant.statut === "a_valider" || avant.statut === "ignore")) continue;
    nouveaux++;
    aEcrire.push({ produit_id: pid, ref_dolibarr: ref, libelle: d.libelle, prix_dolibarr: d.ttc, prix_qg: actuel, statut: "a_valider", vu_le: new Date().toISOString(), traite_le: null, traite_par: null });
  }
  for (let i = 0; i < aEcrire.length; i += 300) {
    const { error } = await sb.from("prix_dolibarr").upsert(aEcrire.slice(i, i + 300), { onConflict: "produit_id" });
    if (error) throw new Error("Enregistrement des prix à valider : " + error.message);
  }
  // Le prix du QG est déjà le bon (corrigé à la main) : plus rien à valider
  if (aEffacer.length) await sb.from("prix_dolibarr").delete().in("produit_id", aEffacer).eq("statut", "a_valider");
  if (nouveaux && cleCron) await prevenirPrix(nouveaux, cleCron); // quand c'est le QG qui lance, Yann voit déjà la liste
  return { ecarts, nouveaux };
}

async function prevenirPrix(n: number, cle: string) {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/notifs`, { method: "POST", headers: { "Content-Type": "application/json", "x-cle-cron": cle },
      body: JSON.stringify({ action: "evenement", type: "demande", id: "prix-" + new Date().toISOString().slice(0, 13), titre: `💶 ${n} prix Dolibarr à valider`, texte: "Le prix public a changé dans Dolibarr. Rien n'a bougé dans le QG : ouvre-le pour valider.", lien: "https://qg.cedyan-energy.net/?prix=1" }) });
  } catch (_) { /* la notification est un plus */ }
}

async function traiterPrix(sb: any, produits: unknown, statut: "applique" | "ignore", qui: string) {
  const ids = Array.isArray(produits) ? produits.map(String).filter(Boolean).slice(0, 2000) : [];
  if (!ids.length) throw new Error("Aucun produit choisi");
  const { data: lignes, error } = await sb.from("prix_dolibarr").select("produit_id,prix_dolibarr").in("produit_id", ids).eq("statut", "a_valider");
  if (error) throw new Error(error.message);
  let faits = 0;
  for (const l of lignes || []) {
    if (statut === "applique") {
      // Seul le prix public du QG change ; le prix pro n'est pas touché, Dolibarr non plus
      const { data: t } = await sb.from("tarifs").update({ prix_public: l.prix_dolibarr, updated_at: new Date().toISOString() }).eq("produit_id", l.produit_id).select("produit_id");
      if (!t?.length) { const { error: e } = await sb.from("tarifs").insert({ produit_id: l.produit_id, prix_public: l.prix_dolibarr }); if (e) continue; }
    }
    await sb.from("prix_dolibarr").update({ statut, traite_le: new Date().toISOString(), traite_par: qui }).eq("produit_id", l.produit_id);
    faits++;
  }
  return { [statut === "applique" ? "appliques" : "ignores"]: faits };
}

async function rapprocherProduits(sb: any, doli: Doli) {
  const refs = new Map<string, any>();
  for (let page = 0; page < 30; page++) {
    const l = await doli.liste(`products?limit=200&page=${page}&mode=1&sortfield=t.rowid&sortorder=ASC`);
    l.forEach((p: any) => refs.set(String(p.ref).toUpperCase().replace(/\s+/g, ""), p));
    if (l.length < 200) break;
  }
  const { data: prods } = await sb.from("produits").select("id,ref,nom,marque,ref_dolibarr").limit(5000);
  let relies = 0; const sans: string[] = [];
  for (const x of prods || []) {
    if (x.ref_dolibarr) continue;
    const p = refs.get(String(x.ref || "").toUpperCase().replace(/\s+/g, ""));
    if (p) { await sb.from("produits").update({ ref_dolibarr: p.ref }).eq("id", x.id); relies++; }
    else sans.push([x.marque, x.nom].filter(Boolean).join(" "));
  }
  return { produits_dolibarr: refs.size, relies, sans_correspondance: sans.length, exemples_sans_correspondance: sans.slice(0, 15) };
}

/* ------------------------------------------------------------------ tiers */

type Contact = { nom: string; email: string; telephone?: string; adresse?: string; commune?: string; siren?: string; entreprise?: string };

async function tiers(sb: any, doli: Doli, e: Entite, c: Contact): Promise<number> {
  const email = String(c.email || "").trim().toLowerCase();
  if (!EMAIL_OK.test(email)) throw new ErreurDoli(0, "L'e-mail du client est obligatoire (et doit être valide) pour créer sa fiche dans Dolibarr.");
  const l = await lien(sb, "tiers", email, e);
  if (l) return l.dolibarr_id;
  const trouves = await doli.liste(`thirdparties?limit=1&sqlfilters=${filtre("t.email", email)}`, e);
  let id: number;
  if (trouves.length) id = +trouves[0].id;
  else {
    const nom = (c.entreprise || c.nom || email).trim().slice(0, 120);
    id = await creerTiers(doli, e, {
      name: nom, name_alias: c.entreprise && c.nom ? c.nom : undefined, email, phone: c.telephone || undefined,
      address: c.adresse || undefined, town: c.commune || undefined, client: 1,
      idprof1: c.siren || undefined, note_private: "Fiche créée automatiquement par le QG.",
    });
  }
  await lier(sb, "tiers", email, e, id);
  return id;
}

// Création d'une fiche client. « Prospect / Client » et « Fournisseur » sont obligatoires chez ENR Pose
// (client = 1, fournisseur = 0). Le code client aussi : si Dolibarr ne le numérote pas tout seul,
// le QG prend le suivant dans le format déjà utilisé (lu en lecture seule), après avoir vérifié qu'il est libre.
async function creerTiers(doli: Doli, e: Entite, fiche: Record<string, unknown>): Promise<number> {
  const base = { client: 1, prospect: 0, fournisseur: 0, ...fiche };
  try { return +(await doli.post("thirdparties", { ...base, code_client: "-1" }, e)); }
  catch (err) { if (!(err instanceof ErreurDoli) || err.statut !== 500) throw err; }
  let derniere: unknown = null;
  for (let essai = 0; essai < 3; essai++) {
    const code = await prochainCodeClient(doli, e, essai);
    try { return +(await doli.post("thirdparties", { ...base, code_client: code }, e)); }
    catch (err) { derniere = err; if (!(err instanceof ErreurDoli) || err.statut !== 500) throw err; }
  }
  throw derniere;
}

async function codeLibre(doli: Doli, e: Entite, code: string) {
  return (await doli.liste(`thirdparties?limit=1&sqlfilters=${filtre("t.code_client", code)}`, e)).length === 0;
}

async function prochainCodeClient(doli: Doli, e: Entite, decalage = 0): Promise<string> {
  const l = await doli.liste("thirdparties?limit=200&sortfield=t.rowid&sortorder=DESC", e);
  const codes = l.map((t: any) => String(t.code_client || "")).filter((c: string) => /^[\w.\-]{1,40}$/.test(c) && /\d+$/.test(c));
  // Format le plus courant parmi les derniers clients : préfixe + numéro
  const parPrefixe = new Map<string, { n: number; max: number; larg: number }>();
  for (const c of codes) {
    const m = c.match(/^(.*?)(\d+)$/)!;
    const v = parPrefixe.get(m[1]) || { n: 0, max: 0, larg: m[2].length };
    v.n++; v.max = Math.max(v.max, Number(m[2])); v.larg = Math.max(v.larg, m[2].length);
    parPrefixe.set(m[1], v);
  }
  const [prefixe, info] = [...parPrefixe.entries()].sort((a, b) => b[1].n - a[1].n)[0] || ["QG", { n: 0, max: 0, larg: 5 }];
  for (let k = 1 + decalage; k < 40 + decalage; k++) {
    const code = prefixe + String(info.max + k).padStart(info.larg, "0");
    if (await codeLibre(doli, e, code)) return code;
  }
  throw new ErreurDoli(0, "Impossible de trouver un code client libre chez " + (e === "enr" ? "ENR Pose" : "Cedyan"));
}

/* ------------------------------------------------------------------ devis */

async function envoyerDevis(sb: any, doli: Doli, cfg: Config, devisId: string) {
  const { data: d } = await sb.from("devis").select("*, demande:demandes(contact,installateur,profil)").eq("id", devisId).maybeSingle();
  if (!d) throw new Error("Devis introuvable");
  if (!d.numero || d.statut === "brouillon") throw new ErreurDoli(0, "Ce devis n'est pas encore validé : il partira dans Dolibarr dès sa validation.");
  const e = await entiteDuDevis(sb, d);
  const deja = await lien(sb, "devis", d.id, e);
  if (deja) { await marquerSigne(sb, doli, d, e, deja.dolibarr_id); return { deja: true, ref_dolibarr: deja.dolibarr_ref, entite: e }; }

  const c = d.demande?.contact || {};
  const socid = await tiers(sb, doli, e, { nom: c.nom, email: c.email || d.envoye_a, telephone: c.telephone, commune: c.commune, siren: c.siren, entreprise: c.entreprise });
  const { data: lignes } = await sb.from("devis_lignes").select("*").eq("devis_id", d.id).is("alternative_de", null).order("ordre");
  const validite = d.valide_jusqu ? Math.max(1, Math.round((Date.parse(d.valide_jusqu) - Date.now()) / 86400000)) : 30;
  const id = +(await doli.post("proposals", {
    socid, date: ts(d.valide_le || d.created_at), ref_client: d.numero, duree_validite: validite,
    note_private: `Devis ${d.numero} du QG (${d.grille === "pro" ? "grille pro" : "grille publique"}). Prix TTC finaux.`,
  }, e));
  for (const l of lignes || []) await ajouterLigne(sb, doli, `proposals/${id}/line`, e, cfg, l);
  await doli.post(`proposals/${id}/validate`, { notrigger: 0 }, e);
  const prop = await doli.get(`proposals/${id}`, e);
  await lier(sb, "devis", d.id, e, id, prop.ref);
  await sb.from("devis").update({ ref_dolibarr: prop.ref, dolibarr_statut: "valide" }).eq("id", d.id);
  await marquerSigne(sb, doli, { ...d, dolibarr_statut: "valide" }, e, id);
  return { ref_dolibarr: prop.ref, entite: e, lignes: (lignes || []).length };
}

async function ajouterLigne(sb: any, doli: Doli, chemin: string, e: Entite, cfg: Config, l: { libelle?: string; produit_id?: string | null; quantite?: number; prix_unitaire?: number; remise_pct?: number; main_oeuvre?: boolean }) {
  let fk: number | null = null;
  const mo = l.main_oeuvre ?? estMainOeuvre(l);
  if (l.produit_id && !mo) {
    const { data: p } = await sb.from("produits").select("ref_dolibarr").eq("id", l.produit_id).maybeSingle();
    if (p?.ref_dolibarr) fk = await idProduit(sb, doli, p.ref_dolibarr).catch(() => null);
  }
  await doli.post(chemin, {
    desc: String(l.libelle || "Article").slice(0, 500), qty: Number(l.quantite) || 1,
    subprice: Number(l.prix_unitaire) || 0, price_base_type: "TTC", tva_tx: mo ? cfg.tva : (cfg.tva_produits ?? 0),
    remise_percent: Number(l.remise_pct) || 0, product_type: mo ? 1 : 0, fk_product: fk || undefined,
  }, e);
}

// Devis accepté par le client sur le QG -> « Signé » dans Dolibarr ; refusé -> « Non signé »
async function marquerSigne(sb: any, doli: Doli, d: any, e: Entite, id: number) {
  const cible = d.statut === "accepte" ? "signe" : d.statut === "refuse" ? "refuse" : null;
  if (!cible || d.dolibarr_statut === cible) return;
  await doli.post(`proposals/${id}/close`, { status: cible === "signe" ? 2 : 3, note_private: cible === "signe" ? `Accepté en ligne${d.accepte_nom ? " par " + d.accepte_nom : ""}` : (d.refus_motif || "Refusé par le client"), notrigger: 0 }, e);
  await sb.from("devis").update({ dolibarr_statut: cible }).eq("id", d.id);
}

/* ------------------------------------------------------------------ factures */

async function finaliserFacture(sb: any, doli: Doli, e: Entite, id: number, local: Record<string, unknown>, envoyer: boolean) {
  await doli.post(`invoices/${id}/validate`, { notrigger: 0 }, e);
  const f = await doli.get(`invoices/${id}`, e);
  const row = {
    ...local, entite: e, dolibarr_id: id, ref: f.ref, total_ttc: Number(f.total_ttc) || 0,
    reste_a_payer: Number(f.remaintopay ?? f.total_ttc) || 0, date_facture: jour(f.date), echeance: jour(f.date_lim_reglement),
    statut: "impayee", maj_le: new Date().toISOString(),
  };
  const { data: fac, error } = await sb.from("factures").upsert(row, { onConflict: "entite,dolibarr_id" }).select().single();
  if (error) throw new Error("Enregistrement de la facture : " + error.message);
  let envoi = null;
  if (envoyer) envoi = await envoyerFacture(sb, doli, fac);
  return { facture: fac, envoi };
}

// PDF généré par Dolibarr, envoyé au client au nom de la bonne société
async function envoyerFacture(sb: any, doli: Doli, fac: any) {
  if (!EMAIL_OK.test(String(fac.email || ""))) return { ok: false, detail: "Pas d'e-mail client" };
  let pieces: { filename: string; content: string }[] = [];
  try {
    const doc = await doli.put("documents/builddoc", { modulepart: "facture", original_file: `${fac.ref}/${fac.ref}.pdf`, doctemplate: "", langcode: "fr_FR" }, fac.entite);
    if (doc?.content) pieces = [{ filename: `${fac.ref}.pdf`, content: doc.content }];
  } catch (e) { console.error("builddoc", (e as Error).message); }
  const id = await identite(sb, fac.entite);
  const quoi = fac.type === "acompte" ? "la facture d'acompte" : fac.type === "solde" ? "la facture de solde" : fac.type === "sav" ? "la facture de l'intervention" : "votre facture";
  const html = gabarit(id, `Votre facture ${esc(fac.ref)}`, `<p>Bonjour${fac.client_nom ? " " + esc(fac.client_nom) : ""},</p>
<p>Vous trouverez ci-joint ${quoi} <b>${esc(fac.ref)}</b> d'un montant de <b>${euro(fac.total_ttc)}</b>${fac.echeance ? `, à régler avant le ${dateFr(fac.echeance)}` : ""}.</p>
${pieces.length ? "" : "<p>Le PDF vous sera transmis séparément.</p>"}<p>Pour toute question, répondez simplement à ce message.</p><p>Merci de votre confiance,<br>${esc(id.nom)}</p>`);
  const r = await envoyerEmail(id, { a: fac.email, sujet: `${id.nom} : facture ${fac.ref}`, html, pieces });
  return { ok: r.ok, pdf: pieces.length > 0, detail: r.detail };
}

async function factureChantier(sb: any, doli: Doli, cfg: Config, chantierId: string, type: "acompte" | "solde", envoyer: boolean, pctDemande?: number) {
  const { data: c } = await sb.from("chantiers").select("*").eq("id", chantierId).maybeSingle();
  if (!c) throw new Error("Chantier introuvable");
  const { data: exist } = await sb.from("factures").select("*").eq("chantier_id", c.id).eq("type", type).neq("statut", "annulee").maybeSingle();
  if (exist) return { deja: true, facture: exist };
  const e: Entite = "enr";
  const socid = await tiers(sb, doli, e, { nom: c.client_nom, email: c.email, telephone: c.telephone, adresse: c.adresse, commune: c.commune });
  const { data: d } = c.devis_id ? await sb.from("devis").select("id,numero,total_ttc").eq("id", c.devis_id).maybeSingle() : { data: null };
  const propal = d ? await lien(sb, "devis", d.id, e) : null;
  const base = { socid, date: ts(), ref_client: c.numero || d?.numero || undefined, note_private: `Chantier ${c.numero || ""} (QG)`, linked_objects: propal ? { propal: propal.dolibarr_id } : undefined };
  let avertissement: string | null = null;

  if (type === "acompte") {
    if (!d?.total_ttc) throw new ErreurDoli(0, "Le chantier n'a pas de devis chiffré : impossible de calculer l'acompte.");
    const pct = Number(pctDemande) > 0 ? Number(pctDemande) : (Number(c.acompte_pct) || cfg.acompte_pct);
    const montant = Math.round(Number(d.total_ttc) * pct) / 100;
    const id = +(await doli.post("invoices", { ...base, type: 3 }, e));
    // L'acompte suit la TVA du devis : part matériel (0 %) et part main-d'œuvre (8,5 %)
    const { data: ld } = await sb.from("devis_lignes").select("libelle,produit_id,quantite,prix_unitaire,remise_pct").eq("devis_id", d.id).is("alternative_de", null);
    const tot = (l: any) => (Number(l.quantite) || 0) * (Number(l.prix_unitaire) || 0) * (1 - (Number(l.remise_pct) || 0) / 100);
    const mo = (ld || []).filter(estMainOeuvre).reduce((a: number, l: any) => a + tot(l), 0), tout = (ld || []).reduce((a: number, l: any) => a + tot(l), 0) || Number(d.total_ttc);
    const partMo = Math.round(montant * (mo / tout) * 100) / 100, partMat = Math.round((montant - partMo) * 100) / 100;
    const lib = `Acompte de ${pct} % sur le devis ${d.numero || ""} (chantier ${c.numero || c.client_nom})`;
    if (partMat > 0) await ajouterLigne(sb, doli, `invoices/${id}/lines`, e, cfg, { libelle: lib + (partMo > 0 ? " : matériel" : ""), quantite: 1, prix_unitaire: partMat, main_oeuvre: false });
    if (partMo > 0) await ajouterLigne(sb, doli, `invoices/${id}/lines`, e, cfg, { libelle: lib + " : main-d'œuvre", quantite: 1, prix_unitaire: partMo, main_oeuvre: true });
    const r = await finaliserFacture(sb, doli, e, id, { type, chantier_id: c.id, devis_id: d.id, client_nom: c.client_nom, email: c.email, telephone: c.telephone }, envoyer);
    return { ...r, avertissement };
  }

  // Solde : toutes les lignes du devis, moins l'acompte déjà facturé
  if (!d) throw new ErreurDoli(0, "Le chantier n'a pas de devis : faites la facture de solde dans Dolibarr.");
  const id = +(await doli.post("invoices", { ...base, type: 0 }, e));
  const { data: lignes } = await sb.from("devis_lignes").select("*").eq("devis_id", d.id).is("alternative_de", null).order("ordre");
  for (const l of lignes || []) await ajouterLigne(sb, doli, `invoices/${id}/lines`, e, cfg, l);
  const { data: acomptes } = await sb.from("factures").select("*").eq("chantier_id", c.id).eq("type", "acompte").neq("statut", "annulee");
  for (const a of acomptes || []) {
    try {
      await doli.post(`invoices/${a.dolibarr_id}/markAsCreditAvailable`, {}, e).catch(() => null);
      const remises = await doli.liste(`thirdparties/${socid}/fixedamountdiscounts?filter=available`, e);
      const r = remises.find((x: any) => String(x.fk_facture_source) === String(a.dolibarr_id));
      if (!r) throw new Error("remise introuvable");
      await doli.post(`invoices/${id}/usediscount/${r.id}`, {}, e);
    } catch {
      avertissement = `L'acompte ${a.ref} n'a pas pu être déduit automatiquement (il doit d'abord être payé). Déduisez-le dans Dolibarr avant d'envoyer la facture.`;
      envoyer = false;
    }
  }
  const r = await finaliserFacture(sb, doli, e, id, { type, chantier_id: c.id, devis_id: d.id, client_nom: c.client_nom, email: c.email, telephone: c.telephone }, envoyer);
  return { ...r, avertissement };
}

async function factureSav(sb: any, doli: Doli, cfg: Config, savId: string, envoyer: boolean) {
  const { data: s } = await sb.from("sav").select("*").eq("id", savId).maybeSingle();
  if (!s) throw new Error("SAV introuvable");
  const f = s.facture || {};
  if (f.prise_en_charge !== "payant" || !(f.lignes || []).length) throw new ErreurDoli(0, "Ce SAV n'a rien à facturer (garantie ou lignes vides).");
  const { data: exist } = await sb.from("factures").select("*").eq("sav_id", s.id).neq("statut", "annulee").maybeSingle();
  if (exist) return { deja: true, facture: exist };
  const e: Entite = "enr";
  const socid = await tiers(sb, doli, e, { nom: s.nom, email: s.email, telephone: s.telephone, adresse: s.adresse, commune: s.commune });
  const id = +(await doli.post("invoices", { socid, type: 0, date: ts(), ref_client: s.numero || undefined, note_private: `SAV ${s.numero || ""} (QG)` }, e));
  for (const l of f.lignes) await ajouterLigne(sb, doli, `invoices/${id}/lines`, e, cfg, { libelle: l.libelle, quantite: 1, prix_unitaire: Number(l.montant) || 0, main_oeuvre: !/pi[eè]ce|mat[ée]riel/i.test(l.libelle || "") });
  const r = await finaliserFacture(sb, doli, e, id, { type: "sav", sav_id: s.id, client_nom: s.nom, email: s.email, telephone: s.telephone }, envoyer);
  await sb.from("sav").update({ facture: { ...f, statut: "facture", ref_facture: r.facture.ref }, updated_at: new Date().toISOString() }).eq("id", s.id);
  return r;
}

/* ------------------------------------------------------------------ synchro du matin */

async function synchroFactures(sb: any, doli: Doli, cfg: Config) {
  const entites: Entite[] = cfg.multi_societe && cfg.entite_enr ? ["cedyan", "enr"] : ["cedyan"];
  let impayees = 0, payees = 0;
  for (const e of entites) {
    const l = await doli.liste("invoices?status=unpaid&limit=500&sortfield=t.rowid&sortorder=DESC", e);
    const noms = new Map<string, any>();
    const vus = new Set<number>();
    const { data: locales } = await sb.from("factures").select("id,dolibarr_id,type").eq("entite", e);
    const connues = new Map((locales || []).map((x: any) => [x.dolibarr_id, x]));
    for (const f of l) {
      vus.add(+f.id);
      if (!noms.has(f.socid)) noms.set(f.socid, await doli.get(`thirdparties/${f.socid}`, e).catch(() => ({})));
      const t = noms.get(f.socid) || {};
      const row: any = {
        entite: e, dolibarr_id: +f.id, ref: f.ref, client_nom: t.name || null, email: t.email || null, telephone: t.phone || null,
        total_ttc: Number(f.total_ttc) || 0, reste_a_payer: Number(f.remaintopay ?? f.total_ttc) || 0,
        date_facture: jour(f.date), echeance: jour(f.date_lim_reglement), statut: "impayee", maj_le: new Date().toISOString(),
      };
      if (!connues.has(+f.id)) row.type = String(f.type) === "3" ? "acompte" : "vente";
      await sb.from("factures").upsert(row, { onConflict: "entite,dolibarr_id" });
      impayees++;
    }
    // Celles qui ne sont plus dans la liste des impayées : payées ou annulées
    const { data: ouvertes } = await sb.from("factures").select("id,dolibarr_id,sav_id").eq("entite", e).eq("statut", "impayee");
    for (const o of ouvertes || []) {
      if (!o.dolibarr_id || vus.has(o.dolibarr_id)) continue;
      const f = await doli.get(`invoices/${o.dolibarr_id}`, e).catch(() => null);
      if (!f) continue;
      const st = String(f.statut ?? f.status);
      const statut = st === "2" || String(f.paye) === "1" ? "payee" : st === "3" ? "annulee" : st === "0" ? "brouillon" : "impayee";
      await sb.from("factures").update({ statut, reste_a_payer: statut === "payee" ? 0 : Number(f.remaintopay ?? 0), maj_le: new Date().toISOString() }).eq("id", o.id);
      if (statut === "payee") {
        payees++;
        if (o.sav_id) {
          const { data: s } = await sb.from("sav").select("facture").eq("id", o.sav_id).maybeSingle();
          if (s?.facture) await sb.from("sav").update({ facture: { ...s.facture, statut: "paye" } }).eq("id", o.sav_id);
        }
      }
    }
  }
  // Devis envoyés ou acceptés pas encore recopiés, et statuts signés à reporter
  // Rattrapage automatique : seulement les devis envoyés depuis la mise en service (les anciens se copient à la main)
  const { data: devis } = await sb.from("devis").select("id,statut,dolibarr_statut").in("statut", ["envoye", "accepte", "refuse"]).gte("envoye_le", (cfg as any).recopie_depuis || "2026-11-27").order("updated_at", { ascending: false }).limit(60);
  let recopies = 0; const erreurs: string[] = [];
  for (const d of (devis || []).filter((x: any) => !x.dolibarr_statut || (x.statut === "accepte" && x.dolibarr_statut !== "signe") || (x.statut === "refuse" && x.dolibarr_statut !== "refuse")).slice(0, 10)) {
    try { await envoyerDevis(sb, doli, cfg, d.id); recopies++; } catch (e) { erreurs.push((e as Error).message); }
  }
  // Relance automatique (seulement si activée dans les réglages)
  let relancees = 0;
  if (cfg.relance_auto) {
    const { data: retard } = await sb.from("factures").select("*").eq("statut", "impayee").lt("echeance", new Date().toISOString().slice(0, 10));
    for (const f of retard || []) {
      const jours = Math.floor((Date.now() - Date.parse(f.echeance)) / 86400000);
      const palier = cfg.relance_impayes_jours.filter((j) => jours >= j).length;
      if (palier > (f.relances || 0)) { const r = await relancerFacture(sb, f.id); if (r.ok) relancees++; }
    }
  }
  return { impayees, payees, devis_recopies: recopies, erreurs: erreurs.slice(0, 5), relancees };
}

async function relancerFacture(sb: any, factureId: string) {
  const { data: f } = await sb.from("factures").select("*").eq("id", factureId).maybeSingle();
  if (!f) throw new Error("Facture introuvable");
  if (f.statut !== "impayee") return { ok: false, detail: "Cette facture n'est plus à payer." };
  if (!EMAIL_OK.test(String(f.email || ""))) throw new Error("Pas d'e-mail pour ce client : appelez-le.");
  const id = await identite(sb, f.entite);
  const html = gabarit(id, "Petit rappel de paiement", `<p>Bonjour${f.client_nom ? " " + esc(f.client_nom) : ""},</p>
<p>Sauf erreur de notre part, la facture <b>${esc(f.ref)}</b>${f.date_facture ? ` du ${dateFr(f.date_facture)}` : ""} reste à régler : <b>${euro(f.reste_a_payer || f.total_ttc)}</b>${f.echeance ? ` (échéance le ${dateFr(f.echeance)})` : ""}.</p>
<p>Si le paiement est déjà parti, merci de ne pas tenir compte de ce message. Pour toute question, répondez simplement à cet e-mail.</p><p>Bonne journée,<br>${esc(id.nom)}</p>`);
  const r = await envoyerEmail(id, { a: f.email, sujet: `Rappel : facture ${f.ref}`, html });
  if (r.ok) await sb.from("factures").update({ relance_le: new Date().toISOString(), relances: (f.relances || 0) + 1 }).eq("id", f.id);
  return { ok: r.ok, detail: r.detail };
}

/* ------------------------------------------------------------------ test sans risque */
// Crée 1 fiche client TEST et 1 devis BROUILLON (jamais validé : pas de numéro définitif).
// Rien n'est enregistré côté QG, pour que la fiche puisse être effacée dans Dolibarr sans laisser de lien.
async function testBrouillon(doli: Doli, cfg: Config, e: Entite, devisExistant = 0) {
  const email = "test-qg@cedyan-energy.net";
  const trouves = await doli.liste(`thirdparties?limit=1&sqlfilters=${filtre("t.email", email)}`, e);
  const socid = trouves.length ? +trouves[0].id : await creerTiers(doli, e, {
    name: "TEST QG - à supprimer", email, client: 1,
    note_private: "Fiche de test créée par le QG le " + new Date().toLocaleDateString("fr-FR") + ". Peut être supprimée.",
  });
  let id: number;
  if (devisExistant) {
    // On complète le devis TEST déjà créé (jamais un vrai devis : réf. client TEST-QG et brouillon obligatoires)
    const ex = await doli.get(`proposals/${devisExistant}`, e);
    if (ex.ref_client !== "TEST-QG" || String(ex.statut ?? ex.status) !== "0" || +ex.socid !== socid) throw new Error("Ce devis n'est pas le devis de test en brouillon.");
    id = devisExistant;
  } else id = +(await doli.post("proposals", { socid, date: ts(), ref_client: "TEST-QG", duree_validite: 15, note_private: "Devis de TEST créé par le QG, laissé en brouillon. Peut être supprimé." }, e));
  await ajouterLigne(null, doli, `proposals/${id}/line`, e, cfg, { libelle: "TEST - Panneau 500 Wc (matériel)", quantite: 2, prix_unitaire: 210, main_oeuvre: false });
  await ajouterLigne(null, doli, `proposals/${id}/line`, e, cfg, { libelle: "TEST - Pose et mise en service (main-d'œuvre)", quantite: 1, prix_unitaire: 500, main_oeuvre: true });
  const prop = await doli.get(`proposals/${id}`, e);
  const tiersFiche = await doli.get(`thirdparties/${socid}`, e).catch(() => ({}));
  return {
    entite: e, tiers_id: socid, code_client: tiersFiche.code_client, tiers_existant: trouves.length > 0, devis_id: id, ref: prop.ref, statut: prop.statut ?? prop.status, total_ttc: prop.total_ttc,
    lignes: (prop.lines || []).filter((l: any) => l.desc).map((l: any) => ({ libelle: l.desc, tva: l.tva_tx, ttc: l.total_ttc })),
  };
}

// Lecture seule : relit un devis de TEST (ref_client TEST-QG uniquement) pour vérifier ses lignes.
async function lireTest(doli: Doli, e: Entite, id: number) {
  const prop = await doli.get(`proposals/${id}`, e);
  if (prop.ref_client !== "TEST-QG") throw new Error("Ce devis n'est pas un devis de test.");
  const lignes = await doli.get(`proposals/${id}/lines`, e).catch(() => []);
  return {
    ref: prop.ref, statut: prop.statut ?? prop.status, total_ht: prop.total_ht, total_tva: prop.total_tva, total_ttc: prop.total_ttc,
    nb_lines: (prop.lines || []).length,
    lignes: (Array.isArray(lignes) ? lignes : []).map((l: any) => ({ id: l.id ?? l.rowid, desc: l.desc ?? l.description ?? l.libelle, qty: l.qty, subprice: l.subprice, tva: l.tva_tx, ht: l.total_ht, ttc: l.total_ttc, type: l.product_type })),
    cles_ligne: Object.keys((Array.isArray(lignes) && lignes[0]) || {}).slice(0, 60),
  };
}
