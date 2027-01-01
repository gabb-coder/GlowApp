import { inputDate } from './dates.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

export const ourName = (thing, lang) => (lang !== 'en' && thing?.name_zh) || thing?.name || ''
// Falls back to the other language: a new place written only in Chinese still beats showing the usual one.
export const inLang = (row, field, lang) => (lang !== 'en' && row?.[`${field}_zh`]) || row?.[field] || row?.[`${field}_zh`] || ''

// One cell, its next meeting and who is in it. The database decides what comes back.
export function useCell(cellId) {
  return useLoad(async () => {
    if (!cellId) return null
    // Still "next" for three hours after it starts, so the questions stay up during cell.
    const from = new Date(Date.now() - 3 * 36e5).toISOString()
    const [cells, meetings, off, people] = await Promise.all([
      ask(supabase.from('cells').select('*').eq('id', cellId)),
      ask(supabase.from('cell_meetings').select('*, study_questions(*), meeting_replies(*)')
        .eq('cell_id', cellId).is('cancelled_at', null).gt('starts_at', from).order('starts_at').limit(1)),
      ask(supabase.from('cell_meetings').select('id, starts_at')
        .eq('cell_id', cellId).not('cancelled_at', 'is', null).gt('starts_at', from).order('starts_at').limit(1)),
      ask(supabase.from('profiles').select('id, name, avatar, photo, status').eq('cell_id', cellId).order('name')),
    ])
    if (!cells.length) return null
    const meeting = meetings[0] ?? null
    meeting?.study_questions.sort((a, b) => a.position - b.position)
    // Called off, and nothing else that day or before it: said out loud, so nobody turns up.
    const gone = off[0] && !(meeting && inputDate(meeting.starts_at) <= inputDate(off[0].starts_at)) ? off[0] : null
    return { cell: cells[0], meeting, gone, people }
  }, [cellId], 'cell')
}

// This cell's invite code that still works, or nothing. Only its leaders and developers can read one.
export const openCode = async (cellId) => (await ask(supabase.from('invite_codes').select('*').eq('cell_id', cellId).is('stopped_at', null)
  .gt('expires_at', new Date().toISOString()).order('expires_at', { ascending: false }))).find((c) => c.uses < c.max_uses)

export const replyOf = (meeting, me) => meeting.meeting_replies.find((r) => r.person_id === me.id)?.answer ?? null
// The same cell with your answer changed, to show before it is saved.
export const withReply = (data, meeting, me, answer) => (data?.meeting?.id !== meeting.id ? data : { ...data, meeting: { ...data.meeting,
  meeting_replies: [...data.meeting.meeting_replies.filter((r) => r.person_id !== me.id), ...(answer ? [{ meeting_id: meeting.id, person_id: me.id, answer }] : [])] } })

// Saves your answer, or takes it back when there is none.
export const reply = (meeting, me, answer) => {
  const table = supabase.from('meeting_replies')
  return ask(answer ? table.upsert({ meeting_id: meeting.id, person_id: me.id, answer }) : table.delete().eq('meeting_id', meeting.id).eq('person_id', me.id))
}
