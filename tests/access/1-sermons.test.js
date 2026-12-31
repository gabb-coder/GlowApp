// Sermon notes: who writes a message, who reads it, and that your own notes are yours alone.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, inside, ok, rows, sql } from './world.js'
import { putSermon } from './news.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const MEMBERS = ['joel', 'hannah', 'olive', 'rachel', 'daniel']
const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'sermon_notes'`, [on])
const old = (await sql('select id from sermons')).map((r) => r.id)
const clear = async () => {
  await sql('delete from sermon_notes where sermon_id <> all($1)', [old])
  await sql('delete from sermons where id <> all($1)', [old])
}
const sermons = (who) => as(who).from('sermons')
const notes = (who) => as(who).from('sermon_notes')
const sees = async (who, sermon) => (await rows(who, 'sermons')).some((s) => s.id === sermon)
const row = async (sermon) => (await sql('select * from sermons where id = $1', [sermon]))[0]
const written = (sermon) => sql('select p.name, n.body from sermon_notes n join profiles p on p.id = n.person_id where sermon_id = $1 order by 1', [sermon])
const logged = () => sql(`select action, actor_id, person_id, details from activity_log where action like 'sermon_%' order by id`)
const NEW = { day: '2027-01-02', title: 'Built on the rock', speaker: 'Pastor Lim', passage: 'Matthew 7:24-27', outline: 'Hear\n- and do' }

beforeAll(async () => {
  await switched(true)
  await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'sermons' }))
})
beforeEach(clear)
afterAll(async () => {
  await clear()
  await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'sermons' }))
  await switched(false)
})

describe('messages', () => {
  test('a draft is seen only by whoever writes them, and a published one by everyone', async () => {
    const [draft, open] = [await putSermon(sql, { published: false }), await putSermon(sql)]
    for (const who of ['esther', 'gabriel', 'mei']) for (const s of [draft, open]) expect(await sees(who, s), who).toBe(true)
    for (const who of MEMBERS) expect([await sees(who, draft), await sees(who, open)], who).toEqual([false, true])
    for (const who of LOCKED_OUT) for (const s of [draft, open]) expect(await sees(who, s), who).toBe(false)
  })
  test('only sermon leaders and developers write, change, publish and delete them', async () => {
    const sermon = await putSermon(sql, { published: false })
    const before = await row(sermon)
    for (const who of [...LOCKED_OUT, ...MEMBERS]) {
      await expectRefused(sermons(who).insert(NEW))
      for (const call of [sermons(who).update({ title: 'Changed' }), sermons(who).update({ published_at: 'now' }), sermons(who).delete()]) {
        expect((await call.eq('id', sermon).select('id')).data ?? []).toEqual([])
      }
    }
    expect(await row(sermon)).toEqual(before)
    for (const who of ['esther', 'mei']) {
      const mine = crypto.randomUUID()
      await ok(sermons(who).insert({ id: mine, ...NEW }))
      expect(await row(mine)).toMatchObject({ title: 'Built on the rock', published_at: null })
      expect(await sees('joel', mine)).toBe(false)
      expect(await ok(sermons(who).update({ published_at: '2001-01-01' }).eq('id', mine).select('id'))).toHaveLength(1)
      expect(await sees('joel', mine)).toBe(true)
      // The time is the database's.
      expect(new Date((await row(mine)).published_at).getFullYear()).toBeGreaterThan(2020)
      await ok(sermons(who).delete().eq('id', mine))
      expect(await row(mine)).toBeUndefined()
    }
  })
  test('not once they are only a member, whatever areas they still have', async () => {
    const draft = await putSermon(sql, { published: false })
    await sql(`update profiles set level = 'member' where id = $1`, [id('esther')])
    try {
      await expectRefused(sermons('esther').insert(NEW))
      expect(await sees('esther', draft)).toBe(false)
      for (const call of [sermons('esther').update({ title: 'Changed' }), sermons('esther').delete()]) expect(await ok(call.eq('id', draft).select('id'))).toEqual([])
    } finally { await sql(`update profiles set level = 'leader' where id = $1`, [id('esther')]) }
    expect(await row(draft)).toMatchObject({ title: 'Built on the rock' })
    await ok(sermons('esther').insert(NEW))
  })
  test('a published one never becomes a draft again, and can be corrected', async () => {
    const sermon = await putSermon(sql)
    const at = (await row(sermon)).published_at
    for (const who of ['esther', 'gabriel']) await expectRefused(sermons(who).update({ published_at: null }).eq('id', sermon))
    await ok(sermons('esther').update({ title: 'Corrected', published_at: '2030-01-01' }).eq('id', sermon))
    expect(await row(sermon)).toMatchObject({ title: 'Corrected', published_at: at })
  })
  test('empty, long and odd ones are refused', async () => {
    for (const bad of [{ title: ' ' }, { title: 'x'.repeat(81) }, { title_zh: '字'.repeat(81) }, { speaker: 'x'.repeat(81) }, { passage: 'x'.repeat(81) }, { outline: 'x'.repeat(6001) }, { outline_zh: '字'.repeat(6001) }, { day: '0002-01-01' }]) {
      expect((await sermons('esther').insert({ ...NEW, ...bad })).error.code, Object.keys(bad)[0]).toBe('23514')
    }
    await ok(sermons('esther').insert({ ...NEW, outline: 'x'.repeat(6000) }))
  })
  test('publishing, correcting and deleting are logged, and drafts are not until they are deleted', async () => {
    const before = (await logged()).length
    const sermon = crypto.randomUUID()
    await ok(sermons('esther').insert({ id: sermon, ...NEW }))
    await ok(sermons('esther').update({ title: 'Another' }).eq('id', sermon))
    await ok(sermons('esther').update({ published_at: 'now' }).eq('id', sermon))
    await ok(sermons('mei').update({ title: 'Built on the rock' }).eq('id', sermon))
    await ok(sermons('gabriel').delete().eq('id', sermon))
    expect((await logged()).slice(before)).toEqual([['sermon_published', 'esther'], ['sermon_changed', 'mei'], ['sermon_deleted', 'gabriel']]
      .map(([action, who]) => ({ action, actor_id: id(who), person_id: null, details: { day: '2027-01-02' } })))
  })
})

describe('your own notes', () => {
  test('are seen by nobody else: not leaders, not whoever writes messages, not developers', async () => {
    const sermon = await putSermon(sql)
    for (const who of ['joel', 'hannah', 'rachel', 'esther', 'gabriel']) await ok(notes(who).insert({ sermon_id: sermon, body: `By ${who}` }))
    for (const who of ['joel', 'hannah', 'rachel', 'esther', 'gabriel']) {
      expect((await rows(who, 'sermon_notes')).filter((n) => n.sermon_id === sermon)).toMatchObject([{ person_id: id(who), body: `By ${who}` }])
    }
    for (const who of ['rachel', 'esther', 'gabriel', 'mei', 'hannah', ...LOCKED_OUT]) {
      expect((await notes(who).select().eq('person_id', id('joel'))).data ?? [], who).toEqual([])
      expect((await notes(who).select('*', { count: 'exact', head: true }).eq('person_id', id('joel'))).count ?? 0, who).toBe(0)
    }
    // Nor through the message they belong to.
    expect((await ok(sermons('mei').select('id, sermon_notes(body)').eq('id', sermon)))[0].sermon_notes).toEqual([])
  })
  test('nobody can write, change or delete them for someone else', async () => {
    const sermon = await putSermon(sql)
    await ok(notes('joel').insert({ sermon_id: sermon, body: 'Mine' }))
    for (const who of ['hannah', 'rachel', 'esther', 'gabriel', ...LOCKED_OUT]) {
      await expectRefused(notes(who).insert({ sermon_id: sermon, body: 'Theirs', person_id: id('olive') }))
      await notes(who).update({ body: 'Changed' }).eq('person_id', id('joel'))
      await notes(who).delete().eq('person_id', id('joel'))
    }
    for (const change of [{ person_id: id('olive') }, { sermon_id: old[0] }, { updated_at: '2001-01-01' }]) await expectRefused(notes('joel').update(change).eq('sermon_id', sermon))
    expect(await written(sermon)).toEqual([{ name: 'joel', body: 'Mine' }])
  })
  test('can be changed and deleted by you, and an old version replaces nothing', async () => {
    const sermon = await putSermon(sql)
    const [{ updated_at: first }] = await ok(notes('joel').insert({ sermon_id: sermon, body: 'One' }).select('updated_at'))
    const change = (body, version) => ok(notes('joel').update({ body }).eq('sermon_id', sermon).eq('updated_at', version).select('updated_at'))
    const [{ updated_at: second }] = await change('Two', first)
    expect(second).not.toBe(first)
    expect(await change('From an old phone', first)).toEqual([])
    expect(await written(sermon)).toEqual([{ name: 'joel', body: 'Two' }])
    await ok(notes('joel').delete().eq('sermon_id', sermon))
    expect(await written(sermon)).toEqual([])
  })
  test('stay as they are while you are paused, or while it is switched off', async () => {
    const sermon = await putSermon(sql)
    for (const who of ['pat', 'joel']) await sql('insert into sermon_notes (person_id, sermon_id, body) values ($1, $2, $3)', [id(who), sermon, 'Mine'])
    const both = [{ name: 'joel', body: 'Mine' }, { name: 'pat', body: 'Mine' }]
    const change = async (who) => {
      await inside(who, `update sermon_notes set body = 'Changed'; delete from sermon_notes`)
      await notes(who).update({ body: 'Changed' }).eq('sermon_id', sermon)
      await notes(who).delete().eq('sermon_id', sermon)
    }
    await change('pat')
    expect(await written(sermon)).toEqual(both)
    await switched(false)
    try { await change('joel') } finally { await switched(true) }
    expect(await written(sermon)).toEqual(both)
    await change('joel')
    expect(await written(sermon)).toEqual([both[1]])
  })
  test('are only for a published message, and people with an open account', async () => {
    const [draft, open] = [await putSermon(sql, { published: false }), await putSermon(sql)]
    for (const who of ['joel', 'esther', 'gabriel']) await expectRefused(notes(who).insert({ sermon_id: draft, body: 'x' }))
    for (const who of LOCKED_OUT) await expectRefused(notes(who).insert({ sermon_id: open, body: 'x' }))
    for (const body of ['  ', 'x'.repeat(5001)]) expect((await notes('joel').insert({ sermon_id: open, body })).error.code).toBe('23514')
    await ok(notes('joel').insert({ sermon_id: open, body: '字'.repeat(5000) }))
  })
  test('a message with notes cannot be deleted, and can once they are gone', async () => {
    const sermon = await putSermon(sql)
    await ok(notes('joel').insert({ sermon_id: sermon, body: 'Mine' }))
    for (const who of ['esther', 'gabriel']) expect((await sermons(who).delete().eq('id', sermon)).error.code).toBe('23503')
    expect(await written(sermon)).toHaveLength(1)
    await ok(notes('joel').delete().eq('sermon_id', sermon))
    expect(await ok(sermons('esther').delete().eq('id', sermon).select('id'))).toHaveLength(1)
  })
})

test('switched off, only developers can use it, and nothing is lost', async () => {
  const sermon = await putSermon(sql)
  await ok(notes('joel').insert({ sermon_id: sermon, body: 'Mine' }))
  await switched(false)
  try {
    for (const who of ['joel', 'esther']) {
      expect(await rows(who, 'sermons')).toEqual([])
      expect(await rows(who, 'sermon_notes')).toEqual([])
      await expectRefused(notes(who).insert({ sermon_id: sermon, body: 'x' }))
      await expectRefused(sermons(who).insert(NEW))
    }
    expect(await sees('gabriel', sermon)).toBe(true)
    await ok(sermons('mei').insert(NEW))
  } finally { await switched(true) }
  expect(await rows('joel', 'sermon_notes')).toMatchObject([{ body: 'Mine' }])
})
