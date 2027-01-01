// Every page, on every kind of screen: small phones, phones on their side, tablets, computers and TVs.
import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { sql } from '../access/world.js'
import { closePhones, phone, press, see } from './browser.js'
import { fill } from './everything.js'
import { isTv, next } from '../../src/lib/remote.js'
import { times } from '../../src/lib/size.js'

const SIZES = {
  'a very small phone': [280, 653], 'a small phone': [320, 568], 'a phone': [390, 844], 'a big phone': [440, 956],
  'a phone on its side': [667, 375], 'a big phone on its side': [932, 430], 'a folding phone, open': [712, 800], 'half a tablet': [540, 720],
  'a small tablet': [600, 960], 'a tablet': [768, 1024], 'a big tablet': [1024, 1366], 'a tablet on its side': [1180, 820], 'a small tablet on its side': [960, 600],
  'a laptop': [1366, 768], 'a low window': [1280, 420], 'a computer': [1920, 1080], 'a big screen': [2560, 1440], 'a very wide screen': [3440, 1440], 'a 4K screen': [3840, 2160],
}
const TVS = { 'an old TV': [960, 540], 'a small TV': [1280, 720], 'a TV': [1920, 1080], 'a 4K TV': [3840, 2160] }
const TV = { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager' }
const MENU = ['home', 'homeLeader', 'cell', 'cellLeader', 'quizzes', 'quizzesMember', 'results', 'worship', 'worshipLeader']
const OUTSIDE = ['join', 'privacy', 'password', 'locked']

let pages
beforeAll(async () => { pages = await fill() }, 60000)
afterEach(closePhones)

// What is wrong with how a page fits, in words. Runs in the browser.
function faults({ name, menu, outside }) {
  const found = [], wide = document.documentElement.clientWidth
  const who = (el) => `${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className} "${(el.innerText || el.ariaLabel || el.name || '').slice(0, 30)}"`
  if (document.documentElement.scrollWidth > wide) found.push(`scrolls sideways by ${document.documentElement.scrollWidth - wide}`)
  if (!document.querySelector('h1, .verse')) found.push('nothing on it')
  const shown = [...document.querySelectorAll('nav')].filter((n) => n.getClientRects().length)
  const want = name.startsWith('console') || (!outside && matchMedia('(min-width: 960px)').matches) || menu ? 1 : 0
  if (shown.length !== want) found.push(`${shown.length} menus, not ${want}`)
  const scrolls = (el) => { for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth) return true; return false }
  const presses = [...document.querySelectorAll('a, button, input, select, textarea, summary')].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !scrolls(el))
  for (const el of presses) {
    const box = el.getBoundingClientRect()
    if (box.width < 2) continue // Only heard, not seen.
    if (box.left < -1 || box.right > innerWidth + 1) found.push(`cut off: ${who(el)}`)
    if (el.matches('.button, .chip, .tile, .line') && el.scrollWidth > el.clientWidth + 2) found.push(`words run out of ${who(el)}`)
  }
  // At the very end of the page nothing may lie on top of the last thing to press.
  scrollTo(0, 1e6)
  const last = presses.filter((el) => el.closest('.sheet') && !el.closest('nav, .ask-bar') && el.getBoundingClientRect().width > 2).at(-1)
  if (last) {
    const box = last.getClientRects()[0]
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (top && !last.contains(top) && !top.contains(last)) found.push(`${who(top)} covers ${who(last)}`)
  }
  scrollTo(0, 0)
  return found
}

async function lookAt(names, sizes, options) {
  const wrong = []
  const left = [...names]
  const one = async () => {
    for (let name; (name = left.shift());) {
      const [who, path] = pages[name]
      const page = await phone(who, path, options)
      await page.waitForLoadState('networkidle')
      for (const [screen, [width, height]] of Object.entries(sizes)) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
        const found = await page.evaluate(faults, { name, menu: MENU.includes(name), outside: OUTSIDE.includes(name) })
        wrong.push(...found.map((f) => `${name} on ${screen}: ${f}`))
      }
      // The page itself must still be there: turning a phone must not break it.
      if (await page.getByText(/That didn't work|出错了|没有成功/).count()) wrong.push(`${name} broke`)
      await page.context().close()
    }
  }
  await Promise.all([one(), one(), one()])
  return wrong
}

describe('Every size', () => {
  test('every page fits every screen', async () => {
    expect(await lookAt(Object.keys(pages), SIZES)).toEqual([])
  }, 170000)

  test('every page fits in Chinese', async () => {
    const some = Object.fromEntries(['a very small phone', 'a phone on its side', 'a tablet', 'a small tablet on its side', 'a computer'].map((s) => [s, SIZES[s]]))
    await sql(`update profiles set language = 'zh-Hans'`)
    try {
      expect(await (await phone('joel', '/', { locale: 'zh-CN' })).getByText('这一周').first().innerText()).toBeTruthy()
      expect(await lookAt(Object.keys(pages), some, { locale: 'zh-CN' })).toEqual([])
    } finally { await sql(`update profiles set language = 'en'`) }
  }, 120000)

  test('every page fits a TV', async () => {
    expect(await lookAt(Object.keys(pages), TVS, TV)).toEqual([])
  }, 120000)

  test('a wide screen shows two columns side by side, and a phone one', async () => {
    const page = await phone(...pages.home)
    const sides = () => page.locator('.halves > .half').evaluateAll((all) => all.map((half) => { const box = [...half.querySelectorAll('*')].find((el) => el.getBoundingClientRect().height).getBoundingClientRect(); return [Math.round(box.x), Math.round(box.y)] }))
    await see(page, 'Your week'); await see(page, 'Prayer wall')
    const [[x1, y1], [x2, y2]] = await sides()
    expect([x1 === x2, y2 > y1]).toEqual([true, true])
    await page.setViewportSize({ width: 1366, height: 768 })
    const [[a], [b]] = await sides()
    expect(b - a).toBeGreaterThan(400)
  })

  test('the button at the bottom is as wide as what is above it, beside the menu too', async () => {
    const page = await phone(...pages.prayer)
    await page.locator('.prayer').first().waitFor()
    for (const [width, height] of [[390, 844], [768, 1024], [960, 600], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width, height })
      const sides = await page.evaluate(() => ['.prayer', '.ask-bar .button'].map((one) => { const box = document.querySelector(one).getBoundingClientRect(); return [Math.round(box.left), Math.round(box.right)] }))
      expect(Math.abs(sides[0][0] - sides[1][0]) + Math.abs(sides[0][1] - sides[1][1]), `${width}: ${sides}`).toBeLessThanOrEqual(2)
    }
  })

  test('the sky reaches behind the round corners, however long the words above are', async () => {
    const page = await phone(...pages.results, { viewport: { width: 844, height: 390 } })
    await page.locator('.my-score').waitFor()
    for (const [width, height] of [[844, 390], [667, 375]]) {
      await page.setViewportSize({ width, height })
      expect(await page.evaluate(() => document.querySelector('.scene').getBoundingClientRect().bottom - document.querySelector('.sheet').getBoundingClientRect().top)).toBeGreaterThanOrEqual(32)
    }
  })

  test('no word on a tile is broken in two', async () => {
    const page = await phone(...pages.home)
    await see(page, 'Glow Generation 2027')
    for (const width of [700, 744, 768, 960, 1024, 1366]) {
      await page.setViewportSize({ width, height: 900 })
      const broken = await page.locator('.tile strong').evaluateAll((all) => all.flatMap((el) => {
        const text = el.firstChild, range = document.createRange()
        return [...text.data.matchAll(/\S+/g)].filter((word) => { range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length); return range.getClientRects().length > 1 }).map(String)
      }))
      expect([width, broken]).toEqual([width, []])
    }
  })

  test('things are drawn by the size of the window, and Ctrl and + always makes them larger', () => {
    const drawn = (wide, high, ctrl = 1) => times({ tv: false, outer: [wide, high], inner: [wide / ctrl, (high - 90) / ctrl] })
    expect([[390, 844], [1366, 768], [1920, 1040], [2560, 1440], [3840, 2160]].map((size) => drawn(...size))).toEqual([1, 1, 1.2, 1.5, 2.2])
    for (const size of [[1920, 1040], [2560, 1440], [3840, 2160]]) {
      const seen = [1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4].map((ctrl) => drawn(...size, ctrl) * ctrl)
      for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThan(seen[i - 1])
    }
    expect([960, 1280, 1920, 3840].map((wide) => times({ tv: true, outer: [0, 0], inner: [wide, wide * 9 / 16] }))).toEqual([1, 1.25, 1.75, 3.5])
  })

  test('the app may turn with the phone or tablet', () => {
    expect(JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')).orientation).toBe('any')
  })
})

describe('The menu beside the page', () => {
  test('opens each part, and shows where they are', async () => {
    const page = await phone('joel', '/', { viewport: { width: 1366, height: 768 } })
    const menu = page.locator('.app-side')
    for (const [name, path] of [['Quiz', '/quiz'], ['Worship', '/worship'], ['Cell', '/cell'], ['Home', '/'], ['Settings', '/settings']]) {
      await menu.getByRole('link', { name, exact: true }).click()
      await expect.poll(() => new URL(page.url()).pathname).toBe(path)
      // The title has the focus, so a screen reader says where they are.
      await expect.poll(() => page.evaluate(() => document.activeElement.tagName)).toBe('H1')
      if (name !== 'Settings') expect(await menu.locator('[aria-current="page"]').innerText()).toBe(name)
    }
  })

  test('paper is the same size whatever screen it is printed from', async () => {
    const page = await phone(...pages.contacts, { viewport: { width: 2560, height: 1440 } })
    await page.locator('h1').waitFor()
    const zoom = () => page.evaluate(() => getComputedStyle(document.documentElement).zoom)
    expect(await zoom()).toBe('1.5')
    await page.emulateMedia({ media: 'print' })
    expect(await zoom()).toBe('1')
  })

  test('Settings opens at its top, however far down they were', async () => {
    const page = await phone(...pages.homeLeader, { viewport: { width: 1366, height: 625 } })
    await see(page, 'Your week')
    await page.evaluate(() => scrollTo(0, 1e6))
    await page.locator('.app-side').getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('the attendance chart tells of the meeting that was pressed, however large it is drawn', async () => {
    const page = await phone(...pages.trendsOne, { viewport: { width: 1920, height: 1080 } })
    const columns = page.locator('.columns').first().locator(':scope > span')
    await columns.first().waitFor()
    for (let i = 0; i < await columns.count(); i++) {
      const box = await columns.nth(i).boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3)
      expect(await columns.evaluateAll((all) => all.findIndex((c) => c.className === 'now'))).toBe(i)
    }
  })

  test('asks before throwing away what was typed, then goes where they were going', async () => {
    const page = await phone('gabriel', '/news/new', { viewport: { width: 1366, height: 768 } })
    await page.getByLabel('Title', { exact: true }).fill('Hello')
    await page.locator('.app-side').getByRole('link', { name: 'Worship', exact: true }).click()
    await see(page, 'Leave without saving?')
    await press(page, 'Close')
    expect([new URL(page.url()).pathname, await page.getByLabel('Title', { exact: true }).inputValue()]).toEqual(['/news/new', 'Hello'])
    await page.locator('.app-side').getByRole('link', { name: 'Worship', exact: true }).click()
    await press(page, 'Leave')
    await expect.poll(() => new URL(page.url()).pathname).toBe('/worship')
  })

  test('what was typed stays when the screen is turned', async () => {
    const page = await phone('gabriel', '/news/new', { viewport: { width: 820, height: 1180 } })
    await page.getByLabel('Title', { exact: true }).fill('Hello')
    for (const [width, height] of [[1180, 820], [820, 1180], [1180, 820]]) {
      await page.setViewportSize({ width, height })
      await page.locator('.app-side').waitFor({ state: width > 960 ? 'visible' : 'detached' })
      expect(await page.getByLabel('Title', { exact: true }).inputValue()).toBe('Hello')
    }
  })
})

describe('A TV', () => {
  const drawn = (page) => page.getByText('Your week').evaluate((el) => el.getBoundingClientRect().height)
  const at = (page) => page.evaluate(() => (document.activeElement.innerText || document.activeElement.ariaLabel || '').trim().split('\n')[0])

  test('is known by the name of its browser', () => {
    for (const name of [TV.userAgent, 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 85.0.4183.93/6.5 TV Safari/537.36', 'Mozilla/5.0 (Linux; Android 9; AFTT) AppleWebKit/537.36', 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K) AppleWebKit/537.36', 'Mozilla/5.0 (PlayStation; PlayStation 5/8.00) AppleWebKit/605.1.15']) expect([name, isTv(name)]).toEqual([name, true])
    for (const name of ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1', 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', 'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36']) expect([name, isTv(name)]).toEqual([name, false])
  })

  test('draws everything larger than a computer does', async () => {
    const viewport = { width: 1920, height: 1080 }
    const tv = await phone(...pages.home, { ...TV, viewport }), computer = await phone(...pages.home, { viewport })
    await see(tv, 'Your week'); await see(computer, 'Your week')
    expect(await drawn(tv) / await drawn(computer)).toBeGreaterThan(1.4)
  })

  test('the arrows of the remote move around, and OK opens', async () => {
    const page = await phone(...pages.home, { ...TV, viewport: { width: 1920, height: 1080 } })
    await see(page, 'Your week')
    await page.locator('.app-side a').first().focus()
    await page.keyboard.press('ArrowDown')
    expect(await at(page)).toBe('Quiz')
    await page.keyboard.press('ArrowUp')
    expect(await at(page)).toBe('Home')
    await page.keyboard.press('ArrowRight')
    expect(await page.evaluate(() => Boolean(document.activeElement.closest('.screen')))).toBe(true)
    await page.getByRole('link', { name: 'Prayer wall' }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).pathname).toBe('/prayer')
  })

  test('the arrows reach everything there is to press, on every page', async () => {
    const wrong = [], left = Object.keys(pages)
    const one = async () => {
      for (let name; (name = left.shift());) {
        const page = await phone(...pages[name], { ...TV, viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' })
        await page.waitForLoadState('networkidle')
        // Lists that are closed at first are opened, except one, which the arrows pass over.
        const missed = await page.evaluate(() => {
          ;[...document.querySelectorAll('details')].slice(1).forEach((list) => { list.open = true })
          const all = [...document.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary')].filter((el) => el.getClientRects().length && el.checkVisibility() && getComputedStyle(el).visibility !== 'hidden')
          const reached = new Set([all[0]]), todo = [all[0]]
          while (todo.length) {
            const from = todo.pop()
            for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) {
              from.focus({ preventScroll: true }); from.scrollIntoView({ block: 'center', behavior: 'instant' })
              // Where there is nothing near, the page scrolls, and pressing again goes on from there.
              for (let i = 0; i < 12 && document.activeElement === from; i++) {
                from.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
                if (!/Up|Down/.test(key)) break
              }
              const to = document.activeElement
              if (!reached.has(to)) { reached.add(to); todo.push(to) }
            }
          }
          return all.filter((el) => !reached.has(el)).map((el) => (el.innerText || el.ariaLabel || el.tagName).slice(0, 40))
        })
        if (missed.length) wrong.push(`${name}: ${missed.join(', ')}`)
        await page.context().close()
      }
    }
    await Promise.all([one(), one(), one()])
    expect(wrong).toEqual([])
  }, 120000)

  test('the arrows stay inside an open box, and never change a list by accident', async () => {
    const page = await phone('gabriel', '/news/new', { ...TV, viewport: { width: 1920, height: 1080 } })
    const list = page.getByLabel('Who is it for?')
    const before = await list.inputValue()
    await list.focus()
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp')
    await list.focus()
    await page.keyboard.press('ArrowDown')
    expect(await list.inputValue()).toBe(before)
    await page.getByLabel('Title', { exact: true }).fill('Hello')
    await page.locator('.app-side').getByRole('link', { name: 'Quiz', exact: true }).click()
    await see(page, 'Leave without saving?')
    for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight']) {
      await page.keyboard.press(key)
      expect(await page.evaluate(() => Boolean(document.activeElement.closest('dialog')) || document.activeElement === document.body)).toBe(true)
    }
    await press(page, 'Leave')
  })

  test('OK ticks a box, and does not send the form', async () => {
    const page = await phone('joel', '/prayer', { ...TV, viewport: { width: 1920, height: 1080 } })
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('Only by remote')
    const hide = page.getByRole('dialog').getByRole('checkbox').last()
    await hide.focus()
    const was = await hide.isChecked()
    await page.keyboard.press('Enter')
    expect(await hide.isChecked()).toBe(!was)
    expect(await sql(`select 1 from prayer_requests where body = 'Only by remote'`)).toEqual([])
  })

  test('OK opens a date or a time for changing, and closes it again, and opens a list', async () => {
    const page = await phone(...pages.serviceTime, { ...TV, viewport: { width: 1920, height: 1080 } })
    const day = page.locator('input[type="date"]').first()
    await day.waitFor()
    const was = await day.inputValue(), address = page.url()
    await day.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowUp')
    const now = await day.inputValue()
    expect(now).not.toBe(was)
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    expect([await day.inputValue(), page.url(), await day.evaluate((el) => el === document.activeElement)]).toEqual([now, address, false])

    const page2 = await phone('gabriel', '/news/new', { ...TV, viewport: { width: 1920, height: 1080 } })
    const list = page2.getByLabel('Who is it for?')
    await list.focus()
    const first = await list.inputValue()
    await page2.keyboard.press('Enter'); await page2.waitForTimeout(300)
    expect(await page2.evaluate(() => document.activeElement.matches('select:open'))).toBe(true)
    expect([await list.inputValue(), new URL(page2.url()).pathname]).toEqual([first, '/news/new'])
    await page2.keyboard.press('Escape')
    expect(await page2.getByText('Leave without saving?').count()).toBe(0)
  })

  test('OK in a line of typing does not send the form, and OK on its button does', async () => {
    const page = await phone(...pages.cellDetails, { ...TV, viewport: { width: 1920, height: 1080 } })
    const name = page.getByLabel('Cell name', { exact: true }), address = page.url()
    await name.focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(400)
    expect(page.url()).toBe(address)
    await page.getByRole('button', { name: /^Save/ }).focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.url()).not.toBe(address)
  })

  test('up and down stay on the page, and left goes to the menu', async () => {
    const page = await phone(...pages.privacy, { ...TV, viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' })
    await page.locator('h1').waitFor()
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(500)

    const other = await phone(...pages.sermon, { ...TV, viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' })
    await other.locator('.screen a').first().focus()
    const inMenu = () => other.evaluate(() => Boolean(document.activeElement.closest('.side')))
    for (let i = 0; i < 12; i++) { await other.keyboard.press(i < 8 ? 'ArrowDown' : 'ArrowUp'); expect(await inMenu()).toBe(false) }
    await other.keyboard.press('ArrowLeft'); await other.keyboard.press('ArrowLeft'); await other.keyboard.press('ArrowLeft')
    expect(await inMenu()).toBe(true)
  })

  test('on a computer the arrows still scroll', async () => {
    const page = await phone(...pages.home, { viewport: { width: 1366, height: 768 } })
    await see(page, 'Your week')
    await page.locator('.app-side a').first().focus()
    await page.keyboard.press('ArrowDown')
    expect(await at(page)).toBe('Home')
  })

  test('the nearest thing straight ahead is chosen', () => {
    const box = (left, top, width = 100, height = 40) => ({ left, top, width, height, right: left + width, bottom: top + height })
    const from = box(0, 0)
    expect(next(from, [box(0, 200), box(0, 60), box(300, 50)], [0, 1])).toBe(1)
    expect(next(from, [box(0, 60), box(400, 0), box(120, 300)], [1, 0])).toBe(1)
    expect(next(from, [box(0, 60)], [0, -1])).toBe(-1)
    // Beside it, not the wide one above that also reaches further left.
    expect(next(box(300, 100, 280), [box(0, 40, 580), box(0, 100, 280)], [-1, 0])).toBe(1)
  })
})

describe('An older browser', () => {
  test('without the newer functions, every page still opens', async () => {
    const names = ['homeLeader', 'worshipLeader', 'roster', 'trends', 'plan', 'sermon', 'camp', 'album', 'cellLeader', 'quiz', 'console']
    await Promise.all(names.map(async (name) => {
      const [who] = pages[name]
      const page = await phone(who, '/privacy')
      await page.context().addInitScript(() => {
        for (const [on, gone] of [[HTMLDialogElement.prototype, ['showModal', 'close']], [Array.prototype, ['at', 'findLast', 'toReversed']], [String.prototype, ['at']], [Object, ['hasOwn']], [Crypto.prototype, ['randomUUID']]]) for (const n of gone) delete on[n]
        window.stripped = [].at === undefined && crypto.randomUUID === undefined
      })
      await page.goto(new URL(pages[name][1], page.url()).href)
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => [window.stripped, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(crypto.randomUUID()), [1, 2, 3].at(-1), [3, 4, 5].findLast((n) => n < 5), [1, 2].toReversed().join()])).toEqual([true, true, 3, 4, '2,1'])
      expect(await page.getByText("That didn't work").count()).toBe(0)
      expect(await page.locator('h1, .verse').count()).toBeGreaterThan(0)
    }))
  }, 60000)

  test('and a box still opens, takes what is typed, and closes', async () => {
    const page = await phone('joel', '/privacy')
    await page.context().addInitScript(() => { for (const n of ['showModal', 'close']) delete HTMLDialogElement.prototype[n] })
    await page.goto(new URL('/settings', page.url()).href)
    await page.getByRole('button', { name: /Change name/ }).click()
    const box = page.locator('dialog[open].stand-in')
    await box.getByRole('textbox').fill('joel')
    await box.getByRole('button', { name: 'Close', exact: true }).click()
    await box.waitFor({ state: 'detached' })
    await see(page, 'Change picture')
  })
})
