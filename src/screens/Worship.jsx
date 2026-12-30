import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { dayAfter, dayMonth, dayNumber, inputDate, isSaturday, monthShort, monthTitle, serviceTitle, shortDate, time, weekday, weekdayOf } from '../lib/dates.js'
import { firstName } from '../lib/names.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { doing, isEmpty, missing, placeName, placesOf, started, toCome, useWorship } from '../lib/worship.js'
import { Day, Dialog, Face, Icon, Loading, LoadFailed, Music, Nav, Problem, Screen } from '../ui.jsx'
import { Answer } from './Service.jsx'

const month = (service) => service.day.slice(0, 7)
// What you do in it, unless you said you cannot come.
const serves = (service, me) => placesOf(service, me).filter((p) => p.coming !== false)
const comma = (language) => (language === 'en' ? ', ' : '，')

export default function Worship() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useWorship(me)
  const [params, setParams] = useSearchParams()
  const [away, setAway] = useState(false)
  const services = data?.services ?? []
  const shown = services.find((s) => s.id === params.get('day')) ?? services.find(toCome) ?? services.at(-1)
  const inMonth = services.filter((s) => month(s) === month(shown))
  const show = (service) => setParams({ day: service.id }, { replace: true })
  const before = shown && services.findLast((s) => month(s) < month(shown))
  const after = shown && services.find((s) => month(s) > month(shown))
  const next = services.filter((s) => s.sent && s !== shown && toCome(s) && serves(s, me).length).slice(0, 2)
  return (
    <Screen scene="worship">
      <header className="sky worship-sky">
        <h1>{t('worshipTab')}</h1>
        {shown && (
          <span className="months">
            {before && <button type="button" className="round" aria-label={t('goTo', { month: monthTitle(before.day, language) })} onClick={() => show(services.find((s) => month(s) === month(before)))}><Icon name="back" /></button>}
            <strong aria-live="polite">{monthTitle(shown.day, language)}</strong>
            {after && <button type="button" className="round" aria-label={t('goTo', { month: monthTitle(after.day, language) })} onClick={() => show(after)}><Icon name="next" /></button>}
          </span>
        )}
      </header>
      <main className="sheet over-nav" style={{ gap: 13 }}>
        {error && !data ? <LoadFailed again={reload} /> : !data ? <Loading /> : <>
          {services.map((s) => <Asked key={s.id} service={s} reload={reload} />)}
          {shown ? <>
            <div role="group" aria-label={t('chooseService')} className="chips">
              {inMonth.map((s) => {
                const on = serves(s, me).length > 0
                return (
                  <button key={s.id} type="button" aria-pressed={s === shown} className={`chip ${on ? 'serving' : ''} ${s.sent ? '' : 'unsent'}`} onClick={() => show(s)}
                    aria-label={`${serviceTitle(s.day, language)}${on ? comma(language) + t('youServe') : ''}${s.sent ? '' : comma(language) + t('state_draft')}`}>
                    <span>{weekdayOf(s.day, language)}</span><b>{dayNumber(s.starts_at)}</b><i />
                  </button>
                )
              })}
            </div>
            <Planned service={shown} />
          </> : <section className="card"><strong>{t('noService')}</strong><span className="muted">{t('noServiceHint')}</span></section>}
          {next.length > 0 && <>
            <h2>{t('nextOn')}</h2>
            <div className="next-on">
              {next.map((s) => (
                <Link key={s.id} href={`/worship/${s.id}`}><Music />
                  <span><strong>{dayMonth(s.day, language)}</strong><span>{serves(s, me).map((p) => t(p.part === 'sound' ? 'soundDesk' : `part_${p.part}`)).join(comma(language))}</span></span></Link>
              ))}
            </div>
          </>}
          {data.onTeam && <button type="button" className="button slim" onClick={() => setAway(true)}><Icon name="calendar" />{t('markAway')}</button>}
          {me.writesWorship && (
            <section className="rows" style={{ marginTop: 8 }} aria-labelledby="planners">
              <h2 id="planners">{t('forWorshipLeaders')}</h2>
              <Row to="/worship/new" title={t('planService')} hint={t('planServiceHint')} />
              <Row to="/worship/team" title={t('worshipTeam')} hint={t('worshipTeamHint')} />
            </section>
          )}
          {away && <Away data={data} reload={reload} onClose={() => setAway(false)} />}
        </>}
      </main>
      <Nav />
    </Screen>
  )
}

export const Row = ({ to, title, hint, alert }) => (
  <Link href={to} className="line"><span><strong>{title}</strong><span className={alert ? 'alert small' : 'muted small'}>{hint}</span></span><Icon name="next" /></Link>
)

// One service on the schedule: who leads, who else serves, and the way in.
function Planned({ service }) {
  const { t, language, me } = useApp()
  // Whoever cannot come is shown as missing, to worship leaders too.
  const team = service.team.map((p) => (isEmpty(p) ? { ...p, id: null } : p))
  const leader = team.find((p) => p.part === 'leader')
  const others = team.filter((p) => p !== leader).sort((a, b) => (b.id === me.id) - (a.id === me.id))
  const leads = !leader ? t('youthService') : !leader.id ? t('no_leader') : leader.id === me.id ? t('youLead') : t('leads', { name: firstName(leader.name) })
  return (
    <section className="card">
      <div className="when">{leader ? <Place place={leader} size={52} /> : <Music size={44} />}
        <span><strong>{leads}</strong><span className="muted">{shortDate(service.starts_at, language)}{comma(language)}{time(service.starts_at, language)}</span></span></div>
      {!service.sent && <p className="muted small">{t('draftService')}</p>}
      {service.sent && others.length > 0 && <TeamFaces places={others} most={5} size={48} />}
      {service.sent ? <Link href={`/worship/${service.id}`} className={`button ${serves(service, me).length ? 'main' : ''}`}>{t('openService')}</Link>
        : <Link href={`/worship/${service.id}`} className="button main">{t('goOnPlanning')}</Link>}
    </section>
  )
}

const Place = ({ place, size }) => (place.id ? <Face person={place} size={size} /> : <span className="nobody" style={{ width: size, height: size }}><Icon name="plus" weight={2.4} /></span>)

// answers: also show who has said yes.
export function TeamFaces({ places, most, size, answers }) {
  const { t, me } = useApp()
  const columns = places.length <= most ? places.length : Math.ceil(places.length / 2)
  return (
    <ul className="team" style={{ '--columns': columns }}>
      {places.map((p) => (
        <li key={p.part} className={!p.id ? 'needed' : p.id === me.id && !answers ? 'me' : undefined}>
          <span><Place place={p} size={size} />{answers && p.id && <Said coming={p.coming} />}</span>
          <strong>{placeName(p, me, t)}</strong><span>{t(answers && p.part === 'leader' ? 'leading' : `part_${p.part}`)}</span>
        </li>
      ))}
    </ul>
  )
}

function Said({ coming }) {
  const { t } = useApp()
  return (
    <span className={`said ${coming === null ? '' : coming ? 'yes' : 'no'}`}>
      <span className="hidden">{t(coming === null ? 'saidNothing' : coming ? 'saidYes' : 'saidNo')}</span>
      {coming === null ? <span aria-hidden="true">?</span> : <Icon name={coming ? 'tick' : 'cross'} size={12} weight={3.4} />}
    </span>
  )
}

// Someone who cannot make it has asked you to take their part.
export function Asked({ service, reload }) {
  const { t, language } = useApp()
  const [, go] = useLocation()
  const answer = useAction(async (part, yes) => {
    await ask(supabase.rpc('answer_swap', { p_service: service.id, p_part: part, p_yes: yes }))
    if (yes) return go(`/worship/${service.id}`)
    await reload()
  }, (error) => (error.code === '42501' ? t('askGone') : ''))
  return service.asked.map((a) => (
    <section key={a.part} className="card">
      <div className="when"><Face person={a} size={48} />
        <span><strong>{t('cantMake', { name: firstName(a.name), date: shortDate(service.starts_at, language) })}</strong><span className="muted">{t('wouldBe', { parts: doing([a], t) })}</span></span></div>
      <div className="answers even">
        <button type="button" className="button yes" aria-disabled={answer.busy} onClick={() => answer.run(a.part, true)}>{t('beThere')}</button>
        <button type="button" className="button" aria-disabled={answer.busy} onClick={() => answer.run(a.part, false)}>{t('iCant')}</button>
      </div>
      <Problem>{answer.problem}</Problem>
    </section>
  ))
}

// Twelve weeks of Saturdays, and any other day that has a service.
function Away({ data, reload, onClose }) {
  const { t, language, me } = useApp()
  const today = inputDate(Date.now())
  const serving = data.services.filter((s) => s.sent && placesOf(s, me).some((p) => p.coming !== false)).map((s) => s.day)
  const days = Array.from({ length: 85 }, (_, i) => dayAfter(today, i))
    .filter((day) => isSaturday(day) || data.away.includes(day) || data.services.some((s) => s.day === day))
  const flip = useAction(async (day) => {
    const table = supabase.from('worship_away')
    if (data.away.includes(day)) await ask(table.delete().eq('person_id', me.id).eq('day', day))
    else {
      const { error } = await table.insert({ day })
      if (error && error.code !== '23505') throw error
    }
    await reload()
  })
  return (
    <Dialog title={t('markAway')} onClose={onClose}>
      <p className="muted">{t('awayHint')}</p>
      <div className="chips four" role="group" aria-label={t('markAway')}>
        {days.map((day) => (
          <button key={day} type="button" className="chip" aria-pressed={data.away.includes(day)} aria-disabled={flip.busy} aria-label={serviceTitle(day, language)} onClick={() => flip.run(day)}>
            <span>{monthShort(day, language)}</span><b>{Number(day.slice(8))}</b><i />
          </button>
        ))}
      </div>
      {data.away.some((day) => serving.includes(day)) && <p className="note" role="status">{t('awayButServing')}</p>}
      <Problem>{flip.problem}</Problem>
    </Dialog>
  )
}

// On Home: what someone asks of you, and the service this week.
export function WorshipNow({ worship }) {
  const { t, language, me } = useApp()
  const { data, error, reload } = worship
  if (error && !data) return <LoadFailed again={reload} />
  if (!data) return null
  const coming = data.services.filter(toCome)
  const week = thisWeek(data, me)
  const mine = week && placesOf(week, me)
  return <>
    {coming.map((s) => <Asked key={s.id} service={s} reload={reload} />)}
    {mine?.length > 0 && (
      <section className="card week">
        <Link href={`/worship/${week.id}`} className="when">
          <Day sun weekday={weekday(week.starts_at, language)} number={dayNumber(week.starts_at)} />
          <span><strong>{t('youthService')}</strong><span className="muted">{time(week.starts_at, language)}{comma(language)}{t('youAreHome', { parts: doing(mine, t) })}</span></span>
        </Link>
        <Answer service={week} reload={reload} home />
      </section>
    )}
    {mine?.length === 0 && (
      <Link href={`/worship/${week.id}`} className="not-serving">
        <Day weekday={weekday(week.starts_at, language)} number={dayNumber(week.starts_at)} />
        <span><strong>{t('youthService')}{comma(language)}{time(week.starts_at, language)}</strong><span>{data.onTeam ? t('notServing') : t('seeSongs')}</span></span>
      </Link>
    )}
  </>
}

// Further down Home: later services still waiting for your answer, and the next roster to finish.
export function WorshipLater({ data }) {
  const { t, language, me } = useApp()
  const coming = data?.services.filter(toCome) ?? []
  const week = thisWeek(data, me)
  const waiting = coming.filter((s) => s.sent && s !== week && placesOf(s, me).some((p) => p.coming === null))
  const todo = me.writesWorship && coming.find((s) => !started(s) && missing(s, t))
  return <>
    {waiting.map((s) => <Todo key={s.id} to={`/worship/${s.id}`} title={dayMonth(s.day, language)} hint={t('youAreAsk', { parts: doing(placesOf(s, me), t) })} />)}
    {todo && <Todo to={`/worship/${todo.id}/roster`} title={t('rosterFor', { date: dayMonth(todo.day, language) })} hint={missing(todo, t)} alert={todo.team.some(isEmpty)} />}
  </>
}

// The service in the next seven days, if there is one. With two, the one you serve in.
export const thisWeek = (data, me) => {
  const soon = data?.services.filter((s) => s.sent && toCome(s) && s.day < dayAfter(inputDate(Date.now()), 7)) ?? []
  return soon.find((s) => placesOf(s, me).length) ?? soon[0]
}

const Todo = ({ to, title, hint, alert }) => (
  <Link href={to} className="line draft"><span className="bulb sun"><Music /></span>
    <span><strong>{title}</strong><span className={alert ? 'alert small' : 'muted small'}>{hint}</span></span><Icon name="next" /></Link>
)
