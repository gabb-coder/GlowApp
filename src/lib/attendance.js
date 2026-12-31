import { dayAfter, dayBefore, fromInputs, inputDate } from './dates.js'
import { firstName } from './names.js'
import { ask, supabase } from './supabase.js'

export const followUpList = () => ask(supabase.rpc('follow_up_list'))

// A cell's meetings up to today, the latest first. counts is empty until attendance is taken.
export async function pastMeetings(cells, days) {
  const today = inputDate(Date.now())
  const rows = await ask(supabase.from('cell_meetings').select('id, cell_id, starts_at, cells(name, name_zh), attendance_lists(visitors, attendance(here))')
    .in('cell_id', cells).is('cancelled_at', null)
    .gte('starts_at', fromInputs(dayBefore(today, days), '00:00')).lt('starts_at', fromInputs(dayAfter(today, 1), '00:00'))
    .order('starts_at', { ascending: false }))
  return rows.map(({ attendance_lists: list, ...m }) => ({ ...m, counts: list && {
    here: list.attendance.filter((a) => a.here).length, total: list.attendance.length, visitors: list.visitors.length } }))
}

// First names, as in the design, unless two people share one.
export function shortNames(people) {
  const first = people.map((p) => firstName(p.name))
  return people.map((p, i) => (first.filter((n) => n === first[i]).length > 1 ? p.name : first[i]))
}
