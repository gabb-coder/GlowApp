import { Component, lazy, Suspense, useEffect } from 'react'
import { Redirect, Route, Switch, useLocation } from 'wouter'
import { AppProvider, useApp } from './lib/app.jsx'
import './lib/trail.js'
import './lib/install.js'
import { canPost } from './lib/news.js'
import { Loading, LoadFailed, Screen, Side, Told } from './ui.jsx'
import { mayLeave } from './screens/FormPage.jsx'
import Join, { forgetForm } from './screens/Join.jsx'
import Locked from './screens/Locked.jsx'
import Home from './screens/Home.jsx'
import Cell from './screens/Cell.jsx'
import MeetingForm from './screens/MeetingForm.jsx'
import CellForm from './screens/CellForm.jsx'
import PastMeetings from './screens/PastMeetings.jsx'
import Visitors from './screens/Visitors.jsx'
import Settings from './screens/Settings.jsx'
import Verse from './screens/Verse.jsx'
import EarlierVerses from './screens/EarlierVerses.jsx'
import Quizzes from './screens/Quizzes.jsx'
import Quiz from './screens/Quiz.jsx'
import QuizResults from './screens/QuizResults.jsx'
import { NewQuiz, WriteQuestion, WriteQuiz } from './screens/WriteQuiz.jsx'
import Worship from './screens/Worship.jsx'
import Service, { Chords } from './screens/Service.jsx'
import { Roster, ServiceTime, Songs, Team } from './screens/PlanWorship.jsx'
import Events from './screens/Events.jsx'
import Event from './screens/Event.jsx'
import EventForm from './screens/EventForm.jsx'
import EventPeople from './screens/EventPeople.jsx'
import Album from './screens/Album.jsx'
import { Contacts, MedicalForm } from './screens/Medical.jsx'
import Attendance from './screens/Attendance.jsx'
import FollowUp from './screens/FollowUp.jsx'
import Trends from './screens/Trends.jsx'
import Prayer from './screens/Prayer.jsx'
import News, { NewsForm } from './screens/News.jsx'
import Sermons, { Sermon, SermonForm } from './screens/Sermons.jsx'
import Plan, { NewPlan } from './screens/Plan.jsx'
import Privacy from './screens/Privacy.jsx'
import NewPassword from './screens/NewPassword.jsx'

const Console = lazy(() => import('./screens/Console.jsx'))

const Plain = ({ children }) => <Screen scene="join"><header className="sky low" /><main className="sheet">{children}</main></Screen>
const reloadPage = () => location.reload()

// Without this a screen that breaks, or a file that cannot load, leaves a blank page.
class Safe extends Component {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() { return this.state.broken ? <Plain><LoadFailed again={reloadPage} /></Plain> : this.props.children }
}

// What shows here follows the account. What anyone can read or change is
// decided by the database, so a screen shown by mistake would be empty.
function Inside() {
  const { session, me, failed, reloadMe } = useApp()
  const joined = Boolean(me)
  useEffect(() => { if (joined) forgetForm() }, [joined])
  const [path, go] = useLocation()
  useEffect(() => {
    const opened = ({ data }) => { if (/^\/(?!\/)/.test(data?.open) && mayLeave(data.open)) go(data.open, { replace: data.open === location.pathname }) }
    navigator.serviceWorker?.addEventListener('message', opened)
    return () => navigator.serviceWorker?.removeEventListener('message', opened)
  }, [go])
  if (session === null) return <Join />
  if (session && me === null) return <Join />
  if (failed && !me) return <Plain><LoadFailed again={session ? reloadMe : reloadPage} /></Plain>
  if (!me) return <Plain><Loading /></Plain>
  if (me.status !== 'active') return <Locked />
  // The console has a menu of its own.
  return <>
    {!/^\/console(\/|$)/.test(path) && <Side leave={(to) => (e) => { if (!mayLeave(to)) e.preventDefault() }} />}
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/cell" component={Cell} />
      <Route path="/cell/meeting" component={MeetingForm} />
      <Route path="/cell/details" component={CellForm} />
      <Route path="/cell/past" component={PastMeetings} />
      <Route path="/cell/visitors" component={Visitors} />
      {me.takesAttendance && <Route path="/attendance/:id">{({ id }) => <Attendance key={id} id={id} />}</Route>}
      {me.followsUp && <Route path="/follow-up" component={FollowUp} />}
      {me.seesTrends && <Route path="/trends" component={Trends} />}
      {me.on('prayer_wall') && <Route path="/prayer" component={Prayer} />}
      <Route path="/settings" component={Settings} />
      <Route path="/verse">{me.on('todays_verse') ? <Verse /> : <Redirect to="/" replace />}</Route>
      {me.on('todays_verse') && <Route path="/verse/earlier" component={EarlierVerses} />}
      {me.on('quiz') && <Route path="/quiz" component={Quizzes} />}
      {me.writesQuizzes && <Route path="/quiz/new" component={NewQuiz} />}
      {me.writesQuizzes && <Route path="/quiz/:id/write">{({ id }) => <WriteQuiz id={id} />}</Route>}
      {me.writesQuizzes && <Route path="/quiz/:id/write/:n">{({ id, n }) => <WriteQuestion key={`${id} ${n}`} id={id} n={Number(n)} />}</Route>}
      {me.on('quiz') && <Route path="/quiz/:id">{({ id }) => <Quiz id={id} />}</Route>}
      {me.on('quiz') && <Route path="/quiz/:id/results">{({ id }) => <QuizResults id={id} />}</Route>}
      {me.on('worship_schedule') && <Route path="/worship" component={Worship} />}
      {me.writesWorship && <Route path="/worship/new"><ServiceTime /></Route>}
      {me.writesWorship && <Route path="/worship/team" component={Team} />}
      {me.writesWorship && <Route path="/worship/:id/time">{({ id }) => <ServiceTime id={id} />}</Route>}
      {me.writesWorship && <Route path="/worship/:id/roster">{({ id }) => <Roster id={id} />}</Route>}
      {me.writesWorship && <Route path="/worship/:id/songs">{({ id }) => <Songs id={id} />}</Route>}
      {me.on('worship_schedule') && <Route path="/worship/:id/chords">{({ id }) => <Chords id={id} />}</Route>}
      {me.on('worship_schedule') && <Route path="/worship/:id">{({ id }) => <Service id={id} />}</Route>}
      {me.on('events_and_camp') && <Route path="/events" component={Events} />}
      {me.leadsCamp && <Route path="/events/new"><EventForm /></Route>}
      {me.leadsCamp && <Route path="/events/:id/edit">{({ id }) => <EventForm id={id} />}</Route>}
      {me.leadsCamp && <Route path="/events/:id/people">{({ id }) => <EventPeople id={id} />}</Route>}
      {me.leadsCamp && me.on('camp_medical') && <Route path="/events/:id/contacts">{({ id }) => <Contacts id={id} />}</Route>}
      {me.on('events_and_camp') && me.on('camp_medical') && <Route path="/events/:id/medical">{({ id }) => <MedicalForm id={id} />}</Route>}
      {me.on('events_and_camp') && me.on('camp_album') && <Route path="/events/:id/album">{({ id }) => <Album key={id} id={id} />}</Route>}
      {me.on('events_and_camp') && <Route path="/events/:id">{({ id }) => <Event id={id} />}</Route>}
      {me.on('announcements') && <Route path="/news" component={News} />}
      {canPost(me) && <Route path="/news/new"><NewsForm /></Route>}
      {canPost(me) && <Route path="/news/:id/edit">{({ id }) => <NewsForm key={id} id={id} />}</Route>}
      {me.on('sermon_notes') && <Route path="/sermons" component={Sermons} />}
      {me.writesSermons && <Route path="/sermons/new"><SermonForm /></Route>}
      {me.writesSermons && <Route path="/sermons/:id/edit">{({ id }) => <SermonForm key={id} id={id} />}</Route>}
      {me.on('sermon_notes') && <Route path="/sermons/:id">{({ id }) => <Sermon key={id} id={id} />}</Route>}
      {me.on('reading_plan') && <Route path="/plan" component={Plan} />}
      {me.on('reading_plan') && <Route path="/plan/new" component={NewPlan} />}
      <Route path="/console/:part?">{({ part }) => (me.isDeveloper ? <Suspense fallback={null}><Console part={part} /></Suspense> : <Redirect to="/" replace />)}</Route>
      <Route><Redirect to="/" replace /></Route>
    </Switch>
  </>
}

export default function App() {
  return (
    <AppProvider>
      <Told />
      <Safe><Switch>
        <Route path="/password" component={NewPassword} />
        <Route path="/privacy" component={Privacy} />
        <Route component={Inside} />
      </Switch></Safe>
    </AppProvider>
  )
}
