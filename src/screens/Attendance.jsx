import { useEffect, useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { pastMeetings, shortNames } from '../lib/attendance.js'
import { ourName } from '../lib/cells.js'
import { inputDate, serviceTitle, shortDate } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, Field, Icon, Loading, LoadFailed, Problem, showMore } from '../ui.jsx'
import { FormPage, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const VISITORS = 30
// The names left once each of these is taken out one time.
const without = (names, gone) => { const left = [...gone]; return names.filter((name) => { const i = left.indexOf(name); if (i >= 0) left.splice(i, 1); return i < 0 }) }

export function meetingTitle(meeting, t, language) {
  return `${t('cellName', { name: ourName(meeting.cells, language) })}${language === 'en' ? ', ' : '，'}${serviceTitle(inputDate(meeting.starts_at), language)}`
}

const load = async (id) => {
  const [[meeting], people] = await Promise.all([
    ask(supabase.from('cell_meetings').select('id, cell_id, starts_at, cancelled_at, cells(name, name_zh), attendance_lists(visitors, saved_at)').eq('id', id)),
    ask(supabase.rpc('attendance_people', { p_meeting: id })),
  ])
  return meeting ? { meeting, people } : null
}

export default function Attendance({ id }) {
  const { t, language, me } = useApp()
  const { data, error, reload } = useLoad(() => load(id), [id])
  const cell = data?.meeting.cell_id
  const back = cell ? `/cell?cell=${cell}` : '/cell'
  const closed = data && (data.meeting.cancelled_at || inputDate(data.meeting.starts_at) > inputDate(Date.now()) || !(me.isDeveloper || me.leads.includes(cell)))
  if (data === null || closed) return <Redirect to={back} replace />
  return (
    <FormPage title={t('whosHere')} sub={data && meetingTitle(data.meeting, t, language)} back={back} roomy>
      <main className="sheet faces-sheet">
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <Faces {...data} reload={reload} back={back} />}
      </main>
    </FormPage>
  )
}

function Faces({ meeting, people, reload, back }) {
  const { t } = useApp()
  const done = useDone()
  const saved = meeting.attendance_lists
  // Only what differs from what is stored, so marks another leader saves meanwhile still come through.
  const [taps, setTaps] = useState({})
  const [added, setAdded] = useState([])
  const [removed, setRemoved] = useState([])
  const [adding, setAdding] = useState(false)
  const stored = saved?.visitors ?? []
  const before = useRef(stored)
  // Saved meanwhile, by someone else or by a save whose answer was lost: what is stored now need not be added or taken out again.
  useEffect(() => {
    const was = before.current
    before.current = stored
    setAdded((names) => without(names, without(stored, was)))
    setRemoved((names) => without(names, without(was, stored)))
    setTaps((now) => Object.fromEntries(people.filter((p) => p.id in now && now[p.id] !== (p.here ?? false)).map((p) => [p.id, now[p.id]])))
  }, [saved?.saved_at])
  useUnsaved(Object.keys(taps).length + added.length + removed.length > 0)
  const [asking, setAsking] = useState(false)
  const cancel = useAction(async () => {
    // Another leader may have taken it since this page opened.
    if (!saved && (await ask(supabase.from('attendance_lists').select('meeting_id').eq('meeting_id', meeting.id))).length) {
      await reload()
      setAsking(false)
      return save.setProblem(t('attendanceTwice'))
    }
    await changed(supabase.from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('id', meeting.id).select('id'))
    done(back, { anywhere: true })
  })
  const adder = useRef(null)
  const kept = without(stored, removed)
  const visitors = [...kept, ...added]
  const takeOut = (i) => {
    if (i < kept.length) setRemoved([...removed, kept[i]])
    else setAdded(added.filter((_, n) => n !== i - kept.length))
    adder.current.focus()
  }
  const isHere = (p) => taps[p.id] ?? p.here ?? false
  const tap = (p) => setTaps(({ [p.id]: _, ...rest }) => (isHere(p) === (p.here ?? false) ? { ...rest, [p.id]: !isHere(p) } : rest))
  const here = people.filter(isHere)
  const names = shortNames(people)
  const save = useAction(async () => {
    try {
      await ask(supabase.rpc('save_attendance', { p_meeting: meeting.id, p_seen: saved?.saved_at ?? null, p_visitors: visitors,
        p_here: here.map((p) => p.id), p_not_here: people.filter((p) => !isHere(p)).map((p) => p.id) }))
    } catch (error) {
      if (error.hint === 'saved') await reload()
      throw error
    }
    done(back, { words: 'attendanceSaved', anywhere: true })
  }, (error) => (error.hint === 'saved' ? t('attendanceTwice') : error.code === '22023' ? t('attendanceClosed') : ''))
  return <>
    <div className="heading"><h2 aria-live="polite">{t('countHere', { n: here.length, total: people.length })}</h2><span className="muted small">{t('tapFace')}</span></div>
    {!people.length && <p className="muted">{t('nobodyOnList')}</p>}
    <div className="lights">
      {people.map((p, i) => {
        const on = isHere(p)
        return (
          <button key={p.id} type="button" aria-pressed={on} onClick={() => tap(p)}>
            <Face person={p} size={66} /><strong>{names[i]}</strong><span>{t(on ? 'here' : 'notHere')}</span>
          </button>
        )
      })}
    </div>
    {visitors.length > 0 && (
      <section className="rows" aria-labelledby="visitors">
        <h2 id="visitors">{t('visitors')}</h2>
        <ul className="visitors">
          {visitors.map((name, i) => (
            <li key={`${name}${i}`}><span>{name}</span>
              <button type="button" className="round" aria-label={t('takeOutVisitor', { name })} onClick={() => takeOut(i)}><Icon name="cross" size={16} weight={2.4} /></button></li>
          ))}
        </ul>
      </section>
    )}
    <div className="push">
      <Problem>{save.problem}</Problem>
      <div className="save-or-next">
        <button ref={adder} type="button" className="button" disabled={visitors.length >= VISITORS} onClick={() => setAdding(true)}><Icon name="plus" weight={2.3} />{t('visitor')}</button>
        <button type="button" className="button main" disabled={save.busy} onClick={save.run}>{t('saveAttendance')}</button>
      </div>
      {!saved && new Date(meeting.starts_at) <= new Date() && <button type="button" className="link" onClick={() => setAsking(true)}>{t('didntMeet')}</button>}
    </div>
    {asking && (
      <Dialog title={t('didntMeet')} onClose={() => setAsking(false)}>
        <p>{t('didntMeetSure')}</p>
        <Problem>{cancel.problem}</Problem>
        <button type="button" className="button coral" disabled={cancel.busy} onClick={cancel.run}>{t('didntMeet')}</button>
      </Dialog>
    )}
    {adding && <Visitor onClose={() => setAdding(false)} onAdd={(name) => { setAdded([...added, name]); setAdding(false) }} />}
  </>
}

function Visitor({ onAdd, onClose }) {
  const { t } = useApp()
  const [name, setName] = useState('')
  return (
    <Dialog title={t('addVisitor')} onClose={onClose}>
      <form className="fields" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onAdd(name.trim()) }}>
        <Field label={t('visitorName')} hint={t('visitorHint')} value={name} maxLength={40} autoComplete="off" autoFocus onChange={(e) => setName(e.target.value)} />
        <button className="button yes" disabled={!name.trim()}>{t('add')}</button>
      </form>
    </Dialog>
  )
}

// On the cell page: the last two meetings, and the rest of the last 12 weeks on asking.
export function PastAttendance({ cell }) {
  const { t, language } = useApp()
  const [all, setAll] = useState(false)
  const { data, error, reload } = useLoad(() => pastMeetings([cell.id], 84), [cell.id], 'cell past')
  if (!data) return error ? <LoadFailed again={reload} /> : null
  const said = ({ here, total, visitors }) => [t('countHere', { n: here, total }), visitors && t(visitors === 1 ? 'oneVisitor' : 'someVisitors', { n: visitors })].filter(Boolean).join(language === 'en' ? ', ' : '，')
  return <>
    {(all ? data : data.slice(0, 2)).map((m) => (
      <Link key={m.id} href={`/attendance/${m.id}`} className="line"><span><strong>{t('attendanceOn', { date: shortDate(m.starts_at, language) })}</strong>
        <span className={m.counts ? 'muted small' : 'alert small'}>{m.counts ? said(m.counts) : t('notTaken')}</span></span><Icon name="next" /></Link>
    ))}
    {!all && data.length > 2 && <button type="button" className="button" onClick={(e) => showMore(e, () => setAll(true))}>{t('earlierAttendance')}</button>}
  </>
}
