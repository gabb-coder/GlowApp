-- Glow Gen, stage 1: who can see and change what.
-- Row level security is on for every table. With no matching policy the answer is nothing.

alter table public.cells enable row level security;
alter table public.profiles enable row level security;
alter table public.person_details enable row level security;
alter table public.leader_areas enable row level security;
alter table public.parent_approvals enable row level security;
alter table public.invite_codes enable row level security;
alter table public.owner enable row level security;
alter table public.cell_meetings enable row level security;
alter table public.study_questions enable row level security;
alter table public.meeting_replies enable row level security;
alter table public.feature_switches enable row level security;
alter table public.activity_log enable row level security;
alter table private.parent_links enable row level security;
alter table private.password_links enable row level security;
alter table private.invite_tries enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask. Each one is false or empty for anyone not active,
-- so a waiting or paused person fails every rule built on them.
------------------------------------------------------------------------------
create function private.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'active')
$$;

create function private.is_developer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
    where id = auth.uid() and status = 'active' and level = 'developer')
$$;

create function private.my_cell() returns uuid
language sql stable security definer set search_path = '' as $$
  select cell_id from public.profiles where id = auth.uid() and status = 'active'
$$;

create function private.leads_cell(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.status = 'active' and p.level = 'leader'
      and a.area = 'cell' and a.cell_id = p_cell)
$$;

create function private.feature_on(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_on from public.feature_switches where key = p_key), false)
$$;

-- Reads across people without tripping over the rules on profiles.
create function private.leads_person(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = p_person and private.leads_cell(cell_id))
$$;

grant usage on schema private to authenticated;
grant execute on function private.is_active(), private.is_developer(), private.my_cell(),
  private.leads_cell(uuid), private.feature_on(text), private.leads_person(uuid) to authenticated;

------------------------------------------------------------------------------
-- Rules, table by table
------------------------------------------------------------------------------
-- profiles: yourself; active people in your cell; everyone in a cell you lead; developers see all.
grant select on public.profiles to authenticated;
grant update (language) on public.profiles to authenticated;
create policy "see yourself" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "see active people in your cell" on public.profiles for select to authenticated
  using (status = 'active' and cell_id = (select private.my_cell())
    and (select private.feature_on('cell_groups')));
-- People waiting for a parent stay visible with cell groups off, so joining keeps working.
create policy "leaders see their cell" on public.profiles for select to authenticated
  using (private.leads_cell(cell_id)
    and (status = 'waiting_for_parent' or (select private.feature_on('cell_groups'))));
create policy "developers see everyone" on public.profiles for select to authenticated
  using ((select private.is_developer()));
create policy "set your own language" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- person_details: yourself and developers.
grant select on public.person_details to authenticated;
create policy "see your own details" on public.person_details for select to authenticated
  using (person_id = (select auth.uid()) and (select private.is_active()));
create policy "developers see details" on public.person_details for select to authenticated
  using ((select private.is_developer()));

-- leader_areas: your own and developers.
grant select on public.leader_areas to authenticated;
create policy "see your own areas" on public.leader_areas for select to authenticated
  using (person_id = (select auth.uid()) and (select private.is_active()));
create policy "developers see areas" on public.leader_areas for select to authenticated
  using ((select private.is_developer()));

-- parent_approvals: the leader of that person's cell until the parent says yes, and developers.
grant select on public.parent_approvals to authenticated;
create policy "leaders see their cell's approvals" on public.parent_approvals for select to authenticated
  using (answer <> 'approved' and private.leads_person(person_id));
create policy "developers see approvals" on public.parent_approvals for select to authenticated
  using ((select private.is_developer()));

-- invite_codes: the leader of that cell, and developers.
grant select on public.invite_codes to authenticated;
create policy "leaders see their cell's codes" on public.invite_codes for select to authenticated
  using (private.leads_cell(cell_id));
create policy "developers see codes" on public.invite_codes for select to authenticated
  using ((select private.is_developer()));

-- owner, activity_log: developers only.
grant select on public.owner to authenticated;
create policy "developers see the owner" on public.owner for select to authenticated
  using ((select private.is_developer()));
grant select on public.activity_log to authenticated;
create policy "developers see the log" on public.activity_log for select to authenticated
  using ((select private.is_developer()));

-- feature_switches: active people read, developers switch.
grant select on public.feature_switches to authenticated;
grant update (is_on) on public.feature_switches to authenticated;
create policy "active people see switches" on public.feature_switches for select to authenticated
  using ((select private.is_active()));
create policy "developers switch features" on public.feature_switches for update to authenticated
  using ((select private.is_developer())) with check ((select private.is_developer()));

-- cells: your own, or one you lead. Leaders keep theirs up to date. Developers make them.
grant select on public.cells to authenticated;
grant insert (name, name_zh, place, place_zh, whatsapp_url) on public.cells to authenticated;
grant update (name, name_zh, place, place_zh, whatsapp_url) on public.cells to authenticated;
create policy "see your cell" on public.cells for select to authenticated
  using ((select private.feature_on('cell_groups'))
    and (id = (select private.my_cell()) or private.leads_cell(id)));
create policy "leaders update their cell" on public.cells for update to authenticated
  using ((select private.feature_on('cell_groups')) and private.leads_cell(id))
  with check (private.leads_cell(id));
create policy "developers see cells" on public.cells for select to authenticated
  using ((select private.is_developer()));
create policy "developers make cells" on public.cells for insert to authenticated
  with check ((select private.is_developer()));
create policy "developers update cells" on public.cells for update to authenticated
  using ((select private.is_developer())) with check ((select private.is_developer()));

-- cell_meetings: read by the cell, written by its leader. Cancelled, never deleted.
-- The app picks the id, so saving again after a lost connection cannot add a second one.
grant select on public.cell_meetings to authenticated;
grant insert (id, cell_id, starts_at, place, place_zh, passage, passage_zh) on public.cell_meetings to authenticated;
grant update (starts_at, place, place_zh, passage, passage_zh, cancelled_at) on public.cell_meetings to authenticated;
create policy "see your cell's meetings" on public.cell_meetings for select to authenticated
  using ((select private.is_developer()) or ((select private.feature_on('cell_groups'))
    and (cell_id = (select private.my_cell()) or private.leads_cell(cell_id))));
create policy "leaders add meetings" on public.cell_meetings for insert to authenticated
  with check ((select private.is_developer())
    or ((select private.feature_on('cell_groups')) and private.leads_cell(cell_id)));
create policy "leaders change meetings" on public.cell_meetings for update to authenticated
  using ((select private.is_developer())
    or ((select private.feature_on('cell_groups')) and private.leads_cell(cell_id)))
  with check ((select private.is_developer()) or private.leads_cell(cell_id));

-- study_questions: follow the meeting they belong to. The inner select obeys the rules above.
grant select, delete on public.study_questions to authenticated;
grant insert (meeting_id, position, question, question_zh) on public.study_questions to authenticated;
-- meeting_id is listed so a whole list can be saved in one go. The rule below still checks it.
grant update (meeting_id, position, question, question_zh) on public.study_questions to authenticated;
create policy "see questions for meetings you can see" on public.study_questions for select to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id));
create policy "leaders add questions" on public.study_questions for insert to authenticated
  with check (exists (select 1 from public.cell_meetings m where m.id = meeting_id
    and ((select private.is_developer()) or private.leads_cell(m.cell_id))));
create policy "leaders change questions" on public.study_questions for update to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id
    and ((select private.is_developer()) or private.leads_cell(m.cell_id))));
create policy "leaders remove questions" on public.study_questions for delete to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id
    and ((select private.is_developer()) or private.leads_cell(m.cell_id))));

-- meeting_replies: cellmates see who is coming. "Not this week" is between you and your leader.
-- You answer only for yourself, only for your own cell, only before it starts.
create function private.can_reply(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cell_meetings m
    where m.id = p_meeting and m.cell_id = private.my_cell()
      and m.cancelled_at is null and m.starts_at > now()
      and (private.feature_on('cell_groups') or private.is_developer()))
$$;
grant execute on function private.can_reply(uuid) to authenticated;

grant select, delete on public.meeting_replies to authenticated;
grant insert (meeting_id, person_id, answer) on public.meeting_replies to authenticated;
-- The key columns are listed because saving an answer again sends them again.
grant update (meeting_id, person_id, answer) on public.meeting_replies to authenticated;
create policy "see who is coming" on public.meeting_replies for select to authenticated
  using (exists (select 1 from public.cell_meetings m where m.id = meeting_id
    and (answer = 'coming' or person_id = (select auth.uid())
      or (select private.is_developer()) or private.leads_cell(m.cell_id))));
create policy "answer for yourself" on public.meeting_replies for insert to authenticated
  with check (person_id = (select auth.uid()) and private.can_reply(meeting_id));
create policy "change your answer" on public.meeting_replies for update to authenticated
  using (person_id = (select auth.uid()) and private.can_reply(meeting_id))
  with check (person_id = (select auth.uid()) and private.can_reply(meeting_id));
create policy "take back your answer" on public.meeting_replies for delete to authenticated
  using (person_id = (select auth.uid()) and private.can_reply(meeting_id));
