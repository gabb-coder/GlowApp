import { useEffect, useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { allowed, canPush, needsHomeScreen, noticeState, turnOff, turnOn } from '../lib/push.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Steps } from './Install.jsx'
import { Dialog, Icon, Loading, LoadFailed, Problem } from '../ui.jsx'

// What it is about, and the parts of the app it needs, the first of which names it.
const topics = [['cell', 'cell_groups'], ['worship', 'worship_schedule'], ['announcements', 'announcements'], ['events', 'events_and_camp'], ['quiz', 'quiz'],
  ['sermons', 'sermon_notes'], ['prayer', 'prayer_wall', 'prayer_updates']]

function useTurnOn(done) {
  const { t, me } = useApp()
  const act = useAction(async (key) => {
    if (await turnOn(key, me)) return done()
    act.setProblem(t(allowed() === 'denied' ? 'noticesBlocked' : 'noticesNotYet'))
  })
  return act
}

export function Notices({ onClose }) {
  const { t } = useApp()
  const { data, error, reload } = useLoad(noticeState, [])
  return (
    <Dialog title={t('notifications')} onClose={onClose}>
      {needsHomeScreen() ? <><p>{t('noticesIphone')}</p><Steps /></>
        : !canPush() ? <p>{t('noticesCannot')}</p>
          : !data ? error ? <LoadFailed again={reload} /> : <Loading />
            : data.on ? <Chosen state={data} reload={reload} /> : <Off state={data} reload={reload} />}
    </Dialog>
  )
}

function Off({ state, reload }) {
  const { t } = useApp()
  const on = useTurnOn(reload)
  return <>
    <p>{t('noticesWhat')}</p>
    <p className="muted small">{t('noticesNight')}</p>
    {!state.key ? <p role="status">{t('noticesSoon')}</p> : <>
      <Problem>{on.problem || (allowed() === 'denied' && t('noticesBlocked'))}</Problem>
      <button type="button" className="button main" disabled={on.busy} onClick={() => on.run(state.key)}><Icon name="bell" />{t(on.busy ? 'saving' : 'noticesOn')}</button>
    </>}
  </>
}

function Chosen({ state, reload }) {
  const { t, me } = useApp()
  const [notWanted, setNotWanted] = useState(state.not_wanted)
  // Nobody gets this one unless they ask for it.
  const [reading, setReading] = useState(state.wanted.includes('reading'))
  const [sent, setSent] = useState(false)
  // All are saved together, so one tap at a time.
  const choose = useAction(async (topic) => {
    const daily = topic === 'reading' ? !reading : reading
    const next = topic === 'reading' ? notWanted : notWanted.includes(topic) ? notWanted.filter((x) => x !== topic) : [...notWanted, topic]
    await ask(supabase.rpc('choose_notices', { p_not_wanted: next, p_wanted: daily ? ['reading'] : [] }))
    setNotWanted(next)
    setReading(daily)
  })
  const test = useAction(async () => { await ask(supabase.rpc('test_notice')); setSent(true) })
  const off = useAction(async () => { await turnOff(); await reload() })
  return <>
    <p role="status">{t('noticesAreOn')}</p>
    <fieldset className="fields"><legend className="label">{t('noticesAbout')}</legend>
      {topics.filter(([, ...needs]) => needs.every((feature) => me.on(feature))).map(([topic, feature]) => (
        <label key={topic} className="tick" style={{ fontSize: 15, minHeight: 44, alignItems: 'center' }}>
          <input type="checkbox" checked={!notWanted.includes(topic)} aria-disabled={choose.busy} onChange={() => choose.run(topic)} />{t(feature)}
        </label>
      ))}
      {me.on('reading_plan') && <label className="tick" style={{ fontSize: 15 }}>
        <input type="checkbox" checked={reading} aria-disabled={choose.busy} onChange={() => choose.run('reading')} /><span>{t('noticesReading')}<br /><span className="muted small">{t('noticesReadingHint')}</span></span>
      </label>}
    </fieldset>
    <p className="muted small">{t('noticesNight')}</p>
    <Problem>{choose.problem || test.problem || off.problem}</Problem>
    {sent ? <p role="status">{t('noticesTestSent')}</p>
      : <button type="button" className="button" disabled={test.busy} onClick={test.run}>{t('noticesTest')}</button>}
    <button type="button" className="button coral" disabled={off.busy} onClick={off.run}>{t('noticesOff')}</button>
  </>
}

// Offered once on Home, to a phone that can and has not been asked. "Not now" is kept on this phone.
const LATER = 'glow.notices.later'
export function NoticesOffer() {
  const { t, me } = useApp()
  const [hidden, setHidden] = useState(() => localStorage.getItem(LATER) === me.id || allowed() !== 'default')
  const [key, setKey] = useState(null)
  useEffect(() => {
    if (!hidden) noticeState().then((s) => setKey(s.on ? null : s.key), () => {})
  }, [hidden])
  const later = () => { localStorage.setItem(LATER, me.id); setHidden(true) }
  const on = useTurnOn(() => setHidden(true))
  if (hidden || !key) return null
  return (
    <section className="card" aria-labelledby="offer" style={{ gap: 12 }}>
      <div className="when"><span className="bulb sun"><Icon name="bell" size={24} /></span><span><strong id="offer">{t('noticesOffer')}</strong><span className="muted small">{t('noticesWhat')}</span></span></div>
      <Problem>{on.problem}</Problem>
      <div className="two">
        <button type="button" className="button slim main" disabled={on.busy} onClick={() => on.run(key)}>{t('noticesOn')}</button>
        <button type="button" className="button slim" onClick={later}>{t('notNow')}</button>
      </div>
    </section>
  )
}
