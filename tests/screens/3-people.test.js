import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { putEvent } from '../access/events.js'
import { putWeeks } from '../access/weeks.js'
import { putService } from '../access/worship.js'
import { as, id, ok, sql, world } from '../access/world.js'
import { dayAfter, dayMonth, inputDate } from '../../src/lib/dates.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const { cells, meetings } = world
const small = { viewport: { width: 320, height: 640 } }
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const settled = (page) => page.waitForLoadState('networkidle')
const fits = async (page, what) => {
  await settled(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(0)
  // Anything to tap is big enough for a thumb.
  const low = await page.evaluate(() => [...document.querySelectorAll('main :is(button, a, select)')].filter((el) => el.offsetParent && el.getBoundingClientRect().height < 43).map((el) => el.textContent))
  expect(low, what).toEqual([])
}
const were = await sql('select key, is_on from feature_switches')
// The language is kept with the person, so the phone's own does not decide it.
const inBoth = async (who, look) => {
  try {
    for (const language of ['en', 'zh-Hans']) {
      await sql('update profiles set language = $2 where id = $1', [id(who), language])
      await look(language)
    }
  } finally { await sql(`update profiles set language = 'en' where id = $1`, [id(who)]) }
}
// The tests before these switch languages and write other places.
beforeAll(async () => {
  await sql(`update profiles set language = 'en'`)
  await sql(`update cells set place = name || ' house', place_zh = null`)
  await sql('update cell_meetings set place = null, place_zh = null where id = any($1)', [[meetings.Lantern, meetings.Cedar]])
})
afterEach(closePhones)
afterAll(async () => { for (const { key, is_on } of were) await switched(is_on, key) })

describe('Birthdays', () => {
  const today = inputDate(Date.now())
  const birthday = (who) => `select month, day from birthdays where person_id = '${id(who)}'`
  const put = (who, day) => sql('insert into birthdays (person_id, month, day) values ($1, $2, $3)', [id(who), Number(day.slice(5, 7)), Number(day.slice(8))])
  const clear = () => sql('delete from birthdays where person_id <> $1', [id('gabriel')])
  beforeAll(() => switched(true, 'birthdays'))
  beforeEach(clear)
  afterAll(async () => { await clear(); await switched(false, 'birthdays') })

  test('someone adds theirs in Settings after being told who sees it, changes it, and takes it away', async () => {
    const page = await phone('joel', '/settings')
    await press(page, 'My birthday')
    await see(page, "People in your cell, its leaders and the app's developers will see the day and month.")
    await press(page, 'Save')
    await see(page, 'Choose a day and a month.')
    await page.getByLabel('Day', { exact: true }).selectOption('31')
    await page.getByLabel('Month', { exact: true }).selectOption('2')
    // February has no 31st, so the day is asked again.
    expect(await page.getByLabel('Day', { exact: true }).inputValue()).toBe('')
    await page.getByLabel('Day', { exact: true }).selectOption('29')
    await see(page, 'In most years it shows on 28 February.')
    await press(page, 'Save')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect(await sql(birthday('joel'))).toEqual([{ month: 2, day: 29 }])
    await press(page, 'My birthday')
    await page.getByLabel('Month', { exact: true }).selectOption('3')
    await press(page, 'Save')
    await stored(birthday('joel'), [], [{ month: 3, day: 29 }])
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await press(page, 'My birthday')
    await press(page, 'Remove my birthday')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect(await sql(birthday('joel'))).toEqual([])
  })

  test('the cell sees who is next, and nobody in another cell does', async () => {
    await put('joel', today)
    await put('hannah', dayAfter(today, 20))
    await put('rachel', dayAfter(today, 40))
    const page = await phone('hannah', '/cell')
    await page.getByRole('heading', { name: 'Birthdays coming up' }).waitFor()
    expect(await page.locator('.near li').allInnerTexts()).toEqual(['joel\nToday', `You\n${dayMonth(dayAfter(today, 20), 'en')}`].map((s) => expect.stringMatching(s.replace('\n', '\\s*'))))
    const other = await phone('ivy', '/cell')
    await see(other, 'Cedar house')
    await settled(other)
    expect(await other.getByText('Birthdays coming up').count()).toBe(0)
  })

  test('a developer sees only those of the cell they opened', async () => {
    await put('joel', today)
    await put('ivy', dayAfter(today, 3))
    const page = await phone('gabriel', `/cell?cell=${cells.Lantern}`)
    const near = page.locator('.near li strong')
    await near.first().waitFor()
    expect(await near.allInnerTexts()).toEqual(['joel'])
    await page.getByLabel('Choose a cell').selectOption('Cedar cell')
    await near.getByText('ivy').waitFor()
    expect(await near.allInnerTexts()).toEqual(['ivy'])
  })

  test('when nothing was removed it says so', async () => {
    await put('joel', today)
    const page = await phone('joel', '/settings')
    await press(page, 'My birthday')
    await page.getByRole('button', { name: 'Remove my birthday' }).waitFor()
    // Gone already, from another phone. The database removes nothing then, without an error, as it does for someone paused meanwhile.
    await clear()
    await press(page, 'Remove my birthday')
    await see(page, 'Nothing was removed.')
  })

  test('someone paused while it is open is told they are, not that it is gone', async () => {
    await put('joel', today)
    // Pausing takes back what they said about coming.
    const said = await sql('select meeting_id, answer from meeting_replies where person_id = $1', [id('joel')])
    const page = await phone('joel', '/settings')
    await press(page, 'My birthday')
    await page.getByRole('button', { name: 'Remove my birthday' }).waitFor()
    await sql(`update profiles set status = 'paused' where id = $1`, [id('joel')])
    try {
      await press(page, 'Remove my birthday')
      await see(page, 'Your account is paused')
      await stored('select 1 as n from birthdays where person_id = $1', [id('joel')], [{ n: 1 }])
    } finally {
      await sql(`update profiles set status = 'active' where id = $1`, [id('joel')])
      for (const r of said) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, id('joel'), r.answer])
    }
  })

  test('a birthday that could not be saved says so, and nothing picked is lost', async () => {
    const page = await phone('joel', '/settings')
    await press(page, 'My birthday')
    await page.getByLabel('Day', { exact: true }).selectOption('9')
    await page.getByLabel('Month', { exact: true }).selectOption('5')
    await page.route('**/rest/v1/birthdays*', (route) => route.abort())
    await press(page, 'Save')
    await see(page, "That didn't work. Check your connection and try again.")
    expect(await page.getByLabel('Day', { exact: true }).inputValue()).toBe('9')
    page.problems.length = 0
    await page.unroute('**/rest/v1/birthdays*')
    await press(page, 'Save')
    await stored(birthday('joel'), [], [{ month: 5, day: 9 }])
  })

  test('switched off, members have nothing and developers do', async () => {
    await put('joel', today)
    await switched(false, 'birthdays')
    try {
      const [page, settings, developer] = await Promise.all([phone('hannah', '/cell'), phone('hannah', '/settings'), phone('gabriel', '/cell')])
      await see(page, 'Lantern house')
      await see(settings, 'Privacy notice')
      await settled(page)
      expect(await page.getByText('Birthdays coming up').count()).toBe(0)
      expect(await settings.getByRole('button', { name: 'My birthday' }).count()).toBe(0)
      await see(developer, 'Birthdays coming up')
    } finally { await switched(true, 'birthdays') }
  })

  test('switched off while the form is open, removing still works', async () => {
    await put('joel', today)
    const page = await phone('joel', '/settings')
    await press(page, 'My birthday')
    await page.getByRole('button', { name: 'Remove my birthday' }).waitFor()
    await switched(false, 'birthdays')
    try {
      await press(page, 'Remove my birthday')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      expect(await sql(birthday('joel'))).toEqual([])
    } finally { await switched(true, 'birthdays') }
  })

  test('switched off, one that is stored can be removed in Settings, and nothing else', async () => {
    await put('joel', today)
    await switched(false, 'birthdays')
    try {
      await inBoth('joel', async (language) => {
        const page = await phone('joel', '/settings', small)
        await press(page, language === 'en' ? 'My birthday' : '我的生日')
        const dialog = page.getByRole('dialog')
        await dialog.getByText(dayMonth(today, language)).waitFor()
        await dialog.getByText(language === 'en' ? 'Birthdays are switched off for now' : '生日功能目前已关闭').waitFor()
        expect(await dialog.locator('select').count()).toBe(0)
        expect(await dialog.getByRole('button', { name: language === 'en' ? 'Save' : '保存' }).count()).toBe(0)
        expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), language).toBeLessThanOrEqual(0)
      })
      const page = await phone('joel', '/settings')
      await press(page, 'My birthday')
      await press(page, 'Remove my birthday')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      expect(await sql(birthday('joel'))).toEqual([])
      await page.getByRole('button', { name: 'My birthday' }).waitFor({ state: 'detached' })
    } finally { await switched(true, 'birthdays') }
  })

  test('it fits a small phone, with a long name, in either language', async () => {
    await put('joel', today)
    await put('hannah', dayAfter(today, 25))
    const names = await sql('select id, name from profiles where id = $1', [id('joel')])
    await sql(`update profiles set name = 'Verylongwordwithoutanyspacesinitatall' where id = $1`, [id('joel')])
    try {
      await inBoth('hannah', async (language) => {
        const cell = await phone('hannah', '/cell', small)
        await cell.locator('.near li').first().waitFor()
        await see(cell, language === 'en' ? 'Birthdays coming up' : '即将到来的生日')
        await fits(cell, language)
        const page = await phone('hannah', '/settings', small)
        await press(page, language === 'en' ? 'My birthday' : '我的生日')
        await page.getByRole('dialog').locator('select').first().waitFor()
        // Chinese dates go month first.
        expect(await page.getByRole('dialog').locator('.two label').evaluateAll((all) => all.map((l) => l.firstChild.textContent))).toEqual(language === 'en' ? ['Day', 'Month'] : ['月', '日'])
        expect(await page.getByRole('dialog').evaluate((d) => d.scrollWidth - d.clientWidth), language).toBeLessThanOrEqual(0)
      })
    } finally { await sql('update profiles set name = $2 where id = $1', [names[0].id, names[0].name]) }
  })
})

describe('Attendance trends', () => {
  const NEEDED = ['attendance_trends', 'attendance_and_follow_up']
  const old = []
  const clear = () => sql('delete from cell_meetings where id <> all($1)', [old])
  beforeAll(async () => {
    old.push(...(await sql('select id from cell_meetings')).map((m) => m.id))
    await switched(true, ...NEEDED)
  })
  beforeEach(clear)
  afterAll(async () => { await clear(); await switched(false, ...NEEDED) })

  test('a leader opens it from their cell, and reads every number without the picture', async () => {
    // Ten weeks. In the last four, 6 of 8 came. In the four before, 2 of 8.
    const [first] = (await putWeeks(sql, cells.Lantern, { [id('joel')]: '0010101111', [id('hannah')]: '0000000011' }, 1)).slice(-1)
    await sql(`update attendance_lists set visitors = '{Kim}' where meeting_id = $1`, [first])
    const page = await phone('rachel', '/cell')
    await page.getByRole('link', { name: 'Attendance trends How many come, week by week' }).click()
    await see(page, '75% came')
    await see(page, 'Over the last 4 meetings. In the 4 before, 25%.')
    await page.getByRole('img', { name: /^Chart of 10 meetings, from/ }).waitFor()
    await see(page, '2 of 2 came, 1 visitor')
    // Someone who leaves is taken out of the weeks already shown, which moves the percentages.
    await see(page, 'People no longer in Glow Gen are left out of past weeks too')
    const rows = page.getByRole('table').getByRole('row')
    expect(await rows.count()).toBe(9)
    expect(await rows.nth(1).getByRole('cell').allInnerTexts()).toEqual(['2', '2', '1'])
    await press(page, 'Show more')
    expect(await rows.count()).toBe(11)
    await press(page, 'Show fewer')
    expect(await rows.count()).toBe(9)
    // A tap on the chart says which meeting that column is.
    await page.locator('.columns').click({ position: { x: 3, y: 60 } })
    await see(page, '0 of 2 came')
    await page.getByRole('heading', { name: 'New in the cell' }).waitFor()
    // No names, and nothing about the other cell.
    for (const word of ['joel', 'hannah', 'Kim', 'Cedar']) expect(await page.getByRole('main').getByText(word).count(), word).toBe(0)
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'For leaders')
  })

  test('with one week it says to wait', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '1' }, 1)
    const page = await phone('rachel', '/trends')
    await see(page, 'Not enough weeks yet')
    expect(await page.getByRole('img', { name: /Chart/ }).count()).toBe(0)
  })

  test('the youth pastor compares the cells and opens one', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '1111' }, 1)
    await putWeeks(sql, cells.Cedar, { [id('olive')]: '1010' }, 1)
    await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'pastor', p_cell: null }))
    try {
      const page = await phone('esther', '/cell')
      await page.getByRole('link', { name: /^Attendance trends/ }).click()
      await page.getByRole('region', { name: 'Lantern cell' }).getByText('100% came').waitFor()
      await page.getByRole('region', { name: 'Cedar cell' }).getByText('50% came').waitFor()
      await press(page, 'See the numbers, Cedar cell')
      await page.getByRole('table').waitFor()
      expect(await page.getByLabel('Choose a cell').locator('option:checked').innerText()).toBe('Cedar cell')
      await page.getByLabel('Choose a cell').selectOption('Lantern cell')
      await see(page, '100% came')
      await page.goto(`${app}/follow-up`)
      await page.getByRole('link', { name: /^Attendance trends/ }).click()
      await page.getByRole('link', { name: 'Back' }).click()
      await see(page, 'Worth a message')
    } finally { await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'pastor', p_cell: null })) }
  })

  test('members, other leaders and anyone once it is off cannot reach it, and developers can', async () => {
    for (const who of ['joel', 'esther']) await see(await phone(who, '/trends'), 'Your week')
    await switched(false, 'attendance_trends')
    try {
      const page = await phone('rachel', '/trends')
      await see(page, 'Your week')
      await page.goto(`${app}/cell`)
      await see(page, 'For leaders')
      expect(await page.getByRole('link', { name: /^Attendance trends/ }).count()).toBe(0)
      await (await phone('gabriel', '/trends')).getByRole('region', { name: 'Lantern cell' }).waitFor()
    } finally { await switched(true, 'attendance_trends') }
  })

  test('it fits a small phone with 26 weeks, in either language', async () => {
    await putWeeks(sql, cells.Lantern, { [id('joel')]: '10'.repeat(13), [id('hannah')]: '1'.repeat(26) }, 1)
    await inBoth('gabriel', async (language) => {
      for (const path of ['/trends', `/trends?cell=${cells.Lantern}`]) {
        const page = await phone('gabriel', path, small)
        await page.locator('.columns').first().waitFor()
        await see(page, language === 'en' ? 'Attendance trends' : '出席趋势')
        await fits(page, `${language} ${path}`)
      }
    })
  })
})

describe('Add to calendar', () => {
  beforeAll(() => switched(true, 'add_to_calendar', 'worship_schedule', 'events_and_camp'))
  afterAll(() => switched(false, 'add_to_calendar', 'worship_schedule', 'events_and_camp'))
  const utc = (date, hours = 0) => new Date(Date.parse(date) + hours * 36e5).toISOString().replace(/[-:]|\.\d+/g, '')
  // Google is never opened here. Only where the link goes is looked at.
  const google = async (page, name) => {
    const link = page.getByRole('link', { name, exact: true })
    expect([await link.getAttribute('target'), await link.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer'])
    const url = new URL(await link.getAttribute('href'))
    expect(url.origin).toBe('https://calendar.google.com')
    return Object.fromEntries(url.searchParams)
  }
  const download = async (page) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press(page, 'Apple or other calendar')])
    expect(file.suggestedFilename()).toBe('glow-gen.ics')
    return readFileSync(await file.path(), 'utf8')
  }

  test('the next cell meeting goes to Google, or into a file for the others', async () => {
    const [{ starts_at }] = await sql('select starts_at from cell_meetings where id = $1', [meetings.Lantern])
    const page = await phone('joel', '/cell')
    await press(page, 'Add to calendar')
    expect(await google(page, 'Google Calendar')).toEqual({ action: 'TEMPLATE', text: 'Lantern cell', dates: `${utc(starts_at)}/${utc(starts_at, 2)}`, location: 'Lantern house' })
    await see(page, 'Your calendar gets the name, time and place.')
    const file = await download(page)
    for (const line of [`UID:meeting-${meetings.Lantern}@glowgen`, `DTSTART:${utc(starts_at)}`, `DTEND:${utc(starts_at, 2)}`, 'SUMMARY:Lantern cell']) expect(file).toContain(`\r\n${line}\r\n`)
  })

  test('a phone that can share files is asked to, and closing that is not an error', async () => {
    const page = await phone('joel', '/')
    await see(page, 'Your week')
    await page.addInitScript(() => {
      navigator.canShare = () => true
      navigator.share = async ({ files: [file] }) => { window.shared = [file.name, file.type, await file.text()]; throw new DOMException('closed', 'AbortError') }
    })
    await page.goto(`${app}/cell`)
    await press(page, 'Add to calendar')
    await press(page, 'Apple or other calendar')
    await page.waitForFunction(() => window.shared)
    const [name, type, text] = await page.evaluate(() => window.shared)
    expect([name, type]).toEqual(['glow-gen.ics', 'text/calendar'])
    expect(text).toContain('BEGIN:VEVENT')
    expect(await page.getByRole('alert').count()).toBe(0)
  })

  test('a service you serve in comes with its rehearsal, and one you cannot make does not', async () => {
    const service = await putService(sql, { days: 9, roster: { keyboard: [id('joel'), true], drums: [id('hannah'), false] } })
    const rehearsal = new Date(Date.parse((await sql('select starts_at from worship_services where id = $1', [service.id]))[0].starts_at) - 36e5).toISOString()
    await sql('update worship_services set rehearsal_at = $2 where id = $1', [service.id, rehearsal])
    try {
      const page = await phone('joel', `/worship/${service.id}`)
      await press(page, 'Add to calendar')
      expect((await google(page, 'Google Calendar: Youth service')).dates).toBe(`${utc(rehearsal, 1)}/${utc(rehearsal, 3)}`)
      // An hour long, because the service starts then.
      expect((await google(page, 'Google Calendar: Worship rehearsal')).dates).toBe(`${utc(rehearsal)}/${utc(rehearsal, 1)}`)
      const file = await download(page)
      expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(2)
      // The app does not know where a service is, so it promises no place.
      expect(file).not.toContain('LOCATION')
      await see(page, 'Your calendar gets the name and time.')
      for (const who of ['hannah', 'ivy']) {
        const other = await phone(who, `/worship/${service.id}`)
        await see(other, 'Team')
        await settled(other)
        expect(await other.getByRole('button', { name: 'Add to calendar' }).count(), who).toBe(0)
      }
    } finally { await sql('delete from worship_services where id = $1', [service.id]) }
  })

  test('an open event has it, and a cancelled one, a draft and one that is over do not', async () => {
    const event = await putEvent(sql, { title: 'Games, food; fun' })
    const [{ starts_at, ends_at }] = await sql('select starts_at, ends_at from events where id = $1', [event])
    try {
      const page = await phone('joel', `/events/${event}`)
      await press(page, 'Add to calendar')
      expect(await google(page, 'Google Calendar')).toMatchObject({ text: 'Games, food; fun', dates: `${utc(starts_at)}/${utc(ends_at)}` })
      expect(await download(page)).toContain('SUMMARY:Games\\, food\\; fun')
    } finally { await sql('delete from events where id = $1', [event]) }
    for (const more of [{ open: false }, { cancelled: true }, { days: -5, signup_until: -6 }]) {
      const other = await putEvent(sql, more)
      try {
        const developer = await phone('gabriel', `/events/${other}`)
        await see(developer, 'For camp leaders')
        expect(await developer.getByRole('button', { name: 'Add to calendar' }).count(), JSON.stringify(more)).toBe(0)
      } finally { await sql('delete from events where id = $1', [other]) }
    }
  })

  test('switched off, only developers have the button', async () => {
    // Whatever the files before this one left.
    await sql(`insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, 'coming') on conflict (meeting_id, person_id) do update set answer = 'coming'`, [meetings.Lantern, id('joel')])
    await switched(false, 'add_to_calendar')
    try {
      const page = await phone('joel', '/cell')
      await see(page, "You're coming")
      expect(await page.getByRole('button', { name: 'Add to calendar' }).count()).toBe(0)
      await (await phone('gabriel', '/cell')).getByRole('button', { name: 'Add to calendar' }).waitFor()
    } finally { await switched(true, 'add_to_calendar') }
  })

  test('it fits a small phone in either language', async () => {
    await inBoth('joel', async (language) => {
      const page = await phone('joel', '/cell', small)
      await press(page, language === 'en' ? 'Add to calendar' : '加入日历')
      expect(await page.getByRole('dialog').evaluate((d) => d.scrollWidth - d.clientWidth), language).toBeLessThanOrEqual(0)
      await fits(page, language)
    })
  })
})
