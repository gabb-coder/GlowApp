import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { cheer, finished, QUESTIONS, quizName, useQuiz } from '../lib/quiz.js'
import { ask, supabase } from '../lib/supabase.js'
import { useLoad } from '../lib/useLoad.js'
import { Bulb, Face, Icon, Loading, LoadFailed, Nav, Screen } from '../ui.jsx'

export default function QuizResults({ id }) {
  const { t, language } = useApp()
  const { data, error, reload } = useQuiz(id)
  const results = useLoad(() => ask(supabase.rpc('quiz_results', { p_quiz: id })), [id])
  if (data === null) return <Redirect to="/quiz" replace />
  // Nothing to see before you have finished.
  if (data && results.data === null) return <Redirect to={`/quiz/${id}`} replace />
  const ready = data && results.data
  const quiz = data?.quiz
  const score = quiz && finished(quiz) ? quiz.score : null
  const others = data?.quizzes.filter((q) => q.id !== id && finished(q)) ?? []
  const best = others.length > 0 && others.every((q) => q.score <= score)
  return (
    <Screen scene="results">
      <header className="form-top results-top">
        <Link href="/quiz" className="round" aria-label={t('back')}><Icon name="back" size={22} weight={2.1} /></Link>
        <h1>{quiz && t('quizResults', { name: quizName(quiz, language) })}</h1>
      </header>
      <div className="my-score">
        {score !== null && <BigRing score={score} />}
        {quiz && <span className="days">{t(score === null ? 'notFinished' : best ? 'yourBest' : cheer(score))}</span>}
      </div>
      <main className="sheet over-nav" style={{ paddingTop: 22, gap: 13 }}>
        {ready ? <Results {...data} results={results.data} />
          : (error && !data) || (results.error && !results.data) ? <LoadFailed again={() => Promise.all([reload(), results.reload()])} /> : <Loading />}
      </main>
      <Nav />
    </Screen>
  )
}

function Results({ quiz, questions, results }) {
  const { t, language, me } = useApp()
  const { cells, missed, scores } = results
  const one = missed && questions.find((q) => q.position === missed)
  const right = one?.quiz_keys?.right_option - 1
  return <>
    <div className="heading"><h2>{t(me.on('cell_groups') ? 'howCellsDid' : 'howItWent')}</h2><span className="muted small">{t('howManyAnswered', { n: results.finished, total: results.people })}</span></div>
    {me.on('cell_groups') && (cells.length ? (
      <ol className="ranks">
        {cells.map((c) => {
          // Cells with the same average share a place.
          const place = 1 + cells.filter((other) => other.average > c.average).length
          return (
            <li key={c.name} className={place === 1 ? 'first' : ''}>
              <b>{place}</b><strong>{ourName(c, language)}</strong><i><i style={{ width: `${c.average * 10}%` }} /></i><span>{Number(c.average).toFixed(1)}</span>
            </li>
          )
        })}
      </ol>
    ) : <p className="card muted">{t('cellsLater')}</p>)}
    {one?.quiz_keys && (
      <section className="missed">
        <Bulb />
        <span><strong>{t('mostMissed')}</strong>
          <span>{inLang(one, 'question', language)} <b>{(language !== 'en' && one.options_zh[right]) || one.options[right]}</b>{language === 'en' ? ', ' : '，'}{quizName(quiz, language)}:{one.verse}{language === 'en' ? '.' : '。'}</span></span>
      </section>
    )}
    <Link href={`/quiz/${quiz.id}`} className="button">{t(finished(quiz) ? 'goOver' : 'tryPractice')}</Link>
    {scores.length > 0 && (
      <section className="card">
        <h2>{t('yourCellScores')}</h2>
        <span className="muted small">{t('yourCellScoresHint')}</span>
        <ul className="scores">
          {scores.map((p) => <li key={p.id}><Face person={p} size={36} /><span>{p.name}</span><strong className={p.score === null ? 'muted' : ''}>{p.score ?? t('notYet')}</strong></li>)}
        </ul>
      </section>
    )}
    {me.writesQuizzes && <Link href={`/quiz/${quiz.id}/write`} className="line"><span><strong>{t('changeQuiz')}</strong>{quiz.state !== 'closed' && <span className="muted small">{t('changeQuizHint')}</span>}</span><Icon name="next" /></Link>}
  </>
}

function BigRing({ score }) {
  const { t } = useApp()
  return (
    <svg role="img" aria-label={t('yourScore', { n: score })} width="128" height="128" viewBox="0 0 128 128">
      <circle cx="64" cy="64" r="50" fill="rgba(13,20,50,.45)" stroke="rgba(255,255,255,.25)" strokeWidth="11" />
      {score > 0 && <circle cx="64" cy="64" r="50" fill="none" stroke="#FFC25C" strokeWidth="11" strokeLinecap="round" pathLength="100" strokeDasharray={`${score / QUESTIONS * 100} 100`} transform="rotate(-90 64 64)" />}
      <text className="serif" x="64" y="71" textAnchor="middle" fontWeight="700" fontSize="38" fill="#fff">{score}</text>
      <text x="64" y="90" textAnchor="middle" fontWeight="600" fontSize="13" fill="#E3E8F8">{t('outOf')}</text>
    </svg>
  )
}
