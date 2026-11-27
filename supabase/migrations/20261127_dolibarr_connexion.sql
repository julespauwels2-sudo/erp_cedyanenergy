-- Connexion du QG à Dolibarr (Cedyan Energy = matériel, ENR Pose = main-d'œuvre)
-- Rien de sensible ici : la clé Dolibarr reste uniquement dans les secrets des fonctions.

-- 1) Correspondances QG <-> Dolibarr (tiers, devis, produits), par entité
create table if not exists public.dolibarr_liens (
  id bigint generated always as identity primary key,
  objet text not null check (objet in ('tiers','devis','produit','facture')),
  cle_locale text not null,              -- e-mail du client, id du devis, ref produit...
  entite text not null check (entite in ('cedyan','enr')),
  dolibarr_id integer not null,
  dolibarr_ref text,
  maj_le timestamptz not null default now(),
  unique (objet, cle_locale, entite)
);
alter table public.dolibarr_liens enable row level security;
create policy "staff dolibarr liens" on public.dolibarr_liens for all to authenticated
  using (prive.is_staff()) with check (prive.is_staff());

-- 2) Factures (copie des factures Dolibarr : acompte, solde, SAV, vente) pour suivre les impayés
create table if not exists public.factures (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  entite text not null check (entite in ('cedyan','enr')),
  dolibarr_id integer,
  ref text,
  type text not null default 'vente' check (type in ('acompte','solde','sav','vente')),
  devis_id uuid references public.devis(id) on delete set null,
  chantier_id uuid references public.chantiers(id) on delete set null,
  sav_id uuid references public.sav(id) on delete set null,
  client_nom text,
  email text,
  telephone text,
  total_ttc numeric not null default 0,
  reste_a_payer numeric not null default 0,
  date_facture date,
  echeance date,
  statut text not null default 'brouillon' check (statut in ('brouillon','impayee','payee','annulee')),
  relance_le timestamptz,
  relances integer not null default 0,
  maj_le timestamptz not null default now(),
  unique (entite, dolibarr_id)
);
create index if not exists factures_statut_idx on public.factures (statut, echeance);
create index if not exists factures_chantier_idx on public.factures (chantier_id);
alter table public.factures enable row level security;
create policy "staff factures" on public.factures for all to authenticated
  using (prive.is_staff()) with check (prive.is_staff());

-- 3) Journal des échanges avec Dolibarr (pour voir vite ce qui a coincé)
create table if not exists public.dolibarr_journal (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  action text not null,
  ok boolean not null,
  detail text
);
alter table public.dolibarr_journal enable row level security;
create policy "staff lit le journal dolibarr" on public.dolibarr_journal for select to authenticated
  using (prive.is_staff());

-- 4) Réglages Dolibarr (numéros d'entité, rien de secret)
insert into public.reglages (cle, valeur) values
  ('dolibarr', '{"entite_cedyan": 1, "entite_enr": null, "multi_societe": false, "relance_impayes_jours": [7, 15, 30]}'::jsonb)
on conflict (cle) do nothing;

-- 5) Robots : stock toutes les heures en journée (7h-18h Guadeloupe), factures/impayés chaque matin à 6h45
select cron.schedule('dolibarr-stock', '5 11-22 * * 1-6', $$
  select net.http_post(url := 'https://uotqqkhraqxtlssgavlm.supabase.co/functions/v1/dolibarr',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cle-cron', (select cle from prive.cle_cron where id = 1)),
    body := '{"action":"synchro_stock"}'::jsonb, timeout_milliseconds := 120000);
$$);
select cron.schedule('dolibarr-factures', '45 10 * * *', $$
  select net.http_post(url := 'https://uotqqkhraqxtlssgavlm.supabase.co/functions/v1/dolibarr',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cle-cron', (select cle from prive.cle_cron where id = 1)),
    body := '{"action":"synchro_factures"}'::jsonb, timeout_milliseconds := 120000);
$$);

-- 6) Suivi du devis côté Dolibarr (brouillon, validé, signé, refusé)
alter table public.devis add column if not exists dolibarr_statut text;
