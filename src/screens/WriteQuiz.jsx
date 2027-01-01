import { useState } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang } from '../lib/cells.js'
import { fromInputs, inputDate, inputTime, nextSunday, shortDate, time } from '../lib/dates.js'
import { QUESTIONS, quizName, useQuiz } from '../lib/quiz.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { books } from '../text/books.js'
import { Dialog, Field, Icon, LoadFailed, Loading, OffNote, Problem } from '../ui.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const toInput = (date) => `${inputDate(date)}T${inputTime(date)}`
const fromInput = (text) => (text ? fromInputs(...text.slice(0, 16).split('T')) : null)
const past = (date) => !date || new Date(date) <= new Date()

const moveClosing = (id, closes_at) => changed(supabase.from('quizzes').update({ closes_at }).eq('id', id).select('id'))

const FOUR = ['', '', '', '']
const blank = { question: '', question_zh: '', options: FOUR, options_zh: FOUR, verse: '', right: null, why: '', why_zh: '' }
const asForm = (q) => (q ? {
  question: q.question, question_zh: q.question_zh, options: q.options, options_zh: q.options_zh, verse: q.verse,
  right: q.quiz_keys?.right_option ?? null, why: q.quiz_keys?.why ?? '', why_zh: q.quiz_keys?.why_zh ?? '',
} : blank)
// The database checks the same things before it opens a quiz.
const isReady = (f) => Boolean(f.right) && [f.question, f.question_zh, f.verse, ...f.options, ...f.options_zh].every((text) => text.trim())
const isEmpty = (f) => JSON.stringify(f) === JSON.stringify(blank)

export function NewQuiz() {
  const { t, language } = useApp()
  const [, go] = useLocation()
  // Made here, so saving again after a lost connection cannot make a second one.
  const [id] = useState(() => crypto.randomUUID())
  const [form, setForm] = useState(() => ({ book: 'MRK', chapter: 1, closes: toInput(nextSunday()) }))
  const save = useAction(async () => {
    const closes_at = fromInput(form.closes)
    if (past(closes_at)) return save.setProblem(t('closingPast'))
    const { error } = await supabase.from('quizzes').insert({ id, book: form.book, chapter: form.chapter, closes_at })
    if (error && error.code !== '23505') throw error
    go(`/quiz/${id}/write/1`, { replace: true })
  })
  return (
    <FormPage title={t('writeQuiz')} back="/quiz">
      <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <section className="card">
          <div className="two code">
            <Field as="select" label={t('bibleBook')} value={form.book} onChange={(e) => setForm({ ...form, book: e.target.value, chapter: 1 })}>
              {Object.entries(books).map(([code, [en, zh]]) => <option key={code} value={code}>{language === 'en' ? en : zh}</option>)}
            </Field>
            <Field as="select" label={t('chapter')} value={form.chapter} onChange={(e) => setForm({ ...form, chapter: Number(e.target.value) })}>
              {Array.from({ length: books[form.book][2] }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </Field>
          </div>
          <Field label={t('quizCloses')} type="datetime-local" value={form.closes} onChange={(e) => setForm({ ...form, closes: e.target.value })} />
        </section>
        <Problem>{save.problem}</Problem>
        <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'startWriting')}</button>
      </SheetForm>
    </FormPage>
  )
}

// The whole quiz at a glance: what is ready, then open it or delete it.
export function WriteQuiz({ id }) {
  const { t, language } = useApp()
  const done = useDone()
  const { data, error, reload } = useQuiz(id)
  const [asking, setAsking] = useState(null)
  const open = useAction(async () => {
    await ask(supabase.rpc('open_quiz', { p_quiz: id }))
    setAsking(null)
    await reload()
  })
  const remove = useAction(async () => {
    await changed(supabase.from('quizzes').delete().eq('id', id).select('id'))
    done('/quiz', { words: 'deleted', anywhere: true })
  })
  if (data === null) return <Redirect to="/quiz" replace />
  if (!data) return <FormPage title={t('writeQuiz')} back="/quiz"><main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main></FormPage>
  const { quiz, questions } = data
  const forms = Array.from({ length: QUESTIONS }, (_, i) => asForm(questions.find((q) => q.position === i + 1)))
  const date = `${shortDate(quiz.closes_at, language)}${language === 'en' ? ', ' : ' '}${time(quiz.closes_at, language)}`
  return (
    <FormPage title={t('quizTitle', { name: quizName(quiz, language) })} sub={t('readyOf', { n: quiz.ready, state: t(`state_${quiz.state}`) })} back="/quiz">
      <main className="sheet" style={{ paddingTop: 16 }}>
        <p className="muted">{t(quiz.state === 'open' ? 'quizIsOpen' : quiz.state === 'closed' ? 'quizIsClosed' : 'openQuizNeeds', { date })}</p>
        <div className="rows">
          {forms.map((form, i) => (
            <Link key={i} href={`/quiz/${id}/write/${i + 1}`} className="line">
              <span><strong>{i + 1}. {inLang(form, 'question', language) || t('question', { n: i + 1 })}</strong>
                <span className={isReady(form) ? 'is-ready small' : 'muted small'}>{t(isReady(form) ? 'questionReady' : isEmpty(form) ? 'questionEmpty' : 'questionGaps')}</span></span>
              <Icon name="next" />
            </Link>
          ))}
        </div>
        {quiz.state !== 'closed' && <Closing key={quiz.closes_at} quiz={quiz} reload={reload} />}
        {quiz.state === 'draft' && <button type="button" className="button main" disabled={quiz.ready < QUESTIONS || past(quiz.closes_at)} onClick={() => setAsking('open')}>{t('openQuiz')}</button>}
        <button type="button" className="button coral" onClick={() => setAsking('delete')}>{t('deleteQuiz')}</button>
        {asking === 'open' && (
          <Dialog title={t('openQuiz')} onClose={() => setAsking(null)}>
            <OffNote feature="quiz" />
            <p>{t('openQuizSure', { date })}</p>
            <Problem>{open.problem}</Problem>
            <button type="button" className="button main" disabled={open.busy} onClick={open.run}>{t('openQuiz')}</button>
          </Dialog>
        )}
        {asking === 'delete' && (
          <Dialog title={t('deleteQuiz')} onClose={() => setAsking(null)}>
            <p>{t('deleteQuizSure')}</p>
            <Problem>{remove.problem}</Problem>
            <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('deleteQuiz')}</button>
          </Dialog>
        )}
      </main>
    </FormPage>
  )
}

// Here as well as on each question, for a draft that took longer than planned.
function Closing({ quiz, reload }) {
  const { t } = useApp()
  const stored = toInput(quiz.closes_at)
  const [closes, setCloses] = useState(stored)
  const save = useAction(async () => {
    const closes_at = fromInput(closes)
    if (past(closes_at)) return save.setProblem(t('closingPast'))
    await moveClosing(quiz.id, closes_at)
    await reload()
  })
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <Field label={t('quizCloses')} type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
      <Problem>{save.problem || (closes === stored && past(quiz.closes_at) && t('closingPast'))}</Problem>
      {closes !== stored && <button className="button" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>}
    </form>
  )
}

export function WriteQuestion({ id, n }) {
  const { t } = useApp()
  const { data, error, reload } = useQuiz(id)
  // The form keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  if (data && !first) setFirst(data)
  const back = `/quiz/${id}/write`
  if (data === null || !(n >= 1 && n <= QUESTIONS)) return <Redirect to="/quiz" replace />
  if (!first) return <FormPage title={t('writeQuiz')} back={back}><main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main></FormPage>
  return <Question quiz={first.quiz} n={n} back={back} stored={asForm(first.questions.find((q) => q.position === n))} />
}

function Question({ quiz, n, stored, back }) {
  const { t, language } = useApp()
  const done = useDone()
  const [form, setForm] = useState(stored)
  const [closes, setCloses] = useState(() => toInput(quiz.closes_at))
  useUnsaved(JSON.stringify(form) !== JSON.stringify(stored) || closes !== toInput(quiz.closes_at))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  const setOption = (key, i) => (e) => setForm({ ...form, [key]: form[key].map((text, k) => (k === i ? e.target.value : text)) })

  const save = useAction(async (to) => {
    const tidy = (text) => text.trim()
    const kept = { ...form, question: tidy(form.question), question_zh: tidy(form.question_zh), options: form.options.map(tidy), options_zh: form.options_zh.map(tidy),
      // A full verse, such as Mark 3:14, also works. One in another chapter does not.
      verse: tidy(form.verse).replace(/^[^:：\-–—]*?(\d+)\s*[:：]\s*/, (all, chapter) => (Number(chapter) === quiz.chapter ? '' : all)).replace(/\s*[-–—]\s*/, '-'), why: tidy(form.why), why_zh: tidy(form.why_zh) }
    if (kept.verse && !/^[1-9]\d{0,2}(-[1-9]\d{0,2})?$/.test(kept.verse)) return save.setProblem(t('badVerse'))
    if (quiz.state !== 'draft' && !isReady(kept)) return save.setProblem(t('fillQuestion'))
    if (closes !== toInput(quiz.closes_at)) {
      const closes_at = fromInput(closes)
      if (past(closes_at)) return save.setProblem(t('closingPast'))
      await moveClosing(quiz.id, closes_at)
    }
    if (JSON.stringify(kept) !== JSON.stringify(stored)) {
      await ask(supabase.rpc('save_quiz_question', {
        p_quiz: quiz.id, p_position: n, p_question: kept.question, p_question_zh: kept.question_zh, p_options: kept.options, p_options_zh: kept.options_zh,
        p_verse: kept.verse, p_right: kept.right, p_why: kept.why, p_why_zh: kept.why_zh,
      }))
    }
    done(to)
  })
  const zh = (name) => ({ label: t('inChinese'), 'aria-label': t(name), lang: 'zh-Hans' })
  const last = n === QUESTIONS
  return (
    <FormPage title={t('quizTitle', { name: quizName(quiz, language) })} sub={t('questionOf', { n, state: t(`state_${quiz.state}`) })} back={back}>
      <SheetForm className="write" onSubmit={(e) => { e.preventDefault(); save.run(last ? back : `${back}/${n + 1}`) }}>
        <section className="card">
          <Field as="textarea" rows={2} label={t('questionLabel')} value={form.question} onChange={set('question')} maxLength={200} />
          <Field {...zh('questionLabelChinese')} value={form.question_zh} onChange={set('question_zh')} maxLength={200} />
        </section>
        <fieldset className="card">
          <legend>{t('pickRight')}</legend>
          {quiz.state !== 'draft' && <p className="muted small">{t('keepPlaces')}</p>}
          {FOUR.map((_, i) => (
            <div key={i} className={`option-row ${form.right === i + 1 ? 'is-right' : ''}`}>
              <label><input type="radio" name="right" aria-label={t('isRight', { n: i + 1 })} checked={form.right === i + 1} onChange={() => setForm({ ...form, right: i + 1 })} /></label>
              <input className="input" aria-label={t('answerEnglish', { n: i + 1 })} value={form.options[i]} onChange={setOption('options', i)} maxLength={80} />
              <input className="input" aria-label={t('answerChinese', { n: i + 1 })} lang="zh-Hans" value={form.options_zh[i]} onChange={setOption('options_zh', i)} maxLength={80} />
            </div>
          ))}
        </fieldset>
        <div className="verse-closes">
          <div className="field">
            <label htmlFor="verse">{t('verseLabel')}</label>
            <span className="input prefixed"><span>{quiz.chapter}:</span><input id="verse" value={form.verse} onChange={set('verse')} placeholder="14" maxLength={40} autoComplete="off" /></span>
          </div>
          <Field label={t('quizCloses')} type="datetime-local" value={closes} disabled={quiz.state === 'closed'} onChange={(e) => setCloses(e.target.value)} />
        </div>
        <section className="card">
          <Field as="textarea" rows={2} label={t('whyLabel')} value={form.why} onChange={set('why')} maxLength={200} />
          <Field {...zh('whyLabelChinese')} value={form.why_zh} onChange={set('why_zh')} maxLength={200} />
        </section>
        <Problem>{save.problem}</Problem>
        <div className="save-or-next">
          <button type="button" className="button" disabled={save.busy} onClick={() => save.run(back)}>{t(quiz.state === 'draft' ? 'saveDraft' : 'save')}</button>
          <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : last ? 'finishWriting' : 'nextQuestion')}</button>
        </div>
      </SheetForm>
    </FormPage>
  )
}
