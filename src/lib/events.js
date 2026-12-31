import { mayBeUnder18 } from './dates.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

// Every event you can see, soonest first, with your own sign-up. Camp leaders also get everyone else's.
async function loadEvents(me, id) {
  const query = supabase.from('events').select('*, event_signups(*)').order('starts_at')
  const [events, details, places] = await Promise.all([
    ask(id ? query.eq('id', id) : query),
    ask(supabase.from('person_details').select('birth_year').eq('person_id', me.id)),
    ask(supabase.rpc('event_places')),
  ])
  const minor = mayBeUnder18(details[0]?.birth_year)
  return events.map((e) => {
    const { places_left, in_line } = places.find((p) => p.event_id === e.id) ?? {}
    return { ...e, places_left, in_line, minor, mine: e.event_signups.find((s) => s.person_id === me.id) ?? null }
  })
}
export const useEvents = (me) => useLoad(() => loadEvents(me), [me.id, me.leadsCamp])
const isId = (id) => /^[0-9a-f-]{36}$/.test(id)
export const useEvent = (id, me) => useLoad(async () => (isId(id) ? (await loadEvents(me, id))[0] : null) ?? null, [id, me.id, me.leadsCamp])

export const over = (event) => Date.parse(event.ends_at) <= Date.now()
export const begun = (event) => Date.parse(event.starts_at) <= Date.now()

// Whether people can sign up now: draft, cancelled, not needed, open or closed.
export function signUp(event) {
  if (event.cancelled_at) return 'cancelled'
  if (!event.opened_at) return 'draft'
  if (!event.signup_until) return 'none'
  return Date.parse(event.signup_until) > Date.now() ? 'open' : 'closed'
}

// What a parent has said about this event. The database works it out the same way.
export const parentSays = ({ mine, minor, needs_parent }) => (mine?.parent_answer ? 'approved' : mine?.parent_answer === false ? 'declined' : minor && needs_parent ? 'waiting' : 'none')

export const hasPlace = (signup) => Boolean(signup) && !signup.waiting_since && signup.parent_answer !== false
// Told for a week after a place came free for you.
export const gotPlace = ({ mine }) => hasPlace(mine) && Date.parse(mine.place_given_at ?? 0) > Date.now() - 7 * 864e5
const ends = { one: 'st', two: 'nd', few: 'rd', other: 'th' }
export const nth = (n, lang) => (lang === 'en' ? `${n}${ends[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)]}` : n)

// What is left to do for your place, in order. Only the steps this event has.
export function steps(event) {
  const { mine, fee_sen: fee } = event
  const parent = parentSays(event)
  const list = [{ key: 'form', done: Boolean(mine) }]
  if (parent !== 'none') list.push({ key: 'parent', done: parent === 'approved', no: parent === 'declined' })
  if (fee) list.push({ key: 'pay', done: Boolean(mine?.paid_at || mine?.receipt) })
  list.push({ key: 'place', done: list.every((s) => s.done) && (!fee || Boolean(mine.paid_at)) })
  const now = list.find((s) => !s.done)
  if (now) now.now = true
  return list
}

// Nothing to check once it is free.
export const toCheck = (event) => (event.fee_sen ? event.event_signups.filter((s) => s.receipt && !s.paid_at).length : 0)
export const money = (sen) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: sen % 100 ? 2 : 0 })}`
export const whatsApp = (phone, text) => `https://wa.me/${phone.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`

// Old receipts are cleared away when one takes their place. If that fails, nothing is lost but a little space.
export const clearReceipt = async (file) => { if (file) await supabase.storage.from('receipts').remove([file]).catch(() => {}) }
