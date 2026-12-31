import { useRef, useState } from 'react'
import { Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { dateRange, dayMonth, inputDate } from '../lib/dates.js'
import { begun, clearReceipt, money, useEvent, whatsApp } from '../lib/events.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, Icon, Loading, LoadFailed, Problem } from '../ui.jsx'
import { eventName } from './Events.jsx'
import { FormPage } from './FormPage.jsx'
import { changed } from './MeetingForm.jsx'
import { LinkMade } from './SendToParent.jsx'

const GROUPS = ['receipt', 'declined', 'waiting', 'unpaid', 'confirmed']
// What a camp leader has to do next for someone.
const group = (p, event) => {
  if (event.fee_sen && p.receipt && !p.paid_at) return 'receipt'
  if (p.parent === 'declined' || p.parent === 'waiting') return p.parent
  return event.fee_sen && !p.paid_at ? 'unpaid' : 'confirmed'
}

const linkOf = (p) => p.link_made_at && { made_at: p.link_made_at, works: p.link_works }
const linkSaid = (p, t, language) => p.link_made_at && (p.link_works ? t('linkMadeOn', { date: dayMonth(inputDate(p.link_made_at), language) }) : t('linkRanOut'))

export default function EventPeople({ id }) {
  const { t, language, me } = useApp()
  const { data: event, ...rest } = useEvent(id, me)
  const people = useLoad(() => ask(supabase.rpc('event_people', { p_event: id })), [id])
  const [open, setOpen] = useState(null)
  if (event === null) return <Redirect to="/events" replace />
  const chosen = people.data?.find((p) => p.id === open)
  const food = people.data?.filter((p) => p.food) ?? []
  const error = rest.error ?? people.error
  const reload = () => Promise.all([rest.reload(), people.reload()])
  return (
    <FormPage title={t('signUps')} sub={event && eventName(event, language)} back={`/events/${id}`}>
      <main className="sheet" style={{ paddingTop: 22 }}>
        {!event || !people.data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {!people.data.length && <section className="card"><strong>{t('nobodySignedUp')}</strong></section>}
          {GROUPS.map((key) => [key, people.data.filter((p) => group(p, event) === key)]).filter(([, list]) => list.length).map(([key, list]) => (
            <section key={key} className="rows" aria-labelledby={key}>
              <div className="heading"><h2 id={key}>{t(`group_${key}`)}</h2><strong>{list.length}</strong></div>
              {list.map((p) => (
                <button key={p.id} type="button" className="line person-line" onClick={() => setOpen(p.id)}><Face person={p} size={42} />
                  <span><strong>{p.name}</strong><span className="muted small">{[p.cell_name && t('cellName', { name: ourName({ name: p.cell_name, name_zh: p.cell_name_zh }, language) }), !p.active && t('paused'), key === 'waiting' && linkSaid(p, t, language)].filter(Boolean).join(language === 'en' ? ', ' : '，')}</span></span><Icon name="next" /></button>
              ))}
            </section>
          ))}
          {food.length > 0 && <>
            <h2>{t('foodList')}</h2>
            <section className="card"><dl className="facts">{food.map((p) => <div key={p.id}><dt>{p.name}</dt><dd>{p.food}</dd></div>)}</dl></section>
          </>}
          {chosen && <Person key={chosen.id} event={event} person={chosen} reload={reload} onClose={() => setOpen(null)} />}
        </>}
      </main>
    </FormPage>
  )
}

function Person({ event, person, reload, onClose }) {
  const { t, language, me } = useApp()
  const [removing, setRemoving] = useState(false)
  const day = (at) => dayMonth(inputDate(at), language)
  const remove = useAction(async () => {
    await changed(supabase.from('event_signups').delete().eq('event_id', event.id).eq('person_id', person.id).select('person_id'))
    await clearReceipt(person.receipt)
    onClose()
    await reload()
  })
  const parentWords = { approved: ['parentApprovedBy', { name: person.parent_name, date: person.parent_answered_at && day(person.parent_answered_at) }], waiting: ['parentNotYet'], declined: [me.isDeveloper ? 'parentSaidNo' : 'parentSaidNoLeader'] }[person.parent]
  if (removing) {
    return (
      <Dialog title={t('removeSignUp', { name: person.name })} onClose={() => setRemoving(false)}>
        <p>{t(person.paid_at || person.receipt ? 'removePaidSure' : 'removeSure', { name: person.name })}</p>
        <Problem>{remove.problem}</Problem>
        <button type="button" className="button coral" disabled={remove.busy} onClick={remove.run}>{t('removeFromEvent')}</button>
      </Dialog>
    )
  }
  return (
    <Dialog title={person.name} onClose={onClose}>
      <dl className="facts">
        <div><dt>{t('signedUpOn')}</dt><dd>{day(person.signed_at)}</dd></div>
        <div><dt>{t('foodShort')}</dt><dd>{person.food || t('none')}</dd></div>
        {parentWords && <div><dt>{t('parentShort')}</dt><dd>{t(...parentWords)}{person.parent_phone && <><br />{person.parent_phone}</>}</dd></div>}
      </dl>
      {parentWords && person.id !== me.id && !event.cancelled_at && <Parent event={event} person={person} reload={reload} />}
      {(event.fee_sen || person.receipt || person.paid_at) && <Payment event={event} person={person} reload={reload} day={day} />}
      {(person.parent !== 'declined' || me.isDeveloper) && <button type="button" className="link" onClick={() => setRemoving(true)}>{t('removeFromEvent')}</button>}
    </Dialog>
  )
}

// Asks the parent with a one-time link, or once they have answered, opens a plain chat.
function Parent({ event, person, reload }) {
  const { t, language, me } = useApp()
  const [link, setLink] = useState('')
  const [copied, setCopied] = useState(false)
  const make = useAction(async () => {
    const token = await ask(supabase.rpc('create_event_link', { p_event: event.id, p_person: person.id }))
    // After the # so the key in the link is never sent to the web host or its logs.
    setLink(`${location.origin}/parent/event#${token}`)
    setCopied(false)
    await reload()
  })
  const phone = person.parent_phone
  if (person.parent === 'approved') return phone && <a className="button green" href={whatsApp(phone)} target="_blank" rel="noreferrer"><Icon name="chat" />{t('messageParent')}</a>
  if (begun(event) || !event.opened_at || (person.parent === 'declined' && !me.isDeveloper)) return null
  const message = t('eventParentMessage', { name: person.name, event: event.title, event_zh: event.title_zh || event.title, link,
    dates: dateRange(event.starts_at, event.ends_at, 'en'), dates_zh: dateRange(event.starts_at, event.ends_at, 'zh-Hans'), venue: event.venue, venue_zh: event.venue_zh || event.venue })
  return (
    <div className="rows">
      {link ? <>
        <p className="muted small">{t('eventLinkReady')}</p>
        {phone && <a className="button green" target="_blank" rel="noreferrer" href={whatsApp(phone, message)}><Icon name="chat" />{t('openWhatsApp')}</a>}
        <button type="button" className="button" lang={language} onClick={async () => { await navigator.clipboard.writeText(message); setCopied(true) }}>{t(copied ? 'copied' : 'copyMessage')}</button>
      </> : <>
        {person.parent !== 'declined' && <LinkMade made={linkOf(person)} />}
        <button type="button" className={`button ${person.link_works ? '' : 'yes'}`} disabled={make.busy} onClick={make.run}>{t(person.parent === 'declined' ? 'askAgain' : person.link_works ? 'newLink' : 'sendToParent')}</button>
        <p className="muted small">{t('newLinkHint')}</p>
      </>}
      <Problem>{make.problem}</Problem>
    </div>
  )
}

function Payment({ event, person, reload, day }) {
  const { t, me } = useApp()
  const kept = useRef({})
  const file = useLoad(async () => {
    if (!person.receipt) return null
    // Works for an hour, and is kept while it does, so coming back to the app does not download it again.
    if (kept.current.name !== person.receipt || Date.now() - kept.current.at > 50 * 6e4) {
      kept.current = { name: person.receipt, at: Date.now(), url: (await ask(supabase.storage.from('receipts').createSignedUrl(person.receipt, 3600))).signedUrl }
    }
    return kept.current
  }, [person.receipt])
  const check = useAction(async (answer) => {
    try {
      // The receipt on the screen, so one swapped a moment ago is never accepted unseen.
      await ask(supabase.rpc('check_payment', { p_event: event.id, p_person: person.id, p_receipt: person.receipt, p_answer: answer }))
      if (answer === 'again') await clearReceipt(person.receipt)
    } finally { await reload() }
  }, (error) => (error.code === '22023' ? t('receiptChanged') : ''))
  const button = (answer, words, kind = '') => <button type="button" className={`button ${kind}`} disabled={check.busy} onClick={() => check.run(answer)}>{t(words, { fee: money(event.fee_sen) })}</button>
  const pdf = person.receipt?.endsWith('.pdf')
  // The one loaded for a receipt since swapped is not shown.
  const url = file.data?.name === person.receipt && file.data?.url
  return (
    <div className="divided">
      <strong>{person.paid_at ? t('paidOn', { fee: money(person.paid_sen), date: day(person.paid_at) }) : person.receipt ? t('receiptFrom', { date: day(person.receipt_at) }) : t(!person.receipt_refused ? 'noReceipt' : person.id === me.id ? 'receiptAgain' : 'askedAgain')}</strong>
      {person.receipt && (file.error && !url ? <Problem>{t('noReceiptFile')}</Problem> : !url ? <Loading />
        : pdf ? <a className="button" href={url} target="_blank" rel="noreferrer"><Icon name="book" />{t('openPdf')}</a>
          : <a href={url} target="_blank" rel="noreferrer"><img className="chords" src={url} alt={t('receiptOf', { name: person.name })} /></a>)}
      {!event.fee_sen ? null : person.id === me.id ? !person.receipt_refused && <p className="muted small">{t('ownPayment')}</p>
        : person.paid_at ? button('unpaid', 'undoPaid') : person.receipt ? <>{button('paid', 'confirmPaid', 'yes')}{button('again', 'askReceiptAgain')}</> : button('paid', 'paidOtherWay')}
      <Problem>{check.problem}</Problem>
    </div>
  )
}
