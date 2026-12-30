import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { id, sql, world } from '../access/world.js'
import { books, verses } from '../../src/text/verses.js'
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
  for (const icon of [...manifest.icons.map((i) => i.src), '/apple-touch-icon.png']) {
    expect((await page.request.get(app + icon)).headers()['content-type']).toBe('image/png')
  }
})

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
    for (const path of ['/cell', '/console', '/cell/meeting']) {
      await teen.goto(app + path)
      await see(teen, 'Waiting for your parent')
      expect(await teen.getByText('Mark 2:1-12').count()).toBe(0)
    }

    // The leader makes the link, and WhatsApp opens to the parent's number.
    const leader = await phone('rachel', '/cell')
    const row = leader.locator('.rows .rows', { hasText: 'Micah Foo' })
    await row.getByRole('button', { name: 'Send to parent' }).click()
    const whatsapp = new URL(await row.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href'))
    expect(whatsapp.origin + whatsapp.pathname).toBe('https://wa.me/60129998888')
    const link = whatsapp.searchParams.get('text').match(/http\S+/)[0]
    expect(link).toMatch(/\/parent#[0-9a-f]{64}$/)

    // The parent answers on their own phone, with no account.
    const parent = await phone(null, link.replace(app, ''))
    await see(parent, 'Micah Foo would like to join Glow Gen, in Lantern cell')
    await press(parent, 'Yes, I approve')
    await see(parent, 'Enter your name first')
    await parent.getByLabel('Your name').fill('Mr Foo')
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
    for (const path of ['/console', `/cell/meeting?cell=${cells.Lantern}`, `/cell/details?cell=${cells.Lantern}`]) {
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
    const dev = await phone('gabriel', '/console', { viewport: { width: 1200, height: 900 } })
    await dev.getByRole('switch', { name: "Today's verse" }).click()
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

  test('finds people and changes a level, and the change is logged', async () => {
    const page = await phone('gabriel', '/console', wide)
    await page.getByLabel('Find a person').fill('oliv')
    await page.getByText('Showing 1 of').waitFor()
    await level(page, 'olive').selectOption('leader')
    await stored(stands, [id('olive')], [{ level: 'member', status: 'active' }]) // nothing until they say so
    await press(page, 'Yes, do it')
    await see(page, 'Made olive a leader')
    await stored(stands, [id('olive')], [{ level: 'leader', status: 'active' }])
    await page.getByRole('button', { name: 'Change access for olive' }).click()
    await page.getByLabel('Quizzes').click()
    await stored(`select area::text from leader_areas where person_id = $1`, [id('olive')], [{ area: 'quizzes' }])
    await press(page, 'Close')
    expect(await page.evaluate(() => document.activeElement.getAttribute('aria-label'))).toBe('Change access for olive')
    await see(page, 'Gave olive access to quizzes')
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
    await see(owner, 'Made ivy a developer')
    await stored(stands, [id('ivy')], [{ level: 'developer', status: 'active' }])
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

    await page.reload()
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
    const page = await phone('mei', '/console')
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
      await page.getByRole('link', { name: to }).click()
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
    const page = await phone('gabriel', '/console', wide)
    const cellGroups = page.getByRole('switch', { name: 'Cell groups' })
    await cellGroups.click()
    await see(page, 'Switched off Cell groups')
    try {
      const member = await phone('joel', '/cell')
      await see(member, 'Your week')
      expect(await member.getByRole('link', { name: 'Cell', exact: true }).count()).toBe(0)
      expect(await member.getByText('Lantern').count()).toBe(0)
      await page.goto(`${app}/cell?cell=${cells.Lantern}`)
      await see(page, 'Mark 2:1-12')
    } finally {
      await page.goto(`${app}/console`)
      await cellGroups.click()
      await see(page, 'Switched on Cell groups')
    }
    expect(await page.getByRole('switch', { name: 'Quiz' }).isDisabled()).toBe(true)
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
})

test('nothing runs off the side of a small phone, in either language', async () => {
  const small = { viewport: { width: 320, height: 640 } }
  await Promise.all(['en-GB', 'zh-CN'].map(async (locale) => {
    for (const [who, path] of [[null, '/'], [null, '/privacy'], [null, '/password#none'], ['hannah', '/'], ['hannah', '/settings'], ['gabriel', '/'], ['gabriel', '/verse'], ['rachel', '/cell'], ['rachel', `/cell/meeting?cell=${cells.Lantern}`], ['gabriel', '/console']]) {
      const page = await phone(who, path, { ...small, locale })
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
    }
  }))
})
