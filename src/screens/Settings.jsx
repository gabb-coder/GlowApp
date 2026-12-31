import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { useApp } from '../lib/app.jsx'
import { passwordFits } from '../lib/password.js'
import { clearPhotos, cutPhoto, openPhoto, savePhoto } from '../lib/photos.js'
import { ask, noteGuess, supabase } from '../lib/supabase.js'
import { useAction } from '../lib/useAction.js'
import { useLoad } from '../lib/useLoad.js'
import { Dialog, Face, faceCount, Field, Icon, Languages, Password, Problem } from '../ui.jsx'
import { MyBirthday, myBirthday } from './Birthdays.jsx'
import { FormPage } from './FormPage.jsx'
import { Notices } from './Notices.jsx'

// Already opened from the home screen, so there is nothing to add.
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true

export default function Settings() {
  const { t, me, session, signOut } = useApp()
  // Opened from the menu beside a page, which may have been scrolled down.
  useLayoutEffect(() => { scrollTo(0, 0) }, [])
  const [, go] = useLocation()
  const [open, setOpen] = useState(null)
  // Only the one that asked: a slow save may answer after another has been opened.
  const close = (which) => () => setOpen((now) => (now === which ? null : now))
  // Switched off, the row stays for whoever still has one stored, so they can remove it.
  const birthdays = me.on('birthdays')
  const kept = useLoad(async () => !birthdays && myBirthday(me), [me.id, birthdays])
  // New passwords sent without hearing back. Kept here, so closing the dialog does not lose them.
  const unsure = useRef(new Set())
  // Back to the home address, so the next person does not start on this page.
  // The Join screen may show before this finishes, so they may have opened something else by now.
  const leave = useAction(async () => { await signOut(); if (location.pathname === '/settings') go('/', { replace: true }) })
  return (
    <FormPage title={t('settings')} back="/">
      <main className="sheet">
        <section className="card">
          <div className="when">
            <Face person={me} size={64} />
            <span>
              <strong style={{ overflowWrap: 'anywhere' }}>{me.name}</strong>
              <span className="muted small" style={{ overflowWrap: 'anywhere' }}>{session?.user.email}</span>
              <span className="muted small">{t(me.isOwner ? 'owner' : me.level)}</span>
            </span>
          </div>
          <div className="two">
            <button type="button" className="button slim" onClick={() => setOpen('name')}>{t('changeName')}</button>
            <button type="button" className="button slim" onClick={() => setOpen('picture')}>{t('changePicture')}</button>
          </div>
        </section>
        <section className="card options">
          <div className="option"><Icon name="globe" /><span>{t('language')}</span><Languages light /></div>
          {me.on('notifications') && <Option icon="bell" onClick={() => setOpen('notices')}>{t('notifications')}</Option>}
          {(birthdays || kept.data) && <Option icon="cake" onClick={() => setOpen('birthday')}>{t('birthday')}</Option>}
          {!installed() && <Option icon="phone" onClick={() => setOpen('install')}>{t('addToHome')}</Option>}
        </section>
        <section className="card options">
          <Option icon="lock" onClick={() => setOpen('password')}>{t('changePassword')}</Option>
          <Option icon="leave" onClick={() => setOpen('others')}>{t('signOutOthers')}</Option>
          <Link href="/privacy" className="option"><Icon name="book" /><span>{t('privacyNotice')}</span><Icon name="next" size={18} /></Link>
        </section>
        <button type="button" className="button coral" disabled={leave.busy} onClick={leave.run}>{t(leave.busy ? 'signingOut' : 'signOut')}</button>
      </main>
      {open === 'name' && <Name onClose={close('name')} />}
      {open === 'picture' && <Picture onClose={close('picture')} />}
      {open === 'birthday' && <MyBirthday onClose={() => { close('birthday')(); kept.reload() }} />}
      {open === 'password' && <NewPassword unsure={unsure.current} onClose={close('password')} />}
      {open === 'others' && <Others onClose={close('others')} />}
      {open === 'notices' && <Notices onClose={close('notices')} />}
      {open === 'install' && (
        <Dialog title={t('addToHome')} onClose={close('install')}>
          <p><strong>iPhone</strong><br />{t('addIphone')}</p>
          <p><strong>Android</strong><br />{t('addAndroid')}</p>
        </Dialog>
      )}
    </FormPage>
  )
}

const Option = ({ icon, onClick, children }) => (
  <button type="button" className="option" onClick={onClick}><Icon name={icon} /><span>{children}</span><Icon name="next" size={18} /></button>
)

function Name({ onClose }) {
  const { t, me, reloadMe } = useApp()
  const [name, setName] = useState(me.name)
  const save = useAction(async () => {
    if (!name.trim()) return save.setProblem(t('needName'))
    await ask(supabase.rpc('change_my_name', { p_name: name }))
    if (await reloadMe() === false) throw new Error('offline')
    onClose()
  })
  return (
    <Dialog title={t('changeName')} onClose={onClose}>
      <form className="fields" noValidate onSubmit={(e) => { e.preventDefault(); save.run() }}>
        <Field label={t('name')} hint={t('nameSeen')} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
        <Problem>{save.problem}</Problem>
        <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
      </form>
    </Dialog>
  )
}

function Picture({ onClose }) {
  const { t, me, reloadMe } = useApp()
  const input = useRef(null)
  const [photo, setPhoto] = useState(null)
  const choose = useAction(async (avatar) => {
    await ask(supabase.rpc('change_my_picture', { p_avatar: avatar }))
    if (await reloadMe() === false) throw new Error('offline')
    // Always: another phone may have added a photo this one has not heard of.
    await clearPhotos(me.id)
    onClose()
  })
  const open = useAction(async (file) => {
    try { setPhoto(await openPhoto(file)) } catch { open.setProblem(t('badPhoto')) }
  })
  const save = useAction(async (circle) => {
    await savePhoto(me, await cutPhoto(photo, circle))
    if (await reloadMe() === false) throw new Error('offline')
    onClose()
  })
  return (
    <Dialog title={t('changePicture')} onClose={onClose}>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) open.run(file) }} />
      {photo && <PlacePhoto key={photo.src} photo={photo} save={save} busy={save.busy || open.busy} />}
      <button type="button" className={photo ? 'button' : 'button main'} disabled={open.busy || choose.busy || save.busy} onClick={() => input.current.click()}>
        <Icon name="upload" />{t(open.busy ? 'opening' : photo || me.photo ? 'otherPhoto' : 'ownPhoto')}
      </button>
      <Problem>{open.problem}</Problem>
      {!photo && <p className="muted small">{t('photoSeen')}</p>}
      {!photo && <span className="label">{t('orDrawn')}</span>}
      {!photo && <div className="pictures">
        {Array.from({ length: faceCount }, (_, i) => i + 1).map((n) => (
          <button key={n} type="button" aria-label={t('picture', { n })} aria-pressed={!me.photo && me.avatar === n} disabled={choose.busy} onClick={() => choose.run(n)}>
            <Face person={{ avatar: n }} size={60} />
          </button>
        ))}
      </div>}
      <Problem>{choose.problem}</Problem>
    </Dialog>
  )
}

// Drag the photo, or use the arrow keys, until the face sits in the circle.
const CIRCLE = 240
function PlacePhoto({ photo, save, busy }) {
  const { t } = useApp()
  const { naturalWidth: w, naturalHeight: h } = photo
  const [at, setAt] = useState({ x: w / 2, y: h / 2, zoom: 1 })
  const box = useRef(null)
  const from = useRef([0, 0])
  const side = Math.min(w, h) / at.zoom
  const scale = CIRCLE / side
  // The circle always stays full.
  const put = (change) => setAt((now) => {
    const next = { ...now, ...change(now) }
    const half = Math.min(w, h) / next.zoom / 2
    return { ...next, x: Math.min(w - half, Math.max(half, next.x)), y: Math.min(h - half, Math.max(half, next.y)) }
  })
  const move = (dx, dy) => put((now) => ({ x: now.x - dx / scale, y: now.y - dy / scale }))
  useEffect(() => { box.current.focus() }, [])
  const arrows = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }
  return (
    <>
      <div ref={box} className="place-photo" role="group" aria-label={t('movePhoto')} tabIndex={0} style={{ width: CIRCLE, height: CIRCLE }}
        onKeyDown={(e) => { if (arrows[e.key]) { e.preventDefault(); move(...arrows[e.key]) } }}
        onPointerDown={(e) => { if (e.isPrimary) { e.currentTarget.setPointerCapture(e.pointerId); from.current = [e.clientX, e.clientY] } }}
        onPointerMove={(e) => {
          if (!e.isPrimary || !e.buttons) return
          // Everything is drawn larger on a big screen, but the pointer is still measured in the screen's own size.
          const larger = Number(getComputedStyle(document.documentElement).zoom) || 1
          move((e.clientX - from.current[0]) / larger, (e.clientY - from.current[1]) / larger)
          from.current = [e.clientX, e.clientY]
        }}>
        <img src={photo.src} alt="" draggable={false} style={{ width: w * scale, height: h * scale, left: CIRCLE / 2 - at.x * scale, top: CIRCLE / 2 - at.y * scale }} />
      </div>
      <p className="muted small" style={{ textAlign: 'center' }}>{t('movePhoto')}</p>
      <label className="zoom"><span className="label">{t('zoom')}</span>
        <input type="range" min="1" max="4" step=".05" value={at.zoom} onChange={(e) => { const zoom = Number(e.target.value); put(() => ({ zoom })) }} />
      </label>
      <Problem>{save.problem}</Problem>
      <button type="button" className="button main" disabled={busy} onClick={() => save.run({ x: at.x, y: at.y, side })}>{t(save.busy ? 'saving' : 'savePhoto')}</button>
    </>
  )
}

function NewPassword({ unsure, onClose }) {
  const { t, session } = useApp()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [done, setDone] = useState(false)
  const save = useAction(async () => {
    if (!current) return save.setProblem(t('needYourPassword'))
    if (!passwordFits(next)) return save.setProblem(t('needPassword'))
    if (!await noteGuess('password', current)) return save.setProblem(t('tooManyTries'))
    const retry = unsure.has(next)
    unsure.add(next)
    const answer = await ask(supabase.rpc('change_my_password', { p_current: current, p_new: next }))
    let changed = answer === 'changed'
    if (!changed && retry) {
      // The earlier try may have worked and only its reply was lost. If the new password works, it did.
      const { error } = await supabase.auth.signInWithPassword({ email: session.user.email, password: next })
      if (error && error.code !== 'invalid_credentials') throw error
      changed = !error
    }
    if (!changed) {
      unsure.delete(next)
      return save.setProblem(t('wrongCurrent'))
    }
    unsure.clear()
    setDone(true)
  }, (error) => (error.status === 429 ? t('tooManySignIns') : ''))
  return (
    <Dialog title={t('changePassword')} onClose={onClose}>
      {done ? <p role="status">{t('passwordChanged')}</p> : (
        <form className="fields" noValidate onSubmit={(e) => { e.preventDefault(); save.run() }}>
          <Password label={t('currentPassword')} hint={t('signInHint')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          <Password label={t('newPassword')} hint={t('passwordHint')} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          {/* Lets the phone save the new password under the right email. Last, so that opening this starts at the first box. */}
          <input type="email" className="hidden" value={session?.user.email ?? ''} readOnly autoComplete="username" tabIndex={-1} aria-hidden="true" />
          <Problem>{save.problem}</Problem>
          <button className="button main" disabled={save.busy}>{t(save.busy ? 'saving' : 'save')}</button>
        </form>
      )}
    </Dialog>
  )
}

function Others({ onClose }) {
  const { t } = useApp()
  const [done, setDone] = useState(false)
  const go = useAction(async () => {
    const { error } = await supabase.auth.signOut({ scope: 'others' })
    if (error) throw error
    // The library stays quiet when this phone was itself signed out already, and then nobody was signed out.
    const { error: gone } = await supabase.auth.getUser()
    if (gone) throw gone
    setDone(true)
  })
  return (
    <Dialog title={t('signOutOthers')} onClose={onClose}>
      {done ? <p role="status">{t('signedOutOthers')}</p> : <>
        <p>{t('signOutOthersHint')}</p>
        <Problem>{go.problem}</Problem>
        <button type="button" className="button main" disabled={go.busy} onClick={go.run}>{t('confirm')}</button>
      </>}
    </Dialog>
  )
}
