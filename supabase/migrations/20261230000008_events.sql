-- Events and camp: what is on, who has signed up, a parent's yes, and payment.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  is_camp boolean not null,
  title text not null check (length(btrim(title)) between 1 and 80),
  title_zh text not null default '' check (length(title_zh) <= 80),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  venue text not null check (length(btrim(venue)) between 1 and 120),
  venue_zh text not null default '' check (length(venue_zh) <= 120),
  about text not null default '' check (length(about) <= 2000),
  about_zh text not null default '' check (length(about_zh) <= 2000),
  -- One thing on each line.
  bring text not null default '' check (length(bring) <= 2000),
  bring_zh text not null default '' check (length(bring_zh) <= 2000),
  -- Empty when people can just come.
  signup_until timestamptz,
  -- Under-18s need a parent's yes for this. Always so for a camp.
  needs_parent boolean not null default true,
  -- In sen, so RM 180 is 18000. Empty when it is free.
  fee_sen int check (fee_sen between 100 and 1000000),
  -- The bank account to transfer to.
  pay_to text not null default '' check (length(pay_to) <= 300),
  -- The weekday someone checks receipts, so people know when to look again. Sunday is 0.
  receipts_on smallint check (receipts_on between 0 and 6),
  contact_name text not null default '' check (length(contact_name) <= 60),
  contact_phone text not null default '',
  -- Empty while it is a draft that only camp leaders see.
  opened_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- Catches a mistyped year, which would keep parents' phones on show.
  check (ends_at <= starts_at + interval '31 days'),
  check (signup_until <= starts_at),
  check (needs_parent or not is_camp),
  check (fee_sen is null or (signup_until is not null and btrim(pay_to) <> ''))
);

create table public.event_signups (
  event_id uuid not null references public.events (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Dietary needs and allergies. Empty means none.
  food text not null default '' check (length(food) <= 300),
  signed_at timestamptz not null default now(),
  -- Empty until a parent answers. Only their link sets these.
  parent_answer boolean,
  parent_name text check (length(btrim(parent_name)) between 1 and 80),
  parent_consent text check (length(parent_consent) <= 40),
  parent_answered_at timestamptz,
  -- A file in the receipts bucket, in this person's own folder.
  receipt text check (receipt like person_id || '/%'),
  receipt_at timestamptz,
  -- A camp leader has asked for another one.
  receipt_refused boolean not null default false,
  paid_at timestamptz,
  -- The cost on the day it was confirmed, because the cost can change later.
  paid_sen int,
  primary key (event_id, person_id),
  check ((paid_at is null) = (paid_sen is null)),
  check ((parent_answer is null) = (parent_answered_at is null))
);
create index on public.event_signups (person_id);

-- Only a fingerprint of the link is kept, so reading this table cannot approve anyone.
create table private.event_links (
  token_hash bytea primary key,
  event_id uuid not null,
  person_id uuid not null,
  made_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null,
  unique (event_id, person_id),
  foreign key (event_id, person_id) references public.event_signups (event_id, person_id) on delete cascade
);
create index on private.event_links (made_by);

alter table public.events enable row level security;
alter table public.event_signups enable row level security;
alter table private.event_links enable row level security;
revoke all on public.events, public.event_signups from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
create function private.can_use_events() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and (private.feature_on('events_and_camp') or private.is_developer())
$$;

create function private.leads_camp() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.can_use_events() and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.level = 'leader' and a.area = 'camp'))
$$;

create function private.signed_up(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_signups where event_id = p_event and person_id = auth.uid())
$$;

create function private.can_sign_up(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events() and exists (select 1 from public.events
    where id = p_event and opened_at is not null and cancelled_at is null and signup_until > now())
$$;

-- It is still going to happen, and you can use this part of the app.
create function private.event_ahead(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events() and exists (select 1 from public.events
    where id = p_event and opened_at is not null and cancelled_at is null and starts_at > now())
$$;

-- What a parent has said about this event: none (not needed), waiting, approved or declined.
create function private.event_parent(s public.event_signups) returns text
language sql stable security definer set search_path = '' as $$
  select case when s.parent_answer then 'approved' when s.parent_answer = false then 'declined'
    when (select needs_parent from public.events where id = s.event_id)
      and (select private.may_be_under_18(birth_year) from public.person_details where person_id = s.person_id) then 'waiting'
    else 'none' end
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- events: everyone once open. Drafts only by camp leaders and developers. A cancelled one is still seen by
-- whoever signed up, so they know. Cancelled, never deleted. A cancelled one stays that way, and so does one that is over:
-- moving its end would show camp leaders the parents' phones again.
grant select on public.events to authenticated;
grant insert (id, is_camp, title, title_zh, starts_at, ends_at, venue, venue_zh, about, about_zh, bring, bring_zh,
  signup_until, needs_parent, fee_sen, pay_to, receipts_on, contact_name, contact_phone) on public.events to authenticated;
grant update (is_camp, title, title_zh, starts_at, ends_at, venue, venue_zh, about, about_zh, bring, bring_zh,
  signup_until, needs_parent, fee_sen, pay_to, receipts_on, contact_name, contact_phone, opened_at, cancelled_at) on public.events to authenticated;
create policy "see open events" on public.events for select to authenticated
  using ((select private.leads_camp()) or (opened_at is not null and (select private.can_use_events())
    and (cancelled_at is null or private.signed_up(id))));
create policy "camp leaders add events" on public.events for insert to authenticated
  with check ((select private.leads_camp()));
create policy "camp leaders change events" on public.events for update to authenticated
  using ((select private.leads_camp()) and cancelled_at is null and (opened_at is null or ends_at > now()))
  with check ((select private.leads_camp()));

-- event_signups: your own, and all of them for camp leaders and developers. Nobody else sees who is going.
-- You sign up only yourself. A parent's answer, the receipt and the payment are set only by the actions below.
grant select, delete on public.event_signups to authenticated;
grant insert (event_id, food) on public.event_signups to authenticated;
grant update (food) on public.event_signups to authenticated;
create policy "see your own sign-ups" on public.event_signups for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_events()));
create policy "camp leaders see sign-ups" on public.event_signups for select to authenticated
  using ((select private.leads_camp()));
create policy "sign yourself up" on public.event_signups for insert to authenticated
  with check (person_id = (select auth.uid()) and private.can_sign_up(event_id));
create policy "change your own form" on public.event_signups for update to authenticated
  using (person_id = (select auth.uid()) and private.event_ahead(event_id))
  with check (person_id = (select auth.uid()));
-- Once money has moved, a camp leader has to do it. A parent's no stays, so signing up again cannot wipe it out.
create policy "take back your own sign-up" on public.event_signups for delete to authenticated
  using (person_id = (select auth.uid()) and private.event_ahead(event_id)
    and receipt is null and paid_at is null and parent_answer is distinct from false);
create policy "camp leaders remove sign-ups" on public.event_signups for delete to authenticated
  using ((select private.leads_camp()) and (parent_answer is distinct from false or (select private.is_developer())));

------------------------------------------------------------------------------
-- Receipts. Each person has a folder of their own, named after their id.
------------------------------------------------------------------------------
create function private.receipt_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_signups where receipt = p_name)
$$;

-- Only for something you still have to pay for, and never more than ten files that no sign-up uses.
create function private.may_add_receipt(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events()
    and p_name ~ ('^' || auth.uid() || '/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$')
    and exists (select 1 from public.event_signups s join public.events e on e.id = s.event_id
      where s.person_id = auth.uid() and s.paid_at is null and e.fee_sen is not null and e.cancelled_at is null)
    and (select count(*) from storage.objects where bucket_id = 'receipts' and name like auth.uid() || '/%' and not private.receipt_in_use(name)) < 10
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('receipts', 'receipts', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
create policy "open your own receipts" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and ((select private.leads_camp())
    or (name like (select auth.uid()) || '/%' and (select private.can_use_events()))));
-- Only a plain upload. A link to upload with later would skip these rules, and could swap a receipt after it was checked.
create policy "add your own receipt" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and storage.allow_only_operation('object.upload') and private.may_add_receipt(name));
-- The same for chord sheets, which nobody may replace either.
alter policy "worship leaders add chord sheets" on storage.objects
  with check (bucket_id = 'chord-sheets' and storage.allow_only_operation('object.upload') and (select private.writes_worship()));
-- One that a sign-up no longer uses is cleared away.
create policy "clear away unused receipts" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and ((select private.leads_camp())
    or (name like (select auth.uid()) || '/%' and (select private.can_use_events())))
    and not private.receipt_in_use(name));

-- Sent once a parent has said yes, if one is needed. It can be swapped until a camp leader has checked it.
create function public.send_receipt(p_event uuid, p_file text) returns void
language plpgsql security definer set search_path = '' as $$
declare mine public.event_signups;
begin
  select * into mine from public.event_signups where event_id = p_event and person_id = auth.uid() for update;
  if mine.person_id is null or not private.can_use_events() or mine.paid_at is not null
    or private.event_parent(mine) not in ('none', 'approved')
    or not exists (select 1 from public.events where id = p_event and fee_sen is not null and opened_at is not null and cancelled_at is null)
    or not coalesce(p_file like auth.uid() || '/%', false)
    or not exists (select 1 from storage.objects where bucket_id = 'receipts' and name = p_file) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.event_signups set receipt = p_file, receipt_at = now(), receipt_refused = false
    where event_id = p_event and person_id = auth.uid();
end $$;

------------------------------------------------------------------------------
-- For camp leaders and developers
------------------------------------------------------------------------------
create function private.require_camp_leader() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.leads_camp() then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

create function private.log_event(p_action text, p_event uuid, p_person uuid default null) returns void
language sql security definer set search_path = '' as $$
  select private.log(p_action, p_person, null, (select jsonb_build_object('event', title, 'event_zh', title_zh) from public.events where id = p_event))
$$;

create function private.tidy_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if btrim(new.contact_phone) <> '' then
    new.contact_phone := private.tidy_phone(new.contact_phone);
    if new.contact_phone = '' then raise exception 'Check the phone' using errcode = '22023'; end if;
  else
    new.contact_phone := '';
  end if;
  if tg_op = 'UPDATE' then
    -- Once open it stays open, and the database's clock says when.
    new.opened_at := case when old.opened_at is not null then old.opened_at when new.opened_at is not null then now() end;
    new.cancelled_at := case when new.cancelled_at is not null then now() end;
    if new.signup_until is null and exists (select 1 from public.event_signups where event_id = new.id) then
      raise exception 'People have signed up' using errcode = '23514';
    end if;
    -- Once it has started it cannot start another day, and an open one cannot be moved into the past.
    if old.opened_at is not null and new.starts_at <> old.starts_at and least(old.starts_at, new.starts_at) <= now() then
      raise exception 'It has started' using errcode = '23514';
    end if;
    -- Nor ended early by a slip, because one that is over can no longer be put right.
    if old.opened_at is not null and new.ends_at <> old.ends_at and new.ends_at <= now() then
      raise exception 'That time has passed' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
create trigger tidy_event before insert or update on public.events
  for each row execute function private.tidy_event();

create function private.log_event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  zone constant text := 'Asia/Kuala_Lumpur';
begin
  if tg_op = 'INSERT' then
    perform private.log_event('event_made', new.id);
    return null;
  end if;
  -- Not once it has started, because by then nobody can ask a parent again.
  if old.starts_at > now() and ((new.starts_at at time zone zone)::date <> (old.starts_at at time zone zone)::date
    or (new.ends_at at time zone zone)::date <> (old.ends_at at time zone zone)::date) then
    -- Parents answered for other days, so ask again. Links first: an answer on its way in finds its link gone.
    delete from private.event_links where event_id = new.id;
    update public.event_signups set parent_answer = null, parent_name = null, parent_consent = null, parent_answered_at = null
      where event_id = new.id and parent_answer;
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
create trigger log_event_change after insert or update on public.events
  for each row execute function private.log_event_change();

create function private.log_removed_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Someone who takes back a sign-up of their own is not logged, unless money may have moved.
  if auth.uid() <> old.person_id or (auth.uid() is not null and (old.receipt is not null or old.paid_at is not null)) then perform private.log_event('event_person_removed', old.event_id, old.person_id); end if;
  return null;
end $$;
create trigger log_removed_signup after delete on public.event_signups
  for each row execute function private.log_removed_signup();

-- Everyone who has signed up, across cells. A parent's phone is here from the sign-up until the event is over,
-- so camp leaders can ask them, and reach them during it.
create function public.event_people(p_event uuid)
returns table (id uuid, name text, avatar smallint, active boolean, cell_name text, cell_name_zh text, signed_at timestamptz, food text,
  parent text, parent_name text, parent_answered_at timestamptz, parent_phone text,
  receipt text, receipt_at timestamptz, receipt_refused boolean, paid_at timestamptz, paid_sen int)
language sql stable security definer set search_path = '' as $$
  select p.id, p.name, p.avatar, p.status = 'active', c.name, c.name_zh, s.signed_at, s.food,
    a.parent, s.parent_name, s.parent_answered_at,
    case when a.parent <> 'none' and e.ends_at > now() then (select parent_phone from public.parent_approvals where person_id = p.id) end,
    s.receipt, s.receipt_at, s.receipt_refused, s.paid_at, s.paid_sen
  from public.event_signups s join public.events e on e.id = s.event_id join public.profiles p on p.id = s.person_id
    left join public.cells c on c.id = p.cell_id, lateral (select private.event_parent(s) as parent) a
  where s.event_id = p_event and private.leads_camp()
  order by p.name
$$;

-- p_receipt is the one the leader looked at, so a receipt swapped meanwhile is never accepted unseen.
-- "paid" also works with none, for someone who paid another way. "again" asks for another receipt. "unpaid" puts a mistake right.
-- Never your own: another camp leader or a developer checks that.
create function public.check_payment(p_event uuid, p_person uuid, p_receipt text, p_answer text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  theirs public.event_signups;
  fee int := (select fee_sen from public.events where id = p_event);
begin
  perform private.require_camp_leader();
  select * into theirs from public.event_signups where event_id = p_event and person_id = p_person for update;
  if theirs.person_id is null or p_person = auth.uid() or fee is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if theirs.receipt is distinct from p_receipt then
    raise exception 'The receipt has changed' using errcode = '22023';
  end if;
  if p_answer = 'paid' and theirs.paid_at is null then
    update public.event_signups set paid_at = now(), paid_sen = fee, receipt_refused = false where event_id = p_event and person_id = p_person;
    perform private.log_event('event_paid', p_event, p_person);
  elsif p_answer = 'unpaid' and theirs.paid_at is not null then
    update public.event_signups set paid_at = null, paid_sen = null where event_id = p_event and person_id = p_person;
    perform private.log_event('event_unpaid', p_event, p_person);
  elsif p_answer = 'again' and theirs.paid_at is null and theirs.receipt is not null then
    update public.event_signups set receipt = null, receipt_at = null, receipt_refused = true where event_id = p_event and person_id = p_person;
    perform private.log_event('event_receipt_refused', p_event, p_person);
  end if;
end $$;

------------------------------------------------------------------------------
-- A parent's yes for this event, separate from their yes to the account
------------------------------------------------------------------------------
-- After a parent has said no, only a developer can ask again.
create function public.create_event_link(p_event uuid, p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  token text := encode(extensions.gen_random_bytes(32), 'hex');
  theirs public.event_signups;
begin
  perform private.require_camp_leader();
  select * into theirs from public.event_signups where event_id = p_event and person_id = p_person for update;
  if theirs.person_id is null or p_person = auth.uid() or not private.event_ahead(p_event) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if theirs.parent_answer = false and not private.is_developer() then
    raise exception 'The parent said no. Only a developer can ask again' using errcode = '42501';
  end if;
  if private.event_parent(theirs) not in ('waiting', 'declined') then
    raise exception 'Nobody is waiting here' using errcode = '22023';
  end if;
  update public.event_signups set parent_answer = null, parent_name = null, parent_consent = null, parent_answered_at = null
    where event_id = p_event and person_id = p_person;
  delete from private.event_links where event_id = p_event and person_id = p_person;
  insert into private.event_links (token_hash, event_id, person_id, made_by, expires_at)
    values (extensions.digest(token, 'sha256'), p_event, p_person, auth.uid(), now() + interval '7 days');
  perform private.log_event('event_link_made', p_event, p_person);
  return token;
end $$;

-- A link works only while the person who made it could still make it, and the event is still to come.
create function private.event_link_is_good(l private.event_links) returns boolean
language sql stable security definer set search_path = '' as $$
  select l.expires_at > now()
    and exists (select 1 from public.events where id = l.event_id and opened_at is not null and cancelled_at is null and starts_at > now())
    and exists (select 1 from public.profiles m where m.id = l.made_by and m.status = 'active'
      and (m.level = 'developer' or (m.level = 'leader' and private.feature_on('events_and_camp')
        and exists (select 1 from public.leader_areas a where a.person_id = m.id and a.area = 'camp'))))
$$;

-- These work without signing in. The link is the key.
create function public.read_event_link(p_token text)
returns table (child_name text, is_camp boolean, title text, title_zh text, starts_at timestamptz, ends_at timestamptz, venue text, venue_zh text,
  about text, about_zh text, bring text, bring_zh text, fee_sen int, contact_name text, contact_phone text)
language sql stable security definer set search_path = '' as $$
  select p.name, e.is_camp, e.title, e.title_zh, e.starts_at, e.ends_at, e.venue, e.venue_zh,
    e.about, e.about_zh, e.bring, e.bring_zh, e.fee_sen, e.contact_name, e.contact_phone
  from private.event_links l join public.profiles p on p.id = l.person_id join public.events e on e.id = l.event_id
  where l.token_hash = extensions.digest(p_token, 'sha256') and private.event_link_is_good(l)
$$;

create function public.answer_event_link(p_token text, p_approve boolean, p_parent_name text, p_consent_version text) returns boolean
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
  -- The sign-up first, in the same order as making a link, so the two never wait for each other.
  perform 1 from public.event_signups s join private.event_links l on l.event_id = s.event_id and l.person_id = s.person_id
    where l.token_hash = extensions.digest(p_token, 'sha256') for update of s;
  delete from private.event_links l
    where l.token_hash = extensions.digest(p_token, 'sha256') and private.event_link_is_good(l) returning * into link;
  if link.person_id is null then
    return false;
  end if;
  update public.event_signups set parent_answer = p_approve, parent_name = btrim(p_parent_name), parent_consent = p_consent_version, parent_answered_at = now()
    where event_id = link.event_id and person_id = link.person_id;
  insert into public.activity_log (action, person_id, details)
    select case when p_approve then 'event_parent_approved' else 'event_parent_declined' end, link.person_id,
      jsonb_build_object('event', title, 'event_zh', title_zh, 'link_made_by', link.made_by) from public.events where id = link.event_id;
  return true;
end $$;

-- The same for the link that opens an account: a name that is too long is refused before it reaches the table,
-- whose error would show the parent's phone. Nothing else here has changed.
create or replace function public.answer_parent_link(p_token text, p_approve boolean, p_parent_name text, p_consent_version text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  child uuid;
  maker uuid;
begin
  if exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only the parent can answer' using errcode = '42501';
  end if;
  if p_approve is null or coalesce(btrim(p_parent_name), '') = '' or coalesce(btrim(p_consent_version), '') = '' then
    raise exception 'Fill in your name and answer' using errcode = '22023';
  end if;
  if length(btrim(p_parent_name)) > 80 or length(p_consent_version) > 40 then
    raise exception 'Too long' using errcode = '22023';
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
  insert into public.activity_log (action, person_id, details)
  values (case when p_approve then 'parent_approved' else 'parent_declined' end, child,
    jsonb_build_object('link_made_by', maker));
  return true;
end $$;

------------------------------------------------------------------------------
-- Who may call what
------------------------------------------------------------------------------
revoke execute on function private.can_use_events(), private.leads_camp(), private.signed_up(uuid), private.can_sign_up(uuid), private.event_ahead(uuid),
  private.event_parent(public.event_signups), private.may_add_receipt(text), private.receipt_in_use(text), private.require_camp_leader(),
  private.log_event(text, uuid, uuid), private.tidy_event(), private.log_event_change(), private.log_removed_signup(),
  private.event_link_is_good(private.event_links) from public, anon, authenticated;
grant execute on function private.can_use_events(), private.leads_camp(), private.signed_up(uuid), private.can_sign_up(uuid), private.event_ahead(uuid),
  private.may_add_receipt(text), private.receipt_in_use(text) to authenticated;
revoke execute on function public.send_receipt(uuid, text), public.event_people(uuid), public.check_payment(uuid, uuid, text, text),
  public.create_event_link(uuid, uuid), public.read_event_link(text), public.answer_event_link(text, boolean, text, text) from public, anon, authenticated;
grant execute on function public.send_receipt(uuid, text), public.event_people(uuid), public.check_payment(uuid, uuid, text, text),
  public.create_event_link(uuid, uuid) to authenticated;
grant execute on function public.read_event_link(text), public.answer_event_link(text, boolean, text, text) to anon, authenticated;
