// Announcements: who sees one, who may post where, and what is logged.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'
import { putNews } from './news.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads Lantern and Daniel leads Cedar. Gabriel and Mei are developers. Esther leads camp, quizzes and worship.
const LANTERN = ['joel', 'hannah', 'rachel']
const CEDAR = ['olive', 'ivy', 'esther', 'daniel']
const EVERYONE = [...LANTERN, ...CEDAR, 'gabriel', 'mei']
const switched = (on, key = 'announcements') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
const old = (await sql('select id from announcements')).map((r) => r.id)
const clear = () => sql('delete from announcements where id <> all($1)', [old])
const table = (who) => as(who).from('announcements')
const list = async (who) => {
  const { data, error } = await as(who).rpc('news')
  if (error && error.code !== '42501') throw new Error(error.message)
  return data ?? []
}
const row = async (post) => (await sql('select * from announcements where id = $1', [post]))[0]
const day = async (ahead) => (await sql('select (private.today() + $1::int)::text as day', [ahead]))[0].day
const post = (who, cell, more = {}) => table(who).insert({ cell_id: cell, title: 'Bring a friend', words: 'This Friday.', ...more })
const logged = () => sql(`select action, actor_id, person_id, cell_id, details from activity_log where action like 'news_%' order by id`)
const replies = await sql('select * from meeting_replies')
const cellsWere = (await sql(`select is_on from feature_switches where key = 'cell_groups'`))[0].is_on

beforeAll(async () => {
  await switched(true)
  await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'announcements' }))
})
beforeEach(clear)
afterAll(async () => {
  await clear()
  // Moving cell cleared these.
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
  await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'announcements' }))
  await switched(false)
  await switched(cellsWere, 'cell_groups')
})

// On both ways in: the list, and the table behind it.
const expectSees = async (who, news, yes) => {
  expect((await list(who)).some((n) => n.id === news), `${who} list`).toBe(yes)
  expect((await rows(who, 'announcements', 'id')).some((n) => n.id === news), `${who} table`).toBe(yes)
}

describe('who sees one', () => {
  test('one for a cell is seen by that cell and developers, not by other cells or anyone locked out', async () => {
    const news = await putNews(sql, id('rachel'), Lantern)
    for (const who of [...LANTERN, 'gabriel', 'mei']) await expectSees(who, news, true)
    for (const who of [...CEDAR, ...LOCKED_OUT]) await expectSees(who, news, false)
    expect((await list('joel'))[0]).toMatchObject({ title: 'Bring a friend', words: 'This Friday.', cell_name: 'Lantern', by_name: 'rachel', minds: false, is_over: false })
  })
  test('one for everyone is seen in every cell, not by anyone locked out', async () => {
    const news = await putNews(sql, id('esther'), null)
    for (const who of EVERYONE) await expectSees(who, news, true)
    for (const who of LOCKED_OUT) await expectSees(who, news, false)
    expect((await list('joel'))[0]).toMatchObject({ cell_id: null, cell_name: null, by_name: 'esther' })
  })
  test('a leader of a cell sees it even when they are not in it, and someone who moves leaves the old one behind', async () => {
    const news = await putNews(sql, id('gabriel'), Lantern)
    await sql('update profiles set cell_id = $2 where id = any($1)', [[id('rachel'), id('hannah')], Cedar])
    try {
      await expectSees('rachel', news, true)
      await expectSees('hannah', news, false)
    } finally { await sql('update profiles set cell_id = $2 where id = any($1)', [[id('rachel'), id('hannah')], Lantern]) }
  })
  test('on its last day everyone still sees it, and after that only whoever could post it', async () => {
    const [last, past, all] = [await putNews(sql, id('rachel'), Lantern, { days: 0 }), await putNews(sql, id('rachel'), Lantern, { days: -1 }), await putNews(sql, id('esther'), null, { days: -1 })]
    await expectSees('joel', last, true)
    for (const who of ['rachel', 'gabriel']) await expectSees(who, past, true)
    for (const who of ['joel', 'hannah', 'esther', 'daniel', 'olive']) await expectSees(who, past, false)
    for (const who of ['esther', 'mei']) await expectSees(who, all, true)
    for (const who of ['joel', 'rachel', 'daniel']) await expectSees(who, all, false)
    expect((await list('rachel')).find((n) => n.id === past)).toMatchObject({ is_over: true, minds: true })
  })
  test('switched off, only developers see it. With cell groups off, only what is for everyone', async () => {
    const [cell, all] = [await putNews(sql, id('rachel'), Lantern), await putNews(sql, id('esther'), null)]
    await switched(false)
    try {
      for (const who of ['joel', 'rachel', 'esther']) for (const news of [cell, all]) await expectSees(who, news, false)
      for (const [who, where] of [['rachel', Lantern], ['esther', null]]) await expectRefused(post(who, where))
      await expectSees('gabriel', cell, true)
      await ok(post('gabriel', Lantern))
    } finally { await switched(true) }
    await switched(false, 'cell_groups')
    try {
      for (const who of ['joel', 'rachel']) { await expectSees(who, cell, false); await expectSees(who, all, true) }
      await expectRefused(post('rachel', Lantern))
      await expectSees('mei', cell, true)
    } finally { await switched(true, 'cell_groups') }
  })
  test('the poster is named only while they are here, and nobody can read the rest of the table', async () => {
    const news = await putNews(sql, id('pat'), Lantern)
    expect((await list('joel')).find((n) => n.id === news)).toMatchObject({ by_name: null })
    for (const who of ['joel', 'rachel', 'gabriel']) {
      for (const column of ['person_id', 'title', 'words', 'cell_id', '*']) await expectRefused(table(who).select(column))
    }
  })
})

describe('who may post', () => {
  test('to a cell: its leader and developers', async () => {
    for (const who of ['rachel', 'gabriel', 'mei']) await ok(post(who, Lantern))
    for (const who of [...LOCKED_OUT, 'joel', 'hannah', 'daniel', 'olive', 'esther']) await expectRefused(post(who, Lantern))
    expect((await sql('select person_id from announcements where id <> all($1)', [old])).map((r) => r.person_id).sort()).toEqual([id('rachel'), id('gabriel'), id('mei')].sort())
  })
  test('to everyone: a leader who looks after announcements, and developers', async () => {
    for (const who of ['esther', 'gabriel']) await ok(post(who, null))
    for (const who of [...LOCKED_OUT, 'joel', 'rachel', 'daniel']) await expectRefused(post(who, null))
  })
  test('not once they are only a member, or the area is taken away', async () => {
    await sql(`update profiles set level = 'member' where id = any($1)`, [[id('esther'), id('rachel')]])
    try {
      await expectRefused(post('esther', null))
      await expectRefused(post('rachel', Lantern))
    } finally { await sql(`update profiles set level = 'leader' where id = any($1)`, [[id('esther'), id('rachel')]]) }
    await ok(post('esther', null))
  })
  test('nobody can post in the name of someone else', async () => {
    for (const who of ['rachel', 'gabriel']) await expectRefused(post(who, Lantern, { person_id: id('joel') }))
  })
  test('it shows for 14 days unless told otherwise, and for 60 at most', async () => {
    const news = crypto.randomUUID()
    await ok(post('rachel', Lantern, { id: news }))
    expect((await list('joel')).find((n) => n.id === news)).toMatchObject({ shown_until: await day(14) })
    await ok(post('rachel', Lantern, { shown_until: await day(60) }))
    for (const ahead of [61, -1]) expect((await post('rachel', Lantern, { shown_until: await day(ahead) })).error).toMatchObject({ code: '22023', hint: 'last_day' })
    expect((await table('rachel').update({ shown_until: await day(61) }).eq('id', news)).error.code).toBe('22023')
  })
  test('empty words and long ones are refused, and spaces are tidied', async () => {
    for (const bad of [{ title: '  ' }, { words: ' \n ' }, { title: 'x'.repeat(81) }, { words: 'x'.repeat(1001) }, { title_zh: '字'.repeat(81) }, { words_zh: '字'.repeat(1001) }]) {
      expect((await post('rachel', Lantern, bad)).error.code).toBe('23514')
    }
    await ok(post('rachel', Lantern, { title: '  Hello ', words: '\nLine one\n\nLine two\n ', words_zh: ' 你好 ' }))
    expect((await list('joel'))[0]).toMatchObject({ title: 'Hello', words: 'Line one\n\nLine two', words_zh: '你好' })
  })
})

describe('changing one and taking it down', () => {
  // A refused change is an error or touches nothing.
  async function expectNoChange(call, news) {
    const before = await row(news)
    const { data } = await call.select('id')
    expect(data ?? []).toEqual([])
    expect(await row(news)).toEqual(before)
  }
  test('only by whoever could post it there', async () => {
    for (const [news, may, mayNot] of [
      [await putNews(sql, id('gabriel'), Lantern), ['rachel', 'mei'], [...LOCKED_OUT, 'joel', 'daniel', 'esther', 'olive']],
      [await putNews(sql, id('gabriel'), null), ['esther', 'mei'], [...LOCKED_OUT, 'joel', 'daniel', 'rachel', 'olive']],
    ]) {
      for (const who of mayNot) {
        await expectNoChange(table(who).update({ words: 'Changed' }).eq('id', news), news)
        await expectNoChange(table(who).delete().eq('id', news), news)
      }
      for (const who of may) expect(await ok(table(who).update({ words: `By ${who}` }).eq('id', news).select('id'))).toEqual([{ id: news }])
      expect((await row(news)).words).toBe(`By ${may.at(-1)}`)
      expect(await ok(table(may[0]).delete().eq('id', news).select('id'))).toEqual([{ id: news }])
      expect(await row(news)).toBeUndefined()
    }
  })
  test('it cannot move to other people, or get another poster or date, not even by a developer', async () => {
    const news = await putNews(sql, id('rachel'), Lantern)
    for (const who of ['rachel', 'gabriel']) {
      for (const change of [{ cell_id: null }, { cell_id: Cedar }, { person_id: id('joel') }, { created_at: '2020-01-01' }, { id: crypto.randomUUID() }]) {
        await expectRefused(table(who).update(change).eq('id', news))
      }
    }
  })
  test('the words of an old one can be put right without a new day', async () => {
    const news = await putNews(sql, id('rachel'), Lantern, { days: -3 })
    expect(await ok(table('rachel').update({ words: 'Put right' }).eq('id', news).select('id'))).toHaveLength(1)
    expect((await table('rachel').update({ shown_until: await day(-1) }).eq('id', news)).error.code).toBe('22023')
    expect(await ok(table('rachel').update({ shown_until: await day(3) }).eq('id', news).select('id'))).toHaveLength(1)
    await expectSees('joel', news, true)
  })
  test("someone else's is logged, without what it said, and your own is not", async () => {
    const before = (await logged()).length
    const mine = await putNews(sql, id('rachel'), Lantern)
    await ok(table('rachel').update({ words: 'Changed' }).eq('id', mine))
    await ok(table('rachel').delete().eq('id', mine))
    expect(await logged()).toHaveLength(before)
    const [cell, all] = [await putNews(sql, id('gabriel'), Lantern, { title: 'Secret title' }), await putNews(sql, null, null)]
    await ok(table('rachel').update({ words: 'Changed' }).eq('id', cell))
    await ok(table('rachel').update({ words: 'Changed' }).eq('id', cell)) // the same again is not a change
    await ok(table('rachel').delete().eq('id', cell))
    await ok(table('esther').delete().eq('id', all))
    expect((await logged()).slice(before)).toEqual([
      { action: 'news_changed', actor_id: id('rachel'), person_id: id('gabriel'), cell_id: Lantern, details: {} },
      { action: 'news_removed', actor_id: id('rachel'), person_id: id('gabriel'), cell_id: Lantern, details: {} },
      { action: 'news_removed', actor_id: id('esther'), person_id: null, cell_id: null, details: {} },
    ])
  })
})
