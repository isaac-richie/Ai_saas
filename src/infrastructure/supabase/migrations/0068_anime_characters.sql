-- 0068: characters a creator keeps across projects.
-- A character is a list of versions. The newest may be a draft; once approved a version never changes,
-- so a film made with it always means the same face, clothes and pictures. Needs 0067. Safe to run again.

-- Pictures are private. There are no client policies: the server signs short-lived links for the owner.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anime-characters', 'anime-characters', false, 15728640, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.anime_characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_anime_characters_user on public.anime_characters(user_id, created_at desc);

create table if not exists public.anime_character_versions (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.anime_characters(id) on delete cascade,
  number integer not null check (number > 0),
  name text not null check (char_length(name) between 1 and 32),
  look text not null check (char_length(look) between 10 and 300),
  style text not null default '' check (char_length(style) <= 150),
  face_path text,
  body_path text,
  -- The style each picture was drawn in; the words can change before the pictures do.
  face_style text,
  body_style text,
  -- When the creator confirmed they may use art they uploaded.
  rights_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (character_id, number),
  check (approved_at is null or (face_path is not null and body_path is not null))
);
create unique index if not exists anime_character_one_draft
  on public.anime_character_versions(character_id) where approved_at is null;

-- Approved versions are permanent for every role. They leave only with their character.
create or replace function public.anime_version_is_permanent() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.approved_at is not null then raise exception 'Approved version is permanent'; end if;
  return new;
end $$;
drop trigger if exists anime_version_permanent on public.anime_character_versions;
create trigger anime_version_permanent before update on public.anime_character_versions
  for each row execute function public.anime_version_is_permanent();

alter table public.anime_characters enable row level security;
alter table public.anime_character_versions enable row level security;
revoke all on public.anime_characters, public.anime_character_versions from public, anon, authenticated;
grant select on public.anime_characters, public.anime_character_versions to authenticated;
drop policy if exists anime_characters_own on public.anime_characters;
create policy anime_characters_own on public.anime_characters for select to authenticated
  using (user_id = auth.uid());
drop policy if exists anime_character_versions_own on public.anime_character_versions;
create policy anime_character_versions_own on public.anime_character_versions for select to authenticated
  using (exists (select 1 from public.anime_characters c where c.id = character_id and c.user_id = auth.uid()));

-- Every change goes through here, called only by the server with the signed-in owner's id.
create or replace function public.anime_character_command(p_owner uuid, p_command jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  op text := p_command->>'op';
  who uuid := (p_command->>'character')::uuid;
  draft public.anime_character_versions%rowtype;
  last public.anime_character_versions%rowtype;
  film_count integer;
  paths jsonb;
begin
  if op = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'archived', c.archived, 'versions',
        (select jsonb_agg(to_jsonb(v) - 'character_id' order by v.number) from public.anime_character_versions v where v.character_id = c.id))
        order by c.created_at desc, c.id)
      from public.anime_characters c where c.user_id = p_owner), '[]'::jsonb);
  end if;
  if op = 'create' then
    -- One creator's new characters are counted one at a time.
    perform pg_advisory_xact_lock(hashtextextended('anime-characters:' || p_owner::text, 0));
    if (select count(*) from public.anime_characters where user_id = p_owner) >= 50 then
      raise exception 'Character limit reached';
    end if;
    insert into public.anime_characters(user_id) values (p_owner) returning id into who;
    insert into public.anime_character_versions(character_id, number, name, look, style)
      values (who, 1, p_command->>'name', p_command->>'look', coalesce(p_command->>'style', '')) returning * into draft;
    return jsonb_build_object('character', who, 'version', draft.id);
  end if;

  perform 1 from public.anime_characters where id = who and user_id = p_owner for update;
  if not found then raise exception 'Character unavailable'; end if;
  select * into draft from public.anime_character_versions where character_id = who and approved_at is null;
  select * into last from public.anime_character_versions
    where character_id = who and approved_at is not null order by number desc limit 1;

  if op = 'archive' then
    update public.anime_characters set archived = (p_command->>'archived')::boolean where id = who;
    return jsonb_build_object('character', who);
  elsif op = 'delete' then
    -- A saved film keeps its cast. The character can be hidden instead.
    select count(distinct r.project_id) into film_count from public.anime_revisions r
      join public.projects p on p.id = r.project_id and p.user_id = p_owner
      cross join lateral jsonb_array_elements(coalesce(r.snapshot->'story'->'cast', '[]'::jsonb)) m
      where m->'pin'->>'character' = who::text;
    if film_count > 0 then return jsonb_build_object('films', film_count); end if;
    select coalesce(jsonb_agg(distinct f.path), '[]'::jsonb) into paths from public.anime_character_versions v
      cross join lateral (values (v.face_path), (v.body_path)) f(path)
      where v.character_id = who and f.path is not null;
    delete from public.anime_characters where id = who;
    return jsonb_build_object('films', 0, 'paths', paths);
  elsif op = 'draft' then
    if draft.id is null then
      if last.number >= 50 then raise exception 'Version limit reached'; end if;
      insert into public.anime_character_versions(character_id, number, name, look, style, face_path, body_path, face_style, body_style, rights_at)
        values (who, last.number + 1, last.name, last.look, last.style, last.face_path, last.body_path, last.face_style, last.body_style, last.rights_at)
        returning * into draft;
    end if;
    return jsonb_build_object('character', who, 'version', draft.id);
  end if;

  -- The rest change the open draft, and only the draft the creator was looking at.
  if draft.id is null or draft.id is distinct from (p_command->>'version')::uuid then
    raise exception 'Draft changed';
  end if;
  if op = 'edit' then
    update public.anime_character_versions
      set name = p_command->>'name', look = p_command->>'look', style = coalesce(p_command->>'style', '')
      where id = draft.id;
  elsif op = 'art' then
    if nullif(p_command->>'path', '') is null or split_part(p_command->>'path', '/', 1) <> p_owner::text
      or split_part(p_command->>'path', '/', 2) <> who::text then raise exception 'Wrong picture'; end if;
    if p_command->>'view' = 'face' then
      -- The full-body picture was drawn from the old face.
      update public.anime_character_versions set face_path = p_command->>'path', face_style = style,
        body_style = case when face_path is distinct from p_command->>'path' then null else body_style end,
        body_path = case when face_path is distinct from p_command->>'path' then null else body_path end,
        rights_at = case when (p_command->>'uploaded')::boolean then now() else rights_at end where id = draft.id;
    elsif p_command->>'view' = 'body' then
      if draft.face_path is null then raise exception 'Face first'; end if;
      update public.anime_character_versions set body_path = p_command->>'path', body_style = style,
        rights_at = case when (p_command->>'uploaded')::boolean then now() else rights_at end where id = draft.id;
    else raise exception 'Unknown view'; end if;
  elsif op = 'approve' then
    if draft.face_path is null or draft.body_path is null then raise exception 'Pictures missing'; end if;
    update public.anime_character_versions set approved_at = now() where id = draft.id;
  elsif op = 'discard' then
    if last.id is null then raise exception 'Delete the character instead'; end if;
    -- Pictures the approved versions still use stay.
    select coalesce(jsonb_agg(distinct f.path), '[]'::jsonb) into paths
      from (values (draft.face_path), (draft.body_path)) f(path)
      where f.path is not null and not exists (select 1 from public.anime_character_versions v
        where v.character_id = who and v.id <> draft.id and f.path in (v.face_path, v.body_path));
    delete from public.anime_character_versions where id = draft.id;
    return jsonb_build_object('character', who, 'paths', paths);
  else raise exception 'Unknown operation';
  end if;
  return jsonb_build_object('character', who, 'version', draft.id);
end $$;
revoke all on function public.anime_character_command(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.anime_character_command(uuid, jsonb) to service_role;
