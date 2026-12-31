-- Notifications for announcements, the worship roster, and a place from a waiting list. And the nightly clearing of medical details.

------------------------------------------------------------------------------
-- What happens in the app
------------------------------------------------------------------------------
create function private.tell_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(case when new.cell_id is null then array(select id from public.profiles where status = 'active') else private.people_in(new.cell_id) end,
    'announcements', 'news', new.id, 'news ' || new.id, '{}', now() + interval '1 day');
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_news after insert on public.announcements for each row execute function private.tell_news();

create function private.tell_service() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  team uuid[] := array(select person_id from public.worship_roster where service_id = new.id and person_id is not null and coming is distinct from false);
begin
  if new.sent_at is null or old.cancelled_at is not null or old.starts_at <= now() then return null; end if;
  if new.cancelled_at is not null then
    perform private.notify(team, 'worship', 'service_cancelled', new.id, 'service_cancelled ' || new.id, '{}', old.starts_at);
  elsif old.sent_at is null then
    perform private.notify(team, 'worship', 'serving_ask', new.id, 'serving_ask ' || new.id, '{}', new.starts_at);
  elsif new.starts_at <> old.starts_at then
    perform private.notify(team, 'worship', 'service_moved', new.id, 'service_moved ' || new.id || new.starts_at,
      jsonb_build_object('at', new.starts_at), least(new.starts_at, old.starts_at));
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_service after update on public.worship_services for each row execute function private.tell_service();

-- A place in a roster that is already out has someone else in it now.
create function private.tell_roster() returns trigger
language plpgsql security definer set search_path = '' as $$
declare service public.worship_services;
begin
  select * into service from public.worship_services where id = new.service_id and sent_at is not null and cancelled_at is null and starts_at > now();
  if service.id is null then return null; end if;
  if new.coming and new.person_id = auth.uid() then
    -- They said yes to a swap, so whoever asked can stop worrying.
    perform private.notify(array[old.person_id], 'worship', 'swap_taken', service.id, 'swap_taken ' || service.id || new.part, '{}', service.starts_at);
  else
    perform private.notify(array[new.person_id], 'worship', 'serving_ask', service.id, 'serving_ask ' || service.id, '{}', service.starts_at);
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_roster after update of person_id on public.worship_roster
  for each row when (new.person_id is not null and new.person_id is distinct from old.person_id) execute function private.tell_roster();

create function private.tell_swap() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  starts timestamptz := (select starts_at from public.worship_services where id = new.service_id);
begin
  if new.refused then
    perform private.notify(array(select person_id from public.worship_roster where service_id = new.service_id and part = new.part and place = new.place and coming = false),
      'worship', 'swap_refused', new.service_id, 'swap_refused ' || new.service_id || new.part || new.person_id, '{}', starts);
  else
    perform private.notify(array[new.person_id], 'worship', 'swap_asked', new.service_id, 'swap_asked ' || new.service_id || new.part || new.place, '{}', starts);
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_swap after insert on private.worship_swaps for each row when (not new.refused) execute function private.tell_swap();
create trigger tell_swap_refused after update of refused on private.worship_swaps for each row when (new.refused and not old.refused) execute function private.tell_swap();

create function private.tell_place() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array[new.person_id], 'events', 'place', new.event_id, 'place ' || new.event_id, '{}', (select starts_at from public.events where id = new.event_id));
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_place after update of place_given_at on public.event_signups
  for each row when (new.place_given_at is not null and new.place_given_at is distinct from old.place_given_at) execute function private.tell_place();

------------------------------------------------------------------------------
-- Reminders the day before
------------------------------------------------------------------------------
create function private.remind_services() returns void
language sql security definer set search_path = '' as $$
  select private.notify(array(select person_id from public.worship_roster r where r.service_id = s.id and person_id is not null and coming is distinct from false),
    'worship', 'serving_tomorrow', s.id, 'serving_tomorrow ' || s.id || s.starts_at, jsonb_build_object('at', s.starts_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.worship_services s where s.sent_at is not null and s.cancelled_at is null and s.day = private.today() + 1
$$;
select cron.schedule('remind who serves tomorrow', '1 10 * * *', 'select private.remind_services()');

-- As before, but not someone who is still waiting for a place.
create or replace function private.remind_cells_and_events() returns void
language sql security definer set search_path = '' as $$
  select private.notify(array(select p from unnest(private.people_in(m.cell_id)) p
      where not exists (select 1 from public.meeting_replies r where r.meeting_id = m.id and r.person_id = p and r.answer = 'not_this_week')),
    'cell', 'meeting_tomorrow', m.id, 'meeting_tomorrow ' || m.id || m.starts_at, jsonb_build_object('at', m.starts_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.cell_meetings m where m.cancelled_at is null and (m.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
  select private.notify(array(select s.person_id from public.event_signups s where s.event_id = e.id and s.waiting_since is null and private.event_parent(s) in ('none', 'approved')),
    'events', 'event_tomorrow', e.id, 'event_tomorrow ' || e.id || e.starts_at, jsonb_build_object('at', e.starts_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.events e where e.opened_at is not null and e.cancelled_at is null and (e.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
$$;

------------------------------------------------------------------------------
-- Whether each still holds, and what it says
------------------------------------------------------------------------------
create or replace function private.notice_stands(n private.notices) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when n.kind in ('meeting_tomorrow', 'meeting_moved', 'meeting_cancelled') then exists (select 1 from public.cell_meetings m
      join public.profiles p on p.id = n.person_id and p.cell_id = m.cell_id
      where m.id = n.about and (m.cancelled_at is not null) = (n.kind = 'meeting_cancelled')
        and (n.kind = 'meeting_cancelled' or m.starts_at = (n.details ->> 'at')::timestamptz)
        and not exists (select 1 from public.meeting_replies r where n.kind = 'meeting_tomorrow' and r.meeting_id = m.id and r.person_id = n.person_id and r.answer = 'not_this_week'))
    when n.kind = 'quiz_open' then exists (select 1 from public.quizzes where id = n.about and closes_at > now())
    when n.kind in ('event_tomorrow', 'event_moved', 'event_cancelled', 'paid', 'receipt_again', 'place') then exists (select 1 from public.events e
      join public.event_signups s on s.event_id = e.id and s.person_id = n.person_id
      where e.id = n.about and (e.cancelled_at is not null) = (n.kind = 'event_cancelled')
        and (n.kind not in ('event_tomorrow', 'event_moved') or e.starts_at = (n.details ->> 'at')::timestamptz)
        and (n.kind not in ('event_tomorrow', 'place') or s.waiting_since is null)
        and (n.kind <> 'paid' or s.paid_at is not null) and (n.kind <> 'receipt_again' or s.receipt_refused))
    -- For everyone, or for the cell they are in now.
    when n.kind = 'news' then exists (select 1 from public.announcements a join public.profiles p on p.id = n.person_id
      where a.id = n.about and a.shown_until >= private.today() and (a.cell_id is null or (a.cell_id = p.cell_id and (p.level = 'developer' or private.feature_on('cell_groups')))))
    when n.kind = 'swap_asked' then exists (select 1 from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part and r.place = w.place
      join public.worship_services s on s.id = w.service_id
      where w.service_id = n.about and w.person_id = n.person_id and not w.refused and r.coming = false and s.sent_at is not null and s.cancelled_at is null)
    when n.kind in ('swap_taken', 'service_cancelled') then exists (select 1 from public.worship_services
      where id = n.about and (cancelled_at is not null) = (n.kind = 'service_cancelled'))
      -- Not if the same part is theirs again.
      and not exists (select 1 from public.worship_roster r where r.service_id = n.about and r.person_id = n.person_id and n.key = 'swap_taken ' || r.service_id || r.part)
    when n.topic = 'worship' then exists (select 1 from public.worship_roster r join public.worship_services s on s.id = r.service_id
      where s.id = n.about and r.person_id = n.person_id and s.sent_at is not null and s.cancelled_at is null
        and (n.kind not in ('serving_tomorrow', 'service_moved') or s.starts_at = (n.details ->> 'at')::timestamptz)
        and case n.kind when 'serving_ask' then r.coming is null when 'swap_refused' then r.coming = false
          and not exists (select 1 from private.worship_swaps w where w.service_id = r.service_id and w.part = r.part and w.place = r.place and not w.refused)
          else r.coming is distinct from false end)
    else n.kind = 'test' end
$$;

create or replace function private.notice_facts(n private.notices) returns jsonb
language sql stable security definer set search_path = '' as $$
  select n.details || coalesce(case
    when n.topic = 'cell' then (select jsonb_build_object('cell', c.name, 'cell_zh', c.name_zh, 'answered',
        exists (select 1 from public.meeting_replies r where r.meeting_id = n.about and r.person_id = n.person_id))
      from public.cell_meetings m join public.cells c on c.id = m.cell_id where m.id = n.about)
    when n.topic = 'events' then (select jsonb_build_object('title', title, 'title_zh', title_zh) from public.events where id = n.about)
    when n.topic = 'announcements' then (select jsonb_build_object('title', a.title, 'title_zh', a.title_zh, 'cell', c.name, 'cell_zh', c.name_zh)
      from public.announcements a left join public.cells c on c.id = a.cell_id where a.id = n.about)
    when n.topic = 'worship' then (select jsonb_build_object('at', s.starts_at, 'answered',
        not exists (select 1 from public.worship_roster r where r.service_id = s.id and r.person_id = n.person_id and r.coming is null))
      from public.worship_services s where s.id = n.about) end, '{}')
$$;

-- Medical details are promised to be gone a week after the camp. Clearing them must not wait for someone to open the app.
select cron.schedule('clear camp medical details', '30 18 * * *', 'select private.clear_camp_medical()'); -- before the nightly backup

revoke execute on function private.tell_news(), private.tell_service(), private.tell_roster(), private.tell_swap(), private.tell_place(), private.remind_services()
  from public, anon, authenticated;
