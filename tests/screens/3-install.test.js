// Putting the app on a phone, in the real app. A test browser has no install question of its own, so one is played by a stand-in.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { app, closePhones, phone, press, see } from './browser.js'

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const CHROME = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36'
const iphone = { userAgent: SAFARI }
const android = { userAgent: CHROME }
const offer = (page) => page.getByRole('region', { name: 'Install Glow Gen' })
// The browser finds that the app can be installed, and someone answers its question.
const asks = (page, outcome) => page.evaluate((outcome) => {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  window.asked = 0
  event.prompt = async () => { window.asked++ }
  event.userChoice = Promise.resolve({ outcome })
  dispatchEvent(event)
  return event.defaultPrevented
}, outcome)
afterEach(closePhones)

test('each phone, tablet and computer is told apart', async () => {
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('localStorage', { getItem: () => null })
  const { deviceOf } = await import('../../src/lib/install.js')
  vi.unstubAllGlobals()
  const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
  const IN = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
  for (const [name, touch, want] of [
    [SAFARI, 5, 'iphone'], [SAFARI.replace('Version/26.0', 'CriOS/141.0'), 5, 'iphone'], [IPAD, 5, 'iphone'], [IPAD, 0, 'mac'],
    [CHROME, 5, 'android'], [CHROME.replace('Chrome/', 'SamsungBrowser/29.0 Chrome/'), 5, 'android'],
    [`${IN} Instagram 400.0`, 5, 'inside'], [`${IN} MicroMessenger/8.0`, 5, 'inside'], [IN, 5, 'inside'], [`${SAFARI} Snapchat/13.40`, 5, 'inside'], [SAFARI.replace('Version/26.0', 'GSA/400.0'), 5, 'inside'], [IPAD.replace(/ Version.*/, ''), 5, 'inside'],
    [CHROME.replace('; K', '; K; wv'), 5, 'inside'], [`${CHROME} [FB_IAB/FB4A]`, 5, 'inside'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36', 0, 'computer'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36', 0, 'computer'],
    ['Mozilla/5.0 (SMART-TV; Linux; Tizen 8.0) AppleWebKit/537.36 Chrome/120 TV Safari/537.36', 0, 'tv'],
  ]) expect(deviceOf(name, touch), name).toBe(want)
})

describe('on an Android phone', () => {
  test("one tap opens the phone's own question, and once it is installed nothing is offered", async () => {
    const page = await phone('joel', '/', android)
    await offer(page).waitFor()
    expect(await asks(page, 'accepted')).toBe(true)
    await offer(page).getByRole('button', { name: 'Install' }).click()
    await page.getByRole('status').getByText('Glow Gen is being added to your apps').waitFor()
    expect(await page.evaluate(() => window.asked)).toBe(1)
    expect(await offer(page).count()).toBe(0)
    await page.reload()
    await see(page, 'Your week')
    await page.waitForLoadState('networkidle')
    expect(await offer(page).count()).toBe(0)
    // Taken off the phone again: the browser says it can be installed, so it is offered again.
    await asks(page, 'dismissed')
    await offer(page).getByRole('button', { name: 'Install' }).click()
    await expect.poll(() => page.evaluate(() => window.asked)).toBe(1)
    expect(await page.getByRole('dialog').count()).toBe(0)
    // Each question can be used once, so the next tap shows what to do.
    await offer(page).getByRole('button', { name: 'Install' }).click()
    await see(page, "Open your browser's menu")
  })
  test('"Not now" is remembered, and Settings still has it', async () => {
    const page = await phone('joel', '/', android)
    await offer(page).getByRole('button', { name: 'Not now' }).click()
    await page.reload()
    await see(page, 'Your week')
    await page.waitForLoadState('networkidle')
    expect(await offer(page).count()).toBe(0)
    await page.goto(`${app}/settings`)
    await press(page, 'Install Glow Gen')
    await page.getByRole('dialog').getByText('Install app').waitFor()
    await press(page, 'Close')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  })
})

describe('on an Android phone that has it', () => {
  test('a second tap while the question opens does nothing, and Settings no longer has it', async () => {
    const page = await phone('joel', '/settings', android)
    await see(page, 'Install Glow Gen')
    await asks(page, 'accepted')
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Install Glow Gen')
      row.click(); row.click()
    })
    await page.getByRole('status').getByText('Glow Gen is being added to your apps').waitFor()
    expect(await page.evaluate(() => window.asked)).toBe(1)
    expect(await page.getByRole('dialog').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Install Glow Gen' }).count()).toBe(0)
  })
  test('the steps close by themselves once it is done by hand', async () => {
    const page = await phone('joel', '/', android)
    await offer(page).getByRole('button', { name: 'Install' }).click()
    await page.getByRole('dialog').waitFor()
    await page.evaluate(() => dispatchEvent(new Event('appinstalled')))
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect(await offer(page).count()).toBe(0)
  })
  test('opened from its own icon once, the browser does not offer it again', async () => {
    const page = await phone('joel', '/privacy', android)
    await page.evaluate(() => localStorage.setItem('as.app', '1'))
    await page.context().addInitScript(() => {
      const real = window.matchMedia
      window.matchMedia = (q) => (q.includes('standalone') ? { matches: localStorage.getItem('as.app') === '1' } : real.call(window, q))
    })
    await page.goto(`${app}/`)
    await see(page, 'Your week')
    await page.evaluate(() => localStorage.removeItem('as.app'))
    await page.reload()
    await see(page, 'Your week')
    await page.waitForLoadState('networkidle')
    expect(await offer(page).count()).toBe(0)
  })
})

describe('on an iPhone', () => {
  test('the steps are shown, and that they sign in once more', async () => {
    const page = await phone('joel', '/', iphone)
    await offer(page).getByRole('button', { name: 'Install' }).click()
    const steps = page.getByRole('dialog').getByRole('listitem')
    await steps.first().waitFor()
    expect(await steps.allTextContents()).toEqual(["Tap Share. Can't see it? Tap the menu button beside the address first.", 'Scroll down and tap "Add to Home Screen". Not there? Tap "View More" or "Edit Actions".', 'Tap Add.'])
    await see(page, 'or join if you are new')
  })
  test('people are told before they join, and it leaves what they typed alone', async () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      const page = await phone(null, '/', { ...iphone, viewport })
      await see(page, 'Do this first, then join or sign in from your home screen')
      await page.getByLabel('Invite code').fill('LANTERN-1')
      await offer(page).getByRole('button', { name: 'Install' }).click()
      await see(page, 'Add to Home Screen')
      await press(page, 'Close')
      expect(await page.getByLabel('Invite code').inputValue()).toBe('LANTERN-1')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    }
  })
  test('opened from its own icon, nothing is offered anywhere', async () => {
    const page = await phone('joel', '/privacy', iphone)
    await page.context().addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }) })
    await page.goto(`${app}/`)
    await see(page, 'Your week')
    expect(await offer(page).count()).toBe(0)
    await page.goto(`${app}/settings`)
    await see(page, 'Sign out everywhere else')
    expect(await page.getByRole('button', { name: 'Install Glow Gen' }).count()).toBe(0)
  })
})

test('inside another app people are told to open their browser', async () => {
  const page = await phone(null, '/', { userAgent: `${CHROME.replace('; K', '; K; wv')} Instagram 400.0` })
  await offer(page).getByRole('button', { name: 'Install' }).click()
  await see(page, "it can't be installed from here")
  await page.getByRole('dialog').getByText(new URL(app).host).waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy' }).waitFor()
  await see(page, 'Open this page in Safari or Chrome first')
  // Telegram's browser has an ordinary name.
  const other = await phone(null, '/privacy', android)
  await other.context().addInitScript(() => { window.TelegramWebviewProxy = {} })
  await other.goto(`${app}/`)
  await offer(other).getByRole('button', { name: 'Install' }).click()
  await see(other, "it can't be installed from here")
})

test('on a computer it is in Settings only', async () => {
  const page = await phone('joel', '/')
  await see(page, 'Your week')
  await page.waitForLoadState('networkidle')
  expect(await offer(page).count()).toBe(0)
  await page.goto(`${app}/settings`)
  await press(page, 'Install Glow Gen')
  await see(page, 'Chrome or Edge')
})

test('the browser finds nothing wrong with installing it, and every picture it shows is there', async () => {
  const page = await phone(null)
  const browser = await page.context().newCDPSession(page)
  // A private window is the one thing in the way here.
  const { installabilityErrors } = await browser.send('Page.getInstallabilityErrors')
  expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito')).toEqual([])
  const { screenshots, description } = await (await page.request.get(`${app}/manifest.webmanifest`)).json()
  expect(description.length).toBeGreaterThan(20)
  for (const { src, sizes, form_factor } of screenshots) {
    const size = await page.evaluate(async (src) => { const img = new Image(); img.src = src; await img.decode(); return [img.naturalWidth, img.naturalHeight] }, src)
    expect(size.join('x'), src).toBe(sizes)
    expect(form_factor).toBe(size[0] > size[1] ? 'wide' : 'narrow')
  }
  expect(screenshots.length).toBeGreaterThan(2)
})
