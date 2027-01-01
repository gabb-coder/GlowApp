import { useState } from 'react'
import { Link, Redirect, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, openCode, ourName, useCell } from '../lib/cells.js'
import { dayNumber, meetingTime, shortDate, weekday } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { hoursAfter } from '../lib/calendar.js'
import { useLoad } from '../lib/useLoad.js'
import { Day, Face, Icon, LoadFailed, Loading, Nav, OffNote, Screen } from '../ui.jsx'
import { AddToCalendar } from './AddToCalendar.jsx'
import { PastAttendance } from './Attendance.jsx'
import { ComingUp } from './Birthdays.jsx'
import { Reply } from './Reply.jsx'

export default function Cell() {
  const { t, language, me } = useApp()
  const [params, setParams] = useSearchParams()
  // Every cell this person may open: usually one, more for some leaders and for developers.
  const all = useLoad(() => ask(supabase.from('cells').select('id, name, name_zh').order('name')), [me.id], 'cell all')
  const cellId = params.get('cell') || me.cell_id || me.leads[0] || (me.isDeveloper && all.data?.[0]?.id) || null
  const loaded = useCell(cellId)
  const { data, error, reload } = loaded
  if (!me.on('cell_groups')) return <Redirect to="/" replace />

  const cell = data?.cell
  const leading = cell && (me.isDeveloper || me.leads.includes(cell.id))
  const place = cell && (inLang(data.meeting, 'place', language) || inLang(cell, 'place', language))
  return (
    <Screen scene="cell" roomy>
      <header className="sky cell-sky">
        <h1>{cell ? t('cellName', { name: ourName(cell, language) }) : t('cell')}</h1>
        {place && <span className="sub"><Icon name="pin" size={18} /><span>{place}</span></span>}
      </header>
      <main className="sheet over-nav halves">
        <div className="half">
          {all.data?.length > 1 && (
            <label><span className="hidden">{t('chooseCell')}</span>
              <select className="input" value={cellId ?? ''} onChange={(e) => setParams({ cell: e.target.value }, { replace: true })}>
                {all.data.map((c) => <option key={c.id} value={c.id}>{t('cellName', { name: ourName(c, language) })}</option>)}
              </select>
            </label>
          )}
          <OffNote feature="cell_groups" />
          {error && data && <LoadFailed again={reload} />}
          {error && !data ? <LoadFailed again={reload} />
            : cellId && data === undefined ? <Loading />
              : !data ? <section className="card"><strong>{t('noCell')}</strong><span className="muted">{t('noCellHint')}</span></section>
                : <Meeting {...data} loaded={loaded} />}
        </div>
        <div className="half">
          {leading && <ForLeaders {...data} />}
          {data && <AlsoHere cell={data.cell} />}
          {!leading && me.isPastor && me.seesTrends && <TrendsRow />}
        </div>
      </main>
      <Nav />
    </Screen>
  )
}

function Meeting({ cell, meeting, gone, people, loaded }) {
  const { t, language } = useApp()
  const active = people.filter((p) => p.status === 'active')
  const coming = meeting ? active.filter((p) => meeting.meeting_replies.some((r) => r.person_id === p.id && r.answer === 'coming')) : []
  return <>
    <section className="card">
      {gone && <p className="note">{t('cellOff', { date: shortDate(gone.starts_at, language) })}</p>}
      {meeting ? <>
        <div className="when">
          <Day weekday={weekday(meeting.starts_at, language)} number={dayNumber(meeting.starts_at)} />
          <span><strong>{meetingTime(meeting.starts_at, language)}</strong>
            <span className="muted" aria-live="polite">{t('countComing', { n: coming.length, total: active.length })}</span></span>
        </div>
        {coming.length > 0 && <div className="faces">{coming.map((p) => <Face key={p.id} person={p} size={41} label />)}</div>}
        <Reply key={meeting.id} cell={loaded} />
        {new Date(meeting.starts_at) > new Date() && <AddToCalendar items={[{ uid: `meeting-${meeting.id}`, title: t('cellName', { name: ourName(cell, language) }),
          start: meeting.starts_at, end: hoursAfter(meeting.starts_at, 2), place: inLang(meeting, 'place', language) || inLang(cell, 'place', language) }]} />}
      </> : <div className="when"><span><strong>{t('noMeeting')}</strong><span className="muted">{t('noMeetingHint')}</span></span></div>}
    </section>
    {meeting && (
      <section className="card sun">
        <div className="heading"><h2>{inLang(meeting, 'passage', language) || t('toTalkAbout')}</h2>
          {inLang(meeting, 'passage', language) && <span className="muted small" style={{ flex: 'none' }}>{t('toTalkAbout')}</span>}</div>
        {meeting.study_questions.length
          ? <ol>{meeting.study_questions.map((q) => <li key={q.id}>{inLang(q, 'question', language)}</li>)}</ol>
          : <p className="muted">{t('noQuestions')}</p>}
      </section>
    )}
  </>
}

function AlsoHere({ cell }) {
  const { t, me } = useApp()
  const prayer = me.on('prayer_wall')
  return <>
    <Row to={`/cell/past?cell=${cell.id}`} title={t('pastMeetings')} hint={t('pastMeetingsHint')} />
    {me.on('birthdays') && <ComingUp cell={cell} />}
    {(prayer || cell.whatsapp_url) && <div className={prayer && cell.whatsapp_url ? 'two cell-links' : 'fields'}>
      {prayer && <Link href="/prayer" className="button coral"><Icon name="heart" />{t('prayer_wall')}</Link>}
      {cell.whatsapp_url && <a className="button green" href={cell.whatsapp_url} target="_blank" rel="noreferrer"><Icon name="chat" />{t('whatsapp')}</a>}
    </div>}
  </>
}

function ForLeaders({ cell, meeting, people }) {
  const { t, language, me } = useApp()
  const more = useLoad(async () => {
    const [code, planned] = await Promise.all([
      openCode(cell.id),
      ask(supabase.from('cell_meetings').select('id, starts_at').eq('cell_id', cell.id).is('cancelled_at', null)
        .gt('starts_at', new Date().toISOString()).order('starts_at')),
    ])
    return { code, planned }
  }, [cell.id], 'cell more')
  const cantCome = meeting ? people.filter((p) => meeting.meeting_replies.some((r) => r.person_id === p.id && r.answer === 'not_this_week')) : []
  return (
    <section className="rows" style={{ marginTop: 8 }} aria-labelledby="leaders">
      <h2 id="leaders">{t('forLeaders')}</h2>
      {cantCome.length > 0 && <p className="muted">{t('cantCome', { names: cantCome.map((p) => p.name).join(language === 'en' ? ', ' : '、') })}</p>}
      {me.takesAttendance && <PastAttendance cell={cell} />}
      {me.takesAttendance && me.on('visitor_invites') && <Row to={`/cell/visitors?cell=${cell.id}`} title={t('regularVisitors')} hint={t('regularVisitorsHint')} />}
      {me.followsUp && <Row to="/follow-up" title={t('worthMessage')} hint={t('worthMessageHint')} />}
      {me.seesTrends && <TrendsRow cell={cell} />}
      {meeting && <Row to={`/cell/meeting?cell=${cell.id}&meeting=${meeting.id}`} title={t('editMeeting')} hint={t('editMeetingHint')} />}
      {more.data?.planned.filter((m) => m.id !== meeting?.id).map((m) => (
        <Row key={m.id} to={`/cell/meeting?cell=${cell.id}&meeting=${m.id}`} title={t('laterMeeting', { date: shortDate(m.starts_at, language) })} hint={t('editMeetingHint')} />
      ))}
      <Row to={`/cell/meeting?cell=${cell.id}`} title={t('planMeeting')} hint={t('planMeetingHint')} />
      <Row to={`/cell/details?cell=${cell.id}`} title={t('cellDetails')} hint={t('cellDetailsHint')} />
      {more.error && !more.data ? <LoadFailed again={more.reload} /> : more.data && <InviteCode code={more.data.code} cell={cell} />}
    </section>
  )
}

const Row = ({ to, title, hint }) => (
  <Link href={to} className="line"><span><strong>{title}</strong><span className="muted small">{hint}</span></span><Icon name="next" /></Link>
)

const TrendsRow = ({ cell }) => {
  const { t } = useApp()
  return <Row to={`/trends${cell ? `?cell=${cell.id}` : ''}`} title={t('attendance_trends')} hint={t('seeTrends')} />
}

function InviteCode({ code, cell }) {
  const { t, language } = useApp()
  if (!code) return <div className="card"><span><strong>{t('inviteCode')}</strong><br /><span className="muted small">{t('noCode')}</span></span></div>
  return (
    <div className="card" style={{ gap: 10 }}>
      <strong>{t('inviteCode')}</strong>
      <div className="shown-code" style={{ background: 'var(--page)' }}>{code.code}</div>
      <span className="muted small">{t('codeUntil', { date: shortDate(code.expires_at, language), left: code.max_uses - code.uses })}</span>
      <Invite code={code.code} to={t('cellName', { name: ourName(cell, language) })} />
    </div>
  )
}

// The code to copy, or a whole message ready to send: where to go and what to fill in.
export function Invite({ code, to }) {
  const { t } = useApp()
  const message = [t(to ? 'inviteTo' : 'inviteIn', { cell: to }), t('inviteOpen', { link: location.origin }), t('inviteUse', { code })].join('\n')
  return (
    <div className="two">
      <Copy text={code} label="copyCode" />
      <a className="button slim green" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(message)}`}><Icon name="chat" />{t('inviteSend')}</a>
    </div>
  )
}

export function Copy({ text, label = 'copy' }) {
  const { t } = useApp()
  const [done, setDone] = useState(false)
  // Where copying is blocked, the code can still be selected by hand.
  const copy = () => navigator.clipboard?.writeText(text).then(() => setDone(true), () => {})
  return <button type="button" className="button slim" onClick={copy}>{t(done ? 'copied' : label)}</button>
}
