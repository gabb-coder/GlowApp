import { useApp } from '../lib/app.jsx'
import { reply, replyOf, withReply } from '../lib/cells.js'
import { useAnswer } from '../lib/useAnswer.js'
import { Problem } from '../ui.jsx'

// cell: what useCell gave back, so the answer shows everywhere on the page at once.
export function Reply({ cell }) {
  const { t, me } = useApp()
  const { meeting } = cell.data
  const mine = replyOf(meeting, me)
  const act = useAnswer({ now: mine, show: (answer) => cell.show((data) => withReply(data, meeting, me, answer)), save: (answer) => reply(meeting, me, answer), reload: cell.reload })
  // Only people in the cell answer. Leaders and developers looking in do not.
  if (meeting.cell_id !== me.cell_id) return null
  if (new Date(meeting.starts_at) <= new Date()) return <p className="muted">{t('started')}</p>
  const yes = mine === 'coming'
  const no = mine === 'not_this_week'
  // Tapping your answer again takes it back, as in the design.
  const tap = (tapped) => act.answer({ tapped, answer: mine === tapped ? null : tapped })
  return <>
    <div className="answers">
      <button type="button" className={`button ${yes ? 'on-yes' : no ? '' : 'yes'}`} aria-pressed={yes} onClick={() => tap('coming')}>{t(yes ? 'youAreComing' : 'coming')}</button>
      <button type="button" className={`button ${no ? 'on-no' : ''}`} aria-pressed={no} onClick={() => tap('not_this_week')}>{t('notThisWeek')}</button>
    </div>
    <Problem>{act.problem}</Problem>
  </>
}
