-- Today's verse: the days on which each person tapped "I've read it".
-- The verses themselves are in the app (src/text/verses.js), the same for everyone.

create table public.verse_reads (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  read_on date not null,
  primary key (person_id, read_on)
);
alter table public.verse_reads enable row level security;
revoke all on public.verse_reads from anon, authenticated;

-- The day in Malaysia, by the database's clock and not the phone's.
create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kuala_Lumpur')::date
$$;

-- Switched off, it is closed to everyone but developers, like the other parts.
create function private.can_read_verse() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and (private.feature_on('todays_verse') or private.is_developer())
$$;
revoke execute on function private.today(), private.can_read_verse() from public, anon, authenticated;
grant execute on function private.today(), private.can_read_verse() to authenticated;

-- Only your own days, whoever you are: not even a leader or developer sees yours.
-- Only today can be marked or taken back, so nobody can fill in days they missed.
grant select, delete on public.verse_reads to authenticated;
grant insert (read_on) on public.verse_reads to authenticated;
create policy "see your own days" on public.verse_reads for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_read_verse()));
create policy "mark today" on public.verse_reads for insert to authenticated
  with check (person_id = (select auth.uid()) and read_on = (select private.today()) and (select private.can_read_verse()));
create policy "take back today" on public.verse_reads for delete to authenticated
  using (person_id = (select auth.uid()) and read_on = (select private.today()) and (select private.can_read_verse()));

-- What the screens show: the day it is, how many days in a row up to yesterday,
-- and which of the last seven days are lit. It follows the rules above.
create function public.my_verse_days() returns json
language sql stable set search_path = '' as $$
  with mine as (select read_on from public.verse_reads where person_id = auth.uid()),
  earlier as (
    select read_on, row_number() over (order by read_on desc) as place
    from mine where read_on < private.today())
  select json_build_object(
    'today', private.today(),
    'before', (select count(*) from earlier where read_on = private.today() - place::int),
    'lit', (select coalesce(json_agg(read_on order by read_on), '[]') from mine where read_on > private.today() - 7))
$$;
revoke execute on function public.my_verse_days() from public, anon, authenticated;
grant execute on function public.my_verse_days() to authenticated;
