-- A number of places for an event, and a waiting list once they are gone.

-- Empty when there is no limit.
alter table public.events add column places int check (places between 1 and 1000);
-- waiting_since: empty for someone who has a place. Otherwise when they joined the line, which is also their turn in it.
-- place_given_at: when someone got a place from the line, so the app can tell them.
alter table public.event_signups add column waiting_since timestamptz, add column place_given_at timestamptz;
alter table public.events alter column places set statistics 0;
alter table public.event_signups alter column waiting_since set statistics 0, alter column place_given_at set statistics 0;
-- Whether someone has a place is never theirs to write. They can read it on their own sign-up, as before.
grant insert (places), update (places) on public.events to authenticated;

------------------------------------------------------------------------------
-- Who gets a place. The event's row is held first each time, so two people cannot both take the last one.
-- Always in the same order, so two changes never wait for each other: the person, then the event, then a sign-up.
------------------------------------------------------------------------------
-- A parent's no gives the place up. Someone paused keeps theirs, and a camp leader decides.
create function private.places_taken(p_event uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.event_signups
  where event_id = p_event and waiting_since is null and parent_answer is distinct from false
$$;

create function private.take_place() returns trigger
language plpgsql security definer set search_path = '' as $$
declare most int;
begin
  perform 1 from public.profiles where id = new.person_id for key share;
  select places into most from public.events where id = new.event_id for no key update;
  new.place_given_at := null;
  -- The clock is read once the row is held, so the line is in the order people got to it.
  new.waiting_since := case when private.places_taken(new.event_id) >= most then clock_timestamp() end;
  return new;
end $$;
create trigger take_place before insert on public.event_signups
  for each row execute function private.take_place();

-- Gives every free place to whoever is first in line, until the event starts. Someone paused or locked is passed over, and keeps their turn.
create function private.fill_places(p_event uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.events;
  next_one uuid;
begin
  select * into e from public.events where id = p_event for no key update;
  if e.id is null or e.cancelled_at is not null or e.starts_at <= now() then return; end if;
  while e.places is null or private.places_taken(p_event) < e.places loop
    select s.person_id into next_one from public.event_signups s join public.profiles p on p.id = s.person_id
      where s.event_id = p_event and s.waiting_since is not null and s.parent_answer is distinct from false and p.status = 'active'
      order by s.waiting_since, s.person_id limit 1;
    exit when next_one is null;
    update public.event_signups set waiting_since = null, place_given_at = now() where event_id = p_event and person_id = next_one;
    -- Nobody chose this person, so the log has no name for who did it.
    insert into public.activity_log (action, person_id, details) values ('event_place_got', next_one, jsonb_build_object('event', e.title, 'event_zh', e.title_zh));
    next_one := null;
  end loop;
end $$;

-- Leaving holds the sign-up before any rule about the row can run, so the event is held here, before that.
-- A delete doesn't say which event it is about yet, so this holds each one that can still change: links about photos work until 60 days after the end. There are only a few.
create function private.hold_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.events where ends_at > now() - interval '60 days' order by id for no key update;
  return null;
end $$;
create trigger hold_events before delete on public.event_signups
  for each statement execute function private.hold_events();

create function private.place_freed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.fill_places(case when tg_op = 'DELETE' then old.event_id else new.event_id end);
  return null;
end $$;
create trigger place_freed after delete on public.event_signups
  for each row execute function private.place_freed();
create trigger place_given_up after update of parent_answer on public.event_signups
  for each row when (new.parent_answer = false and old.parent_answer is distinct from false) execute function private.place_freed();

create function private.more_places() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.fill_places(new.id);
  return null;
end $$;
create trigger more_places after update of places on public.events
  for each row when (new.places is distinct from old.places) execute function private.more_places();

-- Someone let back in may have been passed over while a place was free.
create function private.back_in_line() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.fill_places(event_id) from (select event_id from public.event_signups where person_id = new.id and waiting_since is not null order by event_id) s;
  return null;
end $$;
create trigger back_in_line after update of status on public.profiles
  for each row when (new.status = 'active' and old.status <> 'active') execute function private.back_in_line();

-- How many places are left, for whoever can see the event, and your own turn in line, not counting anyone who is passed over. Never how many are waiting, or who.
create function public.event_places()
returns table (event_id uuid, places int, places_left int, in_line int)
language sql stable security definer set search_path = '' as $$
  select e.id, e.places, greatest(e.places - private.places_taken(e.id), 0),
    case when m.person_id is not null then (select count(*)::int from public.event_signups a join public.profiles p on p.id = a.person_id and p.status = 'active'
      where a.event_id = e.id and a.waiting_since is not null and a.parent_answer is distinct from false
        and (a.waiting_since, a.person_id) <= (m.waiting_since, m.person_id)) end
  from public.events e left join public.event_signups m on m.event_id = e.id and m.person_id = auth.uid() and m.waiting_since is not null
  where e.places is not null and private.can_use_events()
    and (private.leads_camp() or (e.opened_at is not null and (e.cancelled_at is null or private.signed_up(e.id))))
$$;

-- Out of turn: they go to the front of the line, so they get a free place now, or else the next one. True if they have it.
-- It never makes a place. Not for yourself, as with payments.
create function public.give_place(p_event uuid, p_person uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_camp_leader();
  perform 1 from public.events where id = p_event for no key update;
  if p_person = auth.uid() or not private.event_ahead(p_event) or not exists (
      select 1 from public.event_signups s join public.profiles p on p.id = s.person_id
      where s.event_id = p_event and s.person_id = p_person and s.waiting_since is not null and p.status = 'active') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set waiting_since = (select min(waiting_since) from public.event_signups where event_id = p_event) - interval '1 millisecond'
    where event_id = p_event and person_id = p_person;
  perform private.log_event('event_place_given', p_event, p_person);
  perform private.fill_places(p_event);
  return (select waiting_since is null from public.event_signups where event_id = p_event and person_id = p_person);
end $$;

------------------------------------------------------------------------------
-- Nothing is asked of someone who is still waiting: no receipt, no payment, and no parent. The rest is as before.
------------------------------------------------------------------------------
create or replace function private.may_add_receipt(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events()
    and p_name ~ ('^' || auth.uid() || '/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$')
    and exists (select 1 from public.event_signups s join public.events e on e.id = s.event_id
      where s.person_id = auth.uid() and s.waiting_since is null and s.paid_at is null and e.fee_sen is not null and e.cancelled_at is null)
    and (select count(*) from storage.objects where bucket_id = 'receipts' and name like auth.uid() || '/%' and not private.receipt_in_use(name)) < 10
$$;

create or replace function public.send_receipt(p_event uuid, p_file text) returns void
language plpgsql security definer set search_path = '' as $$
declare mine public.event_signups;
begin
  select * into mine from public.event_signups where event_id = p_event and person_id = auth.uid() for update;
  if mine.person_id is null or not private.can_use_events() or mine.paid_at is not null or mine.waiting_since is not null
    or private.event_parent(mine) not in ('none', 'approved')
    or not exists (select 1 from public.events where id = p_event and fee_sen is not null and opened_at is not null and cancelled_at is null)
    or not coalesce(p_file like auth.uid() || '/%', false)
    or not exists (select 1 from storage.objects where bucket_id = 'receipts' and name = p_file) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set receipt = p_file, receipt_at = now(), receipt_refused = false
    where event_id = p_event and person_id = auth.uid();
end $$;

create or replace function public.check_payment(p_event uuid, p_person uuid, p_receipt text, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  theirs public.event_signups;
  fee int := (select fee_sen from public.events where id = p_event);
begin
  perform private.require_camp_leader();
  select * into theirs from public.event_signups where event_id = p_event and person_id = p_person for update;
  if theirs.person_id is null or p_person = auth.uid() or fee is null or theirs.waiting_since is not null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if theirs.receipt is distinct from p_receipt then
    raise exception 'The receipt has changed' using errcode = '22023';
  end if;
  if p_answer = 'paid' and theirs.paid_at is null then
    update public.event_signups set paid_at = now(), paid_sen = fee, receipt_refused = false where event_id = p_event and person_id = p_person;
    perform private.log_event('event_paid', p_event, p_person);
  elsif p_answer = 'unpaid' and theirs.paid_at is not null then
    update public.event_signups set paid_at = null, paid_sen = null where event_id = p_event and person_id = p_person;
    perform private.log_event('event_unpaid', p_event, p_person);
  elsif p_answer = 'again' and theirs.paid_at is null and theirs.receipt is not null then
    update public.event_signups set receipt = null, receipt_at = null, receipt_refused = true where event_id = p_event and person_id = p_person;
    perform private.log_event('event_receipt_refused', p_event, p_person);
  end if;
end $$;

-- After a no the place is gone, so asking that parent again needs a free one.
create or replace function public.create_event_link(p_event uuid, p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := encode(extensions.gen_random_bytes(32), 'hex');
  most int;
  theirs public.event_signups;
begin
  perform private.require_camp_leader();
  perform 1 from public.profiles where id in (auth.uid(), p_person) order by id for key share;
  select places into most from public.events where id = p_event for no key update;
  select * into theirs from public.event_signups where event_id = p_event and person_id = p_person for update;
  if theirs.person_id is null or p_person = auth.uid() or not private.event_ahead(p_event) or theirs.waiting_since is not null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if theirs.parent_answer = false and not private.is_developer() then
    raise exception 'The parent said no. Only a developer can ask again' using errcode = '42501';
  end if;
  if private.event_parent(theirs) not in ('waiting', 'declined') then
    raise exception 'Nobody is waiting here' using errcode = '22023';
  end if;
  if theirs.parent_answer = false and private.places_taken(p_event) >= most then
    raise exception 'It is full' using errcode = '22023', hint = 'full';
  end if;
  update public.event_signups set parent_answer = null, parent_name = null, parent_consent = null, parent_answered_at = null
    where event_id = p_event and person_id = p_person;
  delete from private.event_links where event_id = p_event and person_id = p_person;
  insert into private.event_links (token_hash, event_id, person_id, made_by, expires_at)
    values (extensions.digest(token, 'sha256'), p_event, p_person, auth.uid(), now() + interval '7 days');
  perform private.log_event('event_link_made', p_event, p_person);
  return token;
end $$;

-- A parent's phone shows only once there is something to ask them.
create or replace function public.event_people(p_event uuid)
returns table (id uuid, name text, avatar smallint, photo text, active boolean, cell_name text, cell_name_zh text, signed_at timestamptz, food text,
  parent text, parent_name text, parent_answered_at timestamptz, parent_phone text,
  receipt text, receipt_at timestamptz, receipt_refused boolean, paid_at timestamptz, paid_sen int,
  link_made_at timestamptz, link_works boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, p.status = 'active', c.name, c.name_zh, s.signed_at, s.food,
    a.parent, s.parent_name, s.parent_answered_at,
    case when a.parent <> 'none' and s.waiting_since is null and e.ends_at > now() then (select parent_phone from public.parent_approvals where person_id = p.id) end,
    s.receipt, s.receipt_at, s.receipt_refused, s.paid_at, s.paid_sen,
    l.expires_at - interval '7 days', l.token_hash is not null and private.event_link_is_good(l)
  from public.event_signups s join public.events e on e.id = s.event_id join public.profiles p on p.id = s.person_id
    left join public.cells c on c.id = p.cell_id
    left join private.event_links l on l.event_id = s.event_id and l.person_id = s.person_id
    cross join lateral (select private.event_parent(s) as parent) a
  where s.event_id = p_event and private.leads_camp()
  order by p.name
$$;

revoke execute on function private.places_taken(uuid), private.take_place(), private.fill_places(uuid), private.hold_events(), private.place_freed(), private.more_places(), private.back_in_line(),
  public.event_places(), public.give_place(uuid, uuid) from public, anon, authenticated;
grant execute on function public.event_places(), public.give_place(uuid, uuid) to authenticated;
-- A table read by named columns gives nothing of a new one until it is named too.
grant select (places) on public.events to authenticated;
grant select (waiting_since, place_given_at) on public.event_signups to authenticated;
