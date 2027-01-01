import { useRef, useState } from 'react'
import { Redirect, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { fromInputs, inputDate, inputTime, nextFriday, nextWeek } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Field, Icon, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'

const blank = () => ({ key: crypto.randomUUID(), question: '', question_zh: '' })
const orNull = (text) => text.trim() || null

export default function MeetingForm() {
  const { me } = useApp()
  const [params] = useSearchParams()
  const cellId = params.get('cell')
  if (!cellId || !(me.isDeveloper || me.leads.includes(cellId))) return <Redirect to="/cell" replace />
  return <Page cellId={cellId} meetingId={params.get('meeting')} />
}

function Page({ cellId, meetingId }) {
  const { t } = useApp()
  // The form keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  const { error, reload } = useLoad(async () => {
    const table = supabase.from('cell_meetings').select('*, study_questions(*)').eq('cell_id', cellId)
    if (meetingId) {
      const [meeting] = await ask(table.eq('id', meetingId))
      if (!meeting) throw new Error('No such meeting')
      return setFirst((old) => old ?? meeting)
    }
    // A new meeting starts a week after the last one planned, at the same time.
    const [last] = await ask(table.is('cancelled_at', null).order('starts_at', { ascending: false }).limit(1))
    const next = last && nextWeek(last.starts_at)
    setFirst((old) => old ?? { starts_at: next && new Date(next) > new Date() ? next : nextFriday(), study_questions: [] })
  }, [cellId, meetingId])

  const back = `/cell?cell=${cellId}`
  return (
    <FormPage title={t(meetingId ? 'changeMeeting' : 'newMeeting')} back={back}>
      {first ? <Form cellId={cellId} first={first} back={back} />
        : <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>}
    </FormPage>
  )
}

function Form({ cellId, first, back }) {
  const { t } = useApp()
  const done = useDone()
  // A new meeting gets its id here, so saving again after a lost connection finds the one already stored.
  const [id] = useState(() => first.id ?? crypto.randomUUID())
  const stored = useRef(Boolean(first.id))
  const [asking, setAsking] = useState(false)
  const [form, setForm] = useState({
    date: inputDate(first.starts_at), time: inputTime(first.starts_at),
    place: first.place ?? '', place_zh: first.place_zh ?? '', passage: first.passage ?? '', passage_zh: first.passage_zh ?? '',
  })
  const [questions, setQuestions] = useState(() => first.study_questions.length
    ? [...first.study_questions].sort((a, b) => a.position - b.position).map((q) => ({ key: q.id, question: q.question, question_zh: q.question_zh ?? '' }))
    : [blank(), blank(), blank()])
  const [start] = useState({ form, questions })
  useUnsaved(JSON.stringify({ form, questions }) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const setQuestion = (i, key) => (e) => setQuestions(questions.map((q, n) => (n === i ? { ...q, [key]: e.target.value } : q)))

  const save = useAction(async () => {
    const starts_at = form.date && form.time ? fromInputs(form.date, form.time) : null
    const moved = !first.id || new Date(starts_at).getTime() !== new Date(first.starts_at).getTime()
    if (!starts_at || (moved && new Date(starts_at) <= new Date())) return save.setProblem(t('meetingPast'))
    const row = { starts_at, place: orNull(form.place), place_zh: orNull(form.place_zh), passage: orNull(form.passage), passage_zh: orNull(form.passage_zh) }
    if (!stored.current) {
      const { error } = await supabase.from('cell_meetings').insert({ ...row, id, cell_id: cellId })
      const alreadyStored = error?.code === '23505' && error.message.includes('cell_meetings_pkey')
      if (error && !alreadyStored) throw error
      stored.current = true
      if (alreadyStored) await changed(supabase.from('cell_meetings').update(row).eq('id', id).select('id'))
    } else await changed(supabase.from('cell_meetings').update(row).eq('id', id).select('id'))
    const kept = questions.filter((q) => q.question.trim() || q.question_zh.trim())
    if (kept.length) {
      await ask(supabase.from('study_questions').upsert(kept.map((q, i) => ({
        meeting_id: id, position: i + 1, question: q.question.trim() || q.question_zh.trim(), question_zh: orNull(q.question_zh),
      })), { onConflict: 'meeting_id,position' }))
    }
    await ask(supabase.from('study_questions').delete().eq('meeting_id', id).gt('position', kept.length))
    done(back)
  }, (error) => (error.code === '23505' ? t('meetingTaken') : error.hint === 'taken' ? t('meetingStays') : ''))

  const cancel = useAction(async () => {
    await changed(supabase.from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('id', id).select('id'))
    done(back, { words: 'saidMeetingCancelled' })
  })

  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <OffNote feature="cell_groups" />
      <section className="card">
        <div className="two">
          <Field label={t('date')} type="date" value={form.date} onChange={set('date')} hint={first.id && form.date !== inputDate(first.starts_at) ? t('newDayHint') : undefined} />
          <Field label={t('at')} type="time" value={form.time} onChange={set('time')} />
        </div>
        <Field label={t('place')} value={form.place} onChange={set('place')} placeholder={t('placeHint')} maxLength={120} />
        <Field label={t('inChinese')} aria-label={`${t('place')}, ${t('inChinese')}`} lang="zh-Hans" value={form.place_zh} onChange={set('place_zh')} maxLength={120} />
      </section>
      <section className="card">
        <div className="two">
          <Field label={t('passage')} value={form.passage} onChange={set('passage')} placeholder="Mark 2:1-12" maxLength={120} />
          <Field label={t('inChinese')} aria-label={`${t('passage')}, ${t('inChinese')}`} lang="zh-Hans" value={form.passage_zh} onChange={set('passage_zh')} placeholder="马可福音 2:1-12" maxLength={120} />
        </div>
      </section>
      <section className="card">
        <h2>{t('questions')}</h2>
        {questions.map((q, i) => (
          <div key={q.key} className="rows">
            <div className="between"><strong className="small">{t('question', { n: i + 1 })}</strong>
              <button type="button" className="round" style={{ background: 'var(--quiet)', color: 'var(--ink)' }} aria-label={t('removeQuestion', { n: i + 1 })}
                onClick={() => setQuestions(questions.filter((_, n) => n !== i))}><Icon name="cross" /></button></div>
            <textarea className="input" rows={2} maxLength={500} aria-label={t('question', { n: i + 1 })} value={q.question} onChange={setQuestion(i, 'question')} />
            <textarea className="input" rows={1} maxLength={500} lang="zh-Hans" aria-label={`${t('question', { n: i + 1 })}, ${t('inChinese')}`} placeholder={t('inChinese')} value={q.question_zh} onChange={setQuestion(i, 'question_zh')} />
          </div>
        ))}
        {questions.length < 20 && <button type="button" className="button" onClick={() => setQuestions([...questions, blank()])}><Icon name="plus" weight={2.3} />{t('addQuestion')}</button>}
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {first.id && <button type="button" className="button coral" onClick={() => setAsking(true)}>{t('cancelMeeting')}</button>}
      {asking && (
        <Dialog title={t('cancelMeeting')} onClose={() => setAsking(false)}>
          <p>{t('cancelMeetingSure')}</p>
          <Problem>{cancel.problem}</Problem>
          <button type="button" className="button coral" disabled={cancel.busy} onClick={cancel.run}>{t('cancelMeeting')}</button>
        </Dialog>
      )}
    </SheetForm>
  )
}

// The database answers "nothing changed" when someone may not change a row. Say so instead of looking saved.
export async function changed(query) {
  const rows = await ask(query)
  if (!rows.length) throw Object.assign(new Error('Not allowed'), { code: '42501' })
  return rows
}
