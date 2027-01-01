import { useSyncExternalStore } from 'react'
import { isTv } from './remote.js'

// An iPad says it is a Mac, but no Mac has a touch screen.
export const isApple = (name, touch) => /iPhone|iPad|iPod/.test(name) || (/Macintosh/.test(name) && touch > 1)

// What someone is holding, which decides how the app is put on it.
export function deviceOf(name, touch = 0) {
  if (isTv(name)) return 'tv'
  const apple = isApple(name, touch)
  // A page opened inside another app, such as Instagram or WeChat, has nowhere to add it from.
  if (/FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|Snapchat|GSA\/|\bLine\/|; wv\)/.test(name) || (apple && !/Safari\//.test(name))) return 'inside'
  if (apple) return 'iphone'
  if (/Android/.test(name)) return 'android'
  return /Macintosh/.test(name) && /Version\/[\d.]+ Safari/.test(name) ? 'mac' : 'computer'
}
// Telegram says it is an ordinary browser, but leaves this behind.
export const device = 'TelegramWebviewProxy' in globalThis ? 'inside' : deviceOf(navigator.userAgent, navigator.maxTouchPoints)
// Already opened from its own icon, so there is nothing to add.
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true

// Both are kept on this phone, whoever is signed in.
const LATER = 'glow.install.later'
const DONE = 'glow.install.done'
// On Android the browser shares this with the app it installed, so a page opened there later knows.
// Only the browser itself can say the app was taken off again, so this much does not hide it in Settings.
if (installed() && !localStorage.getItem(DONE)) localStorage.setItem(DONE, 'opened')
// The browser's own question, kept until someone taps Install. Only some browsers have one.
let question = null
let asking = false
let state = 0
const heard = new Set()
const changed = () => { state++; heard.forEach((hear) => hear()) }
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  question = e
  // It only asks when the app is not there, so it has been taken off since.
  localStorage.removeItem(DONE)
  changed()
})
const done = () => { question = null; localStorage.setItem(DONE, '1'); changed() }
addEventListener('appinstalled', done)

export const notNow = () => { localStorage.setItem(LATER, '1'); changed() }

// Must follow a tap. Gives back 'accepted' or 'dismissed', or null where the browser has no question of its own.
// A second tap while it is being asked changes nothing.
export async function askToInstall() {
  if (asking) return 'asking'
  const mine = question
  if (!mine) return null
  // Each can be used once.
  question = null
  asking = true
  try {
    await mine.prompt()
    const { outcome } = await mine.userChoice
    if (outcome === 'accepted') done()
    return outcome
  } catch { return null } finally { asking = false }
}

const listen = (hear) => { heard.add(hear); return () => heard.delete(hear) }
// can: as far as the browser says, it is not on here yet. offer: say so without being asked, on phones and tablets until "Not now".
export function useInstall() {
  useSyncExternalStore(listen, () => state)
  const known = localStorage.getItem(DONE)
  const can = device !== 'tv' && !installed() && known !== '1'
  return { can, offer: can && ['iphone', 'android', 'inside'].includes(device) && !localStorage.getItem(LATER) && !known }
}
