import { useEffect, useState } from 'react'
import { useApp } from './app.jsx'
import { inputDate } from './dates.js'
import { books } from '../text/books.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

const DAY = 864e5

// 2028 is a leap year, so every date has its own place in the list and keeps it.
export const verseIndex = (day) => (Date.parse(`2028-${day.slice(5)}`) - Date.parse('2028-01-01')) / DAY

const inBoth = ([book, place, en, zh]) => ({
  id: `${book} ${place}`,
  en: { text: en, ref: `${books[book][0]} ${place}`, from: ', WEB', long: en.length > 95 },
  'zh-Hans': { text: zh, ref: `${books[book][1]} ${place}`, from: '，和合本', long: zh.length > 38 },
})
export const verseFor = (day, { verses }) => inBoth(verses[verseIndex(day)])
// The one at this place, such as PSA 90:12. Nothing if it is no longer in the list.
export function verseNamed(id, { verses }) {
  const found = verses.find(([book, place]) => `${book} ${place}` === id)
  return found ? inBoth(found) : null
}

// Kept once loaded, so going from Home to the verse does not blink.
let kept

// Today's verse in both languages, and your days in a row. The day is the database's, once it answers.
export function useVerse() {
  const { me } = useApp()
  const [list, setList] = useState(kept)
  const [noList, setNoList] = useState(false)
  useEffect(() => {
    if (kept) return
    let here = true
    import('../text/verses.js').then((loaded) => { kept = loaded; if (here) setList(loaded) }, () => here && setNoList(true))
    return () => { here = false }
  }, [])
  const { data, error, reload, show } = useLoad(() => ask(supabase.rpc('my_verse_days')), [me.id], 'verse')
  const day = data?.today ?? inputDate(Date.now())
  const read = Boolean(data?.lit.includes(day))
  return { day, list, verse: list && verseFor(day, list), noList, days: data && { lit: data.lit, read, before: data.before, total: data.before + (read ? 1 : 0) }, error, reload,
    showRead: (on) => show((old) => ({ ...old, lit: [...old.lit.filter((d) => d !== day), ...(on ? [day] : [])] })) }
}

// The database only accepts today, so a phone left open past midnight cannot mark the wrong day.
export async function markRead(day, read) {
  const table = supabase.from('verse_reads')
  // Marking the same day twice, on two phones, is not a mistake.
  if (read) await ask(table.upsert({ read_on: day }, { ignoreDuplicates: true }))
  else await ask(table.delete().eq('read_on', day))
}

// The places of the verses you saved, the latest first.
export const useKept = (me) => useLoad(async () =>
  (await ask(supabase.from('verse_keeps').select('verse').order('kept_at', { ascending: false }))).map((k) => k.verse), [me.id], 'verse kept')

export async function keepVerse(id, on) {
  const table = supabase.from('verse_keeps')
  if (on) await ask(table.upsert({ verse: id }, { onConflict: 'person_id,verse', ignoreDuplicates: true }))
  else await ask(table.delete().eq('verse', id))
}
