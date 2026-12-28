-- 0072: a role and a voice for each anime character, a third picture, and renaming.
-- Needs 0068 and 0071. Safe to run more than once. Changes no saved character or film.

alter table public.anime_characters
  add column if not exists role text not null default '' check (char_length(role) <= 40),
  add column if not exists voice_studio text check (char_length(voice_studio) <= 40),
  -- Deleting a voice in Voice Studio leaves the character without one.
  add column if not exists voice_own uuid references public.user_voices(id) on delete set null;
create index if not exists idx_anime_characters_voice on public.anime_characters(voice_own) where voice_own is not null;
alter table public.anime_character_versions
  add column if not exists extra_path text,
  add column if not exists extra_style text;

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
  own_voice uuid;
begin
  if op = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'archived', c.archived, 'role', c.role,
        'voice', coalesce(c.voice_own::text, c.voice_studio), 'versions',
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
    insert into public.anime_characters(user_id, role) values (p_owner, coalesce(p_command->>'role', '')) returning id into who;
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
  elsif op = 'role' then
    update public.anime_characters set role = coalesce(p_command->>'role', '') where id = who;
    return jsonb_build_object('character', who);
  elsif op = 'voice' then
    -- One of the ready voices, one the creator made, or none.
    if p_command->>'voice' ~* '^[0-9a-f]{8}-' then
      select v.id into own_voice from public.user_voices v
        where v.id = (p_command->>'voice')::uuid and v.user_id = p_owner and v.provider_voice_id is not null;
      if own_voice is null then raise exception 'Voice unavailable'; end if;
    end if;
    update public.anime_characters set voice_own = own_voice,
      voice_studio = case when own_voice is null then nullif(p_command->>'voice', '') end where id = who;
    return jsonb_build_object('character', who);
  elsif op = 'rename' then
    -- An approved version never changes, so a new name is a new version with the same pictures.
    if last.id is null then raise exception 'Draft changed'; end if;
    if last.name = p_command->>'name' then return jsonb_build_object('character', who, 'version', last.id); end if;
    if last.number >= 49 then raise exception 'Version limit reached'; end if;
    -- A draft that is still being worked on stays the newest, and follows the new name unless it has its own.
    if draft.id is not null then
      update public.anime_character_versions set number = number + 1,
        name = case when name = last.name then p_command->>'name' else name end where id = draft.id;
    end if;
    insert into public.anime_character_versions(character_id, number, name, look, style, face_path, body_path, extra_path,
        face_style, body_style, extra_style, rights_at, approved_at)
      values (who, last.number + 1, p_command->>'name', last.look, last.style, last.face_path, last.body_path, last.extra_path,
        last.face_style, last.body_style, last.extra_style, last.rights_at, now()) returning * into last;
    return jsonb_build_object('character', who, 'version', last.id);
  elsif op = 'delete' then
    -- A saved film keeps its cast. The character can be hidden instead.
    select count(distinct r.project_id) into film_count from public.anime_revisions r
      join public.projects p on p.id = r.project_id and p.user_id = p_owner
      cross join lateral jsonb_array_elements(coalesce(r.snapshot->'story'->'cast', '[]'::jsonb)) m
      where m->'pin'->>'character' = who::text;
    if film_count > 0 then return jsonb_build_object('films', film_count); end if;
    select coalesce(jsonb_agg(distinct f.path), '[]'::jsonb) into paths from public.anime_character_versions v
      cross join lateral (values (v.face_path), (v.body_path), (v.extra_path)) f(path)
      where v.character_id = who and f.path is not null;
    delete from public.anime_characters where id = who;
    return jsonb_build_object('films', 0, 'paths', paths);
  elsif op = 'draft' then
    if draft.id is null then
      if last.number >= 50 then raise exception 'Version limit reached'; end if;
      insert into public.anime_character_versions(character_id, number, name, look, style, face_path, body_path, extra_path, face_style, body_style, extra_style, rights_at)
        values (who, last.number + 1, last.name, last.look, last.style, last.face_path, last.body_path, last.extra_path, last.face_style, last.body_style, last.extra_style, last.rights_at)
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
      -- The other pictures belong to the old face.
      update public.anime_character_versions set face_path = p_command->>'path', face_style = style,
        body_style = case when face_path is distinct from p_command->>'path' then null else body_style end,
        body_path = case when face_path is distinct from p_command->>'path' then null else body_path end,
        extra_style = case when face_path is distinct from p_command->>'path' then null else extra_style end,
        extra_path = case when face_path is distinct from p_command->>'path' then null else extra_path end,
        rights_at = case when (p_command->>'uploaded')::boolean then now() else rights_at end where id = draft.id;
    elsif p_command->>'view' = 'extra' then
      if draft.face_path is null then raise exception 'Face first'; end if;
      update public.anime_character_versions set extra_path = p_command->>'path', extra_style = style,
        rights_at = case when (p_command->>'uploaded')::boolean then now() else rights_at end where id = draft.id;
    elsif p_command->>'view' = 'body' then
      if draft.face_path is null then raise exception 'Face first'; end if;
      update public.anime_character_versions set body_path = p_command->>'path', body_style = style,
        rights_at = case when (p_command->>'uploaded')::boolean then now() else rights_at end where id = draft.id;
    else raise exception 'Unknown view'; end if;
  elsif op = 'drop-extra' then
    select coalesce(jsonb_agg(f.path), '[]'::jsonb) into paths from (values (draft.extra_path)) f(path)
      where f.path is not null and f.path not in (draft.face_path, coalesce(draft.body_path, ''))
        and not exists (select 1 from public.anime_character_versions v
          where v.character_id = who and v.id <> draft.id and f.path in (v.face_path, v.body_path, v.extra_path));
    update public.anime_character_versions set extra_path = null, extra_style = null where id = draft.id;
    return jsonb_build_object('character', who, 'version', draft.id, 'paths', paths);
  elsif op = 'approve' then
    if draft.face_path is null or draft.body_path is null then raise exception 'Pictures missing'; end if;
    update public.anime_character_versions set approved_at = now() where id = draft.id;
  elsif op = 'discard' then
    if last.id is null then raise exception 'Delete the character instead'; end if;
    -- Pictures the approved versions still use stay.
    select coalesce(jsonb_agg(distinct f.path), '[]'::jsonb) into paths
      from (values (draft.face_path), (draft.body_path), (draft.extra_path)) f(path)
      where f.path is not null and not exists (select 1 from public.anime_character_versions v
        where v.character_id = who and v.id <> draft.id and f.path in (v.face_path, v.body_path, v.extra_path));
    delete from public.anime_character_versions where id = draft.id;
    return jsonb_build_object('character', who, 'paths', paths);
  else raise exception 'Unknown operation';
  end if;
  return jsonb_build_object('character', who, 'version', draft.id);
end $$;
revoke all on function public.anime_character_command(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.anime_character_command(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
