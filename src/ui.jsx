import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'wouter'
import { useApp } from './lib/app.jsx'
import { usePhoto } from './lib/photos.js'
import { useTold } from './lib/tell.js'
import { goBack, justWentBack } from './lib/trail.js'
import sceneJoin from './art/scene-join.svg'
import wideJoin from './art/wide-join.svg'
import sceneHome from './art/scene-home.svg'
import wideHome from './art/wide-home.svg'
import sceneCell from './art/scene-cell.svg'
import wideCell from './art/wide-cell.svg'
import sceneForm from './art/scene-form.svg'
import wideForm from './art/wide-form.svg'
import sceneVerse from './art/scene-verse.svg'
import wideVerse from './art/wide-verse.svg'
import sceneQuiz from './art/scene-quiz.svg'
import wideQuiz from './art/wide-quiz.svg'
import sceneResults from './art/scene-results.svg'
import wideResults from './art/wide-results.svg'
import sceneWorship from './art/scene-worship.svg'
import wideWorship from './art/wide-worship.svg'
import sceneCamp from './art/scene-camp.svg'
import wideCamp from './art/wide-camp.svg'
import sceneConsole from './art/scene-console.svg'

// The picture for phones, the same one drawn on for wider screens, and how tall it stands.
const scenes = {
  join: [sceneJoin, wideJoin, 290], home: [sceneHome, wideHome, 380], cell: [sceneCell, wideCell, 330], form: [sceneForm, wideForm, 172], verse: [sceneVerse, wideVerse],
  quiz: [sceneQuiz, wideQuiz, 360], results: [sceneResults, wideResults, 300], worship: [sceneWorship, wideWorship, 230], camp: [sceneCamp, wideCamp, 380],
}
const faces = Object.values(import.meta.glob('./art/face-*.svg', { eager: true, import: 'default' }))
export const faceCount = faces.length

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
  gear: 'M10.2 5.3 L10.4 2.9 L13.6 2.9 L13.8 5.3 L15.5 6 L17.3 4.5 L19.5 6.7 L18 8.5 L18.7 10.2 L21.1 10.4 L21.1 13.6 L18.7 13.8 L18 15.5 L19.5 17.3 L17.3 19.5 L15.5 18 L13.8 18.7 L13.6 21.1 L10.4 21.1 L10.2 18.7 L8.5 18 L6.7 19.5 L4.5 17.3 L6 15.5 L5.3 13.8 L2.9 13.6 L2.9 10.4 L5.3 10.2 L6 8.5 L4.5 6.7 L6.7 4.5 L8.5 6 Z M9.2 12 a2.8 2.8 0 1 0 5.6 0 a2.8 2.8 0 1 0 -5.6 0',
  globe: 'M4 12 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0 M4 12 H20 M12 4 C8.4 8 8.4 16 12 20 C15.6 16 15.6 8 12 4 Z',
  phone: 'M8.6 3.5 H15.4 A1.8 1.8 0 0 1 17.2 5.3 V18.7 A1.8 1.8 0 0 1 15.4 20.5 H8.6 A1.8 1.8 0 0 1 6.8 18.7 V5.3 A1.8 1.8 0 0 1 8.6 3.5 Z M11 17.4 H13',
  lock: 'M7 10.8 H17 A1.8 1.8 0 0 1 18.8 12.6 V18.2 A1.8 1.8 0 0 1 17 20 H7 A1.8 1.8 0 0 1 5.2 18.2 V12.6 A1.8 1.8 0 0 1 7 10.8 Z M8.2 10.8 V7.8 A3.8 3.8 0 0 1 15.8 7.8 V10.8',
  leave: 'M13.5 4.5 H7 A1.8 1.8 0 0 0 5.2 6.3 V17.7 A1.8 1.8 0 0 0 7 19.5 H13.5 M10.5 12 H20 M16.6 8.4 L20 12 L16.6 15.6',
  quiz: 'M3.6 12 a8.4 8.4 0 1 0 16.8 0 a8.4 8.4 0 1 0 -16.8 0 M9.6 9.8 A2.5 2.5 0 1 1 12 12.6 V13.6 M12 16.6 V16.7',
  music: 'M9 17.6 V6.4 L18.6 4.4 V15.6 M4.2 17.6 a2.4 2.4 0 1 0 4.8 0 a2.4 2.4 0 1 0 -4.8 0 M13.8 15.6 a2.4 2.4 0 1 0 4.8 0 a2.4 2.4 0 1 0 -4.8 0',
  calendar: 'M7 5.6 H17 A3 3 0 0 1 20 8.6 V17 A3 3 0 0 1 17 20 H7 A3 3 0 0 1 4 17 V8.6 A3 3 0 0 1 7 5.6 Z M4 10.2 H20 M8.4 3.6 V7 M15.6 3.6 V7',
  up: 'M6 14.5 L12 8.5 L18 14.5',
  upload: 'M12 18.5 V6 M6.5 11.2 L12 5.6 L17.5 11.2',
  bell: 'M6.4 16.8 C7.6 15.4 7.8 13.8 7.8 11 A4.2 4.2 0 0 1 16.2 11 C16.2 13.8 16.4 15.4 17.6 16.8 Z M10.4 19.4 A1.8 1.8 0 0 0 13.6 19.4 M12 6.8 V5',
  cake: 'M4.5 20 H19.5 M6 20 V13.4 A1.8 1.8 0 0 1 7.8 11.6 H16.2 A1.8 1.8 0 0 1 18 13.4 V20 M6 15.8 C8 17.4 10 14.4 12 15.8 S16 17.4 18 15.8 M12 11.6 V8.6 M12 5.8 V5.5',
  switch: 'M8 6.6 H16 A5.4 5.4 0 0 1 16 17.4 H8 A5.4 5.4 0 0 1 8 6.6 Z M13.8 12 a2.2 2.2 0 1 0 4.4 0 a2.2 2.2 0 1 0 -4.4 0',
  clock: 'M4 12 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0 M12 7.4 V12 L15.2 14',
  cells: 'M9 7.2 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M3.8 16.4 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0 M14.2 16.4 a3 3 0 1 0 6 0 a3 3 0 1 0 -6 0',
  share: 'M8.6 9.6 H7.4 A1.8 1.8 0 0 0 5.6 11.4 V18.4 A1.8 1.8 0 0 0 7.4 20.2 H16.6 A1.8 1.8 0 0 0 18.4 18.4 V11.4 A1.8 1.8 0 0 0 16.6 9.6 H15.4 M12 14.6 V3.6 M8.6 6.8 L12 3.4 L15.4 6.8',
  add: 'M7 4 H17 A3 3 0 0 1 20 7 V17 A3 3 0 0 1 17 20 H7 A3 3 0 0 1 4 17 V7 A3 3 0 0 1 7 4 Z M12 8.4 V15.6 M8.4 12 H15.6',
  dots: 'M6 12 h.01 M12 12 h.01 M18 12 h.01',
  play: 'M8.4 5.6 L18.6 12 L8.4 18.4 Z',
  cross: 'M7 7 L17 17 M17 7 L7 17',
}
export const Icon = ({ name, size = 20, weight = 1.9 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
)

// Their own photo if they added one, or else the drawn picture. A plain circle holds the place until the photo is here.
const EMPTY = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
export function Face({ person, size = 36, label = false }) {
  const [photo, giveUp] = usePhoto(person?.photo)
  const drawn = faces[((person?.avatar ?? 1) - 1) % faces.length]
  return (
    <img className={photo === null ? 'face' : 'face photo'} src={photo === null ? drawn : photo ?? EMPTY} onError={photo ? giveUp : undefined}
      width={size} height={size} alt={label ? person?.name ?? '' : ''} />
  )
}

export const Lantern = ({ lit, width }) => (
  <svg aria-hidden="true" width={width} viewBox="0 0 24 30">
    <path d="M2 5 Q3 1 12 .8 Q21 1 22 5 L19.4 26 Q12 29.6 4.6 26 Z" fill={lit ? '#FFB94A' : 'none'} stroke={lit ? 'none' : '#8D9AC6'} strokeWidth="1.8" />
    {lit && <ellipse cx="12" cy="25.6" rx="7" ry="2.2" fill="#FFF3CC" />}
  </svg>
)

// How far along a quiz is, as a circle that fills up.
export const Ring = ({ n, total }) => (
  <svg aria-hidden="true" width="46" height="46" viewBox="0 0 46 46">
    <circle cx="23" cy="23" r="19" fill="none" stroke="#fff" strokeWidth="6" />
    <circle cx="23" cy="23" r="19" fill="none" stroke="#F0A33C" strokeWidth="6" strokeLinecap="round" transform="rotate(-90 23 23)" pathLength="100" strokeDasharray={`${Math.max(n / total * 100, .1)} 100`} />
    <text x="23" y="28" textAnchor="middle" fontWeight="700" fontSize="14" fill="#1B2750">{n}/{total}</text>
  </svg>
)

export const Bulb = ({ size = 48 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48">
    <circle cx="24" cy="20" r="13" fill="#C9BDF1" /><path d="M24 7 A13 13 0 0 1 31 31 V34 H17 V31 A13 13 0 0 1 24 7 Z" fill="#8A73D1" />
    <path d="M20 21 L24 25 L28 21 M24 25 V33" fill="none" stroke="#FFE9BF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="17.6" y="36" width="12.8" height="5" rx="2.5" fill="#57439B" />
  </svg>
)

export const Music = ({ size = 34 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 48 48">
    <path d="M18 34 V11 L39 7 V30" fill="none" stroke="#855000" strokeWidth="3.6" strokeLinejoin="round" /><path d="M18 11 L39 7 V14 L18 18 Z" fill="#855000" />
    <ellipse cx="13.4" cy="34.6" rx="6" ry="5" fill="#FF9F45" /><ellipse cx="34.4" cy="30.6" rx="6" ry="5" fill="#FF9F45" />
  </svg>
)

export const Tent = () => (
  <svg aria-hidden="true" width="46" height="46" viewBox="0 0 48 48">
    <path d="M4 40 L24 10 L44 40 Z" fill="#3F8F74" /><path d="M24 10 L15.4 40 H32.6 Z" fill="#BFE3D4" /><path d="M24 20 L18.6 40 H29.4 Z" fill="#1F6650" />
    <path d="M24 11 V4 L31 6.6 L24 9" fill="#FF9F45" stroke="#1F6650" strokeWidth="1.6" strokeLinejoin="round" />
  </svg>
)

export const Clipboard = () => (
  <svg aria-hidden="true" width="36" height="36" viewBox="0 0 48 48">
    <rect x="9" y="8" width="30" height="34" rx="6" fill="#5B7FC7" /><rect x="17" y="4.6" width="14" height="8" rx="4" fill="#2B4F94" />
    <path d="M16 25.6 L21.6 31 L32 19.6" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export const Heart = () => (
  <svg aria-hidden="true" width="34" height="34" viewBox="0 0 48 48">
    <path d="M24 41 C11 32 6 25.4 6 18.4 A9 9 0 0 1 24 15 A9 9 0 0 1 42 18.4 C42 25.4 37 32 24 41 Z" fill="#E88F7A" />
    <path d="M12 18 A5 5 0 0 1 17 13.4" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity=".8" />
  </svg>
)

export const Candle = () => (
  <svg aria-hidden="true" width="46" height="46" viewBox="0 0 48 48">
    <circle cx="24" cy="15" r="13" fill="#FFD27A" opacity=".45" /><path d="M24 5 C28.4 10.4 29.6 13 29.6 15.6 A5.6 5.6 0 0 1 18.4 15.6 C18.4 13 19.6 10.4 24 5 Z" fill="#FF9F45" />
    <path d="M24 11.6 C26 14 26.6 15.2 26.6 16.6 A2.6 2.6 0 0 1 21.4 16.6 C21.4 15.2 22 14 24 11.6 Z" fill="#FFF0BF" /><rect x="17" y="23" width="14" height="19" rx="3.4" fill="#E88F7A" />
    <path d="M17 27 Q20 31 23 27 T29 27 L31 26 V26.4 A3.4 3.4 0 0 0 27.6 23 H20.4 A3.4 3.4 0 0 0 17 26.4 Z" fill="#F7B8A6" />
  </svg>
)

export const House = () => (
  <svg aria-hidden="true" width="46" height="46" viewBox="0 0 48 48">
    <path d="M8 25 L24 11 L40 25 V39 A3 3 0 0 1 37 42 H11 A3 3 0 0 1 8 39 Z" fill="#5B7FC7" />
    <path d="M5 26 L24 9 L43 26" fill="none" stroke="#2B4F94" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M19 42 V33 A5 5 0 0 1 29 33 V42 Z" fill="#FFD98A" /><rect x="13" y="26" width="6" height="6" rx="1.6" fill="#FFD98A" /><rect x="29" y="26" width="6" height="6" rx="1.6" fill="#FFD98A" />
  </svg>
)

// Names the page, and after moving to another one puts focus on its title, so a screen reader reads it out.
let path = location.pathname
let titled = null
export function usePageTitle() {
  const page = useRef(null)
  useEffect(() => {
    const h1 = page.current.querySelector('h1')
    if (!h1?.textContent) return
    document.title = location.pathname === '/' || h1.textContent === 'Glow Gen' ? 'Glow Gen' : `${h1.textContent}, Glow Gen`
    // A page that has just loaded can replace its title, which would lose the focus.
    if (path === location.pathname && (!titled || titled.isConnected)) return
    const moved = path !== location.pathname
    path = location.pathname
    // The menu beside the page stays, and keeps the focus. A page that is only loading late must not take it from there.
    titled = document.activeElement === document.body || (moved && document.activeElement.closest('.side')) ? h1 : null
    if (!titled) return
    h1.tabIndex = -1
    h1.focus({ preventScroll: true })
  })
  return page
}

// 'roomy' pages use the width of a tablet or computer for two columns, or more things side by side.
export function Screen({ scene, roomy = false, children }) {
  const page = usePageTitle()
  const [src, wide, height] = scenes[scene]
  return (
    <div ref={page} className={`screen ${scene}-screen ${roomy ? 'roomy' : ''}`}>
      <div className="scene" style={height && { '--tall': `${height}px` }}><picture><source media="(min-width: 500px)" srcSet={wide} /><img src={src} alt="" /></picture></div>
      {children}
    </div>
  )
}

function useMenu() {
  const { t, me } = useApp()
  const [path] = useLocation()
  return [['/', 'home', t('home')], ...(me.on('quiz') ? [['/quiz', 'quiz', t('quiz')]] : []), ...(me.on('worship_schedule') ? [['/worship', 'music', t('worshipTab')]] : []), ...(me.on('cell_groups') ? [['/cell', 'people', t('cell')]] : [])]
    .map(([to, icon, label]) => ({ to, icon, label, here: path === to || (to !== '/' && path.startsWith(`${to}/`)) ? 'page' : undefined }))
}

export const Nav = () => (
  <nav className="nav" aria-label="Glow Gen">
    {useMenu().map(({ to, icon, label, here }) => <Link key={to} href={to} aria-current={here}><span><Icon name={icon} size={22} /></span>{label}</Link>)}
  </nav>
)

// Where there is room beside the page, the menu stands there on every page, like the one in the console.
const beside = matchMedia('(min-width: 960px)')
const heard = (tell) => { beside.addEventListener('change', tell); return () => beside.removeEventListener('change', tell) }
export function Side({ leave }) {
  const { t, me } = useApp()
  const [path] = useLocation()
  const menu = useMenu()
  const room = useSyncExternalStore(heard, () => beside.matches)
  return room && (
    <aside className="side app-side">
      <div className="side-top">
        <span className="serif">Glow Gen</span>
        <nav aria-label="Glow Gen">
          {menu.map(({ to, icon, label, here }) => <Link key={to} href={to} replace={to === path} aria-current={here} onClick={leave(to)}><Icon name={icon} />{label}</Link>)}
        </nav>
      </div>
      <div className="side-scene"><img src={sceneConsole} alt="" /></div>
      <div className="side-me"><Face person={me} size={42} /><span><strong>{me.name}</strong><br /><Link href="/settings" replace={path === '/settings'} aria-current={path === '/settings' ? 'page' : undefined} onClick={leave('/settings')}>{t('settings')}</Link></span></div>
    </aside>
  )
}

// To the page they came from. to: where it leads when this page was the first one opened.
// guard: gives back false to stay.
export function Back({ to, guard }) {
  const { t } = useApp()
  const [, go] = useLocation()
  return (
    <Link href={to} className="round" aria-label={t('back')} onClick={(e) => {
      // Opening it in a new tab still works.
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      if (!justWentBack() && (!guard || guard())) goBack(go, to)
    }}><Icon name="back" size={22} weight={2.1} /></Link>
  )
}

// For a developer trying something nobody else has yet.
export function OffNote({ feature }) {
  const { t, me } = useApp()
  return me.off(feature) ? <p className="note">{t('onlyDevelopers', { feature: t(feature) })}</p> : null
}

// Always on the page, so a screen reader hears it when words come.
export const Told = () => {
  const told = useTold()
  return <div className="told" role="status">{told && <span className={told.failed && 'failed'}>{!told.failed && <Icon name="tick" weight={2.8} />}{told.words}</span>}</div>
}

export function Languages({ light = false }) {
  const { t, language, setLanguage } = useApp()
  return (
    <div className={`languages ${light ? 'light' : ''}`} role="group" aria-label={t('language')}>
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
        <button type="button" className="link" aria-label={`${t(shown ? 'hide' : 'show')} ${label}`} onClick={() => setShown(!shown)}>{t(shown ? 'hide' : 'show')}</button>
      </span>
      {hint && <span id={`${id}h`} className="muted small">{hint}</span>}
    </div>
  )
}

export const Problem = ({ id, children }) => children ? <p id={id} className="problem" role="alert">{children}</p> : null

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
  const typed = useRef(false)
  const id = useId()
  const { t } = useApp()
  // Layout effect, so it closes while still on the page. Older browsers do not put the focus back by themselves.
  useLayoutEffect(() => {
    const box = ref.current
    const from = document.activeElement
    if (!box.open) box.showModal()
    return () => { box.close(); from?.focus({ preventScroll: true }) }
  }, [])
  // Leaving the phone's file chooser is a cancel too, and must not close this.
  return (
    <dialog ref={ref} aria-labelledby={id} onInput={() => { typed.current = true }} onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); onClose() }}
      // A tap beside it closes it, unless that would throw away something typed.
      onClick={(e) => e.target === ref.current && !typed.current && onClose()}>
      <div className="inside">
        <h2 id={id}>{title}</h2>
        {children}
        <button type="button" className="button white" onClick={onClose}>{t('close')}</button>
      </div>
    </dialog>
  )
}

// For a button that opens more of the list above it, and goes: focus moves to the first new one.
export function showMore(event, open) {
  const last = event.currentTarget.previousElementSibling
  open()
  requestAnimationFrame(() => last?.nextElementSibling?.focus())
}

// The words to show for something the database refused.
export function why(error, t) {
  if (error?.code === '42501') return t('notAllowed')
  // The database answered, so it is not the connection.
  if (error?.code) return t('refused')
  return t('failed')
}
