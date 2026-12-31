import { useRef, useState } from 'react'
import { Link, Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang, ourName } from '../lib/cells.js'
import { dateRange, dayMonth, inputDate, logTime, shortDate, time, weekdayNamed } from '../lib/dates.js'
import { begun, clearReceipt, gotPlace, hasPlace, money, nth, over, parentSays, signUp, steps, toCheck, useEvent, whatsApp } from '../lib/events.js'
import { badFile, FILES } from '../lib/files.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { Dialog, Field, Icon, Loading, LoadFailed, Problem, Screen } from '../ui.jsx'
import { AddToCalendar } from './AddToCalendar.jsx'
import { AlbumRow, PhotosOfYou } from './Album.jsx'
import { contactsOpen, MedicalRow } from './Medical.jsx'
import { changed } from './MeetingForm.jsx'
import { Row } from './Worship.jsx'

export default function Event({ id }) {
  const { t, language, me } = useApp()
  const { data: event, error, reload } = useEvent(id, me)
  const [open, setOpen] = useState('')
  const back = me.leadsCamp ? '/events' : '/'
  if (event === null) return <Redirect to={back} replace />
  const state = event && signUp(event)
  const close = () => setOpen('')
  return (
    <Screen scene={!event || event.is_camp ? 'camp' : 'home'} roomy>
      <header className={`sky event-sky ${event && !event.is_camp ? 'town' : ''}`}>
        <Link href={back} className="round" aria-label={t('back')}><Icon name="back" size={22} weight={2.1} /></Link>
        {event && <div><h1>{ourName({ name: event.title, name_zh: event.title_zh }, language)}</h1>
          <p>{dateRange(event.starts_at, event.ends_at, language)}{language === 'en' ? ', ' : '，'}{inLang(event, 'venue', language)}</p></div>}
      </header>
      <main className="sheet event-sheet halves">
        {!event ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          <div className="half">
            {state === 'cancelled' && <p className="note">{t(event.mine && event.fee_sen ? 'eventCancelledPaid' : 'eventCancelled')}</p>}
            {state === 'draft' && <p className="muted">{t('eventDraft')}</p>}
            {state === 'none' && <section className="card"><strong>{t('justCome')}</strong></section>}
            {state === 'closed' && !event.mine && <section className="card"><strong>{t('signUpClosed')}</strong><span className="muted">{t('signUpClosedOn', { date: shortDate(event.signup_until, language) })}</span></section>}
            {(event.mine ? state !== 'cancelled' : state === 'open' || (state === 'draft' && event.signup_until)) && (event.mine?.waiting_since ? <InLine event={event} /> : <SignUp event={event} open={setOpen} />)}
            {hasPlace(event.mine) && state !== 'cancelled' && <MedicalRow event={event} />}
            <AlbumRow event={event} />
            {hasPlace(event.mine) && state !== 'cancelled' && <PhotosOfYou event={event} reload={reload} />}
            <Quiet event={event} open={setOpen} />
          </div>
          <div className="half">
            <Details event={event} />
            {event.opened_at && state !== 'cancelled' && !over(event) && <AddToCalendar items={[{ uid: `event-${event.id}`, title: ourName({ name: event.title, name_zh: event.title_zh }, language),
              start: event.starts_at, end: event.ends_at, place: inLang(event, 'venue', language) }]} />}
            {event.mine && state !== 'cancelled' && !begun(event) && <button type="button" className="link" onClick={() => setOpen('form')}>{t('changeForm')}</button>}
            {me.leadsCamp && <ForLeaders event={event} state={state} reload={reload} />}
          </div>
          {open === 'form' && <Form event={event} reload={reload} onClose={close} />}
          {open === 'pay' && <Pay event={event} reload={reload} onClose={close} />}
          {open === 'bring' && <Dialog title={t('whatToBring')} onClose={close}><Bring event={event} /></Dialog>}
        </>}
      </main>
    </Screen>
  )
}

// Waiting for a place. Nothing else is asked until there is one.
function InLine({ event }) {
  const { t, language } = useApp()
  if (begun(event)) return <section className="card"><strong>{t('noPlaceFree')}</strong></section>
  return <section className="card"><strong>{t('onWaitingList')}</strong>
    <span className="muted">{event.in_line && t('inLine', { nth: nth(event.in_line, language) })}{event.in_line && (language === 'en' ? '. ' : '。')}{t('inLineHint')}</span></section>
}

function JoinLineHint({ event }) {
  const { t } = useApp()
  return <p className="muted small">{t(event.minor && event.needs_parent ? 'joinLineHintTeen' : 'joinLineHint')}</p>
}

// The steps to a place, and the one thing to do now.
function SignUp({ event, open }) {
  const { t, language } = useApp()
  const { mine } = event
  const list = steps(event)
  const done = list.filter((s) => s.done).length
  const now = list.find((s) => s.now)?.key
  const state = signUp(event)
  const day = (at) => dayMonth(inputDate(at), language)
  const comma = language === 'en' ? ', ' : '，'
  const parent = parentSays(event)
  const who = event.contact_name || t('campLeader')
  const checker = event.contact_name || t('aCampLeader')
  const words = {
    form: mine ? ['formSent', `${day(mine.signed_at)}${comma}${mine.food || t('noFood')}`] : ['fillForm', t('fillFormHint')],
    parent: parent === 'approved' ? ['parentApproved', `${mine.parent_name}${comma}${day(mine.parent_answered_at)}`]
      : parent === 'declined' ? ['parentDeclined', t('parentDeclinedHint', { name: who })] : ['parentApproves', t(mine ? 'parentWaitHint' : 'parentAskHint')],
    pay: mine?.paid_at ? ['paidFee', day(mine.paid_at)] : mine?.receipt ? ['receiptSent', day(mine.receipt_at)] : ['payFee', t(mine?.receipt_refused ? 'receiptAgain' : 'payHint')],
    place: list.at(-1).done ? ['placeConfirmed', t('seeYouThere')]
      : ['placeStep', !event.fee_sen ? t('placeWaits') : event.receipts_on === null ? t('receiptsChecked', { name: checker }) : t('receiptsCheckedOn', { name: checker, day: weekdayNamed(event.receipts_on, language) })],
  }
  const full = event.places_left === 0
  return <>
    {gotPlace(event) && !begun(event) && <p className="note">{t('gotPlaceNote')}</p>}
    <div className="heading"><h2>{t('yourSignUp')}</h2><span className="muted small">{t('stepsDone', { n: done, total: list.length })}</span></div>
    <ol className="card steps">
      {list.map((s, i) => (
        <li key={s.key} className={s.done ? 'done' : s.now ? 'now' : undefined} aria-current={s.now ? 'step' : undefined}>
          <span>{s.done ? <Icon name="tick" size={18} weight={2.8} /> : i + 1}</span>
          <span><strong>{t(words[s.key][0], { fee: event.fee_sen && money(mine?.paid_sen ?? event.fee_sen) })}{s.done && <span className="hidden">{comma}{t('stepDone')}</span>}</strong>
            <span className={s.no || (s.key === 'pay' && s.now && mine?.receipt_refused) ? 'alert' : undefined}>{words[s.key][1]}</span></span>
        </li>
      ))}
    </ol>
    {now === 'form' && state === 'open' && <button type="button" className="button main" onClick={() => open('form')}>{t(full ? 'joinLine' : 'signUp')}</button>}
    {now === 'form' && state === 'open' && full && <JoinLineHint event={event} />}
    {now === 'pay' && <button type="button" className="button main" onClick={() => open('pay')}><Icon name="upload" size={22} weight={2.2} />{t('uploadReceipt')}</button>}
    {now === 'place' && mine.receipt && <button type="button" className="button" onClick={() => open('pay')}>{t('changeReceipt')}</button>}
  </>
}

function Quiet({ event, open }) {
  const { t, language } = useApp()
  const bring = inLang(event, 'bring', language)
  if (!bring && !event.contact_phone) return null
  return (
    <div className="quiet">
      {bring && <button type="button" className="button" onClick={() => open('bring')}>{t('whatToBring')}</button>}
      {event.contact_phone && <a className="button" href={whatsApp(event.contact_phone)} target="_blank" rel="noreferrer">{t('askPerson', { name: event.contact_name || t('campLeader') })}</a>}
    </div>
  )
}

export function Bring({ event }) {
  const { language } = useApp()
  return <ul className="bring">{inLang(event, 'bring', language).split('\n').filter((line) => line.trim()).map((line, i) => <li key={i}>{line}</li>)}</ul>
}

// Also shown to a parent, before they answer.
export function Details({ event, children }) {
  const { t, language } = useApp()
  const at = (date) => `${shortDate(date, language)}${language === 'en' ? ', ' : ''}${time(date, language)}`
  const about = inLang(event, 'about', language)
  const rows = [['starts', at(event.starts_at)], ['ends', at(event.ends_at)], ['venue', inLang(event, 'venue', language)],
    event.fee_sen && ['fee', money(event.fee_sen)], event.signup_until && ['signUpCloses', at(event.signup_until)],
    event.places_left !== undefined && ['places', event.places_left ? t('placesLeft', { n: event.places_left, total: event.places }) : t('full')]].filter(Boolean)
  return (
    <section className="card">
      <dl className="facts">{rows.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}</dl>
      {about && <p className="written">{about}</p>}
      {children}
    </section>
  )
}

function Form({ event, reload, onClose }) {
  const { t, me } = useApp()
  const { mine } = event
  const [food, setFood] = useState(mine?.food ?? '')
  const [leaving, setLeaving] = useState(false)
  const joining = mine ? 'changeForm' : event.places_left === 0 ? 'joinLine' : 'signUp'
  const table = supabase.from('event_signups')
  const save = useAction(async () => {
    const { error } = mine ? {} : await table.insert({ event_id: event.id, food: food.trim() })
    // Already stored, by a try whose reply was lost. An empty form never wipes out what that one said.
    if (error && error.code !== '23505') throw error
    if (mine || (error && food.trim())) await changed(table.update({ food: food.trim() }).eq('event_id', event.id).eq('person_id', me.id).select('person_id'))
    await reload()
    onClose()
  }, (error) => (error.code === '42501' ? t('signUpGone') : ''))
  const leave = useAction(async () => {
    await changed(table.delete().eq('event_id', event.id).eq('person_id', me.id).select('person_id'))
    await reload()
    onClose()
  })
  const canLeave = mine && !mine.receipt && !mine.paid_at && mine.parent_answer !== false
  return (
    // Refused because the event has changed, so the page is loaded again.
    <Dialog title={t(leaving ? 'takeBack' : joining)} onClose={() => { onClose(); if (save.problem || leave.problem) reload() }}>
      {leaving ? <>
        <p>{t(signUp(event) !== 'open' ? 'takeBackClosed' : event.places_left === 0 ? 'takeBackFull' : 'takeBackSure')}</p>
        <Problem>{leave.problem}</Problem>
        <button type="button" className="button coral" disabled={leave.busy} onClick={leave.run}>{t('takeBack')}</button>
      </> : (
        <form className="fields" onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <Field label={t('food')} hint={t('foodHint')} as="textarea" rows={2} maxLength={300} value={food} onChange={(e) => setFood(e.target.value)} />
          {joining === 'joinLine' ? <JoinLineHint event={event} /> : !mine && steps(event).some((s) => s.key === 'parent') && <p className="muted small">{t('parentAskHint')}</p>}
          <Problem>{save.problem}</Problem>
          <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : mine ? 'save' : joining)}</button>
          {canLeave ? <button type="button" className="link" onClick={() => setLeaving(true)}>{t('takeBack')}</button>
            : mine && mine.parent_answer !== false && <p className="muted small">{t('cantTakeBack')}</p>}
        </form>
      )}
    </Dialog>
  )
}

// Where to transfer to, and the receipt. The file goes up first, and counts once the sign-up points to it.
function Pay({ event, reload, onClose }) {
  const { t, me } = useApp()
  const input = useRef(null)
  const [copied, setCopied] = useState(false)
  const send = useAction(async (file) => {
    if (badFile(file)) return send.setProblem(t(badFile(file)))
    const name = `${me.id}/${crypto.randomUUID()}.${FILES[file.type]}`
    await ask(supabase.storage.from('receipts').upload(name, file, { contentType: file.type }))
    try {
      await ask(supabase.rpc('send_receipt', { p_event: event.id, p_file: name }))
    } catch (error) { await clearReceipt(name); throw error }
    await clearReceipt(event.mine.receipt)
    await reload()
    onClose()
  }, (error) => (error.code === '42501' ? t('signUpGone') : ''))
  return (
    <Dialog title={t('payFee', { fee: money(event.fee_sen) })} onClose={() => { onClose(); if (send.problem) reload() }}>
      <p className="pay-to">{event.pay_to}</p>
      <button type="button" className="button" onClick={async () => { await navigator.clipboard.writeText(event.pay_to); setCopied(true) }}>{t(copied ? 'copied' : 'copy')}</button>
      <p className="muted small">{t('payName', { name: me.name })}</p>
      <Problem>{send.problem}</Problem>
      <button type="button" className="button main" disabled={send.busy} onClick={() => input.current.click()}><Icon name="upload" size={22} weight={2.2} />{t(send.busy ? 'uploading' : 'chooseReceipt')}</button>
      <p className="muted small">{t('sheetHint')}</p>
      <input ref={input} type="file" hidden accept={Object.keys(FILES).join()} aria-label={t('uploadReceipt')}
        onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) send.run(file) }} />
    </Dialog>
  )
}

function ForLeaders({ event, state, reload }) {
  const { t, language, me } = useApp()
  const [opening, setOpening] = useState(false)
  const publish = useAction(async () => {
    await changed(supabase.from('events').update({ opened_at: new Date().toISOString() }).eq('id', event.id).select('id'))
    await reload()
    setOpening(false)
  })
  const late = begun(event) || (event.signup_until && Date.parse(event.signup_until) <= Date.now())
  const waiting = toCheck(event)
  return (
    <section className="rows" style={{ marginTop: 8 }} aria-labelledby="planners">
      <h2 id="planners">{t('forCampLeaders')}</h2>
      {state === 'draft' && <button type="button" className="button main" onClick={() => setOpening(true)}>{t('openEvent')}</button>}
      {event.signup_until && state !== 'draft' && <Row to={`/events/${event.id}/people`} title={t('signUps')} hint={signUpHint(event, t)} alert={waiting > 0} />}
      {contactsOpen(event, me) && <Row to={`/events/${event.id}/contacts`} title={t('campContacts')} hint={t('campContactsHint')} />}
      {(state === 'draft' || (state !== 'cancelled' && !over(event))) && <Row to={`/events/${event.id}/edit`} title={t('changeEvent')} hint={t('changeEventHint')} />}
      {opening && (
        <Dialog title={t('openEvent')} onClose={() => setOpening(false)}>
          <p>{late ? t('openEventLate') : event.signup_until ? t('openEventSure', { date: logTime(event.signup_until, language) }) : t('openEventFree')}</p>
          <Problem>{publish.problem}</Problem>
          {!late && <button type="button" className="button main" disabled={publish.busy} onClick={publish.run}>{t('openEvent')}</button>}
        </Dialog>
      )}
    </section>
  )
}

export function signUpHint(event, t) {
  const n = toCheck(event)
  const line = event.event_signups.filter((s) => s.waiting_since).length
  const total = event.event_signups.length - line
  return n ? t(n === 1 ? 'receiptToCheck' : 'receiptsToCheck', { n }) : line ? t('signedUpAndLine', { n: total, line }) : t(total === 1 ? 'oneSignedUp' : 'countSignedUp', { n: total })
}
