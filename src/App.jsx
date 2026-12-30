import { lazy, Suspense, useEffect } from 'react'
import { Redirect, Route, Switch } from 'wouter'
import { AppProvider, useApp } from './lib/app.jsx'
import { LoadFailed, Screen } from './ui.jsx'
import Join, { forgetForm } from './screens/Join.jsx'
import Locked from './screens/Locked.jsx'
import Home from './screens/Home.jsx'
import Cell from './screens/Cell.jsx'
import MeetingForm from './screens/MeetingForm.jsx'
import CellForm from './screens/CellForm.jsx'
import Parent from './screens/Parent.jsx'
import Privacy from './screens/Privacy.jsx'

const Console = lazy(() => import('./screens/Console.jsx'))

// What shows here follows the account. What anyone can read or change is
// decided by the database, so a screen shown by mistake would be empty.
function Inside() {
  const { session, me, failed, reloadMe } = useApp()
  const joined = Boolean(me)
  useEffect(() => { if (joined) forgetForm() }, [joined])
  if (session === null) return <Join />
  if (session && me === null) return <Join />
  if (failed && !me) return <Screen scene="join"><main className="sheet" style={{ marginTop: 236 }}><LoadFailed again={reloadMe} /></main></Screen>
  if (!me) return <Screen scene="join" />
  if (me.status !== 'active') return <Locked />
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/cell" component={Cell} />
      <Route path="/cell/meeting" component={MeetingForm} />
      <Route path="/cell/details" component={CellForm} />
      <Route path="/console">{me.isDeveloper ? <Suspense fallback={null}><Console /></Suspense> : <Redirect to="/" replace />}</Route>
      <Route><Redirect to="/" replace /></Route>
    </Switch>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Switch>
        <Route path="/parent" component={Parent} />
        <Route path="/privacy" component={Privacy} />
        <Route component={Inside} />
      </Switch>
    </AppProvider>
  )
}
