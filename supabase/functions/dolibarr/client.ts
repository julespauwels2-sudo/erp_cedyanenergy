// Client de l'API Dolibarr (v18). La clé ne vit QUE dans les secrets Supabase.
// Cedyan Energy = matériel (vente, devis, stock). ENR Pose = main-d'œuvre (chantiers, SAV).
export type Entite = "cedyan" | "enr";

export type Config = {
  entite_cedyan: number | null;
  entite_enr: number | null;
  multi_societe: boolean;
  tva: number;               // TVA de la main-d'œuvre (pose, SAV, déplacement) : 8,5 %
  tva_produits: number;      // TVA du matériel : 0 % (les prix du QG sont des TTC finaux)
  acompte_pct: number;       // acompte par défaut des chantiers
  entrepot_id: number | null;
  relance_auto: boolean;     // relance automatique des impayés (désactivée par défaut : Yann relance en un clic)
  relance_impayes_jours: number[];
};

export const DEFAUT: Config = {
  entite_cedyan: 1, entite_enr: null, multi_societe: false, tva: 8.5, tva_produits: 0, acompte_pct: 30,
  entrepot_id: null, relance_auto: false, relance_impayes_jours: [7, 15, 30],
};

// Accepte les deux noms de secrets utilisés au fil du projet
export function acces() {
  let url = (Deno.env.get("DOLIBARR_API_URL") || Deno.env.get("DOLIBARR_CEDYAN_URL") || "").trim().replace(/\/+$/, "");
  const cle = (Deno.env.get("DOLIBARR_API_KEY") || Deno.env.get("DOLIBARR_CEDYAN_CLE") || "").trim();
  if (url && !/\/api\/index\.php$/.test(url)) url += "/api/index.php";
  return { url, cle };
}

export class ErreurDoli extends Error {
  constructor(public statut: number, message: string) { super(message); }
}

// GARDE-FOU : le QG ne peut JAMAIS supprimer ni modifier une fiche existante dans Dolibarr.
// Seules ces créations sont permises (nouveaux tiers, devis, factures, mouvements de stock, PDF).
// NB Dolibarr 18 : une ligne de devis s'ajoute par « proposals/{id}/line » (« /lines » attend un tableau).
const ECRITURES_PERMISES: [string, RegExp][] = [
  ["POST", /^stockmovements$/],
  ["POST", /^thirdparties$/],
  ["POST", /^proposals$/],
  ["POST", /^proposals\/\d+\/(line|validate|close)$/],
  ["POST", /^invoices$/],
  ["POST", /^invoices\/\d+\/(lines|validate|markAsCreditAvailable)$/],
  ["POST", /^invoices\/\d+\/usediscount\/\d+$/],
  ["PUT", /^documents\/builddoc$/],
];
export function garde(methode: string, chemin: string) {
  if (methode === "GET") return;
  const c = chemin.replace(/^\//, "").split("?")[0];
  if (!ECRITURES_PERMISES.some(([m, r]) => m === methode && r.test(c))) {
    throw new ErreurDoli(0, `Opération bloquée par sécurité : ${methode} ${c} (le QG ne supprime ni ne modifie rien d'existant dans Dolibarr).`);
  }
}

export function client(cfg: Config) {
  const { url, cle } = acces();
  if (!url || !cle) throw new ErreurDoli(0, "La connexion Dolibarr n'est pas configurée (adresse ou clé manquante dans les secrets Supabase).");
  if (!url.startsWith("https://")) throw new ErreurDoli(0, "L'adresse Dolibarr doit commencer par https://");

  const entiteId = (e: Entite): number | null => {
    if (!cfg.multi_societe) {
      if (e === "enr") throw new ErreurDoli(0, "ENR Pose n'est pas encore séparée dans Dolibarr (module multi-société). Le document n'a pas été créé.");
      return null;
    }
    const id = e === "enr" ? cfg.entite_enr : cfg.entite_cedyan;
    if (!id) throw new ErreurDoli(0, `Le numéro d'entité ${e === "enr" ? "ENR Pose" : "Cedyan"} n'est pas réglé.`);
    return id;
  };

  async function appel(methode: string, chemin: string, corps?: unknown, e: Entite = "cedyan", liste = false) {
    garde(methode, chemin);
    const h: Record<string, string> = { DOLAPIKEY: cle, Accept: "application/json" };
    const ent = entiteId(e);
    if (ent) h.DOLAPIENTITY = String(ent);
    if (corps !== undefined) h["Content-Type"] = "application/json";
    let r: Response;
    try {
      r = await fetch(`${url}/${chemin.replace(/^\//, "")}`, { method: methode, headers: h, body: corps === undefined ? undefined : JSON.stringify(corps), signal: AbortSignal.timeout(30000) });
    } catch (err) {
      throw new ErreurDoli(0, (err as Error).name === "TimeoutError" ? "Dolibarr ne répond pas (plus de 30 s). Il est peut-être ralenti." : "Dolibarr injoignable : " + (err as Error).message);
    }
    const texte = await r.text();
    let j: any = null;
    try { j = texte ? JSON.parse(texte) : null; } catch { j = texte; }
    if (r.status === 404 && liste) return [];          // Dolibarr répond 404 quand une liste est vide
    if (!r.ok) {
      const msg = j?.error?.message || (typeof j === "string" ? j.slice(0, 200) : "") || r.statusText;
      // Dolibarr répond aussi 401 quand l'utilisateur API n'a pas la permission dans la société visée
      if (r.status === 401) throw new ErreurDoli(401, `Dolibarr refuse l'accès (401) pour ${chemin.split("?")[0]} chez ${e === "enr" ? "ENR Pose" : "Cedyan"} : vérifiez les permissions de l'utilisateur API dans cette société (ou la clé, si elle a été régénérée).`);
      if (r.status === 403) throw new ErreurDoli(403, "L'utilisateur API Dolibarr n'a pas le droit de faire ça (403) : " + msg);
      // Détail renvoyé par Dolibarr (raison précise d'un refus), sans jamais inclure la clé
      const detail = j && typeof j === "object" ? JSON.stringify(j.error?.errors ?? j.debug?.message ?? j.errors ?? "").slice(0, 300) : "";
      throw new ErreurDoli(r.status, `Dolibarr ${r.status} : ${msg}${detail && detail !== '""' ? " — " + detail : ""}`);
    }
    return j;
  }

  return {
    get: (c: string, e: Entite = "cedyan") => appel("GET", c, undefined, e),
    liste: (c: string, e: Entite = "cedyan") => appel("GET", c, undefined, e, true) as Promise<any[]>,
    post: (c: string, b: unknown, e: Entite = "cedyan") => appel("POST", c, b, e),
    put: (c: string, b: unknown, e: Entite = "cedyan") => appel("PUT", c, b, e),
  };
}
export type Doli = ReturnType<typeof client>;

// Filtre SQL Dolibarr : on refuse toute valeur avec des caractères qui pourraient casser la requête
export const filtre = (champ: string, valeur: string) => {
  if (!/^[\w.@+\- ]{1,120}$/.test(valeur)) throw new ErreurDoli(0, "Valeur de recherche invalide : " + valeur);
  return encodeURIComponent(`(${champ}:=:'${valeur}')`);
};

export const ts = (d?: string | Date | null) => Math.floor((d ? new Date(d) : new Date()).getTime() / 1000);
export const jour = (unix: unknown) => {
  const n = Number(unix);
  return n > 0 ? new Date(n * 1000).toISOString().slice(0, 10) : null;
};
