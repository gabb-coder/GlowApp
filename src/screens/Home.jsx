import { useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName, useCell } from '../lib/cells.js'
import { dayNumber, meetingShort, partOfDay, shortDate, time, today, weekday } from '../lib/dates.js'
import { useInstall } from '../lib/install.js'
import { firstName } from '../lib/names.js'
import { finished, useQuizzes } from '../lib/quiz.js'
import { useVerse } from '../lib/verse.js'
import { useWorship } from '../lib/worship.js'
import { Day, Face, House, Icon, Lantern, Loading, LoadFailed, Nav, Screen } from '../ui.jsx'
import { Reply } from './Reply.jsx'
import { QuizTile } from './Quizzes.jsx'
import { EventTiles } from './Events.jsx'
import { PrayerTile } from './Prayer.jsx'
import { InstallOffer } from './Install.jsx'
import { NoticesOffer } from './Notices.jsx'
import { NewsCards } from './News.jsx'
import { SermonTile } from './Sermons.jsx'
import { PlanTiles } from './Plan.jsx'
import { ToDo } from './ToDo.jsx'
import { thisWeek, WorshipLater, WorshipNow } from './Worship.jsx'

export default function Home() {
  const { t, language, me } = useApp()
  const showCell = me.on('cell_groups')
  const cell = useCell(showCell ? me.cell_id : null)
  // What waits for an answer comes first, and then the news.
  const heading = <>
    <div className="heading"><h2 style={{ fontSize: 23 }}>{t('yourWeek')}</h2><span className="muted small">{today(language)}</span></div>
    {cell.error && cell.data && <LoadFailed again={cell.reload} />}
  </>
  const { offer } = useInstall()
  // One offer at a time: the next waits until Home is opened again. On an iPhone, notifications need the app installed first.
  const [offered] = useState(offer)
  const after = <>
    <InstallOffer />
    {(me.isDeveloper || (showCell && me.leads.length > 0) || me.followsUp || me.writesWorship || me.writesQuizzes) && <ToDo />}
    {me.on('announcements') && <NewsCards />}
    {!offer && !offered && me.on('notifications') && <NoticesOffer />}
  </>
  return (
    <Screen scene="home" roomy>
      <header className="sky greeting">
        <div className="who">
          <Face person={me} size={52} />
          <span><span className="small" style={{ color: '#dde4f7' }}>{t(partOfDay())}</span><h1>{firstName(me.name)}</h1></span>
        </div>
        <span className="tools">
          {me.isDeveloper && <Link href="/console" className="to-console" aria-label={t('console')}><Icon name="switch" size={22} /><span>{t('consoleShort')}</span></Link>}
          <Link href="/settings" className="round" aria-label={t('settings')}><Icon name="gear" size={24} /></Link>
        </span>
      </header>
      {me.on('todays_verse') ? <TodaysVerse /> : <p className="verse"><span>{t('verse')}</span><span>{t('verseRef')}</span></p>}
      <main className="sheet over-nav halves" style={{ paddingTop: 22, gap: 13 }}>
        {me.on('worship_schedule') ? <WeekWithWorship cell={showCell && cell} heading={heading} after={after} />
          : <Halves first={<>{heading}{showCell && <Week cell={cell} />}{after}</>} last={<Tiles />} />}
      </main>
      <Nav />
    </Screen>
  )
}

// One under the other on a phone, side by side where there is room.
const Halves = ({ first, last }) => <><div className="half">{first}</div><div className="half">{last}</div></>

function TodaysVerse() {
  const { t, language } = useApp()
  const { verse, noList, days } = useVerse()
  const shown = verse?.[language] ?? (noList ? { text: t('verse'), ref: t('verseRef') } : null)
  return (
    <Link href="/verse" className="verse">
      <span className={shown?.long ? 'long' : undefined}>{shown?.text}</span>
      <span>
        {shown?.ref}
        {days && <span className="days"><Lantern lit={days.total > 0} width={13} />{t(days.total > 1 ? 'daysMany' : days.total ? 'daysOne' : 'daysNone', { n: days.total })}</span>}
      </span>
    </Link>
  )
}

// In a week you serve, the service comes first and cell steps back to a tile beside the quiz, as in the design.
function WeekWithWorship({ cell, heading, after }) {
  const { me } = useApp()
  const worship = useWorship(me)
  const week = thisWeek(worship.data, me)
  const serving = week?.team.some((p) => p.id === me.id)
  const ready = worship.data || worship.error
  return <Halves first={<>{heading}{worship.error && worship.data && !cell?.error && <LoadFailed again={worship.reload} />}{ready ? <><WorshipNow worship={worship} />{cell && !serving && <Week cell={cell} />}<WorshipLater data={worship.data} /></> : <Loading />}{after}</>}
    last={ready && <Tiles>{cell && serving && <CellTile data={cell.data} />}</Tiles>} />
}

function CellTile({ data }) {
  const { t, language, me } = useApp()
  if (!data) return null
  const { cell, meeting, gone } = data
  const ahead = meeting && new Date(meeting.starts_at) > new Date()
  const mine = meeting?.meeting_replies.find((r) => r.person_id === me.id)?.answer
  return (
    <Link href="/cell" className="tile cell"><House />
      <span><strong>{t('cellName', { name: ourName(cell, language) })}</strong>{gone && <span className="alert block">{t('cellOff', { date: shortDate(gone.starts_at, language) })}</span>}
        {(meeting || !gone) && <span className="block">{meeting ? meetingShort(meeting.starts_at, language) : t('noMeeting')}</span>}
        {ahead && <span className="block">{t({ coming: 'youAreComing', not_this_week: 'notThisWeek' }[mine] ?? 'areYouComing')}</span>}</span></Link>
  )
}

// Side by side, in the order of the design: cell, quiz, prayer wall, events.
function Tiles({ children }) {
  const { me } = useApp()
  const more = <>{me.on('prayer_wall') && <PrayerTile />}{me.on('sermon_notes') && <SermonTile />}{me.on('events_and_camp') && <EventTiles />}{me.on('reading_plan') && <PlanTiles />}</>
  return me.on('quiz') ? <QuizNow after={more}>{children}</QuizNow> : <div className="tiles">{children}{more}</div>
}

// The open quiz that closes first and is not finished, or else the last one finished.
function QuizNow({ children, after }) {
  const { data } = useQuizzes()
  const open = data?.filter((q) => q.state === 'open') ?? []
  const quiz = open.filter((q) => !finished(q)).at(-1) ?? open[0]
  return <div className="tiles">{children}{quiz && <QuizTile quiz={quiz} />}{after}</div>
}

function Week({ cell: loaded }) {
  const { t, language } = useApp()
  const { data, error, reload } = loaded
  if (error && !data) return <LoadFailed again={reload} />
  if (data === undefined) return <Loading />
  if (!data) return <section className="card"><div className="when"><span><strong>{t('noCell')}</strong><span className="muted">{t('noCellHint')}</span></span></div></section>
  const { cell, meeting, gone } = data
  const name = t('cellName', { name: ourName(cell, language) })
  if (!meeting) {
    return (
      <Link href="/cell" className="card">
        <span className="when"><span><strong>{name}</strong>{gone ? <span className="alert">{t('cellOff', { date: shortDate(gone.starts_at, language) })}</span> : <span className="muted">{t('noMeeting')}</span>}</span></span>
      </Link>
    )
  }
  const place = inLang(meeting, 'place', language) || inLang(cell, 'place', language)
  return (
    <section className="card week">
      {gone && <p className="note">{t('cellOff', { date: shortDate(gone.starts_at, language) })}</p>}
      <Link href="/cell" className="when">
        <Day sun weekday={weekday(meeting.starts_at, language)} number={dayNumber(meeting.starts_at)} />
        <span><strong>{name}</strong><span className="muted">{[time(meeting.starts_at, language), place].filter(Boolean).join(language === 'en' ? ', ' : '，')}</span></span>
      </Link>
      <Reply key={meeting.id} cell={loaded} />
    </section>
  )
}
