-- Birthdays: the day and month someone chooses to share with their cell. Never the year.

create table public.birthdays (
  person_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  month smallint not null check (month between 1 and 12),
  day smallint not null,
  -- 29 February is a real birthday. The app shows it on the 28th in other years.
  constraint a_real_day check (day between 1 and case when month = 2 then 29 when month in (4, 6, 9, 11) then 30 else 31 end)
);
alter table public.birthdays enable row level security;
revoke all on public.birthdays from anon, authenticated;
-- As on every table: the database's own guess at how many rows match says nothing about anyone.
alter table public.birthdays alter column person_id set statistics 0, alter column month set statistics 0, alter column day set statistics 0;

-- Switched off, nobody but developers can add or change one, or see anyone else's.
create function private.shares_birthdays() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_active() and (private.feature_on('birthdays') or private.is_developer())
$$;

-- Your own, whatever the switch says. Otherwise someone with an open account, for people in the cell they are in now, its leaders and developers.
create function private.sees_birthday(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (p_person = auth.uid() and private.is_active()) or (private.shares_birthdays() and exists (
    select 1 from public.profiles p where p.id = p_person and p.status = 'active'
      and (private.is_developer() or (private.feature_on('cell_groups')
        and (p.cell_id = private.my_cell() or private.leads_cell(p.cell_id))))))
$$;
revoke execute on function private.shares_birthdays(), private.sees_birthday(uuid) from public, anon, authenticated;
grant execute on function private.shares_birthdays(), private.sees_birthday(uuid) to authenticated;

-- Added, changed and taken away by the person themselves, and nobody else, developers included.
grant select, delete on public.birthdays to authenticated;
grant insert (person_id, month, day) on public.birthdays to authenticated;
-- person_id is listed because saving again sends it again. The rule below still checks it.
grant update (person_id, month, day) on public.birthdays to authenticated;
create policy "see birthdays in your cell" on public.birthdays for select to authenticated
  using (private.sees_birthday(person_id));
create policy "add your own birthday" on public.birthdays for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.shares_birthdays()));
create policy "change your own birthday" on public.birthdays for update to authenticated
  using (person_id = (select auth.uid()) and (select private.shares_birthdays()))
  with check (person_id = (select auth.uid()) and (select private.shares_birthdays()));
-- At any time, even while it is switched off.
create policy "take away your own birthday" on public.birthdays for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.is_active()));
