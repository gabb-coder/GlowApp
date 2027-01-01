import { books } from '../text/books.js'
import en from '../text/en.js'
import zh from '../text/zh.js'
import { dayAfter } from './dates.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

export const LONGEST = 60
// A few ready ones, a chapter a day.
export const READY = ['JHN', 'PHP', 'PRO', 'MRK', 'JAS', 'RUT']

const oneName = (code, lang) => books[code]?.[lang === 'en' ? 0 : 1] ?? code
// The book of Psalms, but Psalm 23.
export const bookName = (code, lang) => (code === 'PSA' && lang === 'en' ? 'Psalms' : oneName(code, lang))
// "John 3" or "John 3-4".
export const passage = ({ book, first, last }, lang) => (last > first ? `${bookName(book, lang)} ${first}-${last}` : `${oneName(book, lang)} ${first}`)

// What to read on each day, to the end of the book or for 60 days.
export function makeDays(book, from, each) {
  const chapters = books[book][2]
  const days = []
  for (let first = from; first <= chapters && days.length < LONGEST; first += each) days.push({ book, first, last: Math.min(first + each - 1, chapters) })
  return days
}
// The title it gets in both languages, until someone writes their own.
// It names the chapters unless they are the whole book.
export function planTitles(days) {
  const all = { ...days[0], last: days.at(-1).last }
  const whole = all.first === 1 && all.last === books[all.book][2]
  const part = (lang) => (lang === 'en' ? passage(all, lang) : `${bookName(all.book, lang)}第 ${all.first}${all.last > all.first ? `-${all.last}` : ''} ${all.book === 'PSA' ? '篇' : '章'}`)
  const fill = (words, lang) => words[days.length === 1 ? 'planOneDay' : 'planDays'].replace('{book}', whole ? bookName(all.book, lang) : part(lang)).replace('{n}', days.length)
  return { title: fill(en, 'en'), title_zh: fill(zh, 'zh-Hans') }
}

// The plans that are up now, with the day it is by the database's clock.
async function loadPlans() {
  const { today, plans } = await ask(supabase.rpc('my_reading_plans'))
  return { today, plans: plans.map((p) => {
    const days = p.days.map((d) => ({ ...d, date: dayAfter(p.starts_on, d.n - 1) }))
    return { ...p, days, today, now: days.find((d) => d.date === today), read: days.filter((d) => d.read).length, coming: p.starts_on > today, over: p.ends_on < today }
  }) }
}
export const usePlans = (me) => useLoad(async () => (await loadPlans()).plans, [me.id, me.cell_id], 'plan')

export const canStart = (me) => me.isDeveloper || (me.on('cell_groups') && me.leads.length > 0)
// The same, and where this person can start one: one at a time, so only the places with no plan now.
// Cells first, so everyone is always chosen on purpose. An empty id is everyone.
export const usePlaces = (me, as) => useLoad(async () => {
  const [cells, { today, plans }] = await Promise.all([canStart(me) ? ask(supabase.from('cells').select('id, name, name_zh').order('name')) : [], loadPlans()])
  const mine = cells.filter((c) => me.isDeveloper || me.leads.includes(c.id)).sort((a, b) => (b.id === me.cell_id) - (a.id === me.cell_id))
  const taken = plans.filter((p) => !p.over).map((p) => p.cell_id ?? '')
  return { today, plans, places: [...mine, ...(me.isDeveloper ? [{ id: '' }] : [])].filter((c) => !taken.includes(c.id)) }
}, [me.id, me.cell_id], as)

export async function markDay(plan, n, read) {
  const table = supabase.from('plan_reads')
  // Marking the same day twice, on two phones, is not a mistake.
  if (read) await ask(table.upsert({ plan_id: plan, n }, { ignoreDuplicates: true }))
  else await ask(table.delete().eq('plan_id', plan).eq('n', n))
}
