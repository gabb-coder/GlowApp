// Worship with more than one person in a part, in a real browser.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { addPlace, giveParts, putService } from '../access/worship.js'
import { id, sql } from '../access/world.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'worship_schedule'`, [on])
const inPart = `select place, person_id, coming from worship_roster where service_id = $1 and part = $2 order by place`
const clear = async () => { for (const table of ['worship_services', 'worship_parts', 'worship_away']) await sql(`delete from ${table}`) }
const chinese = { locale: 'zh-CN' }
const inChinese = (page) => page.route('**/rest/v1/profiles*', async (route) => {
  if (route.request().method() !== 'GET') return route.continue()
  const reply = await route.fetch()
  await route.fulfill({ response: reply, body: (await reply.text()).replaceAll('"language":"en"', '"language":"zh-Hans"') })
})
const fits = async (page, where) => {
  await page.waitForLoadState('networkidle')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), where).toBeLessThanOrEqual(0)
}
let service, later
afterEach(closePhones)
beforeAll(() => switched(true))
beforeEach(async () => {
  await clear()
  for (const [who, parts] of [['joel', ['vocals', 'guitar']], ['ivy', ['vocals']], ['hannah', ['vocals', 'keyboard']], ['rachel', ['leader']], ['daniel', ['leader', 'drums']]]) await giveParts(sql, id(who), parts)
  service = await putService(sql, { days: 3, roster: { leader: [id('rachel'), true], vocals: [id('joel'), true], keyboard: 'none', guitar: 'none', drums: 'none', sound: 'none', slides: 'none' } })
  later = await putService(sql, { days: 10, sent: false })
})
afterAll(async () => { await clear(); await switched(false) })

describe('planning', () => {
  test('a second singer is added, shown, told on WhatsApp and taken away again', async () => {
    const page = await phone('esther', `/worship/${service.id}/roster`)
    await page.getByLabel('Vocals', { exact: true }).waitFor()
    // Only where every place has someone.
    expect(await page.getByText('Add another').count()).toBe(2)
    await press(page, 'Add another, Vocals')
    const second = page.getByLabel('Vocals 2', { exact: true })
    expect(await second.evaluate((el) => el === document.activeElement)).toBe(true)
    // Joel sings already, so he is not offered twice.
    expect(await second.locator('option').allTextContents()).toEqual(['Choose someone', 'hannah', 'ivy'])
    await see(page, 'hannah is free that day')
    await second.selectOption('ivy')
    expect(await page.getByLabel('Vocals', { exact: true }).locator('option').allTextContents()).toEqual(['Choose someone', 'hannah', 'joel'])
    await press(page, 'Save changes')
    const message = new URL(await page.getByRole('link', { name: 'Tell them on WhatsApp' }).getAttribute('href')).searchParams.get('text')
    expect(message).toContain('Vocals: joel, ivy\n')
    await stored(inPart, [service.id, 'vocals'], [{ place: 1, person_id: id('joel'), coming: true }, { place: 2, person_id: id('ivy'), coming: null }])

    const member = await phone('olive', `/worship/${service.id}`)
    for (const name of ['joel', 'ivy']) await member.getByRole('listitem').filter({ hasText: name }).getByText('Vocals').waitFor()

    await press(page, 'Close')
    await page.goto(`${app}/worship/${service.id}/roster`)
    await press(page, 'Take away Vocals')
    // The one left is a single place again, as in the design.
    await page.getByLabel('Vocals', { exact: true }).waitFor()
    expect(await page.getByLabel('Vocals', { exact: true }).inputValue()).toBe(id('ivy'))
    expect(await page.getByRole('button', { name: /Take away/ }).count()).toBe(0)
    await press(page, 'Save changes')
    await see(page, 'The team can see it')
    await stored(inPart, [service.id, 'vocals'], [{ place: 2, person_id: id('ivy'), coming: null }])
  })

  test('places added go away with a question, and are saved empty when nobody is chosen', async () => {
    const page = await phone('esther', `/worship/${service.id}/roster`)
    await press(page, 'Add another, Vocals')
    await page.getByRole('link', { name: 'Back' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await press(page, 'Save changes')
    const message = new URL(await page.getByRole('link', { name: 'Tell them on WhatsApp' }).getAttribute('href')).searchParams.get('text')
    expect(message).toContain('Vocals: joel, Needed\n')
    await stored(inPart, [service.id, 'vocals'], [{ place: 1, person_id: id('joel'), coming: true }, { place: 2, person_id: null, coming: null }])
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await see(page, 'Vocals: 1 more needed')
  })

  test('six is the most', async () => {
    for (const who of ['ivy', 'hannah', 'olive', 'mei']) await addPlace(sql, service, 'vocals', id(who))
    await giveParts(sql, id('daniel'), ['vocals'])
    const page = await phone('esther', `/worship/${service.id}/roster`)
    await press(page, 'Add another, Vocals')
    await page.getByLabel('Vocals 6', { exact: true }).selectOption('daniel')
    expect(await page.getByRole('button', { name: 'Add another, Vocals' }).count()).toBe(0)
    await press(page, 'Save changes')
    await see(page, 'The team can see it')
    await stored('select count(*)::int as n from worship_roster where service_id = $1', [service.id], [{ n: 7 }])
  })

  test('two leaders at once: the second is told, and a swap made meanwhile stays', async () => {
    await addPlace(sql, service, 'vocals', id('ivy'))
    const page = await phone('esther', `/worship/${service.id}/roster`)
    await page.getByLabel('Vocals 2', { exact: true }).waitFor()
    await sql(`update worship_roster set person_id = $1, coming = true where service_id = $2 and part = 'vocals' and place = 2`, [id('hannah'), service.id])
    await press(page, 'Take away Vocals 2')
    await press(page, 'Save changes')
    await see(page, 'Someone else changed this roster. Go back and open it again.')
    page.problems.length = 0
    await stored(inPart, [service.id, 'vocals'], [{ place: 1, person_id: id('joel'), coming: true }, { place: 2, person_id: id('hannah'), coming: true }])
  })

  test('the last roster is copied with everyone in it, and whoever is there already keeps their answer', async () => {
    await addPlace(sql, service, 'vocals', id('ivy'))
    await addPlace(sql, service, 'vocals', id('hannah'))
    await sql(`update worship_roster set person_id = $1, coming = true where service_id = $2 and part = 'vocals'`, [id('hannah'), later.id])
    await sql('insert into worship_away select $1, day from worship_services where id = $2', [id('ivy'), later.id])
    const page = await phone('esther', `/worship/${later.id}/roster`)
    await press(page, 'Copy last week')
    await press(page, 'Save without sending')
    await see(page, 'Not sent yet.')
    // Ivy is away that day.
    await stored(inPart, [later.id, 'vocals'], [{ place: 1, person_id: id('hannah'), coming: true }, { place: 2, person_id: id('joel'), coming: null }, { place: 3, person_id: null, coming: null }])
    await stored(inPart, [later.id, 'drums'], [])
  })
})

describe('serving with someone else in the same part', () => {
  beforeEach(() => addPlace(sql, service, 'vocals', id('ivy')))

  test('the second singer answers on Home and swaps, and the first keeps his place', async () => {
    const page = await phone('ivy')
    await see(page, "5:00 pm, you're on vocals")
    await press(page, "I can't")
    await see(page, 'hannah sings and is free.')
    expect(await page.getByRole('button', { name: 'Ask joel' }).count()).toBe(0)
    await press(page, 'Ask hannah')
    await see(page, 'Waiting for hannah to say yes')

    // Joel cannot come either, and asks her too.
    const joel = await phone('joel', `/worship/${service.id}`)
    await joel.getByRole('listitem').filter({ hasText: 'Needed' }).getByText('Vocals').waitFor()
    await press(joel, "I can't")
    await press(joel, 'Ask hannah')
    await see(joel, 'Waiting for hannah to say yes')

    const friend = await phone('hannah')
    await see(friend, "joel can't make")
    await friend.locator('.card', { hasText: "ivy can't make" }).getByRole('button', { name: "I'll be there" }).click()
    await see(friend, 'See you there')
    await stored(inPart, [service.id, 'vocals'], [{ place: 1, person_id: id('joel'), coming: false }, { place: 2, person_id: id('hannah'), coming: true }])
    await friend.goto(app)
    await see(friend, 'Your week')
    await see(friend, "you're on vocals")
    expect(await friend.getByText("joel can't make").count()).toBe(0)
  })

  test('two leaders, and a card that fits everyone', async () => {
    await addPlace(sql, service, 'leader', id('daniel'))
    await sql(`update worship_roster set coming = false where service_id = $1 and part = 'leader' and place = 1`, [service.id])
    const page = await phone('daniel', '/worship')
    await see(page, "You're leading")
    await page.goto(`${app}/worship/${service.id}`)
    await page.getByRole('listitem').filter({ hasText: 'You' }).getByText('Leading').waitFor()
    const other = await phone('olive', '/worship')
    await see(other, 'daniel leads')
  })

  test('a worship leader sees on Home how many are still needed', async () => {
    await sql(`update worship_roster set coming = false where service_id = $1 and part = 'vocals' and place = 2`, [service.id])
    const page = await phone('esther')
    await see(page, 'Vocals: 1 more needed')
    await sql(`insert into worship_roster (service_id, part) values ($1, 'drums')`, [service.id])
    await page.reload()
    await see(page, '2 parts still empty')
    await addPlace(sql, service, 'drums')
    await page.reload()
    await see(page, '3 places still empty')
    const zh = await phone('esther', '/', chinese)
    await inChinese(zh)
    await zh.reload()
    await see(zh, '还差 3 个人')
  })

  test('it fits a small phone with six in a part, in either language', async () => {
    for (const who of ['hannah', 'olive', 'mei', 'gabriel']) await addPlace(sql, service, 'vocals', id(who))
    for (const part of ['guitar', 'drums', 'sound', 'slides', 'keyboard']) {
      await sql('insert into worship_roster (service_id, part, person_id) values ($1, $2, $3)', [service.id, part, id('joel')])
      await addPlace(sql, service, part, id('daniel'))
      await addPlace(sql, service, part)
    }
    for (const locale of ['en-GB', 'zh-CN']) {
      for (const path of ['/', '/worship', `/worship/${service.id}`, `/worship/${service.id}/roster`]) {
        const page = await phone('esther', path, { viewport: { width: 320, height: 640 }, locale })
        if (locale === 'zh-CN') { await inChinese(page); await page.reload() }
        await fits(page, `${path} ${locale}`)
        if (!path.endsWith('roster')) continue
        const small = await page.locator('.part .round, .add-place, .part select').evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).filter((box) => box.height < 44 || box.width < 44).length)
        expect(small).toBe(0)
      }
    }
  })
})

test('one person in each part looks as it did', async () => {
  const page = await phone('esther', '/worship')
  await see(page, 'rachel leads')
  await page.getByRole('listitem').filter({ hasText: 'joel' }).getByText('Vocals').waitFor()
  await page.goto(`${app}/worship/${service.id}/roster`)
  await page.getByLabel('Vocals', { exact: true }).waitFor()
  expect(await page.getByLabel('Vocals', { exact: true }).locator('option').allTextContents()).toEqual(['Choose someone', 'hannah', 'ivy', 'joel', 'Not this time'])
  expect(await page.getByLabel('Vocals 2').count()).toBe(0)
  expect(await page.getByRole('button', { name: /Take away/ }).count()).toBe(0)
})
