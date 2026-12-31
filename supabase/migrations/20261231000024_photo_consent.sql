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
  if p_ok is null or not private.can_use_album() or not private.signed_up(p_event)
    or coalesce((select private.may_be_under_18(birth_year) from public.person_details where person_id = auth.uid()), true) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set photo_ok = p_ok where event_id = p_event and person_id = auth.uid();
end $$;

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
-- The parent's page
------------------------------------------------------------------------------
-- As before, and whether the app will ask their teen for medical details, and whether to ask about photos.
drop function public.read_event_link(text);
create function public.read_event_link(p_token text)
returns table (child_name text, is_camp boolean, title text, title_zh text, starts_at timestamptz, ends_at timestamptz, venue text, venue_zh text,
  about text, about_zh text, bring text, bring_zh text, fee_sen int, contact_name text, contact_phone text, asks_medical boolean, asks_photos boolean)
language sql stable security definer set search_path = '' as $$
  select p.name, e.is_camp, e.title, e.title_zh, e.starts_at, e.ends_at, e.venue, e.venue_zh,
    e.about, e.about_zh, e.bring, e.bring_zh, e.fee_sen, e.contact_name, e.contact_phone,
    e.is_camp and private.feature_on('camp_medical'), private.feature_on('camp_album')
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
    where l.token_hash = extensions.digest(p_token, 'sha256') and private.event_link_is_good(l) returning * into link;
  if link.person_id is null then
    return false;
  end if;
  update public.event_signups set parent_answer = p_approve, parent_name = btrim(p_parent_name), parent_consent = p_consent_version, parent_answered_at = now(),
      photo_ok = case when p_approve and private.feature_on('camp_album') then p_photo_ok end
    where event_id = link.event_id and person_id = link.person_id;
  insert into public.activity_log (action, person_id, details)
    select case when p_approve then 'event_parent_approved' else 'event_parent_declined' end, link.person_id,
      jsonb_build_object('event', title, 'event_zh', title_zh, 'link_made_by', link.made_by) from public.events where id = link.event_id;
  return true;
end $$;

revoke execute on function private.can_use_album(), private.forget_photo_ok(), public.set_photo_ok(uuid, boolean), public.take_back_photo_ok(uuid, uuid),
  public.read_event_link(text), public.answer_event_link(text, boolean, text, text, boolean) from public, anon, authenticated;
grant execute on function private.can_use_album(), public.set_photo_ok(uuid, boolean), public.take_back_photo_ok(uuid, uuid) to authenticated;
grant execute on function public.read_event_link(text), public.answer_event_link(text, boolean, text, text, boolean) to anon, authenticated;
