-- The Bible reading plan: which chapters to read on which day. References only, never the words of the Bible.

create table public.reading_plans (
  -- The app picks the id, so saving again after a lost connection cannot add a second one.
  id uuid primary key default gen_random_uuid(),
  -- Empty means everyone in Glow Gen.
  cell_id uuid references public.cells (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  title_zh text not null default '' check (length(title_zh) <= 80),
  starts_on date not null,
  ends_on date not null,
  -- Set when a leader ends it early.
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_on between starts_on and starts_on + 59)
);
create index on public.reading_plans (cell_id);

create table public.reading_plan_days (
  plan_id uuid not null references public.reading_plans (id) on delete cascade,
  -- 1 is the first day of the plan.
  n smallint not null check (n between 1 and 60),
  -- A code from src/text/books.js, so it can be shown in either language.
  book text not null,
  first_chapter smallint not null check (first_chapter >= 1),
  last_chapter smallint not null check (last_chapter >= first_chapter),
  primary key (plan_id, n)
);

-- No time is kept, so nothing says when someone read.
create table public.plan_reads (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  plan_id uuid not null,
  n smallint not null,
  primary key (person_id, plan_id, n),
  foreign key (plan_id, n) references public.reading_plan_days (plan_id, n) on delete cascade
);
create index on public.plan_reads (plan_id, n);

alter table public.reading_plans enable row level security;
alter table public.reading_plan_days enable row level security;
alter table public.plan_reads enable row level security;
revoke all on public.reading_plans, public.reading_plan_days, public.plan_reads from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
-- How many chapters a book has, or nothing for a book that is not there. The same numbers as src/text/books.js, which a test checks.
create function private.chapters_in(p_book text) returns int
language sql immutable set search_path = '' as $$
  select ('{"GEN":50,"EXO":40,"LEV":27,"NUM":36,"DEU":34,"JOS":24,"JDG":21,"RUT":4,"1SA":31,"2SA":24,"1KI":22,"2KI":25,"1CH":29,"2CH":36,
    "EZR":10,"NEH":13,"EST":10,"JOB":42,"PSA":150,"PRO":31,"ECC":12,"SNG":8,"ISA":66,"JER":52,"LAM":5,"EZK":48,"DAN":12,"HOS":14,"JOL":3,
    "AMO":9,"OBA":1,"JON":4,"MIC":7,"NAM":3,"HAB":3,"ZEP":3,"HAG":2,"ZEC":14,"MAL":4,"MAT":28,"MRK":16,"LUK":24,"JHN":21,"ACT":28,"ROM":16,
    "1CO":16,"2CO":13,"GAL":6,"EPH":6,"PHP":4,"COL":4,"1TH":5,"2TH":3,"1TI":6,"2TI":4,"TIT":3,"PHM":1,"HEB":13,"JAS":5,"1PE":5,"2PE":3,
    "1JN":5,"2JN":1,"3JN":1,"JUD":1,"REV":22}'::jsonb ->> p_book)::int
$$;
alter table public.reading_plan_days add check (coalesce(last_chapter <= private.chapters_in(book), false));

create function private.can_use_plan() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.is_active() and private.feature_on('reading_plan'))
$$;

-- For a cell, its leaders and developers. For everyone, only developers.
create function private.makes_plan_for(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_plan() and private.feature_on('cell_groups') and private.leads_cell(p_cell))
$$;

-- Whoever a plan is for: everyone, or a cell's people and its leaders. A developer only for their own cell.
create function private.reads_with(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_plan() and (p_cell is null or ((private.feature_on('cell_groups') or private.is_developer())
    and coalesce(p_cell = private.my_cell() or private.leads_cell(p_cell), false)))
$$;

-- It stays for a week after its last day, so people can catch up.
create function private.plan_is_up(p public.reading_plans) returns boolean
language sql stable set search_path = '' as $$
  select p.ended_at is null and p.ends_on >= private.today() - 7
$$;

create function private.sees_plan(p_plan uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reading_plans p where p.id = p_plan
    and (private.makes_plan_for(p.cell_id) or (private.reads_with(p.cell_id) and private.plan_is_up(p))))
$$;

-- Today's or an earlier day, never one still to come.
create function private.can_mark_day(p_plan uuid, p_n int) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reading_plans p where p.id = p_plan and private.reads_with(p.cell_id)
    and private.plan_is_up(p) and p.starts_on + p_n - 1 <= private.today())
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- Plans are made and ended only by the actions below.
grant select on public.reading_plans, public.reading_plan_days to authenticated;
create policy "see your plans" on public.reading_plans for select to authenticated using (private.sees_plan(id));
create policy "see the days of your plans" on public.reading_plan_days for select to authenticated using (private.sees_plan(plan_id));

-- plan_reads: your own only. Nobody sees who has read, not a leader and not a developer.
grant select, insert (plan_id, n), delete on public.plan_reads to authenticated;
create policy "see your own reading" on public.plan_reads for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_plan()));
create policy "mark a day that has come" on public.plan_reads for insert to authenticated
  with check (person_id = (select auth.uid()) and private.can_mark_day(plan_id, n));
create policy "take back your own" on public.plan_reads for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_plan()));

------------------------------------------------------------------------------
-- Actions
------------------------------------------------------------------------------
-- p_days: [{"book": "JHN", "first": 1, "last": 2}, ...], one for each day.
create function public.make_reading_plan(p_id uuid, p_cell uuid, p_title text, p_title_zh text, p_starts_on date, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  days int := case when jsonb_typeof(p_days) = 'array' then jsonb_array_length(p_days) else 0 end;
  old public.reading_plans;
begin
  if not private.makes_plan_for(p_cell) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  -- The same id is a second try of the same form, after the answer to the first was lost. They wait for each other.
  perform pg_advisory_xact_lock(hashtextextended('reading plan ' || p_id::text, 0));
  select * into old from public.reading_plans where id = p_id;
  if old.id is not null then
    if not private.makes_plan_for(old.cell_id) then
      raise exception 'Not allowed' using errcode = '42501';
    end if;
    if old.cell_id is not distinct from p_cell and old.title = btrim(p_title) and old.title_zh = coalesce(btrim(p_title_zh), '') and old.starts_on = p_starts_on
        and p_days = (select jsonb_agg(jsonb_build_object('book', d.book, 'first', d.first_chapter, 'last', d.last_chapter) order by d.n)
          from public.reading_plan_days d where d.plan_id = p_id) then return; end if;
  end if;
  if p_id is null or p_starts_on is null or p_starts_on not between private.today() and private.today() + 60 then
    raise exception 'Check the first day' using errcode = '22023', hint = 'first_day';
  end if;
  if days not between 1 and 60 then
    raise exception 'Check the days' using errcode = '22023', hint = 'days';
  end if;
  if old.id is not null then
    -- Something was corrected in between, so it takes the place of the first, unless someone has read. Only within the hour:
    -- otherwise a leader could find out when the first person has read by trying again.
    perform 1 from public.reading_plan_days where plan_id = p_id for update;
    if old.created_at < now() - interval '1 hour' or exists (select 1 from public.plan_reads where plan_id = p_id) then
      raise exception 'It has started' using errcode = '22023', hint = 'started';
    end if;
    delete from public.reading_plans where id = p_id;
    if old.ended_at is null then perform private.log('plan_ended', null, old.cell_id); end if;
  end if;
  -- One at a time for each cell, so two leaders cannot both start one.
  perform pg_advisory_xact_lock(hashtextextended('reading plan ' || coalesce(p_cell::text, 'everyone'), 0));
  if exists (select 1 from public.reading_plans
      where cell_id is not distinct from p_cell and ended_at is null and ends_on >= private.today()) then
    raise exception 'There is a plan already' using errcode = '22023', hint = 'taken';
  end if;
  -- The hour counts from the first try, not from the last.
  insert into public.reading_plans (id, cell_id, title, title_zh, starts_on, ends_on, created_at)
    values (p_id, p_cell, btrim(p_title), coalesce(btrim(p_title_zh), ''), p_starts_on, p_starts_on + days - 1, coalesce(old.created_at, now()));
  insert into public.reading_plan_days (plan_id, n, book, first_chapter, last_chapter)
    select p_id, d.n, d.day ->> 'book', (d.day ->> 'first')::smallint, (d.day ->> 'last')::smallint
    from jsonb_array_elements(p_days) with ordinality as d(day, n);
  perform private.log('plan_made', null, p_cell);
end $$;

create function public.end_reading_plan(p_plan uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.reading_plans;
begin
  select * into p from public.reading_plans where id = p_plan for update;
  if p.id is null or not private.makes_plan_for(p.cell_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p.ended_at is not null then return; end if;
  update public.reading_plans set ended_at = now() where id = p_plan;
  perform private.log('plan_ended', null, p.cell_id);
end $$;

------------------------------------------------------------------------------
-- What the app asks for
------------------------------------------------------------------------------
-- Every plan that is up, with its days. mine: it is for you. makes: you may end it.
-- others: how many other people have read that day, and only from three up. Yourself is left out, so marking and
-- taking back your own day never shows that there were two. Every mark counts, also of someone who is paused or has moved
-- away: a number that changed with them would show that they had read. But with fewer than three other people in a cell now,
-- nothing shows, whatever they marked: a number that grew would point to one of the two.
create function public.my_reading_plans() returns json
language sql stable security definer set search_path = '' as $$
  select json_build_object('today', private.today(), 'plans', coalesce((
    select json_agg(json_build_object('id', p.id, 'cell_id', p.cell_id, 'cell_name', c.name, 'cell_name_zh', c.name_zh, 'title', p.title, 'title_zh', p.title_zh,
        'starts_on', p.starts_on, 'ends_on', p.ends_on, 'mine', private.reads_with(p.cell_id), 'makes', private.makes_plan_for(p.cell_id),
        'days', (
          select json_agg(json_build_object('n', d.n, 'book', d.book, 'first', d.first_chapter, 'last', d.last_chapter,
              'read', exists (select 1 from public.plan_reads r where r.plan_id = p.id and r.n = d.n and r.person_id = auth.uid()),
              'others', case when a.enough and o.count >= 3 then o.count end) order by d.n)
          from public.reading_plan_days d cross join lateral (
            select count(*)::int as count from public.plan_reads r where r.plan_id = p.id and r.n = d.n and r.person_id <> auth.uid()) o
          where d.plan_id = p.id))
      -- Your cell's own plan first, then the one for everyone, then those of other cells.
      order by private.reads_with(p.cell_id) desc, p.cell_id is null, c.name, p.starts_on)
    from public.reading_plans p left join public.cells c on c.id = p.cell_id cross join lateral (
      select count(*) >= 3 as enough from public.profiles f where f.id <> auth.uid() and f.status <> 'waiting_for_parent'
        and (p.cell_id is null or f.cell_id = p.cell_id or exists (
          select 1 from public.leader_areas l where l.person_id = f.id and f.level = 'leader' and l.area = 'cell' and l.cell_id = p.cell_id))) a
    where private.plan_is_up(p) and private.sees_plan(p.id)), '[]'::json))
$$;

revoke execute on function private.chapters_in(text), private.can_use_plan(), private.makes_plan_for(uuid), private.reads_with(uuid),
  private.plan_is_up(public.reading_plans), private.sees_plan(uuid), private.can_mark_day(uuid, int),
  public.make_reading_plan(uuid, uuid, text, text, date, jsonb), public.end_reading_plan(uuid), public.my_reading_plans() from public, anon, authenticated;
grant execute on function private.can_use_plan(), private.sees_plan(uuid), private.can_mark_day(uuid, int),
  public.make_reading_plan(uuid, uuid, text, text, date, jsonb), public.end_reading_plan(uuid), public.my_reading_plans() to authenticated;

-- See the whole app check: the database's own guesses say nothing about anyone.
do $$
declare c record;
begin
  for c in select attrelid::regclass as tbl, attname from pg_attribute
    where attrelid in ('public.reading_plans'::regclass, 'public.reading_plan_days'::regclass, 'public.plan_reads'::regclass) and attnum > 0 and not attisdropped loop
    execute format('alter table %s alter column %I set statistics 0', c.tbl, c.attname);
  end loop;
end $$;
