-- The worship schedule: services, who does what, songs and chord sheets.

create type public.worship_part as enum ('leader', 'vocals', 'keyboard', 'guitar', 'drums', 'sound', 'slides');

create table public.worship_services (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  rehearsal_at timestamptz,
  -- The Malaysian day, to compare with the days people are away.
  day date not null generated always as ((starts_at at time zone 'Asia/Kuala_Lumpur')::date) stored,
  -- Empty while it is a draft that only worship leaders see.
  sent_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (rehearsal_at < starts_at and rehearsal_at > starts_at - interval '1 day')
);
create unique index one_service_a_day on public.worship_services (day) where cancelled_at is null;

-- What each person can do. Worship leaders keep it.
create table public.worship_parts (
  person_id uuid not null references public.profiles (id) on delete cascade,
  part public.worship_part not null,
  primary key (person_id, part)
);

-- Days you cannot serve. No reason is asked.
create table public.worship_away (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  day date not null,
  primary key (person_id, day)
);
create index on public.worship_away (day);

-- One row for each part a service needs. With nobody in it, someone is still needed. A part the service does without has no row.
create table public.worship_roster (
  service_id uuid not null references public.worship_services (id) on delete cascade,
  part public.worship_part not null,
  person_id uuid references public.profiles (id) on delete set null,
  -- Empty until they answer.
  coming boolean,
  primary key (service_id, part)
);
create index on public.worship_roster (person_id);

create table public.worship_songs (
  service_id uuid not null references public.worship_services (id) on delete cascade,
  position smallint not null check (position between 1 and 12),
  title text not null check (length(btrim(title)) between 1 and 120),
  title_zh text not null check (length(title_zh) <= 120),
  song_key text not null check (song_key ~ '^([A-G][#b]?m?)?$'),
  -- A file in the chord-sheets bucket.
  chords text check (chords ~ '^[0-9a-f-]{36}\.(pdf|jpg|png|webp)$'),
  primary key (service_id, position)
);

-- Someone who cannot make it asks another person to take their part.
create table private.worship_swaps (
  service_id uuid not null,
  part public.worship_part not null,
  person_id uuid not null references public.profiles (id) on delete cascade,
  refused boolean not null default false,
  primary key (service_id, part, person_id),
  foreign key (service_id, part) references public.worship_roster (service_id, part) on delete cascade
);
create index on private.worship_swaps (person_id);
-- One person is asked at a time.
create unique index one_ask_at_a_time on private.worship_swaps (service_id, part) where not refused;

alter table public.worship_services enable row level security;
alter table public.worship_parts enable row level security;
alter table public.worship_away enable row level security;
alter table public.worship_roster enable row level security;
alter table public.worship_songs enable row level security;
alter table private.worship_swaps enable row level security;
revoke all on public.worship_services, public.worship_parts, public.worship_away, public.worship_roster, public.worship_songs from anon, authenticated;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
create function private.can_use_worship() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and (private.feature_on('worship_schedule') or private.is_developer())
$$;

create function private.writes_worship() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_worship() and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.level = 'leader' and a.area = 'worship'))
$$;

create function private.on_worship_team() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.writes_worship() or (private.can_use_worship() and (
    exists (select 1 from public.worship_parts where person_id = auth.uid())
    or exists (select 1 from public.worship_roster r join public.worship_services s on s.id = r.service_id
      where r.person_id = auth.uid() and s.sent_at is not null and s.cancelled_at is null and s.day >= private.today())))
$$;
revoke execute on function private.can_use_worship(), private.writes_worship(), private.on_worship_team() from public, anon, authenticated;
grant execute on function private.can_use_worship(), private.writes_worship(), private.on_worship_team() to authenticated;

-- worship_services: everyone once sent. Drafts and cancelled ones only by worship leaders and developers, who plan them.
-- Cancelled, never deleted, and a cancelled one stays that way.
grant select on public.worship_services to authenticated;
grant insert (id, starts_at, rehearsal_at) on public.worship_services to authenticated;
grant update (starts_at, rehearsal_at, cancelled_at) on public.worship_services to authenticated;
create policy "see sent services" on public.worship_services for select to authenticated
  using ((select private.writes_worship())
    or (sent_at is not null and cancelled_at is null and (select private.can_use_worship())));
create policy "worship leaders add services" on public.worship_services for insert to authenticated
  with check ((select private.writes_worship()));
create policy "worship leaders change services" on public.worship_services for update to authenticated
  using ((select private.writes_worship()) and cancelled_at is null)
  with check ((select private.writes_worship()));

-- worship_parts: your own, and all of them for worship leaders. Written only by set_worship_parts, below.
grant select on public.worship_parts to authenticated;
create policy "see your own parts" on public.worship_parts for select to authenticated
  using ((person_id = (select auth.uid()) and (select private.can_use_worship())) or (select private.writes_worship()));

-- worship_away: you mark your own days. Worship leaders see the ones to come.
grant select, delete on public.worship_away to authenticated;
grant insert (day) on public.worship_away to authenticated;
create policy "see your own days away" on public.worship_away for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_worship()));
create policy "worship leaders see days away" on public.worship_away for select to authenticated
  using (day >= private.today() and (select private.writes_worship()));
create policy "mark your own days away" on public.worship_away for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_use_worship())
    and day between private.today() and private.today() + 366);
create policy "take back your own days away" on public.worship_away for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_worship()));

-- worship_roster: your own places, and all of them for worship leaders. Everyone else reads worship_schedule, below,
-- which leaves out who cannot come. You answer only for yourself, only once it is sent, only before it starts.
grant select on public.worship_roster to authenticated;
grant update (coming) on public.worship_roster to authenticated;
create policy "worship leaders see the roster" on public.worship_roster for select to authenticated
  using ((select private.writes_worship()));
create policy "see your own places" on public.worship_roster for select to authenticated
  using (person_id = (select auth.uid()) and exists (select 1 from public.worship_services s
    where s.id = service_id and s.sent_at is not null and s.cancelled_at is null));
create policy "answer for yourself" on public.worship_roster for update to authenticated
  using (person_id = (select auth.uid()) and exists (select 1 from public.worship_services s
    where s.id = service_id and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now()))
  with check (person_id = (select auth.uid()));

-- worship_songs: follow their service. The inner select obeys the rules above. Written only by save_songs, below.
grant select on public.worship_songs to authenticated;
create policy "see songs for services you can see" on public.worship_songs for select to authenticated
  using (exists (select 1 from public.worship_services s where s.id = service_id));

-- Chord sheets: only the worship team opens them, and only worship leaders add them. Nobody replaces or deletes one,
-- because an earlier service may still use it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('chord-sheets', 'chord-sheets', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
create policy "the worship team opens chord sheets" on storage.objects for select to authenticated
  using (bucket_id = 'chord-sheets' and (select private.on_worship_team()));
create policy "worship leaders add chord sheets" on storage.objects for insert to authenticated
  with check (bucket_id = 'chord-sheets' and (select private.writes_worship()));

-- Once you can come after all, whoever you asked is no longer asked, even if you later say no again.
create function private.withdraw_ask() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.worship_swaps where service_id = new.service_id and part = new.part and not refused;
  return null;
end $$;
create trigger withdraw_ask after update of coming on public.worship_roster
  for each row when (new.coming is distinct from false) execute function private.withdraw_ask();

------------------------------------------------------------------------------
-- The schedule. This reads across cells, so it gives back only what everyone may know:
-- the name, picture and part of whoever is on a sent roster.
------------------------------------------------------------------------------
-- A place shows as empty when its person cannot come, except to them and to worship leaders.
-- "asked" is the places someone has asked you to take.
create function public.worship_schedule(p_from date, p_to date)
returns table (id uuid, starts_at timestamptz, rehearsal_at timestamptz, day date, sent boolean, team json, asked json)
language sql stable security definer set search_path = '' as $$
  select s.id, s.starts_at, s.rehearsal_at, s.day, s.sent_at is not null,
    (select coalesce(json_agg(json_build_object('part', r.part, 'id', p.id, 'name', p.name, 'avatar', p.avatar,
        'coming', case when p.id is not null then r.coming end) order by r.part), '[]')
      from public.worship_roster r left join public.profiles p on p.id = r.person_id and p.status = 'active'
        and (me.writes or p.id = auth.uid() or r.coming is distinct from false)
      where r.service_id = s.id),
    (select coalesce(json_agg(json_build_object('part', r.part, 'name', p.name, 'avatar', p.avatar) order by r.part), '[]')
      from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part
        join public.profiles p on p.id = r.person_id and p.status = 'active'
      where w.service_id = s.id and w.person_id = auth.uid() and not w.refused and r.coming = false
        and s.sent_at is not null and s.starts_at > now())
  from (select private.writes_worship() as writes, private.can_use_worship() as uses) me, public.worship_services s
  where s.day between p_from and p_to and s.cancelled_at is null and (me.writes or (me.uses and s.sent_at is not null))
  order by s.starts_at
$$;

------------------------------------------------------------------------------
-- Swapping
------------------------------------------------------------------------------
-- True when this is your place, you have said you cannot come, and there is still time.
create function private.needs_swap(p_service uuid, p_part public.worship_part) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_worship() and exists (
    select 1 from public.worship_roster r join public.worship_services s on s.id = r.service_id
    where r.service_id = p_service and r.part = p_part and r.person_id = auth.uid() and r.coming = false
      and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now())
$$;

-- Who else does this and is free. Only for the person who cannot come.
create function public.who_could_swap(p_service uuid, p_part public.worship_part)
returns table (id uuid, name text, avatar smallint, state text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, case w.refused when true then 'refused' when false then 'asked' else 'free' end
  from public.worship_parts a join public.profiles p on p.id = a.person_id
    join public.worship_services s on s.id = p_service
    left join private.worship_swaps w on w.service_id = p_service and w.part = p_part and w.person_id = p.id
  where private.needs_swap(p_service, p_part) and a.part = p_part and p.status = 'active' and p.id <> auth.uid()
    and not exists (select 1 from public.worship_away y where y.person_id = p.id and y.day = s.day)
    and not exists (select 1 from public.worship_roster r where r.service_id = p_service and r.person_id = p.id)
  order by p.name
$$;

-- Asking someone else takes back an ask that has no answer yet.
create function public.ask_to_swap(p_service uuid, p_part public.worship_part, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.worship_roster where service_id = p_service and part = p_part for update;
  if not exists (select 1 from public.who_could_swap(p_service, p_part) f where f.id = p_person and f.state <> 'refused') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from private.worship_swaps where service_id = p_service and part = p_part and not refused;
  insert into private.worship_swaps (service_id, part, person_id) values (p_service, p_part, p_person);
end $$;

create function public.answer_swap(p_service uuid, p_part public.worship_part, p_yes boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.worship_roster where service_id = p_service and part = p_part for update;
  if p_yes is null or not private.can_use_worship() or not exists (
    select 1 from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part
      join public.worship_services s on s.id = w.service_id
    where w.service_id = p_service and w.part = p_part and w.person_id = auth.uid() and not w.refused and r.coming = false
      and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_yes then
    -- Whoever gives the place up is not asked to take it back.
    delete from private.worship_swaps where service_id = p_service and part = p_part;
    insert into private.worship_swaps (service_id, part, person_id, refused)
      select service_id, part, person_id, true from public.worship_roster where service_id = p_service and part = p_part;
    update public.worship_roster set person_id = auth.uid(), coming = true where service_id = p_service and part = p_part;
    perform private.log('worship_swapped', auth.uid(), null,
      jsonb_build_object('part', p_part, 'day', (select day from public.worship_services where id = p_service)));
  else
    update private.worship_swaps set refused = true where service_id = p_service and part = p_part and person_id = auth.uid();
  end if;
end $$;

------------------------------------------------------------------------------
-- Planning, for worship leaders and developers
------------------------------------------------------------------------------
create function private.log_service() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- It starts by needing someone for every part.
    insert into public.worship_roster (service_id, part) select new.id, unnest(enum_range(null::public.worship_part));
    perform private.log('service_made', null, null, jsonb_build_object('day', new.day));
  elsif new.cancelled_at is not null then
    perform private.log('service_cancelled', null, null, jsonb_build_object('day', new.day));
  elsif new.sent_at is not null and old.sent_at is null then
    perform private.log('roster_sent', null, null, jsonb_build_object('day', new.day));
  elsif new.starts_at <> old.starts_at or new.rehearsal_at is distinct from old.rehearsal_at then
    if old.sent_at is not null and old.starts_at <= now() then
      raise exception 'This service has started' using errcode = '23514';
    end if;
    if new.day <> old.day then
      -- They answered for another day, so ask again.
      update public.worship_roster set coming = null where service_id = new.id;
      delete from private.worship_swaps where service_id = new.id;
    end if;
    if new.sent_at is not null then
      perform private.log('service_changed', null, null, jsonb_build_object('day', new.day));
    end if;
  end if;
  return null;
end $$;
create trigger log_service after insert or update on public.worship_services
  for each row execute function private.log_service();

-- Everyone's name and what they can do, for choosing who serves. Empty for anyone else.
create function public.worship_people()
returns table (id uuid, name text, avatar smallint, parts public.worship_part[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, array(select a.part from public.worship_parts a where a.person_id = p.id order by a.part)
  from public.profiles p where p.status = 'active' and private.writes_worship()
  order by p.name
$$;

create function public.set_worship_parts(p_person uuid, p_parts public.worship_part[]) returns void
language plpgsql security definer set search_path = '' as $$
declare changes int; more int;
begin
  if not private.writes_worship() or not exists (select 1 from public.profiles where id = p_person and status = 'active') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from public.worship_parts where person_id = p_person and part <> all (coalesce(p_parts, '{}'));
  get diagnostics changes = row_count;
  -- An ask they have not answered goes with it.
  delete from private.worship_swaps where person_id = p_person and not refused and part <> all (coalesce(p_parts, '{}'));
  insert into public.worship_parts (person_id, part) select p_person, unnest(p_parts) on conflict do nothing;
  get diagnostics more = row_count;
  if changes + more > 0 then
    perform private.log('worship_parts_changed', p_person);
  end if;
end $$;

-- Holds the service still, so two changes to it cannot run into each other.
create function private.service_to_write(p_service uuid) returns public.worship_services
language plpgsql security definer set search_path = '' as $$
declare service public.worship_services;
begin
  if not private.writes_worship() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into service from public.worship_services where id = p_service and cancelled_at is null for update;
  if service.id is null then raise exception 'No such service' using errcode = '42501'; end if;
  return service;
end $$;

-- p_changes holds only the parts that changed, so saving never undoes a swap made meanwhile:
-- someone's id, null when someone is still needed, or "none" when this service does without.
create function public.save_roster(p_service uuid, p_changes jsonb, p_send boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  service public.worship_services := private.service_to_write(p_service);
  change record;
begin
  if service.starts_at <= now() then raise exception 'This service has started' using errcode = '23514'; end if;
  for change in select key::public.worship_part as part, value as who from jsonb_each_text(p_changes) loop
    if change.who = 'none' then
      delete from public.worship_roster where service_id = p_service and part = change.part;
    else
      if change.who is not null and not exists (select 1 from public.worship_parts a join public.profiles p on p.id = a.person_id
        where a.person_id = change.who::uuid and a.part = change.part and p.status = 'active') then
        raise exception 'Not on the team' using errcode = '22023';
      end if;
      insert into public.worship_roster as r (service_id, part, person_id) values (p_service, change.part, change.who::uuid)
        on conflict (service_id, part) do update set person_id = excluded.person_id, coming = null
        where r.person_id is distinct from excluded.person_id;
      if found then delete from private.worship_swaps where service_id = p_service and part = change.part; end if;
    end if;
  end loop;
  if service.sent_at is not null and p_changes <> '{}' then
    perform private.log('roster_changed', null, null, jsonb_build_object('day', service.day));
  elsif service.sent_at is null and p_send then
    update public.worship_services set sent_at = now() where id = p_service;
  end if;
end $$;

-- The whole list at once, in order. p_before is the list the writer started from, so nobody's songs are lost
-- when two people change them. Saving the same list twice is fine.
create function public.save_songs(p_service uuid, p_songs jsonb, p_before jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  service public.worship_services := private.service_to_write(p_service);
  stored jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'title_zh', title_zh, 'song_key', song_key, 'chords', chords) order by position), '[]')
    into stored from public.worship_songs where service_id = p_service;
  if stored = p_songs then return; end if;
  if stored is distinct from p_before then raise exception 'Someone else changed the songs' using errcode = '22023'; end if;
  delete from public.worship_songs where service_id = p_service;
  insert into public.worship_songs (service_id, position, title, title_zh, song_key, chords)
    select p_service, n, song ->> 'title', song ->> 'title_zh', song ->> 'song_key', song ->> 'chords'
    from jsonb_array_elements(p_songs) with ordinality as s (song, n);
  if service.sent_at is not null then
    perform private.log('songs_changed', null, null, jsonb_build_object('day', service.day));
  end if;
end $$;

revoke execute on function private.needs_swap(uuid, public.worship_part), private.log_service(), private.withdraw_ask(), private.service_to_write(uuid) from public, anon, authenticated;
revoke execute on function public.worship_schedule(date, date), public.who_could_swap(uuid, public.worship_part),
  public.ask_to_swap(uuid, public.worship_part, uuid), public.answer_swap(uuid, public.worship_part, boolean),
  public.worship_people(), public.set_worship_parts(uuid, public.worship_part[]),
  public.save_roster(uuid, jsonb, boolean), public.save_songs(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.worship_schedule(date, date), public.who_could_swap(uuid, public.worship_part),
  public.ask_to_swap(uuid, public.worship_part, uuid), public.answer_swap(uuid, public.worship_part, boolean),
  public.worship_people(), public.set_worship_parts(uuid, public.worship_part[]),
  public.save_roster(uuid, jsonb, boolean), public.save_songs(uuid, jsonb, jsonb) to authenticated;
