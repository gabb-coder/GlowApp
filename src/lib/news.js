import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

// Every announcement you can see, the newest first. Old ones come last, and only for whoever could post them.
export const useNews = (me) => useLoad(() => ask(supabase.rpc('news')), [me.id, me.cell_id], 'news')

const toCells = (me) => me.on('announcements') && me.on('cell_groups') && (me.isDeveloper || me.leads.length > 0)
export const canPost = (me) => me.postsNews || toCells(me)

// Where this person may post: cells first, so everyone is always chosen on purpose. An empty id is everyone.
export async function audiences(me) {
  const cells = toCells(me) ? await ask(supabase.from('cells').select('id, name, name_zh').order('name')) : []
  const mine = cells.filter((c) => me.isDeveloper || me.leads.includes(c.id)).sort((a, b) => (b.id === me.cell_id) - (a.id === me.cell_id))
  return [...mine, ...(me.postsNews ? [{ id: '' }] : [])]
}
