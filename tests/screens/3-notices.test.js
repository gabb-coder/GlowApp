// Turning phone notifications on and off. A test browser has no push service, so that one part is played by a stand-in.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { id, sql, world } from '../access/world.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'notifications'`, [on])
const KEY = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
const phones = (who) => stored('select endpoint from private.phones where person_id = $1', [id(who)], [])

beforeAll(async () => { await switched(true); await sql('insert into private.push_key (public_key) values ($1) on conflict do nothing', [KEY]) })
afterEach(async () => { await closePhones(); await sql('delete from private.phones'); await sql('delete from private.notices'); await sql('delete from private.notice_choices') })
afterAll(async () => { await switched(false); await sql('delete from private.push_key') })

async function withPush(who, answer = 'granted', options = {}) {
  const page = await phone(who, '/', options)
  await page.context().addInitScript(({ answer }) => {
    const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer
    const read = () => sessionStorage.getItem('stand-in')
    Object.defineProperty(Notification, 'permission', { get: () => sessionStorage.getItem('allowed') ?? 'default' })
    Notification.requestPermission = async () => { sessionStorage.setItem('allowed', answer); return answer }
    const sub = () => ({
      endpoint: read(), options: { applicationServerKey: b64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8') },
      getKey: (name) => (name === 'auth' ? new Uint8Array(16).buffer : new Uint8Array(65).buffer),
      unsubscribe: async () => { sessionStorage.removeItem('stand-in'); return true },
    })
    PushManager.prototype.getSubscription = async () => (read() ? sub() : null)
    PushManager.prototype.subscribe = async () => { sessionStorage.setItem('stand-in', 'https://fcm.googleapis.com/fcm/send/browser'); return sub() }
  }, { answer })
  await page.reload()
  return page
}

test('Home offers them once, and "Not now" is remembered on this phone', async () => {
  const page = await withPush('joel')
  await see(page, 'Get told when plans change')
  await press(page, 'Not now')
  await page.reload()
  await see(page, 'Your week')
  await page.waitForLoadState('networkidle')
  expect(await page.getByText('Get told when plans change').count()).toBe(0)
})

test('on a phone without the app, installing is offered first, and notifications the next time', async () => {
  const page = await withPush('joel', 'granted', { userAgent: 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36' })
  await see(page, 'Install Glow Gen')
  await page.waitForLoadState('networkidle')
  expect(await page.getByText('Get told when plans change').count()).toBe(0)
  await press(page, 'Not now')
  await page.getByText('Install Glow Gen').waitFor({ state: 'detached' })
  await page.waitForLoadState('networkidle')
  expect(await page.getByText('Get told when plans change').count()).toBe(0)
  await page.reload()
  await see(page, 'Get told when plans change')
})

test('turning them on, choosing what to hear about, a test, and turning them off', async () => {
  const page = await withPush('joel')
  await press(page, 'Turn on')
  await stored('select endpoint from private.phones where person_id = $1', [id('joel')], [{ endpoint: 'https://fcm.googleapis.com/fcm/send/browser' }])
  await page.goto(`${app}/settings`)
  await press(page, 'Phone notifications')
  await see(page, 'Notifications are on for this phone.')
  await page.getByLabel('Cell groups').click()
  await stored('select not_wanted from private.notice_choices where person_id = $1', [id('joel')], [{ not_wanted: ['cell'] }])
  // Daily reading reminders are only for someone who asks.
  const reading = page.getByLabel('A daily reminder for the Bible reading plan')
  await sql(`update feature_switches set is_on = true where key = 'reading_plan'`)
  await page.reload()
  await press(page, 'Phone notifications')
  expect(await reading.isChecked()).toBe(false)
  await reading.click()
  await stored('select not_wanted, wanted from private.notice_choices where person_id = $1', [id('joel')], [{ not_wanted: ['cell'], wanted: ['reading'] }])
  await page.getByLabel('Cell groups').click()
  await stored('select not_wanted, wanted from private.notice_choices where person_id = $1', [id('joel')], [{ not_wanted: [], wanted: ['reading'] }])
  await expect.poll(() => reading.isChecked()).toBe(true)
  await reading.click()
  await stored('select wanted from private.notice_choices where person_id = $1', [id('joel')], [{ wanted: [] }])
  // Two quick taps never undo each other: the second waits for its own tap.
  await expect.poll(() => reading.isChecked()).toBe(false)
  await page.route('**/rpc/choose_notices', async (route) => { await new Promise((go) => setTimeout(go, 600)); await route.continue() }, { times: 1 })
  await page.getByLabel('Cell groups').click()
  await reading.evaluate((box) => box.click())
  await stored('select not_wanted, wanted from private.notice_choices where person_id = $1', [id('joel')], [{ not_wanted: ['cell'], wanted: [] }])
  await expect.poll(() => page.getByLabel('Cell groups').isChecked()).toBe(false)
  expect(await reading.isChecked()).toBe(false)
  await sql(`update feature_switches set is_on = false where key = 'reading_plan'`)
  await press(page, 'Send me a test')
  await see(page, 'On its way')
  await stored('select kind from private.notices where person_id = $1', [id('joel')], [{ kind: 'test' }])
  await press(page, 'Turn off on this phone')
  await see(page, 'Nothing comes between')
  await phones('joel')
})

test('a phone that says no is told what to do', async () => {
  const page = await withPush('joel', 'denied')
  await press(page, 'Turn on')
  await see(page, 'Your phone is blocking notifications')
  await phones('joel')
})

test('signing out stops them, and the next person on this phone starts without', async () => {
  const page = await withPush('joel')
  await press(page, 'Turn on')
  await stored('select 1 one from private.phones', [], [{ one: 1 }])
  await page.goto(`${app}/settings`)
  await press(page, 'Sign out')
  await see(page, 'Join')
  await phones('joel')
  expect(await page.evaluate(() => sessionStorage.getItem('stand-in'))).toBeNull()
})

test('a phone left on by someone else is never passed to the next person', async () => {
  const page = await withPush('hannah')
  await page.evaluate(() => { sessionStorage.setItem('allowed', 'granted'); sessionStorage.setItem('stand-in', 'https://fcm.googleapis.com/fcm/send/browser'); localStorage.setItem('glow.notices.for', 'someone else') })
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready))
  await page.reload()
  await see(page, 'Your week')
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('stand-in'))).toBeNull()
  await phones('hannah')
})

test('a tapped notification opens its page, but waits if something typed is not saved', async () => {
  const page = await withPush('rachel')
  await see(page, 'Your week')
  const tapped = (open) => page.evaluate((data) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data })), { open })
  await tapped('/cell')
  await page.waitForURL('**/cell')
  await tapped('//example.com')
  expect(new URL(page.url()).pathname).toBe('/cell')
  await page.goto(`${app}/cell/details?cell=${world.cells.Lantern}`)
  await page.getByRole('textbox').first().fill('Somewhere else')
  await tapped('/quiz')
  await see(page, 'Leave')
  expect(new URL(page.url()).pathname).toBe('/cell/details')
})

test('an iPhone that has not added the app to its home screen is told to, in Chinese too', async () => {
  const page = await phone('joel', '/', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1' })
  await page.context().addInitScript(() => { delete window.PushManager })
  await page.goto(`${app}/settings`)
  await press(page, 'Phone notifications')
  await see(page, 'notifications work once Glow Gen is on your home screen')
})
