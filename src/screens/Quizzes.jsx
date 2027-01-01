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
