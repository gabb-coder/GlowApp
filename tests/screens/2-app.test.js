import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, test } from 'vitest'
import { id, sql, world } from '../access/world.js'
import { app, closePhones, emailedCode, phone, press, see, stored } from './browser.js'

const { cells, codes, meetings } = world
const YEAR = new Date().getFullYear()
afterEach(closePhones)

async function fillJoin(page, { code = codes.Lantern, year, name, email }) {
  await page.getByLabel('Invite code').fill(code)
  await page.getByLabel('Year of birth').fill(String(year))
  await page.getByLabel('Name', { exact: true }).fill(name)
  if (email) await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByRole('checkbox').check()
}
async function typeCode(page, email) {
  await page.getByLabel('8-digit code').fill(await emailedCode(email))
  await press(page, 'Continue')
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
    // Opening the email app can close this one. Nothing typed is lost.
    await see(page, 'ruth@example.com')
    await page.reload()
    await typeCode(page, 'ruth@example.com')
    await see(page, 'Your week')
    await see(page, 'Lantern cell')
    expect(await page.evaluate(() => localStorage.getItem('glow.joining'))).toBeNull()
  })

  test('a wrong invite code lets nobody in, and can be put right', async () => {
    const page = await phone(null)
    await fillJoin(page, { code: 'LANTERN-WRONG1', year: 2000, name: 'Nathan', email: 'nathan@example.com' })
    await press(page, 'Create account')
    await typeCode(page, 'nathan@example.com')
    await see(page, "That invite code doesn't work")
    expect(await sql(`select 1 from profiles p join auth.users u using (id) where u.email = 'nathan@example.com'`)).toEqual([])
    await page.getByLabel('Invite code').fill(codes.Lantern.toLowerCase())
    await press(page, 'Create account')
    await see(page, 'Your week')
  })

  test('a wrong emailed code is refused', async () => {
    const page = await phone(null)
    await press(page, 'Already joined? Sign in')
    await page.getByLabel('Email', { exact: true }).fill('hannah@example.com')
    await press(page, 'Email me a code')
    await page.getByLabel('8-digit code').fill('00000000')
    await press(page, 'Continue')
    await see(page, 'That code is wrong or too old')
    page.problems.length = 0 // the browser notes the refusal
  })

  test('under 18 stays locked on every page until the parent approves', async () => {
    const teen = await phone(null)
    await fillJoin(teen, { year: YEAR - 14, name: 'Micah Foo', email: 'micah@example.com' })
    await see(teen, "You're under 18")
    await press(teen, 'Ask my parent to approve')
    await see(teen, 'Enter your parent or guardian')
    await teen.getByLabel("Parent or guardian's phone").fill('012-999 8888')
    await press(teen, 'Ask my parent to approve')
    await typeCode(teen, 'micah@example.com')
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

  test("a parent can answer on a phone where their child is signed in, but the child's sign-in is not used", async () => {
    const leader = await phone('rachel', '/cell')
    const row = leader.locator('.rows .rows', { hasText: 'sam' })
    await row.getByRole('button', { name: 'Send to parent' }).click()
    const href = await row.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href')
    const page = await phone('sam', `/parent${decodeURIComponent(href).match(/#[0-9a-f]{64}/)[0]}`)
    await page.getByLabel('Your name').fill('Mrs Wong')
    await press(page, "No, I don't approve")
    await see(page, 'account stays closed')
    await page.goto(app)
    await see(page, 'Waiting for your parent')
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
    await press(page, "You're coming") // again takes it back
    await page.getByRole('button', { name: "I'm coming" }).waitFor()
    await stored(mine, [meetings.Lantern, id('hannah')], [])
    await no.click()
    await stored(mine, [meetings.Lantern, id('hannah')], [{ answer: 'not_this_week' }])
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
    await stored(`select to_char(starts_at at time zone 'Asia/Kuala_Lumpur', 'MM-DD HH24:MI') as at from cell_meetings where cell_id = $1 and passage = 'Luke 5'`,
      [cells.Cedar], [{ at: '06-04 19:30' }])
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

test('language is switched on the home screen and remembered for the person, not the phone', async () => {
  const page = await phone('ivy')
  await press(page, '中文')
  await see(page, '这一周')
  await see(page, '香柏树小组')
  await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'zh-Hans' }])
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-Hans')
  await page.reload()
  await see(page, '这一周')
  const other = await phone('ivy') // a new phone, set to English
  await see(other, '这一周')
  await press(other, 'EN')
  await stored(`select language from profiles where id = $1`, [id('ivy')], [{ language: 'en' }])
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
    await see(page, 'Made olive a leader')
    await stored(stands, [id('olive')], [{ level: 'leader', status: 'active' }])
    await page.getByRole('button', { name: 'Change access for olive' }).click()
    await page.getByLabel('Quizzes').click()
    await stored(`select area::text from leader_areas where person_id = $1`, [id('olive')], [{ area: 'quizzes' }])
    await press(page, 'Close')
    await see(page, 'Gave olive access to quizzes')
  })

  test('nobody can change their own level', async () => {
    const page = await phone('gabriel', '/console', wide)
    await level(page, 'gabriel').waitFor()
    expect(await level(page, 'gabriel').isDisabled()).toBe(true)
  })

  test('making a developer takes a second developer', async () => {
    const first = await phone('gabriel', '/console', wide)
    await level(first, 'ivy').selectOption('developer')
    await press(first, 'Ask')
    await see(first, 'You asked to make ivy a developer')
    const mine = first.locator('.asks', { hasText: 'ivy' })
    expect(await mine.getByRole('button', { name: 'Approve' }).count()).toBe(0)
    await stored(stands, [id('ivy')], [{ level: 'member', status: 'active' }])

    const second = await phone('mei', '/console', wide)
    await second.locator('.asks', { hasText: 'ivy' }).getByRole('button', { name: 'Approve' }).click()
    await see(second, 'Approved ivy as a developer')
    await stored(stands, [id('ivy')], [{ level: 'developer', status: 'active' }])

    await level(second, 'ivy').selectOption('member')
    await press(second, 'Yes, do it')
    await stored(stands, [id('ivy')], [{ level: 'member', status: 'active' }])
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
    for (const [who, path] of [[null, '/'], [null, '/privacy'], ['hannah', '/'], ['rachel', '/cell'], ['rachel', `/cell/meeting?cell=${cells.Lantern}`], ['gabriel', '/console']]) {
      const page = await phone(who, path, { ...small, locale })
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
    }
  }))
})
