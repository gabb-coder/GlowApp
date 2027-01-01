// The evening reminders, a new sermon, a fee not paid, and visitors who keep coming. It leaves everything as it was.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { putEvent, putSignup } from './events.js'
import { putAnswers, putQuiz } from './mark2.js'
import { putPlan, putRead, putSermon } from './news.js'
import { message } from '../../supabase/functions/push/words.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const were = await sql('select key, is_on from feature_switches')
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const WITH_PHONES = ['joel', 'hannah', 'rachel', 'daniel', 'olive', 'ivy', 'esther', 'gabriel']
const told = async (kind) => (await sql(`select p.name from private.notices n join profiles p on p.id = n.person_id where kind = $1 order by 1`, [kind])).map((r) => r.name)
const stands = async (kind) => (await sql(`select p.name from private.notices n join profiles p on p.id = n.person_id
  where kind = $1 and private.may_be_told(n.person_id, n.topic) and private.notice_stands(n) order by 1`, [kind])).map((r) => r.name)
const facts = async (kind, who) => (await sql('select private.notice_facts(n) f from private.notices n where kind = $1 and person_id = $2', [kind, id(who)]))[0].f
const kept = {}
for (const table of ['quizzes', 'sermons', 'reading_plans', 'events', 'cell_meetings']) kept[table] = (await sql(`select id from ${table}`)).map((r) => r.id)
const all = [...WITH_PHONES].sort()

beforeAll(() => switched(true, 'notifications', 'cell_groups', 'quiz', 'sermon_notes', 'reading_plan', 'events_and_camp', 'attendance_and_follow_up', 'visitor_invites'))
beforeEach(async () => {
  for (const who of WITH_PHONES) await sql(`insert into private.phones (endpoint, person_id, session_id, p256dh, auth)
    select 'https://fcm.googleapis.com/fcm/send/remind-' || $2, $1, (select id from auth.sessions where user_id = $1 limit 1), $3, $4`, [id(who), who, 'B'.repeat(87), 'A'.repeat(22)])
})
afterEach(async () => {
  for (const [table, ids] of Object.entries(kept)) await sql(`delete from ${table} where id <> all($1)`, [ids])
  await sql('delete from private.phones'); await sql('delete from private.notices'); await sql('delete from private.notice_choices')
})
afterAll(async () => { for (const { key, is_on } of were) await switched(is_on, key) })

describe('a quiz that closes tomorrow', () => {
  const evening = () => sql('select private.remind_quiz_and_attendance()')
  const closes = (quiz, ahead) => sql(`update quizzes set closes_at = (private.today() + $2::int)::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '21 hours' where id = $1`, [quiz.id, ahead])
  test('is for whoever has not finished it, once', async () => {
    const quiz = await putQuiz(sql, { chapter: 5 })
    await closes(quiz, 1)
    await putAnswers(sql, id('joel'), quiz)
    await sql('insert into quiz_answers (person_id, question_id, picked) values ($1, $2, 1)', [id('hannah'), quiz.questions[0]])
    await evening(); await evening()
    expect(await told('quiz_closing')).toEqual(all.filter((n) => n !== 'joel'))
    await putAnswers(sql, id('olive'), quiz)
    expect(await stands('quiz_closing')).toEqual(all.filter((n) => !['joel', 'olive'].includes(n)))
    await closes(quiz, 4)
    expect(await stands('quiz_closing')).toEqual([])
  })
  test('not one that closes later or today, is still a draft, or has just opened', async () => {
    for (const [chapter, ahead, change] of [[6, 2], [7, 0], [8, 1, 'opened_at = null'], [9, 1, 'opened_at = now()']]) {
      const quiz = await putQuiz(sql, { chapter })
      await closes(quiz, ahead)
      if (change) await sql(`update quizzes set ${change} where id = $1`, [quiz.id])
    }
    await evening()
    expect(await told('quiz_closing')).toEqual([])
  })
})

describe('attendance not taken', () => {
  const put = async (ago, more = '') => (await sql(`insert into cell_meetings (cell_id, starts_at ${more && ', cancelled_at'}) values ($1, (private.today() - $2::int + time '20:00') at time zone 'Asia/Kuala_Lumpur' ${more}) returning id`, [Lantern, ago]))[0].id
  test('only the leaders of that cell are told, the day after, until someone takes it', async () => {
    const m = await put(1)
    await put(2); await put(1, ', now()')
    await sql('select private.remind_quiz_and_attendance()')
    expect(await told('attendance_left')).toEqual(['rachel'])
    const { title, body, url } = message({ kind: 'attendance_left', about: m, language: 'en', facts: await facts('attendance_left', 'rachel') })
    expect([title, url]).toEqual(['Lantern cell', `/attendance/${m}`])
    expect(body).toMatch(/^Attendance for .+ is not taken yet\.$/)
    expect(await stands('attendance_left')).toEqual(['rachel'])
    await sql('insert into attendance_lists (meeting_id) values ($1)', [m])
    expect(await stands('attendance_left')).toEqual([])
  })
  test('nobody is told while attendance is off', async () => {
    await put(1)
    await switched(false, 'attendance_and_follow_up')
    try { await sql('select private.remind_quiz_and_attendance()'); expect(await told('attendance_left')).toEqual([]) } finally { await switched(true, 'attendance_and_follow_up') }
  })
})

describe('a new sermon', () => {
  test('everyone is told once it is published, and not about a draft or an old one', async () => {
    const draft = await putSermon(sql, { published: false })
    await putSermon(sql, { ago: 30 })
    expect(await told('sermon')).toEqual([])
    await ok(as('gabriel').from('sermons').update({ published_at: new Date().toISOString() }).eq('id', draft))
    expect(await told('sermon')).toEqual(all.filter((n) => n !== 'gabriel'))
    expect(await facts('sermon', 'joel')).toMatchObject({ title: 'Built on the rock' })
    await ok(as('joel').rpc('choose_notices', { p_not_wanted: ['sermons'] }))
    await switched(false, 'sermon_notes')
    try { expect(await stands('sermon')).toEqual([]) } finally { await switched(true, 'sermon_notes') }
    expect(await stands('sermon')).not.toContain('joel')
  })
})

describe("today's reading", () => {
  const wants = (who, p_wanted = ['reading']) => ok(as(who).rpc('choose_notices', { p_not_wanted: [], p_wanted }))
  test('only who asked for it and has not read it, once, also with two plans', async () => {
    const own = await putPlan(sql, Lantern)
    await putPlan(sql, null, { title: 'For all' })
    for (const who of ['joel', 'hannah', 'olive', 'rachel']) await wants(who)
    await putRead(sql, own, 1, id('hannah'))
    await sql('select private.remind_to_read()'); await sql('select private.remind_to_read()')
    expect(await told('reading')).toEqual(['hannah', 'joel', 'olive', 'rachel'])
    expect((await facts('reading', 'joel')).title).toBe('John together')
    for (const who of ['hannah', 'olive']) expect((await facts('reading', who)).title, who).toBe('For all')
    await putRead(sql, own, 1, id('joel'))
    expect(await stands('reading')).toEqual(['hannah', 'olive', 'rachel'])
  })
  test("not about another cell's plan, one that is over, or a day it has none", async () => {
    await putPlan(sql, Cedar); await putPlan(sql, Lantern, { ended: true }); await putPlan(sql, Lantern, { ago: 9 })
    await wants('joel')
    await sql('select private.remind_to_read()')
    expect(await told('reading')).toEqual([])
  })
  test('an older app that does not know of it leaves the choice as it is, and nobody can want anything else', async () => {
    await wants('joel')
    await ok(as('joel').rpc('choose_notices', { p_not_wanted: ['quiz'] }))
    expect(await ok(as('joel').rpc('my_notices', { p_endpoint: '' }))).toMatchObject({ not_wanted: ['quiz'], wanted: ['reading'] })
    expect((await as('joel').rpc('choose_notices', { p_not_wanted: [], p_wanted: ['x'] })).error?.code).toBe('23514')
    await wants('joel', [])
    expect((await ok(as('joel').rpc('my_notices', { p_endpoint: '' }))).wanted).toEqual([])
  })
})

describe('a fee not paid', () => {
  const remind = (who, event) => as(who).rpc('remind_to_pay', { p_event: event })
  const last = (who, event) => as(who).rpc('last_pay_reminder', { p_event: event })
  test('goes to whoever owes it and has sent nothing, without a word about money, and says only how many', async () => {
    const camp = await putEvent(sql, { places: 5 })
    for (const [who, more] of [['joel', {}], ['hannah', { paid_at: new Date().toISOString() }], ['olive', { receipt: `${id('olive')}/x.jpg`, receipt_at: new Date().toISOString() }],
      ['rachel', {}], ['mei', {}], ['ivy', { waiting_since: new Date().toISOString() }]]) await putSignup(sql, camp, id(who), more)
    expect(await ok(remind('esther', camp))).toEqual({ told: 2, others: 1 })
    expect(await told('pay_reminder')).toEqual(['joel', 'rachel'])
    const said = message({ kind: 'pay_reminder', about: camp, language: 'en', facts: await facts('pay_reminder', 'joel') })
    expect(said).toMatchObject({ title: 'Glow Generation 2027', body: 'Your sign-up needs something from you.', url: `/events/${camp}` })
    expect(await ok(last('esther', camp))).not.toBeNull()
    await sql('update event_signups set paid_at = now(), paid_sen = 18000 where event_id = $1 and person_id = $2', [camp, id('joel')])
    expect(await stands('pay_reminder')).toEqual(['rachel'])
  })
  test('once a day, also when two leaders tap at once, and again the next day', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'))
    const tries = await Promise.all(['esther', 'mei', 'gabriel'].map((who) => remind(who, camp)))
    expect(tries.filter((r) => !r.error)).toHaveLength(1)
    expect(tries.filter((r) => r.error?.hint === 'today')).toHaveLength(2)
    await sql(`update private.pay_reminders set sent_at = now() - interval '1 day'`)
    await sql(`update private.notices set key = key || 'yesterday'`)
    expect(await ok(remind('esther', camp))).toEqual({ told: 1, others: 0 })
  })
  test('one that would only go out after the event has begun does not count as told', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'))
    await sql(`update events set starts_at = now() + interval '1 minute', ends_at = now() + interval '1 hour', signup_until = now() where id = $1`, [camp])
    // At night it waits until morning.
    const [{ night }] = await sql('select private.waking(now()) > now() night')
    expect(await ok(remind('esther', camp))).toEqual(night ? { told: 0, others: 1 } : { told: 1, others: 0 })
  })
  test('nobody but camp leaders can send one or see when it was', async () => {
    const camp = await putEvent(sql)
    await putSignup(sql, camp, id('joel'))
    await ok(remind('esther', camp))
    await sql(`update private.pay_reminders set sent_at = now() - interval '2 days'`)
    for (const who of [...LOCKED_OUT, 'joel', 'rachel', 'daniel']) {
      await expectRefused(remind(who, camp))
      const { data } = await last(who, camp)
      expect(data ?? null, who).toBeNull()
    }
    expect((await as('esther').schema('private').from('pay_reminders').select()).error).not.toBeNull()
  })
  test('not for one that is free, cancelled, a draft or has started', async () => {
    for (const more of [{ fee_sen: null }, { cancelled: true }, { open: false }, { days: -1 }]) {
      const event = await putEvent(sql, more)
      await putSignup(sql, event, id('joel'))
      expect((await remind('esther', event)).error?.hint, JSON.stringify(more)).toBe('nobody')
    }
  })
})

describe('visitors who keep coming', () => {
  const list = async (who, cell = Lantern) => { const { data, error } = await as(who).rpc('regular_visitors', { p_cell: cell }); if (error && error.code !== '42501') throw new Error(error.message); return data ?? [] }
  const put = async (ago, ...visitors) => {
    const [{ id: m }] = await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, now() - $2::int * interval '1 day') returning id`, [Lantern, ago])
    await sql('insert into attendance_lists (meeting_id, visitors) values ($1, $2)', [m, visitors])
    return m
  }
  test('whoever came more than once in 12 weeks, however it was written', async () => {
    await put(8, 'Ben', 'Kit'); await put(15, 'ben ', 'Ann'); await put(22, 'Ben', 'Ann'); await put(100, 'Kit')
    const [day] = await sql(`select private.day_of(now() - interval '8 days')::text d`)
    expect(await list('rachel')).toEqual([{ name: 'Ben', times: 3, last_came: day.d }, { name: 'Ann', times: 2, last_came: expect.any(String) }])
  })
  test("only for that cell's leaders and developers", async () => {
    await put(8, 'Ben'); await put(15, 'Ben')
    for (const who of ['rachel', 'gabriel', 'mei']) expect(await list(who), who).toHaveLength(1)
    for (const who of [...LOCKED_OUT, 'joel', 'hannah', 'olive', 'daniel', 'esther']) expect(await list(who), who).toEqual([])
  })
  test('switched off, or with attendance off, only developers see them', async () => {
    await put(8, 'Ben'); await put(15, 'Ben')
    for (const key of ['visitor_invites', 'attendance_and_follow_up']) {
      await switched(false, key)
      try { expect(await list('rachel'), key).toEqual([]); expect(await list('gabriel'), key).toHaveLength(1) } finally { await switched(true, key) }
    }
  })
  test('a cancelled meeting does not count', async () => {
    await put(8, 'Ben')
    await sql('update cell_meetings set cancelled_at = now() where id = $1', [await put(15, 'Ben')])
    expect(await list('rachel')).toEqual([])
  })
})
