-- Story Builder sign-up: an optional "consider me for beta access" tickbox.
-- It is interest only: it never grants access (status stays 'pending' until an admin grants it).
alter table public.inner_circle_waitlist
  add column if not exists beta_interest boolean not null default false,
  add column if not exists beta_interest_at timestamptz;

create index if not exists idx_inner_circle_waitlist_beta_interest
  on public.inner_circle_waitlist(beta_interest_at desc)
  where beta_interest;
