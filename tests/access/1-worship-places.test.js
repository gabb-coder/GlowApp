// Worship with more than one person in a part: each place keeps its own person, answer and swap.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { addPlace, giveParts, putService } from './worship.js'
import { as, expectRefused, id, ok, rows, sql } from './world.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel and Daniel lead cells. Esther leads worship.
const NOT_PLANNERS = [...LOCKED_OUT, 'joel', 'rachel', 'daniel']
const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'worship_schedule'`, [on])
const seen = async (who, service) => (await ok(as(who).rpc('worship_schedule', { p_from: service.day, p_to: service.day }))).find((s) => s.id === service.id)
const team = async (who, service, part = 'keyboard') => (await seen(who, service)).team.filter((p) => p.part === part).map((p) => [p.place, p.name, p.coming])
const stored = async (service, part = 'keyboard') => Object.fromEntries((await sql(`select r.place, p.name, r.coming from worship_roster r left join profiles p on p.id = r.person_id
  where service_id = $1 and part = $2 order by place`, [service.id, part])).map((r) => [r.place, [r.name, r.coming]]))
const answer = (who, service, coming) => as(who).from('worship_roster').update({ coming }).eq('service_id', service.id).select('part, place')
const swappers = async (who, service, p_part = 'keyboard') => (await ok(as(who).rpc('who_could_swap', { p_service: service.id, p_part }))).map((p) => [p.name, p.state])
const askTo = (who, service, person, p_part = 'keyboard') => as(who).rpc('ask_to_swap', { p_service: service.id, p_part, p_person: id(person) })
const reply = (who, service, p_yes, p_place, p_part = 'keyboard') => as(who).rpc('answer_swap', { p_service: service.id, p_part, p_yes, ...(p_place && { p_place }) })
const save = (who, service, p_changes, p_send = false) => as(who).rpc('save_roster', { p_service: service.id, p_changes, p_send })
const change = (place, was, who, part = 'keyboard') => ({ part, place, was: was && was !== 'none' ? id(was) : was, who: who && who !== 'none' ? id(who) : who })
const asks = (service) => sql(`select w.place, p.name, w.refused from private.worship_swaps w join profiles p on p.id = w.person_id where service_id = $1 order by 1, 2`, [service.id])

const before = (await sql('select id from worship_services')).map((s) => s.id)
const clear = async () => {
  await sql('delete from worship_services where id <> all($1)', [before])
  await sql('delete from worship_away where person_id <> $1', [id('pat')])
  await sql('delete from worship_parts where person_id <> $1', [id('gabriel')])
}
let service, draft
// Joel and Ivy both play keyboard on this one. Hannah and Olive could.
beforeAll(() => switched(true))
beforeEach(async () => {
  await clear()
  for (const who of ['joel', 'ivy', 'hannah', 'olive', 'pat', 'rachel', 'daniel']) await giveParts(sql, id(who), ['keyboard'])
  service = await putService(sql, { roster: { keyboard: id('joel') } })
  await addPlace(sql, service, 'keyboard', id('ivy'))
  draft = await putService(sql, { days: 10, sent: false, roster: { keyboard: id('joel') } })
  await addPlace(sql, draft, 'keyboard', id('ivy'))
})
afterAll(async () => { await clear(); await switched(false) })

describe('the second place', () => {
  test('everyone sees both people, and nobody without an open account sees either', async () => {
    for (const who of ['olive', 'daniel', 'esther']) expect(await team(who, service)).toEqual([[1, 'joel', null], [2, 'ivy', null]])
    for (const who of LOCKED_OUT.slice(1)) expect(await seen(who, service)).toBeUndefined()
    await expectRefused(as('nobody').rpc('worship_schedule', { p_from: service.day, p_to: service.day }))
    expect(await seen('ivy', draft)).toBeUndefined()
  })
  test('people read only their own place', async () => {
    const places = async (who) => (await rows(who, 'worship_roster')).filter((r) => r.service_id === service.id).map((r) => [r.part, r.place])
    expect(await places('ivy')).toEqual([['keyboard', 2]])
    expect(await places('joel')).toEqual([['keyboard', 1]])
    for (const who of ['hannah', 'rachel', 'daniel', ...LOCKED_OUT]) expect(await places(who)).toEqual([])
    expect((await places('esther')).filter(([part]) => part === 'keyboard')).toEqual([['keyboard', 1], ['keyboard', 2]])
  })
  test('is answered only by whoever is in it', async () => {
    for (const who of [...LOCKED_OUT.slice(1), 'hannah', 'rachel', 'esther', 'gabriel']) expect(await ok(answer(who, service, true)), who).toEqual([])
    await expectRefused(answer('nobody', service, true))
    // Joel's answer reaches only his own, even when he names the other.
    expect(await ok(answer('joel', service, true).eq('place', 2))).toEqual([])
    expect(await ok(answer('ivy', service, false))).toEqual([{ part: 'keyboard', place: 2 }])
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', false] })
    expect(await ok(answer('ivy', draft, true))).toEqual([])
  })
  test('two people answering at once are both heard', async () => {
    const said = await Promise.all([answer('joel', service, true), answer('ivy', service, false)])
    for (const { error } of said) expect(error).toBeNull()
    expect(await stored(service)).toEqual({ 1: ['joel', true], 2: ['ivy', false] })
  })
  test('shows as needed when its person cannot come, to all but them and worship leaders, and the first place stays', async () => {
    await ok(answer('ivy', service, false))
    for (const who of ['joel', 'olive', 'daniel']) expect(await team(who, service)).toEqual([[1, 'joel', null], [2, null, null]])
    for (const who of ['ivy', 'esther', 'gabriel']) expect(await team(who, service)).toEqual([[1, 'joel', null], [2, 'ivy', false]])
  })
  test('a new day asks both again and ends every ask', async () => {
    await ok(answer('joel', service, true))
    await ok(answer('ivy', service, false))
    await ok(askTo('ivy', service, 'hannah'))
    const [{ starts_at }] = await sql('select starts_at from worship_services where id = $1', [service.id])
    await ok(as('esther').from('worship_services').update({ starts_at: new Date(+starts_at + 864e5).toISOString(), rehearsal_at: null }).eq('id', service.id).select())
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', null] })
    expect(await asks(service)).toEqual([])
  })
})

describe('swapping one of two', () => {
  beforeEach(() => ok(answer('ivy', service, false)))

  test('the second place is taken over, and the first is left alone', async () => {
    await ok(answer('joel', service, true))
    expect(await swappers('ivy', service)).toEqual([['daniel', 'free'], ['hannah', 'free'], ['olive', 'free'], ['rachel', 'free']])
    await ok(askTo('ivy', service, 'hannah'))
    expect((await seen('hannah', service)).asked).toEqual([{ part: 'keyboard', place: 2, name: 'ivy', avatar: expect.any(Number), photo: null }])
    for (const who of ['ivy', 'joel', 'olive', 'esther']) expect((await seen(who, service)).asked).toEqual([])
    await ok(reply('hannah', service, true, 2))
    expect(await stored(service)).toEqual({ 1: ['joel', true], 2: ['hannah', true] })
  })
  test('nobody but Ivy asks, and nobody but the one she asked answers', async () => {
    // Joel is in the same part, but is coming.
    for (const who of [...LOCKED_OUT.slice(1), 'joel', 'hannah', 'rachel', 'esther', 'gabriel']) {
      expect(await swappers(who, service), who).toEqual([])
      await expectRefused(askTo(who, service, 'olive'))
    }
    await expectRefused(askTo('nobody', service, 'olive'))
    for (const who of ['joel', 'pat', 'esther']) await expectRefused(askTo('ivy', service, who))
    await ok(askTo('ivy', service, 'hannah'))
    for (const who of [...LOCKED_OUT, 'joel', 'ivy', 'olive', 'esther', 'gabriel']) await expectRefused(reply(who, service, true, 2))
    // Nor does she take a place she was not asked about, or one that is not there.
    for (const place of [1, 3]) await expectRefused(reply('hannah', service, true, place))
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', false] })
  })
  test('each place has its own ask, and coming after all takes back only your own', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('joel', service, 'hannah'))
    await ok(askTo('ivy', service, 'olive'))
    expect(await asks(service)).toEqual([{ place: 1, name: 'hannah', refused: false }, { place: 2, name: 'olive', refused: false }])
    await ok(askTo('ivy', service, 'daniel'))
    expect(await asks(service)).toEqual([{ place: 1, name: 'hannah', refused: false }, { place: 2, name: 'daniel', refused: false }])
    await ok(answer('joel', service, true))
    expect(await asks(service)).toEqual([{ place: 2, name: 'daniel', refused: false }])
    await expectRefused(reply('hannah', service, true, 1))
    await ok(reply('daniel', service, true, 2))
    expect(await stored(service)).toEqual({ 1: ['joel', true], 2: ['daniel', true] })
  })
  test('someone both of them ask takes one place, never both', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('joel', service, 'hannah'))
    await ok(askTo('ivy', service, 'hannah'))
    // The app before this one cannot say which.
    await expectRefused(reply('hannah', service, true))
    const taken = await Promise.all([reply('hannah', service, true, 1), reply('hannah', service, true, 2)])
    expect(taken.map((r) => r.error?.code).sort()).toEqual(['42501', undefined])
    expect(Object.values(await stored(service)).filter(([name]) => name === 'hannah')).toHaveLength(1)
    expect((await seen('hannah', service)).asked).toEqual([])
    expect((await asks(service)).filter((a) => !a.refused)).toEqual([])
  })
  test('two people taking over both places at once each get theirs', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('joel', service, 'hannah'))
    await ok(askTo('ivy', service, 'olive'))
    for (const { error } of await Promise.all([reply('hannah', service, true, 1), reply('olive', service, true, 2)])) expect(error).toBeNull()
    expect(await stored(service)).toEqual({ 1: ['hannah', true], 2: ['olive', true] })
  })
  test('whoever said no, or gave a place up, is not offered to the other person in that part', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('ivy', service, 'hannah'))
    await ok(reply('hannah', service, false, 2))
    expect(await swappers('ivy', service)).toEqual([['daniel', 'free'], ['hannah', 'refused'], ['olive', 'free'], ['rachel', 'free']])
    expect(await swappers('joel', service)).toEqual([['daniel', 'free'], ['olive', 'free'], ['rachel', 'free']])
    await expectRefused(askTo('joel', service, 'hannah'))
    await ok(askTo('ivy', service, 'olive'))
    await ok(reply('olive', service, true, 2))
    expect((await swappers('joel', service)).map(([name]) => name)).not.toContain('ivy')
    for (const who of ['ivy', 'olive']) await expectRefused(askTo('joel', service, who))
  })
  test('an ask with no answer yet stays with whoever made it, whatever else changes for the one they asked', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('joel', service, 'hannah'))
    await ok(askTo('ivy', service, 'hannah'))
    await ok(reply('hannah', service, false, 2))
    expect(await swappers('joel', service)).toContainEqual(['hannah', 'asked'])
    await sql('insert into worship_away select $1, day from worship_services where id = $2', [id('hannah'), service.id])
    expect(await swappers('joel', service)).toContainEqual(['hannah', 'asked'])
    expect((await seen('hannah', service)).asked).toHaveLength(1)
    await ok(reply('hannah', service, true, 1))
    expect(await stored(service)).toEqual({ 1: ['hannah', true], 2: ['ivy', false] })
  })
  test('someone who said no to both is shown to both as unable to', async () => {
    await ok(answer('joel', service, false))
    for (const who of ['joel', 'ivy']) await ok(askTo(who, service, 'hannah'))
    for (const place of [1, 2]) await ok(reply('hannah', service, false, place))
    for (const who of ['joel', 'ivy']) expect(await swappers(who, service)).toContainEqual(['hannah', 'refused'])
  })
  test('a no about another place counts only while that place is open', async () => {
    await ok(answer('joel', service, false))
    await ok(askTo('ivy', service, 'hannah'))
    await ok(reply('hannah', service, false, 2))
    const offered = async () => (await swappers('joel', service)).some(([name]) => name === 'hannah')
    expect(await offered()).toBe(false)
    // Nobody in it at all, as when an account goes.
    await sql(`update worship_roster set person_id = null, coming = null where service_id = $1 and part = 'keyboard' and place = 2`, [service.id])
    expect(await offered()).toBe(false)
    await expectRefused(askTo('joel', service, 'hannah'))
    await sql(`update worship_roster set person_id = $2 where service_id = $1 and part = 'keyboard' and place = 2`, [service.id, id('ivy')])
    await ok(answer('ivy', service, true))
    expect(await offered()).toBe(true)
    await ok(askTo('joel', service, 'hannah'))
    await ok(reply('hannah', service, true, 1))
    expect(await stored(service)).toEqual({ 1: ['hannah', true], 2: ['ivy', true] })
  })
  test('the app before this one still answers an ask, whichever place it is about', async () => {
    await ok(askTo('ivy', service, 'hannah'))
    await ok(reply('hannah', service, true))
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['hannah', true] })
  })
  test('the first place can go, and the second keeps its ask', async () => {
    await ok(askTo('ivy', service, 'hannah'))
    await ok(save('esther', service, [change(1, 'joel', 'none')]))
    expect((await seen('hannah', service)).asked).toHaveLength(1)
    await ok(reply('hannah', service, true, 2))
    expect(await stored(service)).toEqual({ 2: ['hannah', true] })
  })
})

describe('planning more than one', () => {
  test('nobody but a worship leader adds or takes away a place', async () => {
    for (const who of NOT_PLANNERS) {
      await expectRefused(save(who, service, [change(3, 'none', 'hannah')]))
      await expectRefused(save(who, service, [change(2, 'ivy', 'none')]))
      await expectRefused(as(who).from('worship_roster').insert({ service_id: service.id, part: 'keyboard', place: 3, person_id: id('hannah') }))
      await expectRefused(as(who).from('worship_roster').update({ place: 5 }).eq('service_id', service.id))
    }
    for (const who of ['esther', 'gabriel']) await expectRefused(as(who).from('worship_roster').insert({ service_id: service.id, part: 'keyboard', place: 3 }))
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', null] })
    await ok(save('esther', service, [change(3, 'none', 'hannah')]))
    await ok(save('gabriel', service, [change(4, 'none', null)]))
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', null], 3: ['hannah', null], 4: [null, null] })
  })
  test('the others keep their answers when a place is added, changed or taken away', async () => {
    await ok(answer('joel', service, true))
    await ok(save('esther', service, [change(3, 'none', 'hannah')]))
    await ok(save('esther', service, [change(2, 'ivy', 'olive')]))
    await ok(save('esther', service, [change(3, 'hannah', 'none')]))
    expect(await stored(service)).toEqual({ 1: ['joel', true], 2: ['olive', null] })
  })
  test('the same person twice in a part is refused, and nothing is saved', async () => {
    await ok(answer('joel', service, true))
    const twice = [change(2, 'ivy', 'joel'), change(1, 'joel', 'joel')]
    for (const changes of [twice, [change(3, 'none', 'ivy')], [change(3, 'none', 'hannah'), change(4, 'none', 'hannah')]]) expect((await save('esther', service, changes)).error.code).toBe('23505')
    expect(await stored(service)).toEqual({ 1: ['joel', true], 2: ['ivy', null] })
    // In two different parts is fine, as before.
    await giveParts(sql, id('joel'), ['sound'])
    await ok(save('esther', service, [change(1, null, 'joel', 'sound')]))
  })
  test('two people can trade places in one go', async () => {
    await ok(save('esther', service, [change(1, 'joel', 'ivy'), change(2, 'ivy', 'joel')]))
    expect(await stored(service)).toEqual({ 1: ['ivy', null], 2: ['joel', null] })
  })
  test('six is the most', async () => {
    await ok(save('esther', service, [3, 4, 5, 6].map((place) => change(place, 'none', null))))
    expect(Object.keys(await stored(service))).toHaveLength(6)
    for (const place of [7, 0, null]) expect((await save('esther', service, [change(place, 'none', null)])).error, String(place)).not.toBeNull()
    expect(Object.keys(await stored(service))).toHaveLength(6)
  })
  test('only someone who does the part can be added to it', async () => {
    for (const who of ['mei', 'pat', 'sam', 'stranger']) expect((await save('esther', service, [change(3, 'none', who)])).error.code).toBe('22023')
    expect(Object.keys(await stored(service))).toHaveLength(2)
  })
  test('two leaders editing at once: the second is told, unless they changed different places', async () => {
    const both = (a, b) => Promise.all([save('esther', service, a), save('gabriel', service, b)])
    const codes = (done) => done.map((d) => d.error?.code).sort()
    expect(codes(await both([change(3, 'none', 'hannah')], [change(3, 'none', 'olive')]))).toEqual(['22023', undefined])
    expect(Object.keys(await stored(service))).toHaveLength(3)
    expect(codes(await both([change(1, 'joel', 'daniel')], [change(2, 'ivy', 'rachel')]))).toEqual([undefined, undefined])
    expect(await stored(service)).toMatchObject({ 1: ['daniel', null], 2: ['rachel', null] })
    // The one who is refused saves nothing at all.
    expect((await save('esther', service, [change(4, 'none', 'joel'), change(1, 'joel', 'ivy')])).error.message).toBe('Someone else changed the roster')
    expect(Object.keys(await stored(service))).toHaveLength(3)
  })
  test('a swap made meanwhile is never undone, and saving twice is fine', async () => {
    await ok(answer('ivy', service, false))
    await ok(askTo('ivy', service, 'hannah'))
    await ok(reply('hannah', service, true, 2))
    // Esther still has Ivy on her screen.
    await ok(save('esther', service, [change(3, 'none', 'olive')]))
    expect((await save('esther', service, [change(2, 'ivy', 'daniel')])).error.code).toBe('22023')
    expect((await save('esther', service, [change(4, 'none', 'hannah')])).error.code).toBe('23505')
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['hannah', true], 3: ['olive', null] })
    await ok(answer('olive', service, true))
    await ok(save('esther', service, [change(3, 'none', 'olive')]))
    expect((await stored(service))[3]).toEqual(['olive', true])
  })
  test('someone put in the part is no longer asked to take a place in it', async () => {
    await ok(answer('ivy', service, false))
    await ok(askTo('ivy', service, 'hannah'))
    await ok(save('esther', service, [change(1, 'joel', 'hannah')]))
    expect((await seen('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true, 2))
    expect(await stored(service)).toEqual({ 1: ['hannah', null], 2: ['ivy', false] })
  })
  test('the place of someone paused shows as needed, and can be given to someone else', async () => {
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'keyboard' and place = 2`, [id('pat'), service.id])
    expect(await team('esther', service)).toEqual([[1, 'joel', null], [2, null, null]])
    await ok(save('esther', service, [change(2, null, 'hannah')]))
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['hannah', null] })
  })
  test('the app before this one plans a part with one person, whichever place it is in, and cannot touch one with two', async () => {
    for (const who of [id('hannah'), null, 'none']) expect((await save('esther', service, { keyboard: who })).error.code).toBe('22023')
    expect(await stored(service)).toEqual({ 1: ['joel', null], 2: ['ivy', null] })
    await ok(save('esther', service, [change(1, 'joel', 'none')]))
    await ok(save('esther', service, { keyboard: id('hannah'), drums: 'none' }))
    expect(await stored(service)).toEqual({ 2: ['hannah', null] })
    expect(await stored(service, 'drums')).toEqual({})
    await ok(save('esther', service, { drums: null }))
    expect(await stored(service, 'drums')).toEqual({ 1: [null, null] })
  })
  test('changing a sent roster is logged, and saving nothing is not', async () => {
    const count = async () => (await sql(`select count(*)::int as n from activity_log where action = 'roster_changed'`))[0].n
    const were = await count()
    for (const nothing of [[], {}]) await ok(save('esther', service, nothing))
    await ok(save('esther', draft, [change(3, 'none', 'hannah')]))
    expect(await count()).toBe(were)
    await ok(save('esther', service, [change(3, 'none', 'hannah')]))
    expect(await count()).toBe(were + 1)
  })
})
