-- Taking someone out of Glow Gen for good. Pausing locks someone out and keeps everything. This deletes it.

-- The same limits as every change to a person: developers only, never yourself, only the owner for a developer, and never the owner.
create function public.remove_person(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare who public.profiles;
begin
  select * into who from public.profiles where id = p_person for update;
  perform private.require_can_change(p_person);
  -- Someone else was quicker, or this is a second try at clearing away their files.
  if who.id is null then return; end if;
  -- Their account goes, so without this they could join again with a code they know.
  perform private.stop_codes_known_to(p_person);
  -- Leaves the place empty. Anyone they had asked to swap is no longer asked.
  update public.worship_roster set person_id = null, coming = null where person_id = p_person;
  -- The name is kept here only, so the owner can always see who was removed.
  perform private.log('person_removed', p_person, null, jsonb_build_object('name', who.name));
  -- Everything about them goes with the account.
  delete from auth.users where id = p_person;
  -- Supabase can keep a history of sign-ins, with the email in it. It is not tied to the account.
  delete from auth.audit_log_entries where payload ->> 'actor_id' = p_person::text;
end $$;
revoke execute on function public.remove_person(uuid) from public, anon, authenticated;
grant execute on function public.remove_person(uuid) to authenticated;

------------------------------------------------------------------------------
-- As before, but quiet when it is the whole person who goes: that is one line in the log, not one for each thing they had.
------------------------------------------------------------------------------
create or replace function private.log_removed_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = old.person_id) then return null; end if;
  -- Someone who takes back a sign-up of their own is not logged, unless money may have moved.
  if auth.uid() <> old.person_id or (auth.uid() is not null and (old.receipt is not null or old.paid_at is not null)) then perform private.log_event('event_person_removed', old.event_id, old.person_id); end if;
  return null;
end $$;

create or replace function private.log_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log('note_added', new.person_id);
  elsif auth.uid() is not null and exists (select 1 from public.profiles where id = old.person_id) then
    perform private.log('note_removed', old.person_id);
  end if;
  return null;
end $$;

create or replace function private.log_prayer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and auth.uid() <> old.person_id and exists (select 1 from public.profiles where id = old.person_id) then
    perform private.log('prayer_removed', null, old.cell_id);
  end if;
  return null;
end $$;
