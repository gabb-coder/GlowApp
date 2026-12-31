-- What camp leaders need to know to keep someone safe at a camp. Kept apart from the sign-up, because fewer people see it, for less time.

create table public.camp_medical (
  event_id uuid not null,
  person_id uuid not null,
  -- They ticked "nothing to tell", which is not the same as not filling this in.
  nothing boolean not null,
  conditions text not null default '' check (length(conditions) <= 500),
  medicines text not null default '' check (length(medicines) <= 500),
  contact_name text not null check (length(btrim(contact_name)) between 1 and 80),
  contact_relation text not null check (length(btrim(contact_relation)) between 1 and 40),
  contact_phone text not null check (contact_phone <> ''),
  saved_at timestamptz not null default now(),
  primary key (event_id, person_id),
  -- Taken off the list, or removed from Glow Gen, and these go too.
  foreign key (event_id, person_id) references public.event_signups (event_id, person_id) on delete cascade,
  check (nothing = (btrim(conditions) = '' and btrim(medicines) = ''))
);
create index on public.camp_medical (person_id);
alter table public.camp_medical alter column event_id set statistics 0, alter column person_id set statistics 0, alter column nothing set statistics 0,
  alter column conditions set statistics 0, alter column medicines set statistics 0, alter column contact_name set statistics 0,
  alter column contact_relation set statistics 0, alter column contact_phone set statistics 0, alter column saved_at set statistics 0;
alter table public.camp_medical enable row level security;
revoke all on public.camp_medical from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
create function private.can_use_medical() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_events() and (private.feature_on('camp_medical') or private.is_developer())
$$;

-- On their way to the camp, or there: with a place, and no parent's no.
create function private.goes_to(p_event uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.event_signups
    where event_id = p_event and person_id = p_person and waiting_since is null and parent_answer is distinct from false)
$$;

create function private.fills_medical(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_medical() and private.goes_to(p_event, auth.uid()) and exists (select 1 from public.events
    where id = p_event and is_camp and opened_at is not null and cancelled_at is null and ends_at > now())
$$;

-- Camp leaders and developers, until 7 days after the camp.
create function private.minds_medical(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.leads_camp() and private.can_use_medical() and exists (select 1 from public.events
    where id = p_event and is_camp and cancelled_at is null and ends_at > now() - interval '7 days')
$$;

------------------------------------------------------------------------------
-- Your own only, even for camp leaders and developers. They go through the actions below, which are logged.
------------------------------------------------------------------------------
grant select, delete on public.camp_medical to authenticated;
create policy "see your own medical details" on public.camp_medical for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_medical()));
create policy "clear your own medical details" on public.camp_medical for delete to authenticated
  using (person_id = (select auth.uid()) and private.fills_medical(event_id));

-- Nobody needs these once a camp is well over, is not happening, or is not a camp any more.
create function private.clear_camp_medical() returns void
language sql security definer set search_path = '' as $$
  delete from public.camp_medical m using public.events e
  where e.id = m.event_id and (e.ends_at <= now() - interval '7 days' or e.cancelled_at is not null or not e.is_camp)
$$;

create function private.camp_medical_over() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'events' then
    perform private.clear_camp_medical();
  else
    delete from public.camp_medical where event_id = new.event_id and person_id = new.person_id;
  end if;
  return null;
end $$;
create trigger medical_not_needed after update of cancelled_at, is_camp on public.events
  for each row when (new.cancelled_at is not null or (old.is_camp and not new.is_camp)) execute function private.camp_medical_over();
create trigger medical_not_needed after update of parent_answer on public.event_signups
  for each row when (new.parent_answer = false) execute function private.camp_medical_over();

create function public.save_camp_medical(p_event uuid, p_nothing boolean, p_conditions text, p_medicines text,
  p_contact_name text, p_contact_relation text, p_contact_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  ill text := case when p_nothing then '' else btrim(coalesce(p_conditions, '')) end;
  takes text := case when p_nothing then '' else btrim(coalesce(p_medicines, '')) end;
  phone text := private.tidy_phone(p_contact_phone);
begin
  perform private.clear_camp_medical();
  -- Held, so someone being taken off the list cannot leave these behind.
  perform 1 from public.event_signups where event_id = p_event and person_id = auth.uid() for key share;
  if not private.fills_medical(p_event) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if not coalesce(p_nothing, false) and ill = '' and takes = '' then
    raise exception 'Fill it in, or tick nothing to tell' using errcode = '22023', hint = 'empty';
  end if;
  if coalesce(btrim(p_contact_name), '') = '' or coalesce(btrim(p_contact_relation), '') = '' then
    raise exception 'Fill in who to call' using errcode = '22023', hint = 'contact';
  end if;
  if phone = '' then
    raise exception 'Check the phone' using errcode = '22023', hint = 'phone';
  end if;
  -- Refused here, because an error from the table itself would repeat the details.
  if length(ill) > 500 or length(takes) > 500 or length(btrim(p_contact_name)) > 80 or length(btrim(p_contact_relation)) > 40 then
    raise exception 'Too long' using errcode = '22023';
  end if;
  insert into public.camp_medical (event_id, person_id, nothing, conditions, medicines, contact_name, contact_relation, contact_phone)
    values (p_event, auth.uid(), coalesce(p_nothing, false), ill, takes, btrim(p_contact_name), btrim(p_contact_relation), phone)
    on conflict (event_id, person_id) do update set nothing = excluded.nothing, conditions = excluded.conditions, medicines = excluded.medicines,
      contact_name = excluded.contact_name, contact_relation = excluded.contact_relation, contact_phone = excluded.contact_phone, saved_at = now();
end $$;

------------------------------------------------------------------------------
-- For camp leaders and developers
------------------------------------------------------------------------------
-- Whether each person has filled it in, and no more: details, nothing or empty.
create function public.camp_medical_states(p_event uuid)
returns table (person_id uuid, state text)
language sql stable security definer set search_path = '' as $$
  select s.person_id, case when m.person_id is null then 'empty' when m.nothing then 'nothing' else 'details' end
  from public.event_signups s left join public.camp_medical m on m.event_id = s.event_id and m.person_id = s.person_id
  where s.event_id = p_event and private.minds_medical(p_event) and private.goes_to(p_event, s.person_id)
$$;

-- The log says who looked, at whose, for which camp. Never what it said.
create function private.log_camp(p_action text, p_event uuid, p_person uuid, p_more jsonb default '{}') returns void
language sql security definer set search_path = '' as $$
  select private.log(p_action, p_person, null, (select jsonb_build_object('event', title, 'event_zh', title_zh, 'event_id', id) || p_more from public.events where id = p_event))
$$;
create function private.just_looked(p_action text, p_event uuid, p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.activity_log where action = p_action and actor_id = auth.uid() and person_id is not distinct from p_person
    and details->>'event_id' = p_event::text and at > now() - interval '10 minutes')
$$;

-- In two steps, as on the prayer wall: the look is stored first, so no error can undo it. Then the details, only to whoever just logged a look.
create function public.note_medical_look(p_event uuid, p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.clear_camp_medical();
  if not private.minds_medical(p_event) or not private.goes_to(p_event, p_person)
    or not exists (select 1 from public.camp_medical where event_id = p_event and person_id = p_person) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform private.log_camp('camp_medical_seen', p_event, p_person);
end $$;

create function public.camp_medical_of(p_event uuid, p_person uuid)
returns table (nothing boolean, conditions text, medicines text, contact_name text, contact_relation text, contact_phone text, saved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.minds_medical(p_event) or not private.goes_to(p_event, p_person) or not private.just_looked('camp_medical_seen', p_event, p_person) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query select m.nothing, m.conditions, m.medicines, m.contact_name, m.contact_relation, m.contact_phone, m.saved_at
    from public.camp_medical m where m.event_id = p_event and m.person_id = p_person;
end $$;

-- One list of who to call, from the morning the camp starts until it ends.
create function private.camp_is_on(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.minds_medical(p_event) and exists (select 1 from public.events
    where id = p_event and opened_at is not null and private.day_of(starts_at) <= private.today() and ends_at > now())
$$;

create function public.note_contacts_look(p_event uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.clear_camp_medical();
  if not private.camp_is_on(p_event) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform private.log_camp('camp_contacts_seen', p_event, null);
end $$;

-- It says that someone takes medicines, not which. Those are in their own details.
create function public.camp_contacts(p_event uuid)
returns table (person_id uuid, name text, state text, conditions text, takes_medicines boolean, contact_name text, contact_relation text, contact_phone text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.camp_is_on(p_event) or not private.just_looked('camp_contacts_seen', p_event, null) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query select p.id, p.name, t.state, coalesce(m.conditions, ''), coalesce(m.medicines <> '', false), m.contact_name, m.contact_relation, m.contact_phone
    from public.camp_medical_states(p_event) t join public.profiles p on p.id = t.person_id
      left join public.camp_medical m on m.event_id = p_event and m.person_id = p.id
    order by p.name, p.id;
end $$;

revoke execute on function private.can_use_medical(), private.goes_to(uuid, uuid), private.fills_medical(uuid), private.minds_medical(uuid),
  private.clear_camp_medical(), private.camp_medical_over(), private.log_camp(text, uuid, uuid, jsonb), private.just_looked(text, uuid, uuid), private.camp_is_on(uuid),
  public.save_camp_medical(uuid, boolean, text, text, text, text, text), public.camp_medical_states(uuid), public.note_medical_look(uuid, uuid),
  public.camp_medical_of(uuid, uuid), public.note_contacts_look(uuid), public.camp_contacts(uuid) from public, anon, authenticated;
grant execute on function private.can_use_medical(), private.fills_medical(uuid) to authenticated;
grant execute on function public.save_camp_medical(uuid, boolean, text, text, text, text, text), public.camp_medical_states(uuid), public.note_medical_look(uuid, uuid),
  public.camp_medical_of(uuid, uuid), public.note_contacts_look(uuid), public.camp_contacts(uuid) to authenticated;
