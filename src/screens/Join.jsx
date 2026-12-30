import { useEffect, useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ask, supabase } from '../lib/supabase.js'
import { mayBeUnder18 } from '../lib/dates.js'
import { CONSENT_VERSION } from '../lib/consent.js'
import { useAction } from '../lib/useAction.js'
import { Field, Icon, Languages, Loading, Problem, Screen } from '../ui.jsx'

// Kept on this phone until they have joined: opening the email app can close this one.
const KEY = 'glow.joining'
const HOUR = 36e5 // as long as the emailed code works
const MINUTE = 6e4 // before another email can be sent
let here = false // this screen has been open since the app was, so coming back from the privacy notice keeps the tick
export const forgetForm = () => localStorage.removeItem(KEY)
const empty = { mode: 'join', step: 'form', code: '', year: '', name: '', email: '', phone: '', agreed: false, sentTo: '', sentAt: 0 }
// On a shared phone the next person must not find someone else's details, or their tick.
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (saved && Date.now() - saved.at < HOUR) return { ...empty, ...saved, agreed: (here || saved.step === 'code') && saved.agreed }
  } catch { /* unreadable, so start again */ }
  forgetForm()
  return empty
}
const EMAIL = /^\S+@\S+\.\S+$/

export default function Join() {
  const { t, language, session, reloadMe, signOut } = useApp()
  const [form, setSaved] = useState(load)
  const setForm = (change) => setSaved((old) => ({ ...(typeof change === 'function' ? change(old) : change), at: Date.now() }))
  const [notice, setNotice] = useState('')
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  // Signed in, but this email has not joined yet.
  const signedIn = Boolean(session)
  const joining = signedIn || form.mode === 'join'

  useEffect(() => { if (form.at) localStorage.setItem(KEY, JSON.stringify(form)) }, [form])
  useEffect(() => { here = true }, [])
  useEffect(() => setNotice(''), [language])
  const changeEmail = () => { setNotice(''); submit.setProblem(''); setSaved(empty); forgetForm(); signOut() }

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
    if (joining && under18 && form.phone.replace(/\D/g, '').length < 9) return t('needPhone')
    if (joining && !form.agreed) return t('needConsent')
    return ''
  }

  const finish = async () => {
    const answer = await ask(supabase.rpc('join_with_invite', {
      p_code: form.code, p_name: form.name, p_birth_year: year, p_language: language,
      p_consent_version: CONSENT_VERSION, p_parent_phone: under18 ? form.phone : null,
    }))
    if (answer === 'bad_code' || answer === 'too_many_tries') {
      setForm((old) => ({ ...old, mode: 'join', step: 'form' }))
      return setNotice(t(answer === 'bad_code' ? 'badCode' : 'tooManyTries'))
    }
    if (await reloadMe() === false) throw new Error('offline')
  }

  const explain = (error) => {
    if (error.code === 'over_email_send_rate_limit' || error.status === 429) return t('tooManyEmails')
    if (error.code === '22023' && /phone/.test(error.message)) return t('needPhone')
    if (error.code === '22023') return t('needYear')
    return ''
  }
  const submit = useAction(async () => {
    setNotice('')
    const problem = missing()
    if (problem) return setNotice(problem)
    if (signedIn) return finish()
    // Back from the code screen with the same email: the code already sent still works.
    const email = form.email.trim()
    if (form.sentTo === email && Date.now() - form.sentAt < MINUTE) return setForm((old) => ({ ...old, step: 'code' }))
    await ask(supabase.auth.signInWithOtp({ email }))
    setForm((old) => ({ ...old, step: 'code', sentTo: email, sentAt: Date.now() }))
  }, explain)

  // Typing the emailed code signs them in, which opens this screen again with the form
  // still filled in. Finish joining from here, so it also works if the app was closed in between.
  const justSignedIn = signedIn && form.step === 'code'
  useEffect(() => {
    if (!justSignedIn) return
    const done = () => setForm((old) => ({ ...old, step: 'form' }))
    if (form.mode === 'join' && !missing()) submit.run().finally(done)
    else done()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justSignedIn])
  if (justSignedIn) return <Screen scene="join"><header className="sky low" /><main className="sheet"><Loading /></main></Screen>

  if (form.step === 'code') {
    return <Code email={form.email.trim()} sentAt={form.sentAt} explain={explain}
      resent={() => setForm((old) => ({ ...old, sentAt: Date.now() }))} restart={() => setForm({ ...form, step: 'form' })} />
  }

  const cta = submit.busy ? t('sending') : !joining ? t('sendCode') : under18 ? t('askParent') : t('createAccount')
  return (
    <Screen scene="join">
      <header className="sky low" style={{ paddingTop: 'calc(var(--top) + 40px)', paddingInline: 24, gap: 6 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ fontSize: 38, lineHeight: 1.08, maxWidth: 230 }}>{joining ? <>{t('joinTitle1')}<br />{t('joinTitle2')}</> : t('signInTitle')}</h1>
        <span className="sub" style={{ maxWidth: 170 }}>{t(joining ? 'joinHint' : 'signInHint')}</span>
      </header>
      <form className="sheet" style={{ paddingTop: 22 }} noValidate
        onSubmit={(e) => { e.preventDefault(); submit.run() }}>
        {signedIn && !notice && !submit.problem && <p className="note">{t('notJoined')}</p>}
        {joining && <>
          <div className="two code">
            <Field label={t('inviteCode')} value={form.code} onChange={set('code')} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck="false" maxLength={40} />
            <Field label={t('yearOfBirth')} value={form.year} onChange={set('year')} inputMode="numeric" maxLength={4} autoComplete="bday-year" />
          </div>
          <Field label={t('name')} value={form.name} onChange={set('name')} autoComplete="name" maxLength={80} />
        </>}
        {signedIn
          ? <p className="between small"><span className="muted">{session.user.email}</span><button type="button" className="link" onClick={changeEmail}>{t('otherEmail')}</button></p>
          : <Field label={t('email')} type="email" value={form.email} onChange={set('email')} placeholder="you@example.com" autoComplete="email" autoCapitalize="none" />}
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
          <button type="button" className="link" onClick={() => { setNotice(''); setForm({ ...form, mode: joining ? 'signIn' : 'join' }) }}>
            {t(joining ? 'alreadyJoined' : 'newHere')}
          </button>
        )}
      </form>
    </Screen>
  )
}

function Code({ email, sentAt, resent, restart, explain }) {
  const { t } = useApp()
  const [code, setCode] = useState('')
  const [wait, setWait] = useState(() => Math.max(0, Math.ceil((sentAt + MINUTE - Date.now()) / 1000)))
  const waiting = wait > 0
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setWait((n) => n - 1), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  const check = useAction(async () => {
    const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' })
    if (error) throw error
  }, (error) => (error.code === 'otp_expired' || error.status === 403 ? t('codeWrong') : explain(error)))
  const again = useAction(async () => {
    await ask(supabase.auth.signInWithOtp({ email }))
    setCode('')
    setWait(60)
    resent()
  }, explain)

  return (
    <Screen scene="join">
      <header className="sky low" style={{ paddingTop: 'calc(var(--top) + 40px)', paddingInline: 24 }}>
        <div className="corner"><Languages /></div>
        <h1 style={{ maxWidth: 220 }}>{t('codeTitle')}</h1>
      </header>
      <form className="sheet" style={{ paddingTop: 26 }}
        onSubmit={(e) => { e.preventDefault(); check.run() }}>
        <p style={{ overflowWrap: 'anywhere' }}>{t('codeHint', { email })}</p>
        <Field label={t('codeLabel')} className="code-input" value={code} autoFocus inputMode="numeric" autoComplete="one-time-code"
          maxLength={8} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <Problem>{check.problem || again.problem}</Problem>
        <button className="button main" disabled={check.busy || code.length < 8}>{t('codeGo')}</button>
        <button type="button" className="link" disabled={waiting || again.busy} onClick={again.run}>
          {waiting ? t('codeAgainIn', { n: wait }) : t('codeAgain')}
        </button>
        <button type="button" className="link" onClick={restart}>{t('otherEmail')}</button>
      </form>
    </Screen>
  )
}
