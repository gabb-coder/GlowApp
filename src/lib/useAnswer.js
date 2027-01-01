import { useEffect, useRef, useState } from 'react'
import { useApp } from './app.jsx'
import { tell } from './tell.js'
import { forgetAbout, sent } from './useLoad.js'
import { why } from '../ui.jsx'

// An answer that shows the moment it is tapped, and is saved behind it. If it can't be saved it goes back to how it was.
// now: the answer shown. show(answer) shows another. save(answer) stores it. reload() reads back what is stored.
export function useAnswer({ now, show, save, reload, explain }) {
  const { t, language } = useApp()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => setProblem(''), [language])
  const work = useRef({ running: false, at: 0 })
  const latest = useRef()
  latest.current = { now, show, save, reload, explain }
  // Someone who has gone to another page is told there.
  const here = useRef(false)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // Gives back the answer that was stored in the end, or null when another tap took over or it failed.
  const answer = async (next) => {
    const w = work.current
    // A quick double tap is one tap: the second must not take the answer back.
    if (Date.now() - w.at < 1000 && w.tapped === next.tapped) return null
    Object.assign(w, { at: Date.now(), tapped: next.tapped, wanted: next.answer })
    latest.current.show(next.answer)
    // Already saving one: this goes after it.
    if (w.running) return null
    w.running = true
    w.stored = now
    const mine = (w.run = (w.run ?? 0) + 1)
    setBusy(true)
    setProblem('')
    forgetAbout(location.pathname)
    const all = async () => {
      while (w.wanted !== w.stored) {
        const going = w.wanted
        await latest.current.save(going)
        w.stored = going
      }
    }
    try {
      await sent(all())
      w.running = false
      await latest.current.reload()
      return mine === w.run ? w.stored : null
    } catch (error) {
      w.at = 0
      latest.current.show(w.stored)
      const words = latest.current.explain?.(error) || why(error, t)
      if (here.current) setProblem(words)
      else tell(words, true)
      // Refused by the database: things are not as they were shown.
      if (error?.code) latest.current.reload()
      return null
    } finally {
      if (mine === w.run) {
        w.running = false
        setBusy(false)
      }
    }
  }
  return { answer, busy, problem, setProblem }
}
