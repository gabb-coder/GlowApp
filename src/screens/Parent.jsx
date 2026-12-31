import { useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { ourName } from '../lib/cells.js'
import { CONSENT_VERSION } from '../lib/consent.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLinkToken } from '../lib/useLinkToken.js'
import { useLoad } from '../lib/useLoad.js'
import { Field, Icon, Languages, Loading, LoadFailed, Problem, Screen } from '../ui.jsx'

export default function Parent() {
  const { t, language } = useApp()
  const token = useLinkToken()
  const [name, setName] = useState('')
  const [answer, setAnswer] = useState(null)
  const link = useLoad(async () => (token ? (await ask(supabase.rpc('read_parent_link', { p_token: token })))[0] ?? null : null), [token])
  const [child, setChild] = useState(null)
  if (link.data && !child) setChild(link.data)

  const send = useAction(async (approve) => {
    if (!name.trim()) return send.setProblem(t('parentNeedName'))
    const worked = await ask(supabase.rpc('answer_parent_link', {
      p_token: token, p_approve: approve, p_parent_name: name, p_consent_version: CONSENT_VERSION,
    }))
    setAnswer(worked ? (approve ? 'yes' : 'no') : 'dead')
    // The database refuses anyone with a Glow Gen account, so a leader or the teen cannot answer from their own.
  }, (error) => (error.code === '42501' ? t('parentSignedIn') : ''))

  const dead = answer === 'dead' || (!answer && link.data === null)
  const cell = child?.cell_name && t('cellName', { name: ourName({ name: child.cell_name, name_zh: child.cell_name_zh }, language) })
  return (
    <Screen scene="join">
      <header className="sky low">
        <div style={{ alignSelf: 'flex-end' }}><Languages /></div>
        <h1 style={{ maxWidth: 250, fontSize: 30 }}>Glow Gen</h1>
      </header>
      {/* Replaced whole when it changes: a browser that translates the page has moved the words inside. */}
      <main key={dead ? 'dead' : answer ? 'answered' : child ? 'form' : 'loading'} className="sheet" style={{ paddingTop: 26 }}>
        {dead ? <><h2>{t('parentDeadTitle')}</h2><p>{t('parentDead')}</p></>
          : answer ? <><h2>{t(answer === 'yes' ? 'parentThanksYes' : 'parentThanksNo', { name: child.child_name })}</h2>{answer === 'no' && <p>{t('parentRemove')}</p>}<p className="muted">{t('parentAfter')}</p></>
            : link.error && !child ? <LoadFailed again={link.reload} />
              : !child ? <Loading />
                : <>
                  <div className="note"><span className="row"><Icon name="heart" size={24} /><span>{t('parentTitle')}</span></span></div>
                  <h2>{cell ? t('parentAskCell', { name: child.child_name, cell }) : t('parentAsk', { name: child.child_name })}</h2>
                  {t('parentKeeps', { name: child.child_name }).split('\n').map((part) => <p key={part}>{part}</p>)}
                  <p><Link href="/privacy" style={{ textDecoration: 'underline', fontWeight: 600 }}>{t('privacyNotice')}</Link></p>
                  <Field label={t('parentName')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
                  <Problem>{send.problem}</Problem>
                  <button type="button" className="button main push" disabled={send.busy} onClick={() => send.run(true)}>{t('parentYes')}</button>
                  <button type="button" className="button" disabled={send.busy} onClick={() => send.run(false)}>{t('parentNo')}</button>
                </>}
      </main>
    </Screen>
  )
}
