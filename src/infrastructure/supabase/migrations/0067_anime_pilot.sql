-- Phase B. Immutable episode snapshots and simulated video operations only.
-- The existing project is the ownership boundary and serializes short state changes.
create table if not exists public.anime_revisions (
  project_id uuid not null references public.projects(id) on delete cascade,
  revision integer not null check (revision > 0),
  snapshot jsonb not null check (octet_length(snapshot::text) <= 524288),
  created_at timestamptz not null default now(),
  primary key (project_id,revision)
);
create table if not exists public.anime_takes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  revision integer not null,
  shot text not null,
  attempt integer not null check (attempt > 0),
  units integer not null check (units > 0),
  status text not null check (status in ('held','submitting','running','ready','failed','cancelled')),
  task text unique,
  result text,
  approved boolean not null default false,
  updated_at timestamptz not null default now(),
  foreign key (project_id,revision) references public.anime_revisions on delete cascade,
  unique(project_id,revision,shot,attempt),
  check (not approved or status='ready'),
  check ((status='ready')=(result is not null))
);
create unique index if not exists anime_selected_take on public.anime_takes(project_id,revision,shot) where approved;
alter table public.anime_revisions enable row level security;
alter table public.anime_takes enable row level security;
revoke all on public.anime_revisions,public.anime_takes from public,anon,authenticated;
grant select on public.anime_revisions,public.anime_takes to authenticated;
drop policy if exists anime_read_revision on public.anime_revisions;
create policy anime_read_revision on public.anime_revisions for select to authenticated
 using (exists(select 1 from public.projects p where p.id=project_id and p.user_id=auth.uid()));
drop policy if exists anime_read_take on public.anime_takes;
create policy anime_read_take on public.anime_takes for select to authenticated
 using (exists(select 1 from public.projects p where p.id=project_id and p.user_id=auth.uid()));

-- Only the server can write. Never expose this RPC as a generic client action.
create or replace function public.anime_pilot_command(p_owner uuid,p_project uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  op text := p_command->>'op';
  rev integer := (p_command->>'revision')::integer;
  latest integer;
  snap jsonb;
  t public.anime_takes%rowtype;
  price integer;
  spent bigint;
  claimed boolean := false;
begin
  perform 1 from public.projects where id=p_project and user_id=p_owner for update;
  if not found then raise exception 'Project unavailable'; end if;
  select coalesce(max(revision),0) into latest from public.anime_revisions where project_id=p_project;
  if op='load' then rev := coalesce(rev,latest); end if;
  if op in ('save','reserve','approve') and rev is distinct from latest then
    raise exception 'Revision changed';
  end if;
  if op='save' then
    snap := p_command->'snapshot';
    if (snap->>'provider') is distinct from 'simulation' then raise exception 'Simulation only'; end if;
    -- A design ID must always resolve to the same character or costume.
    if exists (
      select 1 from public.anime_revisions r
      cross join lateral jsonb_array_elements(r.snapshot->'designs') prior_design
      join jsonb_array_elements(snap->'designs') next_design
        on prior_design->>'version'=next_design->>'version'
      where r.project_id=p_project and prior_design<>next_design
    ) then raise exception 'Use a new design version'; end if;
    insert into public.anime_revisions(project_id,revision,snapshot) values(p_project,latest+1,snap);
    update public.anime_takes set status='cancelled',updated_at=now()
      where project_id=p_project and revision=latest and status='held';
    return jsonb_build_object('revision',latest+1);
  end if;
  select snapshot into snap from public.anime_revisions where project_id=p_project and revision=rev;
  if not found then raise exception 'Revision unavailable'; end if;
  if op='load' then
    return jsonb_build_object('revision',rev,'snapshot',snap,'takes',
      coalesce((select jsonb_agg(to_jsonb(a) order by shot,attempt) from public.anime_takes a
        where a.project_id=p_project and a.revision=rev),'[]'::jsonb));
  elsif op='reserve' then
    price := (snap->'prices'->>(p_command->>'shot'))::integer;
    if price is null then raise exception 'Unknown shot'; end if;
    select * into t from public.anime_takes where project_id=p_project and revision=rev
      and shot=p_command->>'shot' and attempt=(p_command->>'attempt')::integer;
    if not found then
      if exists (select 1 from public.anime_takes where project_id=p_project and revision=rev
        and shot=p_command->>'shot' and status in ('held','submitting','running')) then
        raise exception 'Shot already in progress';
      end if;
      -- Holds and successful takes count once. Failed and unsent cancelled work costs zero.
      select coalesce(sum(units),0) into spent from public.anime_takes
        where project_id=p_project and revision=rev and status not in ('failed','cancelled');
      if spent+price>coalesce((snap->>'cap')::integer,0) then raise exception 'Budget exceeded'; end if;
      insert into public.anime_takes(project_id,revision,shot,attempt,units,status)
        values(p_project,rev,p_command->>'shot',(p_command->>'attempt')::integer,price,'held') returning * into t;
    end if;
  else
    select * into t from public.anime_takes where project_id=p_project and revision=rev and id=(p_command->>'id')::uuid;
    if not found then raise exception 'Take unavailable'; end if;
    case op
      when 'claim' then
        if t.status='held' then t.status:='submitting'; claimed:=true; end if;
      when 'cancel' then
        if t.status='held' then t.status:='cancelled'; end if;
      when 'attach' then
        if nullif(p_command->>'task','') is null then raise exception 'Missing task'; end if;
        if t.status='submitting' then t.task:=p_command->>'task'; t.status:='running';
        elsif t.task is distinct from p_command->>'task' then raise exception 'Wrong task'; end if;
      when 'finish' then
        if t.task is null or t.task is distinct from p_command->>'task' then raise exception 'Wrong task'; end if;
        if t.status='running' then
          if p_command->>'outcome'='failed' then t.status:='failed';
          elsif p_command->>'outcome'='ready' and nullif(p_command->>'result','') is not null then
            t.status:='ready'; t.result:=p_command->>'result';
          else raise exception 'Unconfirmed result'; end if;
        end if;
      when 'approve' then
        if t.status<>'ready' then raise exception 'Take not ready'; end if;
        update public.anime_takes set approved=false where project_id=p_project and revision=rev and shot=t.shot and approved;
        t.approved:=true;
      else raise exception 'Unknown operation';
    end case;
    update public.anime_takes set status=t.status,task=t.task,result=t.result,approved=t.approved,updated_at=now()
      where id=t.id returning * into t;
  end if;
  return jsonb_build_object('take',to_jsonb(t),'claimed',claimed);
end $$;
revoke all on function public.anime_pilot_command(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.anime_pilot_command(uuid,uuid,jsonb) to service_role;
