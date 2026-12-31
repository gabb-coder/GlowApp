import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { asked, putAnswers, putQuiz, RIGHT } from '../access/mark2.js'
import { makeAdult, makeTeen, putEvent, putSignup } from '../access/events.js'
import { giveParts, putService } from '../access/worship.js'
import { putWeeks } from '../access/weeks.js'
import { putPrayer } from '../access/prayers.js'
import { as, id, ok, sql, world } from '../access/world.js'
import { inputDate, serviceTitle, shortDate } from '../../src/lib/dates.js'
import { books } from '../../src/text/books.js'
import { verses } from '../../src/text/verses.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const { cells, codes, meetings } = world
const YEAR = new Date().getFullYear()
afterEach(closePhones)

async function fillJoin(page, { code = codes.Lantern, year, name, email, password = 'their-own-pass-1' }) {
  await page.getByLabel('Invite code').fill(code)
  await page.getByLabel('Year of birth').fill(String(year))
  await page.getByLabel('Name', { exact: true }).fill(name)
  if (email) await page.getByLabel('Email', { exact: true }).fill(email)
  if (email) await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('checkbox').check()
}

// What a browser does to a page it translates: every piece of text is moved inside a new element.
const translate = (page) => page.evaluate(() => {
  const walk = document.createTreeWalker(document.getElementById('root'), NodeFilter.SHOW_TEXT)
  const pieces = []
  while (walk.nextNode()) pieces.push(walk.currentNode)
  for (const piece of pieces) {
    const font = document.createElement('font')
    piece.replaceWith(font)
    font.append(piece)
  }
})

test('no secret key is in the built files', () => {
  const files = readdirSync('dist-test', { recursive: true }).filter((f) => /\.(js|css|html|webmanifest)$/.test(f))
  expect(files.length).toBeGreaterThan(3)
  for (const f of files) {
    const text = readFileSync(`dist-test/${f}`, 'utf8')
    // The key word itself is in Supabase's own code, so look for a whole key.
    expect(text, f).not.toMatch(/sb_secret_[A-Za-z0-9]/)
    for (const token of text.match(/eyJ[\w-]+\.eyJ[\w-]+/g) ?? []) {
      expect(JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).role, f).not.toBe('service_role')
    }
  }
})

test('it can be added to the home screen', async () => {
  const page = await phone(null)
  const manifest = await (await page.request.get(`${app}/manifest.webmanifest`)).json()
  expect(manifest.display).toBe('standalone')
  const [tab, notice] = [readFileSync('index.html', 'utf8').match(/rel="icon" href="([^"]+)/)[1], readFileSync('public/sw.js', 'utf8').match(/icon: '([^']+)/)[1]]
  for (const icon of [...manifest.icons.map((i) => i.src), '/apple-touch-icon.png', tab, notice]) {
    expect((await page.request.get(app + icon)).headers()['content-type']).toBe('image/png')
  }
})

// Presses a part in the console's menu.
const part = (page, name) => page.locator('.console nav').getByRole('link', { name, exact: true }).click()

describe('Joining', () => {
  test('an adult joins with a code and gets in', async () => {
    const page = await phone(null)
    await page.getByLabel('Year of birth').fill('2000')
    expect(await page.getByLabel("Parent or guardian's phone").count()).toBe(0)
    await fillJoin(page, { year: 2000, name: 'Ruth Lau', email: 'ruth@example.com' })
    await press(page, 'Create account')
    await see(page, 'Your week')
    await see(page, 'Lantern cell')
  })

  test('a wrong invite code lets nobody in, and can be put right', async () => {
    const page = await phone(null)
    await fillJoin(page, { code: 'LANTERN-WRONG1', year: 2000, name: 'Nathan', email: 'nathan@example.com' })
    await press(page, 'Create account')
    await see(page, "That invite code doesn't work")
    expect(await sql(`select 1 from profiles p join auth.users u using (id) where u.email = 'nathan@example.com'`)).toEqual([])
    await page.getByLabel('Invite code').fill(codes.Lantern.toLowerCase())
    await press(page, 'Create account')
    await see(page, 'Your week')
  })

  test('under 18 stays locked on every page until the parent approves', async () => {
    const teen = await phone(null)
    await fillJoin(teen, { year: YEAR - 14, name: 'Micah Foo', email: 'micah@example.com' })
    await see(teen, "You're under 18")
    await press(teen, 'Ask my parent to approve')
    await see(teen, 'Enter your parent or guardian')
    await teen.getByLabel("Parent or guardian's phone").fill('012-999 8888')
    await press(teen, 'Ask my parent to approve')
    await see(teen, 'Waiting for your parent')
    for (const path of ['/cell', '/console', '/console/features', '/console/backups', '/cell/meeting']) {
      await teen.goto(app + path)
      await see(teen, 'Waiting for your parent')
      expect(await teen.getByText('Mark 2:1-12').count()).toBe(0)
    }

    // The leader is reminded, makes the link, and WhatsApp opens to the parent's number.
    const leader = await phone('rachel')
    await leader.getByRole('link', { name: 'Micah Foo is waiting for a parent Send the parent a link' }).click()
    const row = leader.locator('.rows .rows', { hasText: 'Micah Foo' })
    await row.getByRole('button', { name: 'Send to parent' }).click()
    const whatsapp = new URL(await row.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href'))
    expect(whatsapp.origin + whatsapp.pathname).toBe('https://wa.me/60129998888')
    const link = whatsapp.searchParams.get('text').match(/http\S+/)[0]
    expect(link).toMatch(/\/parent#[0-9a-f]{64}$/)

    // Anyone who leads the cell can see it is done, so nobody stops a good link with another.
    const later = await phone('rachel', '/cell')
    const again = later.locator('.rows .rows', { hasText: 'Micah Foo' })
    await again.getByText('It works for 7 days.').waitFor()
    await again.getByRole('button', { name: 'Make a new link' }).waitFor()
    await later.getByRole('link', { name: 'Home' }).click()
    await see(later, 'Your week')
    await later.waitForLoadState('networkidle')
    expect(await later.getByText('Micah Foo is waiting').count()).toBe(0)

    // The parent answers on their own phone, with no account.
    const parent = await phone(null, link.replace(app, ''))
    await see(parent, 'Micah Foo would like to join Glow Gen, in Lantern cell')
    await press(parent, 'Yes, I approve')
    await see(parent, 'Enter your name first')
    await parent.getByLabel('Your name').fill('Mr Foo')
    await translate(parent)
    await press(parent, 'Yes, I approve')
    await see(parent, "Micah Foo's account is open")
    await parent.reload()
    await see(parent, "This link doesn't work any more")

    await press(teen, 'Check again')
    await see(teen, 'Mark 2:1-12')
  })

  test('nobody signed in to Glow Gen can answer for the parent, in the app either', async () => {
    const leader = await phone('rachel', '/cell')
    const row = leader.locator('.rows .rows', { hasText: 'sam' })
    await row.getByRole('button', { name: 'Send to parent' }).click()
    const href = await row.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href')
    const path = `/parent${decodeURIComponent(href).match(/#[0-9a-f]{64}/)[0]}`
    for (const who of ['rachel', 'sam']) {
      const page = await phone(who, path)
      await page.getByLabel('Your name').fill('Fake Parent')
      await press(page, 'Yes, I approve')
      await see(page, 'Someone is signed in to Glow Gen on this phone')
      page.problems.length = 0 // the browser notes the refusal
    }
    await stored(`select status::text from profiles where id = $1`, [id('sam')], [{ status: 'waiting_for_parent' }])
    const parent = await phone(null, path)
    await parent.getByLabel('Your name').fill('Mrs Wong')
    await press(parent, "No, I don't approve")
    await see(parent, 'account stays closed')
    await see(parent, 'contact the youth team')
  })

  test('nothing typed is left on a shared phone, least of all a password', async () => {
    const page = await phone(null)
    await fillJoin(page, { year: YEAR - 14, name: 'Someone Young', email: 'young@example.com' })
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/Young|young|pass/)
    await page.reload()
    expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe('')
    expect(await page.getByLabel('Password', { exact: true }).inputValue()).toBe('')
    expect(await page.getByRole('checkbox').isChecked()).toBe(false)
  })

  test('reading the privacy notice keeps the tick, and the screen can be read in either language', async () => {
    const page = await phone(null)
    await page.getByRole('checkbox').check()
    await page.getByRole('link', { name: 'Privacy notice' }).click()
    await page.goBack()
    expect(await page.getByRole('checkbox').isChecked()).toBe(true)
    await press(page, 'Create account')
    await see(page, 'Enter your invite code')
    await press(page, '中文')
    await page.getByLabel('邀请码').waitFor()
    expect(await page.getByText('Enter your invite code').count()).toBe(0)
    expect(await page.getByRole('alert').filter({ hasText: /\S/ }).count()).toBe(0)
  })

  test('a page the browser has translated can still change', async () => {
    const page = await phone(null)
    await page.getByLabel('Invite code').waitFor()
    for (const press of ['Sign in', 'Join with a code']) {
      await translate(page)
      await page.getByRole('button', { name: press }).last().click()
      await page.getByLabel('Invite code').waitFor({ state: press === 'Sign in' ? 'detached' : 'visible' })
    }
  })

  test('the privacy notice opens at the top', async () => {
    const page = await phone(null, '/', { viewport: { width: 320, height: 568 } })
    await page.getByRole('link', { name: 'Privacy notice' }).scrollIntoViewIfNeeded()
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(50)
    await page.getByRole('link', { name: 'Privacy notice' }).click()
    await page.getByRole('heading', { name: 'Privacy notice' }).waitFor()
    expect(await page.evaluate(() => scrollY)).toBe(0)
  })

  test('a connection lost just after joining is not mistaken for not having joined', async () => {
    const page = await phone(null)
    await fillJoin(page, { year: 2000, name: 'Paul Seah', email: 'paul@example.com' })
    let joined = false
    await page.route('**/rest/v1/rpc/join_with_invite*', (route) => { joined = true; return route.fallback() })
    await page.route('**/rest/v1/profiles*', (route) => (joined ? route.abort() : route.fallback()))
    await press(page, 'Create account')
    await page.getByText('Check your connection').waitFor({ timeout: 20000 })
    expect(await page.getByText("You haven't joined yet").count()).toBe(0)
    await page.unroute('**/rest/v1/profiles*')
    await press(page, 'Create account')
    await see(page, 'Your week')
    page.problems.length = 0
  })

  test('a wrong password, a short one and an email in use are each explained', async () => {
    const page = await phone(null)
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('joel@example.com')
    await press(page, 'Sign in')
    await see(page, 'Enter your password')
    await page.getByLabel('Password', { exact: true }).fill('not-the-password')
    await press(page, 'Sign in')
    await see(page, "That email and password don't match")
    await press(page, 'New here? Join with a code')
    expect(await page.getByText("don't match").count()).toBe(0)
    await fillJoin(page, { year: 2000, name: 'Not Joel', email: 'joel@example.com', password: 'short' })
    await press(page, 'Create account')
    await see(page, 'Choose a password with 8 characters')
    await page.getByLabel('Password', { exact: true }).fill('not-the-password')
    await press(page, 'Create account')
    await see(page, 'This email already has an account')
    await page.getByLabel('Email', { exact: true }).fill('mei@@gmail.com')
    await press(page, 'Create account')
    await see(page, 'Enter your email address')
    const typed = page.getByLabel('Password', { exact: true })
    expect(await typed.getAttribute('type')).toBe('password')
    await press(page, 'Show Password')
    expect(await typed.getAttribute('type')).toBe('text')
    page.problems.length = 0 // the browser notes the refusals
  })

  test('a long email does not push the way out off a small phone', async () => {
    const page = await phone(null, '/', { viewport: { width: 320, height: 640 } })
    await fillJoin(page, { code: 'NOPE', year: 2000, name: 'Chris', email: 'christopher_tanweiming279@student.monash-example.com' })
    await press(page, 'Create account')
    const out = page.getByRole('button', { name: 'Use a different email' })
    const box = await out.boundingBox()
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    await out.click()
    await page.getByLabel('Email', { exact: true }).waitFor()
  })

  test('someone turning 18 this year is not told they are under 18', async () => {
    const page = await phone(null)
    await page.getByLabel('Year of birth').fill(String(YEAR - 18))
    await see(page, 'You may still be under 18 this year')
    await page.getByLabel('Year of birth').fill(String(YEAR - 17))
    await see(page, "You're under 18, so")
  })
})

describe('Cell page', () => {
  const mine = `select answer from meeting_replies where meeting_id = $1 and person_id = $2`

  test('shows the next meeting and saves "I\'m coming"', async () => {
    const page = await phone('hannah', '/cell')
    await see(page, 'Mark 2:1-12')
    await see(page, 'What did the four friends risk?')
    await see(page, 'Lantern house')
    const no = page.getByRole('button', { name: 'Not this week' })
    expect(await no.getAttribute('aria-pressed')).toBe('true')
    await press(page, "I'm coming")
    await page.getByRole('button', { name: "You're coming" }).waitFor()
    await stored(mine, [meetings.Lantern, id('hannah')], [{ answer: 'coming' }])
    await page.waitForTimeout(1100)
    await press(page, "You're coming") // again takes it back
    await page.getByRole('button', { name: "I'm coming" }).waitFor()
    await stored(mine, [meetings.Lantern, id('hannah')], [])
    await no.click()
    await stored(mine, [meetings.Lantern, id('hannah')], [{ answer: 'not_this_week' }])
  })

  test('each page says its name, and is read out from its title', async () => {
    const page = await phone('joel')
    await see(page, 'Your week')
    expect(await page.title()).toBe('Glow Gen')
    await page.getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor()
    await expect.poll(() => page.title()).toBe('Settings, Glow Gen')
    expect(await page.evaluate(() => document.activeElement.textContent)).toBe('Settings')
  })

  test('a leader is asked before a form they changed is thrown away', async () => {
    const page = await phone('rachel', '/cell')
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await page.getByLabel('Date').waitFor()
    expect(await page.getByText('everyone is asked again').count()).toBe(0)
    const day = await page.getByLabel('Date').inputValue()
    await page.getByLabel('Date').fill(`${YEAR + 2}-01-01`)
    await see(page, 'On a new day, everyone is asked again.')
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'Leave without saving?')
    await page.mouse.click(10, 10)
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByLabel('Date').fill(day)
    await page.getByRole('link', { name: 'Back' }).click() // as it was, so there is nothing to ask
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await page.getByLabel('Place', { exact: true }).fill('Somewhere else')
    await page.getByRole('link', { name: 'Back' }).click()
    await press(page, 'Leave')
    await page.getByRole('link', { name: 'Change this meeting' }).waitFor()
    expect(await page.getByText('Somewhere else').count()).toBe(0)

    // The phone's own back button asks too, and what was typed is still there.
    await page.getByRole('link', { name: 'Cell details' }).click()
    await page.getByLabel('Place', { exact: true }).fill('Somewhere else')
    for (let i = 0; i < 2; i++) {
      await page.goBack()
      await see(page, 'Leave without saving?')
      await press(page, 'Close')
      expect(new URL(page.url()).pathname).toBe('/cell/details')
      expect(await page.getByLabel('Place', { exact: true }).inputValue()).toBe('Somewhere else')
    }
    await page.goBack()
    await press(page, 'Leave')
    await page.getByRole('link', { name: 'Change this meeting' }).waitFor()
    await page.getByRole('link', { name: 'Home' }).click()
    await see(page, 'Your week')
    await page.goBack() // nothing is unsaved now, so nothing asks
    await page.getByRole('link', { name: 'Change this meeting' }).waitFor()
  })

  test('a double tap does not take the answer back', async () => {
    const page = await phone('joel', '/cell')
    const no = page.getByRole('button', { name: 'Not this week' })
    await no.click()
    await page.locator('[aria-pressed=true]', { hasText: 'Not this week' }).waitFor()
    await no.click()
    await page.waitForTimeout(300)
    await stored(mine, [meetings.Lantern, id('joel')], [{ answer: 'not_this_week' }])
    // Someone using a keyboard keeps their place.
    expect(await page.evaluate(() => document.activeElement.textContent)).toBe('Not this week')
  })

  test("another cell's page shows nothing, whatever is typed in the address", async () => {
    const page = await phone('joel', `/cell?cell=${cells.Cedar}`)
    await see(page, "You're not in a cell yet")
    expect(await page.getByText('Cedar').count()).toBe(0)
  })

  test('a member has no leader tools, by button or by address', async () => {
    const page = await phone('joel', '/cell')
    await see(page, 'Mark 2:1-12')
    expect(await page.getByText('For leaders').count()).toBe(0)
    for (const path of ['/console', '/console/changes', `/cell/meeting?cell=${cells.Lantern}`, `/cell/details?cell=${cells.Lantern}`]) {
      await page.goto(app + path)
      await page.waitForURL((url) => ['/', '/cell'].includes(url.pathname))
      await page.getByRole('navigation').waitFor()
      expect(await page.getByText('People and access').count()).toBe(0)
    }
  })

  test("a leader cannot open another cell's forms", async () => {
    const page = await phone('rachel', `/cell/details?cell=${cells.Cedar}`)
    await page.waitForURL(`${app}/cell`)
    await see(page, 'Lantern cell')
  })

  test('a leader plans a meeting, writes questions and changes them', async () => {
    const page = await phone('daniel', '/cell')
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await page.getByLabel('Question 1', { exact: true }).fill('Why did they dig through the roof?')
    await page.getByLabel('Question 1, In Chinese').fill('他们为什么拆房顶？')
    await press(page, 'Add a question')
    await page.getByLabel('Question 2', { exact: true }).fill('Who could you bring?')
    await press(page, 'Save')
    await see(page, 'Why did they dig through the roof?')
    await stored(`select position, question from study_questions where meeting_id = $1 order by 1`, [meetings.Cedar],
      [{ position: 1, question: 'Why did they dig through the roof?' }, { position: 2, question: 'Who could you bring?' }])

    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await press(page, 'Remove question 1')
    await press(page, 'Save')
    await page.getByRole('link', { name: 'Plan the next meeting' }).waitFor()
    await stored(`select position, question from study_questions where meeting_id = $1`, [meetings.Cedar], [{ position: 1, question: 'Who could you bring?' }])

    await page.getByRole('link', { name: 'Plan the next meeting' }).click()
    await page.getByLabel('Date').fill('2020-01-01')
    await press(page, 'Save')
    await see(page, 'Choose a time that has not passed yet')
    await page.getByLabel('Date').fill(`${YEAR + 1}-06-04`)
    await page.getByLabel('Time').fill('19:30')
    await page.getByLabel('Bible passage', { exact: true }).fill('Luke 5')
    await press(page, 'Save')
    const luke = `select to_char(starts_at at time zone 'Asia/Kuala_Lumpur', 'MM-DD HH24:MI') as at from cell_meetings where cell_id = $1 and passage = 'Luke 5' and cancelled_at is null`
    await stored(luke, [cells.Cedar], [{ at: '06-04 19:30' }])

    // A later meeting can be found again and cancelled, and its time used again.
    await page.getByRole('link', { name: /Change \w+ 4 June/ }).click()
    await press(page, 'Cancel this meeting')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel this meeting' }).click()
    await stored(luke, [cells.Cedar], [])
    await page.getByRole('link', { name: 'Plan the next meeting' }).click()
    await page.getByLabel('Date').fill(`${YEAR + 1}-06-04`)
    await page.getByLabel('Time').fill('19:30')
    await page.getByLabel('Bible passage', { exact: true }).fill('Luke 5')
    await page.getByLabel('Question 1', { exact: true }).fill('Who is this?')

    // The connection drops after the meeting is stored but before the answer arrives.
    await page.route('**/rest/v1/cell_meetings*', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fetch()
      await route.abort()
    }, { times: 1 })
    await press(page, 'Save')
    await see(page, 'Check your connection')
    await press(page, 'Save')
    await page.getByRole('link', { name: 'Plan the next meeting' }).waitFor()
    await stored(luke, [cells.Cedar], [{ at: '06-04 19:30' }])
    await stored(`select question from study_questions q join cell_meetings m on m.id = q.meeting_id where m.passage = 'Luke 5'`, [], [{ question: 'Who is this?' }])
    page.problems.length = 0 // the browser notes the lost answer
  })

  test('a new place written only in Chinese is shown in English too', async () => {
    const page = await phone('rachel', `/cell/meeting?cell=${cells.Lantern}&meeting=${meetings.Lantern}`)
    await page.getByLabel('Place, In Chinese').fill('教会二楼')
    await press(page, 'Save')
    await see(page, 'For leaders')
    await see(page, '教会二楼')
    expect(await page.getByText('Lantern house').count()).toBe(0)
  })

  test('a leader changes the cell details, and a bad WhatsApp link is refused', async () => {
    const page = await phone('daniel', `/cell/details?cell=${cells.Cedar}`)
    await page.getByLabel('WhatsApp group link').fill('https://evil.example/abc')
    await press(page, 'Save')
    await see(page, 'Use a group invite link')
    await page.getByLabel('WhatsApp group link').fill('https://chat.whatsapp.com/XyZ789?mode=ac_t')
    await page.getByLabel('Cell name, In Chinese').fill('香柏树')
    await press(page, 'Save')
    expect(await page.getByRole('link', { name: 'WhatsApp', exact: true }).getAttribute('href')).toBe('https://chat.whatsapp.com/XyZ789')
  })
})

test('language is switched in Settings and remembered for the person, not the phone', async () => {
  const page = await phone('ivy')
  await page.getByRole('link', { name: 'Settings' }).click()
  await press(page, '中文')
  await page.getByRole('heading', { name: '设置' }).waitFor()
  await page.getByRole('link', { name: '返回' }).click()
  await see(page, '这一周')
  await see(page, '香柏树小组')
  await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'zh-Hans' }])
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-Hans')
  await page.reload()
  await see(page, '这一周')
  const other = await phone('ivy') // a new phone, set to English
  await see(other, '这一周')
  await other.getByRole('link', { name: '设置' }).click()
  await press(other, 'EN')
  await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'en' }])
})

describe('Settings', () => {
  const settings = (who) => phone(who, '/settings')

  test('a new name and picture show at once, and are kept', async () => {
    const page = await phone('olive')
    await page.getByRole('link', { name: 'Settings' }).click()
    await press(page, 'Change name')
    await page.getByLabel('Name', { exact: true }).fill('  ')
    await press(page, 'Save')
    await see(page, 'Enter your name.')
    await page.getByLabel('Name', { exact: true }).fill(' Olive Lim ')
    await press(page, 'Save')
    await see(page, 'Olive Lim')
    await press(page, 'Change picture')
    await press(page, 'Picture 7')
    await stored('select name, avatar from profiles where id = $1', [id('olive')], [{ name: 'Olive Lim', avatar: 7 }])
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('link', { name: 'Back' }).click()
    await page.getByRole('heading', { name: 'Olive', exact: true }).waitFor()
    await sql(`update profiles set name = 'olive' where id = $1`, [id('olive')])
  })

  // A picture from a phone, with the place it was taken hidden inside.
  const fromPhone = async (page) => {
    const bytes = Buffer.from(await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 900 })
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#c33'; pen.fillRect(0, 0, 600, 300)
      pen.fillStyle = '#3c3'; pen.fillRect(0, 300, 600, 600)
      return canvas.toDataURL('image/jpeg').split(',')[1]
    }), 'base64')
    const hidden = Buffer.from('Exif\0\0THE-PLACE-IT-WAS-TAKEN')
    const mark = Buffer.from([0xff, 0xe1, 0, hidden.length + 2])
    return { name: 'me.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([bytes.subarray(0, 2), mark, hidden, bytes.subarray(2)]) }
  }
  const photos = () => sql(`select name from storage.objects where bucket_id = 'photos'`)
  const shown = (page, name) => page.locator(`img.face.photo[src*="${name}"]`).first()
  // The middle of what is in the circle.
  const colour = (page, src) => page.evaluate(async (link) => {
    const bitmap = await createImageBitmap(await (await fetch(link)).blob())
    const pen = Object.assign(document.createElement('canvas'), { width: 320, height: 320 }).getContext('2d')
    pen.drawImage(bitmap, 0, 0)
    return { size: [bitmap.width, bitmap.height], top: [...pen.getImageData(160, 10, 1, 1).data.slice(0, 2)].map((n) => n > 128) }
  }, src)

  test('your own photo is cut to the circle, loses what was hidden in it, and shows to your cell', async () => {
    const page = await phone('esther')
    await page.getByRole('link', { name: 'Settings' }).click()
    await press(page, 'Change picture')
    const file = page.locator('input[type=file]')
    await file.setInputFiles({ name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no') })
    await see(page, "That picture can't be opened")
    await file.setInputFiles(await fromPhone(page))
    const circle = page.getByRole('group', { name: 'Drag the photo to move it' })
    await circle.waitFor()
    // A tap beside the box does not throw it away, and nor does leaving the phone's file chooser.
    await page.mouse.click(5, 5)
    await file.evaluate((input) => input.dispatchEvent(new Event('cancel', { bubbles: true })))
    // Dragged right down, the top of the photo is in the circle and no gap shows above it.
    const box = await circle.boundingBox()
    await page.mouse.move(box.x + 120, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(box.x + 120, box.y + 230, { steps: 4 })
    await page.mouse.up()
    expect(await circle.locator('img').evaluate((img) => [img.style.top, img.style.left])).toEqual(['0px', '0px'])
    await page.getByLabel('Zoom').fill('2')
    await circle.focus()
    await page.keyboard.press('ArrowUp')
    expect(await circle.locator('img').evaluate((img) => parseFloat(img.style.top))).toBeLessThan(0)
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown')
    await press(page, 'Use this photo')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const [{ photo }] = await sql('select photo from profiles where id = $1', [id('esther')])
    expect((await photos()).map((f) => f.name)).toEqual([photo])
    await shown(page, photo).waitFor()
    const src = await shown(page, photo).getAttribute('src')
    expect(await colour(page, src)).toEqual({ size: [320, 320], top: [true, false] })
    const kept = Buffer.from(await (await fetch(src)).arrayBuffer())
    expect(kept.length).toBeLessThan(60000)
    expect(kept.includes('THE-PLACE')).toBe(false)
    expect(kept.includes('Exif')).toBe(false)

    // Someone in the same cell sees it, with one request for the links.
    await sql(`insert into meeting_replies (meeting_id, person_id, answer) select m.id, $1, 'coming' from cell_meetings m where cell_id = $2 and starts_at > now() and cancelled_at is null
      on conflict (meeting_id, person_id) do update set answer = 'coming'`, [id('esther'), world.cells.Cedar])
    const mate = await phone('olive', '/cell')
    await shown(mate, photo).waitFor()
    expect(await shown(mate, photo).evaluate((img) => img.complete && img.naturalWidth)).toBe(320)

    // Another photo takes its place, and the old file goes. While it is being sent, no other can be chosen.
    await page.route('**/storage/v1/object/photos/**', async (route) => { await new Promise((go) => setTimeout(go, 700)); await route.continue() })
    await press(page, 'Change picture')
    await page.getByRole('button', { name: 'Choose another photo' }).waitFor()
    await page.locator('input[type=file]').setInputFiles(await fromPhone(page))
    await press(page, 'Use this photo')
    await see(page, 'Saving')
    expect(await page.getByRole('button', { name: 'Choose another photo' }).isDisabled()).toBe(true)
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    const [{ photo: second }] = await sql('select photo from profiles where id = $1', [id('esther')])
    expect(second).not.toBe(photo)
    await expect.poll(async () => (await photos()).map((f) => f.name)).toEqual([second])

    // A developer takes it down.
    const developer = await phone('gabriel', '/console')
    await shown(developer, second).waitFor()
    await developer.getByRole('row', { name: /esther/ }).getByRole('button').last().click()
    await press(developer, 'Take down photo')
    await expect.poll(photos).toEqual([])
    await stored('select photo from profiles where id = $1', [id('esther')], [{ photo: null }])
    await developer.getByRole('button', { name: 'Take down photo' }).waitFor({ state: 'detached' })
    await press(developer, 'Close')
    await part(developer, 'Changes')
    await see(developer, "Took down esther's photo")
  })

  test('a photo that will not load leaves the drawing, and choosing a drawing deletes the photo', async () => {
    // Open before the photo was added, so it does not know about it.
    const old = await phone('ivy', '/settings')
    await see(old, 'Change picture')
    const page = await phone('ivy', '/settings')
    await press(page, 'Change picture')
    await page.locator('input[type=file]').setInputFiles(await fromPhone(page))
    await press(page, 'Use this photo')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect(await photos()).toHaveLength(1)
    const other = await phone('ivy')
    await other.route('**/object/sign/photos/**', (route) => route.abort())
    await other.reload()
    await other.locator('img.face:not(.photo)').first().waitFor()
    other.problems.length = 0
    await press(page, 'Change picture')
    expect(await page.locator('.pictures [aria-pressed=true]').count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await press(old, 'Change picture')
    await press(old, 'Picture 3')
    await old.getByRole('dialog').waitFor({ state: 'detached' })
    await expect.poll(photos).toEqual([])
    await stored('select avatar, photo from profiles where id = $1', [id('ivy')], [{ avatar: 3, photo: null }])
  })

  test('the password changes only with the current one, even if the reply is lost', async () => {
    const page = await phone()
    await fillJoin(page, { year: 1999, name: 'Pia', email: 'pia@example.com' })
    await press(page, 'Create account')
    await page.getByRole('link', { name: 'Settings' }).click()
    await press(page, 'Change password')
    const current = page.getByLabel('Current password', { exact: true })
    const next = page.getByLabel('New password', { exact: true })
    expect(await current.evaluate((box) => box === document.activeElement)).toBe(true)
    await page.getByRole('button', { name: 'Show Current password' }).click()
    expect([await current.getAttribute('type'), await next.getAttribute('type')]).toEqual(['text', 'password'])
    await current.fill('not-the-password')
    await next.fill('pia-new-pass-1')
    await press(page, 'Save')
    await see(page, "That isn't your current password")
    await current.fill('their-own-pass-1')
    await next.fill('short')
    await press(page, 'Save')
    await see(page, 'Choose a password with 8 characters or more.')
    await next.fill('pia-new-pass-1')
    await page.route('**/rpc/change_my_password', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    await press(page, 'Save')
    await see(page, 'Check your connection')
    // Closing it, or losing the connection again, does not make the app forget.
    await press(page, 'Close')
    await press(page, 'Change password')
    await current.fill('their-own-pass-1')
    await next.fill('pia-new-pass-1')
    await page.route('**/auth/v1/token*', (route) => route.abort())
    await press(page, 'Save')
    await see(page, 'Check your connection')
    await page.unroute('**/auth/v1/token*')
    await press(page, 'Save')
    await see(page, 'Your password is changed')
    await press(page, 'Close')
    await press(page, 'Sign out')
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('pia@example.com')
    await page.getByLabel('Password', { exact: true }).fill('pia-new-pass-1')
    await press(page, 'Sign in')
    await see(page, 'Your week')
    page.problems.length = 0 // the browser notes the lost reply
  })

  test('signing out everywhere else leaves this phone signed in', async () => {
    const other = await phone()
    await fillJoin(other, { year: 1999, name: 'Quin', email: 'quin@example.com' })
    await press(other, 'Create account')
    await see(other, 'Your week')
    const page = await phone()
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('quin@example.com')
    await page.getByLabel('Password', { exact: true }).fill('their-own-pass-1')
    await press(page, 'Sign in')
    await page.getByRole('link', { name: 'Settings' }).click()
    const phones = `select count(*)::int as n from auth.sessions s join auth.users u on u.id = s.user_id where u.email = 'quin@example.com'`
    await stored(phones, [], [{ n: 2 }])
    await press(page, 'Sign out everywhere else')
    await press(page, 'Yes, do it')
    await see(page, 'Done. Any other phone')
    await stored(phones, [], [{ n: 1 }])
    await page.reload()
    await see(page, 'Quin')
    // If this phone was itself signed out from elsewhere, nothing was done, so it must not say so.
    await sql(`delete from auth.sessions where user_id = (select id from auth.users where email = 'quin@example.com')`)
    await press(page, 'Sign out everywhere else')
    await press(page, 'Yes, do it')
    await page.getByRole('button', { name: 'Already joined? Sign in' }).waitFor()
    expect(await page.getByText('Done.').count()).toBe(0)
    page.problems.length = 0 // the browser notes the refusals
  })

  test('a slow save leaves alone whatever was opened after it', async () => {
    const page = await settings('olive')
    let release
    const held = new Promise((r) => { release = r })
    await page.route('**/rpc/change_my_picture', async (route) => { const answer = await route.fetch(); await held; await route.fulfill({ response: answer }) })
    await press(page, 'Change picture')
    await press(page, 'Picture 3')
    await press(page, 'Close')
    await press(page, 'Change password')
    await page.getByLabel('Current password', { exact: true }).fill('half-typed')
    const loaded = page.waitForResponse('**/rest/v1/feature_switches*')
    release()
    await loaded
    await page.waitForTimeout(300)
    expect(await page.getByLabel('Current password', { exact: true }).inputValue()).toBe('half-typed')
  })

  test('a name that was saved but could not be shown says so', async () => {
    const page = await settings('olive')
    await press(page, 'Change name')
    await page.route('**/rest/v1/profiles?*', (route) => route.abort())
    await page.getByLabel('Name', { exact: true }).fill('Olive Two')
    await press(page, 'Save')
    await page.getByRole('dialog').getByText('Check your connection').waitFor({ timeout: 20000 })
    await page.unroute('**/rest/v1/profiles?*')
    await press(page, 'Save')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await see(page, 'Olive Two')
    await sql(`update profiles set name = 'olive' where id = $1`, [id('olive')])
    page.problems.length = 0 // the browser notes the lost replies
  }, 40000)

  test('a slow sign-out does not pull anyone off the page they opened next', async () => {
    const page = await phone()
    await fillJoin(page, { year: 1999, name: 'Rui', email: 'rui@example.com' })
    await press(page, 'Create account')
    await page.getByRole('link', { name: 'Settings' }).click()
    let release
    const held = new Promise((r) => { release = r })
    await page.route('**/auth/v1/logout*', async (route) => { await held; await route.fallback() })
    await press(page, 'Sign out')
    await press(page, 'Already joined? Sign in')
    await press(page, 'New here? Join with a code')
    await page.getByRole('link', { name: 'Privacy notice' }).click()
    const done = page.waitForResponse('**/auth/v1/logout*')
    release()
    await done
    await page.waitForTimeout(300)
    expect(new URL(page.url()).pathname).toBe('/privacy')
  })

  test('someone waiting for a parent cannot open it', async () => {
    const page = await settings('sam')
    await see(page, 'Waiting for your parent')
    expect(await page.getByText('Change password').count()).toBe(0)
  })
})

describe("Today's verse", () => {
  const marked = `select read_on = private.today() as today from verse_reads where person_id = $1 and read_on >= private.today()`
  const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'todays_verse'`, [on])
  const clear = () => sql('delete from verse_reads where read_on >= private.today()')
  beforeAll(() => switched(true))
  afterAll(async () => { await switched(false); await clear() })
  // What the list says for today, in English.
  const expected = async () => {
    const [{ day }] = await sql('select private.today()::text as day')
    const [book, place, en] = verses[(Date.parse(`2028-${day.slice(5)}`) - Date.parse('2028-01-01')) / 864e5]
    return { en, ref: `${books[book][0]} ${place}` }
  }

  test('Home shows it, and reading it lights today', async () => {
    const page = await phone('joel')
    const { en, ref } = await expected()
    await see(page, en)
    await see(page, '3 days')
    await page.getByText(en).click()
    await see(page, `${ref}, WEB`)
    await see(page, '和合本')
    await see(page, 'Light today to make it 4 days')
    expect(await page.getByText('not lit', { exact: true }).count()).toBe(3) // four and six days ago, and today
    await press(page, "I've read it")
    await see(page, 'You lit today. 4 days in a row')
    await stored(marked, [id('joel')], [{ today: true }])
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, '4 days')
    await page.getByText(en).click()
    await page.waitForTimeout(1100)
    await press(page, 'Read today. Undo')
    await see(page, 'Light today to make it 4 days')
    await stored(marked, [id('joel')], [])
  })

  test('a double tap does not take it back', async () => {
    const page = await phone('olive', '/verse')
    await see(page, 'Light your lantern for today')
    await press(page, "I've read it")
    await press(page, 'Read today. Undo')
    await page.waitForTimeout(300)
    await see(page, 'You lit today')
    await stored(marked, [id('olive')], [{ today: true }])
  })

  test('in Chinese, the Chinese comes first', async () => {
    const page = await phone('ivy', '/settings')
    await page.getByRole('button', { name: '中文' }).click()
    await stored('select language from profiles where id = $1', [id('ivy')], [{ language: 'zh-Hans' }])
    await page.goto(`${app}/verse`)
    await page.locator('.first').waitFor()
    expect(await page.locator('.first').textContent()).toMatch(/[\u4e00-\u9fff]/)
    expect(await page.locator('.second').textContent()).toBe((await expected()).en)
    await see(page, '我读了')
    await page.goto(`${app}/settings`)
    await page.getByRole('button', { name: 'EN', exact: true }).click()
    await stored('select language from profiles where id = $1', [id('ivy')], [{ language: 'en' }])
  })

  test('a day that ended while the page was open is not marked', async () => {
    const page = await phone('hannah', '/verse')
    await see(page, 'Light today to make it 2 days')
    // As if the page had been open since yesterday.
    await page.route('**/rest/v1/verse_reads*', async (route) => {
      const [{ day }] = await sql('select (private.today() - 2)::text as day')
      await route.continue({ postData: JSON.stringify({ read_on: day }) })
    })
    await press(page, "I've read it")
    await see(page, "That wasn't saved")
    await stored('select count(*)::int as n from verse_reads where person_id = $1', [id('hannah')], [{ n: 1 }])
    expect(page.problems.length).toBeGreaterThan(0)
    page.problems.length = 0
  })

  test('without a connection the verse still shows, and the lanterns can be tried again', async () => {
    const page = await phone('joel')
    await see(page, '3 days')
    await page.route('**/rest/v1/rpc/my_verse_days', (route) => route.abort())
    const { en } = await expected()
    await page.getByText(en).click()
    await see(page, en)
    await press(page, 'Try again')
    expect(await page.getByRole('button', { name: "I've read it" }).count()).toBe(0)
    await page.unroute('**/rest/v1/rpc/my_verse_days')
    await press(page, 'Try again')
    await see(page, 'Light today to make it 4 days')
    page.problems.length = 0
  })

  test('if the verses cannot load, Home shows the one from the design', async () => {
    const page = await phone('joel', '/settings')
    await see(page, 'Sign out everywhere else')
    await page.route('**/assets/verses-*', (route) => route.abort())
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'Matthew 18:20')
    await page.getByText('Matthew 18:20').click()
    await press(page, 'Try again')
    page.problems.length = 0
  })

  test('switched off, members keep the usual verse and cannot open the page, and developers can', async () => {
    const dev = await phone('gabriel', '/console/features', { viewport: { width: 1200, height: 900 } })
    await dev.getByRole('switch', { name: "Today's verse", checked: true }).click()
    await dev.getByRole('switch', { name: "Today's verse", checked: false }).waitFor()
    await part(dev, 'Changes')
    await see(dev, "Switched off Today's verse")
    try {
      const page = await phone('joel', '/verse')
      await see(page, 'Matthew 18:20')
      await see(page, 'Your week')
      expect(await page.getByText('3 days').count()).toBe(0)
      await dev.goto(`${app}/verse`)
      await see(dev, "I've read it")
    } finally {
      await switched(true)
    }
  })

  test('every verse fits the small phone and the usual one, in both languages', async () => {
    const page = await phone('gabriel', '/verse', { viewport: { width: 320, height: 568 } })
    await see(page, "I've read it")
    const longest = [2, 3].map((part) => verses.reduce((a, b) => (b[part].length > a[part].length ? b : a)))
    for (const [width, height] of [[320, 568], [390, 844]]) {
      await page.setViewportSize({ width, height })
      for (const [,, en, zh] of longest) {
        const off = await page.evaluate(([one, two]) => {
          document.querySelector('.first').textContent = one
          document.querySelector('.second').textContent = two
          const box = (s) => document.querySelector(s).getBoundingClientRect()
          return { side: document.documentElement.scrollWidth - innerWidth, clear: box('.lit').top - box('.ref.small').bottom }
        }, [en, zh])
        expect(off.side).toBeLessThanOrEqual(0)
        expect(off.clear).toBeGreaterThan(10)
      }
    }
  })
})

describe('Bad connections', () => {
  test('a language that could not be saved is kept, and saved later', async () => {
    const page = await phone('ivy', '/settings')
    await see(page, 'Change password')
    await page.route('**/rest/v1/profiles*', (route) => (route.request().method() === 'PATCH' ? route.abort() : route.fallback()))
    await press(page, '中文')
    await see(page, '更改密码')
    await page.unroute('**/rest/v1/profiles*')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'zh-Hans' }])
    await see(page, '更改密码')
    await press(page, 'EN')
    await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'en' }])
    page.problems.length = 0
  })

  test('a slow load does not undo a language chosen meanwhile', async () => {
    const page = await phone('ivy', '/settings')
    await see(page, 'Change password')
    let release
    const held = new Promise((resolve) => { release = resolve })
    let asked
    const started = new Promise((resolve) => { asked = resolve })
    await page.route('**/rest/v1/feature_switches*', async (route) => { asked(); await held; await route.fallback() })
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await started
    await page.waitForTimeout(300) // the old language has been read by now
    await press(page, '中文')
    await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'zh-Hans' }])
    const loaded = page.waitForResponse('**/rest/v1/feature_switches*')
    release()
    await loaded
    await page.waitForTimeout(300)
    await see(page, '更改密码')
    await press(page, 'EN')
    await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'en' }])
  })

  test('looking again without a connection says so', async () => {
    const page = await phone('sam')
    await see(page, 'Waiting for your parent')
    await page.route('**/rest/v1/**', (route) => route.abort())
    await press(page, 'Check again')
    await page.getByText('Check your connection').waitFor({ timeout: 20000 })
    page.problems.length = 0
  })

  test('someone whose sign-in cannot be renewed is asked to try again, not to join', async () => {
    const page = await phone(null, '/privacy')
    await page.route('**/auth/v1/token*', (route) => route.abort())
    await page.clock.install()
    await page.evaluate((session) => localStorage.setItem('glow.session', JSON.stringify({ ...session, expires_at: 1 })), world.people.hannah.session)
    await page.goto(app)
    await see(page, 'Loading')
    await page.clock.runFor(60000)
    await see(page, 'Check your connection')
    expect(await page.getByLabel('Invite code').count()).toBe(0)
    page.problems.length = 0
  })

  test('a screen that cannot load says so', async () => {
    const page = await phone('gabriel')
    await page.route('**/Console-*.js', (route) => route.abort())
    await page.getByRole('link', { name: 'Developer console' }).click()
    await see(page, 'Check your connection')
    await page.unroute('**/Console-*.js')
    await press(page, 'Try again')
    await see(page, 'People and access')
    page.problems.length = 0
  })
})

describe('Developer console', () => {
  const wide = { viewport: { width: 1280, height: 900 } }
  const level = (page, name) => page.getByLabel(`Account level for ${name}`)
  const stands = `select level::text, status::text from profiles where id = $1`

  test('each part is a page of its own, one press away', async () => {
    const page = await phone('gabriel', '/console')
    // [in the menu, its address, its title, something only it has]
    const parts = [['People', '/console', 'People and access', page.getByLabel('Find a person')], ['Features', '/console/features', 'What people can use', page.getByRole('switch', { name: 'Prayer wall' })],
      ['Changes', '/console/changes', 'Recent changes', page.locator('.log small')], ['Cells', '/console/cells', 'Cells', page.getByRole('link', { name: 'New cell' })], ['Backups', '/console/backups', 'Backups', page.getByRole('button', { name: 'Download a backup' })]]
    const only = async ([name, path, title, thing]) => {
      await thing.first().waitFor()
      expect([new URL(page.url()).pathname, await page.locator('h1').allInnerTexts(), await page.title(), await page.locator('.console [aria-current]').allInnerTexts()]).toEqual([path, [title], `${title}, Glow Gen`, [name]])
      for (const other of parts) if (other[0] !== name) expect(await other[3].count(), `${other[0]} on ${name}`).toBe(0)
      expect(await page.evaluate(() => scrollY)).toBe(0)
      await page.evaluate(() => scrollTo(0, 1e6))
    }
    for (const one of [...parts, parts[0]]) { await part(page, one[0]); await only(one) }
    // The way back in the browser, and opening an address again, keep to the page.
    await page.goBack(); await only(parts[4])
    await page.reload(); await only(parts[4])
    // From a cell's details they come back to the cells.
    await part(page, 'Cells')
    await page.getByRole('link', { name: 'Change: Lantern cell' }).click()
    await page.getByRole('link', { name: 'Back', exact: true }).click()
    await only(parts[3])
  })

  test('a switch that is still saving finishes, or says it failed, after opening another part', async () => {
    const page = await phone('gabriel', '/console/features')
    const cellGroups = (checked) => page.getByRole('switch', { name: 'Cell groups', checked })
    const slow = (then) => page.route('**/rest/v1/feature_switches?*key=eq*', async (route) => { await new Promise((r) => setTimeout(r, 700)); await then(route) }, { times: 1 })
    try {
      await slow((route) => route.continue())
      await cellGroups(true).click()
      await part(page, 'Cells'); await see(page, 'Lantern cell'); await part(page, 'Features')
      await cellGroups(false).waitFor()
      await slow((route) => route.abort())
      await cellGroups(false).click()
      await part(page, 'Changes')
      await see(page, 'Check your connection')
      await part(page, 'Features')
      await cellGroups(false).waitFor()
    } finally { await sql(`update feature_switches set is_on = true where key = 'cell_groups'`) }
    page.problems.length = 0 // the browser notes the lost connection
  })

  test('nothing in the list of people runs under what is beside it', async () => {
    const page = await phone('gabriel', '/console/cells', wide)
    await part(page, 'People')
    await page.getByLabel('Find a person').waitFor()
    // The title is drawn again once the list is here, and keeps the focus.
    expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H1')
    for (const width of [960, 1000, 1024, 1180, 1366]) {
      await page.setViewportSize({ width, height: 800 })
      const under = await page.locator('tbody tr').evaluateAll((rows) => rows.filter((row) => {
        const words = document.createRange(); words.selectNodeContents(row.querySelector('.leads'))
        return words.getBoundingClientRect().right > row.querySelector('.badge').getBoundingClientRect().left || row.querySelector('.open button').getBoundingClientRect().right > row.closest('.panel').getBoundingClientRect().right
      }).map((row) => row.innerText))
      expect([width, under]).toEqual([width, []])
    }
  })

  test('the way back to the app is a big button that stays in view', async () => {
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }, { width: 1366, height: 768 }]) {
      const page = await phone('gabriel', '/console', { viewport })
      await page.getByLabel('Find a person').waitFor()
      const seen = (name) => page.locator('.console .side').getByRole('link', { name, exact: true }).evaluate((el) => {
        const box = el.getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return el.contains(top) && box.x >= 0 && box.right <= innerWidth && Math.min(box.width, box.height) >= 44
      })
      for (const down of [0, 1e6]) {
        await page.evaluate((y) => scrollTo(0, y), down)
        for (const name of ['Back to the app', 'People', 'Features', 'Changes', 'Cells', 'Backups']) expect(await seen(name), `${name} at ${viewport.width}, ${down}`).toBe(true)
      }
      await page.getByRole('link', { name: 'Back to the app' }).click()
      await see(page, 'Your week')
      expect(new URL(page.url()).pathname).toBe('/')
      await page.context().close()
    }
  })

  test('finds people and changes a level, and the change is logged', async () => {
    const page = await phone('gabriel', '/console', wide)
    await page.getByLabel('Find a person').fill('oliv')
    await page.getByText('Showing 1 of').waitFor()
    await level(page, 'olive').selectOption('leader')
    await stored(stands, [id('olive')], [{ level: 'member', status: 'active' }]) // nothing until they say so
    await press(page, 'Yes, do it')
    await stored(stands, [id('olive')], [{ level: 'leader', status: 'active' }])
    // What they lead is asked straight away.
    await page.getByLabel('Quizzes').click()
    await stored(`select area::text from leader_areas where person_id = $1`, [id('olive')], [{ area: 'quizzes' }])
    await press(page, 'Close')
    await part(page, 'Changes')
    await see(page, 'Made olive a leader')
    await see(page, 'Gave olive access to quizzes')
  })

  test('a tap beside a dialog closes it when nothing was typed', async () => {
    const page = await phone('gabriel', '/console', wide)
    const change = page.getByRole('button', { name: 'Change access for joel' })
    await change.click()
    await page.getByRole('dialog').waitFor()
    await page.mouse.click(5, 5)
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  })

  test('nobody can change their own level', async () => {
    const page = await phone('gabriel', '/console', wide)
    await level(page, 'gabriel').waitFor()
    expect(await level(page, 'gabriel').isDisabled()).toBe(true)
  })

  test('the owner makes a developer, and other developers cannot', async () => {
    const mei = await phone('mei', '/console', wide)
    await level(mei, 'ivy').waitFor()
    expect(await level(mei, 'ivy').locator('option').allTextContents()).toEqual(['Member', 'Leader'])
    expect(await level(mei, 'gabriel').isDisabled()).toBe(true)
    expect(await level(mei, 'gabriel').locator('option:checked').textContent()).toBe('Owner')
    await mei.getByRole('button', { name: 'Change access for gabriel' }).click()
    await see(mei, 'Only the owner can change a developer.')
    for (const name of ['Pause account', 'Make a password link']) expect(await mei.getByRole('button', { name }).count()).toBe(0)

    const owner = await phone('gabriel', '/console', wide)
    await level(owner, 'ivy').selectOption('developer')
    await stored(stands, [id('ivy')], [{ level: 'member', status: 'active' }])
    await press(owner, 'Yes, do it')
    await stored(stands, [id('ivy')], [{ level: 'developer', status: 'active' }])
    await part(owner, 'Changes')
    await see(owner, 'Made ivy a developer')
    await part(owner, 'People')
    await level(owner, 'ivy').selectOption('member')
    await see(owner, 'Take developer access from ivy?')
    await see(owner, 'They become a member')
    await press(owner, 'Yes, do it')
    await stored(stands, [id('ivy')], [{ level: 'member', status: 'active' }])
  })

  test('a developer sends a password link, and the person signs in with the new password', async () => {
    const page = await phone('mei', '/console', wide)
    await page.getByRole('button', { name: 'Change access for daniel' }).click()
    await press(page, 'Make a password link')
    const href = decodeURIComponent(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href'))
    const path = `/password${href.match(/#[0-9a-f]{64}/)[0]}`
    // Opened where someone else is signed in: it must end with Daniel, not with them.
    const mine = await phone('hannah', path)
    await see(mine, 'daniel@example.com')
    await mine.getByLabel('New password', { exact: true }).fill('short')
    await press(mine, 'Save and sign in')
    await see(mine, 'Choose a password with 8 characters')
    await mine.getByLabel('New password', { exact: true }).fill('daniel-new-pass-1')
    await press(mine, 'Save and sign in')
    await see(mine, 'Your week')
    await see(mine, 'daniel')
    expect(mine.url()).not.toContain('#')

    await page.goto(`${app}/console/changes`)
    await see(page, 'daniel has a new password')
    await see(page, 'Link from mei')

    const again = await phone(null, path)
    await see(again, "This link doesn't work any more")
    await press(again, 'Sign in')
    await again.getByLabel('Email', { exact: true }).fill('daniel@example.com')
    await again.getByLabel('Password', { exact: true }).fill('daniel-new-pass-1')
    await press(again, 'Sign in')
    await see(again, 'Your week')
  })

  test('a new password saved while the connection drops still gets them in', async () => {
    const linkFor = async (who) => (await sql('select private.make_password_link_for($1) as token', [`${who}@example.com`]))[0].token
    // The answer is lost on the way back. Trying again must not say the link is dead.
    const page = await phone(null, `/password#${await linkFor('olive')}`)
    await page.route('**/rpc/use_password_link*', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    await page.getByLabel('New password', { exact: true }).fill('olive-new-pass-1')
    await press(page, 'Save and sign in')
    await see(page, 'Check your connection')
    await press(page, 'Save and sign in')
    await see(page, 'olive')
    await see(page, 'Your week')

    // Saved, but signing in fails: they land on Sign in, not on Join.
    const other = await phone(null, `/password#${await linkFor('olive')}`)
    await other.route('**/auth/v1/token*', (route) => route.abort(), { times: 1 })
    await other.getByLabel('New password', { exact: true }).fill('olive-new-pass-2')
    await press(other, 'Save and sign in')
    await see(other, 'Your new password is saved')
    expect(await other.getByLabel('Email', { exact: true }).inputValue()).toBe('olive@example.com')
    await other.getByLabel('Password', { exact: true }).fill('olive-new-pass-2')
    await press(other, 'Sign in')
    await see(other, 'Your week')
    for (const p of [page, other]) p.problems.length = 0 // the browser notes the lost connections
  })

  test('a new link opened over an old one works', async () => {
    const page = await phone(null, '/password#old')
    await see(page, "This link doesn't work any more")
    const [{ token }] = await sql(`select private.make_password_link_for('ivy@example.com') as token`)
    await page.evaluate((next) => { location.hash = next }, token)
    await see(page, 'Choose a new password for ivy')
  })

  test('a slow load for the last person does not land on the next one', async () => {
    const page = await phone('mei')
    await see(page, 'Your week')
    let release
    const held = new Promise((r) => { release = r })
    await page.route(`**/rest/v1/profiles?*id=eq.${id('mei')}*`, async (route) => { const answer = await route.fetch(); await held; await route.fulfill({ response: answer }) })
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('link', { name: 'Settings' }).click()
    await press(page, 'Sign out')
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('joel@example.com')
    await page.getByLabel('Password', { exact: true }).fill(world.password)
    await press(page, 'Sign in')
    await see(page, 'joel')
    release()
    await page.waitForTimeout(500)
    expect(await page.getByText('Developer console').count()).toBe(0)
    await see(page, 'joel')
  })

  test('a slow console change does not bring the last person back after they sign out', async () => {
    const page = await phone('mei', '/console/features')
    let release
    const held = new Promise((r) => { release = r })
    await page.route('**/rest/v1/feature_switches?*key=eq*', async (route) => { const answer = await route.fetch(); await held; await route.fulfill({ response: answer }) })
    const flip = page.getByRole('switch', { name: 'Cell groups' })
    await flip.click()
    await stored(`select is_on from feature_switches where key = 'cell_groups'`, [], [{ is_on: false }])
    await sql(`update feature_switches set is_on = true where key = 'cell_groups'`)
    await page.getByRole('link', { name: 'Back to the app' }).click()
    await page.getByRole('link', { name: 'Settings' }).click()
    await press(page, 'Sign out')
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('joel@example.com')
    await page.getByLabel('Password', { exact: true }).fill(world.password)
    await press(page, 'Sign in')
    await see(page, 'joel')
    release()
    await page.waitForTimeout(700)
    expect(await page.getByText('Developer console').count()).toBe(0)
    await see(page, 'joel')
    page.problems.length = 0 // Mei's sign-in is shared with the test above, which already ended it
  })

  test('says plainly why someone cannot be made a developer', async () => {
    const page = await phone('gabriel', '/console', wide)
    await level(page, 'pat').selectOption('developer')
    await press(page, 'Yes, do it')
    await see(page, 'Only someone whose account is active')
    page.problems.length = 0 // the browser notes the refusal
  })

  test('moving yourself to another cell shows in the app at once', async () => {
    const page = await phone('mei', '/console', wide)
    for (const [to, now] of [['Lantern cell', 'Mark 2:1-12'], ['Cedar cell', 'Mark 2:1-12']]) {
      await page.getByRole('button', { name: 'Change access for mei' }).click()
      await page.getByLabel('Cell', { exact: true }).selectOption({ label: to })
      await press(page, 'Save the new cell')
      await page.getByRole('button', { name: 'Save the new cell' }).waitFor({ state: 'detached' })
      await press(page, 'Close')
      await page.getByRole('link', { name: 'Back to the app' }).click()
      await see(page, to)
      await page.getByRole('link', { name: new RegExp(`^\\w+ \\d+ ${to}`) }).click()
      await see(page, now)
      await page.goto(`${app}/console`)
    }
  })

  test('on a phone, status and the Change button are in view', async () => {
    const page = await phone('gabriel', '/console')
    const pat = page.getByRole('row', { name: /pat/ })
    for (const part of [pat.getByText('Paused'), pat.getByRole('button', { name: 'Change access for pat' })]) {
      const box = await part.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    }
    // Touching the margin inside a box does not close it.
    await page.getByRole('button', { name: 'Change access for joel' }).click()
    const box = await page.getByRole('dialog').boundingBox()
    await page.mouse.click(box.x + 8, box.y + 60)
    expect(await page.getByRole('dialog').isVisible()).toBe(true)
  })

  test('switching cell groups off closes it for members but not developers', async () => {
    const page = await phone('gabriel', '/console/features', wide)
    const cellGroups = (checked) => page.getByRole('switch', { name: 'Cell groups', checked })
    await cellGroups(true).click()
    await cellGroups(false).waitFor()
    await part(page, 'Changes')
    await see(page, 'Switched off Cell groups')
    try {
      const member = await phone('joel', '/cell')
      await see(member, 'Your week')
      expect(await member.getByRole('link', { name: 'Cell', exact: true }).count()).toBe(0)
      expect(await member.getByText('Lantern').count()).toBe(0)
      await page.goto(`${app}/cell?cell=${cells.Lantern}`)
      await see(page, 'Mark 2:1-12')
    } finally {
      await page.goto(`${app}/console/features`)
      await cellGroups(false).click()
      await cellGroups(true).waitFor()
      await part(page, 'Changes')
      await see(page, 'Switched on Cell groups')
    }
  })

  test('makes and stops an invite code', async () => {
    const page = await phone('gabriel', '/console', wide)
    await press(page, 'New invite code')
    await page.getByLabel('For which cell?').selectOption({ label: 'Cedar cell' })
    await press(page, 'Make a code')
    const code = await page.locator('.shown-code').textContent()
    expect(code).toMatch(/^CEDAR-/)
    await press(page, `Stop code ${code}`)
    await stored(`select stopped_at is not null as stopped from invite_codes where code = $1`, [code], [{ stopped: true }])
  })

  test('pausing someone locks them out, and locks an adult-year teen until a parent approves', async () => {
    const page = await phone('gabriel', '/console', wide)
    await page.getByRole('button', { name: 'Change access for olive' }).click()
    await press(page, 'Pause account')
    await page.getByRole('button', { name: 'Open account again' }).waitFor()
    const olive = await phone('olive', '/cell')
    await see(olive, 'Your account is paused')
    await press(page, 'Open account again')
    await page.getByRole('button', { name: 'Pause account' }).waitFor()

    await page.getByText('This person is under 18').click()
    await page.getByLabel('Year of birth').fill(String(YEAR - 16))
    await page.getByLabel("Parent or guardian's phone").fill('013-222 3333')
    await press(page, 'Lock until a parent says yes')
    await page.getByRole('button', { name: 'Send to parent' }).waitFor()
    await olive.reload()
    await see(olive, 'Waiting for your parent')
  })

  test('removing someone asks first, then takes them out for good and signs their phone out', async () => {
    const [{ code }] = await sql('select private.make_code($1, 5, 30) as code', [cells.Cedar])
    const theirs = await phone(null)
    await fillJoin(theirs, { code, year: 2000, name: 'Wendy Ooi', email: 'wendy@example.com' })
    await press(theirs, 'Create account')
    await see(theirs, 'Your week')
    const [{ id: wendy }] = await sql(`select id from profiles where name = 'Wendy Ooi'`)

    const page = await phone('mei', '/console', wide)
    const change = page.getByRole('button', { name: 'Change access for Wendy Ooi' })
    const open = async () => { await change.click(); await press(page, 'Remove from Glow Gen'); await see(page, 'Remove Wendy Ooi from Glow Gen?') }
    await open()
    await press(page, 'Close')
    expect(await sql('select 1 from profiles where id = $1', [wendy])).toHaveLength(1)
    // The connection drops after the account has gone, so their files are still there. The same button tries again.
    await open()
    await page.route('**/storage/v1/object/list/receipts', (r) => r.abort())
    await press(page, 'Yes, remove them')
    await see(page, "They're removed, but their photo or receipts are still stored")
    expect(await sql('select 1 from profiles where id = $1', [wendy])).toEqual([])
    page.problems.length = 0
    await page.unroute('**/storage/v1/object/list/receipts')
    // Coming back to the app loads the list again, without them. The box is still there.
    const again = page.waitForResponse((r) => r.url().includes('/rest/v1/profiles?') && r.url().includes('person_details'))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await again
    await change.waitFor({ state: 'detached' })
    await press(page, 'Yes, remove them')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await part(page, 'Changes')
    await see(page, 'Removed Wendy Ooi from Glow Gen')
    // Lines from before they left still say who it was.
    await see(page, 'Wendy Ooi joined')

    await theirs.reload()
    await theirs.getByLabel('Email', { exact: true }).waitFor()
    expect(await theirs.evaluate(() => localStorage.getItem('glow.session'))).toBeNull()
    // The sign-in was for nobody, and the server said so.
    expect(theirs.problems.every((p) => /user_not_found|403/.test(p)), theirs.problems.join()).toBe(true)
    theirs.problems.length = 0
  })

  test('a double tap on a small phone does not remove anyone', async () => {
    const page = await phone('mei', '/console', { viewport: { width: 375, height: 553 } })
    await page.getByRole('button', { name: 'Change access for ivy' }).click()
    const first = page.getByRole('button', { name: 'Remove from Glow Gen' })
    await first.scrollIntoViewIfNeeded()
    const at = await first.boundingBox()
    await first.click()
    const yes = page.getByRole('button', { name: 'Yes, remove them' })
    await yes.click({ force: true, timeout: 300 }).catch(() => {})
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
    await page.waitForFunction(() => [...document.querySelectorAll('dialog button')].some((b) => b.textContent === 'Yes, remove them' && !b.disabled))
    expect(await sql('select 1 from profiles where id = $1', [id('ivy')])).toHaveLength(1)
  })

  test('the button is there only for people you may remove', async () => {
    const can = async (who, name) => {
      const page = await phone(who, '/console', wide)
      await page.getByRole('button', { name: `Change access for ${name}` }).click()
      await page.getByRole('dialog').waitFor()
      return page.getByRole('button', { name: 'Remove from Glow Gen' }).count()
    }
    expect(await Promise.all([can('gabriel', 'mei'), can('gabriel', 'joel'), can('mei', 'rachel')])).toEqual([1, 1, 1])
    expect(await Promise.all([can('mei', 'gabriel'), can('mei', 'mei'), can('gabriel', 'gabriel')])).toEqual([0, 0, 0])
  })
})

describe('Quiz', () => {
  const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'quiz'`, [on])
  const picked = `select picked from quiz_answers a join quiz_questions q on q.id = question_id where person_id = $1 and quiz_id = $2 order by position`
  const as_picked = (list) => list.map((picked) => ({ picked }))
  const heading = (page, name) => page.getByRole('heading', { name }).waitFor()
  // The app ignores taps for a moment after a question appears.
  const pick = async (page, name) => { const choice = page.locator('.choice', { hasText: name }); await choice.waitFor(); await page.waitForTimeout(550); await choice.click() }
  const onward = async (page, name) => { await page.getByRole('button', { name, exact: true }).waitFor(); await page.waitForTimeout(550); await press(page, name) }
  let quiz
  beforeAll(async () => { await switched(true); await sql('delete from quizzes') })
  beforeEach(async () => { await sql('delete from quizzes'); quiz = await putQuiz(sql) })
  afterAll(async () => { await sql('delete from quizzes'); await switched(false) })

  test('a member answers from Home, comes back to where they were, and sees their score', async () => {
    await sql(`insert into quiz_answers (person_id, question_id, picked) select $1, id, (array[2,3,1,3,4,2,1,3])[position] from quiz_questions where quiz_id = $2 and position <= 8`, [id('joel'), quiz.id])
    const page = await phone('joel')
    await page.getByRole('link', { name: /Mark 2 quiz.*8 of 10 answered/ }).click()
    await see(page, '9 of 10')
    await see(page, 'Tap an answer. You can look it up first.')
    await pick(page, 'Figs')
    await see(page, 'Your answer')
    await see(page, 'Right answer')
    await see(page, 'Mark 2:23. They were walking through grain fields.')
    await stored(picked, [id('joel'), quiz.id], as_picked([2, 3, 1, 3, 4, 2, 1, 3, 1]))
    await page.reload()
    await heading(page, 'The Sabbath was made for whom?')
    await pick(page, 'People')
    await see(page, 'Correct')
    await press(page, 'See my score')
    await heading(page, 'You know this chapter')
    await see(page, "Your score goes into Lantern's average. Only you and your cell leader can see it.")
    await page.waitForTimeout(550)
    await page.getByRole('link', { name: 'See how the cells are doing' }).click()
    await page.getByRole('img', { name: 'You got 9 out of 10' }).waitFor()
    // Named once the quiz has loaded, not before.
    await expect.poll(() => page.title()).toMatch(/^Mark 2.+, Glow Gen$/)
    expect(await page.evaluate(() => document.activeElement.tagName)).toBe('H1')
    await page.getByText(/^1 of \d+ answered$/).waitFor()
    await see(page, 'A cell shows here once three people in it have finished.')
    await page.getByRole('link', { name: 'Go over my answers' }).click()
    await see(page, '1 of 10')
    await see(page, 'Correct')
  })

  test('trying again is practice, and is not stored', async () => {
    await putAnswers(sql, id('joel'), quiz, 10)
    const before = await sql(picked, [id('joel'), quiz.id])
    const page = await phone('joel', `/quiz/${quiz.id}`)
    for (let n = 0; n < 10; n++) await onward(page, n < 9 ? 'Next question' : 'See my score')
    await heading(page, 'Good start. Read it once more')
    await onward(page, 'Try again for practice')
    await see(page, "This is practice, so it doesn't count.")
    for (let n = 0; n < 10; n++) {
      await page.waitForTimeout(550)
      await page.locator('.choice').nth(RIGHT[n] - 1).click()
      await press(page, n < 9 ? 'Next question' : 'See my score')
    }
    await heading(page, 'You know this chapter')
    await see(page, 'Your first score, 0 out of 10, is the one that counts.')
    expect(await sql(picked, [id('joel'), quiz.id])).toEqual(before)
  })

  test('taps in a hurry do not answer twice, or answer the next question', async () => {
    const page = await phone('joel', `/quiz/${quiz.id}`)
    await pick(page, 'Capernaum')
    await page.locator('.choice', { hasText: 'Nazareth' }).click({ force: true })
    await press(page, 'Next question')
    await page.locator('.choice', { hasText: 'Two' }).click()
    await page.waitForTimeout(400)
    await see(page, 'Tap an answer')
    await stored(picked, [id('joel'), quiz.id], as_picked([2]))
    // The same on the way to the score: the button that takes its place starts a practice round.
    await sql('delete from quiz_answers where person_id = $1', [id('joel')])
    await putAnswers(sql, id('joel'), quiz)
    await sql('delete from quiz_answers where question_id = $1', [quiz.questions[9]])
    await page.reload()
    await pick(page, 'People')
    const button = await page.getByRole('button', { name: 'See my score' }).boundingBox()
    await page.mouse.dblclick(button.x + 150, button.y + 30, { delay: 20 })
    await page.waitForTimeout(300)
    await heading(page, 'You know this chapter')
  })

  test('someone who has finished stays on their score when the quiz closes', async () => {
    await putAnswers(sql, id('joel'), quiz)
    await sql('delete from quiz_answers where question_id = $1', [quiz.questions[9]])
    const page = await phone('joel', `/quiz/${quiz.id}`)
    await pick(page, 'People')
    await see(page, 'Correct')
    await page.waitForTimeout(550)
    await press(page, 'See my score')
    await heading(page, 'You know this chapter')
    expect(await page.evaluate(() => document.activeElement.textContent)).toContain('You got 10 out of 10')
    await sql(`update quizzes set closes_at = now() - interval '1 minute' where id = $1`, [quiz.id])
    const again = page.waitForResponse('**/rpc/my_quizzes')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await again
    await page.waitForTimeout(500)
    await heading(page, 'You know this chapter')
  })

  test('an answer whose reply was lost can be sent again, and the first one stands', async () => {
    const page = await phone('joel', `/quiz/${quiz.id}`)
    await page.route('**/rest/v1/quiz_answers*', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    await pick(page, 'Bethany')
    await page.getByRole('alert').first().waitFor()
    await pick(page, 'Capernaum')
    await see(page, 'Your answer')
    await stored(picked, [id('joel'), quiz.id], as_picked([3]))
    page.problems.length = 0
  })

  test('a quiz that closes halfway goes on as practice', async () => {
    const page = await phone('joel', `/quiz/${quiz.id}`)
    await see(page, 'Tap an answer')
    await sql(`update quizzes set closes_at = now() - interval '1 minute' where id = $1`, [quiz.id])
    await pick(page, 'Capernaum')
    await see(page, "This quiz has closed, so this is practice and doesn't count.")
    await pick(page, 'Capernaum')
    await see(page, 'Correct')
    await stored(picked, [id('joel'), quiz.id], [])
    await page.getByRole('link', { name: 'Close' }).click()
    await see(page, 'No quiz right now')
    await page.getByRole('link', { name: /Mark 2 quiz/ }).click()
    await see(page, "You didn't finish this one")
    await page.getByRole('link', { name: 'Try it for practice' }).waitFor()
    page.problems.length = 0
  })

  test("a cell leader sees their cell's scores, and a member does not", async () => {
    for (const [who, wrong] of [['joel', 1], ['hannah', 4], ['gabriel', 1]]) await putAnswers(sql, id(who), quiz, wrong)
    await putAnswers(sql, id('rachel'), quiz, 2)
    const page = await phone('rachel', `/quiz/${quiz.id}/results`)
    await page.getByRole('listitem').filter({ hasText: 'Lantern' }).getByText('8.0').waitFor()
    await see(page, 'The one most people missed')
    await see(page, 'Capernaum, Mark 2:1.')
    await page.getByRole('listitem').filter({ hasText: 'hannah' }).getByText('6', { exact: true }).waitFor()
    const member = await phone('joel', `/quiz/${quiz.id}/results`)
    await see(member, 'Lantern')
    expect(await member.getByText('hannah').count()).toBe(0)
  })

  test('nobody sees results before finishing, or a draft, or the writing pages', async () => {
    const draft = await putQuiz(sql, { chapter: 3, draft: true })
    const page = await phone('joel', `/quiz/${quiz.id}/results`)
    await see(page, 'Tap an answer')
    for (const path of [`/quiz/${draft.id}`, `/quiz/${draft.id}/results`]) {
      await page.goto(app + path)
      await see(page, 'Mark 2 quiz')
      expect(await page.getByText('Mark 3 quiz').count()).toBe(0)
      expect(await page.getByRole('link', { name: 'Write a quiz' }).count()).toBe(0)
    }
    await page.goto(`${app}/quiz/new`)
    await see(page, 'Mark 2 quiz')
    expect(await page.getByRole('button', { name: 'Start writing' }).count()).toBe(0)
    for (const path of [`/quiz/${draft.id}/write`, `/quiz/${quiz.id}/write/1`]) {
      await page.goto(app + path)
      await see(page, 'Your week')
    }
  })

  test('a quiz leader writes a quiz, opens it and deletes it', async () => {
    const page = await phone('esther', '/quiz')
    await page.getByRole('link', { name: 'Write a quiz' }).click()
    await page.getByLabel('Book of the Bible').selectOption('Luke')
    await page.getByLabel('Chapter').selectOption('5')
    await page.getByLabel('Quiz closes').fill('2020-01-01T21:00')
    await press(page, 'Start writing')
    await see(page, 'Choose a closing time that has not passed yet')
    await page.getByLabel('Quiz closes').fill(`${YEAR + 1}-06-06T21:00`)
    await press(page, 'Start writing')
    await heading(page, 'Luke 5 quiz')
    await see(page, 'Question 1 of 10, draft')

    await page.getByLabel('Question', { exact: true }).fill('Whose boat did Jesus get into?')
    await page.getByLabel('Verse').fill('three')
    await press(page, 'Save draft')
    await see(page, 'Write a verse from this chapter')
    for (const elsewhere of ['Luke 6:3', '5:3-6:1', '20-5:3']) {
      await page.getByLabel('Verse').fill(elsewhere)
      await press(page, 'Save draft')
      await see(page, 'Write a verse from this chapter')
    }
    await page.getByLabel('Verse').fill('Luke 5:3')
    await press(page, 'Next question')
    await see(page, 'Question 2 of 10, draft')
    await expect.poll(() => page.evaluate(() => document.activeElement.textContent)).toBe('Luke 5 quiz')
    const [{ id: made }] = await sql(`select id from quizzes where book = 'LUK'`)
    await page.goto(`${app}/quiz/${made}/write`)
    await see(page, 'Something is missing')
    expect(await page.getByRole('button', { name: 'Open the quiz' }).isDisabled()).toBe(true)

    for (let n = 2; n <= 10; n++) await ok(as('esther').rpc('save_quiz_question', asked(made, n)))
    await page.getByRole('link', { name: /Whose boat/ }).click()
    expect(await page.getByLabel('Verse').inputValue()).toBe('3')
    await page.getByLabel('Question, In Chinese').fill('耶稣上了谁的船？')
    for (const [i, [en, zh]] of [['Simon', '西门'], ['James', '雅各'], ['John', '约翰'], ['Levi', '利未']].entries()) {
      await page.getByLabel(`Answer ${i + 1} in English`).fill(en)
      await page.getByLabel(`Answer ${i + 1} in Chinese`).fill(zh)
    }
    await page.getByLabel('Answer 1 is the right one').check()
    await press(page, 'Save draft')
    await see(page, '10 of 10 questions ready, draft')
    // The closing time passed while it was being written.
    await sql(`update quizzes set closes_at = now() - interval '1 day' where id = $1`, [made])
    await page.reload()
    await see(page, 'Choose a closing time that has not passed yet')
    expect(await page.getByRole('button', { name: 'Open the quiz' }).isDisabled()).toBe(true)
    await page.getByLabel('Quiz closes').fill(`${YEAR + 1}-06-07T21:00`)
    await press(page, 'Save')
    await press(page, 'Open the quiz')
    await page.getByRole('dialog').getByRole('button', { name: 'Open the quiz' }).click()
    await see(page, '10 of 10 questions ready, open')

    const member = await phone('joel', `/quiz/${made}`)
    await pick(member, 'Simon')
    await see(member, 'Correct')
    // An open quiz cannot be left with gaps.
    await page.getByRole('link', { name: /Whose boat/ }).click()
    await page.getByLabel('Answer 4 in Chinese').fill('')
    await press(page, 'Save')
    await see(page, 'Fill in every box')
    await see(page, 'keep each answer in its place')
    await page.getByRole('link', { name: 'Back' }).click()
    await press(page, 'Leave')
    await press(page, 'Delete this quiz')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete this quiz' }).click()
    await stored(`select 1 from quizzes where book = 'LUK'`, [], [])
    await see(page, 'Mark 2 quiz')
  })

  test('in Chinese, the questions and answers are Chinese', async () => {
    const page = await phone('ivy', `/quiz/${quiz.id}`, { locale: 'zh-CN' })
    await page.route('**/rest/v1/profiles*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      const reply = await route.fetch()
      await route.fulfill({ response: reply, body: (await reply.text()).replaceAll('"language":"en"', '"language":"zh-Hans"') })
    })
    await page.reload()
    await heading(page, '众人挤满屋子的时候，耶稣在哪座城？')
    await pick(page, '迦百农')
    await see(page, '答对了')
    await see(page, '马可福音 2:1。他又回到了迦百农。')
  })

  test('switched off, members have no quiz and developers do', async () => {
    await switched(false)
    try {
      const page = await phone('joel', `/quiz/${quiz.id}`)
      await see(page, 'Your week')
      expect(await page.getByText('Quiz').count()).toBe(0)
      const dev = await phone('gabriel', '/quiz')
      await see(dev, 'Mark 2 quiz')
    } finally {
      await switched(true)
    }
  })

  test('it fits a small phone, with the longest question and answers', async () => {
    const long = 'Whichever of these was the reason they gave for it, '.repeat(4).slice(0, 200)
    await sql('update quiz_questions set question = $1, options = array[$2, $2, $2, $2] where quiz_id = $3', [long, long.slice(0, 80), quiz.id])
    await putAnswers(sql, id('esther'), quiz, 5)
    for (const path of ['', '/results', '/write', '/write/3']) {
      const page = await phone('esther', `/quiz/${quiz.id}${path}`, { viewport: { width: 320, height: 568 } })
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0)
    }
  })
})

describe('Worship', () => {
  const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'worship_schedule'`, [on])
  const inPlace = `select person_id, coming from worship_roster where service_id = $1 and part = $2`
  const kept = `select title, title_zh, song_key, chords is not null as sheet from worship_songs where service_id = $1 order by position`
  const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
  const dayMonth = (day) => longDay(day).split(' ').slice(1).join(' ')
  const clear = async () => { for (const table of ['worship_services', 'worship_parts', 'worship_away']) await sql(`delete from ${table}`) }
  let service, later
  beforeAll(() => switched(true))
  beforeEach(async () => {
    await clear()
    for (const [who, parts] of [['joel', ['keyboard', 'sound']], ['hannah', ['keyboard', 'vocals']], ['rachel', ['leader']], ['daniel', ['drums']]]) await giveParts(sql, id(who), parts)
    service = await putService(sql, { days: 3, roster: { leader: [id('rachel'), true], keyboard: id('joel'), slides: 'none', guitar: 'none' }, songs: [['Holy, Holy, Holy', '圣哉三一', 'D'], ['Amazing Grace', '', 'G']] })
    later = await putService(sql, { days: 10, roster: { sound: id('joel') } })
  })
  afterAll(async () => { await clear(); await switched(false) })

  test('a member says yes on Home, then "I can\'t", and someone else takes the place', async () => {
    const page = await phone('joel')
    await see(page, "5:00 pm, you're on keyboard")
    await press(page, "I'll be there")
    await stored(inPlace, [service.id, 'keyboard'], [{ person_id: id('joel'), coming: true }])
    await page.getByRole('button', { name: "I'll be there", pressed: true }).waitFor()
    // The cell steps back to a tile, and a later service asks too.
    const tile = page.getByRole('link', { name: /Lantern cell/ })
    const answer = 'select answer from meeting_replies where meeting_id = $1 and person_id = $2'
    const [before] = await sql(answer, [meetings.Lantern, id('joel')])
    for (const [is, words] of [[null, 'Are you coming?'], ['not_this_week', 'Not this week'], ['coming', "You're coming"]]) {
      await sql('delete from meeting_replies where meeting_id = $1 and person_id = $2', [meetings.Lantern, id('joel')])
      if (is) await sql('insert into meeting_replies values ($1, $2, $3)', [meetings.Lantern, id('joel'), is])
      await page.reload()
      await tile.getByText(words).waitFor()
    }
    if (!before) await sql('delete from meeting_replies where meeting_id = $1 and person_id = $2', [meetings.Lantern, id('joel')])
    await page.getByRole('link', { name: `${dayMonth(later.day)} You're on sound. Can you make it?` }).waitFor()
    await press(page, "I can't")
    await see(page, 'Ask someone to swap')
    await see(page, 'hannah plays keyboard and is free.')
    await page.getByRole('button', { name: 'Ask hannah' }).click()
    await see(page, 'Waiting for hannah to say yes')
    await page.getByRole('button', { name: 'Asked hannah' }).waitFor()

    const friend = await phone('hannah')
    await see(friend, "joel can't make")
    await see(friend, "Could you do it? You'd be on keyboard.")
    await friend.locator('.card', { hasText: 'Could you do it?' }).getByRole('button', { name: "I'll be there" }).click()
    await stored(inPlace, [service.id, 'keyboard'], [{ person_id: id('hannah'), coming: true }])
    await see(friend, "You're on keyboard")
    await see(friend, 'See you there')
    await page.reload()
    await page.getByRole('heading', { name: 'Songs' }).waitFor()
    expect(await page.getByText('Can you make it?').count()).toBe(0)
  })

  test('the schedule shows who serves, and what you do next', async () => {
    const page = await phone('joel', '/worship')
    await see(page, 'rachel leads')
    await page.getByRole('button', { name: `${longDay(service.day)}, you are serving`, pressed: true }).waitFor()
    await page.getByRole('listitem').filter({ hasText: 'You' }).getByText('Keyboard').waitFor()
    await page.getByRole('listitem').filter({ hasText: 'Needed' }).getByText('Drums').waitFor()
    await see(page, "When you're next on")
    await page.getByRole('link', { name: `${dayMonth(later.day)} Sound desk` }).waitFor()
    for (const planning of ['Plan a service', 'Worship team']) expect(await page.getByText(planning).count()).toBe(0)
    await page.getByRole('link', { name: 'Open songs and team' }).click()
    await page.getByRole('heading', { name: longDay(service.day) }).waitFor()
    await see(page, 'Service 5:00 pm, rehearsal 3:00 pm')
    await page.getByRole('listitem').filter({ hasText: 'Holy, Holy, Holy' }).getByText('圣哉三一').waitFor()
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'rachel leads')
  })

  test('someone who does not serve sees the service, with nothing to answer or plan', async () => {
    const page = await phone('ivy')
    await page.getByRole('link', { name: /Youth service, 5:00 pm.*See the songs and team/ }).click()
    await see(page, 'Holy, Holy, Holy')
    for (const name of ["I'll be there", 'Ask hannah']) expect(await page.getByRole('button', { name }).count()).toBe(0)
    for (const path of [`/worship/${service.id}/roster`, `/worship/${service.id}/songs`, `/worship/${service.id}/time`]) {
      await page.goto(app + path)
      await see(page, 'Your week')
    }
    for (const path of ['/worship/new', '/worship/team', '/worship']) {
      await page.goto(app + path)
      await see(page, 'rachel leads')
      expect(await page.getByRole('button', { name: 'Save' }).count()).toBe(0)
    }
    expect(await page.getByRole('button', { name: "Mark days I'm away" }).count()).toBe(0)
  })

  test('days away are marked and taken back, with a hint when already serving', async () => {
    const page = await phone('joel', '/worship')
    await press(page, "Mark days I'm away")
    const day = page.getByRole('dialog').getByRole('button', { name: longDay(service.day) })
    await day.click()
    await stored('select day::text from worship_away where person_id = $1', [id('joel')], [{ day: service.day }])
    await see(page, 'You\'re on the roster for one of these days')
    await page.getByRole('dialog').getByRole('button', { name: longDay(service.day), pressed: true }).click()
    await stored('select 1 from worship_away where person_id = $1', [id('joel')], [])
  })

  test('a worship leader plans a service from start to finish', async () => {
    await sql(`insert into worship_away select $1, (day + 7)::date from worship_services where id = $2`, [id('hannah'), later.id])
    const page = await phone('esther', '/worship')
    await page.getByRole('link', { name: /Plan a service/ }).click()
    const date = page.getByLabel('Date')
    const wanted = await date.inputValue()
    expect(Date.parse(wanted) - Date.parse(later.day)).toBe(7 * 864e5)
    await date.fill(service.day)
    await press(page, 'Save')
    await see(page, 'There is already a service on that day')
    page.problems.length = 0
    await date.fill(wanted)
    await page.getByLabel('Rehearsal').fill('18:00')
    await press(page, 'Save')
    await see(page, 'The rehearsal has to be before the service')
    await page.getByLabel('Rehearsal').fill('15:00')
    await press(page, 'Save')

    await page.getByRole('heading', { name: longDay(wanted) }).waitFor()
    const [{ id: made }] = await sql('select id from worship_services where day = $1', [wanted])
    await page.getByLabel('Leader', { exact: true }).selectOption('rachel')
    await see(page, 'Free that day')
    await see(page, 'joel is free that day')
    await page.getByLabel('Keyboard', { exact: true }).selectOption('hannah, away')
    await see(page, 'Away that day')
    await page.getByLabel('Keyboard', { exact: true }).selectOption('joel')
    await page.getByLabel('Slides', { exact: true }).selectOption('Not this time')
    await press(page, 'Save without sending')
    await see(page, 'Not sent yet. Only worship leaders can see this.')
    const member = await phone('joel', `/worship/${made}`)
    await see(member, 'rachel leads') // back on the schedule, at the service before it

    await page.getByRole('link', { name: /Choose the songs/ }).click()
    // Letter by letter: an earlier song with a shorter title leaves nothing behind.
    await page.getByLabel('Title', { exact: true }).pressSequentially('Amazing Grace Again')
    expect(await page.getByLabel('Title', { exact: true }).inputValue()).toBe('Amazing Grace Again')
    expect(await page.getByLabel('Key', { exact: true }).inputValue()).toBe('')
    await page.getByLabel('Title', { exact: true }).fill('Holy, Holy, Holy')
    expect(await page.getByLabel('Title, In Chinese').inputValue()).toBe('圣哉三一')
    expect(await page.getByLabel('Key', { exact: true }).inputValue()).toBe('D')
    await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') })
    await see(page, 'Choose a PDF or a picture')
    const picture = readFileSync('public/apple-touch-icon.png')
    await page.locator('input[type=file]').setInputFiles({ name: 'holy.png', mimeType: 'image/png', buffer: picture })
    await see(page, 'Chord sheet added')
    await press(page, 'Add a song')
    await page.getByLabel('Title', { exact: true }).nth(1).fill('Be Thou My Vision')
    await press(page, 'Move song 2 up')
    await press(page, 'Save')
    await see(page, 'Be Thou My Vision')
    await stored(kept, [made], [{ title: 'Be Thou My Vision', title_zh: '', song_key: '', sheet: false }, { title: 'Holy, Holy, Holy', title_zh: '圣哉三一', song_key: 'D', sheet: true }])

    await page.getByRole('link', { name: /Plan the roster/ }).click()
    await press(page, 'Send to team')
    const whatsapp = new URL(await page.getByRole('link', { name: 'Tell them on WhatsApp' }).getAttribute('href'))
    expect(whatsapp.searchParams.get('text')).toContain('Keyboard: joel')
    expect(whatsapp.searchParams.get('text')).toContain(`${app}/worship/${made}`)
    await member.goto(`${app}/worship/${made}`)
    await see(member, "You're on keyboard")
    await member.getByRole('link', { name: 'Open chord sheets' }).click()
    const sheet = member.getByRole('img', { name: 'Chord sheet for Holy, Holy, Holy' })
    await sheet.waitFor()
    await expect.poll(() => sheet.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
  })

  test('two leaders cannot undo each other\'s songs, and saving waits for a chord sheet', async () => {
    const page = await phone('esther', `/worship/${service.id}/songs`)
    await page.getByLabel('Title', { exact: true }).first().waitFor()
    await page.route('**/storage/v1/object/chord-sheets/*', async (route) => { await new Promise((go) => setTimeout(go, 1500)); await route.continue() })
    await page.locator('input[type=file]').first().setInputFiles({ name: 'holy.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
    await see(page, 'Uploading')
    expect(await page.getByRole('button', { name: 'Save' }).isDisabled()).toBe(true)
    await see(page, 'Chord sheet added')
    await sql(`insert into worship_songs values ($1, 3, 'Be Thou My Vision', '', 'C')`, [service.id])
    await press(page, 'Save')
    await see(page, 'Someone else changed these songs')
    await stored('select count(*)::int as n from worship_songs where service_id = $1', [service.id], [{ n: 3 }])
    page.problems.length = 0
  })

  test('whoever cannot come is not offered again for that service, and shows as needed', async () => {
    await sql(`update worship_roster set coming = false where service_id = $1 and part in ('leader', 'keyboard')`, [service.id])
    const page = await phone('esther', '/worship')
    await see(page, 'No leader yet')
    await page.goto(`${app}/worship/${service.id}/roster`)
    // Joel also does sound, but has said he cannot come.
    await see(page, 'Nobody who does this is free')
    await page.getByLabel('Sound', { exact: true }).selectOption('joel')
    expect(await page.locator('.part', { hasText: 'Sound' }).getByText("Can't make it").count()).toBe(1)
  })

  test('a service far ahead can still be found and moved', async () => {
    const far = await putService(sql, { days: 500, sent: false })
    const page = await phone('esther', `/worship/${far.id}`)
    await page.getByRole('link', { name: /Date and time/ }).waitFor()
  })

  test('a roster keeps a swap made while it was open, and copies the last one', async () => {
    const page = await phone('esther', `/worship/${service.id}/roster`)
    await see(page, 'daniel is free that day')
    await sql(`update worship_roster set person_id = $1, coming = true where service_id = $2 and part = 'keyboard'`, [id('hannah'), service.id])
    await page.getByLabel('Drums', { exact: true }).selectOption('daniel')
    await press(page, 'Save changes')
    const link = await page.getByRole('link', { name: 'Tell them on WhatsApp' }).getAttribute('href')
    expect(new URL(link).searchParams.get('text')).toContain('Keyboard: hannah')
    await stored(inPlace, [service.id, 'drums'], [{ person_id: id('daniel'), coming: null }])
    await stored(inPlace, [service.id, 'keyboard'], [{ person_id: id('hannah'), coming: true }])
    await page.goto(`${app}/worship/${later.id}/roster`)
    await press(page, 'Copy last week')
    expect(await page.getByLabel('Keyboard', { exact: true }).inputValue()).toBe(id('hannah'))
    expect(await page.getByLabel('Slides', { exact: true }).inputValue()).toBe('none')
  })

  test('a worship leader sees on Home what a roster still needs, says who can do what, and cancels a service', async () => {
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part in ('vocals', 'sound')`, [id('hannah'), service.id])
    const page = await phone('esther')
    await page.getByRole('link', { name: `${dayMonth(service.day)} roster No drummer yet` }).click()
    await page.getByRole('heading', { name: longDay(service.day) }).waitFor()
    await page.goto(`${app}/worship/team`)
    await page.getByRole('button', { name: /ivy/ }).click()
    await page.getByLabel('Drums').check()
    await press(page, 'Save')
    await stored('select part from worship_parts where person_id = $1', [id('ivy')], [{ part: 'drums' }])
    await page.goto(`${app}/worship/${service.id}/time`)
    await press(page, 'Cancel this service')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel this service' }).click()
    await stored('select cancelled_at is not null as gone from worship_services where id = $1', [service.id], [{ gone: true }])
    await see(page, 'No leader yet')
    const dev = await phone('gabriel', '/console/changes')
    await see(dev, 'Changed what ivy can do in worship')
    await see(dev, 'Cancelled the service')
  })

  test('someone with two parts answers for both, in Chinese too', async () => {
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'vocals'`, [id('joel'), service.id])
    const page = await phone('joel', `/worship/${service.id}`)
    await see(page, "You're on vocals and on keyboard")
    await page.route('**/rest/v1/profiles*', async (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      const reply = await route.fetch()
      await route.fulfill({ response: reply, body: (await reply.text()).replaceAll('"language":"en"', '"language":"zh-Hans"') })
    })
    await page.reload()
    await see(page, '你负责歌唱和键盘')
    await press(page, '来不了')
    await stored('select part, coming from worship_roster where person_id = $1 and service_id = $2 order by part', [id('joel'), service.id], [{ part: 'vocals', coming: false }, { part: 'keyboard', coming: false }])
    await see(page, 'hannah 会弹键盘，那天有空。')
    await page.getByRole('listitem').filter({ hasText: '圣哉三一' }).waitFor()
  })

  test('switched off, members have no worship and developers do', async () => {
    await switched(false)
    try {
      const page = await phone('joel', `/worship/${service.id}`)
      await see(page, 'Your week')
      expect(await page.getByText('Worship').count()).toBe(0)
      const dev = await phone('gabriel', '/worship')
      await see(dev, 'rachel leads')
    } finally { await switched(true) }
  })

  test('it fits a small phone, with everyone serving, in either language', async () => {
    await sql(`insert into worship_roster (service_id, part) values ($1, 'slides'), ($1, 'guitar')`, [service.id])
    await sql(`update worship_roster set person_id = $1, coming = false where service_id = $2 and part = 'keyboard'`, [id('esther'), service.id])
    await sql(`update worship_songs set title = $1 where service_id = $2`, ['Verylongtitlewithoutanyspacesinit'.repeat(3), service.id])
    await Promise.all(['en-GB', 'zh-CN'].map(async (locale) => {
      for (const path of ['/', '/worship', `/worship/${service.id}`, `/worship/${service.id}/roster`, `/worship/${service.id}/songs`, `/worship/${service.id}/time`, '/worship/team', '/worship/new']) {
        const page = await phone('esther', path, { viewport: { width: 320, height: 568 }, locale })
        await page.waitForLoadState('networkidle')
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
      }
    }))
  })
})

describe('Events and camp', () => {
  const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'events_and_camp'`, [on])
  const mine = (event, who) => sql('select food, parent_answer, parent_name, receipt is not null as receipt, receipt_refused, paid_at is not null as paid from event_signups where event_id = $1 and person_id = $2', [event, id(who)])
  const picture = { name: 'receipt.png', mimeType: 'image/png', buffer: readFileSync('public/apple-touch-icon.png') }
  const clear = async () => sql(`delete from events where title <> 'Last camp'`)
  const done = (page, n) => page.getByText(n, { exact: true }).waitFor()
  let camp
  beforeAll(async () => { await switched(true); await makeTeen(sql, id('ivy')) })
  beforeEach(async () => { await clear(); camp = await putEvent(sql) })
  afterAll(async () => { await clear(); await makeAdult(sql, id('ivy')); await switched(false) })

  test('a teen signs up from Home, a parent says yes, and the payment is confirmed', async () => {
    const teen = await phone('ivy')
    await teen.getByRole('link', { name: /Glow Generation 2027 Sign-up open/ }).click()
    await done(teen, '0 of 4 done')
    await press(teen, 'Sign up')
    await teen.getByLabel("Any food you can't eat?").fill('No peanuts')
    await teen.getByRole('dialog').getByRole('button', { name: 'Sign up' }).click()
    await done(teen, '1 of 4 done')
    await see(teen, 'No peanuts')
    expect(await teen.getByRole('button', { name: 'Upload receipt' }).count()).toBe(0)

    const leader = await phone('esther', `/events/${camp}/people`)
    await see(leader, 'Waiting for a parent')
    await leader.getByRole('button', { name: /ivy/ }).click()
    await press(leader, 'Send to parent')
    const whatsapp = new URL(await leader.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href'))
    expect(whatsapp.origin + whatsapp.pathname).toBe('https://wa.me/60129990000')
    const link = whatsapp.searchParams.get('text').match(/http\S+/)[0]
    expect(link).toMatch(/\/parent\/event#[0-9a-f]{64}$/)

    const later = await phone('esther', `/events/${camp}/people`)
    await later.getByRole('button', { name: /ivy.*link made/ }).click()
    await see(later, 'It works for 7 days.')
    await later.getByRole('button', { name: 'Make a new link' }).waitFor()

    // The teen cannot answer from their own phone.
    await teen.goto(link)
    await teen.getByLabel('Your name').fill('Mum')
    await press(teen, 'Yes, they can go')
    await see(teen, 'Someone is signed in to Glow Gen on this phone')
    teen.problems.length = 0
    const parent = await phone(null, link.replace(app, ''))
    await see(parent, 'ivy would like to go to Glow Generation 2027')
    await see(parent, 'RM 180')
    await see(parent, 'Torch')
    expect(await parent.getByText(/[{}]/).count()).toBe(0)
    await translate(parent)
    await press(parent, 'Yes, they can go')
    await see(parent, 'Enter your name first')
    await parent.getByLabel('Your name').fill('Mrs Tan')
    await press(parent, 'Yes, they can go')
    await see(parent, 'Thank you. ivy can go to Glow Generation 2027.')
    await parent.reload()
    await see(parent, "This link doesn't work any more")

    await teen.goto(`${app}/events/${camp}`)
    await done(teen, '2 of 4 done')
    await see(teen, 'Mrs Tan')
    await press(teen, 'Upload receipt')
    await see(teen, 'Example Bank 1234 5678')
    await teen.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') })
    await see(teen, 'Choose a PDF or a picture')
    await teen.locator('input[type=file]').setInputFiles(picture)
    await done(teen, '3 of 4 done')
    await see(teen, 'Esther checks receipts every Sunday')

    await leader.reload()
    await see(leader, 'Receipts to check')
    await leader.getByRole('button', { name: /ivy/ }).click()
    const receipt = leader.getByRole('img', { name: 'Receipt from ivy' })
    await receipt.waitFor()
    await expect.poll(() => receipt.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
    await press(leader, 'RM 180 has arrived')
    await leader.getByRole('button', { name: 'Not paid after all' }).waitFor()
    expect(await mine(camp, 'ivy')).toEqual([{ food: 'No peanuts', parent_answer: true, parent_name: 'Mrs Tan', receipt: true, receipt_refused: false, paid: true }])
    await teen.reload()
    await done(teen, '4 of 4 done')
    await see(teen, 'See you there')
  })

  test('an adult has no parent step, changes the form, and takes it back', async () => {
    const page = await phone('joel', `/events/${camp}`)
    await done(page, '0 of 3 done')
    await see(page, 'Pay RM 180')
    expect(await page.getByText('Your parent approves').count()).toBe(0)
    await press(page, 'Sign up')
    await page.getByRole('dialog').getByRole('button', { name: 'Sign up' }).click()
    await done(page, '1 of 3 done')
    await see(page, 'no dietary needs')
    await press(page, 'Change my form')
    await page.getByLabel("Any food you can't eat?").fill('Vegetarian')
    await press(page, 'Save')
    await see(page, 'Vegetarian')
    await press(page, 'What to bring')
    await page.getByRole('listitem').getByText('Torch').waitFor()
    await press(page, 'Close')
    expect(await page.getByRole('link', { name: 'Ask Esther' }).getAttribute('href')).toBe('https://wa.me/60127771234')
    expect(await page.getByText('For camp leaders').count()).toBe(0)
    await press(page, 'Change my form')
    await press(page, 'Take back my sign-up')
    await page.getByRole('dialog').getByRole('button', { name: 'Take back my sign-up' }).click()
    await done(page, '0 of 3 done')
    expect(await mine(camp, 'joel')).toEqual([])
  })

  test('a leader asks for another receipt, and never accepts one they have not seen', async () => {
    const file = async () => {
      const name = `${id('joel')}/${crypto.randomUUID()}.png`
      await ok(as('joel').storage.from('receipts').upload(name, new Blob([picture.buffer], { type: 'image/png' }), { contentType: 'image/png' }))
      await ok(as('joel').rpc('send_receipt', { p_event: camp, p_file: name }))
    }
    await putSignup(sql, camp, id('joel'))
    await file()
    const leader = await phone('esther')
    await leader.getByRole('link', { name: /Events and camp 1 receipt to check/ }).click()
    await leader.getByRole('link', { name: /Glow Generation 2027/ }).click()
    await leader.getByRole('link', { name: /Sign-ups 1 receipt to check/ }).click()
    await leader.getByRole('button', { name: /joel/ }).click()
    await leader.getByRole('img', { name: 'Receipt from joel' }).waitFor()
    await file()
    await press(leader, 'RM 180 has arrived')
    await see(leader, 'They have just sent a different receipt')
    leader.problems.length = 0
    expect((await mine(camp, 'joel'))[0].paid).toBe(false)
    await press(leader, 'Ask for another receipt')
    await see(leader, 'Asked for another receipt')
    const page = await phone('joel', `/events/${camp}`)
    await see(page, 'Please send another one')
    await page.getByRole('button', { name: 'Upload receipt' }).waitFor()
    await press(leader, 'Paid another way')
    await leader.getByRole('button', { name: 'Not paid after all' }).waitFor()
    await press(leader, 'Take off the list')
    await leader.getByRole('dialog').getByRole('button', { name: 'Take off the list' }).click()
    await see(leader, 'Nobody has signed up yet')
    expect(await mine(camp, 'joel')).toEqual([])
  })

  test('a camp leader plans a camp, opens it, changes it and cancels it', async () => {
    const page = await phone('esther', '/events/new')
    await page.getByLabel('What is it?').selectOption('A camp')
    await page.getByLabel('Name', { exact: true }).fill('Beach camp')
    await page.getByLabel('Name, In Chinese').fill('海边营')
    await press(page, 'Save')
    await see(page, 'Fill in the name and the place')
    await page.getByLabel('Place', { exact: true }).fill('Port Dickson')
    await page.getByLabel('Cost in RM').fill('RM 1,250.50')
    await press(page, 'Save')
    await see(page, 'Fill in where to transfer to')
    await page.getByLabel('Where to transfer to').fill('Example Bank 99')
    expect(await page.getByLabel("Under-18s need a parent's yes").isDisabled()).toBe(true)
    await press(page, 'Save')
    await see(page, 'A draft. Only camp leaders can see it.')
    const [made] = await sql(`select id, is_camp, needs_parent, fee_sen, title_zh, opened_at from events where title = 'Beach camp'`)
    expect(made).toMatchObject({ is_camp: true, needs_parent: true, fee_sen: 125050, title_zh: '海边营', opened_at: null })
    const member = await phone('joel', `/events/${made.id}`)
    await see(member, 'Your week')
    expect(await member.getByText('Beach camp').count()).toBe(0)

    await press(page, 'Open it to everyone')
    await page.getByRole('dialog').getByRole('button', { name: 'Open it to everyone' }).click()
    await page.getByRole('link', { name: /Sign-ups 0 people signed up/ }).waitFor()
    await member.goto(`${app}/events/${made.id}`)
    await see(member, 'Pay RM 1,250.50')
    await page.getByRole('link', { name: /Change this event/ }).click()
    await page.getByLabel('Place', { exact: true }).fill('Melaka')
    // Another leader changes something else meanwhile.
    await sql(`update events set about = 'Bring a friend' where id = $1`, [made.id])
    await press(page, 'Save')
    await page.getByRole('link', { name: /Change this event/ }).waitFor()
    await stored('select venue, about from events where id = $1', [made.id], [{ venue: 'Melaka', about: 'Bring a friend' }])

    await putSignup(sql, made.id, id('joel'))
    await page.getByRole('link', { name: /Change this event/ }).click()
    await press(page, 'Cancel this event')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel this event' }).click()
    await page.getByRole('heading', { name: 'Earlier' }).waitFor()
    await member.goto(app)
    await member.getByRole('link', { name: /Beach camp Cancelled/ }).click()
    await see(member, 'This has been cancelled.')
  })

  test('a leader cannot confirm their own payment, and sees what was paid after the cost changes', async () => {
    await putSignup(sql, camp, id('esther'))
    await putSignup(sql, camp, id('joel'), { paid_at: new Date().toISOString() })
    await sql('update events set fee_sen = 25000 where id = $1', [camp])
    const page = await phone('esther', `/events/${camp}/people`)
    await page.getByRole('button', { name: /esther/ }).click()
    await see(page, 'This is your own.')
    expect(await page.getByRole('button', { name: 'Paid another way' }).count()).toBe(0)
    await press(page, 'Close')
    await page.getByRole('button', { name: /joel/ }).click()
    await see(page, 'Paid RM 180, confirmed')
    const member = await phone('joel', `/events/${camp}`)
    await done(member, '3 of 3 done')
    await see(member, 'Paid RM 180')
    // Made free, a receipt nobody has checked is no longer something to do.
    await sql('update event_signups set receipt = $1, receipt_at = now() where event_id = $2 and person_id = $3', [`${id('esther')}/x.pdf`, camp, id('esther')])
    await page.goto(`${app}/events`)
    await see(page, '1 receipt to check')
    await sql('update events set fee_sen = null where id = $1', [camp])
    await page.reload()
    await see(page, '2 people signed up')
    // What was paid is still there, to give back.
    await page.goto(`${app}/events/${camp}/people`)
    await page.getByRole('button', { name: /joel/ }).click()
    await see(page, 'Paid RM 180, confirmed')
    expect(await page.getByRole('button', { name: 'Not paid after all' }).count()).toBe(0)
  })

  test('the dates on a new event follow each other, even after one is cleared', async () => {
    const page = await phone('esther', '/events/new')
    const field = (name) => page.getByLabel(name, { exact: true })
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
    await page.getByLabel('What is it?').selectOption('A camp')
    await field('Starts').fill(day(100))
    expect(await field('Sign-up closes').inputValue()).toBe(day(99))
    await field('Starts').fill('')
    await field('Ends').fill(day(122))
    await field('Starts').fill(day(120))
    expect([await field('Starts').inputValue(), await field('Sign-up closes').inputValue()]).toEqual([day(120), day(119)])
    await field('Ends').fill(day(122))
    // One that was picked stays.
    await field('Sign-up closes').fill(day(90))
    await field('Starts').fill(day(130))
    expect([await field('Ends').inputValue(), await field('Sign-up closes').inputValue()]).toEqual([day(132), day(90)])
  })

  test('signing up again from a page left open keeps the food already written', async () => {
    const page = await phone('joel', `/events/${camp}`)
    await press(page, 'Sign up')
    await putSignup(sql, camp, id('joel'), { food: 'No peanuts' })
    await page.getByRole('dialog').getByRole('button', { name: 'Sign up' }).click()
    await see(page, 'No peanuts')
    expect((await mine(camp, 'joel'))[0].food).toBe('No peanuts')
    page.problems.length = 0 // the database saying it is already there
  })

  test("once it has started the start is fixed, and a parent's yes stays when the end moves", async () => {
    const now = await putEvent(sql, { title: 'On now', days: -3, length: 5 })
    await putSignup(sql, now, id('ivy'), { parent_answer: true })
    const page = await phone('esther', `/events/${now}/edit`)
    expect(await page.getByLabel('Starts', { exact: true }).isDisabled()).toBe(true)
    await page.getByLabel('Ends', { exact: true }).fill(new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10))
    expect(await page.getByText('Parents said yes to the old dates').count()).toBe(0)
    await press(page, 'Save')
    await page.getByRole('link', { name: /Change this event/ }).waitFor()
    await stored('select parent_answer from event_signups where event_id = $1', [now], [{ parent_answer: true }])
    // A time that has gone by would end it for good, so it is refused. Calling it off still works.
    await page.getByRole('link', { name: /Change this event/ }).click()
    await page.getByLabel('Ends', { exact: true }).fill(new Date(Date.now() - 864e5).toISOString().slice(0, 10))
    await page.getByLabel('Ends, Time', { exact: true }).fill('23:59')
    await press(page, 'Save')
    await see(page, 'Choose a time that has not passed yet')
    await press(page, 'Cancel this event')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel this event' }).click()
    await page.getByRole('heading', { name: 'Earlier' }).waitFor()
    expect((await sql('select cancelled_at from events where id = $1', [now]))[0].cancelled_at).not.toBeNull()
  })

  test('a draft whose dates have gone by can be given new ones', async () => {
    const old = await putEvent(sql, { title: 'Old plan', days: -9, open: false })
    const page = await phone('esther', `/events/${old}`)
    await press(page, 'Open it to everyone')
    await see(page, 'Change the dates first')
    await press(page, 'Close')
    await page.getByRole('link', { name: /Change this event/ }).click()
    await page.getByLabel('Starts', { exact: true }).fill(new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10))
    await page.getByLabel('Sign-up closes', { exact: true }).fill(new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10))
    await press(page, 'Save')
    await page.getByRole('link', { name: /Change this event/ }).waitFor()
    await press(page, 'Open it to everyone')
    await page.getByRole('dialog').getByRole('button', { name: 'Open it to everyone' }).click()
    await page.getByRole('link', { name: /Sign-ups 0 people signed up/ }).waitFor()
  })

  test('new dates warn the leader and ask the parent again', async () => {
    await putSignup(sql, camp, id('ivy'), { parent_answer: true })
    const page = await phone('esther', `/events/${camp}/edit`)
    const later = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10)
    await page.getByLabel('Starts', { exact: true }).fill(later)
    await see(page, 'Parents said yes to the old dates')
    expect(await page.getByLabel('Ends', { exact: true }).inputValue()).toBe(new Date(Date.parse(later) + 3 * 864e5).toISOString().slice(0, 10))
    await press(page, 'Save')
    await stored('select parent_answer from event_signups where event_id = $1', [camp], [{ parent_answer: null }])
  })

  test('an event with nothing to sign up for, and one whose sign-up has closed', async () => {
    const games = await putEvent(sql, { is_camp: false, title: 'Games night', days: 3, length: .1, signup_until: null, fee_sen: null })
    const closed = await putEvent(sql, { title: 'Full camp', signup_until: -1 })
    const page = await phone('hannah', `/events/${games}`)
    await see(page, 'No sign-up needed. Just come.')
    await page.goto(`${app}/events/${closed}`)
    await see(page, 'Sign-up closed')
    expect(await page.getByRole('button', { name: 'Sign up' }).count()).toBe(0)
    // Three coming up, so Home has the way to all of them.
    await page.goto(app)
    await page.getByRole('link', { name: /Events and camp 3 coming up/ }).click()
    await page.getByRole('link', { name: /Full camp/ }).waitFor()
  })

  test('members cannot reach the planning pages', async () => {
    const page = await phone('rachel')
    for (const path of ['/events/new', `/events/${camp}/edit`, `/events/${camp}/people`]) {
      await page.goto(app + path)
      await see(page, 'Your week')
    }
    await page.goto(`${app}/events`)
    await page.getByRole('link', { name: /Glow Generation 2027/ }).waitFor()
    expect(await page.getByText('Plan an event').count()).toBe(0)
  })

  test('switched off, members have no events and developers do', async () => {
    await switched(false)
    try {
      const page = await phone('joel', `/events/${camp}`)
      await see(page, 'Your week')
      expect(await page.getByText('Glow Generation 2027').count()).toBe(0)
      const dev = await phone('gabriel', `/events/${camp}`)
      await see(dev, 'Sign-ups')
    } finally { await switched(true) }
  })

  test('it fits a small phone, with long words, in either language', async () => {
    const long = 'Verylongwordwithoutanyspacesinit'
    await sql('update events set title = $1, title_zh = $1, venue = $2, venue_zh = $2, pay_to = $2, contact_name = $3 where id = $4', [long.repeat(2), long.repeat(3), long, camp])
    await putSignup(sql, camp, id('ivy'), { food: long.repeat(5) })
    await putSignup(sql, camp, id('esther'), { food: long })
    const token = await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('ivy') }))
    await Promise.all(['en-GB', 'zh-CN'].map(async (locale) => {
      for (const [who, path] of [['ivy', '/'], ['ivy', `/events/${camp}`], ...['/', '/events', '/events/new', `/events/${camp}`, `/events/${camp}/people`, `/events/${camp}/edit`].map((p) => ['esther', p]), [null, `/parent/event#${token}`]]) {
        const page = await phone(who, path, { viewport: { width: 320, height: 568 }, locale })
        await page.waitForLoadState('networkidle')
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
      }
    }))
  })
})

describe('Attendance and follow-up', () => {
  const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'attendance_and_follow_up'`, [on])
  const marks = `select name, here from attendance a join profiles p on p.id = person_id where meeting_id = $1 order by name`
  const lit = (page, name) => page.getByRole('button', { name: `${name} Here`, exact: true }).waitFor()
  const light = (page, name) => page.getByRole('button', { name: `${name} Not here`, exact: true }).click()
  const card = (page, name) => page.getByRole('article').filter({ hasText: name })
  let old, notes, joined, last, day
  beforeAll(async () => {
    old = (await sql('select id from cell_meetings')).map((m) => m.id)
    notes = (await sql('select id from follow_up_notes')).map((n) => n.id)
    joined = await sql('select id, created_at from profiles')
    await sql(`update profiles set created_at = now() - interval '300 days' where id = any($1)`, [['joel', 'hannah', 'rachel'].map(id)])
    await switched(true)
  })
  const clear = async () => {
    await sql('delete from cell_meetings where id <> all($1)', [old])
    await sql('delete from follow_up_notes where id <> all($1)', [notes])
  }
  beforeEach(async () => {
    await clear()
    const [row] = await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, now() - interval '1 day') returning id, starts_at`, [cells.Lantern])
    last = row.id
    day = row.starts_at
  })
  afterAll(async () => {
    await clear()
    for (const p of joined) await sql('update profiles set created_at = $2 where id = $1', [p.id, p.created_at])
    await switched(false)
  })

  test('a leader takes attendance from Home, adds a visitor, and puts it right later', async () => {
    const page = await phone('rachel')
    await see(page, 'To do')
    await page.getByRole('link', { name: `Take attendance Lantern cell, ${serviceTitle(inputDate(day), 'en')}` }).click()
    await see(page, '0 of 3 here')
    for (const name of ['rachel', 'joel', 'hannah']) await light(page, name)
    await page.getByRole('button', { name: 'hannah Here', exact: true }).click()
    await see(page, '2 of 3 here')
    for (const name of ['Kim', 'Ben']) {
      await press(page, 'Visitor')
      await page.getByLabel('First name').fill(` ${name} `)
      await press(page, 'Add')
    }
    await press(page, 'Take out Ben')
    await press(page, 'Save attendance')
    const row = page.getByRole('link', { name: `Attendance, ${shortDate(day, 'en')}` })
    await row.getByText('2 of 3 here, 1 visitor').waitFor()
    expect(await sql(marks, [last])).toEqual([{ name: 'hannah', here: false }, { name: 'joel', here: true }, { name: 'rachel', here: true }])
    await row.click()
    await lit(page, 'joel')
    await see(page, 'Kim')
    await light(page, 'hannah')
    await press(page, 'Take out Kim')
    await press(page, 'Save attendance')
    await row.getByText('3 of 3 here', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Home' }).click()
    await see(page, 'Your week')
    await page.waitForLoadState('networkidle')
    expect(await page.getByRole('link', { name: new RegExp(serviceTitle(inputDate(day), 'en')) }).count()).toBe(0)
  })

  test('a meeting that did not happen is taken off the list', async () => {
    const page = await phone('rachel', `/attendance/${last}`)
    await press(page, "We didn't meet")
    await see(page, "it can't be brought back")
    // Another leader takes it while this page is open, so nothing they saved is lost.
    await ok(as('gabriel').rpc('save_attendance', { p_meeting: last, p_here: [id('joel')], p_not_here: [], p_visitors: [], p_seen: null }))
    await page.getByRole('dialog').getByRole('button', { name: "We didn't meet" }).click()
    await see(page, 'This was saved somewhere else in the meantime')
    await lit(page, 'joel')
    expect(await sql('select cancelled_at from cell_meetings where id = $1', [last])).toEqual([{ cancelled_at: null }])
    await sql('delete from attendance_lists where meeting_id = $1', [last])
    await sql('delete from attendance where meeting_id = $1', [last])
    await page.reload()
    await press(page, "We didn't meet")
    await page.getByRole('dialog').getByRole('button', { name: "We didn't meet" }).click()
    await page.getByRole('link', { name: 'Home' }).waitFor()
    await stored('select cancelled_at is not null as gone from cell_meetings where id = $1', [last], [{ gone: true }])
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '1' }, 2)
    const [{ id: taken }] = await sql(`select id from cell_meetings where cell_id = $1 and id <> all($2) and cancelled_at is null`, [cells.Lantern, old])
    await page.goto(`${app}/attendance/${taken}`)
    await lit(page, 'joel')
    expect(await page.getByRole('button', { name: "We didn't meet" }).count()).toBe(0)
    await light(page, 'hannah')
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'Leave without saving?')
  })

  test('two leaders saving at once both see what the other marked', async () => {
    const page = await phone('rachel', `/attendance/${last}`)
    await light(page, 'joel')
    // Tapped by mistake and put back, so it is not a mark of Rachel's.
    await light(page, 'hannah')
    await page.getByRole('button', { name: 'hannah Here', exact: true }).click()
    await ok(as('gabriel').rpc('save_attendance', { p_meeting: last, p_here: [id('hannah')], p_not_here: [id('joel'), id('rachel')], p_visitors: ['Kim'], p_seen: null }))
    await press(page, 'Save attendance')
    await see(page, 'This was saved somewhere else in the meantime')
    for (const name of ['joel', 'hannah']) await lit(page, name)
    await see(page, 'Kim')
    // The refusal is expected, and nothing else went wrong.
    expect(page.problems.splice(0).every((p) => /400|save_attendance/.test(p))).toBe(true)
    await press(page, 'Save attendance')
    await see(page, '2 of 3 here, 1 visitor')
  })

  test('a leader follows someone up, writes a note, and takes it back', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '110000', [id('hannah')]: '111111', [id('rachel')]: '111111' }, 2)
    const page = await phone('rachel')
    await page.getByRole('link', { name: 'Check in on 1 person They have missed a few weeks' }).click()
    const joel = card(page, 'joel')
    await joel.getByRole('img', { name: 'Came 2 of the last 6 weeks' }).waitFor()
    await joel.getByText(/^Last came \d+ \w+/).waitFor()
    expect(await page.getByRole('article').count()).toBe(1)
    const whatsapp = new URL(await joel.getByRole('link', { name: 'Message joel' }).getAttribute('href'))
    expect(whatsapp.origin + whatsapp.pathname).toBe('https://wa.me/')
    expect(whatsapp.searchParams.get('text')).toContain('Hi joel')
    for (const note of ['Exams until May', 'Wants to come next week']) {
      await press(page, 'Add note about joel')
      await page.getByLabel('Note', { exact: true }).fill(note)
      await press(page, 'Save note')
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await joel.locator('p').getByText(note).waitFor()
    }
    // The latest shows, and the one before on asking.
    expect(await joel.getByText('Exams until May').count()).toBe(0)
    await press(page, '1 earlier note')
    await joel.getByText('Exams until May').waitFor()
    await page.waitForFunction(() => document.activeElement.textContent.includes('Exams until May'))
    await joel.getByRole('button', { name: 'Remove note' }).first().click()
    await page.getByRole('dialog').getByText('Wants to come next week').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Remove note' }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'Add note about joel')
    await stored('select note from follow_up_notes where person_id = $1', [id('joel')], [{ note: 'Exams until May' }])
    expect(await joel.getByText('Wants to come next week').count()).toBe(0)
  })

  test('an answer lost on the way leaves no visitor twice, and no wording that was changed', async () => {
    const lose = (page, path) => page.route(path, async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    const page = await phone('rachel', `/attendance/${last}`)
    await light(page, 'joel')
    await press(page, 'Visitor')
    await page.getByLabel('First name').fill('Kim')
    await press(page, 'Add')
    await lose(page, '**/rpc/save_attendance*')
    await press(page, 'Save attendance')
    await see(page, 'Check your connection')
    // Coming back to the app loads the list again, now with Kim on it.
    const again = page.waitForResponse(/cell_meetings/)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await again
    await page.waitForLoadState('networkidle')
    expect(await page.getByRole('button', { name: 'Take out Kim' }).count()).toBe(1)
    await press(page, 'Visitor')
    await page.getByLabel('First name').fill('Ben')
    await press(page, 'Add')
    await press(page, 'Save attendance')
    await see(page, '1 of 3 here, 2 visitors')
    expect((await sql('select visitors from attendance_lists where meeting_id = $1', [last]))[0].visitors).toEqual(['Kim', 'Ben'])

    await putWeeks(sql, cells.Lantern, { [id('joel')]: '000' }, 2)
    await page.goto(`${app}/follow-up`)
    await press(page, 'Add note about joel')
    await page.getByLabel('Note', { exact: true }).fill('Too much detail')
    await lose(page, '**/rest/v1/follow_up_notes*')
    await press(page, 'Save note')
    await see(page, 'Check your connection')
    await page.getByLabel('Note', { exact: true }).fill('Busy for now')
    await press(page, 'Save note')
    await stored('select note from follow_up_notes where person_id = $1', [id('joel')], [{ note: 'Busy for now' }])
    await card(page, 'joel').locator('p').getByText('Busy for now').waitFor()
    // Closed instead of tried again, the note that was stored after all shows up.
    await press(page, 'Add note about joel')
    await page.getByLabel('Note', { exact: true }).fill('Starts a new job')
    await lose(page, '**/rest/v1/follow_up_notes*')
    await press(page, 'Save note')
    await see(page, 'Check your connection')
    await press(page, 'Close')
    const newest = card(page, 'joel').locator('p').getByText('Starts a new job')
    await newest.waitFor()
    // Removing it again after a lost answer is not a refusal.
    await lose(page, '**/rest/v1/follow_up_notes*')
    await press(page, 'Remove note about joel')
    const remove = page.getByRole('dialog').getByRole('button', { name: 'Remove note' })
    await remove.click()
    await see(page, 'Check your connection')
    await remove.click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await newest.waitFor({ state: 'detached' })
    page.problems.length = 0 // the browser notes the lost answers
  })

  test('a meeting with attendance stays on its day, and the form says why', async () => {
    const [today] = await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, now() - interval '1 minute') returning id`, [cells.Lantern])
    await ok(as('rachel').rpc('save_attendance', { p_meeting: today.id, p_here: [id('joel')], p_not_here: [], p_visitors: [], p_seen: null }))
    const page = await phone('rachel', `/cell/meeting?cell=${cells.Lantern}&meeting=${today.id}`)
    await page.getByLabel('Date').fill(`${YEAR + 1}-06-04`)
    await press(page, 'Save')
    await see(page, 'Attendance has been taken for this meeting, so it stays on its day')
    page.problems.length = 0 // the browser notes the refusal
  })

  test('a developer makes someone the youth pastor, who follows up every cell', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '000' }, 2)
    const page = await phone('gabriel', '/console', { viewport: { width: 1280, height: 900 } })
    await page.getByRole('button', { name: 'Change access for esther' }).click()
    await page.getByRole('checkbox', { name: 'Youth pastor' }).click()
    await stored(`select count(*)::int n from leader_areas where person_id = $1 and area = 'pastor'`, [id('esther')], [{ n: 1 }])
    await press(page, 'Close')
    await part(page, 'Changes')
    await page.getByText('Gave esther access to follow-up in every cell').waitFor()
    try {
      const pastor = await phone('esther')
      await pastor.getByRole('link', { name: /^Check in on 1 person/ }).click()
      await pastor.getByRole('heading', { name: 'Lantern cell' }).waitFor()
      await card(pastor, 'joel').waitFor()
      await pastor.goto(`${app}/attendance/${last}`)
      await see(pastor, 'Your week')
    } finally { await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'pastor', p_cell: null })) }
  })

  test('members and other leaders cannot reach it, and nor can anyone but developers once it is off', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '000' }, 2)
    const shut = async (who, text) => {
      const page = await phone(who, '/cell')
      await page.getByRole('navigation').waitFor()
      await page.waitForLoadState('networkidle')
      for (const words of ['Attendance,', 'Worth a message']) expect(await page.getByText(words).count(), `${who} ${words}`).toBe(0)
      for (const path of ['/follow-up', `/attendance/${last}`]) { await page.goto(app + path); await see(page, text) }
    }
    await shut('joel', 'Your week')
    // Daniel leads Cedar, so the page opens for him and holds nothing about Lantern.
    const daniel = await phone('daniel', '/follow-up')
    await see(daniel, 'Nobody to check in on')
    await daniel.goto(`${app}/attendance/${last}`)
    await daniel.waitForURL('**/cell')
    await switched(false)
    try {
      await shut('rachel', 'Your week')
      await see(await phone('gabriel', `/attendance/${last}`), '0 of 3 here')
    } finally { await switched(true) }
  })

  test('it fits a small phone, with long names and notes, in either language', async () => {
    const long = 'Verylongwordwithoutanyspacesinit'
    const names = await sql('select id, name from profiles where id = any($1)', [[id('joel'), id('hannah')]])
    await sql('update profiles set name = $2 where id = any($1)', [names.map((n) => n.id), long])
    try {
      await putWeeks(sql, cells.Lantern, { [id('joel')]: '110000', [id('hannah')]: '000000' }, 2)
      await ok(as('rachel').from('follow_up_notes').insert({ person_id: id('joel'), note: long.repeat(5) }))
      await ok(as('rachel').rpc('save_attendance', { p_meeting: last, p_here: [id('joel')], p_not_here: [id('hannah')], p_visitors: [long, 'Kim'], p_seen: null }))
      await Promise.all(['en-GB', 'zh-CN'].map(async (locale) => {
        for (const path of ['/', '/cell', '/follow-up', `/attendance/${last}`]) {
          const page = await phone('rachel', path, { viewport: { width: 320, height: 568 }, locale })
          await page.waitForLoadState('networkidle')
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
        }
      }))
    } finally { for (const n of names) await sql('update profiles set name = $2 where id = $1', [n.id, n.name]) }
  })
})

describe('Prayer wall', () => {
  const switched = (on, key = 'prayer_wall') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
  const card = (page, words) => page.getByRole('article').filter({ hasText: words })
  const put = (who, more) => putPrayer(sql, id(who), who === 'esther' ? cells.Cedar : cells.Lantern, more)
  const lose = (page, path) => page.route(path, async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
  let old
  const clear = () => sql('delete from prayer_requests where id <> all($1)', [old])
  beforeAll(async () => { old = (await sql('select id from prayer_requests')).map((r) => r.id); await switched(true) })
  beforeEach(clear)
  afterAll(async () => { await clear(); await switched(false) })

  test('someone asks their cell, a cellmate prays, and it is answered', async () => {
    const page = await phone('joel', '/cell')
    await page.getByRole('link', { name: 'Prayer wall' }).click()
    await see(page, 'Nothing here yet')
    await press(page, 'Ask for prayer')
    await see(page, 'call 999')
    await page.getByLabel('What can we pray for?').fill('  My exams next week.  ')
    await press(page, 'Put it on the wall')
    await card(page, 'My exams next week.').getByText('Nobody has tapped').waitFor()
    await stored('select body, for_everyone, is_anonymous from prayer_requests where person_id = $1', [id('joel')], [{ body: 'My exams next week.', for_everyone: false, is_anonymous: false }])

    const friend = await phone('hannah')
    await friend.getByRole('link', { name: 'Prayer wall 1 new' }).click()
    await see(friend, '1 new this week')
    const theirs = card(friend, 'My exams next week.')
    await theirs.getByText('joel').waitFor()
    expect(await theirs.getByRole('button').count()).toBe(1)
    await press(friend, 'I prayed')
    await press(friend, 'You prayed')
    await press(friend, 'I prayed')
    await friend.getByRole('button', { name: 'You prayed', pressed: true }).waitFor()
    await stored('select count(*)::int n from prayers where person_id = $1', [id('hannah')], [{ n: 1 }])

    await page.reload()
    await see(page, '1 person prayed')
    await press(page, 'Mark as answered')
    await page.getByLabel('A few words, if you like').fill('I passed!')
    await page.getByRole('dialog').getByRole('button', { name: 'Mark as answered' }).click()
    await see(page, 'Answered: I passed!')
    await friend.reload()
    await see(friend, 'Answered: I passed!')
    expect(await friend.getByRole('button', { name: /prayed/i }).count()).toBe(0)
    await press(page, 'Change the answer')
    await press(page, 'Not answered yet')
    await page.getByRole('button', { name: 'Mark as answered' }).waitFor()
    await press(page, 'Take down your request')
    await press(page, 'Take it down')
    await see(page, 'Nothing here yet')
    expect(await page.evaluate(() => document.activeElement.textContent)).toBe('Ask for prayer')
    await stored('select id from prayer_requests where person_id = $1', [id('joel')], [])
  })

  test('each wall says how many are new on it', async () => {
    await put('hannah', { body: 'For our cell' })
    await put('esther', { body: 'For everyone', everyone: true })
    await put('rachel', { body: 'For everyone too', everyone: true })
    const page = await phone('joel', '/prayer')
    const count = (name) => page.getByRole('button', { name, exact: true }).locator('small')
    await expect.poll(() => count('Everyone').textContent()).toBe('2')
    expect(await page.getByRole('button', { name: 'Everyone', exact: true }).getAttribute('aria-description')).toBe('2 new')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('My exams')
    await page.mouse.click(5, 5) // a tap beside it does not throw away what was typed
    expect(await page.getByLabel('What can we pray for?').inputValue()).toBe('My exams')
  })

  test('without a name nobody sees who it was, and only a leader can look it up', async () => {
    const page = await phone('joel', '/prayer')
    await press(page, 'Everyone')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('For my family.')
    await see(page, 'People in your cell, its leaders')
    await page.getByRole('dialog').getByRole('button', { name: 'Everyone' }).click()
    await see(page, 'Everyone in Glow Gen can see it')
    await see(page, 'will see that it came from someone in your cell')
    await page.getByRole('checkbox', { name: "Don't show my name" }).check()
    await press(page, 'Put it on the wall')
    await card(page, 'For my family.').getByText('You, without your name').waitFor()

    for (const [who, words] of [['hannah', 'Someone in your cell'], ['esther', 'Someone in Glow Gen'], ['daniel', 'Someone in Glow Gen']]) {
      const other = await phone(who, '/prayer')
      const seen = []
      other.on('response', async (r) => { if (/rest\/v1/.test(r.url())) seen.push(await r.text().catch(() => '')) })
      await press(other, 'Everyone')
      await other.reload()
      await press(other, 'Everyone')
      const theirs = card(other, 'For my family.')
      await theirs.getByText(words).waitFor()
      await other.waitForLoadState('networkidle')
      const wall = seen.find((x) => x.includes('For my family.'))
      expect(wall, who).not.toContain('joel')
      expect(wall, who).not.toContain(id('joel'))
      if (who !== 'hannah') expect(wall, who).not.toContain('Lantern')
      for (const name of ['Who asked?', /^Take down/]) expect(await theirs.getByRole('button', { name }).count(), who).toBe(0)
    }

    const leader = await phone('rachel', '/prayer')
    await press(leader, 'Who asked?')
    await see(leader, 'They chose not to show their name')
    expect(await leader.getByText('joel').count()).toBe(0)
    await press(leader, 'Show me the name')
    await leader.getByRole('dialog').getByText('joel').waitFor()
    await press(leader, 'Close')
    await press(leader, 'Take down the request from Someone in your cell')
    await see(leader, "The app doesn't tell whoever asked")
    await press(leader, 'Take it down')
    await see(leader, 'Nothing here yet')

    const dev = await phone('gabriel', '/console/changes', { viewport: { width: 1280, height: 900 } })
    await see(dev, 'Took down a prayer request, Lantern cell')
    await see(dev, 'Looked up who asked for prayer, Lantern cell')
  })

  test('nothing is asked or prayed twice when the answer is lost', async () => {
    await put('esther', { everyone: true, body: 'Safe travels' })
    const page = await phone('joel', '/prayer')
    await press(page, 'Everyone')
    await lose(page, '**/rest/v1/prayers*')
    await press(page, 'I prayed')
    await see(page, 'Check your connection')
    await press(page, 'I prayed')
    await page.getByRole('button', { name: 'You prayed' }).waitFor()
    await lose(page, '**/rest/v1/prayer_requests*')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('For my nan')
    await press(page, 'Put it on the wall')
    await see(page, 'Check your connection')
    // Reworded before trying again: only the new words go up.
    await page.getByLabel('What can we pray for?').fill('For my grandmother')
    await press(page, 'Put it on the wall')
    await card(page, 'For my grandmother').waitFor()
    await stored('select body from prayer_requests where person_id = $1', [id('joel')], [{ body: 'For my grandmother' }])
    await lose(page, '**/rest/v1/prayer_requests*')
    await press(page, 'Take down your request')
    await press(page, 'Take it down')
    await see(page, 'Check your connection')
    await press(page, 'Take it down')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await stored('select body from prayer_requests where person_id = $1', [id('joel')], [])
    page.problems.length = 0 // the browser notes the lost answers
  })

  test('a wall that did not load again says so, and an early Close does not close the next form', async () => {
    const page = await phone('joel', '/prayer')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('For my exams')
    await lose(page, '**/rpc/prayer_wall*')
    await press(page, 'Put it on the wall')
    await see(page, 'Check your connection')
    expect(await page.getByText('Nothing here yet').count()).toBe(0)
    await press(page, 'Try again')
    await card(page, 'For my exams').waitFor()

    let answer
    const held = new Promise((r) => { answer = r })
    await page.route('**/rest/v1/prayer_requests*', async (route) => { await held; await route.continue() }, { times: 1 })
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('For my sister')
    await press(page, 'Put it on the wall')
    await press(page, 'Close')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('Still typing')
    answer()
    await card(page, 'For my sister').waitFor({ state: 'attached' })
    expect(await page.getByLabel('What can we pray for?').inputValue()).toBe('Still typing')
    page.problems.length = 0 // the browser notes the lost answer
  })

  test('one that was just taken down leaves the wall when someone taps it', async () => {
    const [first, second] = [await put('hannah', { body: 'First' }), await put('hannah', { body: 'Second' })]
    const page = await phone('rachel', '/prayer')
    await card(page, 'First').waitFor()
    await sql('delete from prayer_requests where id = any($1)', [[first]])
    await card(page, 'First').getByRole('button', { name: 'I prayed' }).click()
    await card(page, 'First').waitFor({ state: 'hidden' })
    await card(page, 'Second').getByRole('button', { name: /^Take down/ }).click()
    await sql('delete from prayer_requests where id = $1', [second])
    await press(page, 'Take it down')
    await see(page, 'Nothing here yet')
    expect(await page.getByRole('dialog').count()).toBe(0)
    page.problems.length = 0 // the browser notes the refusals
  })

  test('someone from another cell shows their full name', async () => {
    const [{ name }] = await sql('select name from profiles where id = $1', [id('esther')])
    await sql('update profiles set name = $2 where id = $1', [id('esther'), 'Joel Lim'])
    await sql('update profiles set name = $2 where id = $1', [id('joel'), 'Joel Tan'])
    try {
      await put('esther', { everyone: true, body: 'From Cedar' })
      await put('joel', { everyone: true, body: 'From Lantern' })
      const page = await phone('hannah', '/prayer')
      await press(page, 'Everyone')
      await card(page, 'From Cedar').getByText('Joel Lim', { exact: true }).waitFor()
      await card(page, 'From Lantern').getByText('Joel', { exact: true }).waitFor()
    } finally {
      await sql('update profiles set name = $2 where id = $1', [id('esther'), name])
      await sql('update profiles set name = $2 where id = $1', [id('joel'), 'joel'])
    }
  })

  test('after five in a day it says to wait', async () => {
    for (let i = 0; i < 5; i++) await put('joel', { body: `Request ${i}` })
    const page = await phone('joel', '/prayer')
    await press(page, 'Ask for prayer')
    await page.getByLabel('What can we pray for?').fill('One more')
    await press(page, 'Put it on the wall')
    await see(page, 'You can ask 5 times a day')
    page.problems.length = 0 // the browser notes the refusal
  })

  test('your own stays with you after it leaves the wall', async () => {
    await put('joel', { daysAgo: 40, body: 'Long ago' })
    const page = await phone('joel', '/prayer')
    await card(page, 'Long ago').getByText('only you see this now').waitFor()
    await see(await phone('hannah', '/prayer'), 'Nothing here yet')
  })

  test('once it is off only developers reach it, and with cell groups off there is one wall', async () => {
    await put('joel', { body: 'Only for the cell' })
    await put('joel', { everyone: true, body: 'For all of us' })
    await switched(false, 'cell_groups')
    try {
      const page = await phone('hannah', '/prayer')
      await card(page, 'For all of us').waitFor()
      expect(await page.getByRole('group', { name: 'Whose requests' }).count()).toBe(0)
      expect(await page.getByText('Only for the cell').count()).toBe(0)
      await press(page, 'Ask for prayer')
      await see(page, 'Everyone in Glow Gen can see it')
      expect(await page.getByRole('group', { name: 'Who can see it' }).count()).toBe(0)
      await see(page, 'Your cell leader and the developers can still find out')
    } finally { await switched(true, 'cell_groups') }
    await switched(false)
    try {
      for (const path of ['/', '/cell', '/prayer']) {
        const page = await phone('joel', path)
        await page.getByRole('navigation').waitFor()
        await page.waitForLoadState('networkidle')
        expect(await page.getByText('Prayer wall').count(), path).toBe(0)
      }
      const dev = await phone('gabriel', '/prayer')
      await dev.getByRole('button', { name: 'All cells' }).waitFor()
      await card(dev, 'Only for the cell').waitFor()
    } finally { await switched(true) }
  })

  test('it fits a small phone, with long words, in either language', async () => {
    const long = 'Verylongwordwithoutanyspacesinit'.repeat(3)
    await put('hannah', { body: long, answered: 0, answer: long })
    await put('joel', { body: long, everyone: true })
    await put('hannah', { body: long, anonymous: true })
    await Promise.all(['en-GB', 'zh-CN'].flatMap((locale) => ['/', '/cell', '/prayer'].map(async (path) => {
      const page = await phone('rachel', path, { viewport: { width: 320, height: 568 }, locale })
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
    })))
  })
})

test('nothing runs off the side of a small phone, in either language', async () => {
  const small = { viewport: { width: 320, height: 640 } }
  await Promise.all(['en-GB', 'zh-CN'].map(async (locale) => {
    for (const [who, path] of [[null, '/'], [null, '/privacy'], [null, '/password#none'], ['hannah', '/'], ['hannah', '/settings'], ['gabriel', '/'], ['gabriel', '/verse'], ['gabriel', '/quiz'], ['gabriel', '/quiz/new'], ['rachel', '/cell'], ['rachel', `/cell/meeting?cell=${cells.Lantern}`], ['gabriel', '/console'], ['gabriel', '/console/features'], ['gabriel', '/console/changes'], ['gabriel', '/console/cells'], ['gabriel', '/console/backups']]) {
      const page = await phone(who, path, { ...small, locale })
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
    }
  }))
}, 40000)
