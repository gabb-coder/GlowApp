// The Bible reading plan: who makes one, who reads it, and that nobody can find out who has read.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, inside, ok, rows, sql, world } from './world.js'
import { books } from '../../src/text/books.js'
import { putPlan, putRead } from './news.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const LANTERN = ['joel', 'hannah', 'rachel', 'gabriel']
const CEDAR = ['olive', 'ivy', 'esther', 'daniel', 'mei']
const switched = (on, key = 'reading_plan') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
const old = (await sql('select id from reading_plans')).map((r) => r.id)
const clear = () => sql('delete from reading_plans where id <> all($1)', [old])
const day = async (ahead) => (await sql('select (private.today() + $1::int)::text as day', [ahead]))[0].day
const JOHN = [1, 2, 3].map((n) => ({ book: 'JHN', first: n, last: n }))
const make = async (who, cell, more = {}) => as(who).rpc('make_reading_plan', { p_id: crypto.randomUUID(), p_cell: cell, p_title: 'John together', p_title_zh: '一起读约翰福音', p_starts_on: await day(0), p_days: JOHN, ...more })
const end = (who, plan) => as(who).rpc('end_reading_plan', { p_plan: plan })
const read = (who, plan, n) => as(who).from('plan_reads').insert({ plan_id: plan, n })
const plans = async (who) => {
  const { data, error } = await as(who).rpc('my_reading_plans')
  if (error && error.code !== '42501') throw new Error(error.message)
  return data?.plans ?? []
}
const seen = async (who, plan) => (await plans(who)).find((p) => p.id === plan)
const readers = async (plan, n) => (await sql('select p.name from plan_reads r join profiles p on p.id = r.person_id where plan_id = $1 and n = $2 order by 1', [plan, n])).map((r) => r.name)
const others = async (who, plan, n) => (await seen(who, plan)).days[n - 1].others
const logged = () => sql(`select action, actor_id, cell_id from activity_log where action like 'plan_%' order by id`)
const replies = await sql('select * from meeting_replies')
const cellsWere = (await sql(`select is_on from feature_switches where key = 'cell_groups'`))[0].is_on

beforeAll(() => switched(true))
beforeEach(clear)
afterAll(async () => {
  await clear()
  // Moving cell cleared these.
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
  await switched(false)
  await switched(cellsWere, 'cell_groups')
})

// On every way in: the list, the plan and its days.
const expectSees = async (who, plan, yes) => {
  expect(Boolean(await seen(who, plan)), `${who} list`).toBe(yes)
  expect((await rows(who, 'reading_plans')).some((p) => p.id === plan), `${who} plans`).toBe(yes)
  expect((await rows(who, 'reading_plan_days')).some((d) => d.plan_id === plan), `${who} days`).toBe(yes)
}

test('the database has the same books and chapters as the app', async () => {
  for (const [code, [, , chapters]] of Object.entries(books)) expect((await sql('select private.chapters_in($1) as n', [code]))[0].n, code).toBe(chapters)
  for (const code of ['XYZ', '', 'jhn', null]) expect((await sql('select private.chapters_in($1) as n', [code]))[0].n).toBe(null)
})

describe('who sees a plan', () => {
  test("a cell's plan is seen by that cell and developers, and one for everyone by everyone", async () => {
    const [cell, all] = [await putPlan(sql, Lantern), await putPlan(sql, null)]
    for (const who of [...LANTERN, 'mei']) await expectSees(who, cell, true)
    for (const who of [...CEDAR.filter((w) => w !== 'mei'), ...LOCKED_OUT]) await expectSees(who, cell, false)
    for (const who of [...LANTERN, ...CEDAR]) await expectSees(who, all, true)
    for (const who of LOCKED_OUT) await expectSees(who, all, false)
    expect(await seen('joel', cell)).toMatchObject({ title: 'John together', cell_name: 'Lantern', mine: true, makes: false, days: [{ n: 1, book: 'JHN', first: 1, last: 1, read: false, others: null }, {}, {}, {}, {}] })
    // Another cell's, which a developer looks after but does not read with.
    expect(await seen('mei', cell)).toMatchObject({ mine: false, makes: true })
    expect(await seen('rachel', all)).toMatchObject({ mine: true, makes: false })
  })
  test('it stays a week after its last day, and one ended early goes at once, except for whoever looks after it', async () => {
    const [week, over, ended] = [await putPlan(sql, Lantern, { ago: 11, days: 5 }), await putPlan(sql, Lantern, { ago: 12, days: 5 }), await putPlan(sql, Lantern, { ended: true })]
    await expectSees('joel', week, true)
    for (const plan of [over, ended]) {
      await expectSees('joel', plan, false)
      for (const who of ['joel', 'rachel']) await expectRefused(read(who, plan, 1))
      expect((await rows('rachel', 'reading_plans')).some((p) => p.id === plan)).toBe(true)
      expect(await seen('rachel', plan)).toBeUndefined()
    }
  })
  test('switched off, only developers see one. With cell groups off, only the one for everyone', async () => {
    const [cell, all] = [await putPlan(sql, Lantern), await putPlan(sql, null)]
    await ok(read('joel', cell, 1))
    await switched(false)
    try {
      for (const who of ['joel', 'rachel']) {
        for (const plan of [cell, all]) { await expectSees(who, plan, false); await expectRefused(read(who, plan, 1)) }
        expect(await rows(who, 'plan_reads')).toEqual([])
        await expectRefused(make(who, Lantern))
        await expectRefused(end(who, cell))
      }
      await expectSees('gabriel', cell, true)
    } finally { await switched(true) }
    await switched(false, 'cell_groups')
    try {
      await expectSees('joel', cell, false)
      await expectSees('joel', all, true)
      await expectRefused(read('hannah', cell, 1))
      await expectRefused(make('daniel', Cedar))
      await expectRefused(end('rachel', cell))
    } finally { await switched(true, 'cell_groups') }
  })
})

describe('making and ending one', () => {
  test('for a cell: its leader and developers. For everyone: only developers', async () => {
    for (const who of [...LOCKED_OUT, 'joel', 'daniel', 'esther', 'olive']) await expectRefused(make(who, Lantern))
    for (const who of [...LOCKED_OUT, 'joel', 'rachel', 'daniel', 'esther']) await expectRefused(make(who, null))
    await ok(make('rachel', Lantern))
    await ok(make('gabriel', Cedar))
    await ok(make('mei', null))
    const [plan] = await plans('joel')
    expect(plan).toMatchObject({ title: 'John together', title_zh: '一起读约翰福音', starts_on: await day(0), ends_on: await day(2) })
    expect(plan.days.map((d) => [d.n, d.book, d.first, d.last])).toEqual([[1, 'JHN', 1, 1], [2, 'JHN', 2, 2], [3, 'JHN', 3, 3]])
  })
  test('one at a time for each cell, even when two leaders start at once, and a second try is not a second plan', async () => {
    const again = { p_id: crypto.randomUUID() }
    await ok(make('rachel', Lantern, again))
    await ok(make('rachel', Lantern, again))
    expect((await make('gabriel', Lantern)).error).toMatchObject({ code: '22023', hint: 'taken' })
    const both = await Promise.all([make('daniel', Cedar), make('mei', Cedar)])
    expect(both.filter((r) => !r.error)).toHaveLength(1)
    expect(await sql('select 1 from reading_plans where cell_id = any($1) and id <> all($2)', [[Lantern, Cedar], old])).toHaveLength(2)
    // After its last day, or once it is ended, there is room for the next.
    await sql('update reading_plans set starts_on = starts_on - 9, ends_on = ends_on - 9 where cell_id = $1', [Lantern])
    await ok(make('rachel', Lantern))
  })
  test('a second try of the same form that says something else replaces the first, while nobody has read', async () => {
    const again = { p_id: crypto.randomUUID() }
    const before = (await logged()).length
    await ok(make('rachel', Lantern, again))
    for (const more of [{ p_title: 'Another' }, { p_title_zh: '另一个' }, { p_starts_on: await day(1) }, { p_days: JOHN.slice(0, 2) }]) {
      await ok(make('rachel', Lantern, { ...again, ...more }))
      const [plan, ...none] = await plans('joel')
      expect(none).toEqual([])
      expect(plan).toMatchObject({ id: again.p_id, title: more.p_title ?? 'John together', title_zh: more.p_title_zh ?? '一起读约翰福音', starts_on: more.p_starts_on ?? await day(0) })
      expect(plan.days).toHaveLength(more.p_days?.length ?? 3)
    }
    // For another cell: it moves there, and only by someone who may start one in both.
    await expectRefused(make('daniel', Cedar, again))
    expect(await seen('joel', again.p_id)).toBeDefined()
    await ok(make('mei', Cedar, again))
    expect(await plans('joel')).toEqual([])
    expect(await seen('olive', again.p_id)).toMatchObject({ title: 'John together' })
    expect((await logged()).slice(before + 9)).toEqual([
      { action: 'plan_ended', actor_id: id('mei'), cell_id: Lantern }, { action: 'plan_made', actor_id: id('mei'), cell_id: Cedar }])
    // Where there is one already, both stay as they are.
    await ok(make('rachel', Lantern))
    expect((await make('mei', Lantern, again)).error).toMatchObject({ code: '22023', hint: 'taken' })
    expect(await seen('olive', again.p_id)).toBeDefined()
    // Two tries at once for different cells.
    await clear()
    const both = await Promise.all([make('mei', Cedar, again), make('mei', Lantern, again)])
    expect(both.map((r) => r.error)).toEqual([null, null])
    expect(await sql('select 1 from reading_plans where id = $1', [again.p_id])).toHaveLength(1)
  })
  test('once someone has read, or after an hour, a different second try is refused and changes nothing', async () => {
    const again = { p_id: crypto.randomUUID() }
    await ok(make('rachel', Lantern, again))
    await ok(read('joel', again.p_id, 1))
    for (const [who, cell, more] of [['rachel', Lantern, { p_title: 'Another' }], ['mei', Cedar, {}]]) {
      expect((await make(who, cell, { ...again, ...more })).error).toMatchObject({ code: '22023', hint: 'started' })
    }
    await ok(make('rachel', Lantern, again))
    expect(await readers(again.p_id, 1)).toEqual(['joel'])
    expect(await seen('joel', again.p_id)).toMatchObject({ title: 'John together' })
    // Otherwise trying each day would tell a leader when the first person has read.
    await sql('delete from plan_reads where plan_id = $1', [again.p_id])
    await sql(`update reading_plans set created_at = now() - interval '61 minutes' where id = $1`, [again.p_id])
    expect((await make('rachel', Lantern, { ...again, p_title: 'Another' })).error).toMatchObject({ code: '22023', hint: 'started' })
    // The hour counts from the first try, so correcting it again and again does not make it longer.
    const another = { p_id: crypto.randomUUID() }
    await ok(make('daniel', Cedar, another))
    await sql(`update reading_plans set created_at = now() - interval '50 minutes' where id = $1`, [another.p_id])
    await ok(make('daniel', Cedar, { ...another, p_title: 'Second' }))
    await sql(`update reading_plans set created_at = created_at - interval '20 minutes' where id = $1`, [another.p_id])
    expect((await make('daniel', Cedar, { ...another, p_title: 'Third' })).error).toMatchObject({ code: '22023', hint: 'started' })
    // The same again is still fine the next day.
    await sql('update reading_plans set starts_on = starts_on - 1, ends_on = ends_on - 1 where id = $1', [again.p_id])
    await ok(make('rachel', Lantern, { ...again, p_starts_on: await day(-1) }))
  })
  test('only real chapters, 60 days at most, starting today or up to 60 days from now', async () => {
    const days = (n) => Array.from({ length: n }, () => ({ book: 'PSA', first: 1, last: 1 }))
    for (const [more, hint] of [[{ p_days: [] }, 'days'], [{ p_days: days(61) }, 'days'], [{ p_days: {} }, 'days'], [{ p_days: null }, 'days'], [{ p_starts_on: await day(-1) }, 'first_day'], [{ p_starts_on: await day(61) }, 'first_day'], [{ p_starts_on: null }, 'first_day']]) {
      expect((await make('rachel', Lantern, more)).error).toMatchObject({ code: '22023', hint })
    }
    for (const bad of [{ book: 'JHN', first: 1, last: 22 }, { book: 'JHN', first: 0, last: 1 }, { book: 'JHN', first: 3, last: 2 }, { book: 'XYZ', first: 1, last: 1 }]) {
      expect((await make('rachel', Lantern, { p_days: [bad] })).error.code, JSON.stringify(bad)).toBe('23514')
    }
    for (const bad of [{ first: 1, last: 1 }, { book: 'JHN' }, 'JHN 1']) expect((await make('rachel', Lantern, { p_days: [bad] })).error, JSON.stringify(bad)).not.toBeNull()
    expect((await make('rachel', Lantern, { p_title: '  ' })).error.code).toBe('23514')
    expect(await plans('joel')).toEqual([])
    await ok(make('rachel', Lantern, { p_days: days(60), p_starts_on: await day(60) }))
  })
  test('ending it: its leader or a developer, once, and both are logged', async () => {
    const before = (await logged()).length
    await ok(make('rachel', Lantern))
    const [{ id: plan }] = await plans('joel')
    for (const who of [...LOCKED_OUT, 'joel', 'daniel', 'esther']) await expectRefused(end(who, plan))
    await ok(end('mei', plan))
    await ok(end('rachel', plan))
    expect(await plans('joel')).toEqual([])
    const all = await putPlan(sql, null)
    for (const who of ['rachel', 'esther', 'joel']) await expectRefused(end(who, all))
    await ok(end('gabriel', all))
    expect((await logged()).slice(before)).toEqual([
      { action: 'plan_made', actor_id: id('rachel'), cell_id: Lantern },
      { action: 'plan_ended', actor_id: id('mei'), cell_id: Lantern },
      { action: 'plan_ended', actor_id: id('gabriel'), cell_id: null }])
    await expectRefused(end('gabriel', crypto.randomUUID()))
  })
})

describe('marking a day', () => {
  test('today or an earlier day, never one still to come, and it can be taken back', async () => {
    const plan = await putPlan(sql, Lantern, { ago: 2 })
    for (const n of [1, 3]) await ok(read('joel', plan, n))
    for (const n of [4, 5]) await expectRefused(read('joel', plan, n))
    for (const n of [0, 6, -1]) expect((await read('joel', plan, n)).error).not.toBeNull()
    expect((await seen('joel', plan)).days.map((d) => d.read)).toEqual([true, false, true, false, false])
    await ok(as('joel').from('plan_reads').delete().eq('plan_id', plan).eq('n', 1))
    expect(await readers(plan, 1)).toEqual([])
    const later = await putPlan(sql, null, { ago: -3 })
    for (const who of ['joel', 'gabriel']) await expectRefused(read(who, later, 1))
  })
  test('marking twice, as the app sends it, keeps one', async () => {
    const plan = await putPlan(sql, Lantern)
    for (let i = 0; i < 2; i++) await ok(as('joel').from('plan_reads').upsert({ plan_id: plan, n: 1 }, { ignoreDuplicates: true }))
    expect(await readers(plan, 1)).toEqual(['joel'])
  })
  test('someone paused, or anyone but a developer while it is switched off, cannot take back a mark', async () => {
    const plan = await putPlan(sql, null)
    await putRead(sql, plan, 1, id('pat'), id('joel'), id('gabriel'))
    const back = (who) => as(who).from('plan_reads').delete().eq('plan_id', plan)
    await back('pat')
    await inside('pat', 'delete from plan_reads')
    expect(await readers(plan, 1)).toEqual(['gabriel', 'joel', 'pat'])
    await switched(false)
    try {
      for (const who of ['joel', 'gabriel']) await back(who)
      await inside('joel', 'delete from plan_reads')
      expect(await readers(plan, 1)).toEqual(['joel', 'pat'])
    } finally { await switched(true) }
    await ok(back('joel'))
    expect(await readers(plan, 1)).toEqual(['pat'])
  })
  test("nobody marks for someone else, takes theirs back, or marks another cell's plan", async () => {
    const plan = await putPlan(sql, Lantern)
    await ok(read('joel', plan, 1))
    for (const who of ['hannah', 'rachel', 'gabriel', ...LOCKED_OUT]) {
      await expectRefused(as(who).from('plan_reads').insert({ plan_id: plan, n: 1, person_id: id('hannah') }))
      await as(who).from('plan_reads').delete().eq('person_id', id('joel'))
    }
    // Mei is a developer in Cedar: she can look after this one, but is not one of its readers.
    for (const who of ['olive', 'daniel', 'mei', ...LOCKED_OUT]) await expectRefused(read(who, plan, 1))
    await expectRefused(as('joel').from('plan_reads').update({ n: 2 }).eq('plan_id', plan))
    expect(await readers(plan, 1)).toEqual(['joel'])
  })
})

describe('nobody can find out who has read', () => {
  test('everyone sees only their own marks, leaders and developers included', async () => {
    const plan = await putPlan(sql, Lantern)
    await putRead(sql, plan, 1, id('joel'), id('hannah'), id('rachel'), id('gabriel'))
    for (const who of LANTERN) expect((await rows(who, 'plan_reads')).filter((r) => r.plan_id === plan)).toEqual([{ person_id: id(who), plan_id: plan, n: 1 }])
    for (const who of ['mei', 'olive', ...LOCKED_OUT]) expect((await rows(who, 'plan_reads')).filter((r) => r.plan_id === plan)).toEqual([])
    for (const who of ['hannah', 'rachel', 'gabriel', 'mei']) {
      expect((await as(who).from('plan_reads').select('*', { count: 'exact', head: true }).eq('person_id', id('joel'))).count).toBe(0)
      // Nor through the days, and nothing in the list says who.
      expect((await ok(as(who).from('reading_plan_days').select('n, plan_reads(person_id)').eq('plan_id', plan))).flatMap((d) => d.plan_reads).every((r) => r.person_id === id(who))).toBe(true)
      expect(JSON.stringify(await plans(who))).not.toContain(id('joel'))
    }
  })
  test('how many others have read shows only from three, and never counts yourself', async () => {
    const plan = await putPlan(sql, Lantern)
    await putRead(sql, plan, 1, id('hannah'), id('rachel'))
    for (const who of ['joel', 'gabriel', 'mei']) expect(await others(who, plan, 1), who).toBe(null)
    // Marking your own day must not show that there were two others.
    await ok(read('joel', plan, 1))
    expect(await others('joel', plan, 1)).toBe(null)
    // Someone who has not read sees three.
    expect(await others('gabriel', plan, 1)).toBe(3)
    expect(await others('hannah', plan, 1)).toBe(null)
    await ok(read('gabriel', plan, 1))
    for (const who of LANTERN) expect(await others(who, plan, 1), who).toBe(3)
    expect(await others('mei', plan, 1)).toBe(4)
    expect(await others('joel', plan, 2)).toBe(null)
  })
  test('pausing or moving someone changes no count, so it never shows whether they had read', async () => {
    const plan = await putPlan(sql, Lantern)
    await putRead(sql, plan, 1, id('hannah'), id('rachel'), id('gabriel'))
    // Hannah has read day 1 and not day 2. Either way the numbers stay as they were.
    await putRead(sql, plan, 2, id('rachel'), id('gabriel'), id('pat'))
    const counts = async () => [await others('joel', plan, 1), await others('joel', plan, 2), await others('mei', plan, 1)]
    expect(await counts()).toEqual([3, 3, 3])
    for (const change of [`status = 'paused'`, `cell_id = '${Cedar}'`]) {
      await sql(`update profiles set ${change} where id = $1`, [id('hannah')])
      try { expect(await counts(), change).toEqual([3, 3, 3]) } finally { await sql(`update profiles set status = 'active', cell_id = $2 where id = $1`, [id('hannah'), Lantern]) }
    }
  })
  test('in a cell that has become small, marks of people who moved away do not give away the one who is left', async () => {
    const plan = await putPlan(sql, Lantern)
    await putRead(sql, plan, 1, id('hannah'), id('pat'), id('olive'))
    expect(await others('gabriel', plan, 1)).toBe(3)
    await sql('update profiles set cell_id = $2 where id = any($1)', [['hannah', 'pat', 'sam'].map(id), Cedar])
    try {
      // Only joel and rachel are left with gabriel, so the next to read would be one of two.
      expect(await others('gabriel', plan, 1)).toBe(null)
      await ok(read('joel', plan, 1))
      expect(await others('gabriel', plan, 1)).toBe(null)
      // Mei looks after it from outside, and there are three people for her.
      expect(await others('mei', plan, 1)).toBe(4)
    } finally { await sql('update profiles set cell_id = $2 where id = any($1)', [['hannah', 'pat', 'sam'].map(id), Lantern]) }
  })
})
