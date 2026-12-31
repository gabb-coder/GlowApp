// Events and camp: only camp leaders plan and check, and people sign up only themselves, whatever their age.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { makeAdult, makeTeen, putEvent, putSignup } from './events.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel and Daniel lead cells. Esther leads camp. Olive is the teen here.
const NOT_CAMP = [...LOCKED_OUT, 'joel', 'olive', 'rachel', 'daniel']
const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'events_and_camp'`, [on])
const days = (n) => new Date(Date.now() + n * 864e5).toISOString()
const signup = async (event, who) => (await sql('select * from event_signups where event_id = $1 and person_id = $2', [event, id(who)]))[0]
const theEvent = async (event) => (await sql('select * from events where id = $1', [event]))[0]
const titles = async (who) => (await rows(who, 'events')).filter((e) => !before.includes(e.id)).map((e) => e.title).sort()
const signUp = (who, event, more = {}) => as(who).from('event_signups').insert({ event_id: event, ...more })
const people = (who, event) => ok(as(who).rpc('event_people', { p_event: event }))
const check = (who, event, person, p_receipt, p_answer) => as(who).rpc('check_payment', { p_event: event, p_person: id(person), p_receipt, p_answer })
const store = (who) => as(who).storage.from('receipts')
const pdf = (text = '%PDF-1.4') => new Blob([text], { type: 'application/pdf' })
const upload = (who, name) => store(who).upload(name, pdf(), { contentType: 'application/pdf' })
const receiptOf = (who) => `${id(who)}/${crypto.randomUUID()}.pdf`
const sendReceipt = (who, event, p_file) => as(who).rpc('send_receipt', { p_event: event, p_file })
// Only what was logged about one person, newest first.
const logged = (person, limit) => sql('select action, actor_id, details from activity_log where person_id = $1 order by id desc limit $2', [id(person), limit])
const NEW = () => ({ is_camp: false, title: 'Games night', starts_at: days(9), ends_at: days(9.2), venue: 'Church hall' })
// Refused, or no rows touched, and nothing stored has changed.
async function expectNoChange(call, look) {
  const was = await look()
  expect((await call.select()).data ?? []).toEqual([])
  expect(await look()).toEqual(was)
}

const before = (await sql('select id from events')).map((e) => e.id)
const clear = async () => { await sql('delete from events where id <> all($1)', [before]) }
// Files can only go through the storage service, not by deleting rows.
const noFiles = async () => {
  await sql('update event_signups set receipt = null where event_id <> all($1)', [before])
  for (const who of ['joel', 'olive', 'esther']) await store('gabriel').remove(((await store('gabriel').list(id(who))).data ?? []).map((f) => `${id(who)}/${f.name}`))
}
let camp, draft, cancelled
beforeAll(async () => { await switched(true); await makeTeen(sql, id('olive')) })
beforeEach(async () => {
  await clear()
  camp = await putEvent(sql)
  draft = await putEvent(sql, { title: 'Draft', open: false })
  cancelled = await putEvent(sql, { title: 'Cancelled', cancelled: true })
  await putSignup(sql, camp, id('joel'), { food: 'No peanuts' })
  await putSignup(sql, cancelled, id('joel'))
})
afterAll(async () => { await clear(); await makeAdult(sql, id('olive')); await switched(false) })

describe('reading', () => {
  test('nobody without an open account sees anything', async () => {
    for (const who of ['sam', 'pat']) await putSignup(sql, camp, id(who))
    for (const who of LOCKED_OUT) {
      for (const table of ['events', 'event_signups']) expect(await rows(who, table), `${who} ${table}`).toEqual([])
      if (who !== 'nobody') expect(await people(who, camp)).toEqual([])
    }
  })
  test('members see what is open, and a cancelled one only if they had signed up. Drafts are for camp leaders.', async () => {
    expect(await titles('hannah')).toEqual(['Glow Generation 2027'])
    expect(await titles('rachel')).toEqual(['Glow Generation 2027'])
    expect(await titles('joel')).toEqual(['Cancelled', 'Glow Generation 2027'])
    for (const who of ['esther', 'mei']) expect(await titles(who)).toEqual(['Cancelled', 'Draft', 'Glow Generation 2027'])
  })
  test('nobody but camp leaders sees who else is going, their food or their payment', async () => {
    await putSignup(sql, camp, id('hannah'))
    const seen = async (who) => (await rows(who, 'event_signups')).filter((s) => s.event_id === camp).map((s) => s.person_id).sort()
    expect(await seen('joel')).toEqual([id('joel')])
    // Rachel leads their cell, which gives her nothing here.
    for (const who of ['rachel', 'daniel', 'olive']) {
      expect(await seen(who)).toEqual([])
      expect(await people(who, camp)).toEqual([])
    }
    expect(await people('joel', camp)).toEqual([])
    for (const who of ['esther', 'mei']) {
      expect(await seen(who)).toEqual([id('joel'), id('hannah')].sort())
      expect((await people(who, camp)).map((p) => [p.name, p.cell_name, p.food])).toEqual([['hannah', 'Lantern', ''], ['joel', 'Lantern', 'No peanuts']])
    }
  })
  test('switched off, the database hides it from everyone but developers', async () => {
    await switched(false)
    try {
      for (const who of ['joel', 'esther']) {
        for (const table of ['events', 'event_signups']) expect(await rows(who, table)).toEqual([])
        expect(await people(who, camp)).toEqual([])
      }
      await expectRefused(signUp('hannah', camp))
      await expectRefused(as('esther').from('events').insert(NEW()))
      expect(await titles('gabriel')).toContain('Draft')
    } finally { await switched(true) }
  })
})

describe('planning', () => {
  test('only camp leaders and developers add an event', async () => {
    for (const who of NOT_CAMP) await expectRefused(as(who).from('events').insert(NEW()))
    for (const who of ['esther', 'mei']) await ok(as(who).from('events').insert(NEW()))
    expect((await sql(`select opened_at from events where title = 'Games night'`))).toEqual(Array(2).fill({ opened_at: null }))
    // It always starts as a draft.
    await expectRefused(as('esther').from('events').insert({ ...NEW(), opened_at: days(0) }))
  })
  test('only camp leaders and developers change, open or cancel one', async () => {
    for (const change of [{ title: 'Mine' }, { pay_to: 'My own bank 999' }, { opened_at: days(0) }, { cancelled_at: days(0) }]) {
      for (const who of NOT_CAMP) for (const event of [camp, draft]) await expectNoChange(as(who).from('events').update(change).eq('id', event), () => theEvent(event))
    }
    await ok(as('esther').from('events').update({ opened_at: '2020-01-01' }).eq('id', draft))
    const { opened_at } = await theEvent(draft)
    expect(Math.abs(opened_at - Date.now())).toBeLessThan(60000)
    // Open is for good.
    await ok(as('esther').from('events').update({ opened_at: null }).eq('id', draft))
    expect((await theEvent(draft)).opened_at).toEqual(opened_at)
  })
  test('nobody deletes one, and a cancelled one stays that way', async () => {
    for (const who of [...NOT_CAMP, 'esther', 'gabriel']) await expectRefused(as(who).from('events').delete().eq('id', camp))
    for (const who of ['esther', 'gabriel']) await expectNoChange(as(who).from('events').update({ cancelled_at: null }).eq('id', cancelled), () => theEvent(cancelled))
  })
  test('a fee needs somewhere to pay it, and the end comes after the start', async () => {
    const refused = async (change) => expect((await as('esther').from('events').update(change).eq('id', camp)).error, JSON.stringify(change)).not.toBeNull()
    for (const change of [{ pay_to: ' ' }, { fee_sen: 0 }, { receipts_on: 7 }, { contact_phone: '123' }, { ends_at: days(1) }]) await refused(change)
    await ok(as('esther').from('events').update({ contact_phone: '012-345 6789' }).eq('id', camp))
    expect((await theEvent(camp)).contact_phone).toBe('+60123456789')
  })
  test('sign-up cannot be switched off once someone has signed up', async () => {
    const free = await putEvent(sql, { fee_sen: null })
    const off = () => as('esther').from('events').update({ signup_until: null }).eq('id', free)
    await putSignup(sql, free, id('joel'))
    expect((await off()).error).toMatchObject({ code: '23514', message: 'People have signed up' })
    await sql('delete from event_signups where event_id = $1', [free])
    await ok(off())
  })
  test('once it has started it keeps its start', async () => {
    const now = await putEvent(sql, { days: -1 })
    const change = (event, row) => as('esther').from('events').update(row).eq('id', event)
    for (const starts_at of [days(-2), days(1)]) expect((await change(now, { starts_at })).error?.message).toBe('It has started')
    expect((await change(camp, { starts_at: days(-1), signup_until: days(-2) })).error?.message).toBe('It has started')
    // Ending it early by a slip could never be put right, and a mistyped year would keep it open.
    expect((await change(now, { ends_at: days(-.5) })).error?.message).toBe('That time has passed')
    for (const event of [now, draft]) expect((await change(event, { ends_at: days(400) })).error?.code).toBe('23514')
    // It can still finish a day later.
    await ok(change(now, { ends_at: days(3) }))
  })
  test('changing where the money goes is logged on its own', async () => {
    await ok(as('esther').from('events').update({ pay_to: 'Another Bank 1' }).eq('id', camp))
    await ok(as('esther').from('events').update({ venue: 'Genting' }).eq('id', camp))
    const log = await sql('select action, actor_id, details from activity_log order by id desc limit 2')
    expect(log.map((l) => l.action)).toEqual(['event_changed', 'event_pay_changed'])
    expect(log[1]).toMatchObject({ actor_id: id('esther'), details: { event: 'Glow Generation 2027' } })
  })
})

describe('signing up', () => {
  test('people sign up only themselves, only while it is open', async () => {
    await ok(signUp('hannah', camp, { food: 'Vegetarian' }))
    expect(await signup(camp, 'hannah')).toMatchObject({ food: 'Vegetarian', paid_at: null })
    for (const who of LOCKED_OUT) await expectRefused(signUp(who, camp))
    const closed = await putEvent(sql, { signup_until: -1 })
    const none = await putEvent(sql, { signup_until: null, fee_sen: null })
    for (const event of [draft, cancelled, closed, none]) await expectRefused(signUp('hannah', event))
    for (const who of ['joel', 'esther', 'gabriel']) await expectRefused(signUp(who, camp, { person_id: id('ivy') }))
    expect(await signup(camp, 'ivy')).toBeUndefined()
  })
  test('nobody can write an answer about photos, a receipt or a payment on a sign-up', async () => {
    const extras = [{ photo_ok: true }, { paid_at: days(0) }, { receipt: `${id('joel')}/x.pdf` }, { receipt_refused: false }, { person_id: id('hannah') }, { event_id: draft }]
    for (const extra of extras) {
      await expectRefused(signUp('olive', camp, extra))
      for (const who of ['joel', 'esther', 'gabriel']) await expectNoChange(as(who).from('event_signups').update(extra).eq('event_id', camp).eq('person_id', id('joel')), () => signup(camp, 'joel'))
    }
  })
  test('only you change your form, before it starts', async () => {
    const change = (who, event = camp) => as(who).from('event_signups').update({ food: 'Changed' }).eq('event_id', event).eq('person_id', id('joel'))
    for (const who of ['nobody', 'hannah', 'rachel', 'esther', 'gabriel']) await expectNoChange(change(who), () => signup(camp, 'joel'))
    await expectNoChange(change('joel', cancelled), () => signup(cancelled, 'joel'))
    const started = await putEvent(sql, { days: -1 })
    await putSignup(sql, started, id('joel'))
    await expectNoChange(change('joel', started), () => signup(started, 'joel'))
    await ok(change('joel'))
    expect((await signup(camp, 'joel')).food).toBe('Changed')
  })
  test('you take back your own, until money has moved', async () => {
    const leave = (who, person = who) => as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(person))
    for (const who of ['nobody', 'hannah', 'rachel']) await expectNoChange(leave(who, 'joel'), () => signup(camp, 'joel'))
    const stays = { joel: { paid_at: days(0) }, hannah: { receipt: `${id('hannah')}/x.pdf` } }
    for (const [who, more] of Object.entries(stays)) {
      await sql('delete from event_signups where person_id = $1 and event_id = $2', [id(who), camp])
      await putSignup(sql, camp, id(who), more)
      await expectNoChange(leave(who), () => signup(camp, who))
    }
    // Not once it has started or been cancelled either, though nothing else holds them.
    const started = await putEvent(sql, { days: -1, fee_sen: null })
    await putSignup(sql, started, id('joel'))
    for (const event of [started, cancelled]) await expectNoChange(as('joel').from('event_signups').delete().eq('event_id', event).eq('person_id', id('joel')), () => signup(event, 'joel'))
    await ok(signUp('ivy', camp))
    await ok(leave('ivy'))
    expect(await signup(camp, 'ivy')).toBeUndefined()
  })
  test('a camp leader removes someone, which is logged', async () => {
    const remove = (who, person) => as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(person))
    for (const who of NOT_CAMP.filter((w) => w !== 'joel')) await expectNoChange(remove(who, 'joel'), () => signup(camp, 'joel'))
    await ok(remove('esther', 'joel'))
    expect(await signup(camp, 'joel')).toBeUndefined()
    expect((await sql('select action, actor_id, person_id from activity_log order by id desc limit 1'))[0]).toEqual({ action: 'event_person_removed', actor_id: id('esther'), person_id: id('joel') })
  })
})

describe('someone under 18', () => {
  test('signs up, pays, says about photos and leaves by themself, and nothing about age or a parent shows', async () => {
    await ok(signUp('olive', camp, { food: 'No nuts' }))
    const [olive] = (await people('esther', camp)).filter((p) => p.name === 'olive')
    expect(Object.keys(olive).sort()).toEqual(['active', 'avatar', 'cell_name', 'cell_name_zh', 'food', 'id', 'name', 'paid_at', 'paid_sen', 'photo', 'receipt', 'receipt_at', 'receipt_refused', 'signed_at'])
    const file = receiptOf('olive')
    await ok(upload('olive', file))
    await ok(sendReceipt('olive', camp, file))
    await ok(check('esther', camp, 'olive', file, 'paid'))
    expect((await signup(camp, 'olive')).paid_at).not.toBeNull()
    await noFiles()
    const free = await putEvent(sql, { fee_sen: null })
    await ok(signUp('olive', free))
    await ok(as('olive').from('event_signups').delete().eq('event_id', free).eq('person_id', id('olive')))
    expect(await signup(free, 'olive')).toBeUndefined()
  })
  test('new dates leave their sign-up and payment as they were', async () => {
    await putSignup(sql, camp, id('olive'), { paid_at: days(0) })
    const was = await signup(camp, 'olive')
    await ok(as('esther').from('events').update({ starts_at: days(40), ends_at: days(43) }).eq('id', camp))
    expect(await signup(camp, 'olive')).toEqual(was)
  })
})

describe('paying', () => {
  let file
  beforeEach(async () => { file = receiptOf('joel'); await ok(upload('joel', file)) })
  afterEach(noFiles)

  test('you send your own receipt', async () => {
    await ok(sendReceipt('joel', camp, file))
    expect(await signup(camp, 'joel')).toMatchObject({ receipt: file, paid_at: null })
  })
  test("nobody sends someone else's file, one that is not there, or for something they have not signed up for", async () => {
    await putSignup(sql, camp, id('hannah'))
    await expectRefused(sendReceipt('hannah', camp, file))
    await expectRefused(sendReceipt('joel', camp, receiptOf('joel')))
    await expectRefused(sendReceipt('joel', camp, null))
    await expectRefused(sendReceipt('ivy', camp, file))
    await expectRefused(sendReceipt('joel', cancelled, file))
    for (const who of LOCKED_OUT) await expectRefused(sendReceipt(who, camp, file))
    // Not even your own, while it is switched off or you are paused.
    await putSignup(sql, camp, id('esther'))
    const own = receiptOf('esther')
    await ok(upload('esther', own))
    const status = (now) => sql('update profiles set status = $1 where id = $2', [now, id('esther')])
    for (const [off, on] of [[() => switched(false), () => switched(true)], [() => status('paused'), () => status('active')]]) {
      await off()
      try {
        await expectRefused(sendReceipt('esther', camp, own))
        expect((await upload('esther', receiptOf('esther'))).error).not.toBeNull()
      } finally { await on() }
    }
    await ok(sendReceipt('esther', camp, own))
  })
  test('only camp leaders and developers check a payment', async () => {
    await ok(sendReceipt('joel', camp, file))
    for (const who of NOT_CAMP) for (const what of ['paid', 'again', 'unpaid']) await expectRefused(check(who, camp, 'joel', file, what))
    expect(await signup(camp, 'joel')).toMatchObject({ receipt: file, paid_at: null })
    await ok(check('esther', camp, 'joel', file, 'paid'))
    expect((await signup(camp, 'joel')).paid_at).not.toBeNull()
    // Checked, so it cannot be swapped any more.
    const other = receiptOf('joel')
    expect((await upload('joel', other)).error).not.toBeNull()
    await expectRefused(sendReceipt('joel', camp, file))
    await ok(check('mei', camp, 'joel', file, 'unpaid'))
    expect(await signup(camp, 'joel')).toMatchObject({ receipt: file, paid_at: null })
    await ok(check('esther', camp, 'joel', file, 'again'))
    expect((await logged('joel', 3)).map((l) => [l.action, l.actor_id])).toEqual([['event_receipt_refused', id('esther')], ['event_unpaid', id('mei')], ['event_paid', id('esther')]])
  })
  test('nobody checks their own payment, and a leader who leaves after paying is logged', async () => {
    for (const [who, other] of [['esther', 'mei'], ['mei', 'esther']]) {
      await putSignup(sql, camp, id(who))
      await expectRefused(check(who, camp, who, null, 'paid'))
      expect((await signup(camp, who)).paid_at).toBeNull()
      await ok(check(other, camp, who, null, 'paid'))
      await expectRefused(check(who, camp, who, null, 'unpaid'))
      await ok(as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(who)))
      expect((await logged(who, 1))[0]).toMatchObject({ action: 'event_person_removed', actor_id: id(who) })
    }
  })
  test('what someone paid stays what it was when the cost changes', async () => {
    await ok(check('esther', camp, 'joel', null, 'paid'))
    await ok(as('esther').from('events').update({ fee_sen: 25000 }).eq('id', camp))
    expect((await people('esther', camp))[0]).toMatchObject({ name: 'joel', paid_sen: 18000 })
    await expectNoChange(as('joel').from('event_signups').update({ paid_sen: 25000 }).eq('event_id', camp).eq('person_id', id('joel')), () => signup(camp, 'joel'))
    await ok(check('esther', camp, 'joel', null, 'unpaid'))
    await ok(check('esther', camp, 'joel', null, 'paid'))
    expect((await signup(camp, 'joel')).paid_sen).toBe(25000)
  })
  test('a receipt swapped while a leader was looking is not accepted unseen', async () => {
    await ok(sendReceipt('joel', camp, file))
    const other = receiptOf('joel')
    await ok(upload('joel', other))
    await ok(sendReceipt('joel', camp, other))
    for (const what of ['paid', 'again']) expect((await check('esther', camp, 'joel', file, what)).error.code).toBe('22023')
    await ok(check('esther', camp, 'joel', other, 'again'))
    expect(await signup(camp, 'joel')).toMatchObject({ receipt: null, receipt_refused: true, paid_at: null })
  })
  test('someone who paid another way is marked without a receipt, and a free event has nothing to mark', async () => {
    await ok(check('esther', camp, 'joel', null, 'paid'))
    expect((await signup(camp, 'joel')).paid_at).not.toBeNull()
    const free = await putEvent(sql, { fee_sen: null })
    await putSignup(sql, free, id('joel'))
    await expectRefused(check('esther', free, 'joel', null, 'paid'))
  })
})

describe('receipt files', () => {
  let file
  const opens = async (who, name = file) => (await store(who).download(name)).error === null
  beforeEach(async () => { file = receiptOf('joel'); await ok(upload('joel', file)); await ok(sendReceipt('joel', camp, file)) })
  afterEach(noFiles)

  test('only you, camp leaders and developers open or list one', async () => {
    for (const who of ['joel', 'esther', 'mei']) expect(await opens(who), who).toBe(true)
    for (const who of [...LOCKED_OUT, 'hannah', 'rachel', 'daniel']) {
      expect(await opens(who), who).toBe(false)
      expect((await store(who).createSignedUrl(file, 60)).error, who).not.toBeNull()
      for (const folder of ['', id('joel')]) expect((await store(who).list(folder)).data ?? [], who).toEqual([])
    }
    expect((await fetch(`${world.url}/storage/v1/object/public/receipts/${file}`)).ok).toBe(false)
  })
  test('you add files only to your own folder, only while you have something to pay', async () => {
    await putSignup(sql, camp, id('hannah'))
    // Signed up and owing money, but their accounts are not open.
    await putSignup(sql, camp, id('pat'))
    await putSignup(sql, camp, id('sam'))
    for (const who of ['pat', 'sam']) expect((await upload(who, receiptOf(who))).error, who).not.toBeNull()
    for (const who of [...LOCKED_OUT, 'hannah', 'rachel', 'esther', 'gabriel']) expect((await upload(who, receiptOf('joel'))).error, who).not.toBeNull()
    for (const who of ['ivy', 'rachel']) expect((await upload(who, receiptOf(who))).error, who).not.toBeNull()
    for (const name of [`${id('joel')}/a.pdf`, `${id('joel')}/${crypto.randomUUID()}.html`, `${id('joel')}/x/${crypto.randomUUID()}.pdf`]) expect((await upload('joel', name)).error, name).not.toBeNull()
  })
  test('ten at most, not counting those in use', async () => {
    const more = Array.from({ length: 10 }, () => receiptOf('joel'))
    const all = await Promise.all(more.map((name) => upload('joel', name)))
    expect(all.every((r) => r.error === null)).toBe(true)
    expect((await upload('joel', receiptOf('joel'))).error).not.toBeNull()
    // Someone who has been to many camps can still pay for the next one.
    for (const receipt of more) await putSignup(sql, await putEvent(sql, { days: -9 }), id('joel'), { receipt, paid_at: days(-10) })
    await ok(upload('joel', receiptOf('joel')))
  })
  test('nobody gets a link to upload with later, which could swap a receipt after it was checked', async () => {
    for (const name of [receiptOf('joel'), file]) for (const upsert of [true, false]) {
      expect((await store('joel').createSignedUploadUrl(name, { upsert })).error).not.toBeNull()
    }
    expect((await store('joel').copy(file, receiptOf('joel'))).error).not.toBeNull()
  })
  test('only PDFs and pictures up to 10 MB', async () => {
    // Right names, wrong files.
    expect((await store('joel').upload(receiptOf('joel'), new Blob(['<script>'], { type: 'text/html' }))).error).not.toBeNull()
    expect((await store('joel').upload(receiptOf('joel'), new Blob([new Uint8Array(10485761)], { type: 'application/pdf' }))).error).not.toBeNull()
    await ok(store('joel').upload(receiptOf('joel'), new Blob([new Uint8Array(10485760)], { type: 'application/pdf' })))
  })
  test('one in use cannot be replaced or removed, and one no longer used can be, by you or a camp leader', async () => {
    for (const who of ['joel', 'esther', 'gabriel']) {
      expect((await store(who).upload(file, pdf('%PDF other'), { contentType: 'application/pdf', upsert: true })).error).not.toBeNull()
      expect((await store(who).move(file, receiptOf('joel'))).error).not.toBeNull()
      await store(who).remove([file])
      expect(await opens('joel')).toBe(true)
    }
    const other = receiptOf('joel')
    await ok(upload('joel', other))
    for (const who of ['hannah', 'rachel']) await store(who).remove([other])
    expect(await opens('joel', other)).toBe(true)
    await store('joel').remove([other])
    expect(await opens('joel', other)).toBe(false)
    await ok(check('esther', camp, 'joel', file, 'again'))
    await store('esther').remove([file])
    expect(await opens('joel')).toBe(false)
  })
  test('switched off, only developers open them', async () => {
    await switched(false)
    try { for (const who of ['joel', 'esther']) expect(await opens(who)).toBe(false); expect(await opens('gabriel')).toBe(true) } finally { await switched(true) }
  })
})
