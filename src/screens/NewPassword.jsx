import { useState } from 'react'
import { useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { passwordFits } from '../lib/password.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLinkToken } from '../lib/useLinkToken.js'
import { useLoad } from '../lib/useLoad.js'
import { Languages, Loading, LoadFailed, Password, Problem, Screen } from '../ui.jsx'
import { startAtSignIn } from './Join.jsx'
import { SheetForm } from './FormPage.jsx'

// Opened from the one-time link a developer sends to someone who forgot their password.
export default function NewPassword() {
  const { t, signOut } = useApp()
  const [, go] = useLocation()
  const token = useLinkToken()
  const [password, setPassword] = useState('')
  const [dead, setDead] = useState(!token)
  const link = useLoad(async () => (token ? (await ask(supabase.rpc('read_password_link', { p_token: token })))[0] ?? null : null), [token])
  // Kept once read: the link is used up as soon as the password is saved, even if the reply is lost.
  const [person, setPerson] = useState(null)
  if (link.data && !person) setPerson(link.data)

  const save = useAction(async () => {
    if (!passwordFits(password)) return save.setProblem(t('needPassword'))
    const saved = await ask(supabase.rpc('use_password_link', { p_token: token, p_password: password }))
    // From here on, whoever was signed in on this phone must not be who they end up as.
    if (saved) await signOut()
    const { error } = await supabase.auth.signInWithPassword({ email: person.email, password })
    // A used-up link may only mean the reply to the last try was lost. If the password works, it was.
    if (error && !saved) {
      if (error.code !== 'invalid_credentials') throw error
      return setDead(true)
    }
    if (error) startAtSignIn(person.email, true)
    go('/', { replace: true })
  }, (error) => (error.status === 429 ? t('tooManySignIns') : ''))

  return (
    <Screen scene="join">
      <header className="sky low" style={{ paddingTop: 'calc(var(--top) + 40px)', paddingInline: 24 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ maxWidth: 170 }}>{t('newPasswordTitle')}</h1>
      </header>
      {dead || (!person && link.data === null) ? (
        <main className="sheet" style={{ paddingTop: 26 }}>
          <h2>{t('passwordDeadTitle')}</h2><p>{t('passwordDead')}</p>
          <button type="button" className="button push" onClick={() => { startAtSignIn(); go('/', { replace: true }) }}>{t('signIn')}</button>
        </main>
      )
        : !person ? <main className="sheet">{link.error ? <LoadFailed again={link.reload} /> : <Loading />}</main>
          : (
            <SheetForm style={{ paddingTop: 26 }} noValidate onSubmit={(e) => { e.preventDefault(); save.run() }}>
              <p style={{ overflowWrap: 'anywhere' }}>{t('newPasswordFor', { name: person.name, email: person.email })}</p>
              {/* Lets the phone save the new password under the right email. */}
              <input type="email" className="hidden" value={person.email} readOnly autoComplete="username" tabIndex={-1} aria-hidden="true" />
              <Password label={t('newPassword')} hint={t('passwordHint')} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              <Problem>{save.problem}</Problem>
              <button className="button main push" disabled={save.busy}>{t('savePassword')}</button>
            </SheetForm>
          )}
    </Screen>
  )
}
