-- The prayer wall: what people ask prayer for, and how many have prayed.

create table public.prayer_requests (
  -- The app picks the id, so asking again after a lost connection cannot add a second one.
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- The cell they were in when they asked. It stays there if they move.
  cell_id uuid references public.cells (id) on delete cascade,
  for_everyone boolean not null default false,
  is_anonymous boolean not null default false,
  body text not null check (length(btrim(body)) between 1 and 300),
  created_at timestamptz not null default now(),
  -- Empty until it is answered. No words is an answer too.
  answer text check (length(answer) <= 100),
  answered_at timestamptz,
  check (for_everyone or cell_id is not null)
);
create index on public.prayer_requests (person_id);
create index on public.prayer_requests (cell_id);

create table public.prayers (
  request_id uuid not null references public.prayer_requests (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  primary key (request_id, person_id)
);
create index on public.prayers (person_id);

alter table public.prayer_requests enable row level security;
alter table public.prayers enable row level security;
revoke all on public.prayer_requests, public.prayers from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
create function private.can_use_prayer() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.is_active() and private.feature_on('prayer_wall'))
$$;

-- Your own cell, one you lead, or any cell for developers. Every rule that asks this also asks can_use_prayer.
create function private.prays_with(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.feature_on('cell_groups')
    and coalesce(p_cell = private.my_cell() or private.leads_cell(p_cell), false))
$$;

-- That cell's leaders and developers take a request down, and can find out who asked. Asked with can_use_prayer too.
create function private.minds_prayer(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or private.leads_cell(p_cell)
$$;

-- Your own always. Someone else's for 30 days after it was asked or answered, while their account is open.
create function private.sees_prayer(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_prayer() and exists (
    select 1 from public.prayer_requests r join public.profiles p on p.id = r.person_id
    where r.id = p_request and (r.person_id = auth.uid() or (p.status = 'active'
      and coalesce(r.answered_at, r.created_at) > now() - interval '30 days'
      and (r.for_everyone or private.prays_with(r.cell_id)))))
$$;

create function private.can_pray(p_request uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.sees_prayer(p_request)
    and exists (select 1 from public.prayer_requests where id = p_request and person_id <> auth.uid())
$$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
-- prayer_requests: the app can read only the id here, so nobody can ask this table who wrote something.
-- The words, and the name if it is shown, come from prayer_wall below.
-- Your own is named on its own line, because a request being added right now is not there to look up yet.
grant select (id), insert (id, for_everyone, is_anonymous, body), update (answer), delete on public.prayer_requests to authenticated;
create policy "see requests on your wall" on public.prayer_requests for select to authenticated
  using ((person_id = (select auth.uid()) and (select private.can_use_prayer())) or private.sees_prayer(id));
create policy "ask for yourself" on public.prayer_requests for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_use_prayer())
    and (for_everyone or private.prays_with(cell_id)));
create policy "answer your own" on public.prayer_requests for update to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_prayer()))
  with check (person_id = (select auth.uid()));
create policy "take down your own, or your cell's" on public.prayer_requests for delete to authenticated
  using ((select private.can_use_prayer()) and (person_id = (select auth.uid()) or private.minds_prayer(cell_id)));

-- prayers: your own only. Nobody sees who prayed, not even the person who asked or a developer.
grant select (request_id), insert (request_id), delete on public.prayers to authenticated;
create policy "see your own prayers" on public.prayers for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_prayer()));
create policy "pray for others" on public.prayers for insert to authenticated
  with check (person_id = (select auth.uid()) and private.can_pray(request_id));
create policy "take back your own prayer" on public.prayers for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.can_use_prayer()));

-- The cell is the one the asker is in, never one the app sends. Five a day is plenty, and stops anyone filling the wall.
create function private.ask_for_prayer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  new.cell_id := private.my_cell();
  -- One at a time for each person, so many at once are still counted.
  perform 1 from public.profiles where id = auth.uid() for no key update;
  if (select count(*) from public.prayer_requests
      where person_id = auth.uid() and id <> new.id and private.day_of(created_at) = private.day_of(now())) >= 5 then
    raise exception 'That is enough for one day' using errcode = '22023', hint = 'enough';
  end if;
  return new;
end $$;
create trigger ask_for_prayer before insert on public.prayer_requests
  for each row execute function private.ask_for_prayer();

-- Answered while it is up, it stays 30 more days. Once it has left the wall, an answer never brings it back.
create function private.answer_prayer() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.answer := btrim(new.answer);
  new.answered_at := case when new.answer is not null then coalesce(old.answered_at,
    case when old.created_at > now() - interval '30 days' then now() else old.created_at end) end;
  return new;
end $$;
create trigger answer_prayer before update on public.prayer_requests
  for each row execute function private.answer_prayer();

-- Taking down someone else's is logged, without who asked or what it said.
create function private.log_prayer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and auth.uid() <> old.person_id then
    perform private.log('prayer_removed', null, old.cell_id);
  end if;
  return null;
end $$;
create trigger log_prayer after delete on public.prayer_requests
  for each row execute function private.log_prayer();

------------------------------------------------------------------------------
-- What the app asks for
------------------------------------------------------------------------------
-- Everything on your wall, the newest first.
-- name, avatar: empty when someone asked without their name, unless it was you.
-- cell_*: only for a cell you pray with, or your own request. Without this, "someone" from another cell would be easier to guess.
-- others: how many people prayed, not counting you. minds: you may take it down. off_wall: only you see it now.
create function public.prayer_wall()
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
  where private.sees_prayer(r.id)
  order by r.created_at desc, r.id
$$;

-- For a leader who is worried about someone, in two steps, because the log must keep every look.
-- In one step, asking for the name in a form that fails would show it in the error and undo the log entry.
create function private.asker_of(p_request uuid) returns public.prayer_requests
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.prayer_requests;
begin
  select * into r from public.prayer_requests where id = p_request;
  if r.id is null or not r.is_anonymous or not private.minds_prayer(r.cell_id) or not private.sees_prayer(r.id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return r;
end $$;

-- First the look is logged, with the request but not who asked it.
create function public.note_look(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.prayer_requests := private.asker_of(p_request);
begin
  perform private.log('prayer_asker_seen', null, r.cell_id, jsonb_build_object('request', r.id));
end $$;

-- Then the name, only to whoever just logged a look at this one.
create function public.who_asked(p_request uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.prayer_requests := private.asker_of(p_request);
begin
  if not exists (select 1 from public.activity_log where action = 'prayer_asker_seen' and actor_id = auth.uid()
      and details->>'request' = r.id::text and at > now() - interval '10 minutes') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return (select name from public.profiles where id = r.person_id);
end $$;

------------------------------------------------------------------------------
-- Who may call what
------------------------------------------------------------------------------
revoke execute on function private.can_use_prayer(), private.prays_with(uuid), private.minds_prayer(uuid), private.sees_prayer(uuid),
  private.can_pray(uuid), private.asker_of(uuid), private.ask_for_prayer(), private.answer_prayer(), private.log_prayer() from public, anon, authenticated;
grant execute on function private.can_use_prayer(), private.prays_with(uuid), private.minds_prayer(uuid), private.sees_prayer(uuid),
  private.can_pray(uuid) to authenticated;
revoke execute on function public.prayer_wall(), public.note_look(uuid), public.who_asked(uuid) from public, anon, authenticated;
grant execute on function public.prayer_wall(), public.note_look(uuid), public.who_asked(uuid) to authenticated;
