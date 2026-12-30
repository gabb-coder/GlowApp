import { useCallback, useEffect, useRef, useState } from 'react'

// Loads something, and loads it again when the app comes back to the front.
export function useLoad(load, deps) {
  const [state, setState] = useState({ data: undefined, error: null })
  const latest = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const mine = ++latest.current
    try {
      const data = await load()
      if (mine === latest.current) setState({ data, error: null })
    } catch (error) {
      if (mine === latest.current) setState((old) => ({ data: old.data, error }))
    }
  }, deps)
  useEffect(() => {
    setState({ data: undefined, error: null })
    reload()
    const seen = () => document.visibilityState === 'visible' && reload()
    document.addEventListener('visibilitychange', seen)
    return () => { latest.current++; document.removeEventListener('visibilitychange', seen) }
  }, [reload])
  return { ...state, reload }
}
