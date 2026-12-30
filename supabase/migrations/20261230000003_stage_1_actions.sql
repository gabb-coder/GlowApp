-- Glow Gen, stage 1: the only ways to join, approve, or change someone's access.
-- Each action checks the caller itself, then writes the activity log.

create function private.log(p_action text, p_person uuid default null, p_cell uuid default null, p_details jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.activity_log (actor_id, action, person_id, cell_id, details)
  values (auth.uid(), p_action, p_person, p_cell, p_details)
$$;

-- The log only grows. This also stops server keys, not just the app.
create function private.refuse_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The activity log cannot be changed' using errcode = '42501';
end $$;
create trigger log_is_permanent before update or delete on public.activity_log
  for each row execute function private.refuse_change();
create trigger log_is_never_emptied before truncate on public.activity_log
  for each statement execute function private.refuse_change();

create function private.require_developer() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_developer() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;

create function private.is_owner(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.owner where person_id = p_person)
$$;

-- For changes to someone's access. Nobody changes themselves, nobody changes the owner,
-- and only the owner changes another developer.
create function private.require_can_change(p_person uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_developer();
  if p_person = auth.uid() then
    raise exception 'You cannot change yourself' using errcode = '42501';
  end if;
  if private.is_owner(p_person) or (not private.is_owner(auth.uid())
      and exists (select 1 from public.profiles where id = p_person and level = 'developer')) then
    raise exception 'Only the owner can change a developer' using errcode = '42501';
  end if;
end $$;

-- Backstop: whatever code runs, the owner stays an active developer, so nobody can be locked out of deciding.
create function private.keep_the_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.level <> 'developer' or new.status <> 'active') and private.is_owner(new.id) then
    raise exception 'The owner has to stay an active developer' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger keep_the_owner before update of level, status on public.profiles
  for each row execute function private.keep_the_owner();

-- Only a year is collected, so someone turning 18 this year may still be 17.
-- They count as under 18 until the year they turn 19.
create function private.may_be_under_18(p_birth_year int) returns boolean
language sql stable set search_path = '' as $$
  select extract(year from now() at time zone 'Asia/Kuala_Lumpur')::int - p_birth_year <= 18
$$;

-- 012-345 6789, 60 12-345 6789 and +60 (0)12-345 6789 all become +60123456789.
-- Anything unclear becomes empty and is refused, so a link never goes to a wrong number.
create function private.tidy_phone(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case when n ~ '^\+60[1-9][0-9]{7,9}$' or n ~ '^\+(?!60)[1-9][0-9]{7,14}$' then n else '' end
  from (select case
      when d ~ '^(\+|00)?60' then regexp_replace(d, '^(\+|00)?600?', '+60')
      when d ~ '^00' then '+' || substr(d, 3)
      when d ~ '^0' then '+60' || substr(d, 2)
      else d end as n
    from (select regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g') as d) a) b
$$;

------------------------------------------------------------------------------
-- Email and password
------------------------------------------------------------------------------
-- The app sends no emails, so nobody can prove an address is theirs or get a reset by email.
-- Without this, someone who borrows an open phone could change its password and keep the account.
-- A new password always goes through a link, below.
create function private.keep_sign_in() returns trigger
language plpgsql set search_path = '' as $$
begin
  if session_user = 'supabase_auth_admin' and (new.email is distinct from old.email
      or coalesce(new.email_change, '') <> coalesce(old.email_change, '')
      or new.encrypted_password is distinct from old.encrypted_password) then
    raise exception 'Ask for a new password link' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger keep_sign_in before update on auth.users
  for each row execute function private.keep_sign_in();

-- An address typed wrongly, or taken by someone who never joined, must not block its real owner.
-- Anyone may ask for this. It says nothing back, and can only remove a sign-in that never got in.
create function public.free_unjoined_email(p_email text) returns void
language sql security definer set search_path = '' as $$
  delete from auth.users u
    where u.email = lower(btrim(p_email)) and u.created_at < now() - interval '1 hour'
      and not exists (select 1 from public.profiles where id = u.id)
$$;

create function private.make_password_link(p_person uuid, p_made_by uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from private.password_links where person_id = p_person;
  insert into private.password_links (token_hash, person_id, made_by, expires_at)
  values (extensions.digest(token, 'sha256'), p_person, p_made_by, now() + interval '1 day');
  perform private.log('password_link_made', p_person);
  return token;
end $$;

create function public.create_password_link(p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can_change(p_person);
  return private.make_password_link(p_person, auth.uid());
end $$;

-- Works only while the person who made it could still make it.
create function private.password_link_is_good(l private.password_links) returns boolean
language sql stable security definer set search_path = '' as $$
  select l.expires_at > now() and (l.made_by is null or private.is_owner(l.made_by) or exists (
    select 1 from public.profiles maker, public.profiles target
    where maker.id = l.made_by and maker.status = 'active' and maker.level = 'developer'
      and target.id = l.person_id and target.level <> 'developer'))
$$;

create function public.read_password_link(p_token text) returns table (name text, email text)
language sql stable security definer set search_path = '' as $$
  select p.name, u.email::text
  from private.password_links l join public.profiles p on p.id = l.person_id join auth.users u on u.id = p.id
  where l.token_hash = extensions.digest(p_token, 'sha256') and private.password_link_is_good(l)
$$;

-- Signs the person out everywhere, in case someone else had the old password.
create function public.use_password_link(p_token text, p_password text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  who uuid;
  maker uuid;
begin
  -- The sign-in service reads at most 72 bytes.
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception 'Use 8 characters or more' using errcode = '22023';
  end if;
  delete from private.password_links l
    where l.token_hash = extensions.digest(p_token, 'sha256') and private.password_link_is_good(l)
    returning l.person_id, l.made_by into who, maker;
  if who is null then
    return false;
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), updated_at = now()
    where id = who;
  delete from auth.sessions where user_id = who;
  -- Whoever holds the link has not signed in, so the entry has no actor.
  insert into public.activity_log (action, person_id, details)
  values ('password_changed', who, jsonb_build_object('link_made_by', maker));
  return true;
end $$;

------------------------------------------------------------------------------
-- Joining
------------------------------------------------------------------------------
-- Returns a word instead of an error for a bad code, so the try is still counted.
create function public.join_with_invite(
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
  if (select count(*) from private.invite_tries
      where user_id = me and tried_at > now() - interval '1 hour') >= 5 then
    return 'too_many_tries';
  end if;

  select * into invite from public.invite_codes
    where code = upper(btrim(p_code)) and stopped_at is null and expires_at > now() and uses < max_uses
    for update;
  if not found then
    insert into private.invite_tries (user_id) values (me);
    return 'bad_code';
  end if;
  if invite.for_owner and under_18 then
    raise exception 'Check the year of birth: the owner has to be an adult' using errcode = '22023';
  end if;
  update public.invite_codes set uses = uses + 1 where id = invite.id;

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

-- Keep the stored email the same as the one used to sign in.
create function private.copy_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.person_details set email = new.email where person_id = new.id;
  return new;
end $$;
create trigger copy_email after update of email on auth.users
  for each row execute function private.copy_email();

------------------------------------------------------------------------------
-- Parent approval
------------------------------------------------------------------------------
create function private.require_can_help_join(p_person uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_person = auth.uid() or not (private.is_developer() or private.leads_person(p_person)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;

-- Gives a leader or developer a one-time link to send to the parent's phone.
-- After a parent has said no, only a developer can ask again.
create function public.create_parent_link(p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := encode(extensions.gen_random_bytes(32), 'hex');
  before text;
begin
  perform private.require_can_help_join(p_person);
  select answer into before from public.parent_approvals
    where person_id = p_person and answer <> 'approved' for update;
  if not found then
    raise exception 'Nobody is waiting here' using errcode = '22023';
  end if;
  if before = 'declined' and not private.is_developer() then
    raise exception 'The parent said no. Only a developer can ask again' using errcode = '42501';
  end if;
  update public.parent_approvals set answer = 'waiting', answered_at = null, parent_name = null, consent_version = null
    where person_id = p_person;
  delete from private.parent_links where person_id = p_person;
  insert into private.parent_links (token_hash, person_id, made_by, expires_at)
  values (extensions.digest(token, 'sha256'), p_person, auth.uid(), now() + interval '7 days');
  perform private.log('parent_link_made', p_person, null, jsonb_build_object('after_a_no', before = 'declined'));
  return token;
end $$;

create function public.change_parent_phone(p_person uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_can_help_join(p_person);
  if private.tidy_phone(p_phone) = '' then
    raise exception 'Check the parent or guardian''s phone' using errcode = '22023';
  end if;
  update public.parent_approvals set parent_phone = private.tidy_phone(p_phone)
    where person_id = p_person and answer <> 'approved';
  if not found then
    raise exception 'Nobody is waiting here' using errcode = '22023';
  end if;
  delete from private.parent_links where person_id = p_person;
  perform private.log('parent_phone_changed', p_person);
end $$;

-- A link works only while the person who made it could still make it.
create function private.link_is_good(l private.parent_links) returns boolean
language sql stable security definer set search_path = '' as $$
  select l.expires_at > now() and exists (
    select 1 from public.profiles maker, public.profiles child
    where maker.id = l.made_by and child.id = l.person_id and maker.status = 'active'
      and (maker.level = 'developer' or (maker.level = 'leader' and exists (
        select 1 from public.leader_areas a
        where a.person_id = maker.id and a.area = 'cell' and a.cell_id = child.cell_id))))
$$;

-- These work without signing in. The link is the key.
create function public.read_parent_link(p_token text)
returns table (child_name text, cell_name text, cell_name_zh text)
language sql stable security definer set search_path = '' as $$
  select p.name, c.name, c.name_zh
  from private.parent_links l join public.profiles p on p.id = l.person_id
  left join public.cells c on c.id = p.cell_id
  where l.token_hash = extensions.digest(p_token, 'sha256') and private.link_is_good(l)
$$;

create function public.answer_parent_link(
  p_token text, p_approve boolean, p_parent_name text, p_consent_version text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  child uuid;
  maker uuid;
begin
  -- Glow Gen members, leaders and developers cannot answer for a parent.
  -- This cannot stop one who signs out first, so the log also keeps who made the link.
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only the parent can answer' using errcode = '42501';
  end if;
  if p_approve is null or coalesce(btrim(p_parent_name), '') = '' or coalesce(btrim(p_consent_version), '') = '' then
    raise exception 'Fill in your name and answer' using errcode = '22023';
  end if;
  delete from private.parent_links l
    where l.token_hash = extensions.digest(p_token, 'sha256') and private.link_is_good(l)
    returning l.person_id, l.made_by into child, maker;
  if child is null then
    return false;
  end if;
  update public.parent_approvals
    set answer = case when p_approve then 'approved' else 'declined' end,
      parent_name = btrim(p_parent_name), consent_version = p_consent_version, answered_at = now()
    where person_id = child;
  if p_approve then
    update public.profiles set status = 'active' where id = child and status = 'waiting_for_parent';
  end if;
  -- The parent has no account, so the entry has no actor.
  insert into public.activity_log (action, person_id, details)
  values (case when p_approve then 'parent_approved' else 'parent_declined' end, child,
    jsonb_build_object('link_made_by', maker));
  return true;
end $$;

create function private.needs_parent(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select answer <> 'approved' from public.parent_approvals where person_id = p_person),
    (select private.may_be_under_18(birth_year) from public.person_details where person_id = p_person),
    false)
$$;

-- Backstop: whatever code runs, someone known to be under 18 is never active without a parent's yes.
create function private.keep_under_18s_locked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' and private.needs_parent(new.id) then
    raise exception 'A parent has not approved this person yet' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger keep_under_18s_locked before insert or update of status on public.profiles
  for each row execute function private.keep_under_18s_locked();

------------------------------------------------------------------------------
-- Developer console: levels, areas, cells, pausing.
-- Only the owner makes, steps down, pauses or locks a developer.
------------------------------------------------------------------------------
-- Every way of losing areas goes through here, so each one is logged.
create function private.take_all_areas(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.leader_areas;
begin
  for a in delete from public.leader_areas where person_id = p_person returning * loop
    perform private.log('area_taken', p_person, a.cell_id, jsonb_build_object('area', a.area));
  end loop;
end $$;

create function public.set_level(p_person uuid, p_level public.account_level) returns void
language plpgsql security definer set search_path = '' as $$
declare before public.account_level;
begin
  -- Locked first, so two changes at once cannot slip past the check.
  select level into before from public.profiles where id = p_person for update;
  perform private.require_can_change(p_person);
  if before is null or p_level is null then
    raise exception 'No such person' using errcode = '22023';
  end if;
  if before = p_level then return; end if;
  if p_level = 'developer' then
    if not private.is_owner(auth.uid()) then
      raise exception 'Only the owner can make a developer' using errcode = '42501';
    end if;
    if not exists (select 1 from public.profiles where id = p_person and status = 'active') then
      raise exception 'This person is not active' using errcode = '22023';
    end if;
  end if;
  update public.profiles set level = p_level where id = p_person;
  if p_level <> 'leader' then
    perform private.take_all_areas(p_person);
  end if;
  perform private.log('level_changed', p_person, null, jsonb_build_object('from', before, 'to', p_level));
end $$;

create function public.give_leader_area(p_person uuid, p_area public.leader_area, p_cell uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_developer();
  if not exists (select 1 from public.profiles where id = p_person and level = 'leader') then
    raise exception 'Make this person a leader first' using errcode = '22023';
  end if;
  insert into public.leader_areas (person_id, area, cell_id) values (p_person, p_area, p_cell)
    on conflict do nothing;
  if found then
    perform private.log('area_given', p_person, p_cell, jsonb_build_object('area', p_area));
  end if;
end $$;

create function public.take_leader_area(p_person uuid, p_area public.leader_area, p_cell uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_developer();
  delete from public.leader_areas
    where person_id = p_person and area = p_area and cell_id is not distinct from p_cell;
  if found then
    perform private.log('area_taken', p_person, p_cell, jsonb_build_object('area', p_area));
  end if;
end $$;

create function public.move_to_cell(p_person uuid, p_cell uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare before uuid;
begin
  -- A developer may move themselves. Another developer is the owner's to change.
  if p_person = auth.uid() then
    perform private.require_developer();
  else
    perform private.require_can_change(p_person);
  end if;
  select cell_id into before from public.profiles where id = p_person for update;
  if not found then
    raise exception 'No such person' using errcode = '22023';
  end if;
  if before is not distinct from p_cell then return; end if;
  update public.profiles set cell_id = p_cell where id = p_person;
  perform private.log('moved_cell', p_person, p_cell, jsonb_build_object('from', before));
end $$;

-- Every code this person could have seen: for any cell they were ever in or led, and all of them
-- if they were ever a developer. The log remembers this even after they are stepped down or moved.
create function private.stop_codes_known_to(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  saw_all boolean;
  c public.invite_codes;
begin
  select level = 'developer' or exists (select 1 from public.activity_log
      where person_id = p_person and action = 'level_changed' and details ->> 'from' = 'developer')
    into saw_all from public.profiles where id = p_person;
  for c in update public.invite_codes i set stopped_at = now()
      where i.stopped_at is null and i.expires_at > now() and i.uses < i.max_uses and not i.for_owner
        and (saw_all or exists (select 1 from public.activity_log l where l.person_id = p_person
          and l.action in ('joined', 'moved_cell', 'area_given') and l.cell_id is not distinct from i.cell_id
          -- Only someone who joined with a code for no cell can know one.
          and (l.cell_id is not null or l.action = 'joined')))
      returning * loop
    perform private.log('code_stopped', null, c.cell_id);
  end loop;
end $$;

-- Pausing also stops those codes, or they could walk back in with another email.
create function public.set_paused(p_person uuid, p_paused boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare who public.profiles;
begin
  select * into who from public.profiles where id = p_person for update;
  perform private.require_can_change(p_person);
  if who.id is null or p_paused is null then
    raise exception 'No such person' using errcode = '22023';
  end if;
  if p_paused = (who.status = 'paused') then return; end if;
  update public.profiles set status = case
      when p_paused then 'paused'
      when private.needs_parent(p_person) then 'waiting_for_parent'
      else 'active' end::public.account_status
    where id = p_person;
  perform private.log(case when p_paused then 'paused' else 'unpaused' end, p_person);
  if p_paused then
    perform private.stop_codes_known_to(p_person);
  end if;
end $$;

-- For a teen who joined with an adult's year of birth. It can only lock someone:
-- unlocking an under-18 always takes the parent link.
create function public.mark_under_18(p_person uuid, p_birth_year int, p_parent_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare who public.profiles;
begin
  select * into who from public.profiles where id = p_person for update;
  perform private.require_can_change(p_person);
  if p_birth_year is null or p_birth_year > extract(year from now()) or not private.may_be_under_18(p_birth_year) then
    raise exception 'Check the year of birth' using errcode = '22023';
  end if;
  if private.tidy_phone(p_parent_phone) = '' then
    raise exception 'Check the parent or guardian''s phone' using errcode = '22023';
  end if;
  if who.id is null or exists (select 1 from public.parent_approvals where person_id = p_person) then
    raise exception 'This person is already marked as under 18' using errcode = '22023';
  end if;
  update public.person_details set birth_year = p_birth_year where person_id = p_person;
  insert into public.parent_approvals (person_id, parent_phone) values (p_person, private.tidy_phone(p_parent_phone));
  update public.profiles set status = 'waiting_for_parent' where id = p_person and status = 'active';
  perform private.log('marked_under_18', p_person);
end $$;

-- Someone who leaves a cell or is paused should not still count as coming.
create function private.drop_future_replies() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.cell_id is distinct from old.cell_id or (old.status = 'active' and new.status <> 'active') then
    delete from public.meeting_replies r using public.cell_meetings m
      where m.id = r.meeting_id and r.person_id = new.id and m.starts_at > now();
  end if;
  return new;
end $$;
create trigger drop_future_replies after update of cell_id, status on public.profiles
  for each row execute function private.drop_future_replies();

------------------------------------------------------------------------------
-- Invite codes
------------------------------------------------------------------------------
-- LANTERN-7KQ4M2: easy to read out, with six random characters so it cannot be guessed.
create function private.make_code(p_cell uuid, p_max_uses int, p_days int) returns text
language plpgsql security definer set search_path = '' as $$
declare
  letters constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  prefix text;
  made text;
begin
  select nullif(left(regexp_replace(upper(name), '[^A-Z]', '', 'g'), 10), '') into prefix
    from public.cells where id = p_cell;
  select coalesce(prefix, 'GLOW') || '-' || string_agg(substr(letters, 1 + get_byte(b, i) % 32, 1), '')
    into made from (select extensions.gen_random_bytes(6) as b) r, generate_series(0, 5) i;
  insert into public.invite_codes (code, cell_id, max_uses, expires_at)
  values (made, p_cell, p_max_uses, now() + make_interval(days => p_days));
  return made;
end $$;

create function public.create_invite_code(p_cell uuid default null, p_max_uses int default 20, p_days int default 30)
returns text language plpgsql security definer set search_path = '' as $$
declare made text;
begin
  perform private.require_developer();
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'A code can last 1 to 90 days' using errcode = '22023';
  end if;
  made := private.make_code(p_cell, p_max_uses, p_days);
  perform private.log('code_made', null, p_cell);
  return made;
end $$;

create function public.stop_invite_code(p_code_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare its_cell uuid;
begin
  perform private.require_developer();
  update public.invite_codes set stopped_at = now()
    where id = p_code_id and stopped_at is null returning cell_id into its_cell;
  if found then
    perform private.log('code_stopped', null, its_cell);
  end if;
end $$;

------------------------------------------------------------------------------
-- Logging for the tables people edit directly
------------------------------------------------------------------------------
create function private.log_switch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_on is distinct from old.is_on then
    perform private.log('feature_switched', null, null, jsonb_build_object('feature', new.key, 'on', new.is_on));
  end if;
  return new;
end $$;
create trigger log_switch after update on public.feature_switches
  for each row execute function private.log_switch();

create function private.log_cell() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log('cell_made', null, new.id);
  elsif new is distinct from old then
    perform private.log('cell_changed', null, new.id);
  end if;
  return new;
end $$;
create trigger log_cell after insert or update on public.cells
  for each row execute function private.log_cell();

create function private.log_meeting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log('meeting_made', null, new.cell_id, jsonb_build_object('starts_at', new.starts_at));
  elsif new.cancelled_at is not null and old.cancelled_at is null then
    perform private.log('meeting_cancelled', null, new.cell_id, jsonb_build_object('starts_at', new.starts_at));
  elsif new is distinct from old then
    perform private.log('meeting_changed', null, new.cell_id, jsonb_build_object('starts_at', new.starts_at));
  end if;
  return new;
end $$;
create trigger log_meeting after insert or update on public.cell_meetings
  for each row execute function private.log_meeting();

-- Saving five questions at once writes one entry, not five.
create function private.log_questions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.cell_meetings;
begin
  select * into m from public.cell_meetings where id = coalesce(new.meeting_id, old.meeting_id);
  if m.id is not null and not exists (select 1 from public.activity_log
      where at = now() and action = 'questions_changed' and details ->> 'meeting' = m.id::text) then
    perform private.log('questions_changed', null, m.cell_id,
      jsonb_build_object('meeting', m.id, 'starts_at', m.starts_at));
  end if;
  return null;
end $$;
create trigger log_questions after insert or update or delete on public.study_questions
  for each row execute function private.log_questions();

create function private.touch_reply() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger touch_reply before update on public.meeting_replies
  for each row execute function private.touch_reply();

------------------------------------------------------------------------------
-- Run by hand in the Supabase dashboard. The app cannot call these.
------------------------------------------------------------------------------
-- The code that makes whoever joins with it the owner. Works once, for 7 days. A new one stops the last.
-- Emails are not checked, so the owner is known by this secret code and not by an address.
create function private.make_owner_code() returns text
language plpgsql security definer set search_path = '' as $$
declare made text;
begin
  if exists (select 1 from public.owner) then
    raise exception 'There is already an owner';
  end if;
  update public.invite_codes set stopped_at = now() where for_owner and stopped_at is null;
  made := 'OWNER-' || upper(encode(extensions.gen_random_bytes(8), 'hex'));
  insert into public.invite_codes (code, max_uses, expires_at, for_owner)
  values (made, 1, now() + interval '7 days', true);
  return made;
end $$;

-- For the owner, who has nobody above them to make one. Add the result after /password# in the app's address.
create function private.make_password_link_for(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  select person_id into who from public.person_details where lower(email) = lower(btrim(p_email));
  if who is null then
    raise exception 'Nobody has that email';
  end if;
  return private.make_password_link(who, null);
end $$;

------------------------------------------------------------------------------
-- Who may call what
------------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.join_with_invite(text, text, int, text, text, text),
  public.create_parent_link(uuid), public.change_parent_phone(uuid, text),
  public.set_level(uuid, public.account_level), public.create_password_link(uuid),
  public.give_leader_area(uuid, public.leader_area, uuid),
  public.take_leader_area(uuid, public.leader_area, uuid),
  public.move_to_cell(uuid, uuid), public.set_paused(uuid, boolean), public.mark_under_18(uuid, int, text),
  public.create_invite_code(uuid, int, int), public.stop_invite_code(uuid)
  to authenticated;
grant execute on function public.read_parent_link(text), public.answer_parent_link(text, boolean, text, text),
  public.free_unjoined_email(text), public.read_password_link(text), public.use_password_link(text, text)
  to anon, authenticated;
