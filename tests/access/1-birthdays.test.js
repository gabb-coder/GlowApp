// Birthdays: your cell, its leaders and developers see the day and month you chose to share. Nobody else does, and only you change it.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads Lantern and Daniel leads Cedar. Esther is in Cedar and leads camp, the quizzes and worship. Gabriel and Mei are developers.
const LANTERN = ['joel', 'hannah', 'rachel']
const CEDAR = ['olive', 'ivy', 'esther', 'daniel']
const EVERYONE = [...LOCKED_OUT, ...LANTERN, ...CEDAR, 'gabriel', 'mei']
const switched = (on, key = 'birthdays') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
const table = (who) => as(who).from('birthdays')
const save = (who, month, day, person = who) => table(who).upsert({ person_id: id(person), month, day })
const put = (who, month = 5, day = 9) => sql('insert into birthdays (person_id, month, day) values ($1, $2, $3) on conflict (person_id) do update set month = $2, day = $3', [id(who), month, day])
const stored = async (who) => (await sql('select month, day from birthdays where person_id = $1', [id(who)]))[0]
const whoSees = async (person) => {
  const seen = await Promise.all(EVERYONE.map(async (who) => (await rows(who, 'birthdays')).some((b) => b.person_id === id(person))))
  return EVERYONE.filter((_, i) => seen[i]).sort()
}
const all = (...names) => names.flat().sort()

const before = { birthdays: await sql('select * from birthdays'), people: await sql('select id, cell_id, status from profiles'), replies: await sql('select * from meeting_replies') }
const reset = async () => {
  await sql('delete from birthdays')
  for (const b of before.birthdays) await sql('insert into birthdays (person_id, month, day) values ($1, $2, $3)', [b.person_id, b.month, b.day])
  for (const p of before.people) await sql('update profiles set cell_id = $2, status = $3 where id = $1 and (cell_id is distinct from $2 or status <> $3)', [p.id, p.cell_id, p.status])
}
beforeAll(() => switched(true))
beforeEach(reset)
afterAll(async () => {
  await reset()
  await switched(false)
  // Moving cell cleared these.
  for (const r of before.replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
})

describe('who sees a birthday', () => {
  test('people in the same cell, its leader and developers, and nobody else', async () => {
    await put('joel')
    expect(await whoSees('joel')).toEqual(all(LANTERN, 'gabriel', 'mei'))
    await put('olive')
    // Esther leads other things, which counts for nothing here: she sees Olive's because she is in Cedar.
    expect(await whoSees('olive')).toEqual(all(CEDAR, 'gabriel', 'mei'))
  })
  test('the youth pastor sees only what anyone in their cell sees', async () => {
    await put('joel')
    await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'pastor', p_cell: null }))
    try {
      expect(await whoSees('joel')).toEqual(all(LANTERN, 'gabriel', 'mei'))
    } finally { await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'pastor', p_cell: null })) }
  })
  test('it follows someone who changes cell', async () => {
    await put('joel')
    await sql('update profiles set cell_id = $2 where id = $1', [id('joel'), Cedar])
    expect(await whoSees('joel')).toEqual(all(CEDAR, 'joel', 'gabriel', 'mei'))
    await sql('update profiles set cell_id = null where id = $1', [id('joel')])
    // Someone else with no cell is not a cellmate.
    await sql('update profiles set cell_id = null where id = $1', [id('hannah')])
    expect(await whoSees('joel')).toEqual(all('joel', 'gabriel', 'mei'))
  })
  test('nobody sees that of someone paused or waiting, and they see nothing themselves', async () => {
    await put('joel')
    await put('hannah')
    for (const status of ['paused', 'waiting_for_parent']) {
      await sql('update profiles set status = $2 where id = $1', [id('joel'), status])
      expect(await whoSees('joel'), status).toEqual([])
      expect(await rows('joel', 'birthdays'), status).toEqual([])
    }
  })
  // Rachel is in the cell she leads, so everywhere else she would see it as a cellmate too.
  test('a leader who sits in another cell sees those of the cell they lead, until that is taken away', async () => {
    await sql('update profiles set cell_id = $2 where id = $1', [id('rachel'), Cedar])
    await put('joel')
    await put('olive')
    const area = { p_person: id('rachel'), p_area: 'cell', p_cell: Lantern }
    expect(await whoSees('joel')).toEqual(all('joel', 'hannah', 'rachel', 'gabriel', 'mei'))
    await ok(as('gabriel').rpc('take_leader_area', area))
    try {
      expect(await whoSees('joel')).toEqual(all('joel', 'hannah', 'gabriel', 'mei'))
      expect(await whoSees('olive')).toEqual(all(CEDAR, 'rachel', 'gabriel', 'mei'))
    } finally { await ok(as('gabriel').rpc('give_leader_area', area)) }
  })
  test('switched off, only you and developers see it, and only developers can share or change one', async () => {
    await put('joel')
    await switched(false)
    try {
      expect(await whoSees('joel')).toEqual(all('joel', 'gabriel', 'mei'))
      await expectRefused(save('hannah', 1, 1))
      await expectRefused(save('joel', 1, 1))
      expect(await ok(table('joel').update({ day: 1 }).eq('person_id', id('joel')).select())).toEqual([])
      expect(await stored('joel')).toEqual({ month: 5, day: 9 })
      await ok(save('mei', 1, 1))
    } finally { await switched(true) }
  })
  test('switched off, you can still take away your own, and nobody else can', async () => {
    await put('joel')
    await switched(false)
    try {
      for (const who of EVERYONE.filter((w) => w !== 'joel')) expect((await table(who).delete().eq('person_id', id('joel')).select()).data ?? [], who).toEqual([])
      await sql(`update profiles set status = 'paused' where id = $1`, [id('joel')])
      expect(await ok(table('joel').delete().eq('person_id', id('joel')).select())).toEqual([])
      await sql(`update profiles set status = 'active' where id = $1`, [id('joel')])
      expect(await stored('joel')).toEqual({ month: 5, day: 9 })
      expect(await ok(table('joel').delete().eq('person_id', id('joel')).select())).toHaveLength(1)
      expect(await stored('joel')).toBeUndefined()
    } finally { await switched(true) }
  })
  test('with cell groups off nobody sees a cellmate\'s, and you can still take away your own', async () => {
    await put('joel')
    await switched(false, 'cell_groups')
    try {
      expect(await whoSees('joel')).toEqual(all('joel', 'gabriel', 'mei'))
      await ok(table('joel').delete().eq('person_id', id('joel')))
      expect(await stored('joel')).toBeUndefined()
    } finally { await switched(true, 'cell_groups') }
  })
})

describe('sharing your own', () => {
  test('anyone with an open account can add it, change it and take it away', async () => {
    await ok(save('joel', 2, 29))
    expect(await stored('joel')).toEqual({ month: 2, day: 29 })
    await ok(save('joel', 12, 31))
    expect(await stored('joel')).toEqual({ month: 12, day: 31 })
    await ok(table('joel').delete().eq('person_id', id('joel')))
    expect(await stored('joel')).toBeUndefined()
  })
  test('nobody else can, not even a leader or a developer', async () => {
    for (const who of EVERYONE.filter((w) => w !== 'joel')) await expectRefused(save(who, 1, 1, 'joel'))
    expect(await stored('joel')).toBeUndefined()
    await put('joel')
    for (const who of EVERYONE.filter((w) => w !== 'joel')) {
      await expectRefused(save(who, 1, 1, 'joel'))
      expect((await table(who).update({ day: 1 }).eq('person_id', id('joel')).select()).data ?? [], who).toEqual([])
      expect((await table(who).delete().eq('person_id', id('joel')).select()).data ?? [], who).toEqual([])
    }
    expect(await stored('joel')).toEqual({ month: 5, day: 9 })
    // Nor handed over to someone else.
    await expectRefused(table('joel').update({ person_id: id('hannah') }).eq('person_id', id('joel')))
  })
  test('someone locked out cannot add one', async () => {
    for (const who of ['sam', 'pat', 'stranger']) await expectRefused(save(who, 1, 1))
    await expectRefused(table('nobody').insert({ person_id: id('joel'), month: 1, day: 1 }))
  })
  test('only a real day is kept, and there is nowhere to put a year', async () => {
    for (const [month, day] of [[2, 30], [4, 31], [6, 31], [9, 31], [11, 31], [1, 32], [1, 0], [0, 1], [13, 1]]) expect((await save('joel', month, day)).error.code, `${day}/${month}`).toBe('23514')
    for (const change of [{ month: null }, { day: null }]) expect((await table('joel').upsert({ person_id: id('joel'), month: 1, day: 1, ...change })).error).not.toBeNull()
    expect((await sql(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'birthdays' order by 1`)).map((c) => c.column_name)).toEqual(['day', 'month', 'person_id'])
  })
  test('nothing about it goes into the log', async () => {
    const count = () => sql('select count(*) from activity_log')
    const was = await count()
    await ok(save('joel', 3, 3))
    await ok(table('joel').delete().eq('person_id', id('joel')))
    expect(await count()).toEqual(was)
  })
})
