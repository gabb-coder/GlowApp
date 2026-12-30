import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'wouter'
import { useApp } from './lib/app.jsx'
import sceneJoin from './art/scene-join.svg'
import sceneHome from './art/scene-home.svg'
import sceneCell from './art/scene-cell.svg'
import sceneForm from './art/scene-form.svg'

const scenes = { join: [sceneJoin, 290], home: [sceneHome, 380], cell: [sceneCell, 330], form: [sceneForm, 172] }
const faces = Object.values(import.meta.glob('./art/face-*.svg', { eager: true, import: 'default' }))

const paths = {
  home: 'M4 11.2 L12 4.5 L20 11.2 V18.4 A1.6 1.6 0 0 1 18.4 20 H14.6 V15 A2.6 2.6 0 0 0 9.4 15 V20 H5.6 A1.6 1.6 0 0 1 4 18.4 Z',
  people: 'M5.8 8.6 a3.2 3.2 0 1 0 6.4 0 a3.2 3.2 0 1 0 -6.4 0 M3 19 C3 15.4 5.6 13.8 9 13.8 S15 15.4 15 19 M15.6 5.8 A3 3 0 0 1 15.8 11.4 M17.6 14.4 C19.8 15 21 16.6 21 19',
  pin: 'M12 20.4 C8 16.4 6 13.4 6 10.4 A6 6 0 0 1 18 10.4 C18 13.4 16 16.4 12 20.4 Z M9.9 10.4 a2.1 2.1 0 1 0 4.2 0 a2.1 2.1 0 1 0 -4.2 0',
  heart: 'M12 19.4 C6.4 15.6 4 12.6 4 9.4 A4.2 4.2 0 0 1 12 7.6 A4.2 4.2 0 0 1 20 9.4 C20 12.6 17.6 15.6 12 19.4 Z',
  chat: 'M4.4 19.6 L5.6 15.8 A7.8 7.8 0 1 1 8.6 18.6 Z',
  tick: 'M5.5 12.6 L10 17 L18.8 7.4',
  book: 'M12 6.6 C10 5 7 4.8 4 5.4 V18.2 C7 17.6 10 17.8 12 19.4 C14 17.8 17 17.6 20 18.2 V5.4 C17 4.8 14 5 12 6.6 Z M12 6.6 V19.4',
  plus: 'M12 5.5 V18.5 M5.5 12 H18.5',
  down: 'M6 9.5 L12 15.5 L18 9.5',
  next: 'M9.5 5.5 L16 12 L9.5 18.5',
  back: 'M14.5 5.5 L8 12 L14.5 18.5',
  cross: 'M7 7 L17 17 M17 7 L7 17',
}
export const Icon = ({ name, size = 20, weight = 1.9 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
)

export const Face = ({ person, size = 36, label = false }) => (
  <img className="face" src={faces[((person?.avatar ?? 1) - 1) % faces.length]} width={size} height={size} alt={label ? person?.name ?? '' : ''} />
)

export function Screen({ scene, children }) {
  const [src, height] = scenes[scene]
  return (
    <div className="screen">
      <div className="scene" style={{ height: `calc(var(--top) + ${height}px)` }}><img src={src} alt="" /></div>
      {children}
    </div>
  )
}

export function Nav() {
  const { t, me } = useApp()
  const [path] = useLocation()
  const items = [['/', 'home', t('home')], ...(me.on('cell_groups') ? [['/cell', 'people', t('cell')]] : [])]
  return (
    <nav className="nav" aria-label="Glow Gen">
      {items.map(([to, icon, label]) => (
        <Link key={to} href={to} aria-current={path === to ? 'page' : undefined}><span><Icon name={icon} size={22} /></span>{label}</Link>
      ))}
    </nav>
  )
}

export function Languages() {
  const { t, language, setLanguage } = useApp()
  return (
    <div className="languages" role="group" aria-label={t('language')}>
      <button type="button" lang="en" aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>EN</button>
      <button type="button" lang="zh-Hans" aria-pressed={language !== 'en'} onClick={() => setLanguage('zh-Hans')}>中文</button>
    </div>
  )
}

export function Field({ label, hint, as: As = 'input', className = '', children, ...input }) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <As id={id} className={`input ${className}`} aria-describedby={hint ? `${id}h` : undefined} {...input}>{children}</As>
      {hint && <span id={`${id}h`} className="muted small">{hint}</span>}
    </div>
  )
}

// With no email to reset it, seeing what was typed matters more than usual.
export function Password({ label, hint, ...input }) {
  const { t } = useApp()
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <span className="password">
        <input id={id} className="input" type={shown ? 'text' : 'password'} maxLength={72} autoCapitalize="none" autoCorrect="off" spellCheck="false"
          aria-describedby={hint ? `${id}h` : undefined} {...input} />
        <button type="button" className="link" aria-label={`${t(shown ? 'hide' : 'show')} ${t('password')}`} onClick={() => setShown(!shown)}>{t(shown ? 'hide' : 'show')}</button>
      </span>
      {hint && <span id={`${id}h`} className="muted small">{hint}</span>}
    </div>
  )
}

export const Problem = ({ children }) => children ? <p className="problem" role="alert">{children}</p> : null

export const Loading = () => {
  const { t } = useApp()
  return <p className="muted" role="status">{t('loading')}</p>
}

export function LoadFailed({ again }) {
  const { t } = useApp()
  return <div className="card"><Problem>{t('failed')}</Problem><button type="button" className="button" onClick={again}>{t('tryAgain')}</button></div>
}

export const Day = ({ sun, weekday, number }) => (
  <span className={`day ${sun ? 'sun' : ''}`}><span>{weekday}</span><b>{number}</b></span>
)

export function Dialog({ title, onClose, children }) {
  const ref = useRef(null)
  const id = useId()
  const { t } = useApp()
  // Layout effect, so it closes while still on the page and the browser puts focus back where it was.
  useLayoutEffect(() => {
    const box = ref.current
    if (!box.open) box.showModal()
    return () => box.close()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => e.target === ref.current && onClose()}>
      <div className="inside">
        <h2 id={id}>{title}</h2>
        {children}
        <button type="button" className="button white" onClick={onClose}>{t('close')}</button>
      </div>
    </dialog>
  )
}

// The words to show for something the database refused.
export function why(error, t) {
  if (error?.code === '42501') return t('notAllowed')
  // The database answered, so it is not the connection.
  if (error?.code) return t('refused')
  return t('failed')
}
