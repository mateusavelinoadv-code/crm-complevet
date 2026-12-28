-- CRM CompleVET: fila de envio do WhatsApp + usuário robô do servidor local.
-- Cole este arquivo inteiro no SQL Editor do Supabase (projeto complevet-crm)
-- e clique em Run. É um passo único.
--
-- Como funciona sem service_role e sem hospedagem:
-- - O CRM grava a resposta nesta fila (membro logado).
-- - O servidor local, logado como o usuário robô abaixo (membro da equipe),
--   lê a fila, envia pelo WhatsApp conectado e marca como enviado.
-- - As mensagens recebidas são gravadas pelo servidor direto em leads/conversas.

create table if not exists public.fila_envio (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  numero text not null,
  texto text not null,
  status text not null default 'pendente'
    check (status in ('pendente', 'enviado', 'erro')),
  erro text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fila_envio_status_idx
  on public.fila_envio (status, created_at);

alter table public.fila_envio enable row level security;
drop policy if exists fila_envio_select on public.fila_envio;
create policy fila_envio_select on public.fila_envio
  for select using (public.crm_eh_membro());
drop policy if exists fila_envio_insert on public.fila_envio;
create policy fila_envio_insert on public.fila_envio
  for insert with check (public.crm_eh_membro());
drop policy if exists fila_envio_update on public.fila_envio;
create policy fila_envio_update on public.fila_envio
  for update using (public.crm_eh_membro()) with check (public.crm_eh_membro());
drop policy if exists fila_envio_delete on public.fila_envio;
create policy fila_envio_delete on public.fila_envio
  for delete using (public.crm_eh_membro());

-- Usuário robô do servidor local (conta criada pelo servidor; senha só local).
update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now())
where email = 'mateusavelino.adv+complevet-bot@gmail.com';

insert into public.equipe_membros (user_id, email, nome, papel, ativo)
select id, email, 'CompleVET (servidor)', 'atendente', true from auth.users
where email = 'mateusavelino.adv+complevet-bot@gmail.com'
on conflict (user_id) do update set ativo = true, papel = 'atendente';
