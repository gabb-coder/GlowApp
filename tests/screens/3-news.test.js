// Announcements, sermon notes and the reading plan: first the small pieces, then the real app in a browser.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { putNews, putPlan, putRead, putSermon } from '../access/news.js'
import { as, id, ok, sql, world } from '../access/world.js'
import { pieces, runsOn } from '../../src/lib/links.js'
import { books } from '../../src/text/books.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

vi.mock('../../src/lib/supabase.js', () => ({}))
const { join } = await import('../../src/lib/notes.js')
const { makeDays, passage, planTitles } = await import('../../src/lib/plan.js')
const { points } = await import('../../src/lib/sermons.js')

const { Lantern } = world.cells
const SWITCHES = ['announcements', 'sermon_notes', 'reading_plan']
const switched = (on, keys = SWITCHES) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
async function clear() {
  for (const table of ['announcements', 'sermon_notes', 'sermons', 'reading_plans']) await sql(`delete from ${table}`)
}
const small = { viewport: { width: 320, height: 568 } }
const looked = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const phoneNotes = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('glow.note.')))
const plain = (page, text) => page.getByText(text, { exact: true }).first().waitFor()

beforeAll(async () => {
  await switched(true)
  for (const p_area of ['announcements', 'sermons']) await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area }))
})
beforeEach(clear)
afterEach(closePhones)
afterAll(async () => {
  await clear()
  for (const p_area of ['announcements', 'sermons']) await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area }))
  await switched(false)
})

describe('Links in an announcement', () => {
  const hrefs = (text) => pieces(text).filter((p) => p.href).map((p) => p.href)
  test('only https is a link, and all the words stay', () => {
    for (const [text, want] of [
      ['See https://glow.example/camp.', ['https://glow.example/camp']],
      ['(https://glow.example/a), https://glow.example/b?x=1&y=2!', ['https://glow.example/a', 'https://glow.example/b?x=1&y=2']],
      ['看 https://glow.example/camp。谢谢', ['https://glow.example/camp']],
      ['请到https://glow.example/camp报名', ['https://glow.example/camp']],
      ['https://glow.example/wiki_(camp)', ['https://glow.example/wiki_(camp)']],
      ['http://glow.example javascript:alert(1) data:text/html,x //glow.example www.glow.example', []],
      ['https://google.com@evil.example/ and https://user:pass@evil.example', []],
      ['https:// https://localhost https://%', []],
      ['<a href="https://glow.example/x">y</a>', ['https://glow.example/x']],
      ['*https://glow.example/a* ~https://glow.example/b~', ['https://glow.example/a', 'https://glow.example/b']],
      // A name or a code can end in _, and without it the link goes somewhere else.
      ['Follow https://www.instagram.com/glow_gen_', ['https://www.instagram.com/glow_gen_']],
      ['(https://youtu.be/dQw4w9WgXc_).', ['https://youtu.be/dQw4w9WgXc_']],
      ['', []],
    ]) {
      expect(hrefs(text), text).toEqual(want)
      expect(pieces(text).map((p) => p.text).join(''), text).toBe(text)
    }
  })
  test('what turns writing around cannot hide where a link goes', () => {
    expect(hrefs('https://glow.example/\u202egnp.exe')).toEqual(['https://glow.example/'])
  })
})

describe('An address with Chinese right after it', () => {
  test('is found, and one that ends before the Chinese is not', () => {
    for (const [text, want] of [
      ['看 https://zh.wikipedia.org/wiki/约翰福音', 'https://zh.wikipedia.org/wiki/'],
      ['请到https://glow.example/camp报名', 'https://glow.example/camp'],
      ['https://教会.example/camp', 'https://'],
      ['https://glow.example/a then https://glow.example/b营会', 'https://glow.example/b'],
      ['看 https://glow.example/camp。谢谢', undefined],
      ['看 https://glow.example/camp 报名', undefined],
      ['https://zh.wikipedia.org/wiki/%E7%BA%A6%E7%BF%B0%E7%A6%8F%E9%9F%B3', undefined],
      ['', undefined],
    ]) expect(runsOn(text), text).toBe(want)
  })
})

describe('What a plan and an outline are made of', () => {
  test('a book is shared out to its end, or for 60 days', () => {
    for (const [code, [, , chapters]] of Object.entries(books)) {
      const days = makeDays(code, 1, 1)
      expect(days).toHaveLength(Math.min(chapters, 60))
      expect(days.every((d, i) => d.book === code && d.first === i + 1 && d.last === i + 1), code).toBe(true)
    }
    expect(makeDays('MRK', 1, 3).map((d) => [d.first, d.last])).toEqual([[1, 3], [4, 6], [7, 9], [10, 12], [13, 15], [16, 16]])
    expect(makeDays('PSA', 120, 10)).toEqual([[120, 129], [130, 139], [140, 149], [150, 150]].map(([first, last]) => ({ book: 'PSA', first, last })))
    expect(makeDays('JUD', 1, 10)).toEqual([{ book: 'JUD', first: 1, last: 1 }])
  })
  test('names and titles in both languages', () => {
    expect([passage({ book: 'JHN', first: 3, last: 3 }, 'en'), passage({ book: 'JHN', first: 3, last: 4 }, 'zh-Hans')]).toEqual(['John 3', '约翰福音 3-4'])
    expect([passage({ book: 'PSA', first: 23, last: 23 }, 'en'), passage({ book: 'PSA', first: 1, last: 3 }, 'en')]).toEqual(['Psalm 23', 'Psalms 1-3'])
    for (const [book, from, each, title, title_zh] of [
      ['JHN', 1, 1, 'John in 21 days', '21 天读约翰福音'],
      ['JUD', 1, 1, 'Jude in 1 day', '1 天读犹大书'],
      ['PSA', 1, 3, 'Psalms in 50 days', '50 天读诗篇'],
      // Only part of a book, so it says which.
      ['PSA', 1, 1, 'Psalms 1-60 in 60 days', '60 天读诗篇第 1-60 篇'],
      ['ISA', 1, 1, 'Isaiah 1-60 in 60 days', '60 天读以赛亚书第 1-60 章'],
      ['JHN', 17, 1, 'John 17-21 in 5 days', '5 天读约翰福音第 17-21 章'],
      ['JHN', 21, 1, 'John 21 in 1 day', '1 天读约翰福音第 21 章'],
      ['PSA', 150, 1, 'Psalm 150 in 1 day', '1 天读诗篇第 150 篇'],
    ]) expect(planTitles(makeDays(book, from, each)), title).toEqual({ title, title_zh })
  })
  test('an outline has points, and points under them', () => {
    expect(points('Hear\n- in the morning\n  – at night\n\nDo\r\n• now')).toEqual([{ text: 'Hear', under: ['in the morning', 'at night'] }, { text: 'Do', under: ['now'] }])
    expect(points('- No parent\n-5 degrees')).toEqual([{ text: 'No parent', under: [] }, { text: '-5 degrees', under: [] }])
    expect(points(' \n')).toEqual([])
  })
  test('notes from two phones are joined, and nothing is lost', () => {
    expect(join('', '', 'Mine', null)).toBe('Mine')
    expect(join('Old', 'Old', 'Old and new', null)).toBe('Old and new')
    expect(join('Old', 'Old', '', null)).toBe('') // cleared on purpose
    expect(join('Theirs', '', '', null)).toBe('Theirs')
    expect(join('Sent', '', 'Sent and more', 'Sent')).toBe('Sent and more') // the reply was lost
    expect(join('Sent', '', 'Se', 'Sent')).toBe('Se') // and then some was rubbed out
    expect(join('Mine, longer', '', 'Mine', null)).toBe('Mine, longer')
    expect(join('Theirs', 'Old', 'Mine', null)).toBe('Theirs\n\nMine')
  })
})

describe('Announcements', () => {
  test('a cell leader posts one to their cell, and only their cell sees it on Home', async () => {
    const page = await phone('rachel')
    await page.getByRole('link', { name: 'Post an announcement' }).click()
    await see(page, 'People in this cell')
    // Only their own cell, so there is nothing to choose.
    expect(await page.getByLabel('Who is it for?').count()).toBe(0)
    await press(page, 'Post it')
    await see(page, 'Write a title and a few words first.')
    await page.getByLabel('Title', { exact: true }).fill('Bring a friend')
    await page.getByLabel('What do you want to say?', { exact: true }).fill('This Friday.\nSign up: https://glow.example/camp.')
    await press(page, 'Post it')
    await page.getByRole('status').getByText('Posted').waitFor()
    await page.getByRole('link', { name: /^Bring a friend/ }).click()
    await page.getByRole('heading', { name: 'Bring a friend' }).waitFor()
    const link = page.getByRole('link', { name: 'https://glow.example/camp', exact: true })
    expect(await link.evaluate((a) => [a.href, a.target, a.rel])).toEqual(['https://glow.example/camp', '_blank', 'noopener noreferrer'])
    await stored('select title, cell_id, person_id, shown_until - private.today() as days from announcements', [], [{ title: 'Bring a friend', cell_id: Lantern, person_id: id('rachel'), days: 14 }])

    const joel = await phone('joel')
    await joel.getByRole('link', { name: /Bring a friend/ }).click()
    await see(joel, 'Today, Lantern cell, from rachel')
    for (const name of ['Change', 'Take it down', 'Post an announcement']) expect(await joel.getByRole('button', { name }).or(joel.getByRole('link', { name })).count(), name).toBe(0)
    const ivy = await phone('ivy')
    await see(ivy, 'Your week')
    await ivy.waitForLoadState('networkidle')
    expect(await ivy.getByText('Bring a friend').count()).toBe(0)
    await ivy.goto(`${app}/news`)
    await see(ivy, 'Nothing right now')
  })
  test('for everyone is chosen on purpose, and only by those who may', async () => {
    const page = await phone('gabriel', '/news/new')
    const who = page.getByLabel('Who is it for?')
    expect(await who.evaluate((s) => s.selectedOptions[0].text)).toBe('Lantern cell')
    await who.selectOption('Everyone')
    await see(page, 'Everyone in Glow Gen can see it.')
    await page.getByLabel('Title', { exact: true }).fill('Camp')
    await page.getByLabel('What do you want to say?', { exact: true }).fill('Pay by Friday.')
    await press(page, 'Post it')
    await see(page, 'Today, Everyone')
    const ivy = await phone('ivy')
    await ivy.getByRole('link', { name: /Camp.*Pay by Friday/ }).waitFor()
    // A leader who looks after announcements, but leads no cell.
    const esther = await phone('esther', '/news/new')
    await see(esther, 'Everyone in Glow Gen can see it.')
    expect(await esther.getByLabel('Who is it for?').count()).toBe(0)
  })
  test('one posted while the connection drops is stored once', async () => {
    const page = await phone('rachel', '/news/new')
    await page.getByLabel('Title', { exact: true }).fill('Once')
    await page.getByLabel('What do you want to say?', { exact: true }).fill('Only once.')
    let lost = 0
    await page.route('**/rest/v1/announcements*', async (route) => {
      if (route.request().method() !== 'POST' || lost++) return route.fallback()
      await route.fetch()
      await route.abort()
    })
    await press(page, 'Post it')
    await see(page, 'Check your connection')
    await press(page, 'Post it')
    await page.getByRole('heading', { name: 'Once' }).waitFor()
    await stored('select title from announcements', [], [{ title: 'Once' }])
    page.problems.length = 0
  })
  test('whoever posts is told when Chinese cuts a link short', async () => {
    const page = await phone('rachel', '/news/new')
    const words = page.getByLabel('What do you want to say?', { exact: true })
    await words.fill('看 https://zh.wikipedia.org/wiki/约翰福音')
    await see(page, 'which stops at https://zh.wikipedia.org/wiki/. If it belongs to the address, copy the address')
    await words.fill('看 https://zh.wikipedia.org/wiki/%E7%BA%A6')
    await expect.poll(() => page.getByText('which stops at').count()).toBe(0)
    await page.getByLabel('What do you want to say?, In Chinese').fill('请到https://glow.example/camp报名')
    await see(page, 'which stops at https://glow.example/camp. If')
    // Their own words may stand there, so it can still be posted.
    await page.getByLabel('Title', { exact: true }).fill('Camp')
    await press(page, 'Post it')
    await page.getByRole('heading', { name: 'Camp' }).waitFor()
  })
  test('the leader changes it and takes it down, and is asked before losing what was typed', async () => {
    await putNews(sql, id('rachel'), Lantern, { title: 'Old title' })
    const page = await phone('rachel', '/news')
    await page.getByRole('link', { name: 'Change: Old title' }).click()
    await page.getByLabel('Title', { exact: true }).fill('New title')
    await page.getByRole('link', { name: 'Back' }).click()
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await press(page, 'Save')
    await page.getByRole('heading', { name: 'New title' }).waitFor()
    await press(page, 'Take it down: New title')
    await page.getByRole('dialog').getByRole('button', { name: 'Take it down' }).click()
    await see(page, 'Nothing right now')
    await stored('select 1 from announcements', [], [])
  })
  test('Home has the two newest, and an old one is only under Earlier for the leader', async () => {
    for (const [title, ago, days] of [['First', 3, 14], ['Second', 2, 14], ['Third', 1, 14], ['Long gone', 9, -1]]) await putNews(sql, id('rachel'), Lantern, { title, ago, days })
    const joel = await phone('joel')
    await joel.getByRole('link', { name: /Third/ }).waitFor()
    expect([await joel.getByText('Second').count(), await joel.getByText('First', { exact: true }).count()]).toEqual([1, 0])
    await joel.getByRole('link', { name: 'See all' }).click()
    await plain(joel, 'First')
    expect(await joel.getByText('Long gone').count()).toBe(0)
    const rachel = await phone('rachel', '/news')
    await rachel.getByRole('region', { name: 'Earlier' }).getByRole('heading', { name: 'Long gone' }).waitFor()
  })
  test('the pages for posting are closed to members, by address too', async () => {
    const news = await putNews(sql, id('rachel'), Lantern)
    for (const path of ['/news/new', `/news/${news}/edit`]) {
      const page = await phone('joel', path)
      await see(page, 'Your week')
      expect(new URL(page.url()).pathname).toBe('/')
    }
    const daniel = await phone('daniel', `/news/${news}/edit`)
    await see(daniel, 'Nothing right now')
  })
})

describe('Sermon notes', () => {
  test('a draft is written, published and corrected, and members see only what is published', async () => {
    const page = await phone('esther')
    await page.getByRole('link', { name: /Sermon notes/ }).click()
    await page.getByRole('link', { name: 'New sermon' }).click()
    await press(page, 'Save as a draft')
    await see(page, 'Fill in the title and the date.')
    await page.getByLabel('Title of the sermon', { exact: true }).fill('Built on the rock')
    await page.getByLabel('Speaker').fill('Pastor Lim')
    await page.getByLabel('Bible passage').or(page.getByLabel('Passage')).first().fill('Matthew 7:24-27')
    await page.getByLabel('Outline', { exact: true }).fill('Hear\n- and do')
    await press(page, 'Save as a draft')
    await see(page, 'A draft. Only people who write')
    const joel = await phone('joel', '/sermons')
    await see(joel, 'No sermons yet')
    await joel.goto(page.url())
    await see(joel, 'No sermons yet')

    await page.getByRole('link', { name: 'Change this sermon' }).click()
    await press(page, 'Publish')
    await page.getByLabel('Your notes').waitFor()
    await joel.goto(app)
    await joel.getByRole('link', { name: /Sermon notes.*Built on the rock/ }).click()
    expect(await joel.locator('.outline > li > ul > li').innerText()).toBe('and do')
    expect(await joel.getByRole('link', { name: 'Change this sermon' }).count()).toBe(0)
    await joel.goto(`${page.url()}/edit`)
    await see(joel, 'Your week')
  })
  test('your notes save as you type, come back, and are seen by nobody else', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').fill('Build on rock')
    await plain(page, 'Saved')
    await stored('select person_id, body from sermon_notes', [], [{ person_id: id('joel'), body: 'Build on rock' }])
    expect(await phoneNotes(page)).toEqual([])
    await page.reload()
    await expect.poll(() => page.getByLabel('Your notes').inputValue()).toBe('Build on rock')
    for (const who of ['rachel', 'esther', 'gabriel']) {
      const other = await phone(who, `/sermons/${sermon}`)
      expect(await other.getByLabel('Your notes').inputValue(), who).toBe('')
    }
    await page.getByLabel('Your notes').fill('')
    await stored('select 1 from sermon_notes', [], [])
  })
  test('leaving at once still saves', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').fill('Quick')
    await page.getByRole('link', { name: 'Back' }).click()
    await stored('select body from sermon_notes', [], [{ body: 'Quick' }])
  })
  test('without a connection they stay on the phone, and go once it is back', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').waitFor()
    await page.route('**/rest/v1/sermon_notes*', (route) => route.abort())
    await page.getByLabel('Your notes').fill('Typed in a basement')
    await see(page, 'Not saved yet. Your words are kept on this phone')
    expect(await phoneNotes(page)).toHaveLength(1)
    // The app is closed and opened again.
    await page.unroute('**/rest/v1/sermon_notes*')
    await page.reload()
    await expect.poll(() => page.getByLabel('Your notes').inputValue()).toBe('Typed in a basement')
    await stored('select body from sermon_notes', [], [{ body: 'Typed in a basement' }])
    await expect.poll(() => phoneNotes(page)).toEqual([])
    page.problems.length = 0
  })
  test('what the phone kept when it ended the app is saved the next time, also over an earlier note', async () => {
    const sermon = await putSermon(sql)
    for (const text of ['Typed with no signal', 'And a second time']) {
      const page = await phone('joel', `/sermons/${sermon}`)
      await page.getByLabel('Your notes').waitFor()
      await page.route('**/rest/v1/sermon_notes*', (route) => route.abort())
      await page.getByLabel('Your notes').fill(text)
      await see(page, 'Not saved yet')
      const left = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('glow.note.')))
      expect(left).toHaveLength(1)
      page.problems.length = 0
      // A new phone page with only what was stored then: the old one never gets to save.
      const again = await phone('joel', '/settings')
      await again.evaluate((all) => { for (const [k, v] of all) localStorage.setItem(k, v) }, left)
      await again.goto(`${app}/sermons/${sermon}`)
      await expect.poll(() => again.getByLabel('Your notes').inputValue()).toBe(text)
      await stored('select body from sermon_notes', [], [{ body: text }])
      await expect.poll(() => phoneNotes(again)).toEqual([])
      await page.close()
    }
  })
  test('switched off or paused while typing: it never says the sermon was deleted, and the words stay on the phone', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').waitFor()
    await sql(`update feature_switches set is_on = false where key = 'sermon_notes'`)
    try {
      await page.getByLabel('Your notes').fill('Half a thought')
      await expect.poll(() => new URL(page.url()).pathname).toBe('/')
      expect(await phoneNotes(page)).toHaveLength(1)
    } finally { await sql(`update feature_switches set is_on = true where key = 'sermon_notes'`) }
    page.problems.length = 0
  })
  test('two phones at once lose nothing', async () => {
    const sermon = await putSermon(sql)
    const [one, two] = [await phone('joel', `/sermons/${sermon}`), await phone('joel', `/sermons/${sermon}`)]
    for (const page of [one, two]) await page.getByLabel('Your notes').waitFor()
    await one.getByLabel('Your notes').fill('From one')
    await stored('select body from sermon_notes', [], [{ body: 'From one' }])
    await two.getByLabel('Your notes').fill('From two')
    await stored('select body from sermon_notes', [], [{ body: 'From one\n\nFrom two' }])
    await looked(one)
    await expect.poll(() => one.getByLabel('Your notes').inputValue()).toBe('From one\n\nFrom two')
    two.problems.length = 0
  })
  test('when the sermon is deleted first, what was typed stays, and can be copied and thrown away', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').waitFor()
    await page.route('**/rest/v1/sermon_notes*', (route) => route.abort())
    await page.getByLabel('Your notes').fill('Half an hour\nof typing')
    await see(page, 'Not saved yet')
    await ok(as('gabriel').from('sermons').delete().eq('id', sermon))
    await page.unroute('**/rest/v1/sermon_notes*')
    await looked(page)
    await see(page, "You can't open this sermon any more, and your notes on it were not saved.")
    expect(new URL(page.url()).pathname).toBe(`/sermons/${sermon}`)
    expect(await page.locator('.left-over').innerText()).toBe('Half an hour\nof typing')
    expect(await phoneNotes(page)).toHaveLength(1)

    // Found again from Home, although there is no other sermon.
    await page.goto(app)
    await page.getByRole('link', { name: /Sermon notes.*Your notes are not saved yet/ }).click()
    await see(page, 'No sermons yet')
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await press(page, 'Copy')
    await see(page, 'Copied')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Half an hour\nof typing')
    await press(page, 'Throw away')
    await page.keyboard.press('Escape')
    expect(await phoneNotes(page)).toHaveLength(1)
    await press(page, 'Throw away')
    await page.getByRole('dialog').getByRole('button', { name: 'Throw away' }).click()
    await expect.poll(() => page.getByText('Half an hour').count()).toBe(0)
    expect(await phoneNotes(page)).toEqual([])
    await page.goto(`${app}/sermons/${sermon}`)
    await see(page, 'No sermons yet')
    page.problems.length = 0
  })
  test('that shows as soon as saving is refused, even on a phone that stores nothing', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').waitFor()
    await page.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key.startsWith('glow.note.')) throw new DOMException('Full', 'QuotaExceededError'); set.call(this, key, value) } })
    await ok(as('gabriel').from('sermons').delete().eq('id', sermon))
    await page.getByLabel('Your notes').fill('Only on this page')
    await see(page, "You can't open this sermon any more, and your notes on it were not saved.")
    expect(await page.locator('.left-over').innerText()).toBe('Only on this page')
    expect(await phoneNotes(page)).toEqual([])
    page.problems.length = 0
  })
  test('on a shared phone, the next person never gets what the last one left unsaved', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('joel', `/sermons/${sermon}`)
    await page.getByLabel('Your notes').waitFor()
    await page.route('**/rest/v1/sermon_notes*', (route) => route.abort())
    await page.getByLabel('Your notes').fill('Private')
    await see(page, 'Not saved yet')
    await page.unroute('**/rest/v1/sermon_notes*')
    await page.evaluate((session) => localStorage.setItem('glow.session', JSON.stringify(session)), world.people.hannah.session)
    // Opened again as someone else, before the first page could send it.
    await page.goto(app)
    await see(page, 'Your week')
    await expect.poll(() => phoneNotes(page)).toEqual([])
    await page.goto(`${app}/sermons/${sermon}`)
    expect(await page.getByLabel('Your notes').inputValue()).toBe('')
    expect(await sql(`select 1 from sermon_notes where person_id = $1`, [id('hannah')])).toEqual([])
    page.problems.length = 0
  })
  test('a message with notes cannot be deleted, and one without can', async () => {
    const [noted, bare] = [await putSermon(sql, { title: 'Noted' }), await putSermon(sql, { title: 'Bare' })]
    await ok(as('joel').from('sermon_notes').insert({ sermon_id: noted, body: 'Mine' }))
    const page = await phone('esther', `/sermons/${noted}/edit`)
    const remove = async () => { await press(page, 'Delete this sermon'); await page.getByRole('dialog').getByRole('button', { name: 'Delete this sermon' }).click() }
    await remove()
    await see(page, "Someone has written notes on this sermon, so it can't be deleted.")
    page.problems.length = 0
    await page.goto(`${app}/sermons/${bare}/edit`)
    await remove()
    await see(page, 'New sermon')
    await stored('select title from sermons', [], [{ title: 'Noted' }])
  })
})

describe('Reading plan', () => {
  test('a cell leader starts a ready plan, and a member ticks today on Home', async () => {
    const page = await phone('rachel')
    await page.getByRole('link', { name: /Reading plan.*Start a plan/i }).click()
    await page.getByRole('link', { name: 'Start a plan' }).click()
    await press(page, 'Philippians in 4 days')
    expect(await page.getByLabel('Title', { exact: true }).inputValue()).toBe('Philippians in 4 days')
    await see(page, 'What to read, 4 days')
    await press(page, 'Start this plan')
    await see(page, 'Today, day 1 of 4')
    await stored('select title, title_zh, cell_id from reading_plans', [], [{ title: 'Philippians in 4 days', title_zh: '4 天读腓立比书', cell_id: Lantern }])

    const joel = await phone('joel')
    const tick = joel.getByRole('button', { name: "I've read Philippians 1" })
    await tick.click()
    await expect.poll(() => tick.getAttribute('aria-pressed')).toBe('true')
    await see(joel, '1 of 4 days read')
    await stored('select person_id, n from plan_reads', [], [{ person_id: id('joel'), n: 1 }])
    await tick.click()
    await stored('select 1 from plan_reads', [], [])
    const ivy = await phone('ivy', '/plan')
    await see(ivy, 'No plan right now')
    expect(await ivy.getByRole('link', { name: 'Start a plan' }).count()).toBe(0)
  })
  test('one corrected after the connection dropped takes the place of the first', async () => {
    const page = await phone('rachel', '/plan/new')
    let lost = 0
    await page.route('**/rest/v1/rpc/make_reading_plan', async (route) => {
      if (lost++) return route.fallback()
      await route.fetch()
      await route.abort()
    })
    await press(page, 'Start this plan')
    await see(page, 'Check your connection')
    await stored('select title from reading_plans', [], [{ title: 'John in 21 days' }])
    await press(page, 'Mark in 16 days')
    await press(page, 'Start this plan')
    await see(page, 'Today, day 1 of 16')
    await stored('select title from reading_plans', [], [{ title: 'Mark in 16 days' }])
    page.problems.length = 0
  })
  test('once someone has read the first, the correction is refused in plain words', async () => {
    const page = await phone('rachel', '/plan/new')
    let lost = 0
    await page.route('**/rest/v1/rpc/make_reading_plan', async (route) => {
      if (lost++) return route.fallback()
      await route.fetch()
      await route.abort()
    })
    await press(page, 'Start this plan')
    await see(page, 'Check your connection')
    const [{ id: plan }] = await sql('select id from reading_plans')
    await putRead(sql, plan, 1, id('joel'))
    await press(page, 'Mark in 16 days')
    await press(page, 'Start this plan')
    await see(page, "This plan has already started, so it can't be changed.")
    await stored('select title from reading_plans', [], [{ title: 'John in 21 days' }])
    page.problems.length = 0
  })
  test("'Start a plan' shows only while there is a place for one", async () => {
    await putPlan(sql, Lantern)
    const start = (page) => page.getByRole('link', { name: 'Start a plan' }).count()
    const rachel = await phone('rachel', '/plan')
    await see(rachel, 'Today, day 1 of 5')
    expect(await start(rachel)).toBe(0)
    // A developer has other cells, and everyone, until those have one too.
    const gabriel = await phone('gabriel', '/plan')
    await see(gabriel, 'Today, day 1 of 5')
    expect(await start(gabriel)).toBe(1)
    for (const cell of [world.cells.Cedar, null]) await putPlan(sql, cell)
    await looked(gabriel)
    await expect.poll(() => start(gabriel)).toBe(0)
    // Over since yesterday, so there is room for the next.
    await sql('update reading_plans set starts_on = starts_on - 5, ends_on = ends_on - 5 where cell_id = $1', [Lantern])
    await looked(rachel)
    await expect.poll(() => start(rachel)).toBe(1)
  })
  test('a missed day can be ticked later, one to come cannot, and a count hides who', async () => {
    const plan = await putPlan(sql, Lantern, { ago: 2 })
    await putRead(sql, plan, 1, id('hannah'), id('rachel'), id('gabriel'))
    await putRead(sql, plan, 2, id('hannah'), id('rachel'))
    const page = await phone('joel', '/plan')
    await see(page, 'Today, day 3 of 5')
    const day = (n) => page.getByRole('listitem').filter({ hasText: `John ${n}` })
    expect(await day(1).innerText()).toContain('3 others have read it')
    expect(await day(2).innerText()).not.toContain('others')
    await day(2).getByRole('button').click()
    await stored('select n from plan_reads where person_id = $1', [id('joel')], [{ n: 2 }])
    expect(await day(2).innerText()).not.toContain('others')
    await page.getByText('2 days to come').click()
    await day(5).waitFor()
    expect(await day(5).getByRole('button').count()).toBe(0)
    expect(await page.getByText(/hannah|rachel/).count()).toBe(0)
  })
  test('a tick that cannot be saved goes back and says so', async () => {
    await putPlan(sql, Lantern)
    const page = await phone('joel')
    const tick = page.getByRole('button', { name: "I've read John 1" })
    await tick.waitFor()
    await page.route('**/rest/v1/plan_reads*', (route) => route.abort())
    await tick.click()
    await see(page, 'Check your connection')
    expect(await tick.getAttribute('aria-pressed')).toBe('false')
    page.problems.length = 0
  })
  test('the leader ends it early, and a member cannot', async () => {
    await putPlan(sql, Lantern)
    const joel = await phone('joel', '/plan')
    await see(joel, 'Today, day 1 of 5')
    expect(await joel.getByRole('button', { name: 'End this plan' }).count()).toBe(0)
    await joel.goto(`${app}/plan/new`)
    await see(joel, 'Today, day 1 of 5')
    const page = await phone('rachel', '/plan/new')
    await see(page, 'There is a plan already')
    await page.goto(`${app}/plan`)
    await press(page, 'End this plan')
    await page.getByRole('dialog').getByRole('button', { name: 'End this plan' }).click()
    await see(page, 'No plan right now')
    await stored('select ended_at is not null as ended from reading_plans', [], [{ ended: true }])
  })
  test('a long book stops at 60 days, and says where', async () => {
    const page = await phone('gabriel', '/plan/new')
    await page.getByLabel('Book of the Bible').selectOption('PSA')
    await see(page, 'A plan has 60 days at most, so it stops at Psalm 60.')
    expect(await page.getByLabel('Title', { exact: true }).inputValue()).toBe('Psalms 1-60 in 60 days')
    expect(await page.getByLabel('Title, In Chinese').inputValue()).toBe('60 天读诗篇第 1-60 篇')
    await page.getByLabel('Chapters a day').selectOption('3')
    await see(page, 'What to read, 50 days')
    await page.getByLabel('Title', { exact: true }).fill('My own')
    await page.getByLabel('Chapters a day').selectOption('5')
    expect(await page.getByLabel('Title', { exact: true }).inputValue()).toBe('My own')
  })
})

test('switched off, members have none of it, on Home or by address, and developers do', async () => {
  await putNews(sql, id('rachel'), Lantern)
  await putSermon(sql)
  await putPlan(sql, Lantern)
  await switched(false)
  try {
    for (const path of ['/', '/news', '/sermons', '/plan', '/news/new']) {
      const page = await phone('rachel', path)
      await see(page, 'Your week')
      await page.waitForLoadState('networkidle')
      for (const text of ['Bring a friend', 'Built on the rock', 'John together', 'Post an announcement']) expect(await page.getByText(text).count(), `${path} ${text}`).toBe(0)
    }
    const page = await phone('gabriel')
    for (const text of ['Bring a friend', 'Built on the rock', 'John together']) await see(page, text)
  } finally { await switched(true) }
})

test('someone paused sees none of it', async () => {
  await putNews(sql, id('gabriel'), null)
  for (const path of ['/news', '/sermons', '/plan']) {
    const page = await phone('sam', path)
    await see(page, 'Your account is paused')
    expect(await page.getByText('Bring a friend').count()).toBe(0)
  }
})

test('the log says what was done, never what it said', async () => {
  const news = await putNews(sql, id('rachel'), Lantern, { title: 'Hidden words' })
  await ok(as('mei').from('announcements').delete().eq('id', news))
  await ok(as('mei').rpc('end_reading_plan', { p_plan: await putPlan(sql, null) }))
  const page = await phone('gabriel', '/console/changes')
  await see(page, "Took down rachel's announcement, Lantern")
  await see(page, 'Ended the reading plan for everyone')
  expect(await page.getByText('Hidden words').count()).toBe(0)
})

test.each(['en-GB', 'zh-CN'])('it fits a small phone, with long words, in %s', async (locale) => {
  const long = 'Whatsoeverthingsaretrueandhonestandjustandpure'.repeat(2).slice(0, 80)
  const news = await putNews(sql, id('rachel'), Lantern, { title: long, title_zh: '公告'.repeat(40), words: `${long.repeat(3)} https://glow.example/${'a'.repeat(120)}`, words_zh: '请大家准时'.repeat(40) })
  const sermon = await putSermon(sql, { title: long, title_zh: '讲道'.repeat(40), speaker: long, passage: long, outline: `${long}\n- ${long}`, outline_zh: `${'要点'.repeat(60)}\n- ${'小点'.repeat(60)}` })
  await putPlan(sql, Lantern, { title: long, title_zh: '计划'.repeat(40), ago: 2, book: '1TH' })
  await sql('update profiles set language = $1 where id = $2', [locale === 'zh-CN' ? 'zh-Hans' : 'en', id('gabriel')])
  try {
    for (const path of ['/', '/news', '/news/new', `/news/${news}/edit`, '/sermons', `/sermons/${sermon}`, `/sermons/${sermon}/edit`, '/plan', '/plan/new']) {
      const page = await phone('gabriel', path, { ...small, locale })
      await page.waitForLoadState('networkidle')
      expect(new URL(page.url()).pathname).toBe(path)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} ${locale}`).toBeLessThanOrEqual(0)
      // Every button and link is big enough for a finger. A link inside a sentence is as tall as its line. A tick box takes taps on all its words.
      const tiny = await page.evaluate(() => [...document.querySelectorAll('main button, main a:not(.written a), main select, main input, main summary')].map((e) => (e.type === 'checkbox' ? e.closest('label') : e))
        .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => `${e.className}: ${e.textContent.slice(0, 30)} ${e.getBoundingClientRect().height}`))
      expect(tiny, `${path} ${locale}`).toEqual([])
    }
  } finally { await sql(`update profiles set language = 'en' where id = $1`, [id('gabriel')]) }
})
