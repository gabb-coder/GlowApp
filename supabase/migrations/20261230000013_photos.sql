-- Your own photo in place of a drawn picture.
-- The file is in a private store. profiles.photo names it, or is empty for a drawn picture.
alter table public.profiles add column photo text unique
  check (photo ~ ('^' || id || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'));
alter table public.profiles alter column photo set statistics 0;

------------------------------------------------------------------------------
-- Who may open, add and clear away a photo
------------------------------------------------------------------------------
create function private.photo_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where photo = p_name)
$$;

-- A photo opens only for someone the app shows that person to. Whoever may read their profile is covered by the rules on
-- profiles. These are the other places a face is shown, each with the same rule as the list it appears in.
create function private.shown_photo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and exists (select 1 from public.profiles p where p.photo = p_name and (
    -- Worship leaders choose from everyone.
    (p.status = 'active' and private.writes_worship())
    -- On a sent roster, for everyone. "I can't" is not shown.
    or (p.status = 'active' and private.can_use_worship() and (
      exists (select 1 from public.worship_roster r join public.worship_services s on s.id = r.service_id
        where r.person_id = p.id and r.coming is distinct from false and s.sent_at is not null and s.cancelled_at is null)
      -- Someone who asked you to take their part.
      or exists (select 1 from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part
          join public.worship_services s on s.id = r.service_id
        where w.person_id = auth.uid() and not w.refused and r.person_id = p.id and r.coming = false
          and s.sent_at is not null and s.cancelled_at is null and s.starts_at > now())
      -- Someone who could take yours.
      or exists (select 1 from public.worship_roster r join public.worship_parts a on a.part = r.part
        where r.person_id = auth.uid() and a.person_id = p.id and private.needs_swap(r.service_id, r.part))))
    or (private.leads_camp() and exists (select 1 from public.event_signups where person_id = p.id))
    -- Someone who came to a cell you lead, and has moved since.
    or exists (select 1 from public.attendance a join public.cell_meetings m on m.id = a.meeting_id
      where a.person_id = p.id and private.takes_attendance(m.cell_id))
    or (private.is_pastor() and p.id in (select id from public.follow_up_list()))
    -- Never for a request without a name.
    or exists (select 1 from public.prayer_requests r
      where r.person_id = p.id and not r.is_anonymous and private.sees_prayer(r.id))))
$$;

-- Your own folder, and never more than five files that are not your picture.
create function private.may_add_photo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active()
    and p_name ~ ('^' || auth.uid() || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
    and (select count(*) from storage.objects
      where bucket_id = 'photos' and name like auth.uid() || '/%' and not private.photo_in_use(name)) < 5
$$;

-- The app makes every photo small before it sends it, so half a megabyte is plenty.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 524288, array['image/jpeg']);
create policy "open photos of people you can see" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and ((select private.is_developer())
    or (name like (select auth.uid()) || '/%' and (select private.is_active()))
    or exists (select 1 from public.profiles where photo = objects.name)
    or private.shown_photo(name)));
-- Only a plain upload. A link to upload with later would skip these rules.
create policy "add your own photo" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and storage.allow_only_operation('object.upload') and private.may_add_photo(name));
-- An old one is cleared away once nobody uses it.
create policy "clear away unused photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and ((select private.is_developer())
    or (name like (select auth.uid()) || '/%' and (select private.is_active())))
    and not private.photo_in_use(name));

revoke execute on function private.photo_in_use(text), private.shown_photo(text), private.may_add_photo(text) from public, anon, authenticated;
grant execute on function private.photo_in_use(text), private.shown_photo(text), private.may_add_photo(text) to authenticated;

------------------------------------------------------------------------------
-- Actions
------------------------------------------------------------------------------
create function public.use_my_photo(p_file text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  if not coalesce(p_file like auth.uid() || '/%', false)
    or not exists (select 1 from storage.objects where bucket_id = 'photos' and name = p_file) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.profiles set photo = p_file where id = auth.uid();
end $$;

-- Choosing a drawn picture takes your photo down.
create or replace function public.change_my_picture(p_avatar int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.profiles set avatar = p_avatar, photo = null where id = auth.uid();
end $$;

-- For a photo that should not be there. They go back to their drawn picture.
create function public.remove_photo(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can_change(p_person);
  update public.profiles set photo = null where id = p_person and photo is not null;
  if found then perform private.log('photo_removed', p_person); end if;
end $$;


------------------------------------------------------------------------------
-- The same lists as before, now with the photo beside the drawn picture.
------------------------------------------------------------------------------
create or replace function public.quiz_results(p_quiz uuid) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  quiz public.quizzes;
  see_cells boolean := private.feature_on('cell_groups') or private.is_developer();
begin
  select * into quiz from public.quizzes where id = p_quiz and opened_at is not null;
  if quiz.id is null or not private.can_use_quiz() then return null; end if;
  if quiz.closes_at > now() and not private.writes_quizzes() and (
    select count(*) from public.quiz_answers a join public.quiz_questions n on n.id = a.question_id
    where n.quiz_id = p_quiz and a.person_id = auth.uid()) < 10 then return null; end if;

  return (
    with answers as (
      select a.person_id, n.position, a.picked = k.right_option as is_right
      from public.quiz_questions n join public.quiz_keys k on k.question_id = n.id
        join public.quiz_answers a on a.question_id = n.id
      where n.quiz_id = p_quiz),
    finished as (
      select p.id, p.cell_id, count(*) filter (where a.is_right) as score
      from answers a join public.profiles p on p.id = a.person_id
      where p.status = 'active' group by p.id having count(*) = 10),
    averages as (
      select c.id, c.name, c.name_zh, round(avg(f.score), 1) as average
      from finished f join public.cells c on c.id = f.cell_id
      where see_cells group by c.id having count(*) >= 3),
    missed as (
      select a.position from answers a join finished f on f.id = a.person_id
      where (select count(*) from finished) >= 3
      group by a.position having bool_or(not a.is_right)
      order by count(*) filter (where not a.is_right) desc, a.position limit 1)
    select json_build_object(
      'finished', (select count(*) from finished),
      'people', (select count(*) from public.profiles where status = 'active'),
      'cells', (select coalesce(json_agg(json_build_object('name', name, 'name_zh', name_zh, 'average', average)
        order by average desc, name), '[]') from averages),
      'missed', (select position from missed),
      'scores', (select coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'avatar', p.avatar, 'photo', p.photo, 'score', f.score)
        order by p.name), '[]') from public.profiles p left join finished f on f.id = p.id
        where p.status = 'active' and private.feature_on('cell_groups') and private.leads_cell(p.cell_id))));
end $$;

create or replace function public.worship_schedule(p_from date, p_to date)
returns table (id uuid, starts_at timestamptz, rehearsal_at timestamptz, day date, sent boolean, team json, asked json)
language sql stable security definer set search_path = '' as $$
  select s.id, s.starts_at, s.rehearsal_at, s.day, s.sent_at is not null,
    (select coalesce(json_agg(json_build_object('part', r.part, 'id', p.id, 'name', p.name, 'avatar', p.avatar, 'photo', p.photo,
        'coming', case when p.id is not null then r.coming end) order by r.part), '[]')
      from public.worship_roster r left join public.profiles p on p.id = r.person_id and p.status = 'active'
        and (me.writes or p.id = auth.uid() or r.coming is distinct from false)
      where r.service_id = s.id),
    (select coalesce(json_agg(json_build_object('part', r.part, 'name', p.name, 'avatar', p.avatar, 'photo', p.photo) order by r.part), '[]')
      from private.worship_swaps w join public.worship_roster r on r.service_id = w.service_id and r.part = w.part
        join public.profiles p on p.id = r.person_id and p.status = 'active'
      where w.service_id = s.id and w.person_id = auth.uid() and not w.refused and r.coming = false
        and s.sent_at is not null and s.starts_at > now())
  from (select private.writes_worship() as writes, private.can_use_worship() as uses) me, public.worship_services s
  where s.day between p_from and p_to and s.cancelled_at is null and (me.writes or (me.uses and s.sent_at is not null))
  order by s.starts_at
$$;

drop function public.attendance_people(uuid);
create function public.attendance_people(p_meeting uuid)
returns table (id uuid, name text, avatar smallint, photo text, here boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, a.here
  from public.cell_meetings m cross join lateral private.on_the_list(m) as l(person)
    join public.profiles p on p.id = l.person
    left join public.attendance a on a.meeting_id = m.id and a.person_id = p.id
  where m.id = p_meeting and private.takes_attendance(m.cell_id)
  order by p.name, p.id
$$;

drop function public.follow_up_list();
create function public.follow_up_list()
returns table (id uuid, name text, avatar smallint, photo text, cell_id uuid, cell_name text, cell_name_zh text, weeks boolean[], last_came date, notes jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, c.id, c.name, c.name_zh, w.weeks, came.day,
    (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'at', n.created_at,
        'by', (select name from public.profiles where id = n.written_by), 'mine', coalesce(n.written_by = auth.uid(), false))
        order by n.created_at desc), '[]') from public.follow_up_notes n where n.person_id = p.id)
  from public.profiles p join public.cells c on c.id = p.cell_id
    cross join lateral (
      select array_agg(a.here order by l.starts_at) as weeks, count(*) filter (where not a.here) as missed
      from (select m.id, m.starts_at from public.cell_meetings m join public.attendance_lists t on t.meeting_id = m.id
        where m.cell_id = p.cell_id and m.cancelled_at is null
          and private.day_of(m.starts_at) between private.today() - 84 and private.today()
        order by m.starts_at desc limit 6) l
        join public.attendance a on a.meeting_id = l.id and a.person_id = p.id) w
    cross join lateral (
      select max(private.day_of(m.starts_at)) as day from public.attendance a join public.cell_meetings m on m.id = a.meeting_id
        where a.person_id = p.id and a.here and m.cell_id = p.cell_id and m.cancelled_at is null
          and private.day_of(m.starts_at) <= private.today()) came
  where p.status = 'active' and w.missed >= 3 and private.follows_up(p.id)
  order by came.day nulls first, p.name, p.id
$$;

drop function public.prayer_wall();
create function public.prayer_wall()
returns table (id uuid, body text, for_everyone boolean, is_anonymous boolean, mine boolean, name text, avatar smallint, photo text,
  cell_id uuid, cell_name text, cell_name_zh text, asked_on date, answer text, prayed boolean, others int, minds boolean, off_wall boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.body, r.for_everyone, r.is_anonymous, r.person_id = auth.uid(),
    case when not r.is_anonymous or r.person_id = auth.uid() then p.name end,
    case when not r.is_anonymous or r.person_id = auth.uid() then p.avatar end,
    case when not r.is_anonymous or r.person_id = auth.uid() then p.photo end,
    c.id, c.name, c.name_zh, private.day_of(r.created_at), r.answer,
    exists (select 1 from public.prayers y where y.request_id = r.id and y.person_id = auth.uid()),
    (select count(*)::int from public.prayers y where y.request_id = r.id and y.person_id <> auth.uid()),
    private.minds_prayer(r.cell_id),
    coalesce(r.answered_at, r.created_at) <= now() - interval '30 days'
  from public.prayer_requests r join public.profiles p on p.id = r.person_id
    left join public.cells c on c.id = r.cell_id and (r.person_id = auth.uid() or private.prays_with(r.cell_id))
  where (r.person_id = auth.uid() or coalesce(r.answered_at, r.created_at) > now() - interval '30 days')
    and private.sees_prayer(r.id)
  order by r.created_at desc, r.id
$$;

drop function public.event_people(uuid);
create function public.event_people(p_event uuid)
returns table (id uuid, name text, avatar smallint, photo text, active boolean, cell_name text, cell_name_zh text, signed_at timestamptz, food text,
  parent text, parent_name text, parent_answered_at timestamptz, parent_phone text,
  receipt text, receipt_at timestamptz, receipt_refused boolean, paid_at timestamptz, paid_sen int,
  link_made_at timestamptz, link_works boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, p.status = 'active', c.name, c.name_zh, s.signed_at, s.food,
    a.parent, s.parent_name, s.parent_answered_at,
    case when a.parent <> 'none' and e.ends_at > now() then (select parent_phone from public.parent_approvals where person_id = p.id) end,
    s.receipt, s.receipt_at, s.receipt_refused, s.paid_at, s.paid_sen,
    l.expires_at - interval '7 days', l.token_hash is not null and private.event_link_is_good(l)
  from public.event_signups s join public.events e on e.id = s.event_id join public.profiles p on p.id = s.person_id
    left join public.cells c on c.id = p.cell_id
    left join private.event_links l on l.event_id = s.event_id and l.person_id = s.person_id
    cross join lateral (select private.event_parent(s) as parent) a
  where s.event_id = p_event and private.leads_camp()
  order by p.name
$$;

drop function public.who_could_swap(uuid, public.worship_part);
create function public.who_could_swap(p_service uuid, p_part public.worship_part)
returns table (id uuid, name text, avatar smallint, photo text, state text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, case w.refused when true then 'refused' when false then 'asked' else 'free' end
  from public.worship_parts a join public.profiles p on p.id = a.person_id
    join public.worship_services s on s.id = p_service
    left join private.worship_swaps w on w.service_id = p_service and w.part = p_part and w.person_id = p.id
  where private.needs_swap(p_service, p_part) and a.part = p_part and p.status = 'active' and p.id <> auth.uid()
    and not exists (select 1 from public.worship_away y where y.person_id = p.id and y.day = s.day)
    and not exists (select 1 from public.worship_roster r where r.service_id = p_service and r.person_id = p.id)
  order by p.name
$$;

drop function public.worship_people();
create function public.worship_people()
returns table (id uuid, name text, avatar smallint, photo text, parts public.worship_part[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.photo, array(select a.part from public.worship_parts a where a.person_id = p.id order by a.part)
  from public.profiles p where p.status = 'active' and private.writes_worship()
  order by p.name
$$;

revoke execute on function public.use_my_photo(text), public.remove_photo(uuid),
  public.attendance_people(uuid),
  public.follow_up_list(),
  public.prayer_wall(),
  public.event_people(uuid),
  public.who_could_swap(uuid, public.worship_part),
  public.worship_people() from public, anon, authenticated;
grant execute on function public.use_my_photo(text), public.remove_photo(uuid),
  public.attendance_people(uuid),
  public.follow_up_list(),
  public.prayer_wall(),
  public.event_people(uuid),
  public.who_could_swap(uuid, public.worship_part),
  public.worship_people() to authenticated;
