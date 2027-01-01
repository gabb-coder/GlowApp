import { useApp } from '../lib/app.jsx'
import { dayBefore, dayTitle, weekdayOf } from '../lib/dates.js'
import { useAnswer } from '../lib/useAnswer.js'
import { markRead, useVerse } from '../lib/verse.js'
import { Back, Lantern, Loading, Problem, Screen } from '../ui.jsx'

export default function Verse() {
  const { t, language, reloadMe } = useApp()
  const { day, verse, noList, days, error, reload, showRead } = useVerse()
  const save = useAnswer({ now: days?.read, show: showRead, save: (read) => markRead(day, read), reload,
    explain: (problem) => {
      if (problem.code !== '42501') return ''
      // Refused: the day has changed, or the switch has. Show how things are now.
      reloadMe()
      return t('verseNotSaved')
    } })
  const other = language === 'en' ? 'zh-Hans' : 'en'
  return (
    <Screen scene="verse">
      <header className="form-top verse-top">
        <Back to="/" />
        <h1>{dayTitle(day, language)}</h1>
      </header>
      {/* Only once the days are known, so it floats up when tapped and not each time the page opens. */}
      {days && <Rising up={days.read} />}
      <main className="verse-page">
        {verse && <>
          <p className={`first ${verse[language].long ? 'long' : ''}`}>{verse[language].text}</p>
          <span className="ref">{verse[language].ref}{verse[language].from}</span>
          <p className="second" lang={other}>{verse[other].text}</p>
          <span className="ref small" lang={other}>{verse[other].ref}{verse[other].from}</span>
        </>}
        {!verse && !noList && <Loading />}
        {noList && <div className="verse-failed"><Problem>{t('failed')}</Problem><button type="button" className="button" onClick={() => location.reload()}>{t('tryAgain')}</button></div>}
        <div className="lanterns">
          {days && <Lit day={day} days={days} />}
          <Problem>{save.problem || (error && t('failed'))}</Problem>
          {!days && error && <button type="button" className="button main" onClick={reload}>{t('tryAgain')}</button>}
          {days && <button type="button" className="button main" onClick={() => save.answer({ tapped: 'read', answer: !days.read })}>{t(days.read ? 'verseUndo' : 'verseRead')}</button>}
        </div>
      </main>
    </Screen>
  )
}

function Lit({ day, days }) {
  const { t, language } = useApp()
  const { before, read, total, lit } = days
  const words = read ? (total > 1 ? 'litDays' : 'litToday') : before ? 'lightDays' : 'lightFirst'
  return (
    <section className="lit">
      <strong aria-live="polite">{t(words, { n: before + 1 })}</strong>
      <ul>
        {[6, 5, 4, 3, 2, 1, 0].map((ago) => {
          const date = dayBefore(day, ago)
          const on = lit.includes(date)
          return (
            <li key={date} className={ago ? '' : 'now'}>
              <Lantern lit={on} width={22} />{ago ? weekdayOf(date, language) : t('todayShort')}
              <span className="hidden">{t(on ? 'lanternLit' : 'lanternUnlit')}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// The lantern that floats up when today is marked, drawn as in the design.
const Rising = ({ up }) => (
  <svg className={`rising ${up ? 'up' : ''}`} aria-hidden="true" width="90" height="100" viewBox="-45 -50 90 100">
    <defs><radialGradient id="rising"><stop offset="0" stopColor="#FFD27A" stopOpacity=".8" /><stop offset="1" stopColor="#FFB65C" stopOpacity="0" /></radialGradient></defs>
    <circle r="42" fill="url(#rising)" />
    <path d="M-15 -17 Q-14 -24 0 -24.5 Q14 -24 15 -17 L11.5 16 Q0 21 -11.5 16 Z" fill="#FFC765" />
    <ellipse cx="0" cy="16" rx="11" ry="3.2" fill="#FFF6D6" />
  </svg>
)
