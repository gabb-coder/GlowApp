-- Attendance and follow-up: who came to cell, who has missed a few weeks, and notes about them.

-- One for each meeting whose attendance has been taken.
create table public.attendance_lists (
  meeting_id uuid primary key references public.cell_meetings (id) on delete cascade,
  -- First names of people who came along and have no account.
  visitors text[] not null default '{}' check (cardinality(visitors) <= 30),
  saved_by uuid references public.profiles (id) on delete set null,
  saved_at timestamptz not null default now()
);

-- Everyone who was on the screen, here or not. Someone who joined later has no row, so it never counts as missed.
create table public.attendance (
  meeting_id uuid not null references public.attendance_lists (meeting_id) on delete cascade,
  person_id uuid not null references public.profiles (id) on delete cascade,
  here boolean not null,
  primary key (meeting_id, person_id)
);
create index on public.attendance (person_id);

create table public.follow_up_notes (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.profiles (id) on delete cascade,
  written_by uuid default auth.uid() references public.profiles (id) on delete set null,
  note text not null check (length(btrim(note)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index on public.follow_up_notes (person_id);
create index on public.follow_up_notes (written_by);
create index on public.attendance_lists (saved_by);

alter table public.attendance_lists enable row level security;
alter table public.attendance enable row level security;
alter table public.follow_up_notes enable row level security;
revoke all on public.attendance_lists, public.attendance, public.follow_up_notes from anon, authenticated;
-- The database's own guess at how many rows match does not follow the access rules.
-- Without figures per person, name or note, that guess says nothing about anyone.
alter table public.attendance alter column person_id set statistics 0;
alter table public.attendance_lists alter column visitors set statistics 0;
alter table public.follow_up_notes alter column person_id set statistics 0, alter column written_by set statistics 0, alter column note set statistics 0;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
-- That cell's own leaders, and developers. Attendance is part of cell groups, so both have to be on.
create function private.takes_attendance(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.feature_on('cell_groups')
    and private.feature_on('attendance_and_follow_up') and private.leads_cell(p_cell))
$$;

create function private.is_pastor() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.feature_on('cell_groups') and private.feature_on('attendance_and_follow_up') and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.status = 'active' and p.level = 'leader' and a.area = 'pastor')
$$;

-- Whoever leads this person's cell now, the youth pastor and developers. Never the person themselves, whatever they lead.
create function private.follows_up(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
    where id = p_person and id <> auth.uid() and (private.takes_attendance(cell_id) or private.is_pastor()))
$$;

create function private.day_of(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$
  select (p_at at time zone 'Asia/Kuala_Lumpur')::date
$$;

-- Who is on a meeting's list: everyone in the cell with an open account who was in it, with their account open, by that day,
-- and anyone already marked, even if they have left since. The first move and the first change to an account after that day
-- tell which cell they were in and whether the account was open.
create function private.on_the_list(m public.cell_meetings) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
    where p.cell_id = m.cell_id and p.status = 'active' and private.day_of(p.created_at) <= private.day_of(m.starts_at)
      and coalesce((select l.details->>'from' is not distinct from m.cell_id::text from public.activity_log l
        where l.person_id = p.id and l.action = 'moved_cell'
          and private.day_of(l.at) > private.day_of(m.starts_at) order by l.at, l.id limit 1), true)
      and coalesce((select l.action not in ('parent_approved', 'unpaused') from public.activity_log l
        where l.person_id = p.id and l.action in ('parent_approved', 'unpaused', 'paused', 'marked_under_18')
          and private.day_of(l.at) > private.day_of(m.starts_at) order by l.at, l.id limit 1), true)
  union
  select person_id from public.attendance where meeting_id = m.id
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- attendance: that cell's leaders and developers. Saved only through save_attendance.
grant select on public.attendance_lists, public.attendance to authenticated;
create policy "leaders see their cell's lists" on public.attendance_lists for select to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id and private.takes_attendance(m.cell_id)));
create policy "leaders see their cell's attendance" on public.attendance for select to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id and private.takes_attendance(m.cell_id)));

-- follow_up_notes: written under your own name, never changed. You can remove your own, and a developer any.
grant select, delete on public.follow_up_notes to authenticated;
grant insert (id, person_id, note) on public.follow_up_notes to authenticated;
create policy "see notes on people you follow up" on public.follow_up_notes for select to authenticated
  using (private.follows_up(person_id));
create policy "write notes on people you follow up" on public.follow_up_notes for insert to authenticated
  with check (written_by = (select auth.uid()) and private.follows_up(person_id));
create policy "remove your own notes" on public.follow_up_notes for delete to authenticated
  using (private.follows_up(person_id) and (written_by = (select auth.uid()) or (select private.is_developer())));

-- The log says who wrote or removed a note about whom, never what it said.
create function private.log_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log('note_added', new.person_id);
  elsif auth.uid() is not null then
    perform private.log('note_removed', old.person_id);
  end if;
  return null;
end $$;
create trigger log_note after insert or delete on public.follow_up_notes
  for each row execute function private.log_note();

-- Developers read the log, but nobody is told there is a note about themselves.
alter policy "developers see the log" on public.activity_log
  using ((select private.is_developer())
    and not (action in ('note_added', 'note_removed') and person_id is not distinct from (select auth.uid())));

-- Marks belong to the day they were taken, so the meeting stays on that day.
create function private.keep_the_day() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.day_of(new.starts_at) <> private.day_of(old.starts_at)
    and exists (select 1 from public.attendance_lists where meeting_id = new.id) then
    raise exception 'Attendance has been taken for this day' using errcode = '22023', hint = 'taken';
  end if;
  return new;
end $$;
create trigger keep_the_day before update of starts_at on public.cell_meetings
  for each row execute function private.keep_the_day();

------------------------------------------------------------------------------
-- What the app asks for
------------------------------------------------------------------------------
-- The faces for one meeting. here is empty for someone not marked yet.
create function public.attendance_people(p_meeting uuid)
returns table (id uuid, name text, avatar smallint, here boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, a.here
  from public.cell_meetings m cross join lateral private.on_the_list(m) as l(person)
    join public.profiles p on p.id = l.person
    left join public.attendance a on a.meeting_id = m.id and a.person_id = p.id
  where m.id = p_meeting and private.takes_attendance(m.cell_id)
  order by p.name, p.id
$$;

-- p_seen is when the list on the screen was last saved, or empty. If it was saved since, by another leader or on
-- another of your own screens, nothing changes, so neither undoes the other. Anyone in the marks who is not on this meeting's list is left out.
create function public.save_attendance(p_meeting uuid, p_here uuid[], p_not_here uuid[], p_visitors text[], p_seen timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m public.cell_meetings;
  was public.attendance_lists;
  names text[];
begin
  -- Locked first, so two leaders saving at once take turns.
  select * into m from public.cell_meetings where id = p_meeting for update;
  if m.id is null or not private.takes_attendance(m.cell_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if m.cancelled_at is not null or private.day_of(m.starts_at) > private.today() then
    raise exception 'This meeting has not happened' using errcode = '22023';
  end if;
  select coalesce(array_agg(btrim(v) order by n), '{}') into names
    from unnest(p_visitors) with ordinality as x(v, n) where btrim(v) <> '';
  if p_here is null or p_not_here is null or cardinality(names) > 30 or exists (select 1 from unnest(names) v where length(v) > 40) then
    raise exception 'Something is missing or too long' using errcode = '22023';
  end if;
  select * into was from public.attendance_lists where meeting_id = m.id;
  if was.saved_at is distinct from p_seen then
    -- The very same marks again are fine: the answer may have been lost on the way.
    if was.visitors = names and not exists (
      select 1 from private.on_the_list(m) as l(person) left join public.attendance a on a.meeting_id = m.id and a.person_id = l.person
        where l.person = any(p_here || p_not_here) and a.here is distinct from (l.person = any(p_here))) then
      return;
    end if;
    raise exception 'This has been saved since' using errcode = '22023', hint = 'saved';
  end if;
  insert into public.attendance_lists (meeting_id, visitors, saved_by) values (m.id, names, auth.uid())
    on conflict (meeting_id) do update set visitors = excluded.visitors, saved_by = excluded.saved_by, saved_at = excluded.saved_at;
  insert into public.attendance (meeting_id, person_id, here)
    select m.id, l.person, l.person = any(p_here) from private.on_the_list(m) as l(person)
      where l.person = any(p_here || p_not_here)
    on conflict (meeting_id, person_id) do update set here = excluded.here;
  if was.meeting_id is null then
    perform private.log('attendance_taken', null, m.cell_id, jsonb_build_object('starts_at', m.starts_at));
  else
    perform private.log('attendance_changed', null, m.cell_id, jsonb_build_object('starts_at', m.starts_at));
  end if;
end $$;

-- Everyone you follow up who missed 3 or more of their cell's last 6 meetings with attendance taken, whoever has been away longest first.
-- weeks: whether they came, the oldest first. Meetings more than 12 weeks ago no longer count.
create function public.follow_up_list()
returns table (id uuid, name text, avatar smallint, cell_id uuid, cell_name text, cell_name_zh text, weeks boolean[], last_came date, notes jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, c.id, c.name, c.name_zh, w.weeks, came.day,
    (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'at', n.created_at,
        'by', (select name from public.profiles where id = n.written_by), 'mine', coalesce(n.written_by = auth.uid(), false))
        order by n.created_at desc), '[]') from public.follow_up_notes n where n.person_id = p.id)
  from public.profiles p join public.cells c on c.id = p.cell_id
    cross join lateral (
      select array_agg(l.here order by l.starts_at) as weeks, count(*) filter (where not l.here) as missed
      from (select a.here, m.starts_at from public.attendance a join public.cell_meetings m on m.id = a.meeting_id
        where a.person_id = p.id and m.cell_id = p.cell_id and m.cancelled_at is null
          and private.day_of(m.starts_at) between private.today() - 84 and private.today()
        order by m.starts_at desc limit 6) l) w
    cross join lateral (
      select max(private.day_of(m.starts_at)) as day from public.attendance a join public.cell_meetings m on m.id = a.meeting_id
        where a.person_id = p.id and a.here and m.cell_id = p.cell_id and m.cancelled_at is null
          and private.day_of(m.starts_at) <= private.today()) came
  where p.status = 'active' and w.missed >= 3 and private.follows_up(p.id)
  order by came.day nulls first, p.name, p.id
$$;

------------------------------------------------------------------------------
-- Who may call what
------------------------------------------------------------------------------
revoke execute on function private.takes_attendance(uuid), private.is_pastor(), private.follows_up(uuid), private.day_of(timestamptz),
  private.on_the_list(public.cell_meetings), private.log_note(), private.keep_the_day() from public, anon, authenticated;
grant execute on function private.takes_attendance(uuid), private.follows_up(uuid) to authenticated;
revoke execute on function public.attendance_people(uuid), public.save_attendance(uuid, uuid[], uuid[], text[], timestamptz),
  public.follow_up_list() from public, anon, authenticated;
grant execute on function public.attendance_people(uuid), public.save_attendance(uuid, uuid[], uuid[], text[], timestamptz),
  public.follow_up_list() to authenticated;
