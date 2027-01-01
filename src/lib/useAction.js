import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from './app.jsx'
import { why } from '../ui.jsx'
import { forgetAbout } from './useLoad.js'

// Runs one change at a time, so a double tap cannot do it twice.
// explain(error) may return better words than the general ones.
export function useAction(action, explain) {
  const { t, language } = useApp()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  // The words are already written, so they cannot follow a change of language.
  useEffect(() => setProblem(''), [language])
  const running = useRef(false)
  const latest = useRef(action)
  latest.current = action
  const run = useCallback(async (...args) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem('')
    forgetAbout(location.pathname)
    try {
      await latest.current(...args)
    } catch (error) {
      setProblem(explain?.(error) || why(error, t))
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [t, explain])
  return { run, busy, problem, setProblem }
}
