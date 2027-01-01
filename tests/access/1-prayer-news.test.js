// News about a prayer request: who can add it, who sees it, and who is told. It leaves everything as it was.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, inside, ok, rows, sql, world } from './world.js'
import { putPrayer } from './prayers.js'
import { message } from '../../supabase/functions/push/words.js'

const { Lantern } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const were = await sql('select key, is_on from feature_switches')
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const old = (await sql('select id from prayer_requests')).map((r) => r.id)
const WITH_PHONES = ['joel', 'hannah', 'rachel', 'olive', 'gabriel']
const wall = async (who) => { const { data, error } = await as(who).rpc('prayer_wall'); if (error && error.code !== '42501') throw new Error(error.message); return data ?? [] }
const news = async (who, request) => (await wall(who)).find((r) => r.id === request)?.updates.map((u) => u.words)
const add = (who, request, words = 'The exam went well.', more = {}) => as(who).from('prayer_updates').insert({ request_id: request, words, ...more })
const stored = (request) => sql('select id, words from prayer_updates where request_id = $1 order by created_at', [request])
const pray = (request, ...people) => sql('insert into prayers (request_id, person_id) select $1, unnest($2::uuid[])', [request, people.map(id)])
const waiting = (kind) => sql(`select p.name from private.notices n join profiles p on p.id = n.person_id where kind = $1 order by 1`, [kind]).then((r) => r.map((n) => n.name))
const stands = (kind) => sql(`select p.name from private.notices n join profiles p on p.id = n.person_id
  where kind = $1 and private.may_be_told(n.person_id, n.topic) and private.notice_stands(n) order by 1`, [kind]).then((r) => r.map((n) => n.name))
const answer = (who, request, text = '') => as(who).from('prayer_requests').update({ answer: text }).eq('id', request)

let request
beforeAll(() => switched(true, 'prayer_wall', 'prayer_updates', 'cell_groups', 'notifications'))
beforeEach(async () => {
  request = await putPrayer(sql, id('joel'), Lantern)
  for (const who of WITH_PHONES) await sql(`insert into private.phones (endpoint, person_id, session_id, p256dh, auth)
    select 'https://fcm.googleapis.com/fcm/send/prayer-' || $2, $1, (select id from auth.sessions where user_id = $1 limit 1), $3, $4`, [id(who), who, 'B'.repeat(87), 'A'.repeat(22)])
})
afterEach(async () => {
  await sql('delete from prayer_requests where id <> all($1)', [old])
  await sql('delete from private.phones'); await sql('delete from private.notices'); await sql('delete from private.notice_choices')
})
afterAll(async () => { for (const { key, is_on } of were) await switched(is_on, key) })

describe('who adds and sees it', () => {
  test('whoever asked adds it, and the people who see the request see it, and nobody else', async () => {
    await ok(add('joel', request))
    await ok(add('joel', request, 'Results next week.'))
    for (const who of ['joel', 'hannah', 'rachel', 'gabriel', 'mei']) expect(await news(who, request), who).toEqual(['The exam went well.', 'Results next week.'])
    for (const who of [...LOCKED_OUT, 'olive', 'ivy', 'daniel', 'esther']) {
      expect(await news(who, request), who).toBeUndefined()
      expect((await rows(who, 'prayer_updates', 'id')).filter((u) => u.id), who).toEqual([])
    }
  })
  test('nobody adds any to a request that is not theirs, not even a leader or developer', async () => {
    for (const who of [...LOCKED_OUT, 'hannah', 'rachel', 'gabriel', 'olive']) await expectRefused(add(who, request))
    expect(await stored(request)).toEqual([])
  })
  test('nobody else takes it back or changes it, and you can take back your own', async () => {
    await ok(add('joel', request))
    for (const who of ['hannah', 'rachel', 'gabriel']) await inside(who, `delete from public.prayer_updates where id = '${(await stored(request))[0].id}'`)
    for (const who of ['joel', 'gabriel']) await expectRefused(as(who).from('prayer_updates').update({ words: 'x' }).eq('request_id', request).select('id'))
    const [{ id: update, words }] = await stored(request)
    expect(words).toBe('The exam went well.')
    await ok(as('joel').from('prayer_updates').delete().eq('id', update))
    expect(await stored(request)).toEqual([])
  })
  test('on a request without a name, the news brings no name, and the table gives nothing away', async () => {
    const hidden = await putPrayer(sql, id('joel'), Lantern, { anonymous: true })
    await ok(add('joel', hidden))
    for (const who of ['hannah', 'rachel', 'gabriel']) {
      const seen = (await wall(who)).find((r) => r.id === hidden)
      expect(seen.updates).toHaveLength(1)
      expect(JSON.stringify(seen)).not.toContain(id('joel'))
      expect(seen.name).toBeNull()
      expect(Object.keys(seen.updates[0]).sort()).toEqual(['id', 'on', 'words'])
      for (const column of ['words', 'request_id', 'created_at', '*']) await expectRefused(as(who).from('prayer_updates').select(column))
    }
  })
  test('not on one that is answered or has left the wall, and never by choosing the time', async () => {
    await expectRefused(add('joel', await putPrayer(sql, id('joel'), Lantern, { answered: 1 })))
    await expectRefused(add('joel', await putPrayer(sql, id('joel'), Lantern, { daysAgo: 31 })))
    await expectRefused(add('joel', request, 'x', { created_at: '2020-01-01' }))
  })
  test('empty, long and too many are refused, even sent all at once', async () => {
    for (const bad of ['', '  ', 'x'.repeat(201)]) expect((await add('joel', request, bad)).error?.code).toBe('23514')
    const all = await Promise.all(Array.from({ length: 8 }, (_, n) => add('joel', request, `News ${n}`)))
    expect(all.filter((r) => r.error?.hint === 'enough')).toHaveLength(3)
    expect(await stored(request)).toHaveLength(5)
    // Sent again after a lost answer, the last one is there already, and not one too many.
    expect((await add('joel', request, 'News', { id: (await stored(request))[4].id })).error?.code).toBe('23505')
  })
  test('switched off, only developers see any, and nobody else can add one', async () => {
    await ok(add('joel', request))
    await switched(false, 'prayer_updates')
    try {
      expect(await news('hannah', request)).toEqual([])
      expect(await news('gabriel', request)).toHaveLength(1)
      await expectRefused(add('joel', request))
      expect(await rows('joel', 'prayer_updates', 'id')).toEqual([])
    } finally { await switched(true, 'prayer_updates') }
  })
})

describe('who is told', () => {
  test('only the people who prayed, without a name or the words, once a day', async () => {
    await pray(request, 'hannah', 'gabriel')
    await ok(add('joel', request, 'A secret thing'))
    await ok(add('joel', request, 'Another'))
    expect(await waiting('prayer_news')).toEqual(['gabriel', 'hannah'])
    const [{ f }] = await sql(`select private.notice_facts(n) f from private.notices n where person_id = $1`, [id('hannah')])
    expect(Object.keys(f)).toEqual(['at'])
    expect(message({ kind: 'prayer_news', about: request, language: 'en', facts: f })).toMatchObject({ title: 'Prayer wall', body: 'There is news about a request you prayed for.', url: '/prayer' })
  })
  test('when it is answered, once only, however often that is changed', async () => {
    await pray(request, 'hannah')
    await ok(answer('joel', request, 'I passed'))
    expect(await stands('prayer_answered')).toEqual(['hannah'])
    await sql('delete from private.notices')
    await ok(as('joel').from('prayer_requests').update({ answer: null }).eq('id', request))
    await ok(answer('joel', request))
    expect(await waiting('prayer_answered')).toEqual([])
  })
  test('news taken back before anyone was told is not told, and the next one is', async () => {
    await pray(request, 'hannah')
    await sql(`insert into prayer_updates (request_id, words, created_at) values ($1, 'Last week', now() - interval '7 days')`, [request])
    await sql('delete from private.notices'); await sql('update prayer_requests set news_told_on = null where id = $1', [request])
    await ok(add('joel', request, 'With a typo'))
    expect(await waiting('prayer_news')).toEqual(['hannah'])
    await ok(as('joel').from('prayer_updates').delete().eq('id', (await stored(request))[1].id))
    expect(await waiting('prayer_news')).toEqual([])
    await ok(add('joel', request, 'Without it'))
    expect(await stands('prayer_news')).toEqual(['hannah'])
    // Once it has gone out, taking it back does not tell them again that day.
    await sql('delete from private.notices')
    await ok(as('joel').from('prayer_updates').delete().eq('id', (await stored(request))[1].id))
    await ok(add('joel', request, 'Again'))
    expect(await waiting('prayer_news')).toEqual([])
  })
  test('an answer marked by mistake is not told, nor does one nobody heard of count as told', async () => {
    const back = () => ok(as('joel').from('prayer_requests').update({ answer: null }).eq('id', request))
    await ok(answer('joel', request)); await back()
    await pray(request, 'hannah')
    await ok(answer('joel', request))
    expect(await waiting('prayer_answered')).toEqual(['hannah'])
    await back()
    expect(await waiting('prayer_answered')).toEqual([])
    await ok(answer('joel', request))
    expect(await stands('prayer_answered')).toEqual(['hannah'])
  })
  test('not someone who took their prayer back, lost sight of the request, or does not want to hear', async () => {
    await pray(request, 'hannah', 'rachel', 'gabriel')
    await ok(as('rachel').rpc('choose_notices', { p_not_wanted: ['prayer'] }))
    await ok(add('joel', request))
    expect(await waiting('prayer_news')).toEqual(['gabriel', 'hannah'])
    await sql('delete from prayers where request_id = $1 and person_id = $2', [request, id('gabriel')])
    expect(await stands('prayer_news')).toEqual(['hannah'])
    await sql(`begin; set local session_replication_role = replica; update profiles set cell_id = '${world.cells.Cedar}' where name = 'hannah'; commit`)
    try { expect(await stands('prayer_news')).toEqual([]) } finally {
      await sql(`begin; set local session_replication_role = replica; update profiles set cell_id = '${Lantern}' where name = 'hannah'; commit`)
    }
    await sql('delete from prayer_updates where request_id = $1', [request])
    expect(await stands('prayer_news')).toEqual([])
  })
  test('nobody while it is switched off, also when an answer is marked', async () => {
    await pray(request, 'hannah')
    await switched(false, 'prayer_updates')
    try { await ok(answer('joel', request)); expect(await waiting('prayer_answered')).toEqual([]) } finally { await switched(true, 'prayer_updates') }
  })
  test('nobody can read when or whether anyone was told', async () => {
    for (const who of ['joel', 'rachel', 'gabriel']) for (const column of ['news_told_on', 'answer_told']) await expectRefused(as(who).from('prayer_requests').select(column))
    await expectRefused(as('joel').from('prayer_requests').update({ answer_told: false }).eq('id', request))
  })
})
