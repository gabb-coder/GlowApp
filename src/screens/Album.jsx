import { useEffect, useRef, useState } from 'react'
import { Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { addPhoto, clearLoose, deletePhoto, useLinks } from '../lib/album.js'
import { begun, hasPlace, parentSays, useEvent } from '../lib/events.js'
import { ask, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Icon, Loading, LoadFailed, Problem, showMore } from '../ui.jsx'
import { eventName } from './Events.jsx'
import { FormPage, useUnsaved } from './FormPage.jsx'
import { Row } from './Worship.jsx'

const FIRST = 24
// Whoever had a place, with a parent's yes where one was needed. The database decides it the same way.
const sees = (event, me) => me.on('camp_album') && event.opened_at && event.signup_until && begun(event)
  && (me.leadsCamp || (hasPlace(event.mine) && ['none', 'approved'].includes(parentSays(event))))
const adds = (event, me) => me.leadsCamp && !event.cancelled_at && Date.parse(event.ends_at) > Date.now() - 60 * 864e5

export function AlbumRow({ event }) {
  const { t, me } = useApp()
  return sees(event, me) ? <Row to={`/events/${event.id}/album`} title={t('photosTitle')} hint={t('photosHint')} /> : null
}

// An adult answers here. For anyone younger only their parent does, on the parent's page.
export function PhotosOfYou({ event, reload }) {
  const { t, me } = useApp()
  const answer = useAction(async (p_ok) => {
    await ask(supabase.rpc('set_photo_ok', { p_event: event.id, p_ok }))
    await reload()
  })
  if (!me.on('camp_album') || !event.opened_at) return null
  const { photo_ok } = event.mine
  if (event.minor) return <section className="card"><strong>{t('photosOfYou')}</strong><span className="muted">{t(photo_ok ? 'photosParentYes' : parentSays(event) === 'waiting' ? 'photosParentAsked' : 'photosParentNo')}</span></section>
  const button = (yes, words) => <button type="button" className={`button ${photo_ok === yes ? (yes ? 'on-yes' : 'on-no') : ''}`} aria-pressed={photo_ok === yes} disabled={answer.busy} onClick={() => answer.run(yes)}>{t(words)}</button>
  return (
    <section className="card" aria-labelledby="photos-of-you"><strong id="photos-of-you">{t('photosOfYou')}</strong>
      <span className="muted">{t('photosAsk')}</span>
      <div className="two">{button(true, 'photosSayYes')}{button(false, 'photosSayNo')}</div>
      {photo_ok === false && begun(event) && <span className="muted small">{t('photosInOne')}</span>}
      <Problem>{answer.problem}</Problem>
    </section>
  )
}

export default function Album({ id }) {
  const { t, language, me } = useApp()
  const { data: event, ...rest } = useEvent(id, me)
  const album = useLoad(async () => {
    const photos = await ask(supabase.from('camp_photos').select('id, event_id, added_at, hidden_at').eq('event_id', id).order('added_at').order('id'))
    if (me.leadsCamp) clearLoose({ id }, photos)
    return photos
  }, [id, me.leadsCamp])
  const [shown, setShown] = useState(FIRST)
  const [open, setOpen] = useState(null)
  const [adding, setAdding] = useState(false)
  const down = album.data?.filter((p) => p.hidden_at) ?? []
  const up = album.data?.filter((p) => !p.hidden_at) ?? []
  const links = useLinks([...down, ...up.slice(0, shown)])
  if (event === null || (event && !sees(event, me))) return <Redirect to={event ? `/events/${id}` : '/'} replace />
  const { link, failed } = links
  const error = rest.error ?? album.error
  const grid = (list) => list.map((p, i) => (
    <button key={p.id} type="button" aria-label={t('albumPhoto', { n: i + 1, total: p.hidden_at ? down.length : up.length })} onClick={() => setOpen(p.id)}>
      {link(p) && <img src={link(p)} alt="" loading="lazy" onError={() => failed(p)} />}</button>
  ))
  return (
    <FormPage title={t('photosTitle')} sub={event && eventName(event, language)} back={`/events/${id}`}>
      <main className="sheet" style={{ paddingTop: 22 }}>
        {!event || !album.data ? error ? <LoadFailed again={() => { rest.reload(); album.reload() }} /> : <Loading /> : <>
          {error && <LoadFailed again={() => { rest.reload(); album.reload() }} />}
          <p className="muted">{t('albumKeep')}</p>
          {adds(event, me) ? <button type="button" className="button main" onClick={() => setAdding(true)}><Icon name="plus" weight={2.3} />{t('albumAdd')}</button>
            : me.leadsCamp && !event.cancelled_at && <p className="muted small">{t('albumClosed')}</p>}
          {down.length > 0 && <section className="rows" aria-labelledby="taken-down"><h2 id="taken-down">{t('albumDown')}</h2><p className="muted small">{t('albumDownHint')}</p><div className="album">{grid(down)}</div></section>}
          {up.length ? <section className="rows"><div className="album">{grid(up.slice(0, shown))}</div></section>
            : <section className="card"><strong>{t('albumEmpty')}</strong>{!me.leadsCamp && <span className="muted">{t('albumEmptyHint')}</span>}</section>}
          {up.length > shown && <button type="button" className="button" onClick={(e) => { const last = e.currentTarget.previousElementSibling.querySelector('.album').lastElementChild; showMore({ currentTarget: { previousElementSibling: last } }, () => setShown(shown + FIRST)) }}>{t('albumMore')}</button>}
          {adding && <Add event={event} reload={album.reload} onClose={() => setAdding(false)} />}
          {open && <Viewer key={open} photo={album.data.find((p) => p.id === open)} list={[...down, ...up]} count={up.length} links={links} reload={album.reload}
            onOpen={(p) => { setShown(Math.max(shown, up.indexOf(p) + 1)); setOpen(p.id) }} onClose={() => setOpen(null)} />}
        </>}
      </main>
    </FormPage>
  )
}

function Viewer({ photo, list, count, links: { link, failed, retry }, reload, onOpen, onClose }) {
  const { t, me } = useApp()
  const [asking, setAsking] = useState('')
  const act = useAction(async (what) => {
    if (what === 'photoDelete') await deletePhoto(photo)
    else await ask(supabase.rpc(what === 'photoBack' ? 'put_back_camp_photo' : 'take_down_camp_photo', { p_photo: photo.id }))
    onClose()
    await reload()
  }, (error) => (error.hint === 'enough' ? t('photoEnough') : ''))
  // Taken down by someone else while it was open.
  if (!photo) return <Dialog title={t('photosTitle')} onClose={onClose}><p>{t('photoNoOpen')}</p></Dialog>
  const url = link(photo)
  // Those taken down come first, and are counted on their own.
  const at = list.indexOf(photo)
  const hidden = list.length - count
  const place = photo.hidden_at ? { n: at + 1, total: hidden } : { n: at - hidden + 1, total: count }
  if (asking) {
    return (
      <Dialog key="ask" title={t(asking)} onClose={() => setAsking('')}>
        <p>{t(`${asking}Sure`)}</p>
        <Problem>{act.problem}</Problem>
        <button type="button" className="button coral" disabled={act.busy} onClick={() => act.run(asking)}>{t(asking)}</button>
      </Dialog>
    )
  }
  const to = (step, words) => <button type="button" className="button" disabled={!list[at + step]} onClick={() => onOpen(list[at + step])}>{t(words)}</button>
  return (
    <Dialog key="see" title={t(photo.hidden_at ? 'albumDown' : 'photosTitle')} onClose={onClose}>
      {url ? <img className="big-photo" src={url} alt={t('albumPhoto', place)} onError={() => failed(photo)} /> : url === null ? <><Problem>{t('photoNoOpen')}</Problem><button type="button" className="button" onClick={() => retry(photo)}>{t('tryAgain')}</button></> : <Loading />}
      <p className="muted small">{t('albumPhoto', place)}</p>
      <div className="two">{to(-1, 'photoBefore')}{to(1, 'photoAfter')}</div>
      <Problem>{act.problem}</Problem>
      {photo.hidden_at ? <button type="button" className="button" disabled={act.busy} onClick={() => act.run('photoBack')}>{t('photoBack')}</button>
        : <button type="button" className="button" onClick={() => setAsking('photoHide')}>{t('photoHide')}</button>}
      {me.leadsCamp && <button type="button" className="button coral" onClick={() => setAsking('photoDelete')}>{t('photoDelete')}</button>}
    </Dialog>
  )
}

// Who must not be in a photo comes first, then the photos.
function Add({ event, reload, onClose }) {
  const { t } = useApp()
  const input = useRef(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // Asked for again each time, so an answer given a moment ago counts.
  const { data: out, error, reload: again } = useLoad(async () => {
    const [people, answers] = await Promise.all([ask(supabase.rpc('event_people', { p_event: event.id })), ask(supabase.from('event_signups').select('person_id, photo_ok').eq('event_id', event.id))])
    return people.filter((p) => !answers.find((a) => a.person_id === p.id)?.photo_ok)
  }, [event.id])
  const [left, setLeft] = useState([])
  const [total, setTotal] = useState(0)
  const [bad, setBad] = useState(0)
  const add = useAction(async (items) => {
    let rest = items
    try {
      while (rest.length && here.current) {
        if (!await addPhoto(event, rest[0])) setBad((n) => n + 1)
        rest = rest.slice(1)
        setLeft(rest)
      }
    } finally { await reload() }
  }, (error) => (error.hint === 'full' ? t('albumFull') : ''))
  useUnsaved(left.length > 0)
  const choose = (files) => {
    const items = files.map((file) => ({ id: crypto.randomUUID(), file }))
    setBad(0); setTotal(items.length); setLeft(items)
    add.run(items)
  }
  const done = total > 0 && !left.length
  useEffect(() => { if (done && !bad) onClose() }, [done, bad])
  return (
    <Dialog title={t('albumAdd')} onClose={onClose}>
      {!out ? error ? <LoadFailed again={again} /> : <Loading /> : <>
        {out.length ? <><strong>{t('albumLeaveOut')}</strong><p>{t('albumLeaveOutHint')}</p><ul className="names">{out.map((p) => <li key={p.id}>{p.name}</li>)}</ul></> : <p>{t('albumAllYes')}</p>}
        {add.busy && left.length > 0 && <p role="status"><strong>{t('albumAdding', { n: total - left.length + 1, total })}</strong><br /><span className="muted small">{t('albumStay')}</span></p>}
        {bad > 0 && <p className="note" role="status">{t(bad === 1 ? 'albumBadOne' : 'albumBadSome', { n: bad })}</p>}
        <Problem>{add.problem}</Problem>
        {!add.busy && left.length > 0 && <button type="button" className="button yes" onClick={() => add.run(left)}>{t('albumRest', { n: left.length })}</button>}
        {!add.busy && !left.length && <button type="button" className="button main" onClick={() => input.current.click()}><Icon name="upload" size={22} weight={2.2} />{t('albumChoose')}</button>}
      </>}
      <input ref={input} type="file" hidden multiple accept="image/*" aria-label={t('albumChoose')} onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) choose(files) }} />
    </Dialog>
  )
}
