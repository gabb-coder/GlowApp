import { useEffect, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { Dialog, Icon, Screen } from '../ui.jsx'

// Set by the form on the page to its own address, so every way back asks before it throws something away.
let unsaved = ''
let ask = () => {}
// Where they were on the way to, if not back.
let towards = null
// The phone's own back button or swipe. Heard before the router, which then never sees the move.
addEventListener('popstate', (e) => {
  if (!unsaved) return
  e.stopImmediatePropagation()
  history.pushState(null, '', unsaved)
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

export const SheetForm = ({ className = '', ...form }) => <main className="bare"><form className={`sheet ${className}`} {...form} /></main>

export function FormPage({ title, sub, back, scene = 'form', roomy, children }) {
  const { t } = useApp()
  const [, go] = useLocation()
  const [leaving, setLeaving] = useState(false)
  useEffect(() => { ask = () => setLeaving(true) }, [])
  return (
    <Screen scene={scene} roomy={roomy}>
      <header className="form-top"><Link href={back} className="round" aria-label={t('back')} onClick={(e) => { if (!mayLeave()) e.preventDefault() }}><Icon name="back" size={22} weight={2.1} /></Link>
        {sub ? <span><h1>{title}</h1><span className="small">{sub}</span></span> : <h1>{title}</h1>}</header>
      {children}
      {leaving && (
        <Dialog title={t('leaveTitle')} onClose={() => setLeaving(false)}>
          <p>{t('leaveText')}</p>
          <button type="button" className="button coral" onClick={() => go(towards ?? back)}>{t('leave')}</button>
        </Dialog>
      )}
    </Screen>
  )
}
