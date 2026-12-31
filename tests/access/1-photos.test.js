// Your own photo: who opens it, and that only you put one up.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { putEvent, putSignup } from './events.js'
import { putPrayer } from './prayers.js'
import { addPlace, giveParts, putService } from './worship.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads Lantern and Daniel leads Cedar. Esther leads camp and worship. Gabriel and Mei are developers.
const LANTERN = ['joel', 'hannah', 'rachel']
const CEDAR = ['olive', 'ivy', 'esther', 'daniel']
const EVERYONE = [...LOCKED_OUT, ...LANTERN, ...CEDAR, 'gabriel', 'mei']
const FEATURES = ['cell_groups', 'worship_schedule', 'events_and_camp', 'attendance_and_follow_up', 'prayer_wall']
const were = await sql('select key, is_on from feature_switches')
const people = 'select id, cell_id, avatar from profiles order by id'
const before = await sql(people)
const replies = await sql('select * from meeting_replies')
const switched = (on, keys = FEATURES) => sql('update feature_switches set is_on = $1 where key = any($2) and is_on <> $1', [on, keys])

const store = (who) => as(who).storage.from('photos')
const jpg = (size = 200) => new Blob([new Uint8Array(size).fill(1)], { type: 'image/jpeg' })
const nameFor = (who) => `${id(who)}/${crypto.randomUUID()}.jpg`
const upload = (who, name, file = jpg()) => store(who).upload(name, file, { contentType: file.type })
const use = (who, p_file) => as(who).rpc('use_my_photo', { p_file })
const photoOf = async (who) => (await sql('select photo from profiles where id = $1', [id(who)]))[0].photo
const put = async (who) => { const name = nameFor(who); await ok(upload(who, name)); await ok(use(who, name)); return name }
const opens = async (who, name) => {
  const [got, link, links] = await Promise.all([store(who).download(name), store(who).createSignedUrl(name, 60), store(who).createSignedUrls([name], 60)])
  const all = [got.error === null, link.error === null, Boolean(links.data?.[0].signedUrl)]
  expect(new Set(all).size, `${who}: every way in gives the same answer`).toBe(1)
  return all[0]
}
const expectOpens = async (name, people) => {
  const can = await Promise.all(EVERYONE.map((who) => opens(who, name)))
  expect(EVERYONE.filter((_, i) => can[i]).sort()).toEqual([...people].sort())
}
// Storage refuses to have its files deleted with SQL, unless told.
const noFiles = async () => {
  await sql('update profiles set photo = null')
  const files = await sql(`select name from storage.objects where bucket_id = 'photos'`)
  if (files.length) await ok(store('gabriel').remove(files.map((f) => f.name)))
}

beforeAll(async () => { await switched(false, FEATURES.slice(1)); await switched(true, ['cell_groups']) })
afterEach(async () => {
  await noFiles()
  await switched(false, FEATURES.slice(1))
  await switched(true, ['cell_groups'])
})
afterAll(async () => {
  for (const { key, is_on } of were) await switched(is_on, [key])
  for (const p of before) await sql('update profiles set avatar = $2 where id = $1', [p.id, p.avatar])
  // Moving cell cleared these.
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
  expect(await sql(people)).toEqual(before)
})

describe('who opens a photo', () => {
  let photo
  beforeEach(async () => { photo = await put('joel') })

  test('you, your cell, its leader and developers, and nobody else, even with the exact name', async () => {
    await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
    expect((await fetch(`${world.url}/storage/v1/object/public/photos/${photo}`)).ok).toBe(false)
  })
  test('nobody else can list it or read its name', async () => {
    for (const who of [...LOCKED_OUT, ...CEDAR]) {
      for (const folder of ['', id('joel')]) expect((await store(who).list(folder)).data ?? [], who).toEqual([])
      expect((await rows(who, 'profiles', 'photo')).filter((p) => p.photo), who).toEqual([])
    }
  })
  test('with cell groups off, or after moving cell, the old cell no longer opens it', async () => {
    await switched(false, ['cell_groups'])
    await expectOpens(photo, ['joel', 'gabriel', 'mei'])
    await switched(true, ['cell_groups'])
    await sql('update profiles set cell_id = $2 where id = $1', [id('joel'), Cedar])
    try { await expectOpens(photo, ['joel', ...CEDAR, 'gabriel', 'mei']) } finally {
      await sql('update profiles set cell_id = $2 where id = $1', [id('joel'), Lantern])
    }
  })
  test('someone paused is seen by their leader and developers only, and opens nobody else’s', async () => {
    const hers = await put('hannah')
    await sql(`update profiles set status = 'paused' where id = $1`, [id('joel')])
    try {
      // Joel still reads his own profile, and nothing else.
      await expectOpens(photo, ['joel', 'rachel', 'gabriel', 'mei'])
      expect(await opens('joel', hers)).toBe(false)
      expect((await upload('joel', nameFor('joel'))).error).not.toBeNull()
    } finally { await sql(`update profiles set status = 'active' where id = $1`, [id('joel')]) }
  })
  test('worship: planners open anyone’s, everyone opens those on a sent roster, never a draft or "I can’t"', async () => {
    const parts = await sql('select * from worship_parts')
    await switched(true, ['worship_schedule'])
    let service
    try {
      service = await putService(sql, { sent: false, roster: { keyboard: id('joel') } })
      await expectOpens(photo, [...LANTERN, 'esther', 'gabriel', 'mei'])
      await sql('update worship_services set sent_at = now() where id = $1', [service.id])
      await expectOpens(photo, [...LANTERN, ...CEDAR, 'gabriel', 'mei'])
      await sql('update worship_roster set coming = false where service_id = $1 and person_id = $2', [service.id, id('joel')])
      await expectOpens(photo, [...LANTERN, 'esther', 'gabriel', 'mei'])
      // Whoever he asks to swap sees who is asking, and he sees who could.
      await sql(`insert into private.worship_swaps (service_id, part, person_id) values ($1, 'keyboard', $2)`, [service.id, id('ivy')])
      await expectOpens(photo, [...LANTERN, 'ivy', 'esther', 'gabriel', 'mei'])
      const olives = await put('olive')
      expect(await opens('joel', olives)).toBe(false)
      // Ivy was asked for Joel's place. Someone else in the same part who cannot come has not asked her.
      const daniels = await put('daniel')
      await addPlace(sql, service, 'keyboard', id('daniel'), false)
      await sql(`update profiles set cell_id = $2 where id = $1`, [id('daniel'), Lantern])
      expect(await opens('ivy', daniels)).toBe(false)
      await sql(`update private.worship_swaps set place = 2 where service_id = $1`, [service.id])
      expect(await opens('ivy', daniels)).toBe(true)
      expect(await opens('ivy', photo)).toBe(false)
      await sql(`update profiles set cell_id = $2 where id = $1`, [id('daniel'), Cedar])
      await sql(`delete from worship_roster where service_id = $1 and place = 2`, [service.id])
      await giveParts(sql, id('olive'), ['keyboard'])
      await expectOpens(olives, [...CEDAR, 'joel', 'gabriel', 'mei'])
      // Not if she is away that day, because her photo would give that away.
      await sql('insert into worship_away select $1, day from worship_services where id = $2', [id('olive'), service.id])
      expect(await opens('joel', olives)).toBe(false)
      expect((await store('joel').list('')).data.map((f) => f.name)).not.toContain(id('olive'))
      await sql('delete from worship_away where person_id = $1', [id('olive')])
      await sql('update worship_services set cancelled_at = now() where id = $1', [service.id])
      await expectOpens(olives, [...CEDAR, 'gabriel', 'mei'])
    } finally {
      await sql('delete from worship_services where id = $1', [service.id])
      await sql('delete from worship_parts where person_id = $1', [id('olive')])
      for (const p of parts.filter((q) => q.person_id === id('olive'))) await giveParts(sql, p.person_id, [p.part])
    }
  })
  test('camp: only camp leaders open the photo of someone who signed up from another cell', async () => {
    await switched(true, ['events_and_camp'])
    await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
    const camp = await putEvent(sql, {})
    try {
      await putSignup(sql, camp, id('joel'))
      await expectOpens(photo, [...LANTERN, 'esther', 'gabriel', 'mei'])
      await switched(false, ['events_and_camp'])
      await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
    } finally { await sql('delete from events where id = $1', [camp]) }
  })
  test('attendance: a leader still opens the photo of someone who came and has moved, only while they lead that cell', async () => {
    await switched(true, ['attendance_and_follow_up'])
    const [meeting] = await sql(`insert into cell_meetings (cell_id, starts_at, place, passage) values ($1, now() - interval '9 days', 'x', 'x') returning id`, [Cedar])
    try {
      await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
      await sql('insert into attendance_lists (meeting_id) values ($1) on conflict do nothing', [meeting.id])
      await sql('insert into attendance (meeting_id, person_id, here) values ($1, $2, true)', [meeting.id, id('joel')])
      await expectOpens(photo, [...LANTERN, 'daniel', 'gabriel', 'mei'])
      await switched(false, ['attendance_and_follow_up'])
      await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
    } finally {
      await sql('delete from attendance where meeting_id = $1', [meeting.id])
      await sql('delete from attendance_lists where meeting_id = $1', [meeting.id])
      await sql('delete from cell_meetings where id = $1', [meeting.id])
    }
  })
  test('the prayer wall: a request with a name shows it, and one without never does', async () => {
    await switched(true, ['prayer_wall'])
    const old = (await sql('select id from prayer_requests')).map((r) => r.id)
    const wall = async (who, request) => (await ok(as(who).rpc('prayer_wall'))).find((r) => r.id === request)
    try {
      const unnamed = await putPrayer(sql, id('joel'), Lantern, { everyone: true, anonymous: true })
      expect(await wall('olive', unnamed)).toMatchObject({ name: null, avatar: null, photo: null })
      expect(await wall('hannah', unnamed)).toMatchObject({ name: null, avatar: null, photo: null })
      expect(await wall('joel', unnamed)).toMatchObject({ mine: true, photo })
      const forCell = await putPrayer(sql, id('joel'), Lantern)
      expect(await wall('hannah', forCell)).toMatchObject({ name: 'joel', photo })
      await expectOpens(photo, [...LANTERN, 'gabriel', 'mei'])
      const forAll = await putPrayer(sql, id('joel'), Lantern, { everyone: true })
      expect(await wall('olive', forAll)).toMatchObject({ name: 'joel', photo })
      await expectOpens(photo, [...LANTERN, ...CEDAR, 'gabriel', 'mei'])
    } finally { await sql('delete from prayer_requests where id <> all($1)', [old]) }
  })
  test('the name of a file is never given to someone who may not open it', async () => {
    await switched(true)
    const old = (await sql('select id from worship_services')).map((s) => s.id)
    await putService(sql, { roster: { keyboard: id('joel') } })
    const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
    try {
      for (const who of ['joel', 'olive', 'esther', 'gabriel']) {
        const [{ team }] = (await ok(as(who).rpc('worship_schedule', { p_from: day(0), p_to: day(9) }))).filter((s) => !old.includes(s.id))
        const given = team.find((p) => p.id === id('joel')).photo
        expect(given, who).toBe(photo)
        expect(await opens(who, given), who).toBe(true)
      }
    } finally { await sql('delete from worship_services where id <> all($1)', [old]) }
  })
})

describe('putting one up', () => {
  test('only into your own folder, under a plain name, and only with an open account', async () => {
    for (const who of [...LOCKED_OUT, 'hannah', 'rachel', 'gabriel']) {
      expect((await upload(who, nameFor('joel'))).error, who).not.toBeNull()
    }
    for (const who of ['sam', 'pat', 'stranger']) expect((await upload(who, nameFor(who))).error, who).not.toBeNull()
    for (const name of [`${id('joel')}/me.jpg`, `${id('joel')}/${crypto.randomUUID()}.png`, `${id('joel')}/a/${crypto.randomUUID()}.jpg`, `${crypto.randomUUID()}.jpg`]) {
      expect((await upload('joel', name)).error, name).not.toBeNull()
    }
  })
  test('only a small JPEG', async () => {
    expect((await upload('joel', nameFor('joel'), new Blob(['<svg/>'], { type: 'image/svg+xml' }))).error).not.toBeNull()
    expect((await upload('joel', nameFor('joel'), jpg(524289))).error).not.toBeNull()
    await ok(upload('joel', nameFor('joel'), jpg(524288)))
  })
  test('nobody uses a file that is not theirs, not there, or puts one on someone else', async () => {
    const hers = nameFor('hannah')
    await ok(upload('hannah', hers))
    for (const who of ['joel', 'rachel', 'gabriel', ...LOCKED_OUT]) await expectRefused(use(who, hers))
    for (const file of [nameFor('joel'), null, '', `${id('joel')}/x.jpg`]) await expectRefused(use('joel', file))
    for (const who of ['joel', 'hannah', 'gabriel']) await expectRefused(as(who).from('profiles').update({ photo: hers }).eq('id', id('hannah')))
    expect(await sql('select id from profiles where photo is not null')).toEqual([])
  })
  test('five spare files at most', async () => {
    await put('joel')
    for (let i = 0; i < 5; i++) await ok(upload('joel', nameFor('joel')))
    expect((await upload('joel', nameFor('joel'))).error).not.toBeNull()
  })
  test('no link to upload with later, and no copying or moving', async () => {
    const mine = await put('joel')
    for (const name of [nameFor('joel'), mine]) for (const upsert of [true, false]) {
      expect((await store('joel').createSignedUploadUrl(name, { upsert })).error).not.toBeNull()
    }
    for (const to of [nameFor('joel'), nameFor('hannah')]) {
      expect((await store('joel').copy(mine, to)).error).not.toBeNull()
      expect((await store('joel').move(mine, to)).error).not.toBeNull()
    }
    expect((await store('joel').upload(mine, jpg(), { upsert: true })).error).not.toBeNull()
  })
})

describe('taking one down', () => {
  const there = async (name) => (await sql(`select 1 from storage.objects where bucket_id = 'photos' and name = $1`, [name])).length === 1
  test('a drawn picture takes its place, and then the file can be cleared away by you', async () => {
    const mine = await put('joel')
    for (const who of ['joel', 'gabriel']) await store(who).remove([mine])
    expect(await there(mine)).toBe(true)
    await ok(as('joel').rpc('change_my_picture', { p_avatar: 4 }))
    expect(await sql('select avatar, photo from profiles where id = $1', [id('joel')])).toEqual([{ avatar: 4, photo: null }])
    await expectOpens(mine, ['joel', 'gabriel', 'mei'])
    for (const who of ['hannah', 'rachel', 'olive', ...LOCKED_OUT]) await store(who).remove([mine])
    expect(await there(mine)).toBe(true)
    await store('joel').remove([mine])
    expect(await there(mine)).toBe(false)
  })
  test('a developer takes down someone else’s, which is logged. Nobody else can', async () => {
    const mine = await put('joel')
    const remove = (who, person) => as(who).rpc('remove_photo', { p_person: id(person) })
    for (const who of [...LOCKED_OUT, 'joel', 'hannah', 'rachel', 'esther']) await expectRefused(remove(who, 'joel'))
    expect(await photoOf('joel')).toBe(mine)
    const logs = () => sql(`select actor_id, person_id from activity_log where action = 'photo_removed'`)
    const already = await logs()
    await ok(remove('mei', 'joel'))
    await ok(remove('mei', 'joel')) // Nothing left to take down, so nothing more to log.
    expect(await photoOf('joel')).toBeNull()
    expect((await logs()).slice(already.length)).toEqual([{ actor_id: id('mei'), person_id: id('joel') }])
    await store('mei').remove([mine])
    expect(await there(mine)).toBe(false)
    // Nobody takes down the owner's, and only the owner takes down a developer's.
    const owners = await put('gabriel')
    await put('mei')
    await expectRefused(remove('mei', 'gabriel'))
    await expectRefused(remove('mei', 'mei'))
    expect(await photoOf('gabriel')).toBe(owners)
    await ok(remove('gabriel', 'mei'))
    expect(await photoOf('mei')).toBeNull()
  })
})
