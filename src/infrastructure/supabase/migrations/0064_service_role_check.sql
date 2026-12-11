-- 0064: the service-role check in migration 0061 read only request.jwt.claim.role, which newer
-- PostgREST no longer sets (it sets request.jwt.claims as JSON). So the admin page's balance list,
-- the admin's automatic unlimited access, and server-side reservations for another user were all
-- refused with "Not authorized". This recreates the four 0061 functions with a check that reads both.
-- Safe to run again.

create or replace function public.is_service_role()
returns boolean
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  ) = 'service_role'
$$;

create or replace function public.reserve_usage_quota(
  p_user_id uuid, p_feature text, p_reservation_id uuid, p_units integer default 1
)
returns table(allowed boolean, used_count integer, max_count integer, remaining integer, reservation_id uuid, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used integer;
  v_max integer;
  v_units integer := coalesce(p_units, 1);
  v_existing public.usage_reservations%rowtype;
  v_settings public.beta_settings%rowtype;
  v_balance public.beta_balances%rowtype;
  v_allowance integer;
  v_today integer;
  v_beta_units integer := 0;
begin
  if auth.uid() is distinct from p_user_id
     and not public.is_service_role() then
    raise exception 'Not authorized to reserve another user quota';
  end if;
  if p_feature not in ('studio', 'fast_video') or p_reservation_id is null then
    raise exception 'Invalid quota reservation';
  end if;
  if v_units < 1 or v_units > 100 then
    raise exception 'Invalid quota units';
  end if;

  perform public.ensure_user_billing_state(p_user_id);
  -- Locking the counter row serialises one person's reservations, so the daily count and the
  -- balance check below cannot be raced by two requests at once.
  select
    case when p_feature = 'studio' then uc.studio_generations_used else uc.fast_video_generations_used end,
    case when p_feature = 'studio' then e.max_studio_generations else e.max_fast_video_generations end
  into v_used, v_max
  from public.usage_counters uc
  join public.entitlements e on e.user_id = uc.user_id
  where uc.user_id = p_user_id
  for update of uc;
  if not found then raise exception 'Usage quota is not configured for this user'; end if;
  if v_max is not null then v_max := greatest(v_max, 5); end if;

  -- A retry of the same request returns what happened the first time.
  select * into v_existing from public.usage_reservations where id = p_reservation_id for update;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.feature <> p_feature then
      raise exception 'Reservation does not match this request';
    end if;
    return query select v_existing.status <> 'released', v_used, v_max,
      case when v_max is null then null else greatest(v_max - v_used, 0) end,
      p_reservation_id, null::text;
    return;
  end if;

  select * into v_settings from public.beta_settings where id;

  if coalesce(v_settings.generation_paused, false) then
    return query select false, v_used, v_max, null::integer, null::uuid, 'paused'::text;
    return;
  end if;

  if p_feature = 'fast_video' then
    insert into public.beta_balances (user_id) values (p_user_id) on conflict (user_id) do nothing;
    select * into v_balance from public.beta_balances where user_id = p_user_id for update;
    if not v_balance.unlimited then
      v_allowance := greatest(coalesce(v_settings.starting_units, 8) + v_balance.bonus_units, 0);
      if v_settings.daily_generation_cap is not null then
        select count(*) into v_today from public.usage_reservations r
        where r.user_id = p_user_id and r.feature = 'fast_video' and r.status <> 'released'
          and r.beta_units > 0 and r.created_at >= public.beta_day_start();
        if v_today >= v_settings.daily_generation_cap then
          return query select false, v_balance.units_used, v_allowance,
            greatest(v_allowance - v_balance.units_used, 0), null::uuid, 'daily_limit'::text;
          return;
        end if;
      end if;
      -- The whole clip must fit in what is left; never reserve part of it.
      if v_balance.units_used + v_units > v_allowance then
        return query select false, v_balance.units_used, v_allowance,
          greatest(v_allowance - v_balance.units_used, 0), null::uuid, 'beta_balance'::text;
        return;
      end if;
      v_beta_units := v_units;
    end if;
  end if;

  if v_max is not null and v_used + v_units > v_max then
    return query select false, v_used, v_max, greatest(v_max - v_used, 0), null::uuid, 'plan_limit'::text;
    return;
  end if;

  insert into public.usage_reservations(id, user_id, feature, status, units, beta_units)
  values (p_reservation_id, p_user_id, p_feature, 'reserved', v_units, v_beta_units);
  if p_feature = 'studio' then
    update public.usage_counters set studio_generations_used = studio_generations_used + v_units, updated_at = now()
    where user_id = p_user_id;
  else
    update public.usage_counters set fast_video_generations_used = fast_video_generations_used + v_units, updated_at = now()
    where user_id = p_user_id;
  end if;
  v_used := v_used + v_units;

  if v_beta_units > 0 then
    update public.beta_balances set units_used = units_used + v_beta_units, updated_at = now()
    where user_id = p_user_id;
    -- Report the beta balance, which is the limit that matters to this person.
    return query select true, v_balance.units_used + v_beta_units, v_allowance,
      greatest(v_allowance - v_balance.units_used - v_beta_units, 0), p_reservation_id, null::text;
    return;
  end if;
  return query select true, v_used, v_max,
    case when v_max is null then null else greatest(v_max - v_used, 0) end,
    p_reservation_id, null::text;
end;
$$;

create or replace function public.settle_usage_quota(
  p_user_id uuid, p_reservation_id uuid, p_commit boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reservation public.usage_reservations%rowtype;
begin
  if auth.uid() is distinct from p_user_id
     and not public.is_service_role() then
    raise exception 'Not authorized to settle another user quota';
  end if;

  -- Match the lock order used by reserve_usage_quota.
  perform 1 from public.usage_counters where user_id = p_user_id for update;
  select * into v_reservation from public.usage_reservations
  where id = p_reservation_id and user_id = p_user_id for update;
  if not found then return false; end if;
  if v_reservation.status <> 'reserved' then return true; end if;

  if p_commit then
    update public.usage_reservations set status = 'committed', updated_at = now()
    where id = p_reservation_id;
  else
    -- Give back exactly what this reservation took.
    if v_reservation.feature = 'studio' then
      update public.usage_counters
      set studio_generations_used = greatest(studio_generations_used - v_reservation.units, 0), updated_at = now()
      where user_id = p_user_id;
    else
      update public.usage_counters
      set fast_video_generations_used = greatest(fast_video_generations_used - v_reservation.units, 0), updated_at = now()
      where user_id = p_user_id;
    end if;
    if v_reservation.beta_units > 0 then
      update public.beta_balances
      set units_used = greatest(units_used - v_reservation.beta_units, 0), updated_at = now()
      where user_id = p_user_id;
    end if;
    update public.usage_reservations set status = 'released', updated_at = now()
    where id = p_reservation_id;
  end if;
  return true;
end;
$$;

create or replace function public.beta_allowance_overview()
returns table(user_id uuid, email text, bonus_units integer, units_used integer, unlimited boolean, today_count integer)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_service_role() then
    raise exception 'Not authorized';
  end if;
  return query
    select u.id, lower(u.email)::text, coalesce(b.bonus_units, 0), coalesce(b.units_used, 0), coalesce(b.unlimited, false),
      (select count(*)::integer from public.usage_reservations r
        where r.user_id = u.id and r.feature = 'fast_video' and r.status <> 'released'
          and r.beta_units > 0 and r.created_at >= public.beta_day_start())
    from auth.users u
    left join public.beta_balances b on b.user_id = u.id
    where u.email is not null;
end;
$$;

create or replace function public.adjust_beta_allowance(p_email text, p_add_units integer, p_unlimited boolean default null)
returns table(bonus_units integer, units_used integer, unlimited boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  if not public.is_service_role() then
    raise exception 'Not authorized';
  end if;
  if p_add_units is null or p_add_units < -1000 or p_add_units > 1000 then
    raise exception 'Invalid units';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(trim(p_email)) limit 1;
  if v_user is null then
    raise exception 'no_account';
  end if;
  insert into public.beta_balances (user_id) values (v_user) on conflict (user_id) do nothing;
  return query
    update public.beta_balances b
    set bonus_units = least(greatest(b.bonus_units + p_add_units, -1000), 100000),
        unlimited = coalesce(p_unlimited, b.unlimited),
        updated_at = now()
    where b.user_id = v_user
    returning b.bonus_units, b.units_used, b.unlimited;
end;
$$;

revoke all on function public.reserve_usage_quota(uuid, text, uuid, integer) from public;
revoke all on function public.settle_usage_quota(uuid, uuid, boolean) from public;
revoke all on function public.settle_usage_quota(uuid, uuid, boolean) from authenticated;
grant execute on function public.reserve_usage_quota(uuid, text, uuid, integer) to authenticated, service_role;
grant execute on function public.settle_usage_quota(uuid, uuid, boolean) to service_role;

revoke all on function public.beta_allowance_overview() from public, anon, authenticated;
revoke all on function public.adjust_beta_allowance(text, integer, boolean) from public, anon, authenticated;
grant execute on function public.beta_allowance_overview() to service_role;
grant execute on function public.adjust_beta_allowance(text, integer, boolean) to service_role;

-- Make PostgREST see the new signatures immediately.
notify pgrst, 'reload schema';
