-- Sermon notes: the outline of a message, and what each person writes for themselves.

create table public.sermons (
  -- The app picks the id, so saving again after a lost connection cannot add a second one.
  id uuid primary key default gen_random_uuid(),
  day date not null check (day between '2000-01-01' and '2100-01-01'),
  title text not null check (length(btrim(title)) between 1 and 80),
  title_zh text not null default '' check (length(title_zh) <= 80),
  speaker text not null default '' check (length(speaker) <= 80),
  passage text not null default '' check (length(passage) <= 80),
  -- One point on each line. A line that starts with "- " belongs to the point above it.
  outline text not null default '' check (length(outline) <= 6000),
  outline_zh text not null default '' check (length(outline_zh) <= 6000),
  -- Empty while it is a draft.
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.sermon_notes (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- A message that anyone has written on cannot be deleted.
  sermon_id uuid not null references public.sermons (id) on delete restrict,
  body text not null check (length(btrim(body)) >= 1 and length(body) <= 5000),
  -- Says which version a phone has, so an old one never replaces a newer one.
  updated_at timestamptz not null default clock_timestamp(),
  primary key (person_id, sermon_id)
);
create index on public.sermon_notes (sermon_id);

alter table public.sermons enable row level security;
alter table public.sermon_notes enable row level security;
revoke all on public.sermons, public.sermon_notes from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
create function private.can_use_sermons() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.is_active() and private.feature_on('sermon_notes'))
$$;

create function private.writes_sermons() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_sermons() and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.level = 'leader' and a.area = 'sermons'))
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- sermons: everyone once published. Drafts only for whoever writes them.
grant select, delete on public.sermons to authenticated;
grant insert (id, day, title, title_zh, speaker, passage, outline, outline_zh, published_at) on public.sermons to authenticated;
grant update (day, title, title_zh, speaker, passage, outline, outline_zh, published_at) on public.sermons to authenticated;
create policy "see published messages" on public.sermons for select to authenticated
  using ((select private.writes_sermons()) or (published_at is not null and (select private.can_use_sermons())));
create policy "sermon leaders write messages" on public.sermons for insert to authenticated
  with check ((select private.writes_sermons()));
create policy "sermon leaders change messages" on public.sermons for update to authenticated
  using ((select private.writes_sermons())) with check ((select private.writes_sermons()));
create policy "sermon leaders delete messages" on public.sermons for delete to authenticated
  using ((select private.writes_sermons()));

-- sermon_notes: your own only, whoever you are: not even a leader or developer sees yours.
grant select, insert (sermon_id, body), update (body), delete on public.sermon_notes to authenticated;
create policy "see your own notes" on public.sermon_notes for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_sermons()));
create policy "write on a published message" on public.sermon_notes for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_use_sermons())
    and exists (select 1 from public.sermons s where s.id = sermon_id and s.published_at is not null));
create policy "change your own notes" on public.sermon_notes for update to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_sermons())) with check (person_id = (select auth.uid()));
create policy "delete your own notes" on public.sermon_notes for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_sermons()));

create function private.new_note_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger new_note_version before insert or update on public.sermon_notes
  for each row execute function private.new_note_version();

-- The time it was published is the database's, and it is never a draft again.
create function private.tidy_sermon() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.title := btrim(new.title); new.title_zh := btrim(new.title_zh);
  new.speaker := btrim(new.speaker); new.passage := btrim(new.passage);
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.published_at := case when new.published_at is not null then now() end;
  elsif old.published_at is null then
    new.published_at := case when new.published_at is not null then now() end;
  elsif new.published_at is null then
    raise exception 'It is already published' using errcode = '42501';
  else
    new.published_at := old.published_at;
  end if;
  return new;
end $$;
create trigger tidy_sermon before insert or update on public.sermons
  for each row execute function private.tidy_sermon();

create function private.log_sermon() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'DELETE' then
    perform private.log('sermon_deleted', null, null, jsonb_build_object('day', old.day));
  elsif new.published_at is null then
    return null;
  elsif tg_op = 'INSERT' or old.published_at is null then
    perform private.log('sermon_published', null, null, jsonb_build_object('day', new.day));
  elsif new is distinct from old then
    perform private.log('sermon_changed', null, null, jsonb_build_object('day', new.day));
  end if;
  return null;
end $$;
create trigger log_sermon after insert or update or delete on public.sermons
  for each row execute function private.log_sermon();

revoke execute on function private.can_use_sermons(), private.writes_sermons(), private.new_note_version(),
  private.tidy_sermon(), private.log_sermon() from public, anon, authenticated;
grant execute on function private.can_use_sermons(), private.writes_sermons() to authenticated;

-- See the whole app check: the database's own guesses say nothing about anyone.
do $$
declare c record;
begin
  for c in select attrelid::regclass as tbl, attname from pg_attribute
    where attrelid in ('public.sermons'::regclass, 'public.sermon_notes'::regclass) and attnum > 0 and not attisdropped loop
    execute format('alter table %s alter column %I set statistics 0', c.tbl, c.attname);
  end loop;
end $$;
