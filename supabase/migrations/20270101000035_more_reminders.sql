-- More to be told about: a quiz that closes tomorrow, a new sermon, attendance not taken, a fee not paid, news about a prayer,
-- and today's reading, for whoever asks for that one.

alter table private.notice_choices drop constraint notice_choices_not_wanted_check;
alter table private.notice_choices add constraint notice_choices_not_wanted_check
  check (not_wanted <@ array['cell', 'worship', 'announcements', 'events', 'quiz', 'sermons', 'prayer']);
-- What nobody is told about unless they ask for it.
alter table private.notice_choices add column wanted text[] not null default '{}' check (wanted <@ array['reading']);

create or replace function private.may_be_told(p_person uuid, p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_person and p.status = 'active'
    and (p.level = 'developer' or (private.feature_on('notifications') and (p_topic = 'test' or private.feature_on(
      case p_topic when 'cell' then 'cell_groups' when 'worship' then 'worship_schedule' when 'events' then 'events_and_camp'
        when 'sermons' then 'sermon_notes' when 'prayer' then 'prayer_wall' when 'reading' then 'reading_plan' else p_topic end))
      and (p_topic <> 'prayer' or private.feature_on('prayer_updates'))))
    and not exists (select 1 from private.notice_choices c where c.person_id = p.id and p_topic = any (c.not_wanted))
    and (p_topic <> 'reading' or exists (select 1 from private.notice_choices c where c.person_id = p.id and p_topic = any (c.wanted))))
$$;

create or replace function public.my_notices(p_endpoint text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_notices();
  return json_build_object('key', (select public_key from private.push_key),
    'on', exists (select 1 from private.phones where endpoint = p_endpoint and person_id = auth.uid()),
    'not_wanted', coalesce((select not_wanted from private.notice_choices where person_id = auth.uid()), '{}'),
    'wanted', coalesce((select wanted from private.notice_choices where person_id = auth.uid()), '{}'));
end $$;

-- The app before this one does not send what is wanted, which then stays as it is.
drop function public.choose_notices(text[]);
create function public.choose_notices(p_not_wanted text[], p_wanted text[] default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_notices();
  insert into private.notice_choices as c (person_id, not_wanted, wanted)
    values (auth.uid(), array(select distinct unnest(p_not_wanted)), array(select distinct unnest(p_wanted)))
    on conflict (person_id) do update set not_wanted = excluded.not_wanted, wanted = case when p_wanted is null then c.wanted else excluded.wanted end;
end $$;

------------------------------------------------------------------------------
-- What happens in the app
------------------------------------------------------------------------------
create function private.tell_sermon() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- An old sermon written up later is not news.
  if new.day >= private.today() - 14 then
    perform private.notify(array(select id from public.profiles where status = 'active'), 'sermons', 'sermon', new.id, 'sermon ' || new.id, '{}', now() + interval '1 day');
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_sermon after insert on public.sermons for each row when (new.published_at is not null) execute function private.tell_sermon();
create trigger tell_sermon_published after update of published_at on public.sermons
  for each row when (old.published_at is null and new.published_at is not null) execute function private.tell_sermon();

-- To those who prayed, whom nobody sees. At most once a day for each request, counted only when someone was told.
create function private.tell_prayer_news() returns trigger
language plpgsql security definer set search_path = '' as $$
declare this text := 'prayer_news ' || new.request_id || private.today();
begin
  perform 1 from public.prayer_requests where id = new.request_id and news_told_on is distinct from private.today() for no key update;
  if found then
    perform private.notify(array(select person_id from public.prayers where request_id = new.request_id),
      'prayer', 'prayer_news', new.request_id, this, jsonb_build_object('at', new.created_at), now() + interval '1 day');
    update public.prayer_requests set news_told_on = private.today() where id = new.request_id and exists (select 1 from private.notices where key = this);
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_prayer_news after insert on public.prayer_updates for each row execute function private.tell_prayer_news();

-- Taken back before anyone was told: then nobody is, and the next news is told.
create function private.untell_prayer_news() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.notices n where n.kind = 'prayer_news' and n.about = old.request_id and n.taken_at is null and not private.notice_stands(n);
  if found then
    -- Someone may be taking down the whole request just now, and waiting for this. Then it no longer matters.
    perform 1 from public.prayer_requests where id = old.request_id for no key update skip locked;
    if found then update public.prayer_requests set news_told_on = null where id = old.request_id; end if;
  end if;
  return null;
exception when others then
  raise warning 'Not taken back: %', sqlerrm;
  return null;
end $$;
create trigger untell_prayer_news after delete on public.prayer_updates for each row execute function private.untell_prayer_news();

create function private.tell_prayer_answered() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Marked by mistake and taken back before anyone was told.
  if new.answer is null then
    delete from private.notices where kind = 'prayer_answered' and about = new.id and taken_at is null;
    if found then update public.prayer_requests set answer_told = false where id = new.id; end if;
    return null;
  end if;
  perform private.notify(array(select person_id from public.prayers where request_id = new.id),
    'prayer', 'prayer_answered', new.id, 'prayer_answered ' || new.id, '{}', now() + interval '1 day');
  update public.prayer_requests set answer_told = true where id = new.id and exists (select 1 from private.notices where key = 'prayer_answered ' || new.id);
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_prayer_answered after update of answer on public.prayer_requests
  for each row when ((new.answer is null and old.answer is not null) or (new.answer is not null and old.answer is null and not new.answer_told)) execute function private.tell_prayer_answered();

-- Everyone who owes the fee, with one tap, once a day for each event.
-- Gives back how many of them were told and how many cannot be, never who, so the leader knows whether to write to them as well.
create function public.remind_to_pay(p_event uuid) returns json
language plpgsql security definer set search_path = '' as $$
declare
  people uuid[];
  told int;
begin
  if not private.leads_camp() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.events where id = p_event for no key update;
  people := array(select s.person_id from public.event_signups s where s.event_id = p_event and s.person_id <> auth.uid() and private.owes_fee(s));
  if cardinality(people) = 0 then raise exception 'Nobody to remind' using errcode = '22023', hint = 'nobody'; end if;
  if exists (select 1 from private.pay_reminders where event_id = p_event and private.day_of(sent_at) = private.today()) then
    raise exception 'Reminded today already' using errcode = '22023', hint = 'today';
  end if;
  insert into private.pay_reminders (event_id) values (p_event) on conflict (event_id) do update set sent_at = now();
  perform private.notify(people, 'events', 'pay_reminder', p_event, 'pay_reminder ' || p_event || private.today(), '{}',
    least((select starts_at from public.events where id = p_event), now() + interval '2 days'));
  -- At night they wait until morning, which is too late for one that starts before then.
  select count(*) into told from private.notices where key = 'pay_reminder ' || p_event || private.today() and person_id = any (people) and send_at < until;
  perform private.log_event('event_pay_reminder', p_event);
  return json_build_object('told', told, 'others', cardinality(people) - told);
end $$;

------------------------------------------------------------------------------
-- Each evening
------------------------------------------------------------------------------
create function private.in_cell_or_leads(p_person uuid, p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_person and p.status = 'active' and (p.cell_id = p_cell
    or (p.level = 'leader' and exists (select 1 from public.leader_areas a where a.person_id = p.id and a.area = 'cell' and a.cell_id = p_cell))))
$$;

-- Whether this is the plan's reading for today, for this person, and they have not ticked it.
create function private.has_to_read(p_person uuid, p_plan uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reading_plans p join public.reading_plan_days d on d.plan_id = p.id and p.starts_on + d.n - 1 = private.today()
    where p.id = p_plan and p.ended_at is null
      and (p.cell_id is null or (private.in_cell_or_leads(p_person, p.cell_id)
        and (private.feature_on('cell_groups') or exists (select 1 from public.profiles where id = p_person and level = 'developer'))))
      and not exists (select 1 from public.plan_reads r where r.plan_id = p.id and r.n = d.n and r.person_id = p_person))
$$;

create function private.quiz_left(p_quiz uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.quizzes where id = p_quiz and opened_at is not null and closes_at > now())
    and (select count(*) from public.quiz_answers a join public.quiz_questions n on n.id = a.question_id where n.quiz_id = p_quiz and a.person_id = p_person) < 10
$$;

create function private.attendance_left(m public.cell_meetings) returns boolean
language sql stable security definer set search_path = '' as $$
  select m.cancelled_at is null and m.starts_at < now() and private.feature_on('attendance_and_follow_up')
    and not exists (select 1 from public.attendance_lists where meeting_id = m.id)
$$;

-- 6 pm: a quiz that closes tomorrow, for whoever has not finished it, and yesterday's cell, for a leader who has not taken attendance.
create function private.remind_quiz_and_attendance() returns void
language sql security definer set search_path = '' as $$
  -- One that closes at midnight closes at the end of the day before. One that opened today has just been told.
  select private.notify(array(select p.id from public.profiles p where p.status = 'active' and private.quiz_left(q.id, p.id)),
    'quiz', 'quiz_closing', q.id, 'quiz_closing ' || q.id || q.closes_at, jsonb_build_object('at', q.closes_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.quizzes q where private.day_of(q.closes_at - interval '1 second') = private.today() + 1 and private.day_of(q.opened_at) < private.today();
  select private.notify(array(select a.person_id from public.leader_areas a where a.area = 'cell' and a.cell_id = m.cell_id),
    'cell', 'attendance_left', m.id, 'attendance_left ' || m.id, jsonb_build_object('at', m.starts_at), now() + interval '1 day')
  from public.cell_meetings m where private.attendance_left(m) and private.day_of(m.starts_at) = private.today() - 1;
$$;

-- 8 pm: today's reading, once, also for someone with two plans.
create function private.remind_to_read() returns void
language sql security definer set search_path = '' as $$
  select private.notify(array(select c.person_id from private.notice_choices c where 'reading' = any (c.wanted) and private.has_to_read(c.person_id, p.id)),
    'reading', 'reading', p.id, 'reading ' || private.today(), '{}', (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from (select id from public.reading_plans where ended_at is null and private.today() between starts_on and ends_on order by cell_id is null, id) p;
$$;

select cron.schedule('remind about quizzes and attendance', '2 10 * * *', 'select private.remind_quiz_and_attendance()');
select cron.schedule('remind to read', '0 12 * * *', 'select private.remind_to_read()');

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
    when n.kind = 'attendance_left' then exists (select 1 from public.cell_meetings m join public.leader_areas a on a.area = 'cell' and a.cell_id = m.cell_id
      join public.profiles p on p.id = a.person_id and p.level = 'leader' where m.id = n.about and p.id = n.person_id and private.attendance_left(m))
    when n.kind = 'quiz_closing' then private.quiz_left(n.about, n.person_id)
      and exists (select 1 from public.quizzes where id = n.about and closes_at = (n.details ->> 'at')::timestamptz)
    when n.kind = 'sermon' then exists (select 1 from public.sermons where id = n.about and published_at is not null)
    when n.kind = 'reading' then private.has_to_read(n.person_id, n.about)
    -- Still someone who prayed, and still on a wall they can see.
    when n.topic = 'prayer' then exists (select 1 from public.prayers y join public.prayer_requests r on r.id = y.request_id
      join public.profiles who on who.id = r.person_id and who.status = 'active' join public.profiles p on p.id = y.person_id
      where y.request_id = n.about and y.person_id = n.person_id and coalesce(r.answered_at, r.created_at) > now() - interval '30 days'
        and (r.for_everyone or p.level = 'developer' or (private.feature_on('cell_groups') and private.in_cell_or_leads(p.id, r.cell_id)))
        and case n.kind when 'prayer_answered' then r.answer is not null else exists (select 1 from public.prayer_updates u where u.request_id = r.id and u.created_at >= (n.details ->> 'at')::timestamptz) end)
    when n.kind = 'quiz_open' then exists (select 1 from public.quizzes where id = n.about and closes_at > now())
    when n.kind in ('event_tomorrow', 'event_moved', 'event_cancelled', 'paid', 'receipt_again', 'place', 'pay_reminder') then exists (select 1 from public.events e
      join public.event_signups s on s.event_id = e.id and s.person_id = n.person_id
      where e.id = n.about and (e.cancelled_at is not null) = (n.kind = 'event_cancelled')
        and (n.kind not in ('event_tomorrow', 'event_moved') or e.starts_at = (n.details ->> 'at')::timestamptz)
        and (n.kind not in ('event_tomorrow', 'place') or s.waiting_since is null)
        and (n.kind <> 'paid' or s.paid_at is not null) and (n.kind <> 'receipt_again' or s.receipt_refused)
        and (n.kind <> 'pay_reminder' or private.owes_fee(s)))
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
    when n.topic = 'sermons' then (select jsonb_build_object('title', title, 'title_zh', title_zh) from public.sermons where id = n.about)
    when n.topic = 'reading' then (select jsonb_build_object('title', title, 'title_zh', title_zh) from public.reading_plans where id = n.about)
    when n.topic = 'worship' then (select jsonb_build_object('at', s.starts_at, 'answered',
        not exists (select 1 from public.worship_roster r where r.service_id = s.id and r.person_id = n.person_id and r.coming is null))
      from public.worship_services s where s.id = n.about) end, '{}')
$$;

revoke execute on function private.tell_sermon(), private.tell_prayer_news(), private.untell_prayer_news(), private.tell_prayer_answered(), private.in_cell_or_leads(uuid, uuid), private.has_to_read(uuid, uuid),
  private.quiz_left(uuid, uuid), private.attendance_left(public.cell_meetings), private.remind_quiz_and_attendance(), private.remind_to_read(),
  public.choose_notices(text[], text[]), public.remind_to_pay(uuid) from public, anon, authenticated;
grant execute on function public.choose_notices(text[], text[]), public.remind_to_pay(uuid) to authenticated;
