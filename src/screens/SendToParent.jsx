import { useState } from 'react'
import { useApp } from '../lib/app.jsx'
import { dayMonth, inputDate } from '../lib/dates.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { Face, Field, Icon, Problem } from '../ui.jsx'

// Makes the one-time link, then opens WhatsApp with the message to the parent ready to send.
// made: when the last link was made, and whether it still works.
export function SendToParent({ person, approval, made, reload, plain }) {
  const { t, me } = useApp()
  const [link, setLink] = useState('')
  const [phone, setPhone] = useState(null)
  const make = useAction(async () => {
    const token = await ask(supabase.rpc('create_parent_link', { p_person: person.id }))
    // After the # so the key in the link is never sent to the web host or its logs.
    setLink(`${location.origin}/parent#${token}`)
    await reload()
  })
  const save = useAction(async () => {
    await ask(supabase.rpc('change_parent_phone', { p_person: person.id, p_phone: phone }))
    setPhone(null)
    setLink('')
    await reload()
  }, (error) => (error.code === '22023' ? t('badPhone') : ''))
  if (!approval) return null

  const saidNo = approval.answer === 'declined'
  const locked = saidNo && !me.isDeveloper
  const message = t('parentMessage', { name: person.name, link })
  return (
    <div className="rows">
      <div className="person">{!plain && <Face person={person} size={40} />}
        <span>{!plain && <strong>{person.name}</strong>}<small>{approval.parent_phone}</small></span></div>
      {saidNo && <p className="small" style={{ color: 'var(--coral-ink)', fontWeight: 600 }}>{t(locked ? 'parentSaidNoLeader' : 'parentSaidNo')}</p>}
      {phone === null ? !locked && <>
        {link ? <>
          <p className="muted small">{t('linkReady', { name: person.name })}</p>
          <a className="button green" target="_blank" rel="noreferrer"
            href={`https://wa.me/${approval.parent_phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`}><Icon name="chat" />{t('openWhatsApp')}</a>
        </> : <>
          {!saidNo && <LinkMade made={made} />}
          <button type="button" className={`button ${made?.works ? '' : 'yes'}`} disabled={make.busy} onClick={make.run}>{t(saidNo ? 'askAgain' : made?.works ? 'newLink' : 'sendToParent')}</button>
          <p className="muted small">{t('newLinkHint')}</p>
        </>}
        <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setPhone(approval.parent_phone)}>{t('changePhone')}</button>
      </> : (
        <form className="rows" onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <Field label={t('parentPhone')} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="two">
            <button type="button" className="button" onClick={() => setPhone(null)}>{t('cancel')}</button>
            <button className="button yes" disabled={save.busy}>{t('save')}</button>
          </div>
        </form>
      )}
      <Problem>{make.problem || save.problem}</Problem>
    </div>
  )
}

export function LinkMade({ made }) {
  const { t, language } = useApp()
  if (!made) return null
  return <p className="small" style={{ fontWeight: 600 }}>{made.works ? t('linkMade', { date: dayMonth(inputDate(made.made_at), language) }) : t('linkOver')}</p>
}
