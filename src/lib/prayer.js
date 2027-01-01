import { dayBefore, inputDate } from './dates.js'
import { shortNames } from './attendance.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

// Everything on your wall, the newest first. name is empty for someone who asked without theirs.
// First names for a cell you pray with. Someone from another cell keeps their full name, so they aren't taken for a cellmate.
export const usePrayers = (me) => useLoad(async () => {
  const requests = await ask(supabase.rpc('prayer_wall'))
  const names = [...new Set(requests.filter((r) => r.name && r.cell_id).map((r) => r.name))]
  const short = shortNames(names.map((name) => ({ name })))
  return requests.map((r) => ({ ...r, updates: r.updates ?? [], answered: r.answer !== null, short: r.name && (r.cell_id ? short[names.indexOf(r.name)] : r.name) }))
}, [me.id, me.cell_id], 'prayer')

// From other people in the last 7 days, and still waiting for an answer.
export const newOnes = (requests) => requests.filter((r) => !r.mine && !r.answered && r.asked_on > dayBefore(inputDate(Date.now()), 7)).length
