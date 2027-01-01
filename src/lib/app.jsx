import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { forgetHere, refresh } from './push.js'
import { ask, hasSavedSession, supabase } from './supabase.js'
import { clearOtherNotes } from './notes.js'
import { forgetAll } from './useLoad.js'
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
  // The database shows this to developers only.
  const [owner] = me.isDeveloper ? await ask(supabase.from('owner').select('person_id')) : []
  me.isOwner = me.isDeveloper && owner?.person_id === me.id
  me.on = (key) => me.isDeveloper || switches.some((s) => s.key === key && s.is_on)
  // Switched off for everyone else. Developers still see and try it.
  me.off = (key) => me.isDeveloper && !switches.some((s) => s.key === key && s.is_on)
  me.writesQuizzes = me.isDeveloper || (me.on('quiz') && me.level === 'leader' && areas.some((a) => a.area === 'quizzes'))
  me.writesWorship = me.isDeveloper || (me.on('worship_schedule') && me.level === 'leader' && areas.some((a) => a.area === 'worship'))
  me.leadsCamp = me.isDeveloper || (me.on('events_and_camp') && me.level === 'leader' && areas.some((a) => a.area === 'camp'))
  me.postsNews = me.isDeveloper || (me.on('announcements') && me.level === 'leader' && areas.some((a) => a.area === 'announcements'))
  me.writesSermons = me.isDeveloper || (me.on('sermon_notes') && me.level === 'leader' && areas.some((a) => a.area === 'sermons'))
  // Attendance is part of cell groups, so it closes with them.
  const attendance = me.on('attendance_and_follow_up') && me.on('cell_groups')
  me.isPastor = me.level === 'leader' && areas.some((a) => a.area === 'pastor')
  me.takesAttendance = me.isDeveloper || (attendance && me.leads.length > 0)
  me.followsUp = me.takesAttendance || (attendance && me.isPastor)
  me.seesTrends = me.isDeveloper || (me.on('attendance_trends') && me.followsUp)
  return me
}

export function AppProvider({ children }) {
  const [language, setLanguageState] = useState(saved)
  const [session, setSession] = useState(undefined)
  // undefined: not known yet. null: signed in but has not joined.
  const [me, setMe] = useState(undefined)
  const [failed, setFailed] = useState(false)
  const userId = session?.user.id
  // The language chosen since the app opened. It wins over what a slower load brings back.
  const picked = useRef(null)
  const latest = useRef(0)
  const current = useRef()
  current.current = userId

  useEffect(() => {
    document.documentElement.lang = language
    localStorage.setItem('glow.language', language)
  }, [language])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // With no connection, an old sign-in cannot be renewed and arrives here as nobody.
      // It is still saved on the phone, so say the connection failed instead of asking them to join.
      if (event === 'INITIAL_SESSION' && !next && hasSavedSession()) setFailed(true)
      else setSession(next)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const saveLanguage = useCallback(async (next) => {
    picked.current = next
    // If this fails, or two quick taps arrive out of order, the next reload stores it again.
    await supabase.from('profiles').update({ language: next }).eq('id', userId)
  }, [userId])

  // Gives back false when the connection failed.
  const reloadMe = useCallback(async () => {
    // On a shared phone a slow load for the last person must not land on the next one.
    if (userId !== current.current) return
    const mine = ++latest.current
    if (!userId) return setMe(undefined)
    try {
      const next = await loadMe(userId)
      if (mine !== latest.current) return
      // No profile: they never joined, or a developer removed them and the sign-in on this phone is for nobody.
      if (!next) {
        const { error } = await supabase.auth.getUser()
        if (mine !== latest.current) return
        if (error?.code === 'user_not_found') return void await supabase.auth.signOut({ scope: 'local' })
      }
      const chosen = picked.current
      setMe(next && chosen ? { ...next, language: chosen } : next)
      setFailed(false)
      if (next && !chosen) setLanguageState(next.language)
      if (next && chosen && next.language !== chosen) saveLanguage(chosen)
    } catch {
      if (mine !== latest.current) return
      setFailed(true)
      return false
    }
  }, [userId, saveLanguage])

  // On a shared phone nothing of the last person may show to the next.
  useEffect(() => { forgetAll(); if (userId) clearOtherNotes(userId) }, [userId])
  useEffect(() => {
    picked.current = null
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
    await saveLanguage(next)
  }, [me, saveLanguage])

  const signOut = useCallback(async () => {
    await forgetHere().catch(() => {})
    return supabase.auth.signOut({ scope: 'local' })
  }, [])

  // Once for each person who opens the app on this phone.
  const tellable = Boolean(me?.status === 'active' && me.on('notifications'))
  useEffect(() => { if (tellable) refresh(me).catch(() => {}) }, [tellable, me?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(() => {
    const t = (key, vars) => {
      const text = words[language][key] ?? words.en[key] ?? key ?? ''
      return vars ? text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '') : text
    }
    return { t, language, setLanguage, session, me, failed, reloadMe, signOut }
  }, [language, setLanguage, session, me, failed, reloadMe, signOut])

  return <AppContext value={value}>{children}</AppContext>
}
