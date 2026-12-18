-- 0066: Visio's memory and budgeted jobs.
-- creative_memory: one record per creator of the choices Visio reuses across tools (cast, look,
-- voice, captions, pronunciations). visio_budgets: a hard limit on how many units one delegated job
-- may spend; generation checks it on the server before reserving any allowance. Safe to run again.

create table if not exists public.creative_memory (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 65536),
  updated_at timestamptz not null default now()
);
alter table public.creative_memory enable row level security;
drop policy if exists "creative_memory_own" on public.creative_memory;
create policy "creative_memory_own" on public.creative_memory
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.visio_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  max_units integer not null check (max_units between 1 and 20),
  spent_units integer not null default 0 check (spent_units >= 0 and spent_units <= max_units),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '6 hours'
);
create index if not exists idx_visio_budgets_user on public.visio_budgets(user_id, created_at desc);
alter table public.visio_budgets enable row level security;
-- Creators can see and start their own budgets; only the functions below change what was spent.
drop policy if exists "visio_budgets_select_own" on public.visio_budgets;
create policy "visio_budgets_select_own" on public.visio_budgets for select to authenticated using (user_id = auth.uid());
drop policy if exists "visio_budgets_insert_own" on public.visio_budgets;
create policy "visio_budgets_insert_own" on public.visio_budgets for insert to authenticated
  with check (user_id = auth.uid() and spent_units = 0 and expires_at <= now() + interval '6 hours');

-- Takes units from a budget only if they fit; one statement, so two requests can't both squeeze in.
create or replace function public.spend_visio_budget(p_budget uuid, p_units integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_ok boolean;
begin
  if p_units is null or p_units < 1 then return false; end if;
  update public.visio_budgets
     set spent_units = spent_units + p_units
   where id = p_budget and user_id = auth.uid() and expires_at > now() and spent_units + p_units <= max_units
  returning true into v_ok;
  return coalesce(v_ok, false);
end $$;
revoke all on function public.spend_visio_budget(uuid, integer) from public, anon;
grant execute on function public.spend_visio_budget(uuid, integer) to authenticated;

-- Gives units back when a generation was refused before it started.
create or replace function public.release_visio_budget(p_budget uuid, p_units integer)
returns void
language sql
security definer
set search_path = public
as $$
  update public.visio_budgets set spent_units = greatest(0, spent_units - greatest(p_units, 0))
   where id = p_budget and user_id = auth.uid()
$$;
revoke all on function public.release_visio_budget(uuid, integer) from public, anon;
grant execute on function public.release_visio_budget(uuid, integer) to authenticated;
