import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { goBack, goOn, goPast, isLeaving, stay } from '../lib/trail.js'
import { tell } from '../lib/tell.js'
import { Back, Dialog, Screen } from '../ui.jsx'

// Set by the form on the page to its own address, so every way back asks before it throws something away.
let unsaved = ''
let ask = () => {}
// Where they were on the way to, if not back.
let towards = null
// The phone's own back button or swipe. Heard before the router, which then never sees the move.
addEventListener('popstate', (e) => {
  if (!unsaved || isLeaving()) return
  e.stopImmediatePropagation()
  stay(unsaved)
  towards = null
  ask()
}, true)

// A page asked for from outside, such as a tapped notification. It waits if something typed is not saved.
export const mayLeave = (to = null) => { if (unsaved) { towards = to; ask() } return !unsaved }

export function useUnsaved(changed) {
  useEffect(() => {
    if (!changed) return
    const stay = (e) => e.preventDefault()
    unsaved = location.href
    addEventListener('beforeunload', stay)
    return () => { unsaved = ''; removeEventListener('beforeunload', stay) }
  }, [changed])
}

// What a form does once it is saved: says so, and leaves. to: where it belongs when they did not come from there.
// anywhere: back to whichever page they came from. past: what the page before shows is gone now.
export function useDone() {
  const { t } = useApp()
  const [, go] = useLocation()
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  return (to, { words = 'saved', anywhere, past } = {}) => {
    if (words) tell(t(words))
    // They have left already: where they are now is where they want to be.
    if (!open.current) return
    unsaved = ''
    return (past ? goPast : anywhere ? goBack : goOn)(go, to)
  }
}

export const SheetForm = ({ className = '', ...form }) => <main className="bare"><form className={`sheet ${className}`} {...form} /></main>

export function FormPage({ title, sub, back, scene = 'form', roomy, children }) {
  const { t } = useApp()
  const [, go] = useLocation()
  const [leaving, setLeaving] = useState(false)
  useEffect(() => { ask = () => setLeaving(true) }, [])
  return (
    <Screen scene={scene} roomy={roomy}>
      <header className="form-top"><Back to={back} guard={mayLeave} />
        {sub ? <span><h1>{title}</h1><span className="small">{sub}</span></span> : <h1>{title}</h1>}</header>
      {children}
      {leaving && (
        <Dialog title={t('leaveTitle')} onClose={() => setLeaving(false)}>
          <p>{t('leaveText')}</p>
          <button type="button" className="button coral" onClick={() => { unsaved = ''; if (towards) go(towards); else goBack(go, back) }}>{t('leave')}</button>
        </Dialog>
      )}
    </Screen>
  )
}
