import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ask, supabase } from './supabase.js'
import en from '../text/en.js'
import zh from '../text/zh.js'

const words = { en, 'zh-Hans': zh }
const AppContext = createContext(null)
export const useApp = () => useContext(AppContext)

const saved = () => {
  const stored = localStorage.getItem('glow.language')
  if (stored in words) return stored
  return navigator.language?.toLowerCase().startsWith('zh') ? 'zh-Hans' : 'en'
}

async function loadMe(userId) {
  const [profiles, areas, switches] = await Promise.all([
    ask(supabase.from('profiles').select('*').eq('id', userId)),
    ask(supabase.from('leader_areas').select('area, cell_id').eq('person_id', userId)),
    ask(supabase.from('feature_switches').select('*')),
  ])
  if (!profiles.length) return null
  const me = profiles[0]
  me.isDeveloper = me.level === 'developer'
  me.leads = me.level === 'leader' ? areas.filter((a) => a.area === 'cell').map((a) => a.cell_id) : []
  me.on = (key) => me.isDeveloper || switches.some((s) => s.key === key && s.is_on)
  return me
}

export function AppProvider({ children }) {
  const [language, setLanguageState] = useState(saved)
  const [session, setSession] = useState(undefined)
  // undefined: not known yet. null: signed in but has not joined.
  const [me, setMe] = useState(undefined)
  const [failed, setFailed] = useState(false)
  const userId = session?.user.id

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('glow.language', language)
  }, [language])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  const reloadMe = useCallback(async () => {
    if (!userId) return setMe(undefined)
    try {
      const next = await loadMe(userId)
      setMe(next)
      setFailed(false)
      if (next) setLanguageState(next.language)
    } catch {
      setFailed(true)
    }
  }, [userId])

  useEffect(() => {
    setMe(undefined)
    reloadMe()
    const seen = () => document.visibilityState === 'visible' && reloadMe()
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [reloadMe])

  const setLanguage = useCallback(async (next) => {
    setLanguageState(next)
    if (!me) return
    setMe((old) => old && { ...old, language: next })
    // If this fails the choice still holds on this phone, and the next tap tries again.
    await supabase.from('profiles').update({ language: next }).eq('id', me.id)
  }, [me])

  const value = useMemo(() => {
    const t = (key, vars) => {
      const text = words[language][key] ?? words.en[key] ?? key ?? ''
      return vars ? text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '') : text
    }
    return { t, language, setLanguage, session, me, failed, reloadMe, signOut: () => supabase.auth.signOut({ scope: 'local' }) }
  }, [language, setLanguage, session, me, failed, reloadMe])

  return <AppContext value={value}>{children}</AppContext>
}
