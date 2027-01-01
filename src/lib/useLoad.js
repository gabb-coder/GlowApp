import { useCallback, useEffect, useRef, useState } from 'react'

// What the main pages showed last, so coming back to one shows it at once while it loads again. Only in memory,
// and never in a form: what is typed there must start from what is stored now.
const shown = new Map()
// How many things on the page now use each. They load again by themselves.
const open = new Map()
const HOUR = 36e5
export const forgetAll = () => shown.clear()

// Saving something makes what was kept for other pages about it out of date, so they load afresh. By the first word of
// the address. What is saved on Home, in the console or in Settings can show anywhere.
const also = { attendance: ['cell', 'to-do'], cell: ['to-do'], 'follow-up': ['to-do'], worship: ['to-do'], quiz: ['to-do'] }
export function forgetAbout(path) {
  const about = path.split('/')[1]
  const all = ['', 'console', 'settings'].includes(about)
  for (const key of shown.keys()) if (!open.get(key) && (all || [about, ...also[about] ?? []].includes(key.split(' ')[0]))) shown.delete(key)
}

// Answers on their way to the database. Anything loaded before they arrive would still show the old one.
const sending = new Set()
export async function sent(answer) {
  sending.add(answer)
  try { return await answer } finally { sending.delete(answer) }
}

// Loads something, and loads it again when the app comes back to the front.
// as: what it is about, such as 'cell'. With it, what was shown last is kept for when the page opens again.
export function useLoad(load, deps, as) {
  const key = as && `${as} ${JSON.stringify(deps)}`
  const before = () => { const old = key && shown.get(key); return { data: old && Date.now() - old.at < HOUR ? old.data : undefined, error: null, key } }
  const [kept, setState] = useState(before)
  // For something else now: nothing of the last one may show, not even for a moment.
  const state = kept.key === key ? kept : before()
  const latest = useRef(0)
  const now = useRef(null)
  now.current = state
  const put = useCallback((data) => {
    now.current = { data, key }
    if (key) shown.set(key, { data, at: Date.now() })
    setState({ data, error: null, key })
  }, [key])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      if (sending.size) {
        // Not for ever: one that is stuck must not hold up the page. If it arrives later, this loads again.
        const all = Promise.allSettled([...sending])
        const late = await Promise.race([all, new Promise((done) => setTimeout(done, 3000, 'late'))]) === 'late'
        if (late) all.then(() => mine === latest.current && reload())
      }
      const data = await load()
      if (mine === latest.current) put(data)
    } catch (error) {
      // What was kept is newer when an answer given on another page has been taken back since.
      if (mine === latest.current) setState((old) => ({ data: old.key === key ? old.data && (shown.get(key)?.data ?? old.data) : undefined, error, key }))
    }
  }, [...deps, key])
  // Shows a change before the database has it. Anything still loading is older than this.
  const show = useCallback((change) => {
    if (now.current.key !== key || !now.current.data) return
    latest.current++
    put(change(now.current.data))
  }, [put, key])
  useEffect(() => {
    setState(before)
    reload()
    open.set(key, (open.get(key) ?? 0) + 1)
    const seen = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', seen)
    return () => { open.set(key, open.get(key) - 1); latest.current++; document.removeEventListener('visibilitychange', seen) }
  }, [reload]) // eslint-disable-line react-hooks/exhaustive-deps
  return { data: state.data, error: state.error, reload, show }
}
