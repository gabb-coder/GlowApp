import { useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ends, finished, QUESTIONS, quizName, useQuizzes } from '../lib/quiz.js'
import { Bulb, Icon, Loading, LoadFailed, Nav, Ring, Screen } from '../ui.jsx'

export default function Quizzes() {
  const { t, me } = useApp()
  const { data, error, reload } = useQuizzes()
  const open = data?.filter((q) => q.state === 'open').reverse()
  const closed = data?.filter((q) => q.state === 'closed')
  return (
    <Screen scene="quiz" roomy>
      <header className="sky quiz-sky"><h1>{t('quiz')}</h1></header>
      <main className="sheet over-nav halves">
        {error && !data ? <LoadFailed again={reload} /> : !data ? <Loading /> : <>
          <div className="half">
            {error && <LoadFailed again={reload} />}
            {open.map((q) => <QuizTile key={q.id} quiz={q} />)}
            {!open.length && <section className="card"><strong>{t('noQuiz')}</strong><span className="muted">{t('noQuizHint')}</span></section>}
            {me.writesQuizzes && <ForWriters quizzes={data} />}
          </div>
          <div className="half">
            <Scores quizzes={data.filter(finished).slice(0, MOST).reverse()} />
            {closed.length > 0 && (
              <section className="rows" aria-labelledby="earlier">
                <h2 id="earlier">{t('earlierQuizzes')}</h2>
                {closed.map((q) => <Closed key={q.id} quiz={q} />)}
              </section>
            )}
          </div>
        </>}
      </main>
      <Nav />
    </Screen>
  )
}

const MOST = 10

// How your scores went from quiz to quiz, the latest on the right. The lists beside it have every score in words.
function Scores({ quizzes }) {
  const { t, language } = useApp()
  const [at, setAt] = useState(null)
  if (quizzes.length < 2) return null
  const shown = quizzes[at] ?? quizzes.at(-1)
  const point = (e) => {
    const under = document.elementFromPoint(e.clientX, e.clientY)
    const i = [...e.currentTarget.children].findIndex((column) => column.contains(under))
    if (i >= 0) setAt(i)
  }
  return (
    <section className="card" aria-labelledby="scores">
      <div><h2 id="scores">{t('yourScores')}</h2><p className="muted small">{t('yourScoresHint', { n: quizzes.length })}</p></div>
      <figure className="trend one">
        <div role="img" aria-label={t('scoresChart', { scores: quizzes.map((q) => q.score).join(language === 'en' ? ', ' : '、') })}>
          <div className="scale" style={{ height: 110 }}>{[QUESTIONS, QUESTIONS / 2, 0].map((n) => <span key={n}><b>{n}</b></span>)}</div>
          <div className={`columns ${at === null ? '' : 'picked'}`} style={{ height: 110 }} onPointerDown={point} onPointerMove={point}>
            {quizzes.map((q) => <span key={q.id} className={q === shown ? 'now' : undefined}><i style={{ height: `${q.score / QUESTIONS * 100}%` }} /></span>)}
          </div>
        </div>
        <figcaption><strong>{quizName(shown, language)}</strong><span className="muted small">{t('yourScore', { n: shown.score })}</span></figcaption>
      </figure>
    </section>
  )
}

// Goes straight to the next question, or to the results once finished.
export function QuizTile({ quiz }) {
  const { t, language } = useApp()
  const done = finished(quiz)
  return (
    <Link href={`/quiz/${quiz.id}${done ? '/results' : ''}`} className="tile quiz">
      <Ring n={done ? quiz.score : quiz.answered} total={QUESTIONS} />
      <span><strong>{t('quizTitle', { name: quizName(quiz, language) })}</strong><span>{done ? t('yourScore', { n: quiz.score }) : ends(quiz, t, language)}</span></span>
      <span className="hidden">{!done && t('countAnswered', { n: quiz.answered })}</span>
    </Link>
  )
}

function Closed({ quiz }) {
  const { t, language } = useApp()
  return (
    <Link href={`/quiz/${quiz.id}/results`} className="line">
      <span><strong>{t('quizTitle', { name: quizName(quiz, language) })}</strong><span className="muted small">{finished(quiz) ? t('yourScore', { n: quiz.score }) : ends(quiz, t, language)}</span></span>
      <Icon name="next" />
    </Link>
  )
}

export function Draft({ quiz }) {
  const { t, language } = useApp()
  return (
    <Link href={`/quiz/${quiz.id}/write`} className="line draft">
      <span className="bulb"><Bulb size={36} /></span>
      <span><strong>{t('quizTitle', { name: quizName(quiz, language) })}</strong>
        <span className="muted small">{quiz.state === 'draft' ? t('draftCount', { n: quiz.ready }) : t('changeQuizHint')}</span></span>
      <Icon name="next" />
    </Link>
  )
}

function ForWriters({ quizzes }) {
  const { t } = useApp()
  return (
    <section className="rows" aria-labelledby="writers">
      <h2 id="writers">{t('forQuizLeaders')}</h2>
      {quizzes.filter((q) => q.state !== 'closed').map((q) => <Draft key={q.id} quiz={q} />)}
      <Link href="/quiz/new" className="button"><Icon name="plus" weight={2.3} />{t('writeQuiz')}</Link>
    </section>
  )
}
