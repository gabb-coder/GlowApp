import { dayBefore, inputDate } from './dates.js'
import { firstName } from './names.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

// In the order of the roster.
export const PARTS = ['leader', 'vocals', 'keyboard', 'guitar', 'drums', 'sound', 'slides']
// How many people one part can have.
export const MOST = 6

// Every service you can see, from last month on, with what you do and when you are away.
export async function loadWorship(me) {
  const today = inputDate(Date.now())
  const [services, parts, away] = await Promise.all([
    ask(supabase.rpc('worship_schedule', { p_from: dayBefore(today, 45), p_to: 'infinity' })),
    ask(supabase.from('worship_parts').select('part').eq('person_id', me.id)),
    ask(supabase.from('worship_away').select('day').eq('person_id', me.id).gte('day', today)),
  ])
  const mine = services.filter((s) => s.sent && toCome(s) && placesOf(s, me).length)
  return { services, away: away.map((a) => a.day), onTeam: me.writesWorship || parts.length > 0 || mine.length > 0 }
}
export const useWorship = (me) => useLoad(() => loadWorship(me), [me.id, me.writesWorship], 'worship')

export const useService = (id, me) => useLoad(async () => {
  const worship = await loadWorship(me)
  const service = worship.services.find((s) => s.id === id)
  if (!service) return null
  return { ...worship, service, songs: await ask(supabase.from('worship_songs').select('*').eq('service_id', id).order('position')) }
}, [id, me.id, me.writesWorship])

// Still shown for three hours after it starts, so the songs stay up during it.
export const toCome = (service) => Date.parse(service.starts_at) + 3 * 36e5 > Date.now()
export const started = (service) => Date.parse(service.starts_at) <= Date.now()

export const placesOf = (service, me) => service.team.filter((p) => p.id === me.id)
// The same schedule with your answer changed, to show before it is saved.
export const withAnswer = (data, id, me, coming) => {
  const change = (s) => (s.id !== id ? s : { ...s, team: s.team.map((p) => (p.id === me.id ? { ...p, coming: coming[p.part + p.place] } : p)) })
  return { ...data, services: data.services.map(change), ...(data.service && { service: change(data.service) }) }
}
// How many services someone is on in the six weeks up to a day, so the same few people aren't always asked.
export const LATELY = 42
export const servedBefore = (services, day, person) => services.filter((s) => s.sent && s.day < day && s.day >= dayBefore(day, LATELY) && placesOf(s, person).some((p) => p.coming !== false)).length
export const oftenWords = (n, t) => t(n === 0 ? 'servedNone' : n === 1 ? 'servedOnce' : 'servedTimes', { n })

// Nobody is in it, or they cannot come.
export const isEmpty = (place) => !place.id || place.coming === false
export const placeName = (place, me, t) => (place.id === me.id ? t('you') : place.id ? firstName(place.name) : t('neededPart'))

// "You're on keyboard", or "You're leading and on guitar".
export const doing = (places, t) => places.map((p) => t(`doing_${p.part}`)).join(t('andPart'))

// What a roster still needs, or nothing.
export function missing(service, t) {
  const empty = service.team.filter(isEmpty)
  if (empty.length) {
    const parts = [...new Set(empty.map((p) => p.part))]
    if (parts.length > 1) return t(parts.length === empty.length ? 'partsEmpty' : 'placesEmpty', { n: empty.length })
    const none = service.team.every((p) => p.part !== parts[0] || isEmpty(p))
    return none ? t(`no_${parts[0]}`) : t('moreNeeded', { part: t(`part_${parts[0]}`), n: empty.length })
  }
  return service.sent ? '' : t('notSent')
}
