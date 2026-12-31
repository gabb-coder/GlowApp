-- More than one person for a part of a service: two singers, two guitars, up to six.
-- Every row there is now is the first place of its part, and keeps its person and answer.

alter table private.worship_swaps drop constraint worship_swaps_service_id_part_fkey;
alter table private.worship_swaps drop constraint worship_swaps_pkey;
alter table public.worship_roster drop constraint worship_roster_pkey;

-- A place keeps its number when another one goes, so an ask about it always means the same place.
alter table public.worship_roster add column place smallint not null default 1 check (place between 1 and 6);
alter table public.worship_roster alter column place set statistics 0;
alter table public.worship_roster add primary key (service_id, part, place);
-- Someone can do two parts, never the same one twice.
create unique index once_in_a_part on public.worship_roster (service_id, part, person_id);

alter table private.worship_swaps add column place smallint not null default 1;
-- Had this place and gave it to someone else, which also counts as refused.
alter table private.worship_swaps add column gave_up boolean not null default false;
-- Older ones do not say which it was, so nobody who said no is asked again.
update private.worship_swaps set gave_up = true where refused;
alter table private.worship_swaps add primary key (service_id, part, place, person_id);
alter table private.worship_swaps add foreign key (service_id, part, place) references public.worship_roster (service_id, part, place) on delete cascade;
drop index private.one_ask_at_a_time;
create unique index one_ask_at_a_time on private.worship_swaps (service_id, part, place) where not refused;

------------------------------------------------------------------------------
-- As before, for each place on its own
------------------------------------------------------------------------------
create or replace function private.withdraw_ask() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.worship_swaps where service_id = new.service_id and part = new.part and place = new.place and not refused;
  return null;
end $$;

create or replace function public.worship_schedule(p_from date, p_to date)
returns table (id uuid, starts_at timestamptz, rehearsal_at timestamptz, day date, sent boolean, team json, asked json)
language sql stable security definer set search_path = '' as $$
  select s.id, s.starts_at, s.rehearsal_at, s.day, s.sent_at is not null,
    (select coalesce(json_agg(json_build_object('part', r.part, 'place', r.place, 'id', p.id, 'name', p.name, 'avatar', p.avatar, 'photo', p.photo,
        'coming', case when p.id is not null then r.coming end,
        -- Who gave this place up, for whoever plans.
        'gave_up', case when me.writes then (select json_agg(w.person_id) from private.worship_swaps w where w.service_id = s.id and w.part = r.part and w.place = r.place and w.gave_up) end) order by r.part, r.place), '[]')
      from public.worship_roster r left join public.profiles p on p.id = r.person_id and p.status = 'active'
        and (me.writes or p.id = auth.uid() or r.coming is distinct from false)
      where r.service_id = s.id),
    (select coalesce(json_agg(json_build_object('part', r.part, 'place', r.place, 'name', p.name, 'avatar', p.avatar, 'photo', p.photo) order by r.part, r.place), '[]')
      from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part and r.place = w.place
        join public.profiles p on p.id = r.person_id and p.status = 'active'
      where w.service_id = s.id and w.person_id = auth.uid() and not w.refused and r.coming = false
        and s.sent_at is not null and s.starts_at > now())
  from (select private.writes_worship() as writes, private.can_use_worship() as uses) me, public.worship_services s
  where s.day between p_from and p_to and s.cancelled_at is null and (me.writes or (me.uses and s.sent_at is not null))
  order by s.starts_at
$$;

-- You are in a part only once, so the part says which place is yours.
-- Whoever you have asked stays until they answer. Whoever has said no about another place in this part that is still
-- open, or gave one up, is not offered for yours.
create or replace function public.who_could_swap(p_service uuid, p_part public.worship_part)
returns table (id uuid, name text, avatar smallint, photo text, state text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, case w.refused when true then 'refused' when false then 'asked' else 'free' end
  from public.worship_roster mine join public.worship_services s on s.id = mine.service_id
    join public.worship_parts a on a.part = mine.part
    join public.profiles p on p.id = a.person_id
    left join private.worship_swaps w on w.service_id = mine.service_id and w.part = mine.part and w.place = mine.place and w.person_id = p.id
  where private.needs_swap(p_service, p_part) and mine.service_id = p_service and mine.part = p_part and mine.person_id = auth.uid()
    and p.status = 'active' and p.id <> auth.uid()
    and (w.refused = false or (
      not exists (select 1 from public.worship_away y where y.person_id = p.id and y.day = s.day)
      and not exists (select 1 from public.worship_roster r where r.service_id = p_service and r.person_id = p.id)
      and (w.refused or not exists (
        select 1 from private.worship_swaps n join public.worship_roster r on r.service_id = n.service_id and r.part = n.part and r.place = n.place
        where n.service_id = p_service and n.part = p_part and n.place <> mine.place and n.person_id = p.id and n.refused
          and (n.gave_up or r.person_id is null or r.coming = false)))))
  order by p.name
$$;

-- The service is held first, then the place, here and wherever a roster changes, so that two changes never wait for each other.
create or replace function public.ask_to_swap(p_service uuid, p_part public.worship_part, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare mine smallint;
begin
  perform 1 from public.worship_services where id = p_service for update;
  select place into mine from public.worship_roster where service_id = p_service and part = p_part and person_id = auth.uid() for update;
  if not exists (select 1 from public.who_could_swap(p_service, p_part) f where f.id = p_person and f.state <> 'refused') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from private.worship_swaps where service_id = p_service and part = p_part and place = mine and not refused;
  insert into private.worship_swaps (service_id, part, place, person_id) values (p_service, p_part, mine, p_person);
end $$;

-- Two people in the same part can ask the same person. The app before this one does not say whose place is meant,
-- which is clear as long as only one has asked.
drop function public.answer_swap(uuid, public.worship_part, boolean);
create function public.answer_swap(p_service uuid, p_part public.worship_part, p_yes boolean, p_place smallint default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.worship_services where id = p_service for update;
  if p_place is null then
    select case when count(*) = 1 then min(place) end into p_place from private.worship_swaps
      where service_id = p_service and part = p_part and person_id = auth.uid() and not refused;
  end if;
  perform 1 from public.worship_roster where service_id = p_service and part = p_part and place = p_place for update;
  if p_yes is null or not private.can_use_worship() or not exists (
    select 1 from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part and r.place = w.place
      join public.worship_services s on s.id = w.service_id
    where w.service_id = p_service and w.part = p_part and w.place = p_place and w.person_id = auth.uid() and not w.refused and r.coming = false
      and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_yes then
    -- Whoever gives the place up is not asked to take it back.
    delete from private.worship_swaps where service_id = p_service and part = p_part and place = p_place;
    insert into private.worship_swaps (service_id, part, place, person_id, refused, gave_up)
      select service_id, part, place, person_id, true, true from public.worship_roster where service_id = p_service and part = p_part and place = p_place;
    -- Nor are you asked for a second place in the part you now have.
    delete from private.worship_swaps where service_id = p_service and part = p_part and person_id = auth.uid() and not refused;
    update public.worship_roster set person_id = auth.uid(), coming = true where service_id = p_service and part = p_part and place = p_place;
    perform private.log('worship_swapped', auth.uid(), null,
      jsonb_build_object('part', p_part, 'day', (select day from public.worship_services where id = p_service)));
  else
    update private.worship_swaps set refused = true where service_id = p_service and part = p_part and place = p_place and person_id = auth.uid();
  end if;
end $$;

-- p_changes holds only the places that changed: [{part, place, was, who}]. "who" is someone's id, null when someone is
-- still needed, or "none" to take the place away. "was" is what the writer saw there, so that a swap or another leader's
-- change made meanwhile is never undone. A paused person's place shows as empty. Saving the same changes twice is fine.
-- The app before this one sends {part: who}, which is clear as long as the part has one place.
create or replace function public.save_roster(p_service uuid, p_changes jsonb, p_send boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  service public.worship_services := private.service_to_write(p_service);
  change record;
  there text;
  shown text;
begin
  if service.starts_at <= now() then raise exception 'This service has started' using errcode = '23514'; end if;
  perform 1 from public.worship_roster where service_id = p_service order by part, place for update;
  if jsonb_typeof(p_changes) = 'object' then
    if exists (select 1 from public.worship_roster where service_id = p_service and p_changes ? part::text group by part having count(*) > 1) then
      raise exception 'Someone else changed the roster' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('part', c.key, 'who', c.value, 'place',
        coalesce((select r.place from public.worship_roster r where r.service_id = p_service and r.part::text = c.key), 1))), '[]')
      into p_changes from jsonb_each(p_changes) c;
  end if;
  -- First every changed place is emptied, so that two people can trade places in one go.
  for change in select (c ->> 'part')::public.worship_part as part, (c ->> 'place')::smallint as place, c ->> 'who' as who, c ->> 'was' as was, c ? 'was' as saw
      from jsonb_array_elements(p_changes) c loop
    select r.person_id::text, p.id::text into there, shown from public.worship_roster r
      left join public.profiles p on p.id = r.person_id and p.status = 'active'
      where r.service_id = p_service and r.part = change.part and r.place = change.place;
    if not found then there := 'none'; shown := 'none'; end if;
    continue when there is not distinct from change.who;
    if change.saw and shown is distinct from change.was then
      raise exception 'Someone else changed the roster' using errcode = '22023';
    end if;
    if change.who <> 'none' and not exists (select 1 from public.worship_parts a join public.profiles p on p.id = a.person_id
      where a.person_id = change.who::uuid and a.part = change.part and p.status = 'active') then
      raise exception 'Not on the team' using errcode = '22023';
    end if;
    delete from private.worship_swaps where service_id = p_service and part = change.part and place = change.place;
    if change.who = 'none' then
      delete from public.worship_roster where service_id = p_service and part = change.part and place = change.place;
    else
      insert into public.worship_roster (service_id, part, place) values (p_service, change.part, change.place)
        on conflict (service_id, part, place) do update set person_id = null, coming = null;
    end if;
  end loop;
  update public.worship_roster r set person_id = (c ->> 'who')::uuid from jsonb_array_elements(p_changes) c
    where r.service_id = p_service and r.part::text = c ->> 'part' and r.place = (c ->> 'place')::smallint and r.person_id is null and c ->> 'who' <> 'none';
  -- Whoever is now in a part is no longer asked to take another place in it.
  delete from private.worship_swaps w using public.worship_roster r
    where w.service_id = p_service and r.service_id = p_service and r.part = w.part and r.person_id = w.person_id and not w.refused;
  if service.sent_at is not null and p_changes <> '[]' then
    perform private.log('roster_changed', null, null, jsonb_build_object('day', service.day));
  elsif service.sent_at is null and p_send then
    update public.worship_services set sent_at = now() where id = p_service;
  end if;
end $$;

-- As before, but someone who asks you to swap is the one in the place you were asked about.
create or replace function private.shown_photo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists (select 1 from public.profiles p where p.photo = p_name and (
    -- Worship leaders choose from everyone.
    (p.status = 'active' and private.writes_worship())
    -- On a sent roster, for everyone. "I can't" is not shown.
    or (p.status = 'active' and private.can_use_worship() and (
      exists (select 1 from public.worship_roster r join public.worship_services s on s.id = r.service_id
        where r.person_id = p.id and r.coming is distinct from false and s.sent_at is not null and s.cancelled_at is null)
      -- Someone who asked you to take their part.
      or exists (select 1 from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part and r.place = w.place
          join public.worship_services s on s.id = r.service_id
        where w.person_id = auth.uid() and not w.refused and r.person_id = p.id and r.coming = false
          and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now())
      -- Someone who could take yours.
      or exists (select 1 from public.worship_roster r cross join lateral public.who_could_swap(r.service_id, r.part) w
        where r.person_id = auth.uid() and r.coming = false and w.id = p.id)))
    or (private.leads_camp() and exists (select 1 from public.event_signups where person_id = p.id))
    -- Someone who came to a cell you lead, and has moved since.
    or exists (select 1 from public.attendance a join public.cell_meetings m on m.id = a.meeting_id
      where a.person_id = p.id and private.takes_attendance(m.cell_id))
    or (private.is_pastor() and p.id in (select id from public.follow_up_list()))
    -- Never for a request without a name.
    or exists (select 1 from public.prayer_requests r
      where r.person_id = p.id and not r.is_anonymous and private.sees_prayer(r.id))))
$$;

revoke execute on function public.answer_swap(uuid, public.worship_part, boolean, smallint) from public, anon, authenticated;
grant execute on function public.answer_swap(uuid, public.worship_part, boolean, smallint) to authenticated;
-- A table read by named columns gives nothing of a new one until it is named too.
grant select (place) on public.worship_roster to authenticated;
