import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { followUpList, pastMeetings } from '../lib/attendance.js'
import { dayMonth } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useLoad } from '../lib/useLoad.js'
import { isEmpty, loadWorship, missing, started, toCome } from '../lib/worship.js'
import { Clipboard, Heart, Icon, LoadFailed, Music } from '../ui.jsx'
import { meetingTitle } from './Attendance.jsx'
import { Draft } from './Quizzes.jsx'

// What a leader still has to do, in the order of the design. Nothing at all when there is nothing.
export function ToDo() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(async () => {
    // A developer can take attendance for any cell, but is only reminded about their own.
    const cells = !me.takesAttendance ? [] : me.isDeveloper ? [me.cell_id].filter(Boolean) : me.leads
    const [meetings, away, worship, quizzes] = await Promise.all([
      cells.length ? pastMeetings(cells, 7) : [],
      me.followsUp ? followUpList() : [],
      me.writesWorship ? loadWorship(me) : null,
      me.writesQuizzes ? ask(supabase.rpc('my_quizzes')) : [],
    ])
    const roster = worship?.services.find((s) => toCome(s) && !started(s) && missing(s, t))
    return { meetings: meetings.filter((m) => !m.counts).reverse(), away: away.length, roster, drafts: quizzes.filter((q) => q.state === 'draft') }
  }, [me.id, me.cell_id, me.leads.join(), me.isDeveloper, me.takesAttendance, me.followsUp, me.writesWorship, me.writesQuizzes], 'to-do')
  if (!data) return error ? <LoadFailed again={reload} /> : null
  const { meetings, away, roster, drafts } = data
  const count = meetings.length + (away ? 1 : 0) + (roster ? 1 : 0) + drafts.length
  if (!count) return null
  return (
    <section className="rows" aria-labelledby="to-do">
      <div className="heading"><h2 id="to-do" style={{ fontSize: 23 }}>{t('toDo')}</h2><span className="muted small">{t(count === 1 ? 'oneThing' : 'someThings', { n: count })}</span></div>
      {meetings.map((m) => <Thing key={m.id} to={`/attendance/${m.id}`} colour="blue" picture={<Clipboard />} title={t('takeAttendance')} hint={meetingTitle(m, t, language)} />)}
      {away > 0 && <Thing to="/follow-up" colour="coral" picture={<Heart />} title={t(away === 1 ? 'checkInOne' : 'checkIn', { n: away })} hint={t(away === 1 ? 'missedFewOne' : 'missedFew')} />}
      {roster && <Thing to={`/worship/${roster.id}/roster`} colour="sun" picture={<Music />} title={t('rosterFor', { date: dayMonth(roster.day, language) })} hint={missing(roster, t)} alert={roster.team.some(isEmpty)} />}
      {drafts.map((q) => <Draft key={q.id} quiz={q} />)}
    </section>
  )
}

export const Thing = ({ to, colour, picture, title, hint, alert }) => (
  <Link href={to} className="line draft"><span className={`bulb ${colour}`}>{picture}</span>
    <span><strong>{title}</strong><span className={alert ? 'alert small' : 'muted small'}>{hint}</span></span><Icon name="next" /></Link>
)
