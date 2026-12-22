-- Prix publics : Dolibarr fait foi (règle de Jules, 21/12/2026).
-- Le robot du stock LIT les prix de vente dans Dolibarr (jamais d'écriture dans Dolibarr)
-- et note ici chaque prix qui diffère de celui du QG. Rien ne change tout seul :
-- Yann valide (ou ignore) chaque prix dans le QG avant qu'il serve aux devis.

create table if not exists public.prix_dolibarr (
  produit_id text primary key references public.produits(id) on delete cascade,
  ref_dolibarr text not null,
  libelle text,
  prix_dolibarr numeric not null,        -- prix de vente TTC lu dans Dolibarr
  prix_qg numeric,                       -- prix public du QG au moment où l'écart a été vu
  statut text not null default 'a_valider' check (statut in ('a_valider','applique','ignore')),
  vu_le timestamptz not null default now(),
  traite_le timestamptz,
  traite_par text
);
create index if not exists prix_dolibarr_statut_idx on public.prix_dolibarr (statut);
alter table public.prix_dolibarr enable row level security;
create policy "staff lit les prix dolibarr" on public.prix_dolibarr for select to authenticated
  using (prive.is_staff());
-- Les écritures passent uniquement par la fonction dolibarr (clé de service).
