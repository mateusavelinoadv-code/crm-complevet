-- CRM CompleVET: tabelas, equipe e Row Level Security
-- Cole este arquivo inteiro no SQL Editor do Supabase e clique em Run.
--
-- Modelo de acesso: só quem está em public.equipe_membros (ativo) enxerga e
-- altera os dados do CRM. Criar conta no app, sozinho, não libera nada.
-- Depois de criar a sua conta no app, rode o passo final comentado no fim
-- deste arquivo para virar o primeiro administrador.

create extension if not exists pgcrypto;

-- ---------- Equipe ----------
create table if not exists public.equipe_membros (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  nome text not null default '',
  papel text not null default 'atendente' check (papel in ('admin', 'atendente')),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Dados do CRM ----------
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  nome text not null,
  contato text not null default '',
  origem text not null default 'Manual'
    check (origem in ('WhatsApp', 'Instagram', 'Manual', 'Outro')),
  curso_interesse text not null default '',
  etapa text not null default 'Novo lead'
    check (etapa in ('Novo lead', 'Em atendimento', 'Qualificado',
                     'Proposta enviada', 'Matrícula', 'Aluno', 'Perdido')),
  responsavel text not null default '',
  observacoes text not null default '',
  consentimento boolean not null default false,
  opt_out boolean not null default false,
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversas (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  lead_client_id text not null references public.leads(client_id) on delete cascade,
  canal text not null default 'WhatsApp'
    check (canal in ('WhatsApp', 'Instagram', 'Manual', 'Outro')),
  direcao text not null default 'saida' check (direcao in ('entrada', 'saida')),
  autor text not null default '',
  texto text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tarefas (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  lead_client_id text references public.leads(client_id) on delete cascade,
  titulo text not null,
  descricao text not null default '',
  vencimento date,
  feita boolean not null default false,
  responsavel text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cursos (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  nome text not null,
  modalidade text not null default '',
  preco numeric(14,2) check (preco is null or preco >= 0),
  data_inicio date,
  ativo boolean not null default true,
  descricao text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.modelos (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  titulo text not null,
  canal text not null default 'WhatsApp'
    check (canal in ('WhatsApp', 'Instagram', 'Manual', 'Outro')),
  texto text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists leads_etapa_idx on public.leads (etapa);
create index if not exists leads_contato_idx on public.leads (contato);
create index if not exists conversas_lead_idx on public.conversas (lead_client_id, criado_em);
create index if not exists tarefas_lead_idx on public.tarefas (lead_client_id);
create index if not exists tarefas_vencimento_idx on public.tarefas (vencimento) where feita = false;

-- ---------- updated_at automático ----------
create or replace function public.crm_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['equipe_membros','leads','conversas','tarefas','cursos','modelos']
  loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format(
      'create trigger %I_touch before update on public.%I
       for each row execute function public.crm_touch_updated_at()', t, t);
  end loop;
end;
$$;

-- ---------- Quem pode acessar ----------
create or replace function public.crm_eh_membro()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.equipe_membros
    where user_id = auth.uid() and ativo
  );
$$;

create or replace function public.crm_eh_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.equipe_membros
    where user_id = auth.uid() and ativo and papel = 'admin'
  );
$$;

-- ---------- Row Level Security ----------
alter table public.equipe_membros enable row level security;
alter table public.leads enable row level security;
alter table public.conversas enable row level security;
alter table public.tarefas enable row level security;
alter table public.cursos enable row level security;
alter table public.modelos enable row level security;

-- Equipe: cada um vê a própria linha; membros veem a equipe; só admin altera.
drop policy if exists equipe_select on public.equipe_membros;
create policy equipe_select on public.equipe_membros
  for select using (user_id = auth.uid() or public.crm_eh_membro());

drop policy if exists equipe_insert on public.equipe_membros;
create policy equipe_insert on public.equipe_membros
  for insert with check (public.crm_eh_admin());

drop policy if exists equipe_update on public.equipe_membros;
create policy equipe_update on public.equipe_membros
  for update using (public.crm_eh_admin()) with check (public.crm_eh_admin());

drop policy if exists equipe_delete on public.equipe_membros;
create policy equipe_delete on public.equipe_membros
  for delete using (public.crm_eh_admin());

-- Dados do CRM: somente membros ativos da equipe, em todas as operações.
do $$
declare t text;
begin
  foreach t in array array['leads','conversas','tarefas','cursos','modelos']
  loop
    execute format('drop policy if exists %I_select on public.%I', t, t);
    execute format('create policy %I_select on public.%I
      for select using (public.crm_eh_membro())', t, t);
    execute format('drop policy if exists %I_insert on public.%I', t, t);
    execute format('create policy %I_insert on public.%I
      for insert with check (public.crm_eh_membro())', t, t);
    execute format('drop policy if exists %I_update on public.%I', t, t);
    execute format('create policy %I_update on public.%I
      for update using (public.crm_eh_membro())
      with check (public.crm_eh_membro())', t, t);
    execute format('drop policy if exists %I_delete on public.%I', t, t);
    execute format('create policy %I_delete on public.%I
      for delete using (public.crm_eh_membro())', t, t);
  end loop;
end;
$$;

-- ---------- Passo final, depois de criar a sua conta no app ----------
-- Troque pelo seu e-mail, tire os dois tracinhos do começo e rode no SQL Editor:
--
-- insert into public.equipe_membros (user_id, email, nome, papel)
-- select id, email, 'Mateus', 'admin' from auth.users
-- where email = 'SEU-EMAIL-AQUI'
-- on conflict (user_id) do update set papel = 'admin', ativo = true;
--
-- Para liberar outra pessoa da equipe, ela cria a conta no app e você roda o
-- mesmo insert com o e-mail dela e papel 'atendente'.
