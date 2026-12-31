// Events and camp: only camp leaders plan and check, people sign up only themselves, and only a parent answers for a parent.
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
const link = (who, event, person) => as(who).rpc('create_event_link', { p_event: event, p_person: id(person) })
const readLink = (token) => ok(as('nobody').rpc('read_event_link', { p_token: token }))
const answer = (who, p_token, p_approve = true, p_parent_name = 'Mrs Tan') => as(who).rpc('answer_event_link', { p_token, p_approve, p_parent_name, p_consent_version: 'test' })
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
      expect((await people(who, camp)).map((p) => [p.name, p.cell_name, p.food, p.parent, p.parent_phone])).toEqual([['hannah', 'Lantern', '', 'none', null], ['joel', 'Lantern', 'No peanuts', 'none', null]])
    }
  })
  test("camp leaders see a teen's parent's phone until the event is over, and nobody else's", async () => {
    await putSignup(sql, camp, id('olive'))
    const olive = async () => (await people('esther', camp)).find((p) => p.name === 'olive')
    expect(await olive()).toMatchObject({ parent: 'waiting', parent_phone: '+60129990000' })
    // Not through the table that holds everyone's.
    expect(await rows('esther', 'parent_approvals')).toEqual([])
    const past = await putEvent(sql, { days: -4 })
    await putSignup(sql, past, id('olive'), { parent_answer: true })
    expect(await people('esther', past)).toEqual([expect.objectContaining({ parent: 'approved', parent_phone: null })])
    // Nor can they bring it back by moving the end.
    for (const who of ['esther', 'gabriel']) await expectNoChange(as(who).from('events').update({ ends_at: days(9) }).eq('id', past), () => theEvent(past))
    expect((await people('esther', past))[0].parent_phone).toBeNull()
    expect((await signup(past, 'olive')).parent_name).toBe('Mrs Tan')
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
    expect((await sql(`select opened_at, needs_parent from events where title = 'Games night'`))).toEqual(Array(2).fill({ opened_at: null, needs_parent: true }))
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
  test("a camp always needs a parent's yes, and a fee needs somewhere to pay it", async () => {
    const refused = async (change) => expect((await as('esther').from('events').update(change).eq('id', camp)).error, JSON.stringify(change)).not.toBeNull()
    for (const change of [{ needs_parent: false }, { pay_to: ' ' }, { fee_sen: 0 }, { receipts_on: 7 }, { contact_phone: '123' }, { ends_at: days(1) }]) await refused(change)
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
  test('once it has started it keeps its start, and every yes', async () => {
    const now = await putEvent(sql, { days: -1 })
    await putSignup(sql, now, id('olive'), { parent_answer: true })
    const change = (event, row) => as('esther').from('events').update(row).eq('id', event)
    for (const starts_at of [days(-2), days(1)]) expect((await change(now, { starts_at })).error?.message).toBe('It has started')
    expect((await change(camp, { starts_at: days(-1), signup_until: days(-2) })).error?.message).toBe('It has started')
    // Ending it early by a slip could never be put right, and a mistyped year would keep phones on show.
    expect((await change(now, { ends_at: days(-.5) })).error?.message).toBe('That time has passed')
    for (const event of [now, draft]) expect((await change(event, { ends_at: days(400) })).error?.code).toBe('23514')
    // It can still finish a day later. Nobody could ask a parent again by now, so their yes stays.
    await ok(change(now, { ends_at: days(3) }))
    expect(await signup(now, 'olive')).toMatchObject({ parent_answer: true, parent_name: 'Mrs Tan' })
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
    expect(await signup(camp, 'hannah')).toMatchObject({ food: 'Vegetarian', parent_answer: null, paid_at: null })
    for (const who of LOCKED_OUT) await expectRefused(signUp(who, camp))
    const closed = await putEvent(sql, { signup_until: -1 })
    const none = await putEvent(sql, { signup_until: null, fee_sen: null })
    for (const event of [draft, cancelled, closed, none]) await expectRefused(signUp('hannah', event))
    for (const who of ['joel', 'esther', 'gabriel']) await expectRefused(signUp(who, camp, { person_id: id('ivy') }))
    expect(await signup(camp, 'ivy')).toBeUndefined()
  })
  test("nobody can write a parent's answer, a receipt or a payment on a sign-up", async () => {
    const extras = [{ parent_answer: true }, { parent_name: 'Mum' }, { paid_at: days(0) }, { receipt: `${id('joel')}/x.pdf` }, { receipt_refused: false }, { person_id: id('hannah') }, { event_id: draft }]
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
  test('you take back your own, until money has moved or a parent has said no', async () => {
    const leave = (who, person = who) => as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(person))
    for (const who of ['nobody', 'hannah', 'rachel']) await expectNoChange(leave(who, 'joel'), () => signup(camp, 'joel'))
    const stays = { joel: { paid_at: days(0) }, hannah: { receipt: `${id('hannah')}/x.pdf` }, olive: { parent_answer: false } }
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
  test("a camp leader removes someone, which is logged, but cannot wipe out a parent's no", async () => {
    await putSignup(sql, camp, id('olive'), { parent_answer: false })
    const remove = (who, person) => as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(person))
    await expectNoChange(remove('esther', 'olive'), () => signup(camp, 'olive'))
    await ok(remove('esther', 'joel'))
    expect(await signup(camp, 'joel')).toBeUndefined()
    expect((await sql('select action, actor_id, person_id from activity_log order by id desc limit 1'))[0]).toEqual({ action: 'event_person_removed', actor_id: id('esther'), person_id: id('joel') })
    await ok(remove('gabriel', 'olive'))
    expect(await signup(camp, 'olive')).toBeUndefined()
  })
})

describe("a parent's yes", () => {
  beforeEach(() => putSignup(sql, camp, id('olive')))
  const made = async (who = 'esther') => ok(link(who, camp, 'olive'))

  test('only camp leaders and developers make a link, and only for a teen who has signed up', async () => {
    for (const who of NOT_CAMP) await expectRefused(link(who, camp, 'olive'))
    for (const [event, person] of [[camp, 'hannah'], [draft, 'olive'], [cancelled, 'joel']]) await expectRefused(link('esther', event, person))
    expect((await link('esther', camp, 'joel')).error.code).toBe('22023') // an adult
    for (const who of ['esther', 'mei']) expect(await made(who)).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(await sql('select * from private.event_links'))).not.toContain(await made())
  })
  test('the list says when a link was made and whether it works, and never the link', async () => {
    const olive = async () => (await people('esther', camp)).find((p) => p.name === 'olive')
    expect(await olive()).toMatchObject({ link_made_at: null, link_works: false })
    const token = await made()
    expect(await olive()).toMatchObject({ link_made_at: expect.any(String), link_works: true })
    expect(Math.abs(Date.now() - Date.parse((await olive()).link_made_at))).toBeLessThan(6e4)
    expect(JSON.stringify(await olive())).not.toContain(token)
    await sql(`update private.event_links set expires_at = now() - interval '1 minute' where event_id = $1`, [camp])
    expect(await olive()).toMatchObject({ link_works: false })
  })
  test('nobody makes one for themselves', async () => {
    await makeTeen(sql, id('esther'))
    try {
      await putSignup(sql, camp, id('esther'))
      await expectRefused(link('esther', camp, 'esther'))
      await ok(link('mei', camp, 'esther'))
    } finally {
      await sql('delete from parent_approvals where person_id = $1', [id('esther')])
      await sql('update person_details set birth_year = 1995 where person_id = $1', [id('esther')])
    }
  })
  test('a parent reads about the event and says yes once, without an account', async () => {
    const token = await made()
    expect(await readLink(token)).toEqual([expect.objectContaining({ child_name: 'olive', title: 'Glow Generation 2027', venue: 'Fraser Hill', fee_sen: 18000 })])
    expect(await readLink('0'.repeat(64))).toEqual([])
    expect((await answer('nobody', token, true, ' ')).error.code).toBe('22023')
    expect(await ok(answer('nobody', token))).toBe(true)
    expect(await signup(camp, 'olive')).toMatchObject({ parent_answer: true, parent_name: 'Mrs Tan', parent_consent: 'test' })
    // The parent has no account, so the log keeps who made their link.
    expect(await logged('olive', 2)).toMatchObject([{ action: 'event_parent_approved', actor_id: null, details: { link_made_by: id('esther') } }, { action: 'event_link_made', actor_id: id('esther') }])
    expect(await readLink(token)).toEqual([])
    expect(await ok(answer('nobody', token, false))).toBe(false)
    expect((await signup(camp, 'olive')).parent_answer).toBe(true)
  })
  test("something too long is refused without showing the link's holder the sign-up", async () => {
    const token = await made()
    for (const more of [{ p_parent_name: 'x'.repeat(81) }, { p_consent_version: 'x'.repeat(41) }]) {
      const { error } = await as('nobody').rpc('answer_event_link', { p_token: token, p_approve: true, p_parent_name: 'Mrs Tan', p_consent_version: 'test', ...more })
      expect(error).toMatchObject({ code: '22023', details: null })
    }
    expect(await readLink(token)).toHaveLength(1)
  })
  test('nobody with a Glow Gen account can answer', async () => {
    const token = await made()
    for (const who of ['olive', 'joel', 'esther', 'gabriel', 'sam', 'pat']) await expectRefused(answer(who, token))
    expect((await signup(camp, 'olive')).parent_answer).toBeNull()
  })
  test('after a no, only a developer can ask again, and nothing can be paid', async () => {
    await ok(answer('nobody', await made(), false))
    expect((await logged('olive', 1))[0]).toMatchObject({ action: 'event_parent_declined', actor_id: null, details: { link_made_by: id('esther') } })
    await expectRefused(link('esther', camp, 'olive'))
    // New dates do not clear a no, so moving it there and back is no way round.
    await ok(as('esther').from('events').update({ starts_at: days(40), ends_at: days(43) }).eq('id', camp))
    expect((await signup(camp, 'olive')).parent_answer).toBe(false)
    await expectRefused(link('esther', camp, 'olive'))
    const file = receiptOf('olive')
    await ok(upload('olive', file))
    await expectRefused(sendReceipt('olive', camp, file))
    await store('olive').remove([file])
    await ok(answer('nobody', await made('gabriel')))
    expect((await signup(camp, 'olive')).parent_answer).toBe(true)
  })
  test('a link dies with a new one, a cancelled event, its time, or its maker being paused or losing camp', async () => {
    const first = await made()
    const second = await made()
    expect(await readLink(first)).toEqual([])
    const dead = async (change, back) => {
      expect(await readLink(second)).toHaveLength(1)
      await sql(...change)
      expect(await readLink(second), change[0]).toEqual([])
      expect(await ok(answer('nobody', second))).toBe(false)
      await sql(...back)
    }
    await dead([`update feature_switches set is_on = false where key = 'events_and_camp'`], [`update feature_switches set is_on = true where key = 'events_and_camp'`])
    await dead([`update profiles set status = 'paused' where id = $1`, [id('esther')]], [`update profiles set status = 'active' where id = $1`, [id('esther')]])
    await sql(`delete from leader_areas where person_id = $1 and area = 'camp'`, [id('esther')])
    expect(await readLink(second)).toEqual([])
    await sql(`insert into leader_areas (person_id, area) values ($1, 'camp')`, [id('esther')])
    await dead([`update private.event_links set expires_at = now() - interval '1 minute'`], [`update private.event_links set expires_at = now() + interval '1 day'`])
    await dead(['update events set cancelled_at = now() where id = $1', [camp]], ['select 1'])
  })
  test('a link stops once the event has started', async () => {
    // Put in by hand, because nobody can make one by then and moving the start clears them.
    const put = async (event, token) => {
      await sql(`insert into private.event_links (token_hash, event_id, person_id, made_by, expires_at) values (extensions.digest($1::text, 'sha256'), $2, $3, $4, now() + interval '1 day')`, [token, event, id('olive'), id('esther')])
      return token
    }
    const started = await putEvent(sql, { days: -1 })
    await putSignup(sql, started, id('olive'))
    await expectRefused(link('gabriel', started, 'olive'))
    expect(await readLink(await put(camp, 'still to come'))).toHaveLength(1)
    const late = await put(started, 'started')
    expect(await readLink(late)).toEqual([])
    expect(await ok(answer('nobody', late))).toBe(false)
  })
  test('new dates ask parents again, and a new time or place does not', async () => {
    // Noon in Malaysia, so an hour either way is the same day.
    await sql(`update events set starts_at = (current_date + 30 + time '12:00') at time zone 'Asia/Kuala_Lumpur', ends_at = (current_date + 33 + time '12:00') at time zone 'Asia/Kuala_Lumpur' where id = $1`, [camp])
    await ok(answer('nobody', await made()))
    const change = (row) => ok(as('esther').from('events').update(row).eq('id', camp))
    const { starts_at, ends_at } = await theEvent(camp)
    const hourOn = (at) => new Date(at.getTime() + 36e5).toISOString()
    await change({ starts_at: hourOn(starts_at), ends_at: hourOn(ends_at) })
    await change({ venue: 'Genting', about: 'More' })
    expect((await signup(camp, 'olive')).parent_answer).toBe(true)
    await change({ starts_at: days(40), ends_at: days(43) })
    expect(await signup(camp, 'olive')).toMatchObject({ parent_answer: null, parent_name: null })
    const token = await made()
    await change({ ends_at: days(44) })
    expect(await readLink(token)).toEqual([])
  })
})

describe('paying', () => {
  let file
  beforeEach(async () => { file = receiptOf('joel'); await ok(upload('joel', file)) })
  afterEach(noFiles)

  test('you send your own receipt, once a parent has said yes if one is needed', async () => {
    await ok(sendReceipt('joel', camp, file))
    expect(await signup(camp, 'joel')).toMatchObject({ receipt: file, paid_at: null })
    await putSignup(sql, camp, id('olive'))
    const hers = receiptOf('olive')
    await ok(upload('olive', hers))
    await expectRefused(sendReceipt('olive', camp, hers))
    await sql(`update event_signups set parent_answer = true, parent_answered_at = now() where person_id = $1`, [id('olive')])
    await ok(sendReceipt('olive', camp, hers))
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
    await putSignup(sql, camp, id('sam'), { parent_answer: true })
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
