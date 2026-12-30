// Today's verse: the days people mark are theirs alone, and only today can be marked.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql } from './world.js'

const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'todays_verse'`, [on])
const daysOf = async (who) => (await sql(`select private.today() - read_on as ago from verse_reads where person_id = $1 order by 1`, [id(who)])).map((r) => r.ago)
const day = async (ago) => (await sql(`select (private.today() - $1::int)::text as day`, [ago]))[0].day
const mark = (who, read_on) => as(who).from('verse_reads').insert({ read_on })
const days = (who) => ok(as(who).rpc('my_verse_days'))
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const before = await sql('select * from verse_reads')

async function putBack(on) {
  await switched(on)
  await sql('delete from verse_reads')
  for (const r of before) await sql('insert into verse_reads values ($1, $2)', [r.person_id, r.read_on])
}
beforeEach(() => putBack(true))
afterAll(() => putBack(false))

describe('reading', () => {
  test('everyone sees their own days and nobody else\'s, leaders and developers included', async () => {
    for (const who of ['joel', 'hannah', 'rachel', 'mei', 'gabriel']) {
      const mine = await rows(who, 'verse_reads')
      expect(mine.length).toBeGreaterThan(0)
      expect(new Set(mine.map((r) => r.person_id))).toEqual(new Set([id(who)]))
    }
    for (const who of ['rachel', 'mei', 'gabriel', 'hannah']) {
      expect(await ok(as(who).from('verse_reads').select().eq('person_id', id('joel')))).toEqual([])
    }
  })
  test('someone waiting for a parent or paused does not even see their own', async () => {
    for (const who of ['sam', 'pat']) {
      expect(await daysOf(who)).toEqual([1])
      expect(await rows(who, 'verse_reads')).toEqual([])
      expect(await days(who)).toMatchObject({ before: 0, lit: [] })
    }
  })
  test('days in a row are counted up to yesterday and stop at a gap', async () => {
    expect(await days('joel')).toEqual({ today: await day(0), before: 3, lit: [await day(5), await day(3), await day(2), await day(1)] })
    expect(await days('hannah')).toMatchObject({ before: 1 })
    expect(await days('olive')).toEqual({ today: await day(0), before: 0, lit: [] })
    // Missing yesterday starts again, and the last week goes back six days.
    await sql('delete from verse_reads where person_id = $1', [id('hannah')])
    await sql('insert into verse_reads select $1, private.today() - ago from unnest(array[2, 6, 7]) as ago', [id('hannah')])
    expect(await days('hannah')).toMatchObject({ before: 0, lit: [await day(6), await day(2)] })
  })
  test('someone not signed in cannot ask', async () => {
    await expectRefused(as('nobody').rpc('my_verse_days'))
  })
})

describe('marking', () => {
  test('today can be marked and taken back, for yourself', async () => {
    await ok(mark('joel', await day(0)))
    expect(await daysOf('joel')).toEqual([0, 1, 2, 3, 5])
    // The three days before stay three: today is counted by the app.
    expect(await days('joel')).toMatchObject({ before: 3 })
    await ok(as('joel').from('verse_reads').delete().eq('read_on', await day(0)))
    expect(await daysOf('joel')).toEqual([1, 2, 3, 5])
  })
  test('marking twice, as the app sends it, keeps one', async () => {
    for (let i = 0; i < 2; i++) await ok(as('joel').from('verse_reads').upsert({ read_on: await day(0) }, { ignoreDuplicates: true }))
    expect(await daysOf('joel')).toEqual([0, 1, 2, 3, 5])
  })
  test('no other day can be marked, moved or taken back, even by a developer', async () => {
    for (const who of ['joel', 'rachel', 'gabriel']) {
      const had = await daysOf(who)
      for (const ago of [4, 30, -1]) await expectRefused(mark(who, await day(ago)))
      await ok(as(who).from('verse_reads').delete().eq('read_on', await day(1)))
      await expectRefused(as(who).from('verse_reads').update({ read_on: await day(4) }).eq('read_on', await day(1)))
      expect(await daysOf(who)).toEqual(had)
    }
  })
  test("nobody can mark for someone else, or take theirs back", async () => {
    await ok(mark('joel', await day(0)))
    for (const who of ['nobody', 'hannah', 'rachel', 'gabriel']) {
      await expectRefused(as(who).from('verse_reads').insert({ person_id: id('olive'), read_on: await day(0) }))
      await as(who).from('verse_reads').delete().eq('person_id', id('joel'))
    }
    expect(await daysOf('olive')).toEqual([])
    expect(await daysOf('joel')).toEqual([0, 1, 2, 3, 5])
  })
  test('nobody without an open account can mark', async () => {
    for (const who of LOCKED_OUT) await expectRefused(mark(who, await day(0)))
    expect(await sql('select 1 from verse_reads where read_on = private.today()')).toEqual([])
  })
})

test('switched off, the database closes it to everyone but developers', async () => {
  await switched(false)
  for (const who of ['joel', 'rachel']) {
    expect(await rows(who, 'verse_reads')).toEqual([])
    expect(await days(who)).toMatchObject({ before: 0, lit: [] })
    await expectRefused(mark(who, await day(0)))
  }
  await ok(mark('mei', await day(0)))
  expect(await daysOf('mei')).toEqual([0, 1])
  // Nothing is lost while it is off.
  await switched(true)
  expect(await days('joel')).toMatchObject({ before: 3 })
})

test('only a developer can switch it', async () => {
  for (const who of [...LOCKED_OUT, 'joel', 'rachel']) {
    await as(who).from('feature_switches').update({ is_on: false }).eq('key', 'todays_verse')
    expect(await sql(`select is_on from feature_switches where key = 'todays_verse'`)).toEqual([{ is_on: true }])
  }
})

test('the day is Malaysian', async () => {
  expect((await day(0))).toBe(new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10))
})
