import { useState } from 'react'
import { Link } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { inLang } from '../lib/cells.js'
import { CONSENT_VERSION } from '../lib/consent.js'
import { whatsApp } from '../lib/events.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLinkToken } from '../lib/useLinkToken.js'
import { useLoad } from '../lib/useLoad.js'
import { Field, Icon, Languages, Loading, LoadFailed, Problem, Screen } from '../ui.jsx'
import { Bring, Details } from './Event.jsx'
import { eventName } from './Events.jsx'

function Privacy() {
  const { t } = useApp()
  return <Link href="/privacy" style={{ textDecoration: 'underline', fontWeight: 600 }}>{t('privacyNotice')}</Link>
}

// What a parent opens from their link: what the event is, and yes or no. Or, if they have said yes already, only about photos.
export default function EventParent() {
  const { t, language } = useApp()
  const token = useLinkToken()
  const [name, setName] = useState('')
  const [answer, setAnswer] = useState(null)
  const [photos, setPhotos] = useState(false)
  const link = useLoad(async () => (token ? (await ask(supabase.rpc('read_event_link', { p_token: token })))[0] ?? null : null), [token])
  const [event, setEvent] = useState(null)
  if (link.data && !event) setEvent(link.data)
  const send = useAction(async (approve) => {
    if (!name.trim()) return send.setProblem(t('parentNeedName'))
    const worked = await ask(supabase.rpc('answer_event_link', { p_token: token, p_approve: approve, p_parent_name: name, p_consent_version: CONSENT_VERSION, ...(event.asks_photos && { p_photo_ok: photos }) }))
    setAnswer(worked ? (approve ? 'yes' : 'no') : 'dead')
  }, (error) => (error.code === '42501' ? t('parentSignedIn') : ''))
  const sendPhotos = useAction(async (p_ok) => {
    setAnswer(await ask(supabase.rpc('answer_photo_link', { p_token: token, p_ok })) ? 'photos' : 'dead')
  }, (error) => (error.code === '42501' ? t('parentSignedIn') : ''))
  const dead = answer === 'dead' || (!answer && link.data === null)
  const words = event && { name: event.child_name, event: eventName(event, language) }
  const contact = event?.contact_phone && <a className="button" href={whatsApp(event.contact_phone)} target="_blank" rel="noreferrer"><Icon name="chat" />{t('askPerson', { name: event.contact_name || t('campLeader') })}</a>
  return (
    <Screen scene="join">
      <header className="sky low">
        <div style={{ alignSelf: 'flex-end' }}><Languages /></div>
        <h1 style={{ maxWidth: 250, fontSize: 30 }}>Glow Gen</h1>
      </header>
      {/* Replaced whole when it changes: a browser that translates the page has moved the words inside. */}
      <main key={dead ? 'dead' : answer ? 'answered' : event ? 'form' : 'loading'} className="sheet" style={{ paddingTop: 26 }}>
        {dead ? <><h2>{t('parentDeadTitle')}</h2><p>{t('eventParentDead')}</p></>
          : answer === 'photos' ? <><h2>{t('photosParentThanks')}</h2><p className="muted">{t('eventParentAfter')}</p>{contact}</>
          : answer ? <><h2>{t(answer === 'yes' ? 'eventParentThanksYes' : 'eventParentThanksNo', words)}</h2>{answer === 'yes' && event.fee_sen && <p>{t('eventParentPay', words)}</p>}<p className="muted">{t('eventParentAfter')}</p>{contact}</>
            : link.error && !event ? <LoadFailed again={link.reload} />
              : !event ? <Loading />
                : event.photos_only ? <>
                  <div className="note"><span className="row"><Icon name="heart" size={24} /><span>{t('photosParentNote')}</span></span></div>
                  <h2>{t('photosParentTitle', words)}</h2>
                  <p>{t('photosParentGoes', words)}</p>
                  <p>{t('photosWhoSees')} <Privacy /></p>
                  {contact}
                  <Problem>{sendPhotos.problem}</Problem>
                  <button type="button" className="button push" disabled={sendPhotos.busy} onClick={() => sendPhotos.run(true)}>{t('photosSayYes')}</button>
                  <button type="button" className="button" disabled={sendPhotos.busy} onClick={() => sendPhotos.run(false)}>{t('photosSayNo')}</button>
                </>
                : <>
                  <div className="note"><span className="row"><Icon name="heart" size={24} /><span>{t('parentTitle')}</span></span></div>
                  <h2>{t('eventParentAsk', words)}</h2>
                  <Details event={event} />
                  {inLang(event, 'bring', language) && <section className="card"><strong>{t('whatToBring')}</strong><Bring event={event} /></section>}
                  {contact}
                  {event.asks_medical && <section className="card"><strong>{t('medicalTitle')}</strong><p>{t('eventParentMedical', words)}</p></section>}
                  {event.asks_photos && <label className="card tick photo-ask"><input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />
                    <span><strong>{t('eventParentPhotos', words)}</strong><br /><span className="muted">{t('eventParentPhotosHint', words)}{language === 'en' && ' '}{t('photosWhoSees')}</span></span></label>}
                  <p>{t('eventParentKeeps', words)} <Privacy /></p>
                  <Field label={t('parentName')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
                  <Problem>{send.problem}</Problem>
                  <button type="button" className="button main push" disabled={send.busy} onClick={() => send.run(true)}>{t('eventParentYes')}</button>
                  <button type="button" className="button" disabled={send.busy} onClick={() => send.run(false)}>{t('eventParentNo')}</button>
                </>}
      </main>
    </Screen>
  )
}
