-- Story Builder starter kit on the Inner Circle page (developer brief, 2 December 2026).
-- Adds: separate consent records with timestamps, email confirmation, expiring download links,
-- a download log, and an audit log for referrals. Referrals now count only once the new person
-- confirms their email (the app stops counting at sign-up).
-- Every table here is read and written only by the server (service role); RLS blocks everyone else.
-- Idempotent: safe to run more than once.

-- 1) Sign-ups: the brief's fields, email confirmation and the referral tie-break time.
alter table public.inner_circle_waitlist
  add column if not exists first_name text check (first_name is null or length(first_name) <= 80),
  add column if not exists ai_tool text check (ai_tool is null or ai_tool in ('chatgpt', 'claude', 'other', 'not_sure')),
  add column if not exists canonical_email text,
  add column if not exists email_confirmed_at timestamptz,
  add column if not exists newsletter_opt_in boolean not null default false,
  add column if not exists source_page text,
  -- When this person's referral count last went up: ties go to whoever got there first.
  add column if not exists last_referral_at timestamptz;

-- Existing sign-ups: same rule as canonicalEmail() in the app (lower case, no +tag, no dots for Gmail).
update public.inner_circle_waitlist w
set canonical_email = case
    when split_part(lower(trim(w.email)), '@', 2) in ('gmail.com', 'googlemail.com')
      then replace(split_part(split_part(lower(trim(w.email)), '@', 1), '+', 1), '.', '') || '@gmail.com'
    else split_part(split_part(lower(trim(w.email)), '@', 1), '+', 1) || '@' || split_part(lower(trim(w.email)), '@', 2)
  end
where w.canonical_email is null and position('@' in w.email) > 1;

create index if not exists idx_inner_circle_waitlist_canonical_email on public.inner_circle_waitlist(canonical_email);
create index if not exists idx_inner_circle_waitlist_referrals on public.inner_circle_waitlist(referral_count desc, last_referral_at);

-- 2) Consent: one row per choice, never overwritten. Unsubscribing adds a newsletter row with granted = false.
create table if not exists public.inner_circle_consents (
  id uuid primary key default gen_random_uuid(),
  waitlist_id uuid not null references public.inner_circle_waitlist(id) on delete cascade,
  kind text not null check (kind in ('terms', 'licence', 'newsletter')),
  granted boolean not null,
  wording_version text not null,
  source_page text not null,
  ip_address text,
  created_at timestamptz not null default now()
);
create index if not exists idx_inner_circle_consents_person on public.inner_circle_consents(waitlist_id, kind, created_at desc);
alter table public.inner_circle_consents enable row level security;

-- 3) Link tokens (confirm, download, account). Only a SHA-256 hash is stored.
create table if not exists public.inner_circle_tokens (
  id uuid primary key default gen_random_uuid(),
  waitlist_id uuid not null references public.inner_circle_waitlist(id) on delete cascade,
  purpose text not null check (purpose in ('confirm', 'download', 'account')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  uses integer not null default 0 check (uses >= 0),
  max_uses integer check (max_uses is null or max_uses > 0),
  kit_version text,
  created_at timestamptz not null default now()
);
create index if not exists idx_inner_circle_tokens_person on public.inner_circle_tokens(waitlist_id, purpose);
alter table public.inner_circle_tokens enable row level security;

-- One download use, atomically: true only if the link was still valid and under its limit.
create or replace function public.use_story_kit_download(p_token_hash text)
returns table(ok boolean, reason text, waitlist_id uuid, token_id uuid, kit_version text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token public.inner_circle_tokens%rowtype;
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
              nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') is distinct from 'service_role' then
    raise exception 'Not authorized';
  end if;
  select * into v_token from public.inner_circle_tokens t
  where t.token_hash = p_token_hash and t.purpose = 'download'
  for update;
  if not found then
    return query select false, 'not_found'::text, null::uuid, null::uuid, null::text; return;
  end if;
  if v_token.expires_at <= now() then
    return query select false, 'expired'::text, v_token.waitlist_id, v_token.id, v_token.kit_version; return;
  end if;
  if v_token.max_uses is not null and v_token.uses >= v_token.max_uses then
    return query select false, 'used_up'::text, v_token.waitlist_id, v_token.id, v_token.kit_version; return;
  end if;
  update public.inner_circle_tokens set uses = uses + 1 where id = v_token.id;
  return query select true, null::text, v_token.waitlist_id, v_token.id, v_token.kit_version;
end;
$$;

-- 4) Download log: what the brief asks for and nothing more.
create table if not exists public.story_kit_downloads (
  id uuid primary key default gen_random_uuid(),
  waitlist_id uuid references public.inner_circle_waitlist(id) on delete set null,
  email text not null,
  token_id uuid references public.inner_circle_tokens(id) on delete set null,
  kit_version text not null,
  downloaded_at timestamptz not null default now()
);
create index if not exists idx_story_kit_downloads_person on public.story_kit_downloads(waitlist_id, downloaded_at desc);
alter table public.story_kit_downloads enable row level security;

-- 5) Referral audit: every decision, so a disputed result can be checked.
create table if not exists public.inner_circle_referral_events (
  id uuid primary key default gen_random_uuid(),
  referrer_code text,
  referrer_id uuid references public.inner_circle_waitlist(id) on delete set null,
  referred_id uuid not null references public.inner_circle_waitlist(id) on delete cascade,
  outcome text not null check (outcome in ('counted', 'not_counted', 'removed')),
  reason text,
  flags text[] not null default '{}',
  created_at timestamptz not null default now()
);
-- A person can be counted for a referrer once, ever.
create unique index if not exists uq_inner_circle_referral_counted
  on public.inner_circle_referral_events(referred_id) where outcome = 'counted';
alter table public.inner_circle_referral_events enable row level security;

-- Count one confirmed referral: the audit row and the referrer's count change together, once.
create or replace function public.count_inner_circle_referral(p_referrer_id uuid, p_referred_id uuid, p_code text, p_flags text[])
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
              nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') is distinct from 'service_role' then
    raise exception 'Not authorized';
  end if;
  begin
    insert into public.inner_circle_referral_events (referrer_code, referrer_id, referred_id, outcome, flags)
    values (p_code, p_referrer_id, p_referred_id, 'counted', coalesce(p_flags, '{}'));
  exception when unique_violation then
    return false;
  end;
  update public.inner_circle_waitlist
  set referral_count = referral_count + 1, last_referral_at = now()
  where id = p_referrer_id;
  return true;
end;
$$;

revoke all on function public.use_story_kit_download(text) from public, anon, authenticated;
revoke all on function public.count_inner_circle_referral(uuid, uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.use_story_kit_download(text) to service_role;
grant execute on function public.count_inner_circle_referral(uuid, uuid, text, text[]) to service_role;

-- 6) Private storage for the kit. Upload visiowave-story-builder-v2.5.zip here.
insert into storage.buckets (id, name, public)
values ('story-kit', 'story-kit', false)
on conflict (id) do update set public = false;

notify pgrst, 'reload schema';
