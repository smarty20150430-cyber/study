-- Run once in Supabase Dashboard → SQL Editor → New query.
-- This creates private application data tables and a private lesson-file bucket.
-- Never add the service-role key to browser variables or upload it to GitHub.

create table if not exists public.lesson_files (
  id uuid primary key,
  storage_path text not null unique,
  source_name text not null,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  uploaded_by text not null,
  created_at timestamptz not null default now()
);

alter table public.lesson_files drop constraint if exists lesson_files_size_bytes_check;
alter table public.lesson_files add constraint lesson_files_size_bytes_check
  check (size_bytes > 0 and size_bytes <= 10485760);

create table if not exists public.escape_rooms (
  id text primary key,
  title text not null,
  story text not null,
  source_name text not null,
  source_file_id uuid references public.lesson_files(id),
  source_mime_type text not null default '',
  rooms jsonb not null,
  created_by text,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

alter table public.escape_rooms add column if not exists source_file_id uuid references public.lesson_files(id);
alter table public.escape_rooms add column if not exists created_by text;
alter table public.escape_rooms add column if not exists source_mime_type text not null default '';
create index if not exists escape_rooms_published_idx on public.escape_rooms (is_published, published_at desc);
create index if not exists lesson_files_uploaded_by_idx on public.lesson_files (uploaded_by, created_at desc);

create table if not exists public.lesson_sheets (
  id text primary key,
  title text not null,
  intro text not null default '',
  notice text not null default '',
  source_name text not null,
  source_file_id uuid references public.lesson_files(id),
  source_mime_type text not null default '',
  questions jsonb not null,
  created_by text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists lesson_sheets_published_idx on public.lesson_sheets (is_published, published_at desc);
alter table public.lesson_sheets add column if not exists source_mime_type text not null default '';
alter table public.lesson_sheets enable row level security;

create table if not exists public.concept_notes (
  id text primary key,
  title text not null,
  intro text not null default '',
  notice text not null default '',
  source_name text not null,
  source_file_id uuid references public.lesson_files(id),
  source_mime_type text not null default '',
  concepts jsonb not null,
  created_by text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists concept_notes_published_idx on public.concept_notes (is_published, published_at desc);
alter table public.concept_notes add column if not exists source_mime_type text not null default '';
alter table public.concept_notes enable row level security;

create table if not exists public.original_problems (
  id text primary key,
  source_file_id uuid not null references public.lesson_files(id),
  source_name text not null,
  source_number text not null default '',
  unit text not null,
  question text not null,
  answer text not null,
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
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.original_problems add column if not exists has_figure boolean not null default false;
alter table public.original_problems add column if not exists visual_description text not null default '';
alter table public.original_problems add column if not exists source_page integer;

create index if not exists original_problems_created_by_idx on public.original_problems (created_by, created_at desc);
alter table public.original_problems enable row level security;

create table if not exists public.teacher_login_attempts (
  ip_hash text primary key,
  failures integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.api_rate_limits (
  scope text not null,
  ip_hash text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (scope, ip_hash, window_start)
);

create index if not exists api_rate_limits_window_idx on public.api_rate_limits (window_start);

alter table public.lesson_files enable row level security;
alter table public.escape_rooms enable row level security;
alter table public.teacher_login_attempts enable row level security;
alter table public.api_rate_limits enable row level security;

-- Grant table privileges to the server-only role. RLS remains enabled, while
-- service_role bypasses RLS only from trusted server functions.
grant usage on schema public to service_role;
grant select, insert, update, delete on table
  public.lesson_files,
  public.escape_rooms,
  public.lesson_sheets,
  public.concept_notes,
  public.original_problems,
  public.teacher_login_attempts,
  public.api_rate_limits
to service_role;

-- All app operations run through authenticated serverless functions using the
-- private service-role key. No anon/authenticated RLS policies are needed.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'lesson-files',
  'lesson-files',
  false,
  10485760,
  array[
    'text/plain',
    'text/markdown',
    'text/csv',
    'application/json',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png',
    'image/jpeg',
    'image/webp'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = excluded.allowed_mime_types;

-- 쌍둥이 문제 (원본 문제별 AI 생성 → 교사 승인 후 학생 공개)
create table if not exists public.twin_problems (
  id text primary key,
  original_id text not null references public.original_problems(id) on delete cascade,
  unit text not null default '',
  difficulty text not null default '중',
  question text not null,
  answer text not null,
  solution_steps jsonb not null default '[]'::jsonb,
  verified boolean not null default false,
  verify_note text not null default '',
  status text not null default 'pending' check (status in ('pending','approved')),
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create index if not exists twin_problems_original_idx on public.twin_problems (original_id, created_at);
create index if not exists twin_problems_status_idx on public.twin_problems (status, approved_at desc);
alter table public.twin_problems enable row level security;
grant select, insert, update, delete on public.twin_problems to service_role;

-- 파일 기반 진로 탐험
create table if not exists public.career_missions (
  id text primary key,
  title text not null,
  intro text not null default '',
  notice text not null default '',
  source_name text not null,
  source_file_id uuid references public.lesson_files(id),
  source_mime_type text not null default '',
  careers jsonb not null,
  created_by text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index if not exists career_missions_published_idx on public.career_missions (is_published, published_at desc);
alter table public.career_missions enable row level security;
grant select, insert, update, delete on public.career_missions to service_role;

-- 학생 등록(학번·이름)과 3자리 입장 코드
create table if not exists public.study_students (
  id uuid primary key default gen_random_uuid(),
  student_no text not null unique check (student_no ~ '^[0-9A-Za-z-]{1,20}$'),
  name text not null check (char_length(name) between 1 and 30),
  entry_code text not null unique check (entry_code ~ '^[0-9]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);
alter table public.study_students enable row level security;
grant select, insert, update, delete on public.study_students to service_role;
