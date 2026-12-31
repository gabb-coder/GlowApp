-- Whether someone may be in the photos of an event. Asked on its own, never as part of a yes to going.

-- Empty means nobody has been asked, and counts as no.
alter table public.event_signups add column photo_ok boolean;
alter table public.event_signups alter column photo_ok set statistics 0;

create function private.can_use_album() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events() and (private.feature_on('camp_album') or private.is_developer())
$$;

-- An adult answers for themself, and can change it at any time. Nobody who may be under 18 can: only their parent's link does that.
create function public.set_photo_ok(p_event uuid, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- Being marked as under 18 holds this row too, so one waits for the other.
  perform 1 from public.profiles where id = auth.uid() for key share;
  if p_ok is null or not private.can_use_album() or not private.signed_up(p_event)
    or coalesce((select private.may_be_under_18(birth_year) from public.person_details where person_id = auth.uid()), true) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set photo_ok = p_ok where event_id = p_event and person_id = auth.uid();
end $$;

-- Someone found to be under 18 may have said yes for themself before that.
create function private.now_under_18() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.may_be_under_18(new.birth_year) then
    update public.event_signups set photo_ok = null where person_id = new.person_id and photo_ok is not null;
  end if;
  return null;
end $$;
create trigger now_under_18 after update of birth_year on public.person_details
  for each row when (new.birth_year is distinct from old.birth_year) execute function private.now_under_18();

-- For a parent who has changed their mind. A camp leader can only ever take a yes away.
create function public.take_back_photo_ok(p_event uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_camp_leader();
  if not private.can_use_album() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.event_signups set photo_ok = null where event_id = p_event and person_id = p_person and photo_ok;
  if found then perform private.log_event('photo_yes_removed', p_event, p_person); end if;
end $$;

-- When a parent is asked again, about new dates or after a no, their answer about photos goes with the rest.
create function private.forget_photo_ok() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.photo_ok := null;
  return new;
end $$;
create trigger forget_photo_ok before update of parent_answer on public.event_signups
  for each row when (old.parent_answer is not null and new.parent_answer is null) execute function private.forget_photo_ok();

------------------------------------------------------------------------------
-- A link that asks only about photos, for a parent who has already said yes to going. It never touches that yes.
------------------------------------------------------------------------------
alter table private.event_links add column photos_only boolean not null default false;

-- As before. One about photos works for as long as photos can be added, and while the parent is the one to ask.
create or replace function private.event_link_is_good(l private.event_links) returns boolean
language sql stable security definer set search_path = '' as $$
  select l.expires_at > now()
    and (not l.photos_only or (select private.may_be_under_18(birth_year) from public.person_details where person_id = l.person_id))
    and exists (select 1 from public.events where id = l.event_id and opened_at is not null and cancelled_at is null
      and case when l.photos_only then ends_at > now() - interval '60 days' else starts_at > now() end)
    and exists (select 1 from public.profiles m where m.id = l.made_by and m.status = 'active'
      and (m.level = 'developer' or (m.level = 'leader' and private.feature_on('events_and_camp') and (not l.photos_only or private.feature_on('camp_album'))
        and exists (select 1 from public.leader_areas a where a.person_id = m.id and a.area = 'camp'))))
$$;

create function public.create_photo_link(p_event uuid, p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := encode(extensions.gen_random_bytes(32), 'hex');
  theirs public.event_signups;
begin
  perform private.require_camp_leader();
  perform 1 from public.profiles where id in (auth.uid(), p_person) order by id for key share;
  perform 1 from public.events where id = p_event for no key update;
  select * into theirs from public.event_signups where event_id = p_event and person_id = p_person for update;
  if theirs.parent_answer is distinct from true or p_person = auth.uid() or not private.can_use_album() or not exists (select 1 from public.events
      where id = p_event and opened_at is not null and cancelled_at is null and ends_at > now() - interval '60 days') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not (select private.may_be_under_18(birth_year) from public.person_details where person_id = p_person) then
    raise exception 'They answer for themself' using errcode = '22023', hint = 'adult';
  end if;
  if theirs.photo_ok then
    raise exception 'The parent said yes' using errcode = '22023';
  end if;
  delete from private.event_links where event_id = p_event and person_id = p_person;
  insert into private.event_links (token_hash, event_id, person_id, made_by, expires_at, photos_only)
    values (extensions.digest(token, 'sha256'), p_event, p_person, auth.uid(), now() + interval '7 days', true);
  perform private.log_event('photo_link_made', p_event, p_person);
  return token;
end $$;

create function public.answer_photo_link(p_token text, p_ok boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare link private.event_links;
begin
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only the parent can answer' using errcode = '42501';
  end if;
  if p_ok is null then raise exception 'Yes or no' using errcode = '22023'; end if;
  -- In the same order as below.
  perform 1 from public.events e join private.event_links l on l.event_id = e.id
    where l.token_hash = extensions.digest(p_token, 'sha256') for no key update of e;
  perform 1 from public.event_signups s join private.event_links l on l.event_id = s.event_id and l.person_id = s.person_id
    where l.token_hash = extensions.digest(p_token, 'sha256') for update of s;
  delete from private.event_links l
    where l.token_hash = extensions.digest(p_token, 'sha256') and l.photos_only and private.event_link_is_good(l) returning * into link;
  if link.person_id is null then return false; end if;
  update public.event_signups set photo_ok = p_ok where event_id = link.event_id and person_id = link.person_id;
  insert into public.activity_log (action, person_id, details)
    select case when p_ok then 'photo_parent_yes' else 'photo_parent_no' end, link.person_id,
      jsonb_build_object('event', title, 'event_zh', title_zh, 'link_made_by', link.made_by) from public.events where id = link.event_id;
  return true;
end $$;

------------------------------------------------------------------------------
-- The parent's page
------------------------------------------------------------------------------
-- As before, and whether the app will ask their teen for medical details, whether to ask about photos, and whether to ask nothing else.
drop function public.read_event_link(text);
create function public.read_event_link(p_token text)
returns table (child_name text, is_camp boolean, title text, title_zh text, starts_at timestamptz, ends_at timestamptz, venue text, venue_zh text,
  about text, about_zh text, bring text, bring_zh text, fee_sen int, contact_name text, contact_phone text, asks_medical boolean, asks_photos boolean, photos_only boolean)
language sql stable security definer set search_path = '' as $$
  select p.name, e.is_camp, e.title, e.title_zh, e.starts_at, e.ends_at, e.venue, e.venue_zh,
    e.about, e.about_zh, e.bring, e.bring_zh, e.fee_sen, e.contact_name, e.contact_phone,
    e.is_camp and private.feature_on('camp_medical'), 
    private.feature_on('camp_album') and (select private.may_be_under_18(birth_year) from public.person_details where person_id = l.person_id), l.photos_only
  from private.event_links l join public.profiles p on p.id = l.person_id join public.events e on e.id = l.event_id
  where l.token_hash = extensions.digest(p_token, 'sha256') and private.event_link_is_good(l)
$$;

-- p_photo_ok is empty from a page that did not ask. The old one is dropped, because with both the old call would fit either.
drop function public.answer_event_link(text, boolean, text, text);
create function public.answer_event_link(p_token text, p_approve boolean, p_parent_name text, p_consent_version text, p_photo_ok boolean default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare link private.event_links;
begin
  -- As with joining: nobody with a Glow Gen account can answer for a parent, and the log keeps who made the link.
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only the parent can answer' using errcode = '42501';
  end if;
  if p_approve is null or coalesce(btrim(p_parent_name), '') = '' or coalesce(btrim(p_consent_version), '') = '' then
    raise exception 'Fill in your name and answer' using errcode = '22023';
  end if;
  -- Refused here, because an error from the table itself would show the parent's link holder the whole sign-up.
  if length(btrim(p_parent_name)) > 80 or length(p_consent_version) > 40 then
    raise exception 'Too long' using errcode = '22023';
  end if;
  -- The event first, because a no gives a place to someone else. Then the sign-up, in the same order as making a link, so the two never wait for each other.
  perform 1 from public.events e join private.event_links l on l.event_id = e.id
    where l.token_hash = extensions.digest(p_token, 'sha256') for no key update of e;
  perform 1 from public.event_signups s join private.event_links l on l.event_id = s.event_id and l.person_id = s.person_id
    where l.token_hash = extensions.digest(p_token, 'sha256') for update of s;
  delete from private.event_links l
    where l.token_hash = extensions.digest(p_token, 'sha256') and not l.photos_only and private.event_link_is_good(l) returning * into link;
  if link.person_id is null then
    return false;
  end if;
  update public.event_signups set parent_answer = p_approve, parent_name = btrim(p_parent_name), parent_consent = p_consent_version, parent_answered_at = now(),
      photo_ok = case when p_approve and private.feature_on('camp_album')
        and (select private.may_be_under_18(birth_year) from public.person_details where person_id = link.person_id) then p_photo_ok end
    where event_id = link.event_id and person_id = link.person_id;
  insert into public.activity_log (action, person_id, details)
    select case when p_approve then 'event_parent_approved' else 'event_parent_declined' end, link.person_id,
      jsonb_build_object('event', title, 'event_zh', title_zh, 'link_made_by', link.made_by) from public.events where id = link.event_id;
  return true;
end $$;

revoke execute on function private.can_use_album(), private.forget_photo_ok(), private.now_under_18(), public.create_photo_link(uuid, uuid), public.answer_photo_link(text, boolean), public.set_photo_ok(uuid, boolean), public.take_back_photo_ok(uuid, uuid),
  public.read_event_link(text), public.answer_event_link(text, boolean, text, text, boolean) from public, anon, authenticated;
grant execute on function private.can_use_album(), public.set_photo_ok(uuid, boolean), public.take_back_photo_ok(uuid, uuid), public.create_photo_link(uuid, uuid) to authenticated;
grant execute on function public.answer_photo_link(text, boolean), public.read_event_link(text), public.answer_event_link(text, boolean, text, text, boolean) to anon, authenticated;
-- A table read by named columns gives nothing of a new one until it is named too.
grant select (photo_ok) on public.event_signups to authenticated;
