// Who can change what. After every refused change the stored row is checked too.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { joinWith } from './guess.js'

const { cells, meetings } = world
const NOT_ALLOWED = ['nobody', 'stranger', 'sam', 'pat', 'joel', 'rachel', 'esther']
const person = async (name) => (await sql('select * from profiles where id = $1', [id(name)]))[0]
// A refused update is either an error or touches no rows.
async function expectNoChange(call, look) {
  const before = await look()
  const { data } = await call.select()
  expect(data ?? []).toEqual([])
  expect(await look()).toEqual(before)
}

describe('your own profile', () => {
  test('your language is remembered', async () => {
    await ok(as('joel').from('profiles').update({ language: 'zh-Hans' }).eq('id', id('joel')))
    expect((await person('joel')).language).toBe('zh-Hans')
    expect((await as('joel').from('profiles').update({ language: 'fr' }).eq('id', id('joel'))).error).not.toBeNull()
  })
  test("nobody can change another person's language", async () => {
    for (const who of ['hannah', 'rachel', 'gabriel']) {
      await expectNoChange(as(who).from('profiles').update({ language: 'en' }).eq('id', id('joel')), () => person('joel'))
    }
  })
  test.each([{ level: 'developer' }, { status: 'active' }, { cell_id: world.cells.Cedar }, { name: 'Rachel' }, { id: world.people.hannah.id }])(
    'nobody can set %o on themselves', async (change) => {
      for (const who of ['joel', 'sam', 'pat', 'rachel']) {
        await expectNoChange(as(who).from('profiles').update(change).eq('id', id(who)), () => person(who))
      }
    })
  test.each([
    ['profiles', { name: 'x' }], ['person_details', { birth_year: 1990 }], ['leader_areas', { area: 'camp' }],
    ['parent_approvals', { answer: 'approved' }], ['invite_codes', { max_uses: 200 }],
    ['owner', { person_id: '00000000-0000-0000-0000-000000000000' }], ['activity_log', { action: 'x' }],
    ['reading_plans', { title: 'x' }], ['reading_plan_days', { book: 'GEN' }],
    ['owner', { person_id: '00000000-0000-0000-0000-000000000000' }], ['activity_log', { action: 'x' }], ['camp_photos', { hidden_at: null }],
  ])(
    'nobody can add to, change or delete from %s directly, not even a developer', async (table, change) => {
      const key = ['person_details', 'parent_approvals', 'owner'].includes(table) ? 'person_id' : table === 'reading_plan_days' ? 'plan_id' : 'id'
      const all = () => sql(`select * from ${table} x order by ${key}, x::text`)
      const before = await all()
      expect(before.length).toBeGreaterThan(0)
      for (const who of ['nobody', 'joel', 'rachel', 'gabriel']) {
        await expectRefused(as(who).from(table).insert({}))
        await expectRefused(as(who).from(table).update(change).not(key, 'is', null))
        await expectRefused(as(who).from(table).delete().not(key, 'is', null))
      }
      expect(await all()).toEqual(before)
    })
  test('nobody can delete a cell, or add or delete a feature switch', async () => {
    for (const who of ['nobody', 'joel', 'rachel', 'gabriel']) {
      await expectRefused(as(who).from('cells').delete().eq('id', cells.Lantern))
      await expectRefused(as(who).from('feature_switches').insert({ key: 'extra', is_on: true }))
      await expectRefused(as(who).from('feature_switches').delete().eq('key', 'quiz'))
    }
  })
})

describe('feature switches', () => {
  const isOn = async () => (await sql(`select is_on from feature_switches where key = 'cell_groups'`))[0].is_on
  const flip = (who, on) => as(who).from('feature_switches').update({ is_on: on }).eq('key', 'cell_groups')
  afterAll(async () => { await sql(`update feature_switches set is_on = true where key = 'cell_groups'`) })

  test('only a developer can switch', async () => {
    for (const who of NOT_ALLOWED) await expectNoChange(flip(who, false), isOn)
  })
  test('switched off, the database itself hides the part from everyone but developers', async () => {
    await ok(flip('gabriel', false))
    for (const who of ['joel', 'rachel']) {
      for (const table of ['cells', 'cell_meetings', 'study_questions', 'meeting_replies']) {
        expect(await ok(as(who).from(table).select())).toEqual([])
      }
      // Leaders still see who is waiting for a parent, so joining carries on.
      expect((await ok(as(who).from('profiles').select())).map((p) => p.id).sort())
        .toEqual((who === 'rachel' ? [id('rachel'), id('sam')] : [id(who)]).sort())
      await expectRefused(as(who).from('meeting_replies').insert({ meeting_id: meetings.Lantern, answer: 'coming' }))
    }
    await expectRefused(as('rachel').from('cell_meetings').insert({ cell_id: cells.Lantern, starts_at: '2099-01-01' }))
    await expectNoChange(as('rachel').from('cells').update({ place: 'Elsewhere' }).eq('id', cells.Lantern),
      () => sql('select * from cells where id = $1', [cells.Lantern]))
    await expectNoChange(as('rachel').from('study_questions').update({ question: 'x' }).eq('meeting_id', meetings.Lantern),
      () => sql('select * from study_questions where meeting_id = $1', [meetings.Lantern]))
    expect(await ok(as('gabriel').from('cells').select())).toHaveLength(2)
    await ok(flip('gabriel', true))
    expect(await ok(as('joel').from('cells').select())).toHaveLength(1)
  })
})

describe('cells and meetings', () => {
  const meeting = async () => (await sql('select * from cell_meetings where id = $1', [meetings.Lantern]))[0]
  test('only a developer can make a cell', async () => {
    for (const who of NOT_ALLOWED) await expectRefused(as(who).from('cells').insert({ name: 'Fake' }))
    await ok(as('gabriel').from('cells').insert({ name: 'Olive' }))
    expect(await sql(`select 1 from activity_log where action = 'cell_made' and actor_id = $1`, [id('gabriel')])).toHaveLength(1)
    await sql(`delete from cells where name = 'Olive'`)
  })
  test("only its leader or a developer can change a cell, and only to a real WhatsApp link", async () => {
    const cell = async () => (await sql('select * from cells where id = $1', [cells.Lantern]))[0]
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel', 'esther']) {
      await expectNoChange(as(who).from('cells').update({ place: 'Elsewhere' }).eq('id', cells.Lantern), cell)
    }
    await expectNoChange(as('esther').from('cells').update({ place: 'Elsewhere' }).eq('id', cells.Cedar),
      () => sql('select * from cells where id = $1', [cells.Cedar]))
    await ok(as('rachel').from('cells').update({ place: "Rachel's place" }).eq('id', cells.Lantern))
    expect((await cell()).place).toBe("Rachel's place")
    expect((await as('rachel').from('cells').update({ whatsapp_url: 'https://evil.example' }).eq('id', cells.Lantern)).error).not.toBeNull()
  })
  test('only its leader or a developer can add or change a meeting', async () => {
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel', 'esther']) {
      await expectRefused(as(who).from('cell_meetings').insert({ cell_id: cells.Lantern, starts_at: '2099-01-01' }))
      await expectNoChange(as(who).from('cell_meetings').update({ passage: 'x' }).eq('id', meetings.Lantern), meeting)
    }
    await expectRefused(as('esther').from('cell_meetings').insert({ cell_id: cells.Cedar, starts_at: '2099-01-01' }))
    await expectNoChange(as('esther').from('cell_meetings').update({ passage: 'x' }).eq('id', meetings.Cedar),
      () => sql('select * from cell_meetings where id = $1', [meetings.Cedar]))
    await ok(as('rachel').from('cell_meetings').update({ passage_zh: '马可福音 2:1-12' }).eq('id', meetings.Lantern))
    expect((await meeting()).passage_zh).toBe('马可福音 2:1-12')
  })
  test('a cancelled meeting gives its time back, and a planned one keeps it', async () => {
    const plan = () => as('rachel').from('cell_meetings').insert({ cell_id: cells.Lantern, starts_at: '2098-01-01T12:00:00Z' })
    await ok(plan())
    expect((await plan()).error.code).toBe('23505')
    await ok(as('rachel').from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('cell_id', cells.Lantern).eq('starts_at', '2098-01-01T12:00:00Z'))
    await ok(plan())
    await sql(`delete from cell_meetings where starts_at > '2098-01-01'`)
  })
  test('a member cannot cancel a past meeting, and its leader can', async () => {
    const past = () => sql('select * from cell_meetings where id = $1', [meetings.LanternPast])
    const cancel = (who) => as(who).from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('id', meetings.LanternPast)
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel']) await expectNoChange(cancel(who), past)
    await ok(cancel('rachel'))
    expect((await past())[0].cancelled_at).not.toBeNull()
    await sql('update cell_meetings set cancelled_at = null where id = $1', [meetings.LanternPast])
  })
  test('a meeting moved to another day asks everyone again, and a new time that day does not', async () => {
    const [{ id: moved }] = await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, '2098-03-03T12:00:00Z') returning id`, [cells.Lantern])
    const answers = async () => (await sql('select answer from meeting_replies where meeting_id = $1', [moved])).map((r) => r.answer)
    const to = (starts_at) => as('rachel').from('cell_meetings').update({ starts_at }).eq('id', moved)
    await ok(as('joel').from('meeting_replies').insert({ meeting_id: moved, answer: 'coming' }))
    await ok(to('2098-03-03T11:00:00Z'))
    expect(await answers()).toEqual(['coming'])
    // Still 3 March in London, but already 4 March in Malaysia.
    await ok(to('2098-03-03T17:00:00Z'))
    expect(await answers()).toEqual([])
    await sql('delete from cell_meetings where id = $1', [moved])
  })
  test('a meeting cannot be moved to another cell or deleted', async () => {
    await expectNoChange(as('rachel').from('cell_meetings').update({ cell_id: cells.Cedar }).eq('id', meetings.Lantern), meeting)
    await expectRefused(as('rachel').from('cell_meetings').delete().eq('id', meetings.Lantern))
  })
  test('only its leader or a developer can write study questions', async () => {
    const questions = () => sql('select * from study_questions where meeting_id = $1 order by position', [meetings.Lantern])
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel', 'esther']) {
      await expectRefused(as(who).from('study_questions').insert({ meeting_id: meetings.Lantern, position: 9, question: 'x' }))
      await expectNoChange(as(who).from('study_questions').update({ question: 'x' }).eq('meeting_id', meetings.Lantern), questions)
      await expectNoChange(as(who).from('study_questions').delete().eq('meeting_id', meetings.Lantern), questions)
    }
    await expectRefused(as('esther').from('study_questions').insert({ meeting_id: meetings.Cedar, position: 9, question: 'x' }))
    // The whole list saves in one go.
    await ok(as('rachel').from('study_questions').upsert([
      { meeting_id: meetings.Lantern, position: 1, question: 'What did it cost them?' },
      { meeting_id: meetings.Lantern, position: 2, question: 'Who could you carry?' },
    ], { onConflict: 'meeting_id,position' }))
    expect((await questions()).map((q) => q.question)).toEqual(['What did it cost them?', 'Who could you carry?'])
    await expectNoChange(as('esther').from('study_questions').delete().eq('meeting_id', meetings.Cedar),
      () => sql('select * from study_questions where meeting_id = $1', [meetings.Cedar]))
    // A leader cannot slip a question into another cell's meeting.
    await expectRefused(as('rachel').from('study_questions').update({ meeting_id: meetings.Cedar, position: 5 }).eq('meeting_id', meetings.Lantern).eq('position', 2))
    await ok(as('rachel').from('study_questions').delete().eq('meeting_id', meetings.Lantern).eq('position', 2))
    expect(await questions()).toHaveLength(1)
  })
})

describe('"I\'m coming" replies', () => {
  const reply = (who, meeting, answer = 'coming', extra = {}) =>
    as(who).from('meeting_replies').upsert({ meeting_id: meeting, person_id: id(who === 'nobody' ? 'joel' : who), answer, ...extra })
  // Saving over an answer and adding a new one take different paths in the database, so both are tried.
  const plain = (who, meeting) => as(who).from('meeting_replies').insert({ meeting_id: meeting, answer: 'coming' })
  const stored = async (who) => (await sql('select answer from meeting_replies where person_id = $1', [id(who)])).map((r) => r.answer)

  test('you can answer, change it and take it back', async () => {
    await ok(reply('rachel', meetings.Lantern))
    await ok(reply('rachel', meetings.Lantern, 'not_this_week'))
    expect(await stored('rachel')).toEqual(['not_this_week'])
    await ok(as('rachel').from('meeting_replies').delete().eq('person_id', id('rachel')))
    expect(await stored('rachel')).toEqual([])
  })
  test("nobody can answer for another person, or change or remove their answer", async () => {
    for (const who of ['nobody', 'hannah', 'rachel', 'gabriel']) {
      await expectRefused(as(who).from('meeting_replies').insert({ meeting_id: meetings.Lantern, person_id: id('esther'), answer: 'coming' }))
      await expectNoChange(as(who).from('meeting_replies').update({ answer: 'not_this_week' }).eq('person_id', id('joel')), () => stored('joel'))
      await expectNoChange(as(who).from('meeting_replies').delete().eq('person_id', id('joel')), () => stored('joel'))
    }
  })
  test("you cannot answer for another cell, a past meeting or a cancelled one", async () => {
    await expectRefused(reply('joel', meetings.Cedar))
    await expectRefused(reply('joel', meetings.LanternPast))
    await expectRefused(reply('joel', meetings.LanternCancelled))
    await expectRefused(reply('daniel', meetings.Lantern))
    await expectRefused(plain('joel', meetings.Cedar))
    await expectRefused(plain('daniel', meetings.Lantern))
  })
  test('you cannot turn your answer into someone else\'s, or move it to another meeting', async () => {
    const all = () => sql('select * from meeting_replies order by meeting_id, person_id')
    const before = await all()
    await expectRefused(as('joel').from('meeting_replies').update({ person_id: id('rachel') }).eq('person_id', id('joel')))
    await expectRefused(as('joel').from('meeting_replies').update({ meeting_id: meetings.LanternPast }).eq('person_id', id('joel')))
    expect(await all()).toEqual(before)
  })
  test('answers are fixed once a meeting has started or been cancelled', async () => {
    for (const meeting of [meetings.LanternPast, meetings.LanternCancelled]) {
      await sql(`insert into meeting_replies values ($1, $2, 'coming')`, [meeting, id('joel')])
      const look = () => sql('select answer from meeting_replies where meeting_id = $1', [meeting])
      await expectNoChange(as('joel').from('meeting_replies').update({ answer: 'not_this_week' }).eq('meeting_id', meeting), look)
      await expectNoChange(as('joel').from('meeting_replies').delete().eq('meeting_id', meeting), look)
      await sql('delete from meeting_replies where meeting_id = $1', [meeting])
    }
  })
  test('waiting and paused people cannot answer', async () => {
    for (const who of ['stranger', 'sam', 'pat']) {
      await expectRefused(reply(who, meetings.Lantern))
      await expectRefused(plain(who, meetings.Lantern))
    }
  })
})

describe('console actions', () => {
  const calls = {
    set_level: { p_person: id('hannah'), p_level: 'leader' },
    create_password_link: { p_person: id('hannah') },
    give_leader_area: { p_person: id('esther'), p_area: 'worship' },
    take_leader_area: { p_person: id('esther'), p_area: 'camp' },
    move_to_cell: { p_person: id('hannah'), p_cell: cells.Cedar },
    set_paused: { p_person: id('hannah'), p_paused: true },
    remove_person: { p_person: id('hannah') },
    create_invite_code: { p_cell: cells.Lantern },
    mark_under_18: { p_person: id('hannah'), p_birth_year: new Date().getFullYear() - 15, p_parent_phone: '0123456789' },
    stop_invite_code: { p_code_id: '00000000-0000-0000-0000-000000000000' },
  }
  const everything = async () => [await sql('select * from profiles order by id'), await sql('select * from leader_areas order by id'),
    await sql('select * from invite_codes order by id'), await sql('select * from private.password_links order by person_id')]
  test.each(Object.entries(calls))('%s is refused for everyone but developers', async (fn, args) => {
    const before = await everything()
    for (const who of NOT_ALLOWED) await expectRefused(as(who).rpc(fn, args))
    expect(await everything()).toEqual(before)
  })
  test('only the owner can make a developer, or take it away', async () => {
    const set = (who, target, level) => as(who).rpc('set_level', { p_person: id(target), p_level: level })
    for (const who of [...NOT_ALLOWED, 'mei']) await expectRefused(set(who, 'esther', 'developer'))
    expect((await person('esther')).level).toBe('leader')
    await ok(set('gabriel', 'esther', 'developer'))
    expect((await person('esther')).level).toBe('developer')
    // A developer sees everything, so the areas they led are dropped and do not come back by themselves.
    expect(await sql('select 1 from leader_areas where person_id = $1', [id('esther')])).toEqual([])
    for (const level of ['member', 'leader']) await expectRefused(set('mei', 'esther', level))
    expect((await person('esther')).level).toBe('developer')
    await ok(set('gabriel', 'esther', 'leader'))
    await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'camp' }))
  })
  test('another developer can still make leaders and members', async () => {
    await ok(as('mei').rpc('set_level', { p_person: id('olive'), p_level: 'leader' }))
    expect((await person('olive')).level).toBe('leader')
    await ok(as('mei').rpc('set_level', { p_person: id('olive'), p_level: 'member' }))
  })
  test('only the owner can pause, unpause or lock a developer', async () => {
    await ok(as('gabriel').rpc('set_level', { p_person: id('olive'), p_level: 'developer' }))
    const pause = (who, on) => as(who).rpc('set_paused', { p_person: id('olive'), p_paused: on })
    const lock = { p_person: id('olive'), p_birth_year: new Date().getFullYear() - 15, p_parent_phone: '0123456789' }
    await expectRefused(pause('mei', true))
    await expectRefused(as('mei').rpc('mark_under_18', lock))
    await expectRefused(as('mei').rpc('move_to_cell', { p_person: id('olive'), p_cell: cells.Lantern }))
    expect(await person('olive')).toMatchObject({ level: 'developer', status: 'active' })
    await ok(pause('gabriel', true))
    await expectRefused(pause('mei', false))
    expect((await person('olive')).status).toBe('paused')
    await ok(pause('gabriel', false))
    await ok(as('gabriel').rpc('set_level', { p_person: id('olive'), p_level: 'member' }))
    await sql(`update invite_codes set stopped_at = null where not for_owner`)
    await sql(`insert into meeting_replies values ($1, $2, 'coming')`, [meetings.Cedar, id('olive')])
  })
  test('someone who is not active cannot be made a developer', async () => {
    for (const who of ['sam', 'pat']) {
      expect((await as('gabriel').rpc('set_level', { p_person: id(who), p_level: 'developer' })).error.message).toContain('not active')
    }
  })
  test('nobody can change the owner, not another developer and not the database itself', async () => {
    const owner = id('gabriel')
    const before = await everything()
    for (const level of ['member', 'leader', 'developer']) await expectRefused(as('mei').rpc('set_level', { p_person: owner, p_level: level }))
    await expectRefused(as('mei').rpc('set_paused', { p_person: owner, p_paused: true }))
    await expectRefused(as('mei').rpc('remove_person', { p_person: owner }))
    await expectRefused(as('mei').rpc('mark_under_18', { p_person: owner, p_birth_year: new Date().getFullYear() - 15, p_parent_phone: '0123456789' }))
    await expectRefused(as('mei').rpc('create_password_link', { p_person: owner }))
    await expectRefused(as('mei').rpc('move_to_cell', { p_person: owner, p_cell: cells.Cedar }))
    await expect(sql(`update profiles set level = 'member' where id = $1`, [owner])).rejects.toThrow('owner')
    await expect(sql(`update profiles set status = 'paused' where id = $1`, [owner])).rejects.toThrow('owner')
    await expect(sql('delete from auth.users where id = $1', [owner])).rejects.toThrow('owner')
    expect(await everything()).toEqual(before)
  })
  test('there is one owner, and the code that made them is dead', async () => {
    await expect(sql('select private.make_owner_code()')).rejects.toThrow('already an owner')
    await expect(sql('insert into owner (person_id) values ($1)', [id('mei')])).rejects.toThrow('owner_pkey')
    expect(await sql('select uses, max_uses from invite_codes where for_owner')).toEqual([{ uses: 1, max_uses: 1 }])
  })
  test('a paused leader or developer loses everything at once', async () => {
    const pause = (who, on) => ok(as('gabriel').rpc('set_paused', { p_person: id(who), p_paused: on }))
    await pause('rachel', true)
    expect((await ok(as('rachel').from('profiles').select())).map((p) => p.id)).toEqual([id('rachel')])
    for (const table of ['parent_approvals', 'invite_codes', 'leader_areas', 'cells', 'cell_meetings']) {
      expect(await ok(as('rachel').from(table).select())).toEqual([])
    }
    await expectRefused(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    await pause('rachel', false)
    await pause('mei', true)
    for (const table of ['person_details', 'activity_log', 'cells']) expect(await ok(as('mei').from(table).select())).toEqual([])
    await expectRefused(as('mei').rpc('set_level', { p_person: id('joel'), p_level: 'leader' }))
    await pause('mei', false)
  })
  test('pausing someone stops the invite codes they could know', async () => {
    // Rachel and Mei were just paused and unpaused, and Mei is a developer, so every code is stopped.
    expect(await sql('select code from invite_codes where stopped_at is null and not for_owner')).toEqual([])
    await sql('update invite_codes set stopped_at = null where not for_owner')
  })
  test('a paused person cannot come back with any code they ever saw, even after being stepped down or moved first', async () => {
    const dev = as('gabriel')
    const open = async () => (await sql('select code from invite_codes where stopped_at is null and not for_owner order by code')).map((c) => c.code)
    const [{ code: noCell }] = await sql('select private.make_code(null, 200, 90) as code')
    const { Lantern, Cedar } = world.codes
    const pause = async (who) => {
      await ok(dev.rpc('set_paused', { p_person: id(who), p_paused: true }))
      const left = await open()
      await ok(dev.rpc('set_paused', { p_person: id(who), p_paused: false }))
      await sql('update invite_codes set stopped_at = null where code = any($1)', [[Lantern, Cedar, noCell]])
      return left
    }
    await sql('update invite_codes set stopped_at = now() where not for_owner and code <> all($1)', [[Lantern, Cedar, noCell]])
    const all = [Cedar, noCell, Lantern].sort()
    expect(await open()).toEqual(all)
    // Mei saw every code as a developer. Stepping her down first does not change that.
    await ok(dev.rpc('set_level', { p_person: id('mei'), p_level: 'member' }))
    expect(await pause('mei')).toEqual([])
    await ok(dev.rpc('set_level', { p_person: id('mei'), p_level: 'developer' }))
    // A member's own cell only.
    expect(await pause('ivy')).toEqual(all.filter((c) => c !== Cedar))
    // Moved out of the cell first, they still know its code. Being in no cell shows nobody the codes for no cell.
    await ok(dev.rpc('move_to_cell', { p_person: id('hannah'), p_cell: null }))
    expect(await pause('hannah')).toEqual(all.filter((c) => c !== Lantern))
    await ok(dev.rpc('move_to_cell', { p_person: id('hannah'), p_cell: cells.Lantern }))
    // Leading camp shows them no codes beyond their own cell's.
    await ok(dev.rpc('give_leader_area', { p_person: id('daniel'), p_area: 'camp' }))
    expect(await pause('daniel')).toEqual(all.filter((c) => c !== Cedar))
    await ok(dev.rpc('take_leader_area', { p_person: id('daniel'), p_area: 'camp' }))
    // Joining with a code for no cell does.
    const guest = createClient(world.url, world.key, { auth: { persistSession: false } })
    const { user } = await ok(guest.auth.signUp({ email: 'guest@example.com', password: world.password }))
    await ok(joinWith(guest, { p_code: noCell, p_name: 'guest', p_birth_year: 2000, p_language: 'en', p_consent_version: 'test' }))
    await ok(dev.rpc('set_paused', { p_person: user.id, p_paused: true }))
    expect(await open()).toEqual([Cedar, Lantern])
    await sql(`insert into meeting_replies values ($1, $2, 'not_this_week'), ($3, $4, 'not_this_week')`, [meetings.Lantern, id('hannah'), meetings.Cedar, id('ivy')])
    await sql('update invite_codes set stopped_at = now() where code = $1', [noCell])
  })
  test('each action does what it says', async () => {
    const dev = as('gabriel')
    const code = await ok(dev.rpc('create_invite_code', { p_cell: cells.Cedar }))
    expect(code).toMatch(/^CEDAR-[2-9A-HJ-NP-Z]{6}$/)
    const [made] = await sql('select * from invite_codes where code = $1', [code])
    expect(made.cell_id).toBe(cells.Cedar)
    await ok(dev.rpc('stop_invite_code', { p_code_id: made.id }))
    expect((await sql('select stopped_at from invite_codes where id = $1', [made.id]))[0].stopped_at).not.toBeNull()

    await ok(dev.rpc('take_leader_area', { p_person: id('rachel'), p_area: 'cell', p_cell: cells.Lantern }))
    expect(await ok(as('rachel').from('invite_codes').select())).toEqual([])
    await ok(dev.rpc('give_leader_area', { p_person: id('rachel'), p_area: 'cell', p_cell: cells.Lantern }))
    expect(await ok(as('rachel').from('invite_codes').select())).not.toEqual([])

    await ok(dev.rpc('move_to_cell', { p_person: id('hannah'), p_cell: cells.Cedar }))
    expect((await ok(as('hannah').from('cells').select())).map((c) => c.name)).toEqual(['Cedar'])
    expect(await sql('select 1 from meeting_replies where person_id = $1', [id('hannah')])).toEqual([])
    await ok(dev.rpc('move_to_cell', { p_person: id('hannah'), p_cell: cells.Lantern }))
  })
  test('nobody can change, pause or remove themselves, not even the owner', async () => {
    await expectRefused(as('gabriel').rpc('set_level', { p_person: id('gabriel'), p_level: 'member' }))
    await expectRefused(as('gabriel').rpc('set_paused', { p_person: id('gabriel'), p_paused: true }))
    for (const who of ['gabriel', 'mei']) await expectRefused(as(who).rpc('remove_person', { p_person: id(who) }))
    expect(await person('gabriel')).toBeTruthy()
  })
  test('losing leader level or being paused takes effect at once', async () => {
    await ok(as('gabriel').rpc('set_level', { p_person: id('daniel'), p_level: 'member' }))
    expect(await ok(as('daniel').from('invite_codes').select())).toEqual([])
    await expectRefused(as('daniel').from('cell_meetings').insert({ cell_id: cells.Cedar, starts_at: '2099-01-01' }))
    // Made a leader again, they get no areas back by themselves.
    await ok(as('gabriel').rpc('set_level', { p_person: id('daniel'), p_level: 'leader' }))
    expect(await ok(as('daniel').from('invite_codes').select())).toEqual([])
    await ok(as('gabriel').rpc('give_leader_area', { p_person: id('daniel'), p_area: 'cell', p_cell: cells.Cedar }))

    await ok(as('gabriel').rpc('set_paused', { p_person: id('olive'), p_paused: true }))
    expect(await ok(as('olive').from('cells').select())).toEqual([])
    expect(await sql('select 1 from meeting_replies where person_id = $1', [id('olive')])).toEqual([])
    await ok(as('gabriel').rpc('set_paused', { p_person: id('olive'), p_paused: false }))
    // Olive was a developer for a moment above, so every code stopped.
    await sql('update invite_codes set stopped_at = null where code = any($1)', [Object.values(world.codes)])
    expect(await ok(as('olive').from('cells').select())).toHaveLength(1)
  })
})

describe('activity log', () => {
  test('actions are recorded with who did them', async () => {
    // The database gives at most 1,000 at a time, and the files before this one do a lot.
    const page = (from) => ok(as('gabriel').from('activity_log').select().order('id').range(from, from + 999))
    const log = [...await page(0), ...await page(1000)]
    const has = (action, actor) => expect(log.some((l) => l.action === action && l.actor_id === actor), action).toBe(true)
    has('joined', id('joel')); has('level_changed', id('gabriel')); has('area_given', id('gabriel'))
    has('meeting_made', id('rachel')); has('questions_changed', id('rachel')); has('feature_switched', id('gabriel'))
    for (const action of ['owner_set', 'password_link_made', 'paused', 'unpaused', 'moved_cell', 'area_taken', 'code_made', 'code_stopped']) has(action, id('gabriel'))
    has('level_changed', id('mei'))
    has('meeting_cancelled', id('rachel')); has('meeting_changed', id('rachel')); has('cell_changed', id('rachel'))
  })
  test('it cannot be changed, even with full database access', async () => {
    await expect(sql(`update activity_log set action = 'x'`)).rejects.toThrow('cannot be changed')
    await expect(sql('delete from activity_log')).rejects.toThrow('cannot be changed')
    await expect(sql('truncate activity_log')).rejects.toThrow('cannot be changed')
  })
  test('it never holds emails, phones or link tokens', async () => {
    const text = JSON.stringify(await sql('select * from activity_log'))
    expect(text).not.toMatch(/@|\+60|[0-9a-f]{64}/)
  })
})
