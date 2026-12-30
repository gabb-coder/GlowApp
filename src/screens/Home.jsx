import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName, useCell } from '../lib/cells.js'
import { dayNumber, partOfDay, time, today, weekday } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { Day, Face, Icon, Loading, LoadFailed, Nav, Screen } from '../ui.jsx'
import { Reply } from './Reply.jsx'

export default function Home() {
  const { t, language, me } = useApp()
  const showCell = me.on('cell_groups')
  return (
    <Screen scene="home">
      <header className="sky greeting">
        <div className="who">
          <Face person={me} size={52} />
          <span><span className="small" style={{ color: '#dde4f7' }}>{t(partOfDay())}</span><h1>{firstName(me.name)}</h1></span>
        </div>
        <Link href="/settings" className="round" aria-label={t('settings')}><Icon name="gear" size={24} /></Link>
      </header>
      <p className="verse"><span>{t('verse')}</span><span>{t('verseRef')}</span></p>
      <main className="sheet over-nav" style={{ paddingTop: 22, gap: 13 }}>
        <div className="heading"><h2 style={{ fontSize: 23 }}>{t('yourWeek')}</h2><span className="muted small">{today(language)}</span></div>
        {showCell && <Week />}
        {me.isDeveloper && (
          <Link href="/console" className="tile">
            <span className="day" style={{ width: 46, height: 46, background: '#fff', color: 'var(--violet-ink)' }}><Icon name="people" size={24} /></span>
            <span><strong>{t('console')}</strong><span>{t('consoleHint')}</span></span>
          </Link>
        )}
      </main>
      <Nav />
    </Screen>
  )
}

function Week() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useCell(me.cell_id)
  if (error && !data) return <LoadFailed again={reload} />
  if (data === undefined) return <Loading />
  if (!data) return <section className="card"><div className="when"><span><strong>{t('noCell')}</strong><span className="muted">{t('noCellHint')}</span></span></div></section>
  const { cell, meeting } = data
  const name = t('cellName', { name: ourName(cell, language) })
  if (!meeting) {
    return (
      <Link href="/cell" className="card">
        <span className="when"><span><strong>{name}</strong><span className="muted">{t('noMeeting')}</span></span></span>
      </Link>
    )
  }
  const place = inLang(meeting, 'place', language) || inLang(cell, 'place', language)
  return (
    <section className="card week">
      <Link href="/cell" className="when">
        <Day sun weekday={weekday(meeting.starts_at, language)} number={dayNumber(meeting.starts_at)} />
        <span><strong>{name}</strong><span className="muted">{[time(meeting.starts_at, language), place].filter(Boolean).join(language === 'en' ? ', ' : '，')}</span></span>
      </Link>
      <Reply meeting={meeting} reload={reload} />
    </section>
  )
}
