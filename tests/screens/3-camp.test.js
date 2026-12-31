// Places and the waiting list, medical details and the album, in the real app. Runs after 2-app.
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { makeAdult, makeTeen, putEvent, putMedical, putSignup } from '../access/events.js'
import { as, id, ok, sql } from '../access/world.js'
import { app, closePhones, phone, press, see, stored } from './browser.js'

const KEYS = ['events_and_camp', 'camp_medical', 'camp_album']
const switched = (on, keys = KEYS) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const before = (await sql('select id from events')).map((e) => e.id)
const clear = () => sql('delete from events where id <> all($1)', [before])
const picture = (name = 'camp.png') => ({ name, mimeType: 'image/png', buffer: readFileSync('public/apple-touch-icon.png') })
const store = (who) => as(who).storage.from('camp-photos')
const putPhoto = async (event) => {
  const photo = crypto.randomUUID()
  await ok(store('esther').upload(`${event}/${photo}.jpg`, new Blob([readFileSync('public/apple-touch-icon.png')], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }))
  await ok(as('esther').rpc('add_camp_photo', { p_event: event, p_photo: photo }))
  return photo
}
const noFiles = async () => {
  await sql('delete from camp_photos where event_id <> all($1)', [before])
  for (const { event } of await sql(`select distinct split_part(name, '/', 1) as event from storage.objects where bucket_id = 'camp-photos'`)) {
    await store('gabriel').remove((await ok(store('gabriel').list(event))).map((f) => `${event}/${f.name}`))
  }
}
const inDialog = (page, name) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()

beforeAll(async () => { await switched(true); await makeTeen(sql, id('ivy')) })
beforeEach(clear)
afterEach(async () => { await noFiles(); await closePhones() })
afterAll(async () => { await clear(); await makeAdult(sql, id('ivy')); await switched(false) })

describe('Places and the waiting list', () => {
  test('a leader sets the places, and someone joins the line, moves up and sees it', async () => {
    const camp = await putEvent(sql, { fee_sen: null })
    await putSignup(sql, camp, id('hannah'))
    const leader = await phone('esther', `/events/${camp}/edit`)
    await leader.getByLabel('Number of places').fill('two')
    await press(leader, 'Save')
    await see(leader, 'Enter the places as a whole number')
    await leader.getByLabel('Number of places').fill('1')
    await press(leader, 'Save')
    await leader.getByRole('link', { name: /Change this event/ }).waitFor()
    await stored('select places from events where id = $1', [camp], [{ places: 1 }])

    const page = await phone('joel')
    await page.getByRole('link', { name: /Glow Generation 2027 Full. Join the waiting list/ }).click()
    await press(page, 'Join the waiting list')
    await see(page, 'Until then you have nothing to pay')
    expect(await page.getByText('your parent is not asked').count()).toBe(0) // he is an adult
    await inDialog(page, 'Join the waiting list')
    await see(page, "You're on the waiting list")
    await see(page, '1st in line')
    // Nothing else is asked yet.
    for (const text of ['Medical details', 'Photos of you', 'Your sign-up']) expect(await page.getByText(text).count(), text).toBe(0)
    await putSignup(sql, camp, id('rachel'))

    await leader.goto(`${app}/events/${camp}/people`)
    await see(leader, 'All places are taken (1)')
    await leader.getByRole('button', { name: /rachel 2nd in line/ }).click()
    await press(leader, 'Put first in line')
    await see(leader, 'First in line. They get the next free place.')
    await press(leader, 'Close')
    await leader.getByRole('button', { name: /joel 2nd in line/ }).waitFor()
    await leader.goto(`${app}/events/${camp}/edit`)
    await leader.getByLabel('Number of places').fill('3')
    await press(leader, 'Save')
    await leader.getByRole('link', { name: /Sign-ups 3 people signed up/ }).waitFor()
    await page.goto(app)
    await page.getByRole('link', { name: /Glow Generation 2027/ }).click()
    await see(page, 'One came free, and you were next in line.')
    await see(page, 'Place confirmed')
    // The log says it happened by itself.
    const dev = await phone('gabriel', '/console/changes')
    await see(dev, 'joel got a place from the waiting list, Glow Generation 2027')
    await see(dev, 'Automatic')
  })

  test('fewer places than people warns that nobody loses theirs, and a camp that has begun gives none', async () => {
    const camp = await putEvent(sql, { places: 2 })
    await putSignup(sql, camp, id('hannah')); await putSignup(sql, camp, id('joel'))
    const leader = await phone('esther', `/events/${camp}/edit`)
    await leader.getByLabel('Number of places').fill('1')
    await see(leader, '2 people have a place already. Nobody loses theirs.')
    const teen = await phone('ivy', `/events/${camp}`)
    await see(teen, 'and your parent is not asked')
    const begun = await putEvent(sql, { places: 1, days: -1 })
    await putSignup(sql, begun, id('hannah')); await putSignup(sql, begun, id('rachel'))
    const waited = await phone('rachel', `/events/${begun}`)
    await see(waited, 'No place came free this time')
    await waited.goto(`${app}/events`)
    await see(waited, 'No place came free this time')
    expect(await waited.getByText('1st in line').count()).toBe(0)
  })

  test('giving up a place in a full camp says that it may not come back', async () => {
    const camp = await putEvent(sql, { places: 1, fee_sen: null })
    await putSignup(sql, camp, id('hannah')); await putSignup(sql, camp, id('joel'))
    const page = await phone('hannah', `/events/${camp}`)
    await press(page, 'Change my form')
    await press(page, 'Take back my sign-up')
    await see(page, 'This event is full, so if you sign up again you may be last in line.')
    const leader = await phone('esther', `/events/${camp}/people`)
    await leader.getByRole('button', { name: /hannah/ }).click()
    await press(leader, 'Take off the list')
    await see(leader, 'if they sign up again they may be last in line')
    await sql('update events set places = 5 where id = $1', [camp])
    await page.reload()
    await press(page, 'Change my form')
    await press(page, 'Take back my sign-up')
    await see(page, 'You can sign up again until it closes.')
  })
})

test('someone paused is passed over in line, and the leader is told so', async () => {
  const camp = await putEvent(sql, { places: 1 })
  for (const who of ['joel', 'hannah', 'rachel']) await putSignup(sql, camp, id(who))
  await sql(`update profiles set status = 'paused' where id = $1`, [id('hannah')])
  try {
    const leader = await phone('esther', `/events/${camp}/people`)
    await leader.getByRole('button', { name: /hannah.*Paused/ }).click()
    await see(leader, 'Paused, so they are passed over for now.')
    expect(await leader.getByText('First in line').count()).toBe(0)
    await press(leader, 'Close')
    await leader.getByRole('button', { name: /rachel 1st in line/ }).click()
    await see(leader, 'First in line. They get the next free place.')
    await see(await phone('rachel', `/events/${camp}`), '1st in line')
  } finally { await sql(`update profiles set status = 'active' where id = $1`, [id('hannah')]) }
})

describe('Medical details', () => {
  test('a teen fills them in, a leader opens them, and that is logged', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('ivy'))
    const teen = await phone('ivy', `/events/${camp}`)
    await teen.getByRole('link', { name: /Medical details Not filled in yet/ }).click()
    await see(teen, 'together with your parent or guardian')
    await press(teen, 'Save')
    await see(teen, 'Write what the leaders should know')
    await teen.getByLabel('Conditions and allergies').fill('Asthma')
    await teen.getByLabel('Who to call in an emergency').fill('Mrs Tan')
    await teen.getByLabel('Who they are to you').fill('Mother')
    await teen.getByLabel('Their phone number').fill('12')
    // Half filled in, it asks before it is thrown away.
    await teen.getByRole('link', { name: 'Back' }).click()
    await teen.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await press(teen, 'Save')
    await see(teen, "doesn't look like a phone number")
    teen.problems.length = 0
    await teen.getByLabel('Their phone number').fill('012-555 6666')
    await press(teen, 'Save')
    await teen.getByRole('link', { name: /Medical details Filled in on/ }).waitFor()

    const leader = await phone('esther', `/events/${camp}/people`)
    await leader.getByRole('button', { name: /ivy.*Has details/ }).click()
    expect(await leader.getByText('Asthma').count()).toBe(0)
    await press(leader, 'Open medical details')
    await see(leader, 'Asthma')
    await see(leader, '+60125556666')
    const dev = await phone('gabriel', '/console/changes')
    await see(dev, "Opened ivy's medical details, Glow Generation 2027")
    expect(await dev.getByText('Asthma').count()).toBe(0)

    // Nothing to tell wipes what was there, and clearing removes it all.
    await teen.getByRole('link', { name: /Medical details/ }).click()
    await teen.getByLabel(/Nothing to tell/).check()
    await press(teen, 'Save')
    await stored('select nothing, conditions from camp_medical where event_id = $1', [camp], [{ nothing: true, conditions: '' }])
    await teen.getByRole('link', { name: /Medical details/ }).click()
    await press(teen, 'Clear my medical details')
    await inDialog(teen, 'Clear my medical details')
    await teen.getByRole('link', { name: /Medical details Not filled in yet/ }).waitFor()
    await stored('select 1 from camp_medical where event_id = $1', [camp], [])
  })

  test('the list of who to call opens on a tap while the camp is on, and is logged once', async () => {
    const camp = await putEvent(sql, { days: -1 })
    await putSignup(sql, camp, id('joel')); await putSignup(sql, camp, id('hannah')); await putMedical(sql, camp, id('joel'))
    const looks = () => sql(`select 1 from activity_log where action = 'camp_contacts_seen' and details->>'event_id' = $1`, [camp])
    const page = await phone('esther', `/events/${camp}`)
    await page.getByRole('link', { name: /Emergency contacts/ }).click()
    await see(page, 'The app keeps a record that you opened it')
    expect(await looks()).toHaveLength(0)
    await press(page, 'Show the list')
    await see(page, 'Asthma')
    await see(page, 'Mrs Tan (Mother)')
    await see(page, 'Not filled in')
    await page.getByRole('button', { name: 'Print' }).waitFor()
    expect(await looks()).toHaveLength(1)
    // Not for anyone else, and not before the camp.
    const member = await phone('rachel', `/events/${camp}/contacts`)
    await see(member, 'Your week')
    const later = await putEvent(sql)
    await page.goto(`${app}/events/${later}/contacts`)
    await see(page, 'This list opens on the day the camp starts')
  })

  test('someone who wrote only medicines is never listed as having nothing', async () => {
    const camp = await putEvent(sql, { days: -1 })
    for (const who of ['joel', 'hannah', 'rachel']) { await putSignup(sql, camp, id(who)); await putMedical(sql, camp, id(who), who === 'rachel' ? '' : 'Asthma') }
    await sql(`update camp_medical set conditions = '', medicines = 'Insulin' where event_id = $1 and person_id = $2`, [camp, id('joel')])
    await sql(`update camp_medical set medicines = 'Inhaler' where event_id = $1 and person_id = $2`, [camp, id('hannah')])
    const page = await phone('esther', `/events/${camp}/contacts`)
    await press(page, 'Show the list')
    const card = (name) => page.locator('section.card', { has: page.getByRole('heading', { name }) })
    await card('joel').getByText('Nothing written here').waitFor()
    await card('joel').getByText('Takes medicines. To see which, open their medical details under Sign-ups.').waitFor()
    await card('hannah').getByText('Asthma').waitFor()
    await card('hannah').getByText('Takes medicines').waitFor()
    await card('rachel').getByText('Nothing to tell').waitFor()
    expect(await card('rachel').getByText('Takes medicines').count()).toBe(0)
    for (const text of ['Insulin', 'Inhaler']) expect(await page.getByText(text).count()).toBe(0)
    expect(await page.getByText('None', { exact: true }).count()).toBe(0)
  })

  test('a leader is warned before a camp becomes something else and the details go', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'))
    const page = await phone('esther', `/events/${camp}/edit`)
    await page.getByLabel('What is it?').selectOption('event')
    expect(await page.getByText('Medical details are only for camps').count()).toBe(0)
    await putMedical(sql, camp, id('joel'))
    await page.getByLabel('What is it?').selectOption('camp')
    await page.reload()
    await page.getByLabel('What is it?').selectOption('event')
    await see(page, 'the ones people have filled in are deleted')
    // Also when the app could not find out whether there are any.
    await page.route('**/rpc/camp_medical_states*', (route) => route.abort())
    await page.reload()
    await page.getByLabel('What is it?').selectOption('event')
    await see(page, 'the ones people have filled in are deleted')
    page.problems.length = 0
    await press(page, 'Save')
    await stored('select 1 from camp_medical where event_id = $1', [camp], [])
  })

  test('a parent is told, and answers about photos on its own', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('ivy')); await putMedical(sql, camp, id('ivy'))
    const link = async () => `/parent/event#${await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('ivy') }))}`
    const parent = await phone(null, await link())
    await see(parent, 'The app also asks ivy about conditions')
    expect(await parent.getByText('Asthma').count()).toBe(0)
    const photos = parent.getByLabel(/ivy can be in photos in the album/)
    expect(await photos.isChecked()).toBe(false)
    await photos.check()
    await parent.getByLabel('Your name').fill('Mrs Tan')
    await press(parent, 'Yes, they can go')
    await see(parent, 'Thank you')
    await stored('select parent_answer, photo_ok from event_signups where event_id = $1', [camp], [{ parent_answer: true, photo_ok: true }])
    await see(await phone('ivy', `/events/${camp}`), 'Your parent said yes to photos of you in the album.')
    // A leader takes it back when the parent asks.
    const leader = await phone('esther', `/events/${camp}/people`)
    await leader.getByRole('button', { name: /ivy/ }).click()
    await press(leader, 'Take back the yes to photos')
    await see(leader, "Hasn't said yes yet")
    await stored('select photo_ok from event_signups where event_id = $1', [camp], [{ photo_ok: null }])
    // And asks again, about photos only.
    await leader.evaluate(() => { navigator.clipboard.writeText = async (text) => { window.copied = text } })
    await see(leader, 'Ask the parent about photos')
    await press(leader, 'Send to parent')
    await press(leader, 'Copy the message')
    const message = await leader.evaluate(() => window.copied)
    expect(message).toContain('Can ivy be in them?')
    const again = await phone(null, `/parent/event#${message.split('#').at(-1)}`)
    await see(again, 'Can ivy be in photos in the album for Glow Generation 2027?')
    await see(again, "You've already said yes to ivy going.")
    expect(await again.getByRole('button', { name: 'No, not this time' }).count()).toBe(0)
    await press(again, "Yes, that's fine")
    await see(again, "We've kept your answer")
    await stored('select parent_answer, parent_name, photo_ok from event_signups where event_id = $1', [camp], [{ parent_answer: true, parent_name: 'Mrs Tan', photo_ok: true }])
    await see(await phone('gabriel', '/console/changes'), "ivy's parent said yes to photos, Glow Generation 2027")
    await again.reload()
    await see(again, 'It may have been used')
  })
})

describe('The album', () => {
  test('a leader sees who to leave out, adds photos, and one is taken down and deleted', async () => {
    const camp = await putEvent(sql, { days: -1 })
    for (const who of ['joel', 'hannah', 'ivy']) await putSignup(sql, camp, id(who))
    const joel = await phone('joel', `/events/${camp}`)
    await press(joel, "Yes, that's fine")
    await joel.getByRole('button', { name: "Yes, that's fine", pressed: true }).waitFor()
    await stored('select photo_ok from event_signups where event_id = $1 and person_id = $2', [camp, id('joel')], [{ photo_ok: true }])

    const leader = await phone('esther', `/events/${camp}`)
    await leader.getByRole('link', { name: /Photos For the people who were there/ }).click()
    await press(leader, 'Add photos')
    const names = leader.getByRole('dialog').getByRole('listitem')
    await names.first().waitFor()
    expect(await names.allTextContents()).toEqual(['hannah', 'ivy'])
    await leader.locator('input[type=file]').setInputFiles([picture('1.png'), { name: 'notes.txt', mimeType: 'image/png', buffer: Buffer.from('no') }, picture('2.png')])
    await see(leader, "1 couldn't be opened as a picture")
    await press(leader, 'Close')
    await stored('select 1 as n from camp_photos where event_id = $1', [camp], [{ n: 1 }, { n: 1 }])
    const [file] = await sql(`select metadata->>'mimetype' as type from storage.objects where bucket_id = 'camp-photos' and name like $1 limit 1`, [`${camp}/%`])
    expect(file.type).toBe('image/jpeg')

    await joel.getByRole('link', { name: /Photos For/ }).click()
    await see(joel, "Please don't share these outside Glow Gen.")
    expect(await joel.getByRole('button', { name: 'Add photos' }).count()).toBe(0)
    await joel.getByRole('button', { name: 'Photo 1 of 2' }).click()
    const big = joel.getByRole('dialog').getByRole('img')
    await expect.poll(() => big.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0)
    await press(joel, 'Next')
    await joel.getByRole('img', { name: 'Photo 2 of 2' }).waitFor()
    expect(await joel.getByRole('button', { name: 'Delete this photo' }).count()).toBe(0)
    await press(joel, 'Take this down')
    await inDialog(joel, 'Take this down')
    await joel.getByRole('button', { name: 'Photo 1 of 1' }).waitFor()

    await leader.reload()
    await see(leader, 'Taken down')
    await leader.getByRole('button', { name: 'Photo 1 of 1' }).first().click()
    await press(leader, 'Delete this photo')
    await inDialog(leader, 'Delete this photo')
    await expect.poll(() => leader.getByText('Taken down').count()).toBe(0)
    await stored(`select count(*)::int as n from storage.objects where bucket_id = 'camp-photos' and name like $1`, [`${camp}/%`], [{ n: 1 }])
  })

  test('a dropped connection keeps the photos still to add, and adds each once', async () => {
    const camp = await putEvent(sql, { days: -1 })
    const page = await phone('esther', `/events/${camp}/album`)
    await press(page, 'Add photos')
    await page.getByRole('button', { name: 'Choose photos' }).waitFor()
    // The first is stored, but its answer never comes back.
    await page.route('**/rpc/add_camp_photo', async (route) => { await route.fetch(); await route.abort() }, { times: 1 })
    await page.locator('input[type=file]').setInputFiles([picture('1.png'), picture('2.png')])
    await press(page, 'Try the other 2 again')
    await page.getByRole('button', { name: 'Photo 2 of 2' }).waitFor()
    expect(await sql('select 1 from camp_photos where event_id = $1', [camp])).toHaveLength(2)
    page.problems.length = 0
  })

  test('closing while photos are still being added asks first', async () => {
    const camp = await putEvent(sql, { days: -1 })
    const page = await phone('esther', `/events/${camp}/album`)
    await press(page, 'Add photos')
    await page.getByRole('button', { name: 'Choose photos' }).waitFor()
    let go
    const wait = new Promise((done) => { go = done })
    await page.route('**/rpc/add_camp_photo', async (route) => { await wait; await route.continue() })
    const files = ['1.png', '2.png', '3.png'].map(picture)
    await page.locator('input[type=file]').setInputFiles(files)
    await see(page, 'Adding 1 of 3')
    for (const close of [() => press(page, 'Close'), () => page.keyboard.press('Escape')]) {
      await close()
      await see(page, 'Not added yet: 3.')
      await press(page, 'Close')
      await see(page, 'Adding 1 of 3')
    }
    // It goes on behind the question, and closes by itself once all are in.
    await press(page, 'Close')
    go()
    await page.getByRole('button', { name: 'Photo 3 of 3' }).waitFor()
    expect(await page.getByRole('dialog').count()).toBe(0)
    // Said yes to, it stops.
    await press(page, 'Add photos')
    await page.getByRole('button', { name: 'Choose photos' }).waitFor()
    await page.route('**/rpc/add_camp_photo', async (route) => { await new Promise((done) => setTimeout(done, 500)); await route.continue() })
    await page.locator('input[type=file]').setInputFiles(files)
    await see(page, 'Adding 1 of 3')
    await press(page, 'Close')
    await inDialog(page, 'Stop adding photos')
    await page.getByRole('button', { name: 'Photo 4 of 4' }).waitFor()
    await page.waitForTimeout(700)
    expect(await sql('select 1 from camp_photos where event_id = $1', [camp])).toHaveLength(4)
  })

  test('pictures that could not be opened say so, and are tried again', async () => {
    const camp = await putEvent(sql, { days: -1 })
    await putSignup(sql, camp, id('joel'))
    await putPhoto(camp); await putPhoto(camp)
    const page = await phone('joel', '/')
    await page.route('**/storage/v1/object/**', (route) => route.abort())
    await page.goto(`${app}/events/${camp}/album`)
    await see(page, "That didn't work")
    await page.unroute('**/storage/v1/object/**')
    await press(page, 'Try again')
    await expect.poll(() => page.locator('.album img').count()).toBe(2)
    await expect.poll(() => page.getByRole('button', { name: 'Try again' }).count()).toBe(0)
    page.problems.length = 0
  })

  test('only the pictures near the screen are kept, and one taken down is gone when the page is looked at again', async () => {
    const camp = await putEvent(sql, { days: -1 })
    await putSignup(sql, camp, id('joel'))
    const all = []
    for (let i = 0; i < 48; i++) all.push(await putPhoto(camp))
    const page = await phone('joel', `/events/${camp}/album`)
    const tile = (n) => page.getByRole('button', { name: `Photo ${n} of 48`, exact: true }).locator('img')
    await tile(1).waitFor()
    expect(await tile(1).evaluate((img) => [img.src.slice(0, 11), img.naturalWidth > 0])).toEqual(['data:image/', true])
    await press(page, 'Show more photos')
    expect(await page.locator('.album img').count()).toBeLessThan(40)
    await page.getByRole('button', { name: 'Photo 48 of 48' }).scrollIntoViewIfNeeded()
    await tile(48).waitFor()
    await expect.poll(() => tile(1).count()).toBe(0)
    await ok(as('esther').rpc('take_down_camp_photo', { p_photo: all[47] }))
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByRole('button', { name: 'Photo 47 of 47' }).waitFor()
    expect(await page.locator('.album button').count()).toBe(47)
  }, 40000)

  test('nobody else reaches it, and switched off nothing of these parts shows', async () => {
    const camp = await putEvent(sql, { days: -1 })
    await putSignup(sql, camp, id('joel')); await putPhoto(camp)
    const other = await phone('rachel', `/events/${camp}/album`)
    await other.getByRole('heading', { name: 'Glow Generation 2027' }).waitFor()
    expect(await other.getByText('For the people who were there').count()).toBe(0)
    await switched(false, ['camp_medical', 'camp_album'])
    try {
      const page = await phone('joel', `/events/${camp}`)
      await see(page, 'Your sign-up')
      for (const text of ['Medical details', 'Photos of you', 'For the people who were there']) expect(await page.getByText(text).count(), text).toBe(0)
      await page.goto(`${app}/events/${camp}/album`)
      await see(page, 'Your week')
    } finally { await switched(true) }
  })
})

test('it all fits a small phone, in either language, with nothing too small to tap', async () => {
  const long = 'Verylongwordwithoutanyspacesinit'
  const on = await putEvent(sql, { title: long, title_zh: long, days: -1, places: 1 })
  const ahead = await putEvent(sql, { places: 2 })
  for (const who of ['joel', 'hannah', 'ivy']) for (const event of [on, ahead]) await putSignup(sql, event, id(who))
  await sql('update event_signups set waiting_since = null where event_id = $1', [on])
  await putMedical(sql, on, id('joel'), long.repeat(8))
  await sql('update camp_medical set contact_name = $1, contact_relation = $2 where event_id = $3', [long.repeat(2), long, on])
  await putPhoto(on); await ok(as('joel').rpc('take_down_camp_photo', { p_photo: await putPhoto(on) }))
  await sql(`update profiles set name = $1 where id = $2`, [long, id('hannah')])
  try {
    for (const language of ['en', 'zh-Hans']) {
      // Their own choice, which wins over the phone's.
      await sql('update profiles set language = $1', [language])
      const small = { viewport: { width: 320, height: 640 } }
      const fits = async (page) => {
        await page.waitForLoadState('networkidle')
        const [wide, tiny] = await page.evaluate(() => [document.documentElement.scrollWidth,
          [...document.querySelectorAll('main button, main .button, main .line, dialog button, main input:not([type=checkbox]):not([type=file]), main textarea')].filter((e) => e.offsetParent && !e.matches('.link') && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 90))])
        expect(await page.evaluate(() => document.documentElement.lang)).toBe(language)
        expect(wide, page.url()).toBeLessThanOrEqual(320)
        expect(tiny, page.url()).toEqual([])
        expect(await page.locator('main').getByText(/[{}]/).count()).toBe(0)
      }
      const joel = await phone('joel', `/events/${on}`, small)
      await joel.locator('.sheet h2').first().waitFor(); await fits(joel)
      for (const path of ['medical', 'album']) { await joel.goto(`${app}/events/${on}/${path}`); await joel.locator('main button').first().waitFor(); await fits(joel) }
      const ivy = await phone('ivy', `/events/${ahead}`, small)
      await ivy.locator('.sheet .card').first().waitFor(); await fits(ivy)
      await sql('update event_signups set parent_answer = true, parent_answered_at = now() where event_id = $1 and person_id = $2', [ahead, id('ivy')])
      const parent = await phone(null, `/parent/event#${await ok(as('esther').rpc('create_photo_link', { p_event: ahead, p_person: id('ivy') }))}`, { ...small, locale: language === 'en' ? 'en-GB' : 'zh-CN' })
      await parent.locator('main button').nth(1).waitFor(); await fits(parent)
      const leader = await phone('esther', `/events/${on}/contacts`, small)
      await leader.locator('main .button.main').click()
      await leader.getByText('Mother').or(leader.getByText(long).first()).first().waitFor(); await fits(leader)
      await leader.goto(`${app}/events/${on}/album`)
      await leader.locator('main .button.main').click()
      await leader.locator('dialog .names li').first().waitFor(); await fits(leader)
      for (const event of [on, ahead]) {
        await leader.goto(`${app}/events/${event}/people`)
        await leader.locator('.person-line').last().click(); await leader.locator('dialog .facts').waitFor(); await fits(leader)
      }
      await closePhones()
    }
  } finally { await sql(`update profiles set language = 'en'`); await sql(`update profiles set name = 'hannah' where id = $1`, [id('hannah')]) }
}, 40000)
