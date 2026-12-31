-- Phone notifications: which phones, what each person wants to hear about, and what is waiting to be sent.
-- Nothing here can be read through the app. A small program in supabase/functions/push does the sending.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- A phone belongs to one sign-in, so signing out, a new password or being removed also stops its notifications.
create table private.phones (
  -- Only the push services of Google, Apple, Mozilla and Microsoft, so nobody can have the server call another address.
  endpoint text primary key check (length(endpoint) <= 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|jmt17\.google\.com|web\.push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[!-~]+$'),
  person_id uuid not null references public.profiles (id) on delete cascade,
  session_id uuid not null references auth.sessions (id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  added_at timestamptz not null default now()
);
create index on private.phones (person_id);
create index on private.phones (session_id);

-- What someone does not want to hear about. No row means they want everything.
create table private.notice_choices (
  person_id uuid primary key references public.profiles (id) on delete cascade,
  not_wanted text[] not null check (not_wanted <@ array['cell', 'worship', 'announcements', 'events', 'quiz'])
);

create table private.notices (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.profiles (id) on delete cascade,
  topic text not null,
  kind text not null,
  -- The meeting, service, event, quiz or post it is about.
  about uuid,
  details jsonb not null default '{}',
  -- The same thing is never waiting twice for one person.
  key text not null,
  send_at timestamptz not null,
  until timestamptz not null,
  tries smallint not null default 0,
  taken_at timestamptz,
  unique (person_id, key)
);
create index on private.notices (send_at);

-- The half of the signing key that every phone is given. The other half is in the vault.
create table private.push_key (one boolean primary key default true check (one), public_key text not null);

alter table private.phones enable row level security;
alter table private.notice_choices enable row level security;
alter table private.notices enable row level security;
alter table private.push_key enable row level security;

-- What the sending program must know to be let in. Made here, so nobody has ever seen it.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'push_door');

------------------------------------------------------------------------------
-- Who may be told what
------------------------------------------------------------------------------
create function private.may_be_told(p_person uuid, p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_person and p.status = 'active'
    and (p.level = 'developer' or (private.feature_on('notifications') and (p_topic = 'test' or private.feature_on(
      case p_topic when 'cell' then 'cell_groups' when 'worship' then 'worship_schedule' when 'events' then 'events_and_camp' else p_topic end))))
    and not exists (select 1 from private.notice_choices c where c.person_id = p.id and p_topic = any (c.not_wanted)))
$$;

-- Nothing arrives between 10 pm and 7:30 am. It waits for the morning.
create function private.waking(p_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select case when t.at::time >= '22:00' then (t.at::date + 1 + time '07:30') at time zone 'Asia/Kuala_Lumpur'
    when t.at::time < '07:30' then (t.at::date + time '07:30') at time zone 'Asia/Kuala_Lumpur' else p_at end
  from (select p_at at time zone 'Asia/Kuala_Lumpur' as at) t
$$;

-- Never to whoever made the change, and only to people with a phone that wants it.
-- Someone who is being removed, paused or moved at this very moment is passed over, not waited for: they may be waiting for this.
create function private.notify(p_people uuid[], p_topic text, p_kind text, p_about uuid, p_key text, p_details jsonb, p_until timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into private.notices (person_id, topic, kind, about, key, details, send_at, until)
    select who, p_topic, p_kind, p_about, p_key, p_details, private.waking(now()), p_until
    from (select id as who from public.profiles where id = any (p_people) order by id for key share skip locked) p
    where who is distinct from auth.uid() and p_until > now() and private.may_be_told(who, p_topic)
      and exists (select 1 from private.phones where person_id = who)
  on conflict (person_id, key) do nothing
$$;

create function private.people_in(p_cell uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select array(select id from public.profiles where cell_id = p_cell and status = 'active')
$$;

------------------------------------------------------------------------------
-- For yourself
------------------------------------------------------------------------------
create function private.require_notices() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_active();
  if not private.feature_on('notifications') and not private.is_developer() then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

create function public.my_notices(p_endpoint text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_notices();
  return json_build_object('key', (select public_key from private.push_key),
    'on', exists (select 1 from private.phones where endpoint = p_endpoint and person_id = auth.uid()),
    'not_wanted', coalesce((select not_wanted from private.notice_choices where person_id = auth.uid()), '{}'));
end $$;

-- A phone someone else used before now belongs to you. Ten phones at most: the oldest makes room.
create function public.save_phone(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_notices();
  insert into private.phones as p (endpoint, person_id, session_id, p256dh, auth)
    values (p_endpoint, auth.uid(), (auth.jwt() ->> 'session_id')::uuid, p_p256dh, p_auth)
    on conflict (endpoint) do update set person_id = excluded.person_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth,
      added_at = case when p.person_id = excluded.person_id then p.added_at else now() end;
  delete from private.phones where endpoint in (select endpoint from private.phones where person_id = auth.uid() order by added_at desc, endpoint offset 10);
end $$;

create function public.forget_phone(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from private.phones where endpoint = p_endpoint and person_id = auth.uid()
$$;

create function public.choose_notices(p_not_wanted text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_notices();
  insert into private.notice_choices (person_id, not_wanted) values (auth.uid(), array(select distinct unnest(p_not_wanted)))
    on conflict (person_id) do update set not_wanted = excluded.not_wanted;
end $$;

-- Asked for just now, so it does not wait for the morning.
create function public.test_notice() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_notices();
  insert into private.notices (person_id, topic, kind, key, send_at, until) values (auth.uid(), 'test', 'test', 'test', now(), now() + interval '10 minutes')
    on conflict (person_id, key) do nothing;
end $$;

------------------------------------------------------------------------------
-- What happens in the app
------------------------------------------------------------------------------
-- Telling people must never stop the change itself, so each of these gives up quietly.
create function private.tell_meeting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.cancelled_at is null and old.starts_at > now() then
    if new.cancelled_at is not null then
      perform private.notify(private.people_in(new.cell_id), 'cell', 'meeting_cancelled', new.id, 'meeting_cancelled ' || new.id,
        jsonb_build_object('at', old.starts_at), old.starts_at);
    elsif new.starts_at <> old.starts_at then
      perform private.notify(private.people_in(new.cell_id), 'cell', 'meeting_moved', new.id, 'meeting_moved ' || new.id || new.starts_at,
        jsonb_build_object('at', new.starts_at), least(new.starts_at, old.starts_at));
    end if;
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_meeting after update on public.cell_meetings for each row execute function private.tell_meeting();

create function private.tell_quiz() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(array(select id from public.profiles where status = 'active'), 'quiz', 'quiz_open', new.id, 'quiz_open ' || new.id,
    jsonb_build_object('book', new.book, 'chapter', new.chapter), least(new.closes_at, now() + interval '2 days'));
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_quiz after update on public.quizzes for each row when (old.opened_at is null and new.opened_at is not null) execute function private.tell_quiz();

create function private.tell_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  going uuid[] := array(select person_id from public.event_signups where event_id = new.id);
begin
  if old.starts_at <= now() or old.cancelled_at is not null then return null; end if;
  if new.cancelled_at is not null then
    perform private.notify(going, 'events', 'event_cancelled', new.id, 'event_cancelled ' || new.id, '{}', old.starts_at);
  elsif new.starts_at <> old.starts_at then
    perform private.notify(going, 'events', 'event_moved', new.id, 'event_moved ' || new.id || new.starts_at,
      jsonb_build_object('at', new.starts_at), least(new.starts_at, old.starts_at));
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_event after update on public.events for each row execute function private.tell_event();

create function private.tell_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.paid_at is not null and old.paid_at is null then
    perform private.notify(array[new.person_id], 'events', 'paid', new.event_id, 'paid ' || new.event_id, '{}', now() + interval '2 days');
  elsif new.receipt_refused and not old.receipt_refused then
    perform private.notify(array[new.person_id], 'events', 'receipt_again', new.event_id, 'receipt_again ' || new.event_id, '{}', now() + interval '2 days');
  end if;
  return null;
exception when others then
  raise warning 'Not told: %', sqlerrm;
  return null;
end $$;
create trigger tell_payment after update of paid_at, receipt_refused on public.event_signups for each row execute function private.tell_payment();

------------------------------------------------------------------------------
-- Reminders, at 6 pm the day before. The next migration adds services.
------------------------------------------------------------------------------
create function private.remind_cells_and_events() returns void
language sql security definer set search_path = '' as $$
  select private.notify(array(select p from unnest(private.people_in(m.cell_id)) p
      where not exists (select 1 from public.meeting_replies r where r.meeting_id = m.id and r.person_id = p and r.answer = 'not_this_week')),
    'cell', 'meeting_tomorrow', m.id, 'meeting_tomorrow ' || m.id || m.starts_at, jsonb_build_object('at', m.starts_at), m.starts_at)
  from public.cell_meetings m where m.cancelled_at is null and (m.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
  select private.notify(array(select s.person_id from public.event_signups s where s.event_id = e.id and private.event_parent(s) in ('none', 'approved')),
    'events', 'event_tomorrow', e.id, 'event_tomorrow ' || e.id || e.starts_at, jsonb_build_object('at', e.starts_at), e.starts_at)
  from public.events e where e.opened_at is not null and e.cancelled_at is null and (e.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
$$;

------------------------------------------------------------------------------
-- For the sending program only
------------------------------------------------------------------------------
create function private.check_door(p_door text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_door is null or not exists (select 1 from vault.decrypted_secrets where name = 'push_door' and decrypted_secret = p_door) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;

-- Whether it still holds by the time it is sent. Each part of the app adds its own.
create function private.notice_stands(n private.notices) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when n.kind in ('meeting_tomorrow', 'meeting_moved', 'meeting_cancelled') then exists (select 1 from public.cell_meetings m
      join public.profiles p on p.id = n.person_id and p.cell_id = m.cell_id
      where m.id = n.about and (m.cancelled_at is not null) = (n.kind = 'meeting_cancelled')
        and (n.kind = 'meeting_cancelled' or m.starts_at = (n.details ->> 'at')::timestamptz)
        and not exists (select 1 from public.meeting_replies r where n.kind = 'meeting_tomorrow' and r.meeting_id = m.id and r.person_id = n.person_id and r.answer = 'not_this_week'))
    when n.kind = 'quiz_open' then exists (select 1 from public.quizzes where id = n.about and closes_at > now())
    when n.kind in ('event_tomorrow', 'event_moved', 'event_cancelled', 'paid', 'receipt_again') then exists (select 1 from public.events e
      join public.event_signups s on s.event_id = e.id and s.person_id = n.person_id
      where e.id = n.about and (e.cancelled_at is not null) = (n.kind = 'event_cancelled')
        and (n.kind not in ('event_tomorrow', 'event_moved') or e.starts_at = (n.details ->> 'at')::timestamptz)
        and (n.kind <> 'paid' or s.paid_at is not null) and (n.kind <> 'receipt_again' or s.receipt_refused))
    else n.kind = 'test' end
$$;

-- What each message says beyond its kind, read fresh so a corrected title is the one people see.
create function private.notice_facts(n private.notices) returns jsonb
language sql stable security definer set search_path = '' as $$
  select n.details || case
    when n.topic = 'cell' then (select jsonb_build_object('cell', c.name, 'cell_zh', c.name_zh, 'answered',
        exists (select 1 from public.meeting_replies r where r.meeting_id = n.about and r.person_id = n.person_id))
      from public.cell_meetings m join public.cells c on c.id = m.cell_id where m.id = n.about)
    when n.topic = 'events' then (select jsonb_build_object('title', title, 'title_zh', title_zh) from public.events where id = n.about)
    else '{}' end
$$;

create function public.take_notices(p_door text) returns json
language plpgsql security definer set search_path = '' as $$
declare picked bigint[];
begin
  perform private.check_door(p_door);
  -- Without a signing key nothing can be sent yet, so nothing is handed out.
  if not exists (select 1 from private.push_key) then return '{"key": null, "notices": []}'; end if;
  delete from private.notices n where n.until <= now() or (n.send_at <= now() and (n.tries >= 3 or not private.may_be_told(n.person_id, n.topic)
    or not private.notice_stands(n) or not exists (select 1 from private.phones where person_id = n.person_id)));
  -- A second try, or what waited while the sender was away, does not come at night either.
  update private.notices set send_at = private.waking(now()) where kind <> 'test' and send_at <= now() and private.waking(now()) > now();
  with due as (select id from private.notices where send_at <= now() and (taken_at is null or taken_at < now() - interval '5 minutes')
      order by send_at, id limit 40 for update skip locked),
    taken as (update private.notices n set taken_at = now(), tries = tries + 1 from due where n.id = due.id returning n.id)
    select array_agg(id) into picked from taken;
  return json_build_object('key', (select decrypted_secret::json from vault.decrypted_secrets where name = 'push_key'),
    'notices', (select coalesce(json_agg(json_build_object('id', n.id, 'kind', n.kind, 'about', n.about, 'language', p.language, 'facts', private.notice_facts(n),
        'phones', (select json_agg(json_build_object('endpoint', f.endpoint, 'p256dh', f.p256dh, 'auth', f.auth)) from private.phones f where f.person_id = n.person_id))), '[]')
      from private.notices n join public.profiles p on p.id = n.person_id where n.id = any (picked)));
end $$;

-- p_done: reached a phone. p_gone: phones that have switched notifications off. Anything else is tried again.
create function public.settle_notices(p_door text, p_done bigint[], p_gone text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_door(p_door);
  delete from private.notices where id = any (p_done);
  delete from private.phones where endpoint = any (p_gone);
end $$;

-- The program makes the signing key the first time it runs. Never replaced: every phone would stop hearing from us.
create function public.keep_push_key(p_door text, p_key json, p_public text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_door(p_door);
  insert into private.push_key (public_key) values (p_public) on conflict do nothing;
  if found then perform vault.create_secret(p_key::text, 'push_key'); end if;
end $$;

-- Calls the program when something is waiting. Its address is put in the vault by hand on the live site, so nothing is sent from anywhere else.
create function private.wake_sender() returns void
language plpgsql security definer set search_path = '' as $$
declare address text := (select decrypted_secret from vault.decrypted_secrets where name = 'push_address');
begin
  if address is null or (exists (select 1 from private.push_key)
    and not exists (select 1 from private.notices where send_at <= now() and (taken_at is null or taken_at < now() - interval '5 minutes'))) then return; end if;
  perform net.http_post(url := address, body := '{}'::jsonb, timeout_milliseconds := 50000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-door', (select decrypted_secret from vault.decrypted_secrets where name = 'push_door')));
end $$;

select cron.schedule('send notifications', '* * * * *', 'select private.wake_sender()');
select cron.schedule('remind about tomorrow', '0 10 * * *', 'select private.remind_cells_and_events()');
-- The scheduler writes a line for every run and never clears them.
select cron.schedule('tidy the schedule', '10 19 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);

revoke execute on function private.may_be_told(uuid, text), private.waking(timestamptz), private.notify(uuid[], text, text, uuid, text, jsonb, timestamptz),
  private.people_in(uuid), private.require_notices(), private.tell_meeting(), private.tell_quiz(), private.tell_event(), private.tell_payment(),
  private.remind_cells_and_events(), private.check_door(text), private.notice_stands(private.notices), private.notice_facts(private.notices),
  private.wake_sender() from public, anon, authenticated;
revoke execute on function public.my_notices(text), public.save_phone(text, text, text), public.forget_phone(text), public.choose_notices(text[]), public.test_notice(),
  public.take_notices(text), public.settle_notices(text, bigint[], text[]), public.keep_push_key(text, json, text) from public, anon, authenticated;
grant execute on function public.my_notices(text), public.save_phone(text, text, text), public.forget_phone(text), public.choose_notices(text[]), public.test_notice() to authenticated;
grant execute on function public.take_notices(text), public.settle_notices(text, bigint[], text[]), public.keep_push_key(text, json, text) to service_role;
