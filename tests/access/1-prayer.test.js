// The prayer wall: who sees a request, and that nobody can work out who asked without their name.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'
import { putPrayer } from './prayers.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads Lantern and Daniel leads Cedar. Gabriel and Mei are developers.
const LANTERN = ['joel', 'hannah', 'rachel']
const CEDAR = ['olive', 'ivy', 'esther', 'daniel']
const switched = (on, key = 'prayer_wall') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
const old = (await sql('select id from prayer_requests')).map((r) => r.id)
const clear = () => sql('delete from prayer_requests where id <> all($1)', [old])
const put = (who, more = {}) => putPrayer(sql, id(who), more.cell === undefined ? (CEDAR.includes(who) || who === 'mei' ? Cedar : Lantern) : more.cell, more)
const wall = async (who) => {
  const { data, error } = await as(who).rpc('prayer_wall')
  if (error && error.code !== '42501') throw new Error(error.message)
  return (data ?? []).filter((r) => !old.includes(r.id))
}
const seenBy = async (who, request) => (await wall(who)).find((r) => r.id === request)
const ids = async (who) => (await rows(who, 'prayer_requests', 'id')).map((r) => r.id).filter((r) => !old.includes(r))
const ask = (who, more = {}) => as(who).from('prayer_requests').insert({ body: 'Please pray', ...more })
const pray = (who, request) => as(who).from('prayers').insert({ request_id: request })
const exists = async (request) => (await sql('select 1 from prayer_requests where id = $1', [request])).length === 1
const prayed = async (request) => (await sql('select name from prayers join profiles p on p.id = person_id where request_id = $1 order by name', [request])).map((r) => r.name)
const logged = async (action) => sql('select * from activity_log where action = $1 order by id', [action])

const cellsWere = (await sql(`select is_on from feature_switches where key = 'cell_groups'`))[0].is_on
beforeAll(() => switched(true))
beforeEach(clear)
const replies = await sql('select * from meeting_replies')
afterAll(async () => {
  await clear()
  // Moving cell cleared these.
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
  await switched(false)
  await switched(cellsWere, 'cell_groups')
})

// On both ways in: the wall itself, and the table behind it.
const expectSees = async (who, request, yes) => {
  expect(Boolean(await seenBy(who, request)), `${who} wall`).toBe(yes)
  expect((await ids(who)).includes(request), `${who} table`).toBe(yes)
}

describe('who sees a request', () => {
  test('one for a cell is seen by that cell and developers, not by other cells or anyone locked out', async () => {
    const request = await put('joel')
    for (const who of [...LANTERN, 'gabriel', 'mei']) await expectSees(who, request, true)
    for (const who of [...CEDAR, ...LOCKED_OUT]) await expectSees(who, request, false)
    expect(await seenBy('hannah', request)).toMatchObject({ name: 'joel', body: 'Please pray', mine: false, prayed: false, others: 0, minds: false, off_wall: false, cell_name: 'Lantern' })
    expect(await seenBy('joel', request)).toMatchObject({ mine: true })
  })
  test('one for everyone is seen in every cell, not by anyone locked out', async () => {
    const request = await put('joel', { everyone: true })
    for (const who of [...LANTERN, ...CEDAR, 'gabriel', 'mei']) await expectSees(who, request, true)
    for (const who of LOCKED_OUT) await expectSees(who, request, false)
  })
  test('a leader of a cell sees it even when they are not in it', async () => {
    await sql('update profiles set cell_id = $2 where id = $1', [id('rachel'), Cedar])
    try {
      const request = await put('joel')
      await expectSees('rachel', request, true)
      expect((await seenBy('rachel', request)).minds).toBe(true)
    } finally { await sql('update profiles set cell_id = $2 where id = $1', [id('rachel'), Lantern]) }
  })
  test('someone who moves cell leaves the old wall behind, and keeps their own', async () => {
    const [mine, other] = [await put('hannah'), await put('joel')]
    await sql('update profiles set cell_id = $2 where id = $1', [id('hannah'), Cedar])
    try {
      await expectSees('hannah', other, false)
      await expectSees('hannah', mine, true)
      await expectSees('joel', mine, true)
      await expectSees('olive', mine, false)
    } finally { await sql('update profiles set cell_id = $2 where id = $1', [id('hannah'), Lantern]) }
  })
  test('it leaves the wall after 30 days, for everyone but whoever asked, and later if it was answered', async () => {
    const [past, answered, recent] = [await put('joel', { everyone: true, daysAgo: 31 }), await put('joel', { daysAgo: 40, answered: 5 }), await put('joel', { daysAgo: 29 })]
    for (const who of ['hannah', 'rachel', 'gabriel', 'olive']) await expectSees(who, past, false)
    expect(await seenBy('joel', past)).toMatchObject({ off_wall: true })
    await expectSees('hannah', answered, true)
    expect(await seenBy('hannah', recent)).toMatchObject({ off_wall: false })
  })
  test('marking an old one as answered does not bring it back, and answering a recent one keeps it up longer', async () => {
    const [past, recent] = [await put('joel', { everyone: true, daysAgo: 31 }), await put('joel', { daysAgo: 29 })]
    for (const answer of ['', null, 'It went well']) {
      await ok(as('joel').from('prayer_requests').update({ answer }).eq('id', past))
      for (const who of ['hannah', 'rachel', 'olive', 'gabriel']) await expectSees(who, past, false)
      expect(await seenBy('joel', past)).toMatchObject({ off_wall: true, answer })
    }
    await ok(as('joel').from('prayer_requests').update({ answer: '' }).eq('id', recent))
    await sql(`update prayer_requests set created_at = created_at - interval '5 days' where id = $1`, [recent])
    await expectSees('hannah', recent, true)
  })
  test("a paused person's requests come off the wall", async () => {
    const request = await putPrayer(sql, id('pat'), Lantern, { everyone: true })
    for (const who of ['joel', 'rachel', 'gabriel', 'pat']) await expectSees(who, request, false)
  })
  test('nobody but developers sees anything once the switch is off', async () => {
    const [mine, shared] = [await put('joel'), await put('olive', { everyone: true })]
    await ok(pray('joel', shared))
    await switched(false)
    try {
      for (const who of ['joel', 'rachel', 'olive', 'daniel']) { await expectSees(who, mine, false); await expectSees(who, shared, false) }
      expect(await rows('joel', 'prayers', 'request_id')).toEqual([])
      await expectRefused(ask('joel'))
      await expectRefused(ask('joel', { for_everyone: true }))
      await expectRefused(pray('hannah', shared))
      await expectSees('gabriel', mine, true)
    } finally { await switched(true) }
  })
  test('with cell groups off, only requests for everyone are left, with no word of a cell', async () => {
    const [cellOnly, shared] = [await put('joel'), await put('joel', { everyone: true })]
    await switched(false, 'cell_groups')
    try {
      for (const who of ['hannah', 'rachel']) {
        await expectSees(who, cellOnly, false)
        expect(await seenBy(who, shared)).toMatchObject({ cell_id: null, cell_name: null })
      }
      await expectRefused(ask('hannah'))
      await ok(ask('hannah', { for_everyone: true }))
    } finally { await switched(true, 'cell_groups') }
  })
})

describe('asking without a name', () => {
  const REVEALING = ['person_id', 'is_anonymous', 'cell_id', 'body', 'created_at', 'answer', '*']
  test('nobody is told who it was, not even leaders or developers', async () => {
    const request = await put('joel', { anonymous: true, everyone: true })
    for (const who of ['hannah', 'rachel', 'gabriel', 'olive']) {
      const seen = await seenBy(who, request)
      expect(seen).toMatchObject({ name: null, avatar: null, mine: false, is_anonymous: true })
      expect(JSON.stringify(seen), who).not.toContain(id('joel'))
      expect(JSON.stringify(seen), who).not.toContain('joel')
    }
    expect(await seenBy('joel', request)).toMatchObject({ mine: true, name: 'joel' })
  })
  test('other cells are not told which cell it came from', async () => {
    for (const anonymous of [true, false]) {
      const request = await put('joel', { anonymous, everyone: true })
      for (const who of CEDAR) expect(await seenBy(who, request), who).toMatchObject({ cell_id: null, cell_name: null, cell_name_zh: null })
      expect(await seenBy('hannah', request)).toMatchObject({ cell_id: Lantern })
    }
  })
  test('the table gives nothing away either, by reading, filtering, sorting or counting', async () => {
    const request = await put('joel', { anonymous: true })
    for (const who of ['joel', 'hannah', 'rachel', 'gabriel']) {
      for (const column of REVEALING) await expectRefused(as(who).from('prayer_requests').select(column))
      await expectRefused(as(who).from('prayer_requests').select('id').eq('person_id', id('joel')))
      await expectRefused(as(who).from('prayer_requests').select('id').order('person_id'))
      await expectRefused(as(who).from('prayer_requests').delete().eq('id', request).eq('person_id', id('hannah')))
      // Nor by going through the person or the cell to their requests.
      for (const [table, columns] of [['prayer_requests', 'id, profiles!prayer_requests_person_id_fkey(name)'], ['profiles', 'id, prayer_requests!prayer_requests_person_id_fkey(id)'], ['cells', 'id, prayer_requests(id)']]) {
        await expectRefused(as(who).from(table).select(columns))
      }
      for (const count of ['exact', 'planned', 'estimated']) expect((await as(who).from('prayer_requests').select('id', { count, head: true }).eq('person_id', id('joel'))).count, `${who} ${count}`).toBeNull()
    }
    expect(await exists(request)).toBe(true)
  })
  const note = (who, request) => as(who).rpc('note_look', { p_request: request })
  const whoAsked = (who, request) => as(who).rpc('who_asked', { p_request: request })
  test("the cell's leader and developers can look up who asked, and the log says only that they did", async () => {
    const request = await put('joel', { anonymous: true })
    const before = (await logged('prayer_asker_seen')).length
    for (const who of ['rachel', 'gabriel', 'mei']) { await ok(note(who, request)); expect(await ok(whoAsked(who, request))).toBe('joel') }
    const entries = (await logged('prayer_asker_seen')).slice(before)
    expect(entries.map((e) => e.actor_id)).toEqual(['rachel', 'gabriel', 'mei'].map(id))
    for (const e of entries) expect(e).toMatchObject({ person_id: null, cell_id: Lantern, details: { request } })
  })
  test('nobody gets the name before their own look at that request is in the log', async () => {
    const [request, another] = [await put('joel', { anonymous: true }), await put('joel', { anonymous: true })]
    const before = (await logged('prayer_asker_seen')).length
    // Asking for the name as a number would show it in the error, and undo anything logged with it.
    const asNumber = async (who) => (await whoAsked(who, request).select('pgrst_scalar::int')).error
    await ok(note('gabriel', request))
    await ok(note('rachel', another))
    await expectRefused(whoAsked('rachel', request))
    expect(await asNumber('rachel')).toMatchObject({ code: '42501' })
    expect(JSON.stringify(await asNumber('rachel'))).not.toContain('joel')
    await ok(note('rachel', request))
    expect((await asNumber('rachel')).code).toBe('22P02')
    expect((await logged('prayer_asker_seen')).length).toBe(before + 3)
    // Each look lasts ten minutes.
    const old = await put('joel', { anonymous: true })
    await sql(`insert into activity_log (actor_id, action, cell_id, details, at) values ($1, 'prayer_asker_seen', $2, $3, now() - interval '11 minutes')`, [id('rachel'), Lantern, { request: old }])
    await expectRefused(whoAsked('rachel', old))
  })
  test('nobody else can look it up', async () => {
    const requests = [await put('joel', { anonymous: true }), await put('joel', { anonymous: true, everyone: true })]
    const before = (await logged('prayer_asker_seen')).length
    for (const request of requests) for (const who of [...LOCKED_OUT, ...CEDAR, 'hannah', 'joel']) for (const step of [note, whoAsked]) await expectRefused(step(who, request))
    // Nor for one that shows the name already, so the log stays about the ones that do not.
    const named = await put('joel')
    for (const step of [note, whoAsked]) await expectRefused(step('rachel', named))
    // Nor one that has left the wall.
    const past = await put('joel', { anonymous: true, daysAgo: 31 })
    for (const step of [note, whoAsked]) await expectRefused(step('rachel', past))
    await switched(false)
    try { for (const step of [note, whoAsked]) await expectRefused(step('rachel', requests[0])) } finally { await switched(true) }
    expect((await logged('prayer_asker_seen')).length).toBe(before)
  })
})

describe('asking', () => {
  test('it goes up under your own name, for the cell you are in', async () => {
    const mine = crypto.randomUUID()
    // The way the app sends it, so that trying again is safe.
    for (let i = 0; i < 2; i++) await ok(as('joel').from('prayer_requests').upsert({ id: mine, body: 'Please pray' }, { ignoreDuplicates: true }))
    expect((await sql('select person_id, cell_id, for_everyone, is_anonymous, answered_at from prayer_requests where id = $1', [mine]))[0])
      .toEqual({ person_id: id('joel'), cell_id: Lantern, for_everyone: false, is_anonymous: false, answered_at: null })
  })
  test('nobody can choose the name, the cell, the time or the answer', async () => {
    for (const more of [{ person_id: id('hannah') }, { cell_id: Cedar }, { created_at: '2020-01-01' }, { answered_at: '2020-01-01' }, { answer: 'x' }]) {
      for (const who of ['joel', 'rachel', 'gabriel']) await expectRefused(ask(who, more))
    }
  })
  test('nobody locked out can ask', async () => {
    for (const who of LOCKED_OUT) for (const everyone of [true, false]) await expectRefused(ask(who, { for_everyone: everyone }))
  })
  test('someone in no cell can only ask everyone', async () => {
    await sql('update profiles set cell_id = null where id = $1', [id('hannah')])
    try {
      await expectRefused(ask('hannah'))
      await ok(ask('hannah', { for_everyone: true }))
      expect(await wall('hannah')).toMatchObject([{ mine: true, cell_id: null }])
      // Nobody but a developer looks after a request from no cell.
      const [{ id: request }] = await wall('hannah')
      expect((await seenBy('rachel', request)).minds).toBe(false)
      await as('rachel').from('prayer_requests').delete().eq('id', request)
      expect(await exists(request)).toBe(true)
    } finally { await sql('update profiles set cell_id = $2 where id = $1', [id('hannah'), Lantern]) }
  })
  test('five a day is the most, even sent all at once, and sending the last one again is fine', async () => {
    const all = Array.from({ length: 8 }, () => crypto.randomUUID())
    const sent = await Promise.all(all.map((request) => ask('joel', { id: request })))
    expect(sent.filter((r) => !r.error).length).toBe(5)
    for (const r of sent.filter((s) => s.error)) expect(r.error.hint).toBe('enough')
    const again = all.find((_, i) => !sent[i].error)
    await ok(as('joel').from('prayer_requests').upsert({ id: again, body: 'Please pray' }, { ignoreDuplicates: true }))
    expect((await wall('joel')).length).toBe(5)
    await ok(ask('hannah'))
  })
  test("yesterday's do not count towards today's five", async () => {
    for (let i = 0; i < 5; i++) await put('joel', { daysAgo: 1 })
    await ok(ask('joel'))
  })
  test('empty or very long ones are refused', async () => {
    for (const body of ['', '   ', 'x'.repeat(301)]) expect((await ask('joel', { body })).error, body).not.toBeNull()
  })
})

describe('praying', () => {
  test('people pray for a request they can see, once, and can take it back', async () => {
    const request = await put('joel')
    await ok(pray('hannah', request))
    await ok(pray('rachel', request))
    expect((await pray('hannah', request)).error.code).toBe('23505')
    expect(await seenBy('hannah', request)).toMatchObject({ prayed: true, others: 1 })
    expect(await seenBy('joel', request)).toMatchObject({ prayed: false, others: 2 })
    await ok(as('hannah').from('prayers').delete().eq('request_id', request))
    expect(await prayed(request)).toEqual(['rachel'])
  })
  test('nobody can pray for one they cannot see, their own, or in another name', async () => {
    const request = await put('joel')
    for (const who of [...CEDAR, ...LOCKED_OUT, 'joel']) await expectRefused(pray(who, request))
    await expectRefused(as('hannah').from('prayers').insert({ request_id: request, person_id: id('rachel') }))
    await expectRefused(pray('hannah', await put('joel', { daysAgo: 31 })))
    expect(await prayed(request)).toEqual([])
  })
  test('nobody sees who prayed, not even whoever asked, the leader or a developer', async () => {
    const request = await put('joel')
    await ok(pray('hannah', request))
    expect((await rows('hannah', 'prayers', 'request_id')).map((r) => r.request_id)).toContain(request)
    for (const who of ['joel', 'rachel', 'gabriel', 'olive', ...LOCKED_OUT]) expect((await rows(who, 'prayers', 'request_id')).map((r) => r.request_id), who).not.toContain(request)
    for (const who of ['joel', 'rachel', 'gabriel', 'hannah']) {
      await expectRefused(as(who).from('prayers').select('person_id'))
      await expectRefused(as(who).from('prayers').select('request_id').eq('person_id', id('hannah')))
      expect(JSON.stringify(await seenBy(who, request)), who).not.toContain('hannah')
    }
  })
  test("nobody can take back someone else's prayer, or change one", async () => {
    const request = await put('joel')
    await ok(pray('hannah', request))
    for (const who of ['joel', 'rachel', 'gabriel', ...LOCKED_OUT]) await as(who).from('prayers').delete().eq('request_id', request)
    await expectRefused(as('hannah').from('prayers').update({ request_id: old[0] }).eq('request_id', request))
    expect(await prayed(request)).toEqual(['hannah'])
  })
})

describe('answered, and taken down', () => {
  const answer = (who, request, words = 'I got a place!') => as(who).from('prayer_requests').update({ answer: words }).eq('id', request)
  const state = async (request) => (await sql('select answer, answered_at from prayer_requests where id = $1', [request]))[0]
  test('whoever asked says it is answered, with words or without, and can take that back', async () => {
    const request = await put('joel')
    await ok(answer('joel', request, ' I got a place! '))
    expect(await seenBy('hannah', request)).toMatchObject({ answer: 'I got a place!' })
    const { answered_at } = await state(request)
    expect(Math.abs(Date.now() - answered_at)).toBeLessThan(60e3)
    await ok(answer('joel', request, ''))
    expect(await state(request)).toEqual({ answer: '', answered_at })
    await ok(answer('joel', request, null))
    expect(await state(request)).toEqual({ answer: null, answered_at: null })
  })
  test('nobody else can say so, and nobody can change the words of a request', async () => {
    const request = await put('joel', { everyone: true })
    for (const who of ['hannah', 'rachel', 'gabriel', 'olive', ...LOCKED_OUT]) await answer(who, request)
    expect((await state(request)).answered_at).toBeNull()
    for (const more of [{ body: 'x' }, { for_everyone: false }, { is_anonymous: true }, { person_id: id('hannah') }, { cell_id: Cedar }, { answered_at: '2020-01-01' }]) {
      await expectRefused(as('joel').from('prayer_requests').update(more).eq('id', request))
    }
    expect((await answer('joel', request, 'x'.repeat(101))).error).not.toBeNull()
  })
  test("you take down your own, and a leader their cell's, which is logged without a name", async () => {
    const remove = (who, request) => as(who).from('prayer_requests').delete().eq('id', request)
    const mine = await put('joel', { daysAgo: 60 })
    const count = (await logged('prayer_removed')).length
    await ok(remove('joel', mine))
    expect(await exists(mine)).toBe(false)
    expect((await logged('prayer_removed')).length).toBe(count)
    for (const [who, everyone] of [['rachel', false], ['rachel', true], ['gabriel', false], ['mei', true]]) {
      const request = await put('joel', { everyone, anonymous: true })
      expect((await seenBy(who, request)).minds, who).toBe(true)
      await ok(remove(who, request))
      expect(await exists(request), who).toBe(false)
      expect((await logged('prayer_removed')).at(-1)).toMatchObject({ actor_id: id(who), person_id: null, cell_id: Lantern, details: {} })
    }
  })
  test('nobody else can take one down', async () => {
    for (const everyone of [true, false]) {
      const request = await put('joel', { everyone })
      for (const who of ['hannah', ...CEDAR, ...LOCKED_OUT]) await as(who).from('prayer_requests').delete().eq('id', request)
      expect(await exists(request)).toBe(true)
      expect((await seenBy('hannah', request)).minds).toBe(false)
    }
    // Daniel sees one for everyone, but it is not from his cell.
    const [shared] = await wall('daniel')
    expect(shared.minds).toBe(false)
  })
  test('a change sent to every row at once touches only your own, and nothing once the switch is off', async () => {
    // Straight in the database, because the API may refuse a change with no filter before the rules are asked.
    const changedBy = async (who, statement) => Number((await sql(`select tests_as($1, $2) as n`, [id(who), statement]))[0].n)
    await sql(`create or replace function tests_as(who uuid, statement text) returns bigint language plpgsql as $$
      declare n bigint;
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
        set local role authenticated;
        begin
          execute statement; get diagnostics n = row_count;
          raise exception 'undo' using errcode = 'P0099';
        exception when sqlstate 'P0099' then null;
        end;
        reset role;
        return n;
      end $$`)
    await sql('revoke execute on function tests_as(uuid, text) from public, anon, authenticated')
    try {
      const [first, second] = [await put('joel'), await put('hannah')]
      await ok(pray('rachel', first))
      await ok(pray('rachel', second))
      await ok(pray('joel', second))
      const [requests, prayers] = ['delete from prayer_requests', 'delete from prayers']
      expect(await changedBy('joel', requests)).toBe(1)
      expect(await changedBy('joel', prayers)).toBe(1)
      expect(await changedBy('hannah', prayers)).toBe(0)
      expect(await changedBy('joel', `update prayer_requests set answer = 'x'`)).toBe(1)
      await switched(false)
      for (const statement of [requests, prayers, `update prayer_requests set answer = 'x'`]) expect(await changedBy('joel', statement), statement).toBe(0)
      expect(await changedBy('rachel', requests)).toBe(0)
    } finally { await switched(true); await sql('drop function tests_as(uuid, text)') }
  })
  test('with the switch off, not even your own can be answered or taken down', async () => {
    const request = await put('joel')
    await switched(false)
    try {
      await answer('joel', request)
      for (const who of ['joel', 'rachel']) await as(who).from('prayer_requests').delete().eq('id', request)
    } finally { await switched(true) }
    expect(await state(request)).toEqual({ answer: null, answered_at: null })
  })
})
