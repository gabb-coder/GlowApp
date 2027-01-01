// The small things that make the app easy to use: what a tap shows, where a page leads, and what it says.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { putEvent, putSignup } from '../access/events.js'
import { putNews } from '../access/news.js'
import { id, sql, world } from '../access/world.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const { Lantern } = world.cells
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const before = (await sql('select id from events')).map((e) => e.id)
const clear = async () => { await sql('delete from events where id <> all($1)', [before]); await sql('delete from announcements') }
const small = { viewport: { width: 320, height: 568 } }
const topOf = (page, text) => page.getByText(text).first().evaluate((el) => el.getBoundingClientRect().top)
const told = (page, words) => page.getByRole('status').getByText(words, { exact: true }).waitFor()
const path = (page) => new URL(page.url()).pathname
// Lets reading through, and holds what is saved until told.
async function slow(page, what) {
  let go
  const wait = new Promise((done) => { go = done })
  await page.route(what, async (route) => { if (route.request().method() !== 'GET') await wait; await route.continue() })
  return go
}
const KEYS = ['events_and_camp', 'announcements', 'todays_verse', 'camp_album']
beforeAll(() => switched(true, ...KEYS))
beforeEach(clear)
afterEach(closePhones)
afterAll(async () => { await clear(); await switched(false, ...KEYS) })

describe('A cancelled cell night', () => {
  const next = world.meetings.Lantern
  const moved = (at) => sql(`update cell_meetings set cancelled_at = ${at} where id = $1`, [next])
  afterEach(() => moved('null'))
  test('says so on Home and on the Cell page, to its own cell only', async () => {
    await moved('now()')
    const page = await phone('joel')
    await see(page, 'is cancelled')
    expect(await page.getByText('No meeting planned yet').count()).toBe(0)
    expect(await page.getByRole('button', { name: "I'm coming" }).count()).toBe(0)
    await page.goto(`${app}/cell`)
    await see(page, 'is cancelled')
    const other = await phone('olive')
    await see(other, 'Cedar cell')
    await other.getByRole('button', { name: /coming/ }).waitFor()
    expect(await other.getByText('is cancelled').count()).toBe(0)
  })
  test('a leader cancels one, is told it worked, and it shows as cancelled', async () => {
    const page = await phone('rachel', '/cell')
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await press(page, 'Cancel this meeting')
    await see(page, 'will see that it is cancelled')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel this meeting' }).click()
    await told(page, 'Meeting cancelled')
    await see(page, 'is cancelled')
  })
})

describe('Home', () => {
  test('what waits for an answer is above the announcements', async () => {
    await putNews(sql, id('gabriel'), null, { title: 'Bring a friend' })
    const page = await phone('joel')
    await see(page, 'Bring a friend')
    const reply = page.getByRole('button', { name: /coming/ }).first()
    await reply.waitFor()
    expect(await reply.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(await topOf(page, 'Bring a friend'))
  })
  test('the console is at the top, for developers only', async () => {
    for (const options of [{}, small]) {
      const page = await phone('gabriel', '/', options)
      const box = await page.getByRole('link', { name: 'Developer console' }).boundingBox()
      expect(box.y + box.height).toBeLessThan(110)
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    }
    const member = await phone('rachel')
    await see(member, 'Your week')
    expect(await member.getByRole('link', { name: 'Developer console' }).count()).toBe(0)
  })
  test('coming back shows what was there at once, and what changed since', async () => {
    const page = await phone('joel')
    await see(page, 'Lantern cell')
    await page.getByRole('link', { name: 'Settings' }).click()
    await see(page, 'Sign out everywhere else')
    await sql(`update cell_meetings set passage = 'John 15' where id = $1`, [world.meetings.Lantern])
    try {
      let go, asked = 0
      const wait = new Promise((done) => { go = done })
      await page.route('**/rest/v1/cell_meetings*', async (route) => { asked++; await wait; await route.continue() })
      await page.getByRole('link', { name: 'Back' }).click()
      await see(page, 'Lantern cell')
      expect(await page.getByText('Loading').count()).toBe(0)
      await expect.poll(() => asked).toBeGreaterThan(0)
      go()
      await page.getByRole('link', { name: 'Cell' }).first().click()
      await see(page, 'John 15')
    } finally { await sql(`update cell_meetings set passage = 'Mark 2:1-12' where id = $1`, [world.meetings.Lantern]) }
  })
  test('nothing of one person is left for the next on the same phone', async () => {
    const page = await phone('joel', '/cell')
    await see(page, 'Lantern cell')
    await page.getByRole('link', { name: 'Home' }).click()
    await page.getByRole('link', { name: 'Settings' }).click()
    await page.route('**/rest/v1/**', (route) => route.abort())
    // Only on this phone: other tests still use joel's session.
    await page.route('**/auth/v1/logout*', (route) => route.fulfill({ status: 204 }))
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page.getByLabel('Email').waitFor()
    expect(await page.getByText('Lantern cell').count()).toBe(0)
    page.problems.length = 0
  })
})

describe('Answers show the moment they are tapped', () => {
  const mine = 'select answer from meeting_replies where meeting_id = $1 and person_id = $2'
  const answer = [world.meetings.Lantern, id('joel')]
  const before = () => sql(`insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, 'coming') on conflict (meeting_id, person_id) do update set answer = 'coming'`, answer)
  beforeEach(before)
  afterAll(before)
  const chosen = (page, name) => page.locator('[aria-pressed=true]', { hasText: name }).waitFor({ timeout: 1000 })

  test('before they are saved, and the last of several is the one kept', async () => {
    const page = await phone('joel')
    await chosen(page, 'coming')
    const go = await slow(page, '**/rest/v1/meeting_replies*')
    await press(page, 'Not this week')
    await chosen(page, 'Not this week')
    await press(page, "I'm coming")
    await chosen(page, 'coming')
    await press(page, 'Not this week')
    await chosen(page, 'Not this week')
    await stored(mine, answer, [{ answer: 'coming' }])
    go()
    await stored(mine, answer, [{ answer: 'not_this_week' }])
    await page.waitForLoadState('networkidle')
    await chosen(page, 'Not this week')
  })
  test('and go back to how it was when they could not be saved', async () => {
    const page = await phone('joel', '/cell')
    await chosen(page, 'coming')
    await page.route('**/rest/v1/meeting_replies*', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()))
    await press(page, 'Not this week')
    await page.getByRole('alert').filter({ hasText: /\S/ }).waitFor()
    await chosen(page, 'coming')
    page.problems.length = 0
  })
  test('someone who has gone to another page is told there, and sees no answer that was not saved', async () => {
    const page = await phone('joel')
    await chosen(page, 'coming')
    let go
    const wait = new Promise((done) => { go = done })
    await page.route('**/rest/v1/meeting_replies*', async (route) => { if (route.request().method() === 'GET') return route.continue(); await wait; await route.abort() })
    await press(page, 'Not this week')
    await page.getByRole('navigation').getByRole('link', { name: 'Cell' }).click()
    await chosen(page, 'Not this week')
    go()
    await page.getByRole('status').filter({ hasText: /\S/ }).waitFor()
    await chosen(page, 'coming')
    page.problems.length = 0
  })
  test('a meeting cancelled meanwhile is seen as soon as an answer to it is refused', async () => {
    const page = await phone('joel')
    await chosen(page, 'coming')
    await sql('update cell_meetings set cancelled_at = now() where id = $1', [world.meetings.Lantern])
    try {
      await press(page, 'Not this week')
      await see(page, 'is cancelled')
      page.problems.length = 0
    } finally { await sql('update cell_meetings set cancelled_at = null where id = $1', [world.meetings.Lantern]) }
  })
  test("today's verse lights at once", async () => {
    await sql('delete from verse_reads where person_id = $1', [id('joel')])
    const page = await phone('joel', '/verse')
    const go = await slow(page, '**/rest/v1/verse_reads*')
    await press(page, "I've read it")
    await page.getByRole('button', { name: 'Read today. Undo' }).waitFor({ timeout: 1000 })
    go()
    await stored('select count(*)::int as n from verse_reads where person_id = $1', [id('joel')], [{ n: 1 }])
    await sql('delete from verse_reads where person_id = $1', [id('joel')])
  })
})

describe('The back arrow', () => {
  test('leads to the page they came from, and Home when opened from a link', async () => {
    const camp = await putEvent(sql)
    const page = await phone('joel')
    await page.getByRole('link', { name: /Glow Generation 2027/ }).click()
    await see(page, 'Fraser Hill')
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'Your week')
    expect(path(page)).toBe('/')
    await page.goto(`${app}/events`)
    await page.getByRole('link', { name: /Glow Generation 2027/ }).click()
    await see(page, 'Fraser Hill')
    await page.getByRole('link', { name: 'Back' }).click()
    await expect.poll(() => path(page)).toBe('/events')
    const linked = await phone('joel', `/events/${camp}`)
    await see(linked, 'Fraser Hill')
    await linked.getByRole('link', { name: 'Back' }).click()
    await expect.poll(() => path(linked)).toBe('/')
  })
  test('a form that was saved is not in the way of it', async () => {
    const page = await phone('rachel')
    await page.getByRole('navigation').getByRole('link', { name: 'Cell' }).click()
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await page.getByLabel('Bible passage', { exact: true }).fill('Acts 2')
    await press(page, 'Save')
    await told(page, 'Saved')
    await expect.poll(() => path(page)).toBe('/cell')
    expect(await page.getByText('Leave without saving?').count()).toBe(0)
    await page.goBack()
    await see(page, 'Your week')
    await sql(`update cell_meetings set passage = 'Mark 2:1-12' where id = $1`, [world.meetings.Lantern])
  })
  test('a save that arrives after they have left the form does not move them', async () => {
    const page = await phone('rachel')
    await page.getByRole('navigation').getByRole('link', { name: 'Cell' }).click()
    await page.getByRole('link', { name: 'Change this meeting' }).click()
    await page.getByLabel('Bible passage', { exact: true }).fill('Acts 3')
    const go = await slow(page, '**/rest/v1/cell_meetings*')
    await press(page, 'Save')
    await page.getByRole('link', { name: 'Back' }).click()
    await press(page, 'Leave')
    await page.getByRole('link', { name: 'Cell details' }).click()
    await page.getByLabel('Place', { exact: true }).fill('Somewhere else')
    go()
    await told(page, 'Saved')
    await page.waitForTimeout(300)
    expect(path(page)).toBe('/cell/details')
    expect(await page.getByLabel('Place', { exact: true }).inputValue()).toBe('Somewhere else')
    await page.getByRole('link', { name: 'Back' }).click()
    await see(page, 'Leave without saving?')
    await sql(`update cell_meetings set passage = 'Mark 2:1-12' where id = $1`, [world.meetings.Lantern])
  })
  test('it goes one step for a double tap, also to a page with an arrow of its own', async () => {
    await putEvent(sql)
    const member = await phone('esther')
    await member.getByRole('link', { name: /Events and camp/ }).click()
    await member.getByRole('link', { name: /Glow Generation 2027/ }).click()
    await see(member, 'Fraser Hill')
    const box = await member.getByRole('link', { name: 'Back' }).boundingBox()
    for (let i = 0; i < 2; i++) { await member.mouse.click(box.x + 20, box.y + 20); await member.waitForTimeout(150) }
    await member.waitForTimeout(400)
    expect(path(member)).toBe('/events')

    const page = await phone('joel')
    await page.getByRole('navigation').getByRole('link', { name: 'Cell' }).click()
    await see(page, 'Mark 2:1-12')
    await page.getByRole('navigation').getByRole('link', { name: 'Home' }).click()
    await page.getByRole('link', { name: 'Settings' }).click()
    await page.getByRole('link', { name: 'Back' }).dblclick()
    await see(page, 'Your week')
    await page.waitForTimeout(300)
    expect(path(page)).toBe('/')
  })
})

describe('A camp on Home', () => {
  const tile = (page, words) => page.getByRole('link', { name: new RegExp(`Glow Generation 2027 ${words}`) }).waitFor()
  test('says the one thing to do next', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'))
    const page = await phone('joel')
    await tile(page, 'Next: pay RM 180')
    const set = async (row, words) => { await sql(`update event_signups set ${row} where event_id = $1`, [camp]); await page.reload(); await tile(page, words) }
    await set(`receipt = '${id('joel')}/x.pdf', receipt_at = now()`, 'Your receipt is being checked')
    await set('receipt = null, receipt_at = null, receipt_refused = true', 'Next: send your receipt again')
    await set('receipt_refused = false, paid_at = now(), paid_sen = 18000', 'Place confirmed')
  })
  test('someone who was there finds the photos afterwards, and nobody else does', async () => {
    const camp = await putEvent(sql, { days: -5 })
    await putSignup(sql, camp, id('joel'), { paid_at: new Date() })
    const page = await phone('joel')
    await page.getByRole('link', { name: /Glow Generation 2027 See the photos/ }).click()
    await expect.poll(() => path(page)).toBe(`/events/${camp}/album`)
    const other = await phone('hannah')
    await see(other, 'Your week')
    await other.waitForLoadState('networkidle')
    expect(await other.getByText('See the photos').count()).toBe(0)
    await clear()
    await putSignup(sql, await putEvent(sql, { days: -45 }), id('joel'))
    const later = await phone('joel')
    await see(later, 'Your week')
    await later.waitForLoadState('networkidle')
    expect(await later.getByText('See the photos').count()).toBe(0)
  })
  test('a payment is only taken back after asking, whatever is tapped twice', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'), { receipt: `${id('joel')}/x.pdf`, receipt_at: new Date() })
    const paid = (is) => stored('select paid_at is not null as paid from event_signups where event_id = $1', [camp], [{ paid: is }])
    const page = await phone('esther', `/events/${camp}/people`)
    await page.getByRole('button', { name: /joel/ }).click()
    await press(page, 'RM 180 has arrived')
    const undo = page.getByRole('button', { name: 'Not paid after all' })
    await undo.waitFor()
    await undo.dblclick()
    await paid(true)
    await undo.click()
    await see(page, "joel's receipt will go back to")
    await press(page, 'Keep it as paid')
    await paid(true)
    await undo.click()
    await press(page, 'Yes, not paid')
    await paid(false)
    page.problems.length = 0 // the receipt here is only a name
  })
})

describe('Inviting and joining', () => {
  const shown = (page, name) => page.getByLabel(name).evaluate((el) => { const box = el.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && document.activeElement === el })
  test('on a small phone a wrong code leads back to its box', async () => {
    const page = await phone(null, '/', small)
    await page.getByLabel('Invite code').fill('LANTERN-WRONG9')
    await page.getByLabel('Year of birth').fill('2000')
    await page.getByLabel('Name', { exact: true }).fill('Nathan')
    await page.getByLabel('Email', { exact: true }).fill('nathan9@example.com')
    await page.getByLabel('Password', { exact: true }).fill('a-long-password-9')
    await page.getByRole('checkbox').check()
    await press(page, 'Create account')
    const words = page.getByText("That invite code doesn't work")
    await words.waitFor()
    await expect.poll(() => shown(page, 'Invite code')).toBe(true)
    expect(await page.getByLabel('Invite code').getAttribute('aria-invalid')).toBe('true')
    const box = await words.boundingBox()
    expect(box.y > 0 && box.y + box.height < 568).toBe(true)
    page.problems.length = 0
  })
  test('a leader sends an invite with the address and the code', async () => {
    const page = await phone('rachel', '/cell')
    const link = page.getByRole('link', { name: 'Send invite' })
    const text = new URL(await link.getAttribute('href')).searchParams.get('text')
    const code = (await page.locator('.shown-code').first().textContent()).trim()
    expect(text).toContain(app)
    expect(text).toContain(code)
    expect(text).toContain('Lantern cell')
  })
  test('leader tools come before the birthdays and links on a phone', async () => {
    const page = await phone('rachel', '/cell')
    const box = await page.getByRole('link', { name: 'Change this meeting' }).evaluate((el) => el.getBoundingClientRect().top + scrollY)
    expect(box).toBeLessThan(1100)
  })
})

describe('A feature that is switched off', () => {
  test('says that only developers see what is posted', async () => {
    await switched(false, 'announcements')
    try {
      const page = await phone('gabriel', '/news/new')
      await see(page, 'Only developers can see what is here')
      expect(await page.getByText('Everyone in Glow Gen can see it').count()).toBe(0)
    } finally { await switched(true, 'announcements') }
    const page = await phone('gabriel', '/news/new')
    await page.getByLabel('Who is it for?').selectOption({ index: 0 })
    await see(page, 'see it')
    expect(await page.getByText('Only developers can see').count()).toBe(0)
  })
})
