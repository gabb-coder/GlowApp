import { useState } from 'react'
import { Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { dayMonth, inputDate } from '../lib/dates.js'
import { hasPlace, over, useEvent } from '../lib/events.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Field, Loading, LoadFailed, Problem } from '../ui.jsx'
import { eventName } from './Events.jsx'
import { FormPage, SheetForm, useDone, useUnsaved } from './FormPage.jsx'
import { Row } from './Worship.jsx'

const asked = (event, me) => me.on('camp_medical') && event.is_camp && event.opened_at && !event.cancelled_at
// You have a place, and have not filled yours in.
export const medicalMissing = (event, me) => asked(event, me) && hasPlace(event.mine) && !over(event) && !event.medical
// Camp leaders see how far everyone is, and open one person's, until 7 days after the camp.
export const medicalOpen = (event, me) => asked(event, me) && me.leadsCamp && Date.parse(event.ends_at) > Date.now() - 7 * 864e5
// The list of who to call is there from the day it starts until it ends.
export const contactsOpen = (event, me) => medicalOpen(event, me) && inputDate(event.starts_at) <= inputDate(Date.now()) && !over(event)

const useMine = (id, me) => useLoad(async () => (await ask(supabase.from('camp_medical').select('*').eq('event_id', id).eq('person_id', me.id)))[0] ?? null, [id, me.id])

export function MedicalRow({ event }) {
  const { t, language, me } = useApp()
  const { data } = useMine(event.id, me)
  if (!asked(event, me) || data === undefined || (over(event) && !data)) return null
  return <Row to={`/events/${event.id}/medical`} title={t('medicalTitle')} hint={data ? t('medicalSaved', { date: dayMonth(inputDate(data.saved_at), language) }) : t('medicalMissing')} alert={!data} />
}

function Facts({ of }) {
  const { t } = useApp()
  const rows = [['medicalConditions', of.nothing ? t('medicalNothing') : of.conditions], ['medicalMedicines', of.medicines || (of.takes_medicines && t('contactsMedicines'))],
    ['emergencyContact', <>{of.contact_name} ({of.contact_relation})<br /><a href={`tel:${of.contact_phone}`}>{of.contact_phone}</a></>]]
  return <dl className="facts">{rows.filter(([, value]) => value).map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd style={{ whiteSpace: 'pre-line' }}>{value}</dd></div>)}</dl>
}

// Your own, on a page rather than in a dialog, so nothing half filled in is lost by a tap beside it.
export function MedicalForm({ id }) {
  const { t, language, me } = useApp()
  const { data: event, ...rest } = useEvent(id, me)
  const mine = useMine(id, me)
  // Keeps what was loaded first, so coming back to the app never wipes what was typed.
  const [first, setFirst] = useState(null)
  if (mine.data !== undefined && !first) setFirst({ row: mine.data })
  const back = `/events/${id}`
  if (event === null || (event && !(asked(event, me) && hasPlace(event.mine)))) return <Redirect to={event ? back : '/'} replace />
  return (
    <FormPage title={t('medicalTitle')} sub={event && eventName(event, language)} back={back}>
      {!event || !first ? <main className="sheet">{rest.error || mine.error ? <LoadFailed again={() => { rest.reload(); mine.reload() }} /> : <Loading />}</main>
        : over(event) ? <main className="sheet"><section className="card"><p className="muted">{t('medicalOver')}</p>{first.row && <Facts of={first.row} />}</section></main>
          : <Form event={event} first={first.row} back={back} />}
    </FormPage>
  )
}

function Form({ event, first, back }) {
  const { t, me } = useApp()
  const done = useDone()
  const [clearing, setClearing] = useState(false)
  const [form, setForm] = useState(() => ({ nothing: first?.nothing ?? false, ...Object.fromEntries(['conditions', 'medicines', 'contact_name', 'contact_relation', 'contact_phone'].map((key) => [key, first?.[key] ?? ''])) }))
  const [start] = useState(form)
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = useAction(async () => {
    await ask(supabase.rpc('save_camp_medical', { p_event: event.id, ...Object.fromEntries(Object.entries(form).map(([key, value]) => [`p_${key}`, value])) }))
    done(back)
  }, (error) => (error.code === '42501' ? t('medicalGone') : { empty: t('medicalEmpty'), contact: t('medicalNeedContact'), phone: t('badPhone') }[error.hint] ?? ''))
  const clear = useAction(async () => {
    await ask(supabase.from('camp_medical').delete().eq('event_id', event.id).eq('person_id', me.id))
    done(back, { words: 'deleted' })
  })
  return (
    <SheetForm onSubmit={(e) => { e.preventDefault(); save.run() }}>
      {event.minor && <p className="note">{t('medicalMinor')}</p>}
      <p className="muted">{t('medicalWho')}</p>
      <section className="card">
        <label className="tick"><input type="checkbox" checked={form.nothing} onChange={set('nothing')} /><span><strong>{t('medicalNothing')}</strong><br /><span className="muted">{t('medicalNothingHint')}</span></span></label>
        {!form.nothing && <>
          <Field label={t('medicalConditions')} hint={t('medicalConditionsHint')} as="textarea" rows={3} maxLength={500} value={form.conditions} onChange={set('conditions')} />
          <Field label={t('medicalMedicines')} hint={t('medicalMedicinesHint')} as="textarea" rows={3} maxLength={500} value={form.medicines} onChange={set('medicines')} />
        </>}
      </section>
      <section className="card">
        <Field label={t('medicalContact')} value={form.contact_name} onChange={set('contact_name')} maxLength={80} />
        <Field label={t('contactRelation')} hint={t('contactRelationHint')} value={form.contact_relation} onChange={set('contact_relation')} maxLength={40} />
        <Field label={t('theirPhone')} type="tel" value={form.contact_phone} onChange={set('contact_phone')} maxLength={30} />
      </section>
      <Problem>{save.problem}</Problem>
      <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
      {first && <button type="button" className="link" onClick={() => setClearing(true)}>{t('medicalClear')}</button>}
      {clearing && (
        <Dialog title={t('medicalClear')} onClose={() => setClearing(false)}>
          <p>{t('medicalClearSure')}</p>
          <Problem>{clear.problem}</Problem>
          <button type="button" className="button coral" disabled={clear.busy} onClick={clear.run}>{t('medicalClear')}</button>
        </Dialog>
      )}
    </SheetForm>
  )
}

// For a camp leader. The look is logged first, and only then does the database give the details.
export function TheirMedical({ event, person }) {
  const { t } = useApp()
  const [seen, setSeen] = useState(null)
  const look = useAction(async () => {
    const who = { p_event: event.id, p_person: person.id }
    await ask(supabase.rpc('note_medical_look', who))
    setSeen((await ask(supabase.rpc('camp_medical_of', who)))[0] ?? null)
  })
  if (seen) return <div className="divided"><Facts of={seen} /></div>
  return <>
    <button type="button" className="button" disabled={look.busy} onClick={look.run}>{t('medicalOpen')}</button>
    <p className="muted small">{t('medicalOpenHint')}</p>
    <Problem>{look.problem}</Problem>
  </>
}

// Shown on a tap, so that coming back to the app does not log another look. It stays on the screen if the signal goes.
export function Contacts({ id }) {
  const { t, language, me } = useApp()
  const { data: event, error, reload } = useEvent(id, me)
  const [list, setList] = useState(null)
  const show = useAction(async () => {
    await ask(supabase.rpc('note_contacts_look', { p_event: id }))
    setList(await ask(supabase.rpc('camp_contacts', { p_event: id })))
  })
  if (event === null) return <Redirect to="/events" replace />
  return (
    <FormPage title={t('campContacts')} sub={event && eventName(event, language)} back={`/events/${id}`}>
      <main className="sheet contacts" style={{ paddingTop: 22 }}>
        {!event ? error ? <LoadFailed again={reload} /> : <Loading />
          : !list ? !contactsOpen(event, me) ? <section className="card"><p>{t('campContactsWhen')}</p></section> : <>
            <p>{t('campContactsSure')}</p>
            <Problem>{show.problem}</Problem>
            <button type="button" className="button main" disabled={show.busy} onClick={show.run}>{t('campContactsShow')}</button>
          </> : !list.length ? <section className="card"><strong>{t('campContactsNone')}</strong></section> : <>
            <button type="button" className="button" onClick={() => print()}>{t('print')}</button>
            {list.map((p) => (
              <section key={p.person_id} className="card"><h2>{p.name}</h2>
                {p.state === 'empty' ? <p className="alert">{t('medical_empty')}</p> : <Facts of={{ ...p, nothing: p.state === 'nothing', conditions: p.conditions || t('contactsNoConditions') }} />}</section>
            ))}
          </>}
      </main>
    </FormPage>
  )
}
