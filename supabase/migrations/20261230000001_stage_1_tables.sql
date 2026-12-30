-- Glow Gen, stage 1: tables.
-- Nothing here opens access. Every grant and row level security policy is in
-- the next file, so the whole of "who can do what" can be read in one place.

-- New tables and functions start closed to the app. Supabase opens them by default.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

-- Helpers and link tokens live here. The API does not serve this schema.
create schema private;
revoke all on schema private from public;

create type public.account_level as enum ('member', 'leader', 'developer');
create type public.account_status as enum ('waiting_for_parent', 'active', 'paused');
create type public.leader_area as enum ('cell', 'worship', 'quizzes', 'camp');
create type public.reply_answer as enum ('coming', 'not_this_week');

create table public.cells (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 1 and 60),
  name_zh text check (length(name_zh) <= 60),
  place text check (length(place) <= 120),
  place_zh text check (length(place_zh) <= 120),
  -- Only a real WhatsApp invite, so the button can never open anything else.
  whatsapp_url text check (whatsapp_url ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$'),
  created_at timestamptz not null default now()
);

-- What people in the same cell may see about each other. Anything more private
-- goes in person_details, because row level security hides rows, not columns.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  language text not null default 'en' check (language in ('en', 'zh-Hans')),
  avatar smallint not null default 1 check (avatar between 1 and 12),
  level public.account_level not null default 'member',
  status public.account_status not null default 'waiting_for_parent',
  cell_id uuid references public.cells (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index on public.profiles (cell_id);

create table public.person_details (
  person_id uuid primary key references public.profiles (id) on delete cascade,
  email text not null,
  birth_year smallint not null check (birth_year between 1900 and 2100),
  consent_version text not null check (length(consent_version) between 1 and 40),
  consented_at timestamptz not null default now()
);

create table public.leader_areas (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.profiles (id) on delete cascade,
  area public.leader_area not null,
  cell_id uuid references public.cells (id) on delete cascade,
  created_at timestamptz not null default now(),
  check ((area = 'cell') = (cell_id is not null)),
  unique nulls not distinct (person_id, area, cell_id)
);
create index on public.leader_areas (cell_id);

create table public.parent_approvals (
  person_id uuid primary key references public.profiles (id) on delete cascade,
  parent_phone text not null check (parent_phone ~ '^\+[1-9][0-9]{7,14}$'),
  answer text not null default 'waiting' check (answer in ('waiting', 'approved', 'declined')),
  parent_name text check (length(btrim(parent_name)) between 1 and 80),
  consent_version text,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  check ((answer = 'waiting') = (answered_at is null))
);

-- Only a fingerprint of the link is kept, so reading this table cannot approve anyone.
create table private.parent_links (
  token_hash bytea primary key,
  person_id uuid not null references public.profiles (id) on delete cascade,
  -- The link stops working if whoever made it loses their access.
  made_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null
);
create index on private.parent_links (person_id);
create index on private.parent_links (made_by);

create table public.invite_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(code)),
  cell_id uuid references public.cells (id) on delete cascade,
  max_uses integer not null check (max_uses between 1 and 200),
  uses integer not null default 0 check (uses between 0 and max_uses),
  expires_at timestamptz not null,
  stopped_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.invite_codes (cell_id);

create table private.invite_tries (
  user_id uuid not null references auth.users (id) on delete cascade,
  tried_at timestamptz not null default now()
);
create index on private.invite_tries (user_id, tried_at);

create table public.developer_requests (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.profiles (id) on delete cascade,
  requested_by uuid not null references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  answer text not null default 'waiting' check (answer in ('waiting', 'approved', 'declined')),
  answered_by uuid references public.profiles (id) on delete set null,
  answered_at timestamptz,
  -- Holds even if a function is wrong: approval is always a second person.
  check (answer <> 'approved' or (answered_by <> requested_by and answered_by <> person_id)),
  check (person_id <> requested_by)
);
create unique index one_waiting_request on public.developer_requests (person_id) where answer = 'waiting';
create index on public.developer_requests (requested_by);
create index on public.developer_requests (answered_by);

create table public.cell_meetings (
  id uuid primary key default gen_random_uuid(),
  cell_id uuid not null references public.cells (id) on delete cascade,
  starts_at timestamptz not null,
  -- Empty means the cell's usual place.
  place text check (length(place) <= 120),
  place_zh text check (length(place_zh) <= 120),
  passage text check (length(passage) <= 120),
  passage_zh text check (length(passage_zh) <= 120),
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
-- A cancelled meeting does not hold its time, so the same evening can be planned again.
create unique index one_meeting_at_a_time on public.cell_meetings (cell_id, starts_at) where cancelled_at is null;

create table public.study_questions (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.cell_meetings (id) on delete cascade,
  position smallint not null check (position between 1 and 20),
  question text not null check (length(btrim(question)) between 1 and 500),
  question_zh text check (length(question_zh) <= 500),
  unique (meeting_id, position)
);

create table public.meeting_replies (
  meeting_id uuid not null references public.cell_meetings (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  answer public.reply_answer not null,
  updated_at timestamptz not null default now(),
  primary key (meeting_id, person_id)
);
create index on public.meeting_replies (person_id);

create table public.feature_switches (
  key text primary key,
  is_on boolean not null default false
);
insert into public.feature_switches (key, is_on) values
  ('quiz', false),
  ('worship_schedule', false),
  ('cell_groups', true),
  ('attendance_and_follow_up', false),
  ('events_and_camp', false),
  ('prayer_wall', false),
  ('todays_verse', false);

-- Ids here are not foreign keys: a past entry must never change, even when
-- the person or cell it names is deleted.
create table public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  person_id uuid,
  cell_id uuid,
  details jsonb not null default '{}'
);
create index on public.activity_log (at desc);
