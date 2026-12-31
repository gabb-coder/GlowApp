import { useCallback, useEffect, useReducer, useRef } from 'react'
import { ask, supabase } from './supabase.js'

// Your own notes on a sermon. They are saved as you type. Until the database has them they are also on this phone,
// so a lost connection or a closed app loses nothing. They leave the phone once saved, or when someone else signs in.
const KEY = 'glow.note.'
export const LONGEST = 5000
const keyOf = (person, sermon) => `${KEY}${person}.${sermon}`
// A phone with no room left, or a private window, can refuse. The words are then kept here until the app is closed.
const refused = new Map()
const keys = () => { try { return [...new Set([...refused.keys(), ...Object.keys(localStorage)])].filter((k) => k.startsWith(KEY)) } catch { return [...refused.keys()] } }
function read(key) { try { return refused.get(key) ?? JSON.parse(localStorage.getItem(key)) } catch { return null } }
function store(key, value) {
  refused.delete(key)
  try { value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key) } catch { if (value) refused.set(key, value) }
}

// What this person has written on this sermon and is not saved.
export const keptText = (person, sermon) => read(keyOf(person, sermon))?.text ?? ''
export const throwAway = (person, sermon) => store(keyOf(person, sermon), null)
// The sermons this person has unsaved notes on.
export const kept = (person) => keys().filter((k) => k.startsWith(`${KEY}${person}.`)).map((k) => k.slice(`${KEY}${person}.`.length))
// On a shared phone, nobody finds what the last person wrote.
export const clearOtherNotes = (person) => { for (const k of keys()) if (!k.startsWith(`${KEY}${person}.`)) store(k, null) }

// What was written here, together with what another phone saved meanwhile. Nothing is ever thrown away.
export function join(stored, base, mine, sent) {
  if (mine === base) return stored
  if (stored === base || stored === sent || mine.startsWith(stored)) return mine
  if (stored.startsWith(mine)) return stored
  return `${stored}\n\n${mine}`
}

const notes = () => supabase.from('sermon_notes')

// state: loading, unread (it could not load), saved, saving, failed or long.
// refusedNow: the database would not take them, so the sermon may be gone.
export function useNotes(person, sermon, refusedNow) {
  const [, show] = useReducer((n) => n + 1, 0)
  const now = useRef(null)
  now.current ??= { text: '', base: '', sent: null, version: null, state: 'loading', busy: false, gone: false, timer: 0 }
  const key = keyOf(person, sermon)

  const actions = useRef(null)
  actions.current ??= (() => {
    const n = now.current
    const say = (state) => { n.state = state; show() }
    const keep = () => store(key, n.text === n.base ? null : { text: n.text, base: n.base, sent: n.sent })
    const later = (ms) => { clearTimeout(n.timer); if (!n.gone) n.timer = setTimeout(send, ms) }
    // A save still on its way when someone else signs in must not become theirs.
    async function stillMe() {
      const { data } = await supabase.auth.getSession()
      if (data.session?.user.id !== person) throw new Error('Signed out')
    }

    async function load() {
      const [row] = await ask(notes().select('body, updated_at').eq('sermon_id', sermon))
      const stored = row?.body ?? ''
      // The first time, whatever was left on this phone.
      const left = n.state === 'loading' || n.state === 'unread' ? read(key) : null
      if (left) Object.assign(n, { text: left.text, base: left.base, sent: left.sent })
      n.text = join(stored, n.base, n.text, n.sent)
      Object.assign(n, { base: stored, sent: null, version: row?.updated_at ?? null })
      keep()
    }
    // Loads it, or looks again for what another phone has saved.
    async function open() {
      if (n.busy) return
      n.busy = true
      const first = n.state === 'loading' || n.state === 'unread'
      try {
        await load()
        n.busy = false
        // Out of loading first, or nothing would ever be sent.
        if (n.text !== n.base) { say('saving'); return send() }
        say('saved')
      } catch {
        n.busy = false
        if (first) say('unread')
        else if (n.text !== n.base) send()
      }
    }
    // One at a time. What is typed meanwhile goes in the next.
    async function send() {
      clearTimeout(n.timer)
      if (n.busy || n.state === 'loading' || n.state === 'unread') return
      if (n.text === n.base) return say('saved')
      if (n.text.length > LONGEST) return say('long')
      n.busy = true
      // Trying again by itself does not say so each time.
      if (n.state !== 'failed') say('saving')
      try {
        // Again if another phone saved in between: then nothing was stored, and both are joined first.
        for (let i = 0; n.text !== n.base; i++) {
          if (i > 4) throw new Error('Too many changes at once')
          await stillMe()
          const text = n.text
          n.sent = text
          keep()
          const stored = await put(text)
          if (!stored) { await load(); continue }
          Object.assign(n, { base: text, sent: null, version: stored.updated_at })
          keep()
          if (n.text !== text) break
        }
        n.busy = false
        say(n.text === n.base ? 'saved' : 'saving')
        if (n.text !== n.base) later(800)
      } catch (error) {
        n.busy = false
        say('failed')
        later(15000)
        if (error.code === '42501' && !n.gone) refusedNow()
      }
    }
    // Gives back nothing when the stored version is not the one this phone knows.
    async function put(text) {
      if (!text.trim()) {
        if (!n.version) return {}
        const [gone] = await ask(notes().delete().eq('sermon_id', sermon).eq('updated_at', n.version).select('sermon_id'))
        return gone && { updated_at: null }
      }
      if (n.version) return (await ask(notes().update({ body: text }).eq('sermon_id', sermon).eq('updated_at', n.version).select('updated_at')))[0]
      const { data, error } = await notes().insert({ sermon_id: sermon, body: text }).select('updated_at')
      if (error?.code === '23505') return
      if (error) throw error
      return data[0]
    }
    const write = (text) => {
      n.text = text
      keep()
      say(text.length > LONGEST ? 'long' : n.state === 'failed' ? 'failed' : 'saving')
      later(800)
    }
    return { open, send, write }
  })()

  const { open, send, write } = actions.current
  useEffect(() => {
    const n = now.current
    n.gone = false
    open()
    const seen = () => (n.text === n.base && document.visibilityState === 'visible' ? open() : send())
    document.addEventListener('visibilitychange', seen)
    addEventListener('online', send)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      removeEventListener('online', send)
      n.gone = true
      send()
    }
  }, [open, send])
  return { text: now.current.text, state: now.current.state, write, again: useCallback(() => (now.current.state === 'unread' ? open() : send()), [open, send]) }
}
