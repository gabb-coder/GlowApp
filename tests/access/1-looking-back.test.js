// Verses people keep, past meetings, recordings, videos for songs, and announcements with a picture or a pin.
// It leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, inside, ok, rows, sql, world } from './world.js'
import { putNews, putSermon } from './news.js'
import { giveParts, putService } from './worship.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
const were = await sql('select key, is_on from feature_switches')
const switched = (on, ...keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const kept = {}
for (const table of ['announcements', 'worship_services', 'sermons']) kept[table] = (await sql(`select id from ${table}`)).map((r) => r.id)
const keeps = await sql('select person_id, verse from verse_keeps')
const clear = async () => {
  for (const [table, ids] of Object.entries(kept)) await sql(`delete from ${table} where id <> all($1)`, [ids])
}

beforeAll(async () => {
  await switched(true, 'todays_verse', 'cell_groups', 'sermon_notes', 'announcements', 'worship_schedule')
  await giveParts(sql, id('joel'), ['keyboard'])
})
beforeEach(clear)
afterAll(async () => {
  await clear()
  await sql('delete from verse_keeps')
  for (const k of keeps) await sql('insert into verse_keeps (person_id, verse) values ($1, $2)', [k.person_id, k.verse])
  await sql(`delete from worship_parts where person_id = $1 and part = 'keyboard'`, [id('joel')])
  for (const { key, is_on } of were) await switched(is_on, key)
})

describe('verses you keep', () => {
  const keep = (who, verse, more = {}) => as(who).from('verse_keeps').insert({ verse, ...more })
  beforeEach(() => sql(`delete from verse_keeps where verse <> 'PSA 90:12'`))

  test('are seen by nobody else: not your leader, not a developer', async () => {
    await ok(keep('joel', 'JHN 3:16'))
    for (const who of ['rachel', 'hannah', 'gabriel', 'mei', 'olive']) {
      const seen = (await rows(who, 'verse_keeps')).map((k) => k.person_id)
      expect(seen.filter((p) => p !== id(who)), who).toEqual([])
    }
    expect((await rows('joel', 'verse_keeps')).map((k) => k.verse).sort()).toEqual(['JHN 3:16', 'PSA 90:12'])
  })
  test('nobody keeps or drops one for someone else', async () => {
    await expectRefused(keep('rachel', 'JHN 3:16', { person_id: id('joel') }))
    await expectRefused(keep('gabriel', 'JHN 3:16', { person_id: id('joel') }))
    for (const who of ['rachel', 'gabriel']) await inside(who, `delete from public.verse_keeps where verse = 'PSA 90:12'`)
    expect(await sql(`select 1 from verse_keeps where person_id = $1`, [id('joel')])).toHaveLength(1)
    await ok(as('gabriel').from('verse_keeps').upsert({ verse: 'PSA 90:12' }, { onConflict: 'person_id,verse', ignoreDuplicates: true }))
  })
  test('nobody locked out can keep one, and nobody but developers while it is off', async () => {
    for (const who of LOCKED_OUT) await expectRefused(keep(who, 'JHN 3:16'))
    await switched(false, 'todays_verse')
    try {
      expect(await rows('joel', 'verse_keeps')).toEqual([])
      await expectRefused(keep('joel', 'JHN 3:16'))
      await ok(keep('mei', 'JHN 3:16'))
    } finally { await switched(true, 'todays_verse') }
  })
  test('only a place in the Bible fits, and there is an end to how many', async () => {
    for (const bad of ['', 'hello', 'JHN 3', "JHN 3:16 and a note to myself", 'jhn 3:16']) expect((await keep('joel', bad)).error?.code, bad).toBe('23514')
    for (const good of ['1JN 4:19', 'EZK 36:26-27']) await ok(keep('joel', good))
    await sql(`insert into verse_keeps (person_id, verse) select $1, 'PSA 1:' || n from generate_series(1, 397) n`, [id('joel')])
    expect((await keep('joel', 'JHN 3:16')).error?.hint).toBe('enough')
  })
})

describe('past meetings', () => {
  test('are read by that cell only, and not by someone who has left it', async () => {
    const past = (who) => rows(who, 'cell_meetings').then((all) => all.some((m) => m.id === world.meetings.LanternPast))
    for (const who of ['joel', 'hannah', 'rachel', 'gabriel']) expect(await past(who), who).toBe(true)
    for (const who of [...LOCKED_OUT, 'olive', 'ivy', 'daniel', 'esther']) expect(await past(who), who).toBe(false)
    await sql(`insert into study_questions (meeting_id, position, question) values ($1, 1, 'An old question')`, [world.meetings.LanternPast])
    const question = async (who) => (await rows(who, 'study_questions')).some((q) => q.question === 'An old question')
    try {
      for (const who of ['joel', 'rachel']) expect(await question(who), who).toBe(true)
      for (const who of [...LOCKED_OUT, 'olive', 'daniel', 'esther']) expect(await question(who), who).toBe(false)
      await sql(`begin; set local session_replication_role = replica; update profiles set cell_id = '${Cedar}' where name = 'hannah'; commit`)
      try { expect(await past('hannah')).toBe(false); expect(await question('hannah')).toBe(false) } finally {
        await sql(`begin; set local session_replication_role = replica; update profiles set cell_id = '${Lantern}' where name = 'hannah'; commit`)
      }
    } finally { await sql('delete from study_questions where meeting_id = $1', [world.meetings.LanternPast]) }
  })
})

describe('a recording of a sermon', () => {
  const link = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const set = (who, sermon, recording) => as(who).from('sermons').update({ recording }).eq('id', sermon).select('id')
  test('only whoever writes sermons can add one, and only people who see the sermon see it', async () => {
    const [open, draft] = [await putSermon(sql), await putSermon(sql, { published: false })]
    for (const who of [...LOCKED_OUT, 'joel', 'rachel', 'esther']) { const { data } = await set(who, open, link); expect(data ?? [], who).toEqual([]) }
    for (const s of [open, draft]) expect(await ok(set('gabriel', s, link))).toHaveLength(1)
    const seen = async (who, s) => (await rows(who, 'sermons')).find((r) => r.id === s)?.recording
    expect(await seen('joel', open)).toBe(link)
    expect(await seen('joel', draft)).toBeUndefined()
    for (const who of LOCKED_OUT) expect(await seen(who, open)).toBeUndefined()
  })
  test('only a plain https address is taken', async () => {
    const open = await putSermon(sql)
    for (const bad of ['javascript:alert(1)', 'http://example.com', 'https://youtube.com@evil.test/x', 'https://a b.com', 'https://nodot', 'https://a.com\\@b.com', 'x https://a.com', `https://a.com/${'x'.repeat(500)}`]) {
      expect((await set('gabriel', open, bad)).error?.code, bad).toBe('23514')
    }
    for (const good of ['https://example.com', 'https://example.com/a?b=c#d', 'https://open.spotify.com/episode/1@2']) await ok(set('gabriel', open, good))
  })
})

describe('a video for a song', () => {
  const song = { title: 'Amazing Grace', title_zh: '', song_key: 'G', chords: null }
  const video = 'https://youtu.be/dQw4w9WgXcQ'
  const save = (who, service, p_songs, p_before = []) => as(who).rpc('save_songs', { p_service: service.id, p_songs, p_before })
  const videos = async (who, service) => (await rows(who, 'worship_songs', 'service_id, video')).filter((s) => s.service_id === service.id).map((s) => s.video)
  test('is added by whoever writes the songs, seen by who sees the service, and only from YouTube', async () => {
    const [sent, draft] = [await putService(sql), await putService(sql, { days: 10, sent: false })]
    for (const who of [...LOCKED_OUT, 'joel', 'rachel']) await expectRefused(save(who, sent, [{ ...song, video }]))
    for (const s of [sent, draft]) await ok(save('esther', s, [{ ...song, video }]))
    expect(await videos('joel', sent)).toEqual([video])
    expect(await videos('joel', draft)).toEqual([])
    for (const who of LOCKED_OUT) expect(await videos(who, sent)).toEqual([])
    for (const bad of ['https://youtu.be/short', 'https://evil.test/dQw4w9WgXcQ', 'javascript:alert(1)']) {
      expect((await save('esther', sent, [{ ...song, video: bad }], [{ ...song, video }])).error?.code, bad).toBe('23514')
    }
  })
  test('an older app saves songs without one as before, and never drops one it does not know of', async () => {
    const service = await putService(sql)
    await ok(save('esther', service, [song]))
    await ok(save('esther', service, [{ ...song, song_key: 'D' }], [song]))
    await ok(save('esther', service, [{ ...song, video }], [{ ...song, song_key: 'D' }]))
    expect((await save('esther', service, [{ ...song, song_key: 'A' }], [song])).error?.code).toBe('22023')
    expect(await videos('joel', service)).toEqual([video])
  })
})

describe('pinned announcements', () => {
  const pin = (who, news, pinned = true) => as(who).from('announcements').update({ pinned }).eq('id', news).select('id')
  const list = async (who) => (await ok(as(who).rpc('news'))).filter((n) => !n.is_over).map((n) => [n.title, n.pinned])
  test('one at a time for each cell and one for everyone, at the top', async () => {
    const a = await putNews(sql, id('rachel'), Lantern, { title: 'A', ago: 3 })
    const b = await putNews(sql, id('rachel'), Lantern, { title: 'B', ago: 2 })
    const all = await putNews(sql, id('gabriel'), null, { title: 'All', ago: 4 })
    await putNews(sql, id('rachel'), Lantern, { title: 'New' })
    await ok(pin('rachel', a)); await ok(pin('gabriel', all)); await ok(pin('rachel', b))
    expect(await list('joel')).toEqual([['B', true], ['All', true], ['New', false], ['A', false]])
    await ok(pin('rachel', b, false))
    expect(await list('joel')).toEqual([['All', true], ['New', false], ['B', false], ['A', false]])
  })
  test('only by whoever may change it', async () => {
    const news = await putNews(sql, id('rachel'), Lantern)
    const all = await putNews(sql, id('gabriel'), null)
    for (const [who, n] of [...LOCKED_OUT, 'joel', 'daniel', 'esther'].map((w) => [w, news]).concat([['rachel', all], ['joel', all]])) {
      const { data } = await pin(who, n)
      expect(data ?? [], who).toEqual([])
    }
    expect(await sql('select 1 from announcements where pinned')).toEqual([])
    expect((await as('rachel').from('announcements').insert({ cell_id: Cedar, title: 'x', words: 'x', pinned: true })).error?.code).toBe('42501')
  })
  test('pinning is not written down as a change to either', async () => {
    const [a, b] = [await putNews(sql, id('rachel'), Lantern), await putNews(sql, id('rachel'), Lantern)]
    const count = async () => (await sql(`select 1 from activity_log where action = 'news_changed'`)).length
    const before = await count()
    await ok(pin('rachel', a)); await ok(pin('rachel', b))
    expect(await count()).toBe(before)
  })
})

describe('a picture on an announcement', () => {
  const store = (who) => as(who).storage.from('news-pictures')
  const jpg = new Blob([new Uint8Array(200).fill(1)], { type: 'image/jpeg' })
  const upload = (who, name) => store(who).upload(name, jpg, { contentType: 'image/jpeg' })
  const nameFor = (news) => `${news}/${crypto.randomUUID()}.jpg`
  const opens = async (who, name) => (await store(who).download(name)).error === null
  const there = async (name) => (await sql(`select 1 from storage.objects where bucket_id = 'news-pictures' and name = $1`, [name])).length === 1
  const post = async (who, cell, more = {}) => {
    const news = crypto.randomUUID()
    const picture = nameFor(news)
    await ok(upload(who, picture))
    await ok(as(who).from('announcements').insert({ id: news, cell_id: cell, title: 'With a picture', words: 'Look', picture, ...more }))
    return { news, picture }
  }
  const all = async () => (await sql(`select name from storage.objects where bucket_id = 'news-pictures'`)).map((o) => o.name)
  beforeEach(async () => { const names = await all(); if (names.length) await store('gabriel').remove(names) })
  afterAll(async () => { await clear(); const names = await all(); if (names.length) await store('gabriel').remove(names); expect(await all()).toEqual([]) })

  test('opens for the people who see that announcement, and nobody else', async () => {
    const { picture } = await post('rachel', Lantern)
    for (const who of ['joel', 'hannah', 'rachel', 'gabriel', 'mei']) expect(await opens(who, picture), who).toBe(true)
    for (const who of [...LOCKED_OUT, 'olive', 'ivy', 'daniel', 'esther']) expect(await opens(who, picture), who).toBe(false)
    const open = await post('gabriel', null)
    for (const who of ['joel', 'olive', 'esther']) expect(await opens(who, open.picture), who).toBe(true)
    for (const who of LOCKED_OUT) expect(await opens(who, open.picture), who).toBe(false)
    await switched(false, 'announcements')
    try { expect(await opens('joel', open.picture)).toBe(false); expect(await opens('gabriel', open.picture)).toBe(true) } finally { await switched(true, 'announcements') }
  })
  test('there is no link that opens for anyone, and no list of them', async () => {
    const { news, picture } = await post('rachel', Lantern)
    for (const who of ['joel', 'rachel', 'mei', 'olive']) expect((await store(who).createSignedUrl(picture, 60)).error, who).not.toBeNull()
    for (const who of ['joel', 'olive', 'nobody']) expect((await store(who).list(news)).data ?? [], who).toEqual([])
    expect((await fetch(`${world.url}/storage/v1/object/public/news-pictures/${picture}`)).ok).toBe(false)
  })
  test('is closed again once it is over, except to whoever can change it', async () => {
    const { news, picture } = await post('rachel', Lantern)
    await sql('update announcements set shown_until = private.today() - 1 where id = $1', [news])
    expect(await opens('joel', picture)).toBe(false)
    expect(await opens('rachel', picture)).toBe(true)
  })
  test('only people who post can add one, and only for a cell they post to', async () => {
    for (const who of [...LOCKED_OUT, 'joel', 'olive', 'esther']) expect((await upload(who, nameFor(crypto.randomUUID()))).error, who).not.toBeNull()
    const { news } = await post('rachel', Lantern)
    for (const who of ['daniel', 'joel']) expect((await upload(who, nameFor(news))).error, who).not.toBeNull()
    for (const bad of ['x.jpg', `${news}/x.jpg`, `${news}/${crypto.randomUUID()}.png`, `${news}/../${crypto.randomUUID()}.jpg`]) expect((await upload('rachel', bad)).error, bad).not.toBeNull()
  })
  test('nobody else can take it away, and whoever can change the announcement can', async () => {
    const { picture } = await post('rachel', Lantern)
    for (const who of [...LOCKED_OUT, 'joel', 'daniel', 'esther']) { await store(who).remove([picture]); expect(await there(picture), who).toBe(true) }
    await store('rachel').remove([picture])
    expect(await there(picture)).toBe(false)
  })
  test('one that was never posted is seen and cleared only by whoever added it, and developers', async () => {
    const name = nameFor(crypto.randomUUID())
    await ok(upload('rachel', name))
    for (const who of ['joel', 'daniel']) { expect(await opens(who, name), who).toBe(false); await store(who).remove([name]); expect(await there(name)).toBe(true) }
    await store('rachel').remove([name])
    expect(await there(name)).toBe(false)
  })
  test('an announcement cannot show a picture that belongs to another', async () => {
    const { picture } = await post('daniel', Cedar)
    const { error } = await as('rachel').from('announcements').insert({ cell_id: Lantern, title: 'Theirs', words: 'x', picture })
    expect(error?.code).toBe('23514')
    for (const bad of ['../x.jpg', 'https://evil.test/a.jpg']) expect((await as('rachel').from('announcements').insert({ cell_id: Lantern, title: 'x', words: 'x', picture: bad })).error?.code).toBe('23514')
  })
  test('ten files at most for one', async () => {
    const { news } = await post('rachel', Lantern)
    for (let n = 0; n < 9; n++) await ok(upload('rachel', nameFor(news)))
    expect((await upload('rachel', nameFor(news))).error).not.toBeNull()
  })
})
