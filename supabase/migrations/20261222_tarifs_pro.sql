-- Prix public réservé à l'équipe (règle de Jules, 22/12/2026) : il sert aux devis, jamais au site.
-- Les pros ne lisent plus la table tarifs directement ; ils passent par tarifs_pro(), qui ne renvoie que le prix pro.
create or replace function public.tarifs_pro()
returns table(produit_id text, prix numeric)
language sql stable security definer set search_path = ''
as $$ select t.produit_id, t.prix from public.tarifs t where prive.est_pro_valide() or prive.is_staff() $$;
revoke all on function public.tarifs_pro() from public, anon;
grant execute on function public.tarifs_pro() to authenticated;
drop policy if exists "pros valides et staff lisent les tarifs" on public.tarifs;
create policy "staff lit les tarifs" on public.tarifs for select to authenticated using (prive.is_staff());
