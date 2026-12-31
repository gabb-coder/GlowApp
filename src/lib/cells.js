import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

export const ourName = (thing, lang) => (lang !== 'en' && thing?.name_zh) || thing?.name || ''
// Falls back to the other language: a new place written only in Chinese still beats showing the usual one.
export const inLang = (row, field, lang) => (lang !== 'en' && row?.[`${field}_zh`]) || row?.[field] || row?.[`${field}_zh`] || ''

// One cell, its next meeting and who is in it. The database decides what comes back.
export function useCell(cellId) {
  return useLoad(async () => {
    if (!cellId) return null
    const [cells, meetings, people] = await Promise.all([
      ask(supabase.from('cells').select('*').eq('id', cellId)),
      ask(supabase.from('cell_meetings').select('*, study_questions(*), meeting_replies(*)')
        .eq('cell_id', cellId).is('cancelled_at', null)
        // Still "next" for three hours after it starts, so the questions stay up during cell.
        .gt('starts_at', new Date(Date.now() - 3 * 36e5).toISOString()).order('starts_at').limit(1)),
      ask(supabase.from('profiles').select('id, name, avatar, photo, status').eq('cell_id', cellId).order('name')),
    ])
    if (!cells.length) return null
    const meeting = meetings[0] ?? null
    meeting?.study_questions.sort((a, b) => a.position - b.position)
    return { cell: cells[0], meeting, people }
  }, [cellId])
}

// Saves your answer. The same answer again takes it back, as in the design.
export async function reply(meeting, me, answer) {
  const mine = meeting.meeting_replies.find((r) => r.person_id === me.id)
  const table = supabase.from('meeting_replies')
  if (mine?.answer === answer) {
    await ask(table.delete().eq('meeting_id', meeting.id).eq('person_id', me.id))
  } else {
    await ask(table.upsert({ meeting_id: meeting.id, person_id: me.id, answer }))
  }
}
