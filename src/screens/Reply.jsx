import { useApp } from '../lib/app.jsx'
import { reply } from '../lib/cells.js'
import { useAction } from '../lib/useAction.js'
import { Problem } from '../ui.jsx'

export function Reply({ meeting, reload }) {
  const { t, me } = useApp()
  const act = useAction(async (answer) => { await reply(meeting, me, answer); await reload() })
  // Only people in the cell answer. Leaders and developers looking in do not.
  if (meeting.cell_id !== me.cell_id) return null
  if (new Date(meeting.starts_at) <= new Date()) return <p className="muted">{t('started')}</p>
  const mine = meeting.meeting_replies.find((r) => r.person_id === me.id)?.answer
  const yes = mine === 'coming'
  const no = mine === 'not_this_week'
  return <>
    <div className="answers">
      <button type="button" className={`button ${yes ? 'on-yes' : no ? '' : 'yes'}`} aria-pressed={yes} disabled={act.busy} onClick={() => act.run('coming')}>{t(yes ? 'youAreComing' : 'coming')}</button>
      <button type="button" className={`button ${no ? 'on-no' : ''}`} aria-pressed={no} disabled={act.busy} onClick={() => act.run('not_this_week')}>{t('notThisWeek')}</button>
    </div>
    <Problem>{act.problem}</Problem>
  </>
}
