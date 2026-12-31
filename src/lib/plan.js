import { books } from '../text/books.js'
import en from '../text/en.js'
import zh from '../text/zh.js'
import { dayAfter } from './dates.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

export const LONGEST = 60
// A few ready ones, a chapter a day.
export const READY = ['JHN', 'PHP', 'PRO', 'MRK', 'JAS', 'RUT']

export const bookName = (code, lang) => books[code]?.[lang === 'en' ? 0 : 1] ?? code
// "John 3" or "John 3-4".
export const passage = ({ book, first, last }, lang) => `${bookName(book, lang)} ${first}${last > first ? `-${last}` : ''}`

// What to read on each day, to the end of the book or for 60 days.
export function makeDays(book, from, each) {
  const chapters = books[book][2]
  const days = []
  for (let first = from; first <= chapters && days.length < LONGEST; first += each) days.push({ book, first, last: Math.min(first + each - 1, chapters) })
  return days
}
// The title it gets in both languages, until someone writes their own.
export function planTitles(book, days) {
  const fill = (words, lang) => words[days === 1 ? 'planOneDay' : 'planDays'].replace('{book}', bookName(book, lang)).replace('{n}', days)
  return { title: fill(en, 'en'), title_zh: fill(zh, 'zh-Hans') }
}

// The plans that are up now, with the day it is by the database's clock.
export const usePlans = (me) => useLoad(async () => {
  const { today, plans } = await ask(supabase.rpc('my_reading_plans'))
  return plans.map((p) => {
    const days = p.days.map((d) => ({ ...d, date: dayAfter(p.starts_on, d.n - 1) }))
    return { ...p, days, today, now: days.find((d) => d.date === today), read: days.filter((d) => d.read).length, coming: p.starts_on > today, over: p.ends_on < today }
  })
}, [me.id, me.cell_id])

export async function markDay(plan, n, read) {
  const table = supabase.from('plan_reads')
  // Marking the same day twice, on two phones, is not a mistake.
  if (read) await ask(table.upsert({ plan_id: plan, n }, { ignoreDuplicates: true }))
  else await ask(table.delete().eq('plan_id', plan).eq('n', n))
}
