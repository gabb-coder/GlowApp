import { ask, supabase } from './supabase.js'

const run = (name, args) => ask(supabase.rpc(name, args))
const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const text = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
// On an iPhone this works only once the app is on the home screen.
// An iPad says it is a Mac, but no Mac has a touch screen.
export const needsHomeScreen = () => !canPush() && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
export const allowed = () => (canPush() ? Notification.permission : 'denied')

const WHOSE = 'glow.notices.for'
const current = async () => (canPush() ? (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() : null)
const save = (sub) => run('save_phone', { p_endpoint: sub.endpoint, p_p256dh: text(sub.getKey('p256dh')), p_auth: text(sub.getKey('auth')) })

export async function noticeState() {
  const sub = await current()
  const state = await run('my_notices', { p_endpoint: sub?.endpoint ?? '' })
  return { ...state, on: Boolean(sub) && state.on && allowed() === 'granted' }
}

// Must follow a tap: phones refuse to ask otherwise. Gives back false if the person said no.
export async function turnOn(key, me) {
  if (await Notification.requestPermission() !== 'granted') return false
  await navigator.serviceWorker.register('/sw.js')
  const worker = await navigator.serviceWorker.ready
  const old = await worker.pushManager.getSubscription()
  // One made for another key would never receive anything.
  if (old && text(old.options.applicationServerKey) !== key) await old.unsubscribe()
  await save(await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }))
  localStorage.setItem(WHOSE, me.id)
  return true
}

export async function turnOff() {
  const sub = await current()
  if (!sub) return
  await run('forget_phone', { p_endpoint: sub.endpoint })
  await sub.unsubscribe()
}

// Phones sometimes change their address by themselves, so say it again whenever the app opens.
// If someone else turned them on here and never signed out, this person has not agreed, so they stop.
export async function refresh(me) {
  const sub = await current()
  if (!sub) return
  if (localStorage.getItem(WHOSE) === me.id) await save(sub)
  else await sub.unsubscribe()
}

// On a shared phone the next person must not get the last one's notifications. This works without a connection too.
export const forgetHere = async () => { await (await current())?.unsubscribe() }
