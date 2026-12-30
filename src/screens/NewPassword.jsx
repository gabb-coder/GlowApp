import { useState } from 'react'
import { useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { passwordFits } from '../lib/password.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Languages, Loading, LoadFailed, Password, Problem, Screen } from '../ui.jsx'

// Opened from the one-time link a developer sends to someone who forgot their password.
export default function NewPassword() {
  const { t, signOut } = useApp()
  const [, go] = useLocation()
  const [token] = useState(() => location.hash.slice(1))
  const [password, setPassword] = useState('')
  const [dead, setDead] = useState(!token)
  const link = useLoad(async () => (token ? (await ask(supabase.rpc('read_password_link', { p_token: token })))[0] ?? null : null), [token])
  const person = link.data

  const save = useAction(async () => {
    if (!passwordFits(password)) return save.setProblem(t('needPassword'))
    if (!await ask(supabase.rpc('use_password_link', { p_token: token, p_password: password }))) return setDead(true)
    // The new password is saved now. If signing in fails, the sign-in screen is where they need to be.
    await signOut()
    await supabase.auth.signInWithPassword({ email: person.email, password })
    go('/', { replace: true })
  })

  return (
    <Screen scene="join">
      <header className="sky low" style={{ paddingTop: 'calc(var(--top) + 40px)', paddingInline: 24 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ maxWidth: 230 }}>{t('newPasswordTitle')}</h1>
      </header>
      {dead || person === null ? <main className="sheet" style={{ paddingTop: 26 }}><h2>{t('passwordDeadTitle')}</h2><p>{t('passwordDead')}</p></main>
        : !person ? <main className="sheet">{link.error ? <LoadFailed again={link.reload} /> : <Loading />}</main>
          : (
            <form className="sheet" style={{ paddingTop: 26 }} noValidate onSubmit={(e) => { e.preventDefault(); save.run() }}>
              <p style={{ overflowWrap: 'anywhere' }}>{t('newPasswordFor', { name: person.name, email: person.email })}</p>
              {/* Lets the phone save the new password under the right email. */}
              <input type="email" className="hidden" value={person.email} readOnly autoComplete="username" tabIndex={-1} aria-hidden="true" />
              <Password label={t('newPassword')} hint={t('passwordHint')} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              <Problem>{save.problem}</Problem>
              <button className="button main push" disabled={save.busy}>{t('savePassword')}</button>
            </form>
          )}
    </Screen>
  )
}
