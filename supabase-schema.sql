-- Run this once in Supabase Dashboard → SQL Editor → New query.
-- The service-role key is only used by server.js; do not add public RLS policies.
create table if not exists public.escape_rooms (
  id text primary key,
  title text not null,
  story text not null,
  source_name text not null,
  rooms jsonb not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists escape_rooms_published_idx
  on public.escape_rooms (is_published, published_at desc);

alter table public.escape_rooms enable row level security;

-- No anon/authenticated policies are created. The server uses its private
-- service-role key, while browser requests never receive the answer values.
