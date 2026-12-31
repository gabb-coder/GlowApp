-- Announcements: news for one cell or for everyone, shown until a chosen day.

create table public.announcements (
  -- The app picks the id, so posting again after a lost connection cannot add a second one.
  id uuid primary key default gen_random_uuid(),
  -- Empty once whoever posted it has left. The post stays.
  person_id uuid default auth.uid() references public.profiles (id) on delete set null,
  -- Empty means everyone in Glow Gen. It never changes.
  cell_id uuid references public.cells (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 80),
  title_zh text not null default '' check (length(title_zh) <= 80),
  words text not null check (length(btrim(words)) between 1 and 1000),
  words_zh text not null default '' check (length(words_zh) <= 1000),
  -- The last day it shows, in Malaysia.
  shown_until date not null default private.today() + 14,
  created_at timestamptz not null default now()
);
create index on public.announcements (person_id);
create index on public.announcements (cell_id);
alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
create function private.can_use_news() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.is_active() and private.feature_on('announcements'))
$$;

-- To everyone: leaders who look after announcements. To a cell: that cell's leaders. Developers: both.
-- Whoever may post somewhere may also change and take down what is there.
create function private.posts_news_to(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_news() and case
    when p_cell is null then exists (
      select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
      where p.id = auth.uid() and p.level = 'leader' and a.area = 'announcements')
    else private.feature_on('cell_groups') and private.leads_cell(p_cell) end)
$$;

create function private.sees_news(p_cell uuid, p_until date) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.posts_news_to(p_cell) or (private.can_use_news() and p_until >= private.today()
    and (p_cell is null or (private.feature_on('cell_groups') and coalesce(p_cell = private.my_cell(), false))))
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- The app reads only the id here. The rest comes from news below, which also knows who posted it.
grant select (id), insert (id, cell_id, title, title_zh, words, words_zh, shown_until),
  update (title, title_zh, words, words_zh, shown_until), delete on public.announcements to authenticated;
create policy "see your announcements" on public.announcements for select to authenticated
  using (private.sees_news(cell_id, shown_until));
create policy "post where you may" on public.announcements for insert to authenticated
  with check (person_id = (select auth.uid()) and private.posts_news_to(cell_id));
create policy "change where you may post" on public.announcements for update to authenticated
  using (private.posts_news_to(cell_id)) with check (private.posts_news_to(cell_id));
create policy "take down where you may post" on public.announcements for delete to authenticated
  using (private.posts_news_to(cell_id));

create function private.tidy_news() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.title := btrim(new.title); new.title_zh := btrim(new.title_zh);
  new.words := btrim(new.words, E' \n\r\t'); new.words_zh := btrim(new.words_zh, E' \n\r\t');
  -- An old one can have its words put right without choosing a new day.
  if auth.uid() is not null and (tg_op = 'INSERT' or new.shown_until <> old.shown_until)
    and new.shown_until not between private.today() and private.today() + 60 then
    raise exception 'Check the last day' using errcode = '22023', hint = 'last_day';
  end if;
  return new;
end $$;
create trigger tidy_news before insert or update of title, title_zh, words, words_zh, shown_until on public.announcements
  for each row execute function private.tidy_news();

-- Someone else's, changed or taken down, is logged. Never what it said.
create function private.log_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or old.person_id is not distinct from auth.uid() then return null; end if;
  if tg_op = 'DELETE' then
    perform private.log('news_removed', old.person_id, old.cell_id);
  elsif new is distinct from old then
    perform private.log('news_changed', old.person_id, old.cell_id);
  end if;
  return null;
end $$;
-- Only these columns, so a poster who leaves is not logged as a change.
create trigger log_news after delete or update of title, title_zh, words, words_zh, shown_until on public.announcements
  for each row execute function private.log_news();

------------------------------------------------------------------------------
-- What the app asks for
------------------------------------------------------------------------------
-- The newest first. by_name: empty once they have left, or while they are paused. minds: you may change it or take it down.
create function public.news()
returns table (id uuid, cell_id uuid, cell_name text, cell_name_zh text, title text, title_zh text, words text, words_zh text,
  posted_on date, shown_until date, is_over boolean, by_name text, minds boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.cell_id, c.name, c.name_zh, a.title, a.title_zh, a.words, a.words_zh,
    private.day_of(a.created_at), a.shown_until, a.shown_until < private.today(), p.name, private.posts_news_to(a.cell_id)
  from public.announcements a left join public.cells c on c.id = a.cell_id
    left join public.profiles p on p.id = a.person_id and p.status = 'active'
  where private.sees_news(a.cell_id, a.shown_until)
  order by a.shown_until < private.today(), a.created_at desc, a.id
  -- Years of old ones would only slow this down.
  limit 200
$$;

revoke execute on function private.can_use_news(), private.posts_news_to(uuid), private.sees_news(uuid, date),
  private.tidy_news(), private.log_news(), public.news() from public, anon, authenticated;
grant execute on function private.can_use_news(), private.posts_news_to(uuid), private.sees_news(uuid, date), public.news() to authenticated;

-- See the whole app check: the database's own guesses say nothing about anyone.
do $$
declare c record;
begin
  for c in select attname from pg_attribute where attrelid = 'public.announcements'::regclass and attnum > 0 and not attisdropped loop
    execute format('alter table public.announcements alter column %I set statistics 0', c.attname);
  end loop;
end $$;
