import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'
import { kept } from './notes.js'

const LINE = 'id, day, title, title_zh, speaker, passage, published_at'
const newest = (query) => query.order('day', { ascending: false }).order('created_at', { ascending: false })

// Every sermon you can see, the newest first, and which of them you have written on.
// left: the ones that are gone, while what you wrote on them was never saved.
export const useSermons = (me) => useLoad(async () => {
  const [sermons, notes] = await Promise.all([
    ask(newest(supabase.from('sermons').select(LINE))),
    ask(supabase.from('sermon_notes').select('sermon_id')),
  ])
  const unsent = kept(me.id)
  return {
    sermons: sermons.map((s) => ({ ...s, noted: notes.some((n) => n.sermon_id === s.id), unsent: unsent.includes(s.id) })),
    left: unsent.filter((id) => !sermons.some((s) => s.id === id)),
  }
}, [me.id, me.writesSermons], 'sermons')

export const useLatestSermon = (me) => useLoad(async () =>
  (await ask(newest(supabase.from('sermons').select(LINE).not('published_at', 'is', null)).limit(1)))[0] ?? null, [me.id], 'sermons latest')

const isId = (id) => /^[0-9a-f-]{36}$/.test(id)
export const loadSermon = async (id) => (isId(id) ? (await ask(supabase.from('sermons').select('*').eq('id', id)))[0] : null) ?? null

// The points of an outline, each with the ones that belong to it.
export function points(outline) {
  const list = []
  for (const line of outline.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const under = /^[-–—•]\s+/.test(line)
    if (under && list.length) list.at(-1).under.push(line.replace(/^\S+\s+/, ''))
    else list.push({ text: under ? line.replace(/^\S+\s+/, '') : line, under: [] })
  }
  return list
}
