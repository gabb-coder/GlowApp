import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { followUpList, pastMeetings } from '../lib/attendance.js'
import { dayMonth } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useLoad } from '../lib/useLoad.js'
import { isEmpty, loadWorship, missing, started, toCome } from '../lib/worship.js'
import { Clipboard, Face, Heart, Icon, LoadFailed, Music } from '../ui.jsx'
import { meetingTitle } from './Attendance.jsx'
import { Draft } from './Quizzes.jsx'

// What a leader still has to do, in the order of the design. Nothing at all when there is nothing.
export function ToDo() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(async () => {
    // A developer can take attendance for any cell, but is only reminded about their own.
    const cells = !me.takesAttendance ? [] : me.isDeveloper ? [me.cell_id].filter(Boolean) : me.leads
    // The same for someone whose parent has yet to be sent a link. With no cell, only a developer can help them.
    const mine = (p) => (me.isDeveloper ? !p.cell_id || p.cell_id === me.cell_id : me.leads.includes(p.cell_id))
    const helps = me.isDeveloper || (me.on('cell_groups') && me.leads.length > 0)
    const [waiting, links, meetings, away, worship, quizzes] = await Promise.all([
      helps ? ask(supabase.from('profiles').select('id, name, avatar, photo, cell_id, parent_approvals(answer)').eq('status', 'waiting_for_parent').order('name')) : [],
      helps ? ask(supabase.rpc('parent_links')) : [],
      cells.length ? pastMeetings(cells, 7) : [],
      me.followsUp ? followUpList() : [],
      me.writesWorship ? loadWorship(me) : null,
      me.writesQuizzes ? ask(supabase.rpc('my_quizzes')) : [],
    ])
    const roster = worship?.services.find((s) => toCome(s) && !started(s) && missing(s, t))
    const parents = waiting.filter((p) => mine(p) && p.id !== me.id && p.parent_approvals?.answer === 'waiting' && !links.some((l) => l.person_id === p.id && l.works))
    return { parents, meetings: meetings.filter((m) => !m.counts).reverse(), away: away.length, roster, drafts: quizzes.filter((q) => q.state === 'draft') }
  }, [me.id, me.cell_id, me.leads.join(), me.isDeveloper, me.on('cell_groups'), me.takesAttendance, me.followsUp, me.writesWorship, me.writesQuizzes])
  if (!data) return error ? <LoadFailed again={reload} /> : null
  const { parents, meetings, away, roster, drafts } = data
  const count = parents.length + meetings.length + (away ? 1 : 0) + (roster ? 1 : 0) + drafts.length
  if (!count) return null
  return (
    <section className="rows" aria-labelledby="to-do">
      <div className="heading"><h2 id="to-do" style={{ fontSize: 23 }}>{t('toDo')}</h2><span className="muted small">{t(count === 1 ? 'oneThing' : 'someThings', { n: count })}</span></div>
      {parents.map((p) => <Thing key={p.id} to={p.cell_id ? `/cell?cell=${p.cell_id}` : '/console'} colour="sun" picture={<Face person={p} size={36} />} title={t('waitsForParent', { name: p.name })} hint={t('sendTheLink')} />)}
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
