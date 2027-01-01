-- Two additions that touch on private things, so each has a switch of its own and starts off.
-- Until the owner has read the wording and switched them on, only developers see them.

insert into public.feature_switches (key, is_on) values ('prayer_updates', false), ('visitor_invites', false);

------------------------------------------------------------------------------
-- The prayer wall: news about what you asked prayer for
------------------------------------------------------------------------------
create table public.prayer_updates (
  -- The app picks the id, so adding news again after a lost connection cannot add it twice.
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.prayer_requests (id) on delete cascade,
  words text not null check (length(btrim(words)) between 1 and 200),
  created_at timestamptz not null default now()
);
create index on public.prayer_updates (request_id, created_at);
alter table public.prayer_updates enable row level security;
revoke all on public.prayer_updates from anon, authenticated;
alter table public.prayer_updates alter column id set statistics 0, alter column request_id set statistics 0, alter column words set statistics 0, alter column created_at set statistics 0;

create function private.can_use_prayer_news() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_prayer() and (private.feature_on('prayer_updates') or private.is_developer())
$$;

create function private.is_my_prayer(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.prayer_requests where id = p_request and person_id = auth.uid())
$$;

-- Your own, while others can still see it and it is not answered yet. The answer is the last news.
create function private.tells_prayer_news(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_prayer_news() and exists (select 1 from public.prayer_requests
    where id = p_request and person_id = auth.uid() and answer is null and created_at > now() - interval '30 days')
$$;

-- The app can read only the id here. The words come from prayer_wall below, with the request and under its rules,
-- so a request without a name stays without one.
grant select (id), insert (id, request_id, words), delete on public.prayer_updates to authenticated;
create policy "see news on your wall" on public.prayer_updates for select to authenticated
  using ((select private.can_use_prayer_news()) and private.sees_prayer(request_id));
create policy "add news to your own request" on public.prayer_updates for insert to authenticated
  with check (private.tells_prayer_news(request_id));
create policy "take back your own news" on public.prayer_updates for delete to authenticated
  using ((select private.can_use_prayer_news()) and private.is_my_prayer(request_id));

create function private.tidy_prayer_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.words := btrim(new.words, E' \n\r\t');
  -- Someone else's request is refused by the rule above, whatever it holds.
  if not private.is_my_prayer(new.request_id) then return new; end if;
  -- One at a time for each person, so many at once are still counted. One sent again does not count itself.
  perform 1 from public.profiles where id = auth.uid() for no key update;
  if (select count(*) from public.prayer_updates where request_id = new.request_id and id <> new.id) >= 10
    or (select count(*) from public.prayer_updates u join public.prayer_requests r on r.id = u.request_id
      where r.person_id = auth.uid() and u.id <> new.id and private.day_of(u.created_at) = private.today()) >= 5 then
    raise exception 'That is enough for one day' using errcode = '22023', hint = 'enough';
  end if;
  return new;
end $$;
create trigger tidy_prayer_news before insert on public.prayer_updates for each row execute function private.tidy_prayer_news();

-- When the people who prayed were last told something about it, so marking and unmarking an answer tells them once, and news at most once a day.
alter table public.prayer_requests add column news_told_on date, add column answer_told boolean not null default false;
alter table public.prayer_requests alter column news_told_on set statistics 0, alter column answer_told set statistics 0;

drop function public.prayer_wall();
-- As before, with the news, the oldest first. Empty while that part is switched off.
create function public.prayer_wall()
returns table (id uuid, body text, for_everyone boolean, is_anonymous boolean, mine boolean, name text, avatar smallint, photo text,
  cell_id uuid, cell_name text, cell_name_zh text, asked_on date, answer text, prayed boolean, others int, minds boolean, off_wall boolean, updates json)
language sql stable security definer set search_path = '' as $$
  select r.id, r.body, r.for_everyone, r.is_anonymous, r.person_id = auth.uid(),
    case when not r.is_anonymous or r.person_id = auth.uid() then p.name end,
    case when not r.is_anonymous or r.person_id = auth.uid() then p.avatar end,
    case when not r.is_anonymous or r.person_id = auth.uid() then p.photo end,
    c.id, c.name, c.name_zh, private.day_of(r.created_at), r.answer,
    exists (select 1 from public.prayers y where y.request_id = r.id and y.person_id = auth.uid()),
    (select count(*)::int from public.prayers y where y.request_id = r.id and y.person_id <> auth.uid()),
    private.minds_prayer(r.cell_id),
    coalesce(r.answered_at, r.created_at) <= now() - interval '30 days',
    case when private.can_use_prayer_news() then (select coalesce(json_agg(json_build_object('id', u.id, 'words', u.words, 'on', private.day_of(u.created_at))
      order by u.created_at, u.id), '[]') from public.prayer_updates u where u.request_id = r.id) else '[]' end
  from public.prayer_requests r join public.profiles p on p.id = r.person_id
    left join public.cells c on c.id = r.cell_id and (r.person_id = auth.uid() or private.prays_with(r.cell_id))
  where (r.person_id = auth.uid() or coalesce(r.answered_at, r.created_at) > now() - interval '30 days')
    and private.sees_prayer(r.id)
  order by r.created_at desc, r.id
$$;

------------------------------------------------------------------------------
-- Attendance: visitors who keep coming
------------------------------------------------------------------------------
-- Those who came to this cell more than once in the last 12 weeks, whoever came most first. Only for whoever takes its attendance,
-- who can open each of those lists already. A name is all there is, so two people with the same one count as one.
create function public.regular_visitors(p_cell uuid)
returns table (name text, times int, last_came date)
language sql stable security definer set search_path = '' as $$
  select (array_agg(v.name order by m.starts_at desc))[1], count(distinct m.id)::int, max(private.day_of(m.starts_at))
  from public.cell_meetings m join public.attendance_lists l on l.meeting_id = m.id cross join lateral unnest(l.visitors) as v(name)
  where m.cell_id = p_cell and m.cancelled_at is null and private.day_of(m.starts_at) between private.today() - 84 and private.today()
    and private.takes_attendance(p_cell) and (private.feature_on('visitor_invites') or private.is_developer())
  group by lower(btrim(v.name))
  having count(distinct m.id) > 1
  order by 2 desc, 3 desc, 1
$$;

revoke execute on function private.can_use_prayer_news(), private.is_my_prayer(uuid), private.tells_prayer_news(uuid), private.tidy_prayer_news(),
  public.prayer_wall(), public.regular_visitors(uuid) from public, anon, authenticated;
grant execute on function private.can_use_prayer_news(), private.is_my_prayer(uuid), private.tells_prayer_news(uuid),
  public.prayer_wall(), public.regular_visitors(uuid) to authenticated;

------------------------------------------------------------------------------
-- Backups, as before, with the news: it comes back with the request it belongs to, and is not in the copy the owner can download.
------------------------------------------------------------------------------
create or replace function private.put_back(p_tables jsonb, p_person uuid default null) returns table (name text, rows bigint)
language plpgsql security definer set search_path = '' as $$
declare t record; columns text; belongs text; again boolean;
begin
  -- Rows arrive in any order, and nothing is logged or sent for them.
  set local session_replication_role = replica;
  -- A downloaded copy has no sign-ins, so they are made again from the emails. Those people need a password link.
  if not p_tables ? 'auth.users' then
    p_tables := p_tables || jsonb_build_object('auth.users', (select coalesce(jsonb_agg(jsonb_build_object('id', d ->> 'person_id', 'email', d ->> 'email', 'instance_id', '00000000-0000-0000-0000-000000000000',
        'aud', 'authenticated', 'role', 'authenticated', 'email_confirmed_at', now(), 'created_at', now(), 'updated_at', now(), 'raw_app_meta_data', '{"provider": "email", "providers": ["email"]}'::jsonb, 'raw_user_meta_data', '{}'::jsonb,
        'confirmation_token', '', 'recovery_token', '', 'email_change', '', 'email_change_token_new', '', 'email_change_token_current', '', 'phone_change', '', 'phone_change_token', '', 'reauthentication_token', '',
        'encrypted_password', extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf')), 'is_sso_user', false, 'is_anonymous', false)), '[]')
      from jsonb_array_elements(p_tables -> 'public.person_details') d where d ->> 'email' is not null),
      'auth.identities', (select coalesce(jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'user_id', d ->> 'person_id', 'provider_id', d ->> 'person_id', 'provider', 'email',
        'identity_data', jsonb_build_object('sub', d ->> 'person_id', 'email', d ->> 'email'), 'created_at', now(), 'updated_at', now())), '[]')
      from jsonb_array_elements(p_tables -> 'public.person_details') d where d ->> 'email' is not null));
  end if;
  for t in select b.name, b.tbl from private.backed_up() b where p_tables ? b.name loop
    -- Only columns that both the copy and today's table have.
    select string_agg(quote_ident(attname), ', ') into columns from pg_catalog.pg_attribute
      where attrelid = t.tbl and attnum > 0 and not attisdropped and attgenerated = '' and (p_tables -> t.name -> 0) ? attname::text;
    continue when columns is null;
    -- The columns that say whose a row is.
    select string_agg(format('r.%I = $2', a.attname), ' or ') into belongs from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.conrelid = t.tbl and c.contype = 'f' and c.confdeltype = 'c' and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass);
    if t.name = 'auth.users' then belongs := 'r.id = $2'; end if;
    if t.name = 'public.prayers' then belongs := belongs || ' or r.request_id in (select q.id from public.prayer_requests q where q.person_id = $2)'; end if;
    if t.name = 'public.prayer_updates' then belongs := 'r.request_id in (select q.id from public.prayer_requests q where q.person_id = $2)'; end if;
    continue when p_person is not null and belongs is null;
    execute format('insert into %1$s (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::%1$s, $1) r where $2 is null or %3$s on conflict do nothing',
      t.tbl, columns, coalesce(belongs, 'true')) using p_tables -> t.name, p_person;
    get diagnostics rows = row_count;
    name := t.name;
    if rows > 0 then return next; end if;
  end loop;
  if p_person is not null and not exists (select 1 from auth.users where id = p_person) then
    raise exception 'Nothing put back: this copy does not have that person, or someone else uses their email now';
  end if;
  -- What hangs on something that is gone is left out again, as if that had just been deleted.
  loop
    again := false;
    for t in select b.name, b.tbl, c.confrelid::regclass as parent, c.confdeltype = 'c' or k.required as whole_row, k.*
        from private.backed_up() b join pg_catalog.pg_constraint c on c.conrelid = b.tbl and c.contype = 'f'
        cross join lateral (select bool_or(a.attnotnull) as required, string_agg(format('r.%I = p.%I', a.attname, f.attname), ' and ') as same,
            string_agg(format('r.%I is not null', a.attname), ' and ') as filled, string_agg(format('%I = null', a.attname), ', ') as emptied
          from unnest(c.conkey, c.confkey) u(a, f) join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.a
          join pg_catalog.pg_attribute f on f.attrelid = c.confrelid and f.attnum = u.f) k loop
      execute format(case when t.whole_row then 'delete from %1$s r' else 'update %1$s r set ' || t.emptied end
        || ' where %2$s and not exists (select 1 from %3$s p where %4$s)', t.tbl, t.filled, t.parent, t.same);
      get diagnostics rows = row_count;
      if rows > 0 then again := true; name := case when t.whole_row then 'left out: ' else 'emptied: ' end || t.name; return next; end if;
    end loop;
    exit when not again;
  end loop;
  -- In a new project the numbers of the log start again at 1.
  perform setval('public.activity_log_id_seq', greatest(nextval('public.activity_log_id_seq'), (select coalesce(max(id), 1) from public.activity_log)));
end $$;

create or replace function public.download_backup(p_password text) returns json
language plpgsql set search_path = '' as $$
declare t record; columns text; rows jsonb; everything jsonb := '{}';
begin
  if not private.start_download(p_password) then return null; end if;
  for t in select c.oid::regclass as tbl, c.oid, 'public.' || c.relname as name from pg_catalog.pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by c.relname loop
    select string_agg(format('%L, r.%I', attname, attname), ', ') into columns from pg_catalog.pg_attribute
      where attrelid = t.oid and attnum > 0 and not attisdropped and has_column_privilege(t.oid, attnum, 'select');
    -- What nobody can read through the app is not for this file, and without it the rest could not be put back.
    continue when columns is null or t.name in ('public.prayer_requests', 'public.prayers', 'public.prayer_updates', 'public.announcements', 'public.camp_medical');
    execute format('select coalesce(jsonb_agg(jsonb_build_object(%s)), ''[]'') from %s r', columns, t.tbl) into rows;
    everything := everything || jsonb_build_object(t.name, rows);
  end loop;
  return json_build_object('glow_gen', 1, 'taken_at', now(), 'tables', everything);
end $$;
