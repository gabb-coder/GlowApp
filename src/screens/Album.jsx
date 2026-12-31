import { useEffect, useRef, useState } from 'react'
import { Redirect } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { addPhoto, clearLoose, deletePhoto, useNear, usePicture } from '../lib/album.js'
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
// Until 60 days after the end.
export const takesPhotos = (event) => !event.cancelled_at && Date.parse(event.ends_at) > Date.now() - 60 * 864e5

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
  // The list some pictures of could not be opened. Reading it again tries them again.
  const [broken, setBroken] = useState(null)
  const down = album.data?.filter((p) => p.hidden_at) ?? []
  const up = album.data?.filter((p) => !p.hidden_at) ?? []
  if (event === null || (event && !sees(event, me))) return <Redirect to={event ? `/events/${id}` : '/'} replace />
  const error = rest.error ?? album.error
  const grid = (list) => list.map((p, i) => <Tile key={p.id} photo={p} label={t('albumPhoto', { n: i + 1, total: p.hidden_at ? down.length : up.length })} list={album.data} onFail={setBroken} onOpen={() => setOpen(p.id)} />)
  return (
    <FormPage title={t('photosTitle')} sub={event && eventName(event, language)} back={`/events/${id}`} roomy>
      <main className="sheet" style={{ paddingTop: 22 }}>
        {!event || !album.data ? error ? <LoadFailed again={() => { rest.reload(); album.reload() }} /> : <Loading /> : <>
          {(error || broken === album.data) && <LoadFailed again={() => { rest.reload(); album.reload() }} />}
          <p className="muted">{t('albumKeep')}</p>
          {me.leadsCamp && takesPhotos(event) ? <button type="button" className="button main" onClick={() => setAdding(true)}><Icon name="plus" weight={2.3} />{t('albumAdd')}</button>
            : me.leadsCamp && !event.cancelled_at && <p className="muted small">{t('albumClosed')}</p>}
          {down.length > 0 && <section className="rows" aria-labelledby="taken-down"><h2 id="taken-down">{t('albumDown')}</h2><p className="muted small">{t('albumDownHint')}</p><div className="album">{grid(down)}</div></section>}
          {up.length ? <section className="rows"><div className="album">{grid(up.slice(0, shown))}</div></section>
            : <section className="card"><strong>{t('albumEmpty')}</strong>{!me.leadsCamp && <span className="muted">{t('albumEmptyHint')}</span>}</section>}
          {up.length > shown && <button type="button" className="button" onClick={(e) => { const last = e.currentTarget.previousElementSibling.querySelector('.album').lastElementChild; showMore({ currentTarget: { previousElementSibling: last } }, () => setShown(shown + FIRST)) }}>{t('albumMore')}</button>}
          {adding && <Add event={event} reload={album.reload} onClose={() => setAdding(false)} />}
          {open && <Viewer key={open} photo={album.data.find((p) => p.id === open)} list={[...down, ...up]} count={up.length} reload={album.reload}
            onOpen={(p) => { setShown(Math.max(shown, up.indexOf(p) + 1)); setOpen(p.id) }} onClose={() => setOpen(null)} />}
        </>}
      </main>
    </FormPage>
  )
}

// Those off the screen are let go again, because a whole album would fill the phone's memory.
function Tile({ photo, label, list, onOpen, onFail }) {
  const box = useRef(null)
  const { src, failed } = usePicture(photo, useNear(box), list)
  useEffect(() => { if (src === null) onFail(list) }, [src, list, onFail])
  return <button ref={box} type="button" aria-label={label} onClick={onOpen}>{src && <img src={src} alt="" onError={failed} />}</button>
}

function Big({ photo, alt }) {
  const { t } = useApp()
  const { src, failed, retry } = usePicture(photo)
  if (src) return <img className="big-photo" src={src} alt={alt} onError={failed} />
  return src === null ? <><Problem>{t('photoNoOpen')}</Problem><button type="button" className="button" onClick={retry}>{t('tryAgain')}</button></> : <Loading />
}

function Viewer({ photo, list, count, reload, onOpen, onClose }) {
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
      <Big photo={photo} alt={t('albumPhoto', place)} />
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
  const [asking, setAsking] = useState(false)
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
  // It goes on adding while it asks.
  if (asking && left.length > 0) {
    return (
      <Dialog key="ask" title={t('albumStop')} onClose={() => setAsking(false)}>
        <p>{t('albumStopSure', { n: left.length })}</p>
        <button type="button" className="button coral" onClick={onClose}>{t('albumStop')}</button>
      </Dialog>
    )
  }
  return (
    <Dialog key="add" title={t('albumAdd')} onClose={() => (left.length ? setAsking(true) : onClose())}>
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
