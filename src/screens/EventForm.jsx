import { useRef, useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { dayAfter, dayBefore, fromInputs, inputDate, inputTime, nextSaturday, weekdayNamed } from '../lib/dates.js'
import { begun, hasPlace, over } from '../lib/events.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Field, Loading, LoadFailed, Problem } from '../ui.jsx'
import { FormPage, SheetForm, useUnsaved } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'

const WRITTEN = ['title', 'title_zh', 'venue', 'venue_zh', 'about', 'about_zh', 'bring', 'bring_zh', 'pay_to', 'contact_name', 'contact_phone']
const NEW = { is_camp: false, needs_parent: true, signup_until: null, fee_sen: null, places: null, receipts_on: null, event_signups: [], ...Object.fromEntries(WRITTEN.map((key) => [key, ''])) }

export default function EventForm({ id }) {
  const { t, me } = useApp()
  // Keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  const { data, error, reload } = useLoad(async () => {
    if (id) {
      const [event = null] = await ask(supabase.from('events').select('*, event_signups(person_id, waiting_since, parent_answer)').eq('id', id).is('cancelled_at', null))
      // Only for a warning, so the form opens without it too.
      // If it can't be read, there may be some.
      const { data: medical } = event?.is_camp && me.on('camp_medical') ? await supabase.rpc('camp_medical_states', { p_event: id }) : { data: [] }
      return event && { ...event, medical: !medical || medical.some((m) => m.state !== 'empty') }
    }
    const starts_at = nextSaturday()
    return { ...NEW, starts_at, ends_at: fromInputs(inputDate(starts_at), '20:00') }
  }, [id])
  if (data && !first) setFirst(data)
  if (data === null && !first) return <Redirect to="/events" replace />
  return (
    <FormPage title={t(id ? 'changeEvent' : 'planEvent')} back={id ? `/events/${id}` : '/events'}>
      {first ? <Form first={first} /> : <main className="sheet">{error ? <LoadFailed again={reload} /> : <Loading />}</main>}
    </FormPage>
  )
}

function Form({ first }) {
  const { t, language } = useApp()
  const [, go] = useLocation()
  // Made here, so saving again after a lost connection finds the one already stored.
  const [id] = useState(() => first.id ?? crypto.randomUUID())
  const [asking, setAsking] = useState(false)
  const [form, setForm] = useState(() => ({
    ...Object.fromEntries(WRITTEN.map((key) => [key, first[key]])),
    camp: first.is_camp ? 'camp' : 'event', needsParent: first.needs_parent,
    from: inputDate(first.starts_at), fromAt: inputTime(first.starts_at), to: inputDate(first.ends_at), toAt: inputTime(first.ends_at),
    signUp: Boolean(first.signup_until), until: first.signup_until ? inputDate(first.signup_until) : '', untilAt: first.signup_until ? inputTime(first.signup_until) : '21:00',
    fee: first.fee_sen ? String(first.fee_sen / 100) : '', receiptsOn: first.receipts_on ?? '', places: first.places ? String(first.places) : '',
  }))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const signedUp = first.event_signups.length
  const taken = first.event_signups.filter(hasPlace).length
  const [fee] = useState(form.fee)
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  // Moving the start moves the end along, so a three-day camp stays three days. A year half typed, like 0002, moves nothing.
  const nights = useRef((Date.parse(form.to) - Date.parse(form.from)) / 864e5)
  // The closing day follows too, until someone picks one.
  const pickedUntil = useRef(Boolean(first.signup_until))
  const setStart = (e) => {
    const from = e.target.value
    if (!(from > '2000')) return setForm({ ...form, from })
    setForm({ ...form, from, to: dayAfter(from, nights.current), until: form.signUp && !pickedUntil.current ? dayBefore(from, 1) : form.until })
  }
  const setUntil = (e) => { pickedUntil.current = true; setForm({ ...form, until: e.target.value }) }
  const setEnd = (e) => {
    const to = e.target.value
    if (form.from > '2000' && to >= form.from) nights.current = (Date.parse(to) - Date.parse(form.from)) / 864e5
    setForm({ ...form, to })
  }
  const signUpOn = () => ({ signUp: true, until: (pickedUntil.current && form.until) || (form.from > '2000' ? dayBefore(form.from, 1) : '') })
  const setSignUp = (e) => setForm({ ...form, ...(e.target.checked ? signUpOn() : { signUp: false }) })
  // People sign up for a camp, so that is switched on along with it.
  const setKind = (e) => setForm({ ...form, camp: e.target.value, ...(e.target.value === 'camp' && signUpOn()) })
  const camp = form.camp === 'camp'
  // It cannot start another day once it has started.
  const started = Boolean(first.opened_at) && begun(first)
  const at = (day, hour) => (day && hour ? fromInputs(day, hour) : null)
  const same = (a, b) => (a && b ? Date.parse(a) === Date.parse(b) : (a ?? null) === (b ?? null))
  const newDates = form.from !== inputDate(first.starts_at) || form.to !== inputDate(first.ends_at)

  // What is wrong with it, or nothing.
  const wrong = (row) => {
    if (!row.title.trim() || !row.venue.trim()) return 'needTitle'
    if (!row.starts_at || (!same(row.starts_at, first.starts_at) && new Date(row.starts_at) <= new Date())) return 'meetingPast'
    if (!row.ends_at || row.ends_at <= row.starts_at) return 'endsBefore'
    if (first.opened_at && !same(row.ends_at, first.ends_at) && new Date(row.ends_at) <= new Date()) return 'meetingPast'
    if (Date.parse(row.ends_at) - Date.parse(row.starts_at) > 31 * 864e5) return 'tooLong'
    if (form.signUp && !row.signup_until) return 'needCloses'
    if (row.signup_until > row.starts_at) return 'closesLate'
    if (form.signUp && form.fee.trim() && !(row.fee_sen >= 100 && row.fee_sen <= 1000000)) return 'badFee'
    if (row.places !== null && !(Number.isInteger(row.places) && row.places >= 1 && row.places <= 1000)) return 'badPlaces'
    if (row.fee_sen && !row.pay_to.trim()) return 'needPayTo'
  }
  const save = useAction(async () => {
    const row = {
      ...Object.fromEntries(WRITTEN.map((key) => [key, form[key].trim()])),
      is_camp: camp, needs_parent: camp || form.needsParent, starts_at: at(form.from, form.fromAt), ends_at: at(form.to, form.toAt),
      signup_until: form.signUp ? at(form.until, form.untilAt) : null,
      fee_sen: form.signUp && form.fee.trim() ? Math.round(Number(form.fee.replace(/^\s*rm\s*|,/gi, '')) * 100) : null,
      places: form.signUp && form.places.trim() ? Number(form.places) : null,
      receipts_on: form.receiptsOn === '' ? null : Number(form.receiptsOn),
    }
    // Written only in Chinese still counts.
    for (const key of ['title', 'venue']) row[key] ||= row[`${key}_zh`]
    const problem = wrong(row)
    if (problem) return save.setProblem(t(problem))
    if (!first.id) {
      const { error } = await supabase.from('events').insert({ id, ...row })
      const alreadyStored = error?.code === '23505'
      if (error && !alreadyStored) throw error
      if (alreadyStored) await changed(supabase.from('events').update(row).eq('id', id).select('id'))
      return go(`/events/${id}`, { replace: true })
    }
    // Only what was changed here, so two leaders cannot undo each other's changes.
    const dates = ['starts_at', 'ends_at', 'signup_until']
    const more = Object.fromEntries(Object.entries(row).filter(([key, value]) => (dates.includes(key) ? !same(value, first[key]) : value !== first[key])))
    if (Object.keys(more).length) await changed(supabase.from('events').update(more).eq('id', id).select('id'))
    go(`/events/${id}`)
  }, (error) => (error.code === '22023' ? t('badPhone') : error.code === '23514' ? t('eventClash') : ''))
  const cancel = useAction(async () => {
    await changed(supabase.from('events').update({ cancelled_at: new Date().toISOString() }).eq('id', id).select('id'))
    go('/events', { replace: true })
  })
  const both = (key, more = {}) => <>
    <Field label={t(key)} value={form[key]} onChange={set(key)} {...more} />
    <Field label={t('inChinese')} aria-label={`${t(key)}, ${t('inChinese')}`} lang="zh-Hans" value={form[`${key}_zh`]} onChange={set(`${key}_zh`)} {...more} hint={undefined} />
  </>
  const long = { as: 'textarea', rows: 3, maxLength: 2000 }
  return (
    <SheetForm style={{ paddingTop: 16 }} onSubmit={(e) => { e.preventDefault(); save.run() }}>
      <section className="card">
        <Field as="select" label={t('kind')} value={form.camp} onChange={setKind}><option value="event">{t('anEvent')}</option><option value="camp">{t('aCamp')}</option></Field>
        {first.medical && !camp && <p className="note">{t('medicalNotCamp')}</p>}
        {both('title', { maxLength: 80 })}
        {both('venue', { maxLength: 120 })}
      </section>
      <section className="card">
        <div className="two"><Field label={t('starts')} type="date" value={form.from} disabled={started} onChange={setStart} /><Field label={t('at')} aria-label={`${t('starts')}, ${t('at')}`} type="time" value={form.fromAt} disabled={started} onChange={set('fromAt')} /></div>
        <div className="two"><Field label={t('ends')} type="date" value={form.to} min={form.from} onChange={setEnd} /><Field label={t('at')} aria-label={`${t('ends')}, ${t('at')}`} type="time" value={form.toAt} onChange={set('toAt')} /></div>
        {signedUp > 0 && newDates && !started && <p className="note">{t('newDatesHint')}</p>}
      </section>
      <section className="card">
        {both('about', long)}
        {both('bring', { ...long, hint: t('bringHint') })}
      </section>
      <section className="card">
        <label className="tick"><input type="checkbox" checked={form.signUp} disabled={signedUp > 0} onChange={setSignUp} /><span><strong>{t('needsSignUp')}</strong>{signedUp > 0 && <><br /><span className="muted">{t('needsSignUpFixed')}</span></>}</span></label>
        {form.signUp && <>
          <div className="two"><Field label={t('signUpCloses')} type="date" value={form.until} max={form.from} onChange={setUntil} /><Field label={t('at')} aria-label={`${t('signUpCloses')}, ${t('at')}`} type="time" value={form.untilAt} onChange={set('untilAt')} /></div>
          <label className="tick"><input type="checkbox" checked={camp || form.needsParent} disabled={camp} onChange={set('needsParent')} /><span><strong>{t('needsParent')}</strong><br /><span className="muted">{t(camp ? 'needsParentCamp' : 'needsParentHint')}</span></span></label>
          <Field label={t('placesNumber')} inputMode="numeric" value={form.places} onChange={set('places')} hint={t('placesHint')} maxLength={5} />
          {form.places.trim() && Number(form.places) < taken && <p className="note">{t('placesFewer', { n: taken })}</p>}
          <Field label={t('feeRM')} inputMode="decimal" value={form.fee} onChange={set('fee')} hint={t('feeHint')} maxLength={16} />
          {signedUp > 0 && form.fee.trim() && form.fee !== fee && <p className="note">{t('newFeeHint')}</p>}
          {form.fee.trim() && <>
            <Field label={t('payTo')} as="textarea" rows={3} maxLength={300} value={form.pay_to} onChange={set('pay_to')} hint={t('payToHint')} />
            <Field label={t('receiptsOn')} as="select" value={form.receiptsOn} onChange={set('receiptsOn')}>
              <option value="">{t('noSetDay')}</option>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{weekdayNamed(n, language)}</option>)}
            </Field>
          </>}
        </>}
      </section>
      <section className="card">
        <Field label={t('contactName')} value={form.contact_name} onChange={set('contact_name')} maxLength={60} />
        <Field label={t('contactPhone')} type="tel" value={form.contact_phone} onChange={set('contact_phone')} hint={t('contactHint')} maxLength={30} />
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {first.id && (!first.opened_at || !over(first)) && <button type="button" className="button coral" onClick={() => setAsking(true)}>{t('cancelEvent')}</button>}
      {asking && (
        <Dialog title={t('cancelEvent')} onClose={() => setAsking(false)}>
          <p>{t(first.opened_at ? 'cancelEventSure' : 'cancelDraftSure')}</p>
          <Problem>{cancel.problem}</Problem>
          <button type="button" className="button coral" disabled={cancel.busy} onClick={cancel.run}>{t('cancelEvent')}</button>
        </Dialog>
      )}
    </SheetForm>
  )
}
