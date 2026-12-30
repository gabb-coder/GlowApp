import { useRef } from 'react'
import { useApp } from '../lib/app.jsx'
import { reply } from '../lib/cells.js'
import { useAction } from '../lib/useAction.js'
import { Problem } from '../ui.jsx'

export function Reply({ meeting, reload }) {
  const { t, me } = useApp()
  // Tapping your answer again takes it back, but a quick double tap must not.
  const last = useRef({ answer: null, at: 0 })
  const act = useAction(async (answer) => {
    if (last.current.answer === answer && Date.now() - last.current.at < 1000) return
    await reply(meeting, me, answer)
    await reload()
    last.current = { answer, at: Date.now() }
  })
  // Only people in the cell answer. Leaders and developers looking in do not.
  if (meeting.cell_id !== me.cell_id) return null
  if (new Date(meeting.starts_at) <= new Date()) return <p className="muted">{t('started')}</p>
  const mine = meeting.meeting_replies.find((r) => r.person_id === me.id)?.answer
  const yes = mine === 'coming'
  const no = mine === 'not_this_week'
  return <>
    <div className="answers">
      <button type="button" className={`button ${yes ? 'on-yes' : no ? '' : 'yes'}`} aria-pressed={yes} aria-disabled={act.busy} onClick={() => act.run('coming')}>{t(yes ? 'youAreComing' : 'coming')}</button>
      <button type="button" className={`button ${no ? 'on-no' : ''}`} aria-pressed={no} aria-disabled={act.busy} onClick={() => act.run('not_this_week')}>{t('notThisWeek')}</button>
    </div>
    <Problem>{act.problem}</Problem>
  </>
}
