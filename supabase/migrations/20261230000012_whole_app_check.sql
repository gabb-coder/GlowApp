-- What a check of the whole app found.

------------------------------------------------------------------------------
-- The database's own guesses say nothing about anyone
------------------------------------------------------------------------------
-- A caller can ask how many rows the database expects to match, and that guess does not follow the access rules.
-- It told anyone signed in how many days someone had read the verse. Without figures it says nothing.
-- A new table needs this too: a test fails until it has it.
do $$
declare c record;
begin
  for c in select a.attrelid::regclass as tbl, a.attname from pg_attribute a join pg_class t on t.oid = a.attrelid
    where t.relnamespace = 'public'::regnamespace and t.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
  loop
    execute format('alter table %s alter column %I set statistics 0', c.tbl, c.attname);
  end loop;
end $$;

------------------------------------------------------------------------------
-- A meeting moved to another day asks everyone again
------------------------------------------------------------------------------
create function private.ask_again() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.day_of(new.starts_at) <> private.day_of(old.starts_at) then
    delete from public.meeting_replies where meeting_id = new.id;
  end if;
  return new;
end $$;
create trigger ask_again after update of starts_at on public.cell_meetings
  for each row execute function private.ask_again();

------------------------------------------------------------------------------
-- An invite code works however its dash, spaces and capitals are typed
------------------------------------------------------------------------------
create function private.tidy_code(p_code text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g')
$$;

-- So the same code typed another way is also the same guess. A password stays exactly as typed.
create function private.guess_text(p_kind text, p_guess text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(case when p_kind = 'invite' then private.tidy_code(p_guess) else coalesce(p_guess, '') end, 'UTF8')), 'hex')
$$;

create or replace function private.guess_noted(p_kind text, p_guess text) returns boolean
language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from private.guesses
    where user_id = auth.uid() and kind = p_kind and tried_at > now() - interval '1 hour'
      and fingerprint = extensions.crypt(private.guess_text(p_kind, p_guess), fingerprint))
$$;

create or replace function public.note_guess(p_kind text, p_guess text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if not exists (select 1 from auth.users where id = me) then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_kind = 'password' then
    perform private.require_active();
  end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  delete from private.guesses where tried_at <= now() - interval '1 hour';
  -- The same guess again gives nothing new away.
  if private.guess_noted(p_kind, p_guess) then
    return true;
  end if;
  if (select count(*) from private.guesses where user_id = me and kind = p_kind) >= 5 then
    return false;
  end if;
  insert into private.guesses (user_id, kind, fingerprint)
  values (me, p_kind, extensions.crypt(private.guess_text(p_kind, p_guess), extensions.gen_salt('bf', 10)));
  return true;
end $$;
drop function private.guess_text(text);

create or replace function public.join_with_invite(
  p_code text, p_name text, p_birth_year int, p_language text,
  p_consent_version text, p_parent_phone text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  my_email text;
  invite public.invite_codes;
  under_18 boolean := private.may_be_under_18(p_birth_year);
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
  if under_18 and private.tidy_phone(p_parent_phone) = '' then
    raise exception 'Check the parent or guardian''s phone' using errcode = '22023';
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
  if invite.for_owner and under_18 then
    raise exception 'Check the year of birth: the owner has to be an adult' using errcode = '22023';
  end if;
  update public.invite_codes set uses = uses + 1 where id = invite.id;
  delete from private.guesses where user_id = me;

  insert into public.profiles (id, name, language, avatar, level, status, cell_id)
  values (me, btrim(p_name), p_language, 1 + floor(random() * 12)::int,
    case when invite.for_owner then 'developer' else 'member' end::public.account_level,
    case when under_18 then 'waiting_for_parent' else 'active' end::public.account_status, invite.cell_id);
  insert into public.person_details (person_id, email, birth_year, consent_version)
  values (me, my_email, p_birth_year, p_consent_version);
  if under_18 then
    insert into public.parent_approvals (person_id, parent_phone)
    values (me, private.tidy_phone(p_parent_phone));
  end if;
  perform private.log('joined', me, invite.cell_id, jsonb_build_object('invite', invite.id));
  -- The table holds one row, so a second owner is refused and nothing above is kept.
  if invite.for_owner then
    insert into public.owner (person_id) values (me);
    perform private.log('owner_set', me);
  end if;
  return case when under_18 then 'waiting_for_parent' else 'joined' end;
end $$;

------------------------------------------------------------------------------
-- Follow-up looks at the cell's last 6 meetings, not at someone's last 6 marks from before a long break
------------------------------------------------------------------------------
create or replace function public.follow_up_list()
returns table (id uuid, name text, avatar smallint, cell_id uuid, cell_name text, cell_name_zh text, weeks boolean[], last_came date, notes jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, c.id, c.name, c.name_zh, w.weeks, came.day,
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

------------------------------------------------------------------------------
-- The prayer wall leaves old requests out before asking who may see them, so it stays quick
------------------------------------------------------------------------------
create or replace function public.prayer_wall()
returns table (id uuid, body text, for_everyone boolean, is_anonymous boolean, mine boolean, name text, avatar smallint,
  cell_id uuid, cell_name text, cell_name_zh text, asked_on date, answer text, prayed boolean, others int, minds boolean, off_wall boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.body, r.for_everyone, r.is_anonymous, r.person_id = auth.uid(),
    case when not r.is_anonymous or r.person_id = auth.uid() then p.name end,
    case when not r.is_anonymous or r.person_id = auth.uid() then p.avatar end,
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

------------------------------------------------------------------------------
-- Whether a parent's link has already been made, so nobody stops a good one by making another
------------------------------------------------------------------------------
-- For the people this person can help to join. Never the link itself.
create function public.parent_links()
returns table (person_id uuid, made_at timestamptz, works boolean)
language sql stable security definer set search_path = '' as $$
  select l.person_id, l.expires_at - interval '7 days', private.link_is_good(l) from private.parent_links l
  where l.person_id <> auth.uid() and (private.is_developer() or private.leads_person(l.person_id))
$$;

drop function public.event_people(uuid);
create function public.event_people(p_event uuid)
returns table (id uuid, name text, avatar smallint, active boolean, cell_name text, cell_name_zh text, signed_at timestamptz, food text,
  parent text, parent_name text, parent_answered_at timestamptz, parent_phone text,
  receipt text, receipt_at timestamptz, receipt_refused boolean, paid_at timestamptz, paid_sen int,
  link_made_at timestamptz, link_works boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.status = 'active', c.name, c.name_zh, s.signed_at, s.food,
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

revoke execute on function private.ask_again(), private.tidy_code(text), private.guess_text(text, text),
  public.parent_links(), public.event_people(uuid) from public, anon, authenticated;
grant execute on function public.parent_links(), public.event_people(uuid) to authenticated;
