import { useEffect, useState } from 'react'
import { useApp } from './app.jsx'
import { inputDate } from './dates.js'
import { books } from '../text/books.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

const DAY = 864e5

// 2028 is a leap year, so every date has its own place in the list and keeps it.
export const verseIndex = (day) => (Date.parse(`2028-${day.slice(5)}`) - Date.parse('2028-01-01')) / DAY

export function verseFor(day, { verses }) {
  const [book, place, en, zh] = verses[verseIndex(day)]
  return {
    en: { text: en, ref: `${books[book][0]} ${place}`, from: ', WEB', long: en.length > 95 },
    'zh-Hans': { text: zh, ref: `${books[book][1]} ${place}`, from: '，和合本', long: zh.length > 38 },
  }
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
  return { day, verse: list && verseFor(day, list), noList, days: data && { lit: data.lit, read, before: data.before, total: data.before + (read ? 1 : 0) }, error, reload,
    showRead: (on) => show((old) => ({ ...old, lit: [...old.lit.filter((d) => d !== day), ...(on ? [day] : [])] })) }
}

// The database only accepts today, so a phone left open past midnight cannot mark the wrong day.
export async function markRead(day, read) {
  const table = supabase.from('verse_reads')
  // Marking the same day twice, on two phones, is not a mistake.
  if (read) await ask(table.upsert({ read_on: day }, { ignoreDuplicates: true }))
  else await ask(table.delete().eq('read_on', day))
}
