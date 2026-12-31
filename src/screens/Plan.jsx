import { useRef, useState } from 'react'
import { Link, Redirect, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { dayAfter, dayMonthShort, inputDate, shortDay } from '../lib/dates.js'
import { bookName, LONGEST, makeDays, markDay, passage, planTitles, READY, usePlans } from '../lib/plan.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { books } from '../text/books.js'
import { Dialog, Field, Icon, Loading, LoadFailed, Problem } from '../ui.jsx'
import { Both } from './Both.jsx'
import { FormPage, SheetForm, useUnsaved } from './FormPage.jsx'

const OpenBook = ({ size = 46 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48">
    <path d="M4 12 C11 9 18 9.6 24 14 C30 9.6 37 9 44 12 V38 C37 35 30 35.6 24 40 C18 35.6 11 35 4 38 Z" fill="#2B4F94" />
    <path d="M7 11.6 C13 9.4 19 10 24 14 V36.6 C19 32.8 13 32.2 7 34.2 Z" fill="#fff" /><path d="M41 11.6 C35 9.4 29 10 24 14 V36.6 C29 32.8 35 32.2 41 34.2 Z" fill="#E4ECFB" />
    <path d="M33 9.6 V23 L36 20.4 L39 23 V10.8 Q36 9.6 33 9.6 Z" fill="#FF9F45" />
  </svg>
)

const forWhom = (p, t, language) => (p.cell_id ? t('cellName', { name: ourName({ name: p.cell_name, name_zh: p.cell_name_zh }, language) }) : t('everyone'))
const canStart = (me) => me.isDeveloper || (me.on('cell_groups') && me.leads.length > 0)

// What was just tapped shows at once, and goes back if it could not be saved.
function useTick(plan, day, reload) {
  const { t } = useApp()
  const [tapped, setTapped] = useState(null)
  const on = tapped ?? day.read
  const tick = useAction(async () => {
    setTapped(!on)
    try {
      await markDay(plan.id, day.n, !on)
    } catch (error) {
      // Refused: it has just been ended, or the day has changed. Show how things are now.
      if (error.code === '42501') await reload()
      throw error
    } finally { setTapped(null) }
    await reload()
  }, (error) => error.code === '42501' && t('planNotSaved'))
  return { on, ...tick }
}

// On Home: today's passage with a tick, for your cell's plan and the one for everyone.
export function PlanTiles() {
  const { t, me } = useApp()
  const { data, reload } = usePlans(me)
  if (!data) return null
  const mine = data.filter((p) => p.mine)
  if (!mine.length && canStart(me)) return <Link href="/plan" className="tile across plan-tile"><OpenBook /><span><strong>{t('reading_plan')}</strong><span>{t('planStart')}</span></span></Link>
  return mine.map((p) => (p.now ? <PlanToday key={p.id} plan={p} day={p.now} reload={reload} /> : <PlanTile key={p.id} plan={p} />))
}

function PlanTile({ plan: p }) {
  const { t, language } = useApp()
  return (
    <Link href="/plan" className="tile across plan-tile"><OpenBook />
      <span><strong>{inLang(p, 'title', language)}</strong><span>{p.over ? t('planFar', { n: p.read, total: p.days.length }) : t('planStarts', { date: shortDay(p.starts_on, language) })}</span></span></Link>
  )
}

function PlanToday({ plan: p, day, reload }) {
  const { t, language } = useApp()
  const { on, busy, run, problem } = useTick(p, day, reload)
  const name = passage(day, language)
  return (
    <div className="tile across plan-tile">
      <Link href="/plan"><OpenBook />
        <span><strong>{name}</strong><span className="block">{inLang(p, 'title', language)}</span><span className="block">{t('planFar', { n: p.read, total: p.days.length })}</span></span></Link>
      <button type="button" className="done-tick" aria-pressed={on} aria-disabled={busy} aria-label={t('planRead', { passage: name })} onClick={run}><Icon name="tick" size={24} weight={2.6} /></button>
      <Problem>{problem}</Problem>
    </div>
  )
}

export default function Plan() {
  const { t, me } = useApp()
  const { data, error, reload } = usePlans(me)
  const mine = data?.filter((p) => p.mine) ?? []
  const rest = data?.filter((p) => !p.mine) ?? []
  return (
    <FormPage title={t('reading_plan')} back="/">
      <main className="sheet" style={{ paddingTop: 22, gap: 18 }}>
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {error && <LoadFailed again={reload} />}
          {!mine.length && <section className="card"><strong>{t('planNone')}</strong><span className="muted">{t('planNoneHint')}</span></section>}
          {mine.map((p) => <OnePlan key={p.id} plan={p} reload={reload} />)}
          {canStart(me) && <Link href="/plan/new" className="button"><Icon name="plus" weight={2.3} />{t('planStart')}</Link>}
          {rest.length > 0 && <section className="rows" aria-labelledby="other-plans"><h2 id="other-plans">{t('planOthers')}</h2>
            {rest.map((p) => <OnePlan key={p.id} plan={p} reload={reload} />)}</section>}
        </>}
      </main>
    </FormPage>
  )
}

function OnePlan({ plan: p, reload }) {
  const { t, language } = useApp()
  const [asking, setAsking] = useState(false)
  const past = p.days.filter((d) => d.date < p.today).reverse()
  const later = p.days.filter((d) => d.date > p.today)
  const total = p.days.length
  const end = useAction(async () => {
    await ask(supabase.rpc('end_reading_plan', { p_plan: p.id }))
    setAsking(false)
    await reload()
  })
  return (
    <section className="rows" aria-label={inLang(p, 'title', language)}>
      <div><h2 style={{ overflowWrap: 'anywhere' }}>{inLang(p, 'title', language)}</h2>
        <p className="muted small">{[forWhom(p, t, language), t('planDates', { from: dayMonthShort(p.starts_on, language), to: dayMonthShort(p.ends_on, language) })].join(language === 'en' ? ', ' : '，')}</p></div>
      {p.mine && !p.coming && <div className="how-far"><span aria-hidden="true"><i style={{ width: `${p.read / total * 100}%` }} /></span><span className="small">{t('planFar', { n: p.read, total })}</span></div>}
      {p.now && <Today plan={p} day={p.now} reload={reload} />}
      {past.length > 0 && <Days title={t('planPast')} open={p.mine}>{past.map((d) => (p.mine ? <Tickable key={d.n} plan={p} day={d} reload={reload} /> : <PlainDay key={d.n} day={d} />))}</Days>}
      {later.length > 0 && <Days title={t(later.length === 1 ? 'planLaterOne' : 'planLater', { n: later.length })} open={p.coming && p.mine}>{later.map((d) => <PlainDay key={d.n} day={d} />)}</Days>}
      {p.makes && !p.over && <button type="button" className="link plan-end" onClick={() => setAsking(true)}>{t('planEnd')}</button>}
      {asking && (
        <Dialog title={t('planEndTitle')} onClose={() => setAsking(false)}>
          <p style={{ overflowWrap: 'anywhere' }}><strong>{inLang(p, 'title', language)}</strong><br />{forWhom(p, t, language)}</p>
          <p className="muted small">{t('planEndSure')}</p>
          <Problem>{end.problem}</Problem>
          <button type="button" className="button coral" disabled={end.busy} onClick={end.run}>{t('planEnd')}</button>
        </Dialog>
      )}
    </section>
  )
}

const Others = ({ n }) => {
  const { t } = useApp()
  return n ? <span className="muted small">{t('planOtherReaders', { n })}</span> : null
}

function Today({ plan, day, reload }) {
  const { t, language } = useApp()
  const { on, busy, run, problem } = useTick(plan, day, reload)
  return (
    <div className="card sun plan-today">
      <span className="small">{t('planToday', { n: day.n, total: plan.days.length })}</span>
      <p className="serif">{passage(day, language)}</p>
      <Others n={day.others} />
      <Problem>{problem}</Problem>
      {plan.mine && <button type="button" className={`button ${on ? 'on-yes' : 'yes'}`} aria-pressed={on} aria-disabled={busy} onClick={run}><Icon name="tick" weight={2.6} />{t('verseRead')}</button>}
    </div>
  )
}

const Days = ({ title, open, children }) => <details className="card plan-days" open={open}><summary>{title}</summary><ol>{children}</ol></details>

const DayWords = ({ day }) => {
  const { language } = useApp()
  return <span><strong>{passage(day, language)}</strong><span className="muted small">{shortDay(day.date, language)}</span><Others n={day.others} /></span>
}
const PlainDay = ({ day }) => <li><DayWords day={day} /></li>

function Tickable({ plan, day, reload }) {
  const { t, language } = useApp()
  const { on, busy, run, problem } = useTick(plan, day, reload)
  return (
    <li><DayWords day={day} />
      <button type="button" className="done-tick" aria-pressed={on} aria-disabled={busy} aria-label={t('planRead', { passage: passage(day, language) })} onClick={run}><Icon name="tick" size={22} weight={2.6} /></button>
      <Problem>{problem}</Problem></li>
  )
}

export function PlanForm() {
  const { t, me } = useApp()
  const [first, setFirst] = useState(null)
  const { data, error, reload } = useLoad(async () => {
    const [cells, { today, plans }] = await Promise.all([ask(supabase.from('cells').select('id, name, name_zh').order('name')), ask(supabase.rpc('my_reading_plans'))])
    // One at a time: only the places with no plan now. Cells first, so everyone is always chosen on purpose.
    const taken = plans.filter((p) => p.ends_on >= today).map((p) => p.cell_id ?? '')
    const all = [...cells.filter((c) => me.isDeveloper || me.leads.includes(c.id)).sort((a, b) => (b.id === me.cell_id) - (a.id === me.cell_id)), ...(me.isDeveloper ? [{ id: '' }] : [])]
    return { today, places: all.filter((c) => !taken.includes(c.id)) }
  }, [me.id])
  if (data && !first) setFirst(data)
  return (
    <FormPage title={t('planStart')} back="/plan">
      {!first ? <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>
        : first.places.length ? <Form {...first} /> : <main className="sheet"><section className="card"><strong>{t('planTaken')}</strong><span className="muted">{t('planTakenHint')}</span></section></main>}
    </FormPage>
  )
}

const upTo = (n) => Array.from({ length: n }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)

function Form({ places, today }) {
  const { t, language } = useApp()
  const [, go] = useLocation()
  // Made here, so saving again after a lost connection finds the one already stored.
  const [id] = useState(() => crypto.randomUUID())
  const [form, setForm] = useState(() => ({ cell: places[0].id, book: 'JHN', from: 1, each: 1, starts: today, ...planTitles('JHN', 21) }))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  // The titles follow the book until someone writes their own.
  const typed = useRef(false)
  const set = (key) => (e) => { typed.current ||= key.startsWith('title'); setForm({ ...form, [key]: e.target.value }) }
  const choose = (change) => {
    const next = { ...form, ...change }
    setForm({ ...next, ...(!typed.current && planTitles(next.book, makeDays(next.book, next.from, next.each).length)) })
  }
  const days = makeDays(form.book, form.from, form.each)
  const stops = days.at(-1).last < books[form.book][2]
  const nameOf = (p) => (p.id ? t('cellName', { name: ourName(p, language) }) : t('everyone'))
  const save = useAction(async () => {
    const title = form.title.trim() || form.title_zh.trim()
    if (!title) return save.setProblem(t('planNeedsTitle'))
    if (!(form.starts >= today && form.starts <= dayAfter(today, LONGEST))) return save.setProblem(t('planBadDay'))
    await ask(supabase.rpc('make_reading_plan', { p_id: id, p_cell: form.cell || null, p_title: title, p_title_zh: form.title_zh.trim(), p_starts_on: form.starts, p_days: days }))
    go('/plan', { replace: true })
  }, (error) => ({ taken: t('planTaken'), first_day: t('planBadDay') }[error.hint] ?? ''))
  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <section className="card">
        {places.length > 1
          ? <Field as="select" label={t('newsWho')} value={form.cell} onChange={set('cell')}>{places.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}</Field>
          : <p><span className="muted">{t('newsWho')}</span><br /><strong>{nameOf(places[0])}</strong></p>}
      </section>
      <section className="card">
        <div role="group" aria-labelledby="ready" className="fields"><span id="ready" className="label">{t('planReady')}</span>
          <div className="quiet">{READY.map((book) => {
            const chosen = form.book === book && form.from === 1 && form.each === 1
            return <button key={book} type="button" className={`button slim ${chosen ? 'on-no' : ''}`} aria-pressed={chosen} onClick={() => choose({ book, from: 1, each: 1 })}>{t('planDays', { book: bookName(book, language), n: books[book][2] })}</button>
          })}</div></div>
        <Field as="select" label={t('bibleBook')} value={form.book} onChange={(e) => choose({ book: e.target.value, from: 1 })}>
          {Object.keys(books).map((code) => <option key={code} value={code}>{bookName(code, language)}</option>)}
        </Field>
        <div className="two">
          <Field as="select" label={t('planFrom')} value={form.from} onChange={(e) => choose({ from: Number(e.target.value) })}>{upTo(books[form.book][2])}</Field>
          <Field as="select" label={t('planEach')} value={form.each} onChange={(e) => choose({ each: Number(e.target.value) })}>{upTo(10)}</Field>
        </div>
        <Field label={t('planFirstDay')} type="date" value={form.starts} min={today} max={dayAfter(today, LONGEST)} onChange={set('starts')} />
      </section>
      <section className="card">
        <Both label={t('newsTitle')} name="title" form={form} set={set} maxLength={80} />
      </section>
      {stops && <p className="note">{t('planStops', { n: LONGEST, passage: passage(days.at(-1), language) })}</p>}
      <details className="card plan-days">
        <summary>{t(days.length === 1 ? 'planListOne' : 'planList', { n: days.length })}</summary>
        <ol>{days.map((d, i) => <li key={i}><span><strong>{passage(d, language)}</strong>{form.starts > '2000' && <span className="muted small">{shortDay(dayAfter(form.starts, i), language)}</span>}</span></li>)}</ol>
      </details>
      <p className="muted small">{t('planFixed')}</p>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'planGo')}</button>
    </SheetForm>
  )
}

// Only for whoever can start one. The database checks this again.
export const NewPlan = () => (canStart(useApp().me) ? <PlanForm /> : <Redirect to="/plan" replace />)
