// Worship: only worship leaders plan, people answer only for themselves, and "I can't" stays between those who need to know.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { giveParts, putService } from './worship.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel and Daniel lead cells. Esther leads worship.
const NOT_PLANNERS = [...LOCKED_OUT, 'joel', 'rachel', 'daniel']
const TABLES = ['worship_services', 'worship_parts', 'worship_away', 'worship_roster', 'worship_songs']
const switched = (on) => sql(`update feature_switches set is_on = $1 where key = 'worship_schedule'`, [on])
const at = (days) => new Date(Date.now() + days * 864e5).toISOString()
const day = (days) => at(days + 8 / 24).slice(0, 10)
const schedule = (who, from = day(-30), to = day(39)) => ok(as(who).rpc('worship_schedule', { p_from: from, p_to: to }))
const one = async (who, service) => (await schedule(who)).find((s) => s.id === service.id)
const place = async (who, service, part) => (await one(who, service)).team.find((p) => p.part === part)
const answer = (who, service, coming, part = 'keyboard') => as(who).from('worship_roster').update({ coming }).eq('service_id', service.id).eq('part', part).select('coming')
const stored = async (service, part = 'keyboard') => (await sql('select person_id, coming from worship_roster where service_id = $1 and part = $2', [service.id, part]))[0]
const swappers = (who, service, p_part = 'keyboard') => ok(as(who).rpc('who_could_swap', { p_service: service.id, p_part }))
const askTo = (who, service, person, p_part = 'keyboard') => as(who).rpc('ask_to_swap', { p_service: service.id, p_part, p_person: id(person) })
const reply = (who, service, p_yes, p_part = 'keyboard') => as(who).rpc('answer_swap', { p_service: service.id, p_part, p_yes })
const save = (who, service, p_changes, p_send = false) => as(who).rpc('save_roster', { p_service: service.id, p_changes, p_send })
const saveSongs = (who, service, p_songs, p_before = [HOLY]) => as(who).rpc('save_songs', { p_service: service.id, p_songs, p_before })
const HOLY = { title: 'Holy, Holy, Holy', title_zh: '圣哉三一', song_key: 'D', chords: null }
// An ask that is already there, whatever the rules would say about making it.
const putAsk = (service, who) => sql(`insert into private.worship_swaps (service_id, part, person_id) values ($1, 'keyboard', $2)`, [service.id, id(who)])
const song = (more) => ({ title: 'Amazing Grace', title_zh: '', song_key: 'G', chords: null, ...more })

const before = (await sql('select id from worship_services')).map((s) => s.id)
const clear = async () => {
  await sql('delete from worship_services where id <> all($1)', [before])
  await sql('delete from worship_away where person_id <> $1', [id('pat')])
  await sql('delete from worship_parts where person_id <> $1', [id('gabriel')])
}
let service, draft, past
beforeAll(() => switched(true))
beforeEach(async () => {
  await clear()
  await giveParts(sql, id('joel'), ['keyboard', 'sound'])
  await giveParts(sql, id('hannah'), ['keyboard'])
  await giveParts(sql, id('olive'), ['keyboard', 'vocals'])
  await giveParts(sql, id('ivy'), ['vocals'])
  service = await putService(sql, { roster: { keyboard: id('joel'), vocals: [id('ivy'), true], drums: 'none' }, songs: [['Holy, Holy, Holy', '圣哉三一', 'D']] })
  draft = await putService(sql, { days: 10, sent: false, roster: { keyboard: id('joel') }, songs: [['It Is Well']] })
  past = await putService(sql, { days: -4, roster: { keyboard: id('joel') } })
})
afterAll(async () => { await clear(); await switched(false) })

describe('reading', () => {
  test('nobody without an open account sees anything', async () => {
    await giveParts(sql, id('sam'), ['drums'])
    await giveParts(sql, id('pat'), ['drums'])
    await sql(`insert into worship_away values ($1, private.today())`, [id('sam')])
    await sql(`update worship_roster set person_id = case part when 'sound' then $1::uuid else $2 end where service_id = $3 and part in ('sound', 'slides')`, [id('sam'), id('pat'), service.id])
    for (const who of LOCKED_OUT) {
      for (const table of TABLES) expect(await rows(who, table), `${who} ${table}`).toEqual([])
      if (who === 'nobody') continue
      expect(await schedule(who)).toEqual([])
      expect(await ok(as(who).rpc('worship_people'))).toEqual([])
      expect(await swappers(who, service)).toEqual([])
    }
    for (const [name, args] of [['worship_schedule', { p_from: day(0), p_to: day(9) }], ['worship_people'], ['who_could_swap', { p_service: service.id, p_part: 'keyboard' }]]) {
      await expectRefused(as('nobody').rpc(name, args))
    }
    // Someone who is locked out is not named to others either.
    expect((await one('joel', service)).team.filter((p) => ['sound', 'slides'].includes(p.part)).map((p) => p.name)).toEqual([null, null])
  })
  test('members see sent services with who serves, across cells, and never a draft', async () => {
    for (const who of ['joel', 'olive', 'rachel']) {
      expect((await schedule(who)).map((s) => s.id)).toEqual([past.id, service.id])
      const seen = (await rows(who, 'worship_services')).map((s) => s.id)
      expect(seen).toContain(service.id)
      expect(seen).not.toContain(draft.id)
      const songs = (await rows(who, 'worship_songs')).map((s) => s.service_id)
      expect(songs).toContain(service.id)
      expect(songs).not.toContain(draft.id)
    }
    expect(await place('rachel', service, 'vocals')).toMatchObject({ id: id('ivy'), name: 'ivy', coming: true })
    expect(await place('rachel', service, 'drums')).toBeUndefined()
    expect(await place('rachel', service, 'guitar')).toMatchObject({ id: null, name: null, coming: null })
    // Only this much is given away about someone in another cell.
    expect(Object.keys(await place('rachel', service, 'vocals')).sort()).toEqual(['avatar', 'coming', 'gave_up', 'id', 'name', 'part', 'photo', 'place'])
    expect((await one('rachel', service)).team.map((p) => p.gave_up).filter(Boolean)).toEqual([])
  })
  test('worship leaders and developers see drafts', async () => {
    for (const who of ['esther', 'mei', 'gabriel']) {
      expect((await schedule(who)).find((s) => s.id === draft.id)).toMatchObject({ sent: false })
      expect((await rows(who, 'worship_songs')).map((s) => s.service_id)).toContain(draft.id)
    }
  })
  test('a cancelled service is gone for everyone', async () => {
    await ok(as('esther').from('worship_services').update({ cancelled_at: at(0) }).eq('id', service.id).select())
    for (const who of ['joel', 'esther', 'gabriel']) expect(await one(who, service)).toBeUndefined()
    expect((await rows('joel', 'worship_services')).map((s) => s.id)).not.toContain(service.id)
    expect((await rows('joel', 'worship_songs')).map((s) => s.service_id)).not.toContain(service.id)
    expect((await rows('joel', 'worship_roster')).map((s) => s.service_id)).not.toContain(service.id)
  })
  test('people read only their own places, and none on a draft', async () => {
    expect((await rows('joel', 'worship_roster')).map((r) => [r.service_id, r.person_id]).sort()).toEqual([[service.id, id('joel')], [past.id, id('joel')]].sort())
    for (const who of ['hannah', 'rachel', 'daniel']) expect(await rows(who, 'worship_roster')).toEqual([])
    expect((await rows('esther', 'worship_roster')).some((r) => r.service_id === draft.id)).toBe(true)
  })
  test('"I can\'t" is seen by them and by worship leaders, and others see the place as empty', async () => {
    await ok(answer('joel', service, false))
    for (const who of ['hannah', 'ivy', 'rachel', 'daniel']) expect(await place(who, service, 'keyboard')).toMatchObject({ id: null, name: null, avatar: null, coming: null })
    for (const who of ['joel', 'esther', 'gabriel']) expect(await place(who, service, 'keyboard')).toMatchObject({ id: id('joel'), coming: false })
  })
  test('what people can do is seen by them and by worship leaders', async () => {
    expect((await rows('joel', 'worship_parts')).map((p) => p.part)).toEqual(['keyboard', 'sound'])
    for (const who of ['rachel', 'daniel']) expect(await rows(who, 'worship_parts')).toEqual([])
    expect((await rows('esther', 'worship_parts')).length).toBeGreaterThan(5)
  })
  test('days away are seen by them and by worship leaders, who see only days to come', async () => {
    await sql('insert into worship_away select $1, private.today() + ago from unnest(array[-3, 5]) as ago', [id('joel')])
    const seen = async (who) => (await rows(who, 'worship_away')).filter((a) => a.person_id === id('joel')).length
    expect([await seen('joel'), await seen('esther'), await seen('gabriel')]).toEqual([2, 1, 1])
    for (const who of ['hannah', 'rachel', 'daniel']) expect(await rows(who, 'worship_away')).toEqual([])
  })
  test('the list of everyone is only for worship leaders', async () => {
    for (const who of ['joel', 'rachel', 'daniel']) expect(await ok(as(who).rpc('worship_people'))).toEqual([])
    const people = await ok(as('esther').rpc('worship_people'))
    expect(people.find((p) => p.id === id('joel'))).toEqual({ id: id('joel'), name: 'joel', avatar: expect.any(Number), photo: null, parts: ['keyboard', 'sound'] })
    for (const locked of ['sam', 'pat']) expect(people.map((p) => p.id)).not.toContain(id(locked))
  })
  test('switched off, it is closed to everyone but developers, worship leaders too', async () => {
    await switched(false)
    try {
      for (const who of ['joel', 'esther']) {
        for (const table of TABLES) expect(await rows(who, table), `${who} ${table}`).toEqual([])
        expect(await schedule(who)).toEqual([])
        expect(await ok(as(who).rpc('worship_people'))).toEqual([])
        expect(await ok(answer(who, service, true))).toEqual([])
        await expectRefused(as(who).from('worship_away').insert({ day: day(6) }))
      }
      await expectRefused(save('esther', service, {}))
      expect((await schedule('gabriel')).length).toBe(3)
    } finally { await switched(true) }
  })
})

describe('answering', () => {
  test('you say yes or no for yourself', async () => {
    expect(await ok(answer('joel', service, true))).toEqual([{ coming: true }])
    expect(await ok(answer('joel', service, false))).toEqual([{ coming: false }])
  })
  test('nobody answers for someone else, worship leaders and developers included', async () => {
    for (const who of ['hannah', 'rachel', 'esther', 'gabriel']) expect(await ok(answer(who, service, true))).toEqual([])
    for (const who of ['stranger', 'sam', 'pat']) expect(await ok(answer(who, service, true))).toEqual([])
    expect(await stored(service)).toEqual({ person_id: id('joel'), coming: null })
  })
  test('not on a draft, nor once it has started', async () => {
    for (const s of [draft, past]) expect(await ok(answer('joel', s, true))).toEqual([])
  })
  test('nobody puts themselves or anyone else on a roster directly', async () => {
    for (const who of ['joel', 'esther', 'gabriel']) {
      await expectRefused(as(who).from('worship_roster').update({ person_id: id(who) }).eq('service_id', service.id))
      await expectRefused(as(who).from('worship_roster').insert({ service_id: service.id, part: 'drums', person_id: id(who) }))
      await expectRefused(as(who).from('worship_roster').delete().eq('service_id', service.id))
    }
  })
  test('you mark and take back only your own days away', async () => {
    await ok(as('joel').from('worship_away').insert({ day: day(6) }))
    for (const who of ['hannah', 'esther', 'gabriel']) expect(await ok(as(who).from('worship_away').delete().eq('person_id', id('joel')).select())).toEqual([])
    await expectRefused(as('hannah').from('worship_away').insert({ day: day(6), person_id: id('joel') }))
    await expectRefused(as('hannah').from('worship_away').update({ day: day(7) }).eq('person_id', id('joel')))
    for (const far of [-2, 400]) await expectRefused(as('joel').from('worship_away').insert({ day: day(far) }))
    for (const who of LOCKED_OUT) await expectRefused(as(who).from('worship_away').insert({ day: day(6) }))
    expect((await ok(as('joel').from('worship_away').delete().eq('day', day(6)).select())).length).toBe(1)
  })
})

describe('swapping', () => {
  // Pat is paused, so is never offered.
  beforeEach(async () => { await giveParts(sql, id('pat'), ['keyboard']); await ok(answer('joel', service, false)) })

  test('whoever cannot come sees who else does it and is free', async () => {
    expect(await swappers('joel', service)).toEqual([
      { id: id('hannah'), name: 'hannah', avatar: expect.any(Number), photo: null, state: 'free' }, { id: id('olive'), name: 'olive', avatar: expect.any(Number), photo: null, state: 'free' }])
    await sql(`insert into worship_away select $1, day from worship_services where id = $2`, [id('hannah'), service.id])
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'guitar'`, [id('olive'), service.id])
    expect(await swappers('joel', service)).toEqual([])
    for (const who of ['hannah', 'olive']) await expectRefused(askTo('joel', service, who))
  })
  test('nobody else sees who is free, or asks', async () => {
    for (const who of ['hannah', 'ivy', 'rachel', 'esther', 'gabriel', 'stranger', 'sam', 'pat']) {
      expect(await swappers(who, service)).toEqual([])
      await expectRefused(askTo(who, service, 'olive'))
    }
    await expectRefused(askTo('nobody', service, 'olive'))
    // Not for a part that is someone else's, a draft, or a service that is over.
    expect(await swappers('joel', service, 'vocals')).toEqual([])
    for (const s of [draft, past]) {
      await sql(`update worship_roster set coming = false where service_id = $1 and part = 'keyboard'`, [s.id])
      expect(await swappers('joel', s)).toEqual([])
      await expectRefused(askTo('joel', s, 'hannah'))
    }
  })
  test('nor do you, while you are coming', async () => {
    for (const coming of [true, null]) {
      await ok(answer('joel', service, coming))
      expect(await swappers('joel', service)).toEqual([])
      await expectRefused(askTo('joel', service, 'hannah'))
    }
  })
  test('only the one who was asked sees the ask and takes the place', async () => {
    await expectRefused(askTo('joel', service, 'ivy'))
    await ok(askTo('joel', service, 'hannah'))
    expect((await one('hannah', service)).asked).toEqual([{ part: 'keyboard', place: 1, name: 'joel', avatar: expect.any(Number), photo: null }])
    for (const who of ['joel', 'olive', 'rachel', 'esther', 'gabriel']) expect((await one(who, service)).asked).toEqual([])
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'olive', 'rachel', 'esther', 'gabriel']) await expectRefused(reply(who, service, true))
    await expectRefused(reply('hannah', service, null))
    expect((await stored(service)).person_id).toBe(id('joel'))
    await ok(reply('hannah', service, true))
    expect(await stored(service)).toEqual({ person_id: id('hannah'), coming: true })
    expect((await one('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true))
    expect(await sql(`select person_id, details from activity_log where action = 'worship_swapped' order by at desc limit 1`))
      .toEqual([{ person_id: id('hannah'), details: { part: 'keyboard', day: service.day } }])
  })
  test('saying no leaves the place, and they are not asked again', async () => {
    await ok(askTo('joel', service, 'hannah'))
    await ok(reply('hannah', service, false))
    expect(await stored(service)).toEqual({ person_id: id('joel'), coming: false })
    expect((await swappers('joel', service)).map((p) => [p.name, p.state])).toEqual([['hannah', 'refused'], ['olive', 'free']])
    await expectRefused(askTo('joel', service, 'hannah'))
    await expectRefused(reply('hannah', service, true))
  })
  test('asking someone else takes back the first ask', async () => {
    await ok(askTo('joel', service, 'hannah'))
    await ok(askTo('joel', service, 'olive'))
    expect((await one('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true))
    await ok(reply('olive', service, true))
  })
  test('an ask ends when they can come after all, someone else is put in, or it is cancelled', async () => {
    await ok(askTo('joel', service, 'hannah'))
    await ok(answer('joel', service, true))
    expect((await one('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true))
    // Saying no again asks nobody.
    await ok(answer('joel', service, false))
    expect((await one('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true))
    await ok(askTo('joel', service, 'hannah'))
    await ok(save('esther', service, { keyboard: id('olive') }))
    await expectRefused(reply('hannah', service, true))
    await ok(answer('olive', service, false))
    await ok(askTo('olive', service, 'hannah'))
    await ok(as('esther').from('worship_services').update({ cancelled_at: at(0) }).eq('id', service.id).select())
    await expectRefused(reply('hannah', service, true))
  })
  test('an ask ends when a worship leader takes the part away from them', async () => {
    await ok(askTo('joel', service, 'hannah'))
    await ok(as('esther').rpc('set_worship_parts', { p_person: id('hannah'), p_parts: ['drums'] }))
    expect((await one('hannah', service)).asked).toEqual([])
    await expectRefused(reply('hannah', service, true))
  })
  test('whoever gave a place up is not offered as free', async () => {
    await ok(askTo('joel', service, 'hannah'))
    await ok(reply('hannah', service, true))
    await ok(answer('hannah', service, false))
    expect((await swappers('hannah', service)).map((p) => [p.name, p.state])).toEqual([['joel', 'refused'], ['olive', 'free']])
    await expectRefused(askTo('hannah', service, 'joel'))
  })
  test('someone paused after being asked cannot take it, and nobody sees an ask once it has started', async () => {
    await putAsk(service, 'pat')
    await expectRefused(reply('pat', service, true))
    await sql(`update worship_roster set coming = false where service_id = $1 and part = 'keyboard'`, [past.id])
    await putAsk(past, 'hannah')
    expect((await one('hannah', past)).asked).toEqual([])
    await expectRefused(reply('hannah', past, true))
  })
  test('switched off, nobody asks or answers', async () => {
    await putAsk(service, 'hannah')
    await switched(false)
    try {
      expect(await swappers('joel', service)).toEqual([])
      await expectRefused(askTo('joel', service, 'olive'))
      await expectRefused(reply('hannah', service, true))
    } finally { await switched(true) }
  })
  test('two who are asked in turn cannot both take it', async () => {
    await ok(askTo('joel', service, 'hannah'))
    const [again, yes] = await Promise.all([askTo('joel', service, 'olive'), reply('hannah', service, true)])
    expect([again.error, yes.error].filter(Boolean).length).toBe(1)
  })
})

describe('planning', () => {
  test('a worship leader plans a service, which starts by needing everyone', async () => {
    const made = (await ok(as('esther').from('worship_services').insert({ starts_at: at(17), rehearsal_at: at(16.9) }).select()))[0]
    expect(made).toMatchObject({ sent_at: null, day: day(17) })
    expect((await one('esther', made)).team.map((p) => p.part)).toEqual(['leader', 'vocals', 'keyboard', 'guitar', 'drums', 'sound', 'slides'])
    expect(await one('joel', made)).toBeUndefined()
    await ok(save('esther', made, { keyboard: id('joel'), drums: 'none' }))
    expect(await one('joel', made)).toBeUndefined()
    await ok(save('esther', made, {}, true))
    expect(await place('joel', made, 'keyboard')).toMatchObject({ id: id('joel'), coming: null })
    expect((await one('joel', made)).team.map((p) => p.part)).not.toContain('drums')
    const again = await as('esther').from('worship_services').insert({ starts_at: at(17) })
    expect(again.error.code).toBe('23505')
    const late = await as('esther').from('worship_services').insert({ starts_at: at(18), rehearsal_at: at(18.1) })
    expect(late.error.code).toBe('23514')
  })
  test('nobody else plans, changes or cancels a service', async () => {
    for (const who of NOT_PLANNERS) {
      await expectRefused(as(who).from('worship_services').insert({ starts_at: at(20) }))
      const { data } = await as(who).from('worship_services').update({ cancelled_at: at(0) }).eq('id', service.id).select()
      expect(data ?? []).toEqual([])
      await expectRefused(save(who, service, { keyboard: id('hannah') }))
      await expectRefused(save(who, draft, {}, true))
      await expectRefused(saveSongs(who, service, [song()]))
      await expectRefused(as(who).rpc('set_worship_parts', { p_person: id('joel'), p_parts: [] }))
    }
    expect((await stored(service)).person_id).toBe(id('joel'))
    expect(await sql('select sent_at from worship_services where id = $1', [draft.id])).toEqual([{ sent_at: null }])
  })
  test('nobody deletes a service, brings one back, or writes the other tables directly', async () => {
    for (const who of ['esther', 'gabriel']) {
      await expectRefused(as(who).from('worship_services').delete().eq('id', service.id))
      await expectRefused(as(who).from('worship_services').update({ sent_at: null }).eq('id', service.id))
      await expectRefused(as(who).from('worship_songs').insert({ service_id: service.id, position: 5, ...song() }))
      await expectRefused(as(who).from('worship_parts').insert({ person_id: id(who), part: 'drums' }))
    }
    await sql('update worship_services set cancelled_at = now() where id = $1', [service.id])
    expect(await ok(as('esther').from('worship_services').update({ cancelled_at: null }).eq('id', service.id).select())).toEqual([])
    await expectRefused(save('esther', service, {}))
    await expectRefused(saveSongs('esther', service, []))
  })
  test('only someone who does a part can be put in it', async () => {
    await giveParts(sql, id('pat'), ['keyboard'])
    for (const who of ['ivy', 'pat', 'stranger']) expect((await save('esther', service, { keyboard: id(who) })).error.code).toBe('22023')
    await ok(as('esther').rpc('set_worship_parts', { p_person: id('ivy'), p_parts: ['keyboard', 'drums'] }))
    expect((await rows('ivy', 'worship_parts')).map((p) => p.part)).toEqual(['keyboard', 'drums'])
    await ok(save('esther', service, { keyboard: id('ivy') }))
    for (const who of ['sam', 'pat', 'stranger']) await expectRefused(as('esther').rpc('set_worship_parts', { p_person: id(who), p_parts: ['drums'] }))
  })
  test('someone new in a place is asked afresh, and the others keep their answers', async () => {
    await ok(answer('joel', service, true))
    await ok(save('esther', service, { keyboard: id('joel') }))
    expect(await stored(service)).toEqual({ person_id: id('joel'), coming: true })
    await ok(save('esther', service, { keyboard: id('hannah') }))
    expect(await stored(service)).toEqual({ person_id: id('hannah'), coming: null })
    expect((await stored(service, 'vocals')).coming).toBe(true)
  })
  test('a new day asks everyone again, a new time does not', async () => {
    const [{ starts_at }] = await sql('select starts_at from worship_services where id = $1', [service.id])
    const move = (minutes) => ok(as('esther').from('worship_services').update({ starts_at: new Date(+starts_at + minutes * 6e4).toISOString(), rehearsal_at: null }).eq('id', service.id).select())
    await move(30)
    expect((await stored(service, 'vocals')).coming).toBe(true)
    await move(24 * 60)
    expect((await stored(service, 'vocals')).coming).toBeNull()
  })
  test('a roster cannot change once the service has started', async () =>
    expect((await save('esther', past, { keyboard: id('hannah') })).error.code).toBe('23514'))
  test('nor can its time, but it can be cancelled', async () => {
    const change = (more) => as('esther').from('worship_services').update(more).eq('id', past.id).select()
    expect((await change({ starts_at: at(1), rehearsal_at: null })).error.code).toBe('23514')
    expect((await ok(change({ cancelled_at: at(0) }))).length).toBe(1)
  })
  test('songs are saved whole, in order, and a bad one changes nothing', async () => {
    const list = [song({ title: 'B' }), song({ title: 'A', song_key: 'F#m' })]
    await ok(saveSongs('esther', service, list))
    const titles = async () => (await rows('joel', 'worship_songs')).filter((s) => s.service_id === service.id).map((s) => s.title)
    expect(await titles()).toEqual(['B', 'A'])
    for (const bad of [{ title: ' ' }, { song_key: 'H' }, { chords: '../secret.pdf' }, { title: 'x'.repeat(121) }]) {
      expect((await saveSongs('esther', service, [song(bad)], list)).error.code).toBe('23514')
    }
    expect(await titles()).toEqual(['B', 'A'])
    // Someone who opened the page before that cannot undo it. Sending the same list again is fine.
    expect((await saveSongs('gabriel', service, [HOLY, song()])).error.code).toBe('22023')
    await ok(saveSongs('esther', service, list))
    expect(await titles()).toEqual(['B', 'A'])
  })
})

describe('chord sheets', () => {
  const store = (who) => as(who).storage.from('chord-sheets')
  const put = (who, name) => store(who).upload(name, new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
  const name = `${crypto.randomUUID()}.pdf`
  const opens = async (who) => !(await store(who).download(name)).error
  beforeAll(async () => expect((await put('esther', name)).error).toBeNull())

  test('the worship team and worship leaders open them', async () => {
    for (const who of ['joel', 'ivy', 'esther', 'gabriel', 'mei']) expect(await opens(who), who).toBe(true)
    expect((await store('joel').createSignedUrl(name, 60)).data.signedUrl).toContain(name)
  })
  test('nobody else opens, lists or makes a link to them', async () => {
    for (const who of [...LOCKED_OUT, 'rachel', 'daniel']) {
      expect(await opens(who), who).toBe(false)
      expect((await store(who).createSignedUrl(name, 60)).error, who).not.toBeNull()
      expect((await store(who).list()).data ?? [], who).toEqual([])
    }
    const open = await fetch(`${world.url}/storage/v1/object/public/chord-sheets/${name}`)
    expect(open.ok).toBe(false)
  })
  test('someone put on a sent roster opens them, until it is over', async () => {
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'sound'`, [id('rachel'), draft.id])
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'sound'`, [id('rachel'), past.id])
    const cancelled = await putService(sql, { days: 5, roster: { sound: id('rachel') } })
    await sql('update worship_services set cancelled_at = now() where id = $1', [cancelled.id])
    expect(await opens('rachel')).toBe(false)
    await sql(`update worship_roster set person_id = $1 where service_id = $2 and part = 'sound'`, [id('rachel'), service.id])
    expect(await opens('rachel')).toBe(true)
  })
  test('only worship leaders add them, and only a PDF or picture', async () => {
    for (const who of NOT_PLANNERS) expect((await put(who, `${crypto.randomUUID()}.pdf`)).error, who).not.toBeNull()
    const page = new Blob(['<script>'], { type: 'text/html' })
    expect((await store('esther').upload(`${crypto.randomUUID()}.html`, page, { contentType: 'text/html' })).error).not.toBeNull()
  })
  test('nobody replaces, moves or deletes one', async () => {
    for (const who of ['joel', 'esther', 'gabriel']) {
      expect((await store(who).upload(name, new Blob(['x'], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: true })).error).not.toBeNull()
      expect((await store(who).move(name, `${crypto.randomUUID()}.pdf`)).error).not.toBeNull()
      await store(who).remove([name])
      // Nor through a link to upload with later, which would skip these rules.
      for (const upsert of [true, false]) expect((await store(who).createSignedUploadUrl(`${crypto.randomUUID()}.pdf`, { upsert })).error).not.toBeNull()
    }
    expect(await (await store('joel').download(name)).data.text()).toContain('%PDF')
  })
  test('switched off, the team cannot open them', async () => {
    await switched(false)
    try { for (const who of ['joel', 'esther']) expect(await opens(who)).toBe(false) } finally { await switched(true) }
  })
})
