import { useEffect, useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ask, noteGuess, supabase } from '../lib/supabase.js'
import { CONSENT_VERSION } from '../lib/consent.js'
import { passwordFits } from '../lib/password.js'
import { useAction } from '../lib/useAction.js'
import { Field, Languages, Loading, Password, Problem, Screen } from '../ui.jsx'
import { SheetForm } from './FormPage.jsx'
import { InstallOffer } from './Install.jsx'

const empty = { mode: 'join', step: 'form', code: '', year: '', name: '', email: '', password: '', agreed: false, saved: false }
// Kept while the app is open, so reading the privacy notice or being signed in part way loses nothing.
// Never written to the phone: it holds a password, and phones are shared.
let draft = empty
export const forgetForm = () => { draft = empty }
// For someone who already has an account. saved: they have just chosen a new password.
export const startAtSignIn = (email = '', saved = false) => { draft = { ...empty, mode: 'signIn', email, saved } }
const EMAIL = /^\S+@\S+\.\S+$/

async function signIn(who) {
  const { error } = await supabase.auth.signInWithPassword(who)
  if (error) throw error
}
async function signUp(who) {
  const make = async () => {
    const { data, error } = await supabase.auth.signUp(who)
    if (error?.code === 'user_already_exists') return false
    if (error) throw error
    // Only happens while "Confirm email" is on in Supabase. This app sends no emails, so it has to be off.
    if (!data.session) throw Object.assign(new Error('Confirm email is on'), { code: 'no_session' })
    return true
  }
  if (await make()) return
  // Perhaps someone mistyped this address, or began with it and never joined.
  await ask(supabase.rpc('free_unjoined_email', { p_email: who.email }))
  // Otherwise it may be their own account from a try that was cut off.
  if (!await make()) await signIn(who)
}

export default function Join() {
  const { t, language, session, reloadMe, signOut } = useApp()
  const [form, setSaved] = useState(draft)
  // Signing in takes this screen away and brings it back, so the draft is kept outside it.
  const setForm = (change) => { draft = { ...draft, ...change }; setSaved(draft) }
  // What to put right, and the box it is about. On a small phone the button and the box are not on the screen together.
  const [notice, setNotice] = useState(['', ''])
  const set = (key) => (e) => setForm({ [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  // Signed in, but this email has not joined yet.
  const signedIn = Boolean(session)
  const joining = signedIn || form.mode === 'join'

  useEffect(() => setNotice(['', '']), [language])
  const changeEmail = () => { setNotice(['', '']); submit.setProblem(''); setForm(empty); signOut() }

  const year = /^(19|20)\d\d$/.test(form.year) ? Number(form.year) : null

  const missing = () => {
    if (joining) {
      if (!form.code.trim()) return [t('needCode'), 'code']
      if (!year || year > new Date().getFullYear()) return [t('needYear'), 'year']
      if (!form.name.trim()) return [t('needName'), 'name']
    }
    if (!signedIn && !EMAIL.test(form.email.trim())) return [t('needEmail'), 'email']
    if (!signedIn && joining && !passwordFits(form.password)) return [t('needPassword'), 'password']
    if (!signedIn && !form.password) return [t('needYourPassword'), 'password']
    if (joining && !form.agreed) return [t('needConsent'), 'agreed']
    return null
  }

  const finish = async () => {
    const answer = !await noteGuess('invite', form.code) ? 'too_many_tries' : await ask(supabase.rpc('join_with_invite', {
      p_code: form.code, p_name: form.name, p_birth_year: year, p_language: language,
      p_consent_version: CONSENT_VERSION,
    }))
    if (answer === 'bad_code' || answer === 'too_many_tries') {
      setForm({ mode: 'join', step: 'form' })
      return setNotice([t(answer === 'bad_code' ? 'badCode' : 'tooManyTries'), 'code'])
    }
    if (await reloadMe() === false) throw new Error('offline')
  }

  const explain = (error) => {
    if (error.status === 429) return t('tooManySignIns')
    if (error.code === 'invalid_credentials') return t(joining ? 'emailTaken' : 'wrongPassword')
    if (error.code === 'weak_password') return t('needPassword')
    if (error.code === 'email_address_invalid' || (error.code === 'validation_failed' && /email/i.test(error.message))) return t('needEmail')
    if (error.code === '22023') return t('needYear')
    return ''
  }
  const submit = useAction(async () => {
    setNotice(['', ''])
    const problem = missing()
    if (problem) return setNotice(problem)
    if (signedIn) return finish()
    setForm({ step: 'finish' })
    try {
      await (joining ? signUp : signIn)({ email: form.email.trim(), password: form.password })
      setForm({ password: '' })
    } catch (error) {
      setForm({ step: 'form' })
      throw error
    }
  }, explain)

  // Being signed in opens this screen again with the form still filled in. Finish joining from here.
  const justSignedIn = signedIn && form.step === 'finish'
  useEffect(() => {
    if (!justSignedIn) return
    const done = () => setForm({ step: 'form' })
    if (form.mode === 'join' && !missing()) submit.run().finally(done)
    else done()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justSignedIn])
  useEffect(() => {
    if (!notice[1] || justSignedIn) return
    const box = document.querySelector(`.sheet [name="${notice[1]}"]`)
    box?.focus({ preventScroll: true })
    box?.scrollIntoView({ block: 'center' })
  }, [notice, justSignedIn])
  if (justSignedIn) return <Screen scene="join"><header className="sky low" /><main className="sheet"><Loading /></main></Screen>

  const [words, at] = notice
  const wrong = (key) => ({ name: key, ...(at === key && { 'aria-invalid': true, 'aria-describedby': 'wrong' }) })
  const about = (...keys) => keys.includes(at) && <Problem id="wrong">{words}</Problem>

  const cta = submit.busy ? t(joining ? 'joining' : 'signingIn') : t(joining ? 'createAccount' : 'signIn')
  return (
    <Screen scene="join">
      {/* Replaced whole when it changes: a browser that translates the page has moved the words inside. */}
      <header key={joining ? 'join' : 'signIn'} className="sky low lower" style={{ gap: 6 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ fontSize: 38, lineHeight: 1.08, maxWidth: 230 }}>{joining ? <>{t('joinTitle1')}{' '}<br />{t('joinTitle2')}</> : t('signInTitle')}</h1>
        <span className="sub beside">{t(joining ? 'joinHint' : 'signInHint')}</span>
      </header>
      <SheetForm key={joining ? 'joining' : 'signingIn'} style={{ paddingTop: 22 }} noValidate
        onSubmit={(e) => { e.preventDefault(); submit.run() }}>
        <InstallOffer joining />
        {signedIn && !words && !submit.problem && <p className="note">{t('notJoined')}</p>}
        {!joining && form.saved && !words && !submit.problem && <p className="note">{t('passwordSaved')}</p>}
        {joining && <>
          <div className="two code">
            <Field label={t('inviteCode')} value={form.code} onChange={set('code')} {...wrong('code')} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck="false" maxLength={40} />
            <Field label={t('yearOfBirth')} value={form.year} onChange={set('year')} {...wrong('year')} inputMode="numeric" maxLength={4} autoComplete="bday-year" />
          </div>
          {about('code', 'year')}
          <Field label={t('name')} value={form.name} onChange={set('name')} {...wrong('name')} autoComplete="name" maxLength={80} />
          {about('name')}
        </>}
        {signedIn
          ? <p className="between small"><span className="muted" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{session.user.email}</span><button type="button" className="link" style={{ flex: 'none' }} onClick={changeEmail}>{t('otherEmail')}</button></p>
          : <Field label={t('email')} type="email" value={form.email} onChange={set('email')} {...wrong('email')} placeholder="you@example.com" autoComplete="username" autoCapitalize="none" />}
        {about('email')}
        {!signedIn && <Password key={form.mode} label={t('password')} hint={joining ? t('passwordHint') : undefined} value={form.password} onChange={set('password')}
          {...wrong('password')} autoComplete={joining ? 'new-password' : 'current-password'} />}
        {about('password')}
        {joining && (
          <label className="tick">
            <input type="checkbox" checked={form.agreed} onChange={set('agreed')} {...wrong('agreed')} />
            <span>{t('consent')} <Link href="/privacy">{t('privacyNotice')}</Link></span>
          </label>
        )}
        {about('agreed')}
        <Problem>{submit.problem}</Problem>
        <button className="button main push" disabled={submit.busy}>{cta}</button>
        {!signedIn && (
          <button type="button" className="link" onClick={() => { setNotice(['', '']); submit.setProblem(''); setForm({ mode: joining ? 'signIn' : 'join', password: '' }) }}>
            {t(joining ? 'alreadyJoined' : 'newHere')}
          </button>
        )}
      </SheetForm>
    </Screen>
  )
}
