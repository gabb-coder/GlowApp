-- The owner has taken parent approval out of the app. Everyone who joins with an invite code is let in at once, whatever their age,
-- signs up for camps and events themself, and says themself whether they may be in photos.

------------------------------------------------------------------------------
-- Accounts
------------------------------------------------------------------------------
drop trigger keep_under_18s_locked on public.profiles;
drop trigger now_under_18 on public.person_details;
-- Anyone still waiting is let in. If a parent said no, the account stays closed until a developer opens it.
update public.profiles p set status = case when exists (select 1 from public.parent_approvals a where a.person_id = p.id and a.answer = 'declined')
  then 'paused' else 'active' end::public.account_status where status = 'waiting_for_parent';
alter table public.profiles alter column status set default 'active';
-- The old word stays in the list of states, because one cannot be taken out, but nobody can have it.
alter table public.profiles add check (status <> 'waiting_for_parent');

drop policy "leaders see their cell" on public.profiles;
create policy "leaders see their cell" on public.profiles for select to authenticated
  using (private.leads_cell(cell_id) and (select private.feature_on('cell_groups')));

-- The year of birth is still asked. The owner has to be an adult, and the app asks someone younger to fill in medical details with a parent.
drop function public.join_with_invite(text, text, int, text, text, text);
create function public.join_with_invite(p_code text, p_name text, p_birth_year int, p_language text, p_consent_version text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_email text;
  invite public.invite_codes;
begin
  select email into my_email from auth.users where id = me and email_confirmed_at is not null;
  if my_email is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_birth_year is null or p_birth_year not between 1900 and extract(year from now()) then
    raise exception 'Check the year of birth' using errcode = '22023';
  end if;
  if coalesce(btrim(p_consent_version), '') = '' then
    raise exception 'Agree to the privacy notice first' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  if exists (select 1 from public.profiles where id = me) then
    return 'already_joined';
  end if;
  if not private.guess_noted('invite', p_code) then
    raise exception 'Note the code first' using errcode = '42501';
  end if;

  select * into invite from public.invite_codes
    where private.tidy_code(code) = private.tidy_code(p_code) and stopped_at is null and expires_at > now() and uses < max_uses
    for update;
  if not found then
    return 'bad_code';
  end if;
  if invite.for_owner and private.may_be_under_18(p_birth_year) then
    raise exception 'Check the year of birth: the owner has to be an adult' using errcode = '22023';
  end if;
  update public.invite_codes set uses = uses + 1 where id = invite.id;
  delete from private.guesses where user_id = me;

  insert into public.profiles (id, name, language, avatar, level, status, cell_id)
  values (me, btrim(p_name), p_language, 1 + floor(random() * 12)::int,
    case when invite.for_owner then 'developer' else 'member' end::public.account_level,
    'active', invite.cell_id);
  insert into public.person_details (person_id, email, birth_year, consent_version)
  values (me, my_email, p_birth_year, p_consent_version);
  perform private.log('joined', me, invite.cell_id, jsonb_build_object('invite', invite.id));
  -- The table holds one row, so a second owner is refused and nothing above is kept.
  if invite.for_owner then
    insert into public.owner (person_id) values (me);
    perform private.log('owner_set', me);
  end if;
  return 'joined';
end $$;

create or replace function public.set_paused(p_person uuid, p_paused boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare who public.profiles;
begin
  select * into who from public.profiles where id = p_person for update;
  perform private.require_can_change(p_person);
  if who.id is null or p_paused is null then
    raise exception 'No such person' using errcode = '22023';
  end if;
  if p_paused = (who.status = 'paused') then return; end if;
  update public.profiles set status = case when p_paused then 'paused' else 'active' end::public.account_status
    where id = p_person;
  perform private.log(case when p_paused then 'paused' else 'unpaused' end, p_person);
  if p_paused then
    perform private.stop_codes_known_to(p_person);
  end if;
end $$;

create or replace function private.on_the_list(m cell_meetings) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
    where p.cell_id = m.cell_id and p.status = 'active' and private.day_of(p.created_at) <= private.day_of(m.starts_at)
      and coalesce((select l.details->>'from' is not distinct from m.cell_id::text from public.activity_log l
        where l.person_id = p.id and l.action = 'moved_cell'
          and private.day_of(l.at) > private.day_of(m.starts_at) order by l.at, l.id limit 1), true)
      and coalesce((select l.action <> 'unpaused' from public.activity_log l
        where l.person_id = p.id and l.action in ('unpaused', 'paused')
          and private.day_of(l.at) > private.day_of(m.starts_at) order by l.at, l.id limit 1), true)
  union
  select person_id from public.attendance where meeting_id = m.id
$$;

create or replace function public.attendance_trends() returns table (cell_id uuid, name text, name_zh text, meetings jsonb, joined jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.name_zh,
    (select coalesce(jsonb_agg(jsonb_build_object('day', private.day_of(m.starts_at), 'here', n.here, 'total', n.total, 'visitors', cardinality(l.visitors))
        order by m.starts_at), '[]')
      from public.cell_meetings m join public.attendance_lists l on l.meeting_id = m.id
        cross join lateral (select count(*) filter (where a.here) as here, count(*) as total from public.attendance a where a.meeting_id = m.id) n
      where m.cell_id = c.id and m.cancelled_at is null and private.day_of(m.starts_at) between private.today() - 182 and private.today()),
    (with came as (
        select min(private.day_of(g.at)) as day from public.activity_log g join public.profiles p on p.id = g.person_id
          where g.cell_id = c.id and g.action in ('joined', 'moved_cell') and private.day_of(g.at) >= months.oldest
          group by g.person_id)
      select coalesce(jsonb_agg(jsonb_build_object('month', s.first::date, 'people', (
          select count(*) from came where came.day >= s.first and came.day < s.first + interval '1 month')) order by s.first), '[]')
      from generate_series(months.oldest, private.today()::timestamp, interval '1 month') as s(first)
      where s.first + interval '1 month' > c.created_at at time zone 'Asia/Kuala_Lumpur')
  from public.cells c cross join (select date_trunc('month', private.today()::timestamp) - interval '5 months' as oldest) months
  where private.sees_trends(c.id)
  order by c.name
$$;

create or replace function public.my_reading_plans() returns json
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
      select count(*) >= 3 as enough from public.profiles f where f.id <> auth.uid()
        and (p.cell_id is null or f.cell_id = p.cell_id or exists (
          select 1 from public.leader_areas l where l.person_id = f.id and f.level = 'leader' and l.area = 'cell' and l.cell_id = p.cell_id))) a
    where private.plan_is_up(p) and private.sees_plan(p.id)), '[]'::json))
$$;

------------------------------------------------------------------------------
-- Camps and events
------------------------------------------------------------------------------
drop trigger place_given_up on public.event_signups;
drop trigger medical_not_needed on public.event_signups;
drop trigger forget_photo_ok on public.event_signups;
drop policy "take back your own sign-up" on public.event_signups;
drop policy "camp leaders remove sign-ups" on public.event_signups;
-- Once money has moved, a camp leader has to do it.
create policy "take back your own sign-up" on public.event_signups for delete to authenticated
  using (person_id = (select auth.uid()) and private.event_ahead(event_id) and receipt is null and paid_at is null);
create policy "camp leaders remove sign-ups" on public.event_signups for delete to authenticated
  using ((select private.leads_camp()));

create or replace function private.places_taken(p_event uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.event_signups
  where event_id = p_event and waiting_since is null
$$;

create or replace function private.goes_to(p_event uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_signups
    where event_id = p_event and person_id = p_person and waiting_since is null)
$$;

create or replace function private.fill_places(p_event uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.events;
  next_one uuid;
begin
  select * into e from public.events where id = p_event for no key update;
  if e.id is null or e.cancelled_at is not null or e.starts_at <= now() then return; end if;
  while e.places is null or private.places_taken(p_event) < e.places loop
    select s.person_id into next_one from public.event_signups s join public.profiles p on p.id = s.person_id
      where s.event_id = p_event and s.waiting_since is not null and p.status = 'active'
      order by s.waiting_since, s.person_id limit 1;
    exit when next_one is null;
    update public.event_signups set waiting_since = null, place_given_at = now() where event_id = p_event and person_id = next_one;
    -- Nobody chose this person, so the log has no name for who did it.
    insert into public.activity_log (action, person_id, details) values ('event_place_got', next_one, jsonb_build_object('event', e.title, 'event_zh', e.title_zh));
    next_one := null;
  end loop;
end $$;

create or replace function public.event_places() returns table (event_id uuid, places integer, places_left integer, in_line integer)
language sql stable security definer set search_path = '' as $$
  select e.id, e.places, greatest(e.places - private.places_taken(e.id), 0),
    case when m.person_id is not null then (select count(*)::int from public.event_signups a join public.profiles p on p.id = a.person_id and p.status = 'active'
      where a.event_id = e.id and a.waiting_since is not null
        and (a.waiting_since, a.person_id) <= (m.waiting_since, m.person_id)) end
  from public.events e left join public.event_signups m on m.event_id = e.id and m.person_id = auth.uid() and m.waiting_since is not null
  where e.places is not null and private.can_use_events()
    and (private.leads_camp() or (e.opened_at is not null and (e.cancelled_at is null or private.signed_up(e.id))))
$$;

create or replace function private.log_event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_event('event_made', new.id);
    return null;
  end if;
  if new.cancelled_at is not null then
    perform private.log_event('event_cancelled', new.id);
  elsif new.opened_at is not null and old.opened_at is null then
    perform private.log_event('event_opened', new.id);
  elsif new.opened_at is not null and (new.pay_to, new.fee_sen) is distinct from (old.pay_to, old.fee_sen) then
    -- Kept apart from other changes, because this is where the money goes.
    perform private.log_event('event_pay_changed', new.id);
  elsif new.opened_at is not null and new is distinct from old then
    perform private.log_event('event_changed', new.id);
  end if;
  return null;
end $$;

create or replace function public.send_receipt(p_event uuid, p_file text) returns void
language plpgsql security definer set search_path = '' as $$
declare mine public.event_signups;
begin
  select * into mine from public.event_signups where event_id = p_event and person_id = auth.uid() for update;
  if mine.person_id is null or not private.can_use_events() or mine.paid_at is not null or mine.waiting_since is not null
    or not exists (select 1 from public.events where id = p_event and fee_sen is not null and opened_at is not null and cancelled_at is null)
    or not coalesce(p_file like auth.uid() || '/%', false)
    or not exists (select 1 from storage.objects where bucket_id = 'receipts' and name = p_file) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set receipt = p_file, receipt_at = now(), receipt_refused = false
    where event_id = p_event and person_id = auth.uid();
end $$;

drop function public.event_people(uuid);
create function public.event_people(p_event uuid) returns table (id uuid, name text, avatar smallint, photo text, active boolean, cell_name text, cell_name_zh text, signed_at timestamptz, food text, receipt text, receipt_at timestamptz, receipt_refused boolean, paid_at timestamptz, paid_sen integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, p.status = 'active', c.name, c.name_zh, s.signed_at, s.food,
    s.receipt, s.receipt_at, s.receipt_refused, s.paid_at, s.paid_sen
  from public.event_signups s join public.profiles p on p.id = s.person_id
    left join public.cells c on c.id = p.cell_id
  where s.event_id = p_event and private.leads_camp()
  order by p.name
$$;

create or replace function private.remind_cells_and_events() returns void
language sql security definer set search_path = '' as $$
  select private.notify(array(select p from unnest(private.people_in(m.cell_id)) p
      where not exists (select 1 from public.meeting_replies r where r.meeting_id = m.id and r.person_id = p and r.answer = 'not_this_week')),
    'cell', 'meeting_tomorrow', m.id, 'meeting_tomorrow ' || m.id || m.starts_at, jsonb_build_object('at', m.starts_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.cell_meetings m where m.cancelled_at is null and (m.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
  select private.notify(array(select s.person_id from public.event_signups s where s.event_id = e.id and s.waiting_since is null),
    'events', 'event_tomorrow', e.id, 'event_tomorrow ' || e.id || e.starts_at, jsonb_build_object('at', e.starts_at), (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur')
  from public.events e where e.opened_at is not null and e.cancelled_at is null and (e.starts_at at time zone 'Asia/Kuala_Lumpur')::date = private.today() + 1;
$$;

create or replace function private.sees_album(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_album() and (private.leads_camp() or exists (select 1 from public.event_signups s
    where s.event_id = p_event and s.person_id = auth.uid() and s.waiting_since is null))
$$;

-- Everyone answers for themself, and can change it at any time.
create or replace function public.set_photo_ok(p_event uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_ok is null or not private.can_use_album() or not private.signed_up(p_event) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set photo_ok = p_ok where event_id = p_event and person_id = auth.uid();
end $$;

------------------------------------------------------------------------------
-- What is no longer needed
------------------------------------------------------------------------------
create or replace function private.not_backed_up() returns text[]
language sql immutable set search_path = '' as $$
  select array['public.camp_medical', 'private.backups', 'private.phones', 'private.notices', 'private.push_key', 'private.guesses', 'private.password_links']
$$;

drop function public.create_parent_link(uuid), public.change_parent_phone(uuid, text), public.parent_links(), public.mark_under_18(uuid, int, text),
  public.read_parent_link(text), public.answer_parent_link(text, boolean, text, text),
  public.create_event_link(uuid, uuid), public.create_photo_link(uuid, uuid), public.read_event_link(text),
  public.answer_event_link(text, boolean, text, text, boolean), public.answer_photo_link(text, boolean),
  private.link_is_good(private.parent_links), private.event_link_is_good(private.event_links), private.require_can_help_join(uuid),
  private.keep_under_18s_locked(), private.needs_parent(uuid), private.now_under_18(), private.forget_photo_ok(), private.event_parent(public.event_signups);
drop table private.parent_links, private.event_links, public.parent_approvals;
alter table public.event_signups drop column parent_answer, drop column parent_name, drop column parent_consent, drop column parent_answered_at;
alter table public.events drop column needs_parent;

revoke execute on function public.join_with_invite(text, text, int, text, text), public.event_people(uuid) from public, anon, authenticated;
grant execute on function public.join_with_invite(text, text, int, text, text), public.event_people(uuid) to authenticated;
