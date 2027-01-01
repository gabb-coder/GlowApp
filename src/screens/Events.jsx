import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { dateRange } from '../lib/dates.js'
import { begun, gotPlace, money, nth, over, signUp, steps, toCheck, useEvents } from '../lib/events.js'
import { Icon, Loading, LoadFailed, OffNote, Tent } from '../ui.jsx'
import { seesAlbum } from './Album.jsx'
import { signUpHint } from './Event.jsx'
import { FormPage } from './FormPage.jsx'
import { medicalMissing } from './Medical.jsx'

export const eventName = (event, language) => ourName({ name: event.title, name_zh: event.title_zh }, language)
const soon = (event) => !over(event) && !(event.cancelled_at && !event.mine)

// Where you are with it, in a few words. Nothing when there is no sign-up.
function standing(event, t, language, me) {
  const state = signUp(event)
  if (state === 'cancelled') return t('cancelled')
  if (state === 'draft') return t('eventDraft')
  if (over(event)) return t('eventOver')
  if (!event.mine) return state === 'none' ? '' : state === 'closed' ? t('signUpClosed') : event.places_left > 0 ? t('placesLeft', { n: event.places_left, total: event.places }) : t(event.places ? 'fullJoin' : 'signUpOpen')
  if (event.mine.waiting_since) return begun(event) ? t('noPlaceFree') : t(event.in_line ? 'inLine' : 'onWaitingList', { nth: nth(event.in_line, language) })
  // The one thing to do next, or what it waits for.
  const now = steps(event).find((s) => s.now)?.key
  const next = now === 'pay' ? t(event.mine.receipt_refused ? 'nextReceipt' : 'nextPay', { fee: money(event.fee_sen).replace(' ', '\u00a0') })
    : medicalMissing(event, me) ? t('nextMedical') : t(now ? 'nextChecked' : 'placeConfirmed')
  return gotPlace(event) && !begun(event) && now ? `${t('gotPlace')}${language === 'en' ? '. ' : '。'}${next}` : next
}

const Mark = ({ event }) => (event.is_camp ? <Tent /> : <span className="mark"><Icon name="calendar" size={26} /></span>)

export default function Events() {
  const { t, language, me } = useApp()
  const { data, error, reload } = useEvents(me)
  const coming = data?.filter((e) => !over(e) && !e.cancelled_at) ?? []
  const rest = data?.filter((e) => !coming.includes(e) && (e.mine || me.leadsCamp)).reverse() ?? []
  const line = (e) => (
    <Link key={e.id} href={`/events/${e.id}`} className="line draft event-line"><span className="bulb green"><Mark event={e} /></span>
      <span><strong>{eventName(e, language)}</strong><span className="muted small">{dateRange(e.starts_at, e.ends_at, language)}</span>
        <span className={me.leadsCamp && toCheck(e) ? 'alert small' : 'muted small'}>{me.leadsCamp && e.opened_at && e.signup_until ? signUpHint(e, t) : standing(e, t, language, me) || t('justCome')}</span></span><Icon name="next" /></Link>
  )
  return (
    <FormPage title={t('events_and_camp')} back="/" roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        <OffNote feature="events_and_camp" />
        {!data ? error ? <LoadFailed again={reload} /> : <Loading /> : <>
          {error && <LoadFailed again={reload} />}
          {coming.length ? <div className="rows many">{coming.map(line)}</div> : <section className="card"><strong>{t('noEvents')}</strong><span className="muted">{t('noEventsHint')}</span></section>}
          {me.leadsCamp && <Link href="/events/new" className="button"><Icon name="plus" weight={2.3} />{t('planEvent')}</Link>}
          {rest.length > 0 && <section className="rows many" style={{ marginTop: 8 }} aria-labelledby="earlier"><h2 id="earlier">{t('earlierEvents')}</h2>{rest.map(line)}</section>}
        </>}
      </main>
    </FormPage>
  )
}

// On Home: a tile for each of the next two, and the way to the rest.
export function EventTiles() {
  const { t, language, me } = useApp()
  const { data } = useEvents(me)
  const open = data?.filter((e) => e.opened_at && soon(e)) ?? []
  if (!data) return null
  // For a month after it, the way to its photos.
  const ended = data.filter((e) => over(e) && !e.cancelled_at && Date.parse(e.ends_at) > Date.now() - 30 * 864e5 && seesAlbum(e, me)).slice(-2)
  const receipts = me.leadsCamp ? data.reduce((n, e) => n + (e.cancelled_at ? 0 : toCheck(e)), 0) : 0
  return <>
    {open.slice(0, 2).map((e) => (
      <Link key={e.id} href={`/events/${e.id}`} className="tile event"><Mark event={e} />
        <span><strong>{eventName(e, language)}</strong><span>{standing(e, t, language, me) || dateRange(e.starts_at, e.ends_at, language)}</span></span></Link>
    ))}
    {ended.map((e) => <Link key={e.id} href={`/events/${e.id}/album`} className="tile event"><Mark event={e} /><span><strong>{eventName(e, language)}</strong><span>{t('seePhotos')}</span></span></Link>)}
    {(me.leadsCamp || open.length > 2) && (
      <Link href="/events" className="line draft across"><span className="bulb green"><Icon name="calendar" size={26} /></span>
        <span><strong>{t('events_and_camp')}</strong><span className={receipts ? 'alert small' : 'muted small'}>{receipts ? t(receipts === 1 ? 'receiptToCheck' : 'receiptsToCheck', { n: receipts }) : t(me.leadsCamp ? 'eventsHintLeader' : 'eventsHint', { n: open.length })}</span></span><Icon name="next" /></Link>
    )}
  </>
}
