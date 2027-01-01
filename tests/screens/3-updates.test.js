// The twelve updates to what was already there, in the real app in a browser. It leaves everything as it was.
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { putAnswers, putQuiz } from '../access/mark2.js'
import { putEvent, putSignup } from '../access/events.js'
import { putNews, putPlan, putSermon } from '../access/news.js'
import { putPrayer } from '../access/prayers.js'
import { putWeeks } from '../access/weeks.js'
import { giveParts, putService } from '../access/worship.js'
import { as, id, ok, sql, world } from '../access/world.js'
import { bibleLink } from '../../src/lib/bible.js'
import { videoLink } from '../../src/lib/video.js'
import { dayBefore, inputDate } from '../../src/lib/dates.js'
import { verses } from '../../src/text/verses.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

vi.mock('../../src/lib/supabase.js', () => ({}))
vi.mock('../../src/lib/app.jsx', () => ({}))
vi.mock('../../src/lib/useLoad.js', () => ({}))
const { verseFor, verseNamed } = await import('../../src/lib/verse.js')

const { Lantern, Cedar } = world.cells
const chinese = { locale: 'zh-CN' }
const were = await sql('select key, is_on from feature_switches')
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const TABLES = ['announcements', 'sermons', 'reading_plans', 'quizzes', 'events', 'cell_meetings', 'prayer_requests', 'worship_services']
const kept = {}
for (const table of TABLES) kept[table] = (await sql(`select id from ${table}`)).map((r) => r.id)
const parts = await sql('select person_id, part from worship_parts')
const verseKeeps = await sql('select person_id, verse, kept_at from verse_keeps')
async function clear() {
  await sql('delete from sermon_notes where sermon_id <> all($1)', [kept.sermons])
  for (const table of TABLES) await sql(`delete from ${table} where id <> all($1)`, [kept[table]])
  await sql('delete from verse_keeps')
  await sql('delete from private.notices')
}
const gone = (page, text) => page.getByText(text).first().waitFor({ state: 'detached' })
// What a link that starts a WhatsApp message would say.
const message = async (link) => new URL(await link.getAttribute('href')).searchParams.get('text')

beforeAll(async () => {
  await switched(true, ...were.map((w) => w.key))
  for (const p_area of ['announcements', 'sermons']) await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area }))
})
beforeEach(clear)
afterEach(closePhones)
afterAll(async () => {
  await clear()
  for (const k of verseKeeps) await sql('insert into verse_keeps (person_id, verse, kept_at) values ($1, $2, $3)', [k.person_id, k.verse, k.kept_at])
  await sql('delete from worship_parts')
  for (const p of parts) await sql('insert into worship_parts (person_id, part) values ($1, $2)', [p.person_id, p.part])
  for (const p_area of ['announcements', 'sermons']) await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area }))
  for (const { key, is_on } of were) await switched(is_on, key)
})

describe('the small pieces', () => {
  test('any link to a YouTube video becomes one short form, and nothing else does', () => {
    const ID = 'dQw4w9WgXc_'
    for (const link of [`https://youtu.be/${ID}?si=abc`, `https://www.youtube.com/watch?v=${ID}&t=42s`, `https://m.youtube.com/watch?app=desktop&v=${ID}`, `youtube.com/shorts/${ID}`, `https://music.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/live/${ID}?feature=share`, `https://www.youtube.com/embed/${ID}`, ` http://youtu.be/${ID} `]) expect(videoLink(link), link).toBe(`https://youtu.be/${ID}`)
    for (const link of ['', 'Amazing Grace', 'https://youtube.com/', 'https://youtube.com/@somebody', `https://youtube.com.evil.example/watch?v=${ID}`, `https://evil.example/watch?v=${ID}`, 'https://youtu.be/short', `javascript://youtu.be/${ID}`, `https://youtube.com/playlist?list=${ID}`]) expect(videoLink(link), link).toBeNull()
  })
  test('a passage opens in the Bible of the language chosen', () => {
    expect(bibleLink({ book: 'JHN', first: 3 }, 'en')).toBe('https://www.bible.com/bible/111/JHN.3')
    expect(bibleLink({ book: 'JHN', first: 3 }, 'zh-Hans')).toBe('https://www.bible.com/bible/41/JHN.3')
  })
  test('every verse has a name the database takes, and is found again by it', async () => {
    const places = verses.map(([book, place]) => `${book} ${place}`)
    expect(new Set(places).size).toBe(places.length)
    for (const place of places) expect(verseNamed(place, { verses })?.id, place).toBe(place)
    expect(verseNamed('PSA 999:1', { verses })).toBeNull()
  })
})

describe("earlier and saved verses", () => {
  test('a verse is saved, found again, shared and taken out', async () => {
    const page = await phone('joel', '/verse')
    const now = verseFor(inputDate(Date.now()), { verses })
    await press(page, 'Save')
    await stored('select verse from verse_keeps where person_id = $1', [id('joel')], [{ verse: now.id }])
    const said = await message(page.getByRole('link', { name: 'Share this verse on WhatsApp' }))
    for (const words of [now.en.text, now.en.ref, now['zh-Hans'].text, now['zh-Hans'].ref, app]) expect(said).toContain(words)
    await page.getByRole('link', { name: 'Earlier verses' }).click()
    const before = verseFor(dayBefore(inputDate(Date.now()), 1), { verses })
    await see(page, before.en.ref)
    await expect.poll(() => page.getByRole('article').count()).toBe(10)
    await press(page, 'Show more')
    await expect.poll(() => page.getByRole('article').count()).toBe(30)
    await page.getByRole('article', { name: before.en.ref }).first().getByRole('button', { name: 'Save', exact: true }).click()
    await stored('select count(*)::int n from verse_keeps where person_id = $1', [id('joel')], [{ n: 2 }])
    await page.getByRole('group', { name: 'Which verses' }).getByRole('button', { name: 'Saved' }).click()
    await expect.poll(() => page.getByRole('article').count()).toBe(2)
    await page.getByRole('article', { name: now.en.ref }).getByRole('button', { name: 'Saved' }).click()
    await expect.poll(() => page.getByRole('article').count()).toBe(1)
    await stored('select verse from verse_keeps where person_id = $1', [id('joel')], [{ verse: before.id }])
    const other = await phone('hannah', '/verse/earlier?saved=')
    await see(other, 'No saved verses yet')
  })
})

describe('past cell meetings', () => {
  test('show what was read and asked, in the language chosen, and never of another cell', async () => {
    const [, second, last] = await putWeeks(sql, Lantern, { [id('joel')]: '111' })
    await sql(`update cell_meetings set passage = 'Ruth 1', passage_zh = '路得记 1' where id = $1`, [second])
    await sql(`insert into study_questions (meeting_id, position, question, question_zh) values ($1, 2, 'And then?', ''), ($1, 1, 'Why did Ruth stay?', '路得为什么留下？')`, [second])
    await sql(`update cell_meetings set passage = 'Cancelled 1', cancelled_at = now() where id = $1`, [last])
    const [theirs] = await putWeeks(sql, Cedar, { [id('olive')]: '1' })
    await sql(`update cell_meetings set passage = 'Cedar only 1' where id = $1`, [theirs])
    const page = await phone('joel', '/cell')
    await page.getByRole('link', { name: 'Past meetings' }).click()
    await see(page, 'Ruth 1')
    expect(await page.getByRole('article').filter({ hasText: 'Ruth 1' }).getByRole('listitem').allTextContents()).toEqual(['Why did Ruth stay?', 'And then?'])
    expect(await page.getByText(/Cancelled 1|Cedar only 1/).count()).toBe(0)
    await page.goto(`${app}/cell/past?cell=${Cedar}`)
    await page.waitForURL('**/cell')
    await sql(`update profiles set language = 'zh-Hans' where id = $1`, [id('joel')])
    const zh = await phone('joel', '/cell/past', chinese)
    await see(zh, '路得记 1')
    await see(zh, '路得为什么留下？')
    await sql(`update profiles set language = 'en' where id = $1`, [id('joel')])
  })
})

describe('visitors who keep coming', () => {
  const visited = async (...names) => {
    const weeks = await putWeeks(sql, Lantern, { [id('joel')]: '1'.repeat(names.length) })
    for (const [i, visitors] of names.entries()) await sql('update attendance_lists set visitors = $2 where meeting_id = $1', [weeks[i], visitors])
  }
  test('a leader sends one an invite, and is told if they may have joined', async () => {
    await visited(['Ben', 'Once'], ['Ben', 'Hannah'], ['ben', 'Hannah'])
    const page = await phone('rachel', '/cell')
    await page.getByRole('link', { name: 'Regular visitors' }).click()
    const ben = page.getByRole('region', { name: 'ben' })
    await ben.getByText('Came 3 times').waitFor()
    expect(await page.getByText('Once').count()).toBe(0)
    await page.getByRole('region', { name: 'Hannah' }).getByText('Someone with this name is in the cell now').waitFor()
    const said = await message(ben.getByRole('link', { name: /Send invite/ }))
    expect(said).toMatch(/^Hi ben! It's been good having you at Lantern cell\./i)
    expect(said).toContain(world.codes.Lantern)
    expect(said).toContain(app)
  })
  test('members and other leaders cannot open it, and once it is off only developers can', async () => {
    await visited(['Ben'], ['Ben'])
    for (const who of ['joel', 'daniel']) {
      const page = await phone(who, `/cell/visitors?cell=${Lantern}`)
      await page.waitForURL('**/cell')
      expect(await page.getByText('Ben').count(), who).toBe(0)
    }
    await switched(false, 'visitor_invites')
    const leader = await phone('rachel', '/cell')
    await see(leader, 'For leaders')
    expect(await leader.getByText('Regular visitors').count()).toBe(0)
    const dev = await phone('gabriel', `/cell/visitors?cell=${Lantern}`)
    await see(dev, 'this is switched off for now')
    await see(dev, 'Ben')
    await switched(true, 'visitor_invites')
  })
})

describe('a fee not paid', () => {
  test('a camp leader reminds everyone once, and has a message for the rest', async () => {
    const camp = await putEvent(sql)
    for (const who of ['joel', 'hannah']) await putSignup(sql, camp, id(who))
    const page = await phone('esther', `/events/${camp}/people`)
    const link = page.getByRole('link', { name: 'WhatsApp' })
    const said = await message(link)
    for (const words of ['Glow Generation 2027', '180', `${app}/events/${camp}`]) expect(said).toContain(words)
    await press(page, 'Remind')
    await see(page, "2 people can't get notifications.")
    await expect.poll(() => page.getByRole('button', { name: 'Remind', exact: true }).isDisabled()).toBe(true)
    await page.reload()
    await see(page, 'Reminded today.')
    const dev = await phone('gabriel', '/console/changes')
    await see(dev, 'Reminded people who have not paid for Glow Generation 2027')
  })
  test('it is not offered when nobody owes anything', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'), { paid_at: new Date().toISOString() })
    const page = await phone('esther', `/events/${camp}/people`)
    await see(page, 'joel')
    expect(await page.getByText('Remind people').count()).toBe(0)
  })
})

describe('news on a prayer request', () => {
  const card = (page, words) => page.getByRole('article').filter({ hasText: words })
  test('whoever asked adds it, the cell reads it, and it can be taken back', async () => {
    await putPrayer(sql, id('joel'), Lantern, { body: 'My exams', anonymous: true })
    const page = await phone('joel', '/prayer')
    await press(page, 'Add news')
    await see(page, 'Whoever can see your request can read this: people in the cell you asked in, its leaders')
    await see(page, "Your name won't show, so leave out anything that shows it is you. Your cell leader and the developers can still find out who asked")
    await page.getByLabel('A few words').fill('The first one went well')
    await page.getByRole('dialog').getByRole('button', { name: 'Add news' }).click()
    await card(page, 'My exams').getByText('The first one went well').waitFor()
    const friend = await phone('hannah', '/prayer')
    await card(friend, 'My exams').getByText('The first one went well').waitFor()
    expect(await friend.getByText('joel').count()).toBe(0)
    expect(await friend.getByRole('button', { name: /Take it down|Add news/ }).count()).toBe(0)
    await page.getByRole('button', { name: 'Take it down: The first one went well' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Take it down' }).click()
    await gone(page, 'The first one went well')
    await stored('select count(*)::int n from prayer_updates where words = $1', ['The first one went well'], [{ n: 0 }])
  })
  test('news whose answer was lost is stored once, and never in wording that was changed', async () => {
    await putPrayer(sql, id('joel'), Lantern, { body: 'My exams' })
    const page = await phone('joel', '/prayer')
    await press(page, 'Add news')
    await page.getByLabel('A few words').fill('First try')
    await page.route('**/rest/v1/prayer_updates*', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    const add = page.getByRole('dialog').getByRole('button', { name: 'Add news' })
    await add.click()
    await page.getByRole('alert').waitFor()
    await page.getByLabel('A few words').fill('Second try')
    await add.click()
    await card(page, 'My exams').getByText('Second try').waitFor()
    await stored('select words from prayer_updates u join prayer_requests r on r.id = request_id where r.person_id = $1', [id('joel')], [{ words: 'Second try' }])
    page.problems.length = 0
  })
  test('switched off, nobody but developers has it, and news already there does not show', async () => {
    const mine = await putPrayer(sql, id('joel'), Lantern, { body: 'My exams' })
    await sql(`insert into prayer_updates (request_id, words) values ($1, 'Going well')`, [mine])
    await switched(false, 'prayer_updates')
    const page = await phone('joel', '/prayer')
    await see(page, 'My exams')
    expect(await page.getByText(/Going well|Add news/).count()).toBe(0)
    await switched(true, 'prayer_updates')
  })
})

describe('quiz scores over time', () => {
  test('show once two are finished, and a tap tells which quiz it was', async () => {
    const first = await putQuiz(sql, { chapter: 4, days: -20 })
    await putAnswers(sql, id('joel'), first, 3)
    const page = await phone('joel', '/quiz')
    await see(page, 'Earlier quizzes')
    expect(await page.getByText('Your scores').count()).toBe(0)
    await putAnswers(sql, id('joel'), await putQuiz(sql, { chapter: 5, days: -10 }), 1)
    await page.reload()
    const [low, high] = (await sql(`select count(*) filter (where a.picked = k.right_option)::int n from quiz_answers a join quiz_questions q on q.id = a.question_id join quiz_keys k on k.question_id = q.id join quizzes z on z.id = q.quiz_id
      where a.person_id = $1 and z.chapter in (4, 5) group by z.chapter order by z.chapter`, [id('joel')])).map((r) => r.n)
    await page.getByRole('img', { name: `Your scores, oldest first: ${low}, ${high}` }).waitFor()
    const chart = page.getByRole('region', { name: 'Your scores' })
    await chart.getByText('Mark 5').waitFor()
    const box = await chart.locator('.columns').boundingBox()
    await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2)
    await chart.getByText('Mark 4').waitFor()
    await chart.getByText(`You got ${low} out of 10`).waitFor()
  })
})

describe('sermons', () => {
  test('are found by title, speaker and your own notes, and by whether you wrote any', async () => {
    const rock = await putSermon(sql, { title: 'Built on the rock', title_zh: '磐石' })
    await putSermon(sql, { title: 'Salt and light', speaker: 'Aunty Grace', ago: 7 })
    await sql('insert into sermon_notes (person_id, sermon_id, body) values ($1, $2, $3), ($4, $2, $5)', [id('joel'), rock, 'Dig DEEP first', id('hannah'), 'A secret of hannah'])
    const page = await phone('joel', '/sermons')
    const find = page.getByLabel('Search sermons and your notes')
    const shown = async (...titles) => { await expect.poll(() => page.locator('.sermon-line strong').allTextContents()).toEqual(titles) }
    await shown('Built on the rock', 'Salt and light')
    await find.fill('grace')
    await shown('Salt and light')
    await find.fill('deep')
    await shown('Built on the rock')
    await see(page, 'Found in your notes')
    await find.fill('磐石')
    await shown('Built on the rock')
    await find.fill('secret')
    await see(page, 'Nothing matches that.')
    await find.fill('')
    await press(page, 'With my notes')
    await shown('Built on the rock')
  })
  test('a search looks in the outline too, and says so when it could not look everywhere', async () => {
    await putSermon(sql, { title: 'Salt and light', outline: 'The cost of forgiveness' })
    await putSermon(sql, { title: 'Built on the rock', ago: 7 })
    const page = await phone('joel', '/sermons')
    const find = page.getByLabel('Search sermons and your notes')
    await page.route('**/rest/v1/sermon_notes?select=sermon_id%2Cbody*', (route) => route.abort())
    await find.fill('forgiveness')
    await page.getByRole('button', { name: 'Try again' }).waitFor()
    expect(await page.getByText('Nothing matches that.').count()).toBe(0)
    page.problems.length = 0
    await page.unroute('**/rest/v1/sermon_notes?select=sermon_id%2Cbody*')
    await press(page, 'Try again')
    await expect.poll(() => page.locator('.sermon-line strong').allTextContents()).toEqual(['Salt and light'])
    expect(await page.getByText('Found in your notes').count()).toBe(0)
  })
  test('carry a link to the recording, which has to be a safe one', async () => {
    const sermon = await putSermon(sql)
    const page = await phone('esther', `/sermons/${sermon}/edit`)
    const link = page.getByLabel('Link to the recording')
    await link.fill('javascript:alert(1)')
    await press(page, 'Save')
    await see(page, 'Use a web address that starts with https://')
    await link.fill('www.youtube.com/watch?v=abcdefghijk')
    await press(page, 'Save')
    await stored('select recording from sermons where id = $1', [sermon], [{ recording: 'https://www.youtube.com/watch?v=abcdefghijk' }])
    const member = await phone('joel', `/sermons/${sermon}`)
    const watch = member.getByRole('link', { name: 'Watch or listen' })
    expect(await watch.getAttribute('href')).toBe('https://www.youtube.com/watch?v=abcdefghijk')
    expect(await watch.getAttribute('rel')).toContain('noopener')
    await see(member, 'Opens youtube.com')
  })
})

describe('the reading plan', () => {
  test('each passage opens in the Bible', async () => {
    await putPlan(sql, Lantern, { ago: 1 })
    const page = await phone('joel', '/plan')
    expect(await page.getByRole('link', { name: 'Open in the Bible app, John 2' }).getAttribute('href')).toBe('https://www.bible.com/bible/111/JHN.2')
    expect(await page.getByRole('link', { name: 'John 1', exact: true }).getAttribute('href')).toBe('https://www.bible.com/bible/111/JHN.1')
  })
})

describe('worship', () => {
  test('a song carries a video from the form to the service, and to the next time it is sung', async () => {
    const old = await putService(sql, { days: 3, songs: [['Here I Am', '奇异恩典', 'G']] })
    const next = await putService(sql, { days: 10 })
    const page = await phone('esther', `/worship/${old.id}/songs`)
    await page.getByLabel('YouTube link').fill('https://vimeo.com/123')
    await press(page, 'Save')
    await see(page, 'Song 1: that is not a link to a YouTube video.')
    await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=abcdefghijk&t=3')
    await press(page, 'Save')
    await stored('select video from worship_songs where service_id = $1', [old.id], [{ video: 'https://youtu.be/abcdefghijk' }])
    await page.goto(`${app}/worship/${old.id}/songs`)
    await page.getByLabel('Key').selectOption('D')
    await press(page, 'Save')
    await stored('select video, song_key from worship_songs where service_id = $1', [old.id], [{ video: 'https://youtu.be/abcdefghijk', song_key: 'D' }])
    await page.goto(`${app}/worship/${next.id}/songs`)
    await page.getByLabel('Title', { exact: true }).fill('Here I Am')
    await expect.poll(() => page.getByLabel('YouTube link').inputValue()).toBe('https://youtu.be/abcdefghijk')
    const member = await phone('joel', `/worship/${old.id}`)
    expect(await member.getByRole('link', { name: 'Watch Here I Am on YouTube' }).getAttribute('href')).toBe('https://youtu.be/abcdefghijk')
  })
  test('the roster says how often each person served, the least first', async () => {
    await sql('delete from worship_parts')
    for (const who of ['joel', 'hannah', 'ivy']) await giveParts(sql, id(who), ['vocals'])
    for (const [days, who, coming] of [[-5, 'hannah', true], [-12, 'hannah', null], [-19, 'joel', true], [-26, 'joel', false], [-60, 'ivy', true]]) await putService(sql, { days, roster: { vocals: [id(who), coming] } })
    const service = await putService(sql, { days: 4 })
    const page = await phone('esther', `/worship/${service.id}/roster`)
    const vocals = page.getByLabel('Vocals', { exact: true })
    await vocals.waitFor()
    expect((await vocals.locator('option').allTextContents()).slice(1, 4)).toEqual(['ivy (not in 6 weeks)', 'joel (once in 6 weeks)', 'hannah (2 times in 6 weeks)'])
    await see(page, 'ivy is free that day')
    await vocals.selectOption(id('hannah'))
    await see(page, '2 times in 6 weeks')
    expect(await vocals.locator('option:checked').textContent()).toBe('hannah')
    await page.goto(`${app}/worship/team`)
    await see(page, 'On the roster 2 times in the last 6 weeks')
    await see(page, 'Not on the roster in the last 6 weeks')
  })
})

describe('announcements', () => {
  const picture = { name: 'poster.png', mimeType: 'image/png', buffer: readFileSync('public/logo-512.png') }
  const files = (news) => sql(`select name from storage.objects where bucket_id = 'news-pictures' and name like $1`, [`${news}/%`])
  test('carry a picture and a pin, and taking one down takes its picture too', async () => {
    await putNews(sql, id('gabriel'), null, { title: 'Newer one' })
    const page = await phone('esther', '/news/new')
    await page.getByLabel('Title', { exact: true }).fill('Camp is open')
    await page.getByLabel('What do you want to say?', { exact: true }).fill('Sign up now.')
    await page.locator('input[type=file]').setInputFiles(picture)
    await page.getByRole('img', { name: 'The picture you chose' }).waitFor()
    await page.getByLabel('Pin it to the top').check()
    await press(page, 'Post it')
    await see(page, 'Camp is open')
    const [{ id: news, picture: name }] = await sql(`select id, picture from announcements where title = 'Camp is open'`)
    expect((await files(news)).map((f) => f.name)).toEqual([name])
    const member = await phone('joel', '/news')
    await member.getByRole('img', { name: 'Picture for Camp is open' }).waitFor()
    expect(await member.getByRole('article').first().textContent()).toContain('Pinned')
    await page.goto(`${app}/news/${news}/edit`)
    await page.locator('input[type=file]').setInputFiles(picture)
    await page.getByRole('img', { name: 'The picture you chose' }).waitFor()
    await press(page, 'Save')
    await expect.poll(async () => { const now = await files(news); return now.length === 1 && now[0].name !== name }).toBe(true)
    await page.getByRole('article').filter({ hasText: 'Camp is open' }).getByRole('button', { name: 'Take it down' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Take it down' }).click()
    await expect.poll(async () => (await files(news)).length).toBe(0)
    await stored('select count(*)::int n from announcements where id = $1', [news], [{ n: 0 }])
  })
  const choose = async (page) => { await page.locator('input[type=file]').setInputFiles(picture); await page.getByRole('img', { name: 'The picture you chose' }).waitFor() }
  const storedPicture = async (news) => (await sql('select picture from announcements where id = $1', [news]))[0].picture
  test('another change saved meanwhile keeps the picture a second leader has just chosen', async () => {
    const news = await putNews(sql, id('esther'), null, { title: 'Camp is open' })
    const first = await phone('esther', `/news/${news}/edit`)
    await choose(first); await press(first, 'Save')
    await expect.poll(() => storedPicture(news)).toMatch(/jpg$/)
    const late = await phone('gabriel', `/news/${news}/edit`)
    await late.getByLabel('Title', { exact: true }).fill('Camp is open now')
    const old = await storedPicture(news)
    await first.goto(`${app}/news/${news}/edit`)
    await first.getByLabel('Title', { exact: true }).waitFor()
    await choose(first); await press(first, 'Save')
    await expect.poll(() => storedPicture(news)).not.toBe(old)
    await press(late, 'Save')
    await stored('select title from announcements where id = $1', [news], [{ title: 'Camp is open now' }])
    await expect.poll(async () => (await files(news)).map((f) => f.name)).toEqual([await storedPicture(news)])
  })
  test('a picture taken out after a lost answer is out, and a take-down that stops halfway leaves no broken picture', async () => {
    const news = await putNews(sql, id('esther'), null, { title: 'Camp is open' })
    const page = await phone('esther', `/news/${news}/edit`)
    await page.getByLabel('Title', { exact: true }).waitFor()
    const lose = (method, stop) => { let once = true; return page.route('**/rest/v1/announcements*', async (route) => { if (!once || route.request().method() !== method) return route.fallback(); once = false; if (!stop) await route.fetch(); await route.abort() }) }
    await choose(page)
    await lose('PATCH')
    await press(page, 'Save')
    await page.getByRole('alert').waitFor()
    expect(await storedPicture(news)).toMatch(/jpg$/)
    page.problems.length = 0
    // A file nothing uses any more, as a lost answer can leave behind. It goes with the announcement.
    await ok(as('esther').storage.from('news-pictures').upload(`${news}/${crypto.randomUUID()}.jpg`, new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }))
    await press(page, 'Take out')
    await press(page, 'Save')
    await expect.poll(() => storedPicture(news)).toBeNull()
    await expect.poll(async () => (await files(news)).length).toBe(1)
    await page.goto(`${app}/news/${news}/edit`)
    await page.getByLabel('Title', { exact: true }).waitFor()
    await choose(page); await press(page, 'Save')
    await page.getByRole('img', { name: 'Picture for Camp is open' }).waitFor()
    await lose('DELETE', true)
    await page.getByRole('button', { name: 'Take it down: Camp is open' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Take it down' }).click()
    await page.getByRole('alert').waitFor()
    await stored('select picture from announcements where id = $1', [news], [{ picture: null }])
    page.problems.length = 0
    await page.getByRole('dialog').getByRole('button', { name: 'Take it down' }).click()
    await stored('select count(*)::int n from announcements where id = $1', [news], [{ n: 0 }])
    expect(await files(news)).toEqual([])
  })
})

describe('the two parts that start switched off', () => {
  test('a developer reads what each does before switching it on', async () => {
    const page = await phone('gabriel', '/console/features', { viewport: { width: 1200, height: 900 } })
    await page.getByRole('switch', { name: 'News on prayer requests' }).waitFor()
    await page.getByRole('switch', { name: 'Regular visitors' }).waitFor()
    await see(page, 'whoever asked for prayer can add a few words')
    await see(page, "see visitors' names together in one list")
  })
})
