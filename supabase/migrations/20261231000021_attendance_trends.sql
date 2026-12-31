-- Attendance trends: how many came, week by week. Totals only, never who.

-- Whoever takes attendance in this cell, the youth pastor and developers. The first two need attendance and cell groups on as well.
create function private.sees_trends(p_cell uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_developer() or (private.feature_on('attendance_trends') and (private.takes_attendance(p_cell) or private.is_pastor()))
$$;

-- One row for each cell you may see.
-- meetings: every one of the last 26 weeks with attendance taken, the oldest first.
-- joined: for each of the last six months, how many people came into the cell, with a code or moved in by a developer.
-- Each person counts once, in the first of these months they came in. That comes from the log, which never changes.
-- Someone waiting for a parent has not joined yet, and someone removed from Glow Gen counts nowhere.
-- Months before the cell was made are left out, because nothing is known about them.
create function public.attendance_trends()
returns table (cell_id uuid, name text, name_zh text, meetings jsonb, joined jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.name_zh,
    (select coalesce(jsonb_agg(jsonb_build_object('day', private.day_of(m.starts_at), 'here', n.here, 'total', n.total, 'visitors', cardinality(l.visitors))
        order by m.starts_at), '[]')
      from public.cell_meetings m join public.attendance_lists l on l.meeting_id = m.id
        cross join lateral (select count(*) filter (where a.here) as here, count(*) as total from public.attendance a where a.meeting_id = m.id) n
      where m.cell_id = c.id and m.cancelled_at is null and private.day_of(m.starts_at) between private.today() - 182 and private.today()),
    (with came as (
        select min(private.day_of(g.at)) as day from public.activity_log g join public.profiles p on p.id = g.person_id and p.status <> 'waiting_for_parent'
          where g.cell_id = c.id and g.action in ('joined', 'moved_cell') and private.day_of(g.at) >= months.oldest
          group by g.person_id)
      select coalesce(jsonb_agg(jsonb_build_object('month', s.first::date, 'people', (
          select count(*) from came where came.day >= s.first and came.day < s.first + interval '1 month')) order by s.first), '[]')
      from generate_series(months.oldest, private.today()::timestamp, interval '1 month') as s(first)
      where s.first + interval '1 month' > c.created_at at time zone 'Asia/Kuala_Lumpur')
  from public.cells c cross join (select date_trunc('month', private.today()::timestamp) - interval '5 months' as oldest) months
  where private.sees_trends(c.id)
  order by c.name
$$;

revoke execute on function private.sees_trends(uuid) from public, anon, authenticated;
revoke execute on function public.attendance_trends() from public, anon, authenticated;
grant execute on function public.attendance_trends() to authenticated;
