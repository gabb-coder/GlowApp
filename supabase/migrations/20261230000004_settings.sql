-- Glow Gen: what people may change about themselves, from the Settings page.
-- None of these takes a person, so nobody can use them on someone else.
-- The changes need an active account, so a waiting or paused person can use none of them.

-- A name that looks empty would leave a leader or developer guessing who someone is.
alter table public.profiles add constraint profiles_name_can_be_seen
  check (name ~ '[^\s\u0001-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff\U0001d173-\U0001d17a\U000e0000-\U000e0fff]');

create function private.require_active() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_active() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
end $$;

-- The log says that a name changed, not what it was: entries can never be removed, and a name may have to be.
-- One entry an hour is enough, so nobody can fill the log.
create function public.change_my_name(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.profiles set name = btrim(p_name) where id = auth.uid() and name is distinct from btrim(p_name);
  if found and not exists (select 1 from public.activity_log
      where person_id = auth.uid() and action = 'name_changed' and at > now() - interval '1 hour') then
    perform private.log('name_changed', auth.uid());
  end if;
end $$;

create function public.change_my_picture(p_avatar int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_active();
  update public.profiles set avatar = p_avatar where id = auth.uid();
end $$;

-- Guessing a password or an invite code takes two steps. The guess is noted here first, and counted.
-- Only a guess that was noted is ever checked. One step is not enough: a caller can ask for the answer
-- in a form that makes the request fail, which tells them whether they were right and undoes the count.
create table private.guesses (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('invite', 'password')),
  fingerprint text not null,
  tried_at timestamptz not null default now()
);
create index on private.guesses (user_id, kind);
create index on private.guesses (tried_at);
alter table private.guesses enable row level security;

-- Hashed to a fixed length first, because crypt() only reads the first 72 bytes.
create function private.guess_text(p_guess text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(coalesce(p_guess, ''), 'UTF8')), 'hex')
$$;

create function private.guess_noted(p_kind text, p_guess text) returns boolean
language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from private.guesses
    where user_id = auth.uid() and kind = p_kind and tried_at > now() - interval '1 hour'
      and fingerprint = extensions.crypt(private.guess_text(p_guess), fingerprint))
$$;

-- False after five different guesses in an hour. Says nothing about whether the guess is right.
create function public.note_guess(p_kind text, p_guess text) returns boolean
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
  values (me, p_kind, extensions.crypt(private.guess_text(p_guess), extensions.gen_salt('bf', 10)));
  return true;
end $$;

-- Needs the current password, so someone holding an open phone still cannot take the account.
create function public.change_my_password(p_current text, p_new text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  perform private.require_active();
  -- The sign-in service reads at most 72 bytes.
  if p_new is null or length(p_new) < 8 or octet_length(p_new) > 72 then
    raise exception 'Use 8 characters or more' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  if not private.guess_noted('password', p_current) then
    raise exception 'Note the password first' using errcode = '42501';
  end if;
  update auth.users set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), updated_at = now()
    where id = me and encrypted_password = extensions.crypt(p_current, encrypted_password);
  if not found then
    return 'wrong_password';
  end if;
  -- Everywhere but this phone is signed out, and a link made for the old password stops working.
  delete from auth.sessions where user_id = me and id::text is distinct from auth.jwt() ->> 'session_id';
  delete from private.password_links where person_id = me;
  delete from private.guesses where user_id = me and kind = 'password';
  if not exists (select 1 from public.activity_log
      where person_id = me and action = 'password_changed' and at > now() - interval '1 hour') then
    perform private.log('password_changed', me);
  end if;
  return 'changed';
end $$;

-- As before, except that the code has to be noted first.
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
    where code = upper(btrim(p_code)) and stopped_at is null and expires_at > now() and uses < max_uses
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

drop table private.invite_tries;

revoke execute on function private.require_active(), private.guess_text(text), private.guess_noted(text, text),
  public.note_guess(text, text), public.change_my_name(text), public.change_my_picture(int),
  public.change_my_password(text, text) from public, anon, authenticated;
grant execute on function public.note_guess(text, text), public.change_my_name(text), public.change_my_picture(int),
  public.change_my_password(text, text) to authenticated;
