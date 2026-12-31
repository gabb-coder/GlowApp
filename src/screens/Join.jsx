import { useEffect, useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ask, noteGuess, supabase } from '../lib/supabase.js'
import { mayBeUnder18 } from '../lib/dates.js'
import { CONSENT_VERSION } from '../lib/consent.js'
import { passwordFits } from '../lib/password.js'
import { useAction } from '../lib/useAction.js'
import { Field, Icon, Languages, Loading, Password, Problem, Screen } from '../ui.jsx'
import { SheetForm } from './FormPage.jsx'

const empty = { mode: 'join', step: 'form', code: '', year: '', name: '', email: '', password: '', phone: '', agreed: false, saved: false }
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
  const [notice, setNotice] = useState('')
  const set = (key) => (e) => setForm({ [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  // Signed in, but this email has not joined yet.
  const signedIn = Boolean(session)
  const joining = signedIn || form.mode === 'join'

  useEffect(() => setNotice(''), [language])
  const changeEmail = () => { setNotice(''); submit.setProblem(''); setForm(empty); signOut() }

  const year = /^(19|20)\d\d$/.test(form.year) ? Number(form.year) : null
  const under18 = year !== null && mayBeUnder18(year)
  const turnsEighteen = under18 && !mayBeUnder18(year - 1)

  const missing = () => {
    if (joining) {
      if (!form.code.trim()) return t('needCode')
      if (!year || year > new Date().getFullYear()) return t('needYear')
      if (!form.name.trim()) return t('needName')
    }
    if (!signedIn && !EMAIL.test(form.email.trim())) return t('needEmail')
    if (!signedIn && joining && !passwordFits(form.password)) return t('needPassword')
    if (!signedIn && !form.password) return t('needYourPassword')
    if (joining && under18 && form.phone.replace(/\D/g, '').length < 9) return t('needPhone')
    if (joining && !form.agreed) return t('needConsent')
    return ''
  }

  const finish = async () => {
    const answer = !await noteGuess('invite', form.code) ? 'too_many_tries' : await ask(supabase.rpc('join_with_invite', {
      p_code: form.code, p_name: form.name, p_birth_year: year, p_language: language,
      p_consent_version: CONSENT_VERSION, p_parent_phone: under18 ? form.phone : null,
    }))
    if (answer === 'bad_code' || answer === 'too_many_tries') {
      setForm({ mode: 'join', step: 'form' })
      return setNotice(t(answer === 'bad_code' ? 'badCode' : 'tooManyTries'))
    }
    if (await reloadMe() === false) throw new Error('offline')
  }

  const explain = (error) => {
    if (error.status === 429) return t('tooManySignIns')
    if (error.code === 'invalid_credentials') return t(joining ? 'emailTaken' : 'wrongPassword')
    if (error.code === 'weak_password') return t('needPassword')
    if (error.code === 'email_address_invalid' || (error.code === 'validation_failed' && /email/i.test(error.message))) return t('needEmail')
    if (error.code === '22023' && /phone/.test(error.message)) return t('needPhone')
    if (error.code === '22023') return t('needYear')
    return ''
  }
  const submit = useAction(async () => {
    setNotice('')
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
  if (justSignedIn) return <Screen scene="join"><header className="sky low" /><main className="sheet"><Loading /></main></Screen>

  const cta = submit.busy ? t(joining ? 'joining' : 'signingIn') : !joining ? t('signIn') : under18 ? t('askParent') : t('createAccount')
  return (
    <Screen scene="join">
      {/* Replaced whole when it changes: a browser that translates the page has moved the words inside. */}
      <header key={joining ? 'join' : 'signIn'} className="sky low" style={{ paddingTop: 'calc(var(--top) + 40px)', paddingInline: 24, gap: 6 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ fontSize: 38, lineHeight: 1.08, maxWidth: 230 }}>{joining ? <>{t('joinTitle1')}{' '}<br />{t('joinTitle2')}</> : t('signInTitle')}</h1>
        <span className="sub" style={{ maxWidth: 170 }}>{t(joining ? 'joinHint' : 'signInHint')}</span>
      </header>
      <SheetForm key={joining ? 'joining' : 'signingIn'} style={{ paddingTop: 22 }} noValidate
        onSubmit={(e) => { e.preventDefault(); submit.run() }}>
        {signedIn && !notice && !submit.problem && <p className="note">{t('notJoined')}</p>}
        {!joining && form.saved && !notice && !submit.problem && <p className="note">{t('passwordSaved')}</p>}
        {joining && <>
          <div className="two code">
            <Field label={t('inviteCode')} value={form.code} onChange={set('code')} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck="false" maxLength={40} />
            <Field label={t('yearOfBirth')} value={form.year} onChange={set('year')} inputMode="numeric" maxLength={4} autoComplete="bday-year" />
          </div>
          <Field label={t('name')} value={form.name} onChange={set('name')} autoComplete="name" maxLength={80} />
        </>}
        {signedIn
          ? <p className="between small"><span className="muted" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{session.user.email}</span><button type="button" className="link" style={{ flex: 'none' }} onClick={changeEmail}>{t('otherEmail')}</button></p>
          : <Field label={t('email')} type="email" value={form.email} onChange={set('email')} placeholder="you@example.com" autoComplete="username" autoCapitalize="none" />}
        {!signedIn && <Password key={form.mode} label={t('password')} hint={joining ? t('passwordHint') : undefined} value={form.password} onChange={set('password')}
          autoComplete={joining ? 'new-password' : 'current-password'} />}
        {joining && under18 && (
          <div className="note">
            <span className="row"><Icon name="heart" size={24} /><span>{t(turnsEighteen ? 'under18Maybe' : 'under18')}</span></span>
            <Field label={t('parentPhone')} type="tel" value={form.phone} onChange={set('phone')} placeholder="01X-XXX XXXX" autoComplete="off" />
          </div>
        )}
        {joining && (
          <label className="tick">
            <input type="checkbox" checked={form.agreed} onChange={set('agreed')} />
            <span>{t('consent')} <Link href="/privacy">{t('privacyNotice')}</Link></span>
          </label>
        )}
        <Problem>{notice || submit.problem}</Problem>
        <button className="button main push" disabled={submit.busy}>{cta}</button>
        {!signedIn && (
          <button type="button" className="link" onClick={() => { setNotice(''); submit.setProblem(''); setForm({ mode: joining ? 'signIn' : 'join', password: '' }) }}>
            {t(joining ? 'alreadyJoined' : 'newHere')}
          </button>
        )}
      </SheetForm>
    </Screen>
  )
}
