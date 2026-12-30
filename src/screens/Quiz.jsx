import { useEffect, useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { answerQuestion, cheer, finished, given as givenTo, QUESTIONS, quizName, useQuiz } from '../lib/quiz.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Icon, Loading, LoadFailed, Problem, Screen } from '../ui.jsx'

export default function Quiz({ id }) {
  const { data, error, reload } = useQuiz(id)
  if (data === null) return <Redirect to="/quiz" replace />
  if (data?.quiz.state === 'draft') return <Redirect to={`/quiz/${id}/write`} replace />
  if (!data) return <Page>{error ? <LoadFailed again={reload} /> : <Loading />}</Page>
  // Starts afresh if the quiz closes before someone finishes: from then on it is only practice.
  return <Play key={`${id} ${data.quiz.state === 'closed' && !finished(data.quiz)}`} {...data} reload={reload} />
}

function Page({ title, count, ticks, question, children }) {
  const { t } = useApp()
  const heading = useRef(null)
  // Whoever listens to the screen hears each new question.
  const first = useRef(true)
  useEffect(() => {
    if (!first.current) { scrollTo(0, 0); heading.current?.focus() }
    first.current = false
  }, [count])
  return (
    <Screen scene="quiz">
      <header className="sky quiz-sky">
        <div className="quiz-top">
          <Link href="/quiz" className="round" aria-label={t('close')}><Icon name="cross" size={22} weight={2.1} /></Link>
          <span>{title}</span><span>{count}</span>
        </div>
        {ticks !== undefined && <div className="ticks" aria-hidden="true">{Array.from({ length: QUESTIONS }, (_, i) => <i key={i} className={i < ticks ? 'done' : i === ticks ? 'now' : ''} />)}</div>}
        {question && <h1 ref={heading} tabIndex={-1}>{question}</h1>}
      </header>
      <main className="sheet quiz-sheet">{children}</main>
    </Screen>
  )
}

function Play({ quiz, questions, reload }) {
  const { t, language, reloadMe } = useApp()
  // Only a first try while the quiz is open counts, and only that is stored.
  const [practice, setPractice] = useState(quiz.state === 'closed' && !finished(quiz))
  const [tries, setTries] = useState({})
  const [counted, setCounted] = useState(() => Object.fromEntries(questions.filter((q) => q.quiz_answers.length)
    .map((q) => [q.id, givenTo(q)])))
  const given = practice ? tries : counted
  const [at, setAt] = useState(() => Math.max(questions.findIndex((q) => !given[q.id]), 0))
  const question = questions[at]
  const answer = question && given[question.id]

  // The second half of a double tap lands on whatever took the button's place: an answer, which would count, or the next button.
  const shown = useRef(0)
  useEffect(() => { shown.current = performance.now() }, [at])
  const tooSoon = () => performance.now() - shown.current < 500
  const send = useAction(async (picked) => {
    if (answer || tooSoon()) return
    if (practice) return setTries({ ...tries, [question.id]: { ...(question.quiz_keys ?? counted[question.id]), picked } })
    try {
      const stored = await answerQuestion(question.id, picked)
      setCounted((old) => ({ ...old, [question.id]: stored }))
    } catch (problem) {
      // Refused: the quiz has closed, or is switched off. Show how things are now.
      if (problem.code === '42501') await Promise.all([reload(), reloadMe()])
      throw problem
    }
  }, (problem) => problem.code === '42501' && t('answerNotCounted'))

  const title = t('quizTitle', { name: quizName(quiz, language) })
  if (!question) {
    const score = (answers) => Object.values(answers).filter((a) => a.picked === a.right_option).length
    return (
      <Page title={title} count={t('quizFinished')} ticks={QUESTIONS}>
        <Finished quiz={quiz} score={score(given)} first={Object.keys(counted).length === QUESTIONS ? score(counted) : null} practice={practice} tooSoon={tooSoon}
          again={() => { setPractice(true); setTries({}); setAt(0) }} />
      </Page>
    )
  }
  const options = question.options.map((option, i) => (language !== 'en' && question.options_zh[i]) || option)
  return (
    <Page title={title} count={t('countOf', { n: at + 1 })} ticks={at} question={inLang(question, 'question', language)}>
      <div className="options-list">
        {options.map((option, i) => {
          const right = answer && i + 1 === answer.right_option
          const mine = answer && i + 1 === answer.picked
          return (
            <button key={i} type="button" className={`choice ${right ? 'right' : mine ? 'wrong' : ''}`} aria-disabled={Boolean(answer) || send.busy} onClick={() => send.run(i + 1)}>
              <b>{'ABCD'[i]}</b><span>{option}</span>{(right || mine) && <small>{t(right ? (mine ? 'correct' : 'rightAnswer') : 'yourAnswer')}</small>}
            </button>
          )
        })}
      </div>
      <Problem>{send.problem}</Problem>
      <div aria-live="polite">
        {answer && (
          <p className="because"><Icon name="book" size={24} />
            <span><span className="hidden">{answer.picked === answer.right_option ? t('correct') : `${t('rightAnswer')}: ${options[answer.right_option - 1]}`}. </span>
              <strong>{quizName(quiz, language)}:{question.verse}{language === 'en' ? '. ' : '。'}</strong>{inLang(answer, 'why', language)}</span></p>
        )}
      </div>
      {answer
        ? <button type="button" className="button main push" onClick={() => tooSoon() || setAt(at + 1)}>{t(at === QUESTIONS - 1 ? 'seeMyScore' : 'nextQuestion')}</button>
        : <p className="muted push" style={{ textAlign: 'center', textWrap: 'balance' }}>{t(!practice ? 'tapAnswer' : quiz.state === 'closed' ? 'practiceClosed' : 'practiceHint')}</p>}
    </Page>
  )
}

function Finished({ quiz, score, first, practice, tooSoon, again }) {
  const { t, language, me } = useApp()
  const { data: cells } = useLoad(async () => (me.cell_id ? ask(supabase.from('cells').select('name, name_zh').eq('id', me.cell_id)) : []), [me.cell_id])
  const cell = cells?.[0]
  const heading = useRef(null)
  useEffect(() => { heading.current.focus({ preventScroll: true }) }, [])
  return <>
    <div className="finished">
      <span className="score" aria-hidden="true"><b>{score}</b><span>{t('outOf')}</span></span>
      <h2 ref={heading} tabIndex={-1}><span className="hidden">{t('yourScore', { n: score })}. </span>{t(cheer(score))}</h2>
      <p className="muted">
        {practice ? (first === null ? t('practiceClosed') : t('practiceDone', { n: first }))
          : cell ? t('scoreInCell', { cell: ourName(cell, language) }) : cells && t('scoreOnlyYou')}
      </p>
    </div>
    <Link href={`/quiz/${quiz.id}/results`} className="button main" onClick={(e) => tooSoon() && e.preventDefault()}>{t('seeCells')}</Link>
    <button type="button" className="button" onClick={() => tooSoon() || again()}>{t('practiceAgain')}</button>
  </>
}
