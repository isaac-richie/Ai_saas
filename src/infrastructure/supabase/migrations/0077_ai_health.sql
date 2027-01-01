-- Operational metadata only. No user IDs, request paths, prompts or media.
create table if not exists public.ai_health_events (
  observed_at timestamptz not null default now(),
  environment text not null,
  provider text not null,
  operation text not null,
  outcome text not null,
  duration_ms integer not null check (duration_ms >= 0)
);
alter table public.ai_health_events enable row level security;
revoke all on public.ai_health_events from anon, authenticated, public;
grant select, insert, delete on public.ai_health_events to service_role;
create index if not exists ai_health_recent on public.ai_health_events (environment, observed_at desc);
