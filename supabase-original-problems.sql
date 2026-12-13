-- Run in the SAME Supabase project used by the Vercel SUPABASE_URL.
-- Safe to run repeatedly: it creates or adds the problem-storage structure
-- without dropping existing rows.

create table if not exists public.original_problems (
  id text primary key,
  source_file_id uuid references public.lesson_files(id),
  source_name text not null default '',
  source_number text not null default '',
  unit text not null default '',
  question text not null default '',
  answer text not null default '',
  solution_steps jsonb not null default '[]'::jsonb,
  difficulty text not null default '중',
  variable_rule text not null default '',
  has_figure boolean not null default false,
  visual_description text not null default '',
  source_page integer,
  answer_source text not null default 'source',
  needs_review boolean not null default false,
  twin_count integer not null default 0,
  is_approved boolean not null default false,
  created_by text not null default '',
  created_at timestamptz not null default now()
);

alter table public.original_problems add column if not exists source_file_id uuid references public.lesson_files(id);
alter table public.original_problems add column if not exists source_name text not null default '';
alter table public.original_problems add column if not exists source_number text not null default '';
alter table public.original_problems add column if not exists unit text not null default '';
alter table public.original_problems add column if not exists question text not null default '';
alter table public.original_problems add column if not exists answer text not null default '';
alter table public.original_problems add column if not exists solution_steps jsonb not null default '[]'::jsonb;
alter table public.original_problems add column if not exists difficulty text not null default '중';
alter table public.original_problems add column if not exists variable_rule text not null default '';
alter table public.original_problems add column if not exists has_figure boolean not null default false;
alter table public.original_problems add column if not exists visual_description text not null default '';
alter table public.original_problems add column if not exists source_page integer;
alter table public.original_problems add column if not exists answer_source text not null default 'source';
alter table public.original_problems add column if not exists needs_review boolean not null default false;
alter table public.original_problems add column if not exists twin_count integer not null default 0;
alter table public.original_problems add column if not exists is_approved boolean not null default false;
alter table public.original_problems add column if not exists created_by text not null default '';
alter table public.original_problems add column if not exists created_at timestamptz not null default now();

create index if not exists original_problems_created_by_idx
  on public.original_problems (created_by, created_at desc);

alter table public.original_problems enable row level security;
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.original_problems to service_role;

notify pgrst, 'reload schema';
