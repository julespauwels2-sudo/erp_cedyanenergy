-- Mémoire de l'agent WhatsApp du QG (à appliquer avec l'accord de Jules).
-- Sert à : ne jamais traiter deux fois un message renvoyé par Meta, et donner à l'agent les derniers échanges.
-- Accès : fonctions serveur seulement (RLS activé, aucune règle). Effacement automatique après 90 jours.
create table if not exists public.agent_messages (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  wamid text unique,
  numero text not null,
  sens text not null check (sens in ('entrant', 'sortant')),
  texte text
);
create index if not exists agent_messages_numero on public.agent_messages (numero, created_at desc);
alter table public.agent_messages enable row level security;

-- Purge quotidienne (pg_cron déjà utilisé par les robots du QG)
select cron.schedule('agent-messages-purge', '15 4 * * *', $$delete from public.agent_messages where created_at < now() - interval '90 days'$$);
