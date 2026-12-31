// Places and the waiting list, medical details and the camp album: who gets a place, who may read what, and for how long.
// It leaves everything as it was.
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { makeAdult, makeTeen, putEvent, putMedical, putSignup, together } from './events.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel and Daniel lead cells. Esther leads camp. Gabriel and Mei are developers. Olive is the teen here.
const NOT_CAMP = [...LOCKED_OUT, 'joel', 'olive', 'rachel', 'daniel']
const KEYS = ['events_and_camp', 'camp_medical', 'camp_album']
const switched = (on, keys = KEYS) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const days = (n) => new Date(Date.now() + n * 864e5).toISOString()
const signUp = (who, event, more = {}) => as(who).from('event_signups').insert({ event_id: event, ...more })
const leave = (who, event, person = who) => ok(as(who).from('event_signups').delete().eq('event_id', event).eq('person_id', id(person)))
const signup = async (event, who) => (await sql('select * from event_signups where event_id = $1 and person_id = $2', [event, id(who)]))[0]
const nameOf = Object.fromEntries(Object.keys(world.people).map((name) => [id(name), name]))
const holders = async (event) => (await sql('select person_id from event_signups where event_id = $1 and waiting_since is null order by signed_at, person_id', [event])).map((s) => nameOf[s.person_id]).sort()
const line = async (event) => (await sql('select person_id from event_signups where event_id = $1 and waiting_since is not null order by waiting_since', [event])).map((s) => nameOf[s.person_id])
const places = async (who, event) => (await ok(as(who).rpc('event_places'))).find((e) => e.event_id === event)
const setPlaces = (who, event, n) => as(who).from('events').update({ places: n }).eq('id', event).select('id')
const logged = (action, limit = 1) => sql('select actor_id, person_id, details from activity_log where action = $1 order by id desc limit $2', [action, limit])
const count = async (action) => (await sql('select 1 from activity_log where action = $1', [action])).length
const refusedOrNothing = async (call) => { const { data, error } = await call; expect(error ? [] : data).toEqual([]) }

const before = (await sql('select id from events')).map((e) => e.id)
const clear = () => sql('delete from events where id <> all($1)', [before])
const paused = async (who, on) => sql('update profiles set status = $1 where id = $2', [on ? 'paused' : 'active', id(who)])
// Pausing someone drops their replies to coming meetings, so those are put back at the end.
const replies = await sql('select meeting_id, person_id, answer from meeting_replies')
beforeAll(async () => { await switched(true); await makeTeen(sql, id('olive')) })
afterEach(clear)
afterAll(async () => {
  await clear(); await makeAdult(sql, id('olive')); await switched(false)
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
})

describe('places', () => {
  let camp
  beforeEach(async () => { camp = await putEvent(sql, { places: 2 }) })

  test('the first to sign up get the places, and the rest wait in order', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel']) await ok(signUp(who, camp))
    expect(await holders(camp)).toEqual(['hannah', 'joel'])
    expect(await line(camp)).toEqual(['ivy', 'rachel'])
  })
  test('many at once never get more places than there are', async () => {
    for (let round = 0; round < 4; round++) {
      const all = ['joel', 'hannah', 'ivy', 'rachel', 'daniel', 'olive', 'esther', 'mei']
      for (const { error } of await Promise.all(all.map((who) => signUp(who, camp)))) expect(error).toBeNull()
      expect(await holders(camp)).toHaveLength(2)
      expect(await line(camp)).toHaveLength(6)
      await sql('delete from event_signups where event_id = $1', [camp])
    }
  })
  test('with no number there is no line, and nobody can give themselves a place', async () => {
    const open = await putEvent(sql)
    await ok(signUp('joel', open))
    expect((await signup(open, 'joel')).waiting_since).toBeNull()
    expect(await places('joel', open)).toBeUndefined()
    for (const more of [{ waiting_since: null }, { place_given_at: days(0) }]) await expectRefused(signUp('ivy', camp, more))
    for (const who of ['joel', 'hannah', 'ivy']) await ok(signUp(who, camp))
    for (const who of ['ivy', 'joel', 'esther', 'gabriel']) await expectRefused(as(who).from('event_signups').update({ waiting_since: null }).eq('event_id', camp))
    expect(await line(camp)).toEqual(['ivy'])
  })
  test('people see how many are left and their own turn, never anyone else’s', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel']) await ok(signUp(who, camp))
    expect(await places('daniel', camp)).toEqual({ event_id: camp, places: 2, places_left: 0, in_line: null })
    expect((await places('joel', camp)).in_line).toBeNull()
    expect((await places('ivy', camp)).in_line).toBe(1)
    expect((await places('rachel', camp)).in_line).toBe(2)
    for (const who of ['ivy', 'rachel', 'joel', 'daniel']) {
      expect((await rows(who, 'event_signups')).filter((s) => s.event_id === camp).map((s) => s.person_id)).toEqual(who === 'daniel' ? [] : [id(who)])
    }
    expect((await rows('esther', 'event_signups')).filter((s) => s.event_id === camp && s.waiting_since)).toHaveLength(2)
    for (const who of ['stranger', 'sam', 'pat']) expect(await ok(as(who).rpc('event_places'))).toEqual([])
    await expectRefused(as('nobody').rpc('event_places'))
    // Nothing about a draft, or one cancelled before you signed up.
    const draft = await putEvent(sql, { places: 5, open: false })
    const off = await putEvent(sql, { places: 5, cancelled: true })
    for (const event of [draft, off]) { expect(await places('daniel', event)).toBeUndefined(); expect((await places('esther', event)).places_left).toBe(5) }
  })
  test('a place that is freed goes to the first in line at once, whoever frees it', async () => {
    for (const who of ['olive', 'joel', 'hannah', 'ivy', 'rachel', 'daniel']) await ok(signUp(who, camp))
    const got = await count('event_place_got')
    await leave('joel', camp)
    expect(await holders(camp)).toEqual(['hannah', 'olive'])
    expect(await signup(camp, 'hannah')).toMatchObject({ waiting_since: null, place_given_at: expect.any(Date) })
    expect(await logged('event_place_got')).toEqual([{ actor_id: null, person_id: id('hannah'), details: { event: 'Glow Generation 2027', event_zh: '青年营 2027' } }])
    await leave('esther', camp, 'hannah')
    expect(await holders(camp)).toEqual(['ivy', 'olive'])
    // A parent's no gives up the place, and it does not come back by itself.
    const token = await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    await ok(as('nobody').rpc('answer_event_link', { p_token: token, p_approve: false, p_parent_name: 'Mrs Tan', p_consent_version: 'test' }))
    expect(await line(camp)).toEqual(['daniel'])
    expect((await signup(camp, 'rachel')).waiting_since).toBeNull()
    const again = await as('gabriel').rpc('create_event_link', { p_event: camp, p_person: id('olive') })
    expect(again.error).toMatchObject({ code: '22023', hint: 'full' })
    expect((await signup(camp, 'olive')).parent_answer).toBe(false)
    // Someone in line who leaves frees nothing.
    await leave('daniel', camp)
    expect(await count('event_place_got')).toBe(got + 3)
  })
  test('more places let more in, fewer take nobody’s away, and only camp leaders change them', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel']) await ok(signUp(who, camp))
    for (const who of NOT_CAMP) await refusedOrNothing(setPlaces(who, camp, 10))
    for (const n of [0, 1001]) expect((await setPlaces('esther', camp, n)).error.code).toBe('23514')
    await ok(setPlaces('esther', camp, 3))
    expect(await line(camp)).toEqual(['rachel'])
    await ok(setPlaces('esther', camp, 1))
    expect(await holders(camp)).toHaveLength(3)
    expect(await places('daniel', camp)).toMatchObject({ places_left: 0 })
    // Two leave, and it is still full.
    await leave('joel', camp); await leave('hannah', camp)
    expect(await line(camp)).toEqual(['rachel'])
    await ok(setPlaces('mei', camp, null))
    expect(await line(camp)).toEqual([])
  })
  test('nobody moves up once it has started or been cancelled', async () => {
    for (const who of ['joel', 'hannah', 'ivy']) await ok(signUp(who, camp))
    await sql(`update events set cancelled_at = now() where id = $1`, [camp])
    await sql('delete from event_signups where event_id = $1 and person_id = $2', [camp, id('joel')])
    expect(await line(camp)).toEqual(['ivy'])
    const on = await putEvent(sql, { places: 1, days: -1 })
    await putSignup(sql, on, id('joel')); await putSignup(sql, on, id('ivy'))
    await leave('esther', on, 'joel')
    expect(await line(on)).toEqual(['ivy'])
    await expectRefused(as('esther').rpc('give_place', { p_event: on, p_person: id('ivy') }))
  })
  test('someone paused keeps their place, is passed over in line, and gets a free place when let back in', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel']) await ok(signUp(who, camp))
    try {
      await paused('joel', true); await paused('ivy', true)
      // Not counted in anyone's turn either, or the next one would be told they are second.
      expect((await places('rachel', camp)).in_line).toBe(1)
      await leave('hannah', camp)
      expect(await holders(camp)).toEqual(['joel', 'rachel'])
      await leave('esther', camp, 'rachel')
      expect(await line(camp)).toEqual(['ivy'])
      expect(await places('hannah', camp)).toMatchObject({ places_left: 1 })
      await paused('ivy', false)
      expect(await line(camp)).toEqual([])
    } finally { for (const who of ['joel', 'ivy']) await paused(who, false) }
  })
  test('a camp leader can put someone first in line, which never makes a place', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel', 'daniel']) await ok(signUp(who, camp))
    const give = (who, person) => as(who).rpc('give_place', { p_event: camp, p_person: id(person) })
    for (const who of NOT_CAMP) await expectRefused(give(who, 'daniel'))
    for (const person of ['joel', 'olive']) await expectRefused(give('esther', person)) // has a place, and not signed up
    expect(await line(camp)).toEqual(['ivy', 'rachel', 'daniel'])
    expect(await ok(give('esther', 'daniel'))).toBe(false)
    expect(await line(camp)).toEqual(['daniel', 'ivy', 'rachel'])
    expect(await holders(camp)).toHaveLength(2)
    expect(await logged('event_place_given')).toMatchObject([{ actor_id: id('esther'), person_id: id('daniel') }])
    await leave('joel', camp)
    expect(await holders(camp)).toEqual(['daniel', 'hannah'])
    // Not for yourself.
    await ok(signUp('esther', camp))
    await expectRefused(give('esther', 'esther'))
    await ok(give('mei', 'esther'))
    expect(await line(camp)).toEqual(['esther', 'ivy', 'rachel'])
  })
  test('someone waiting is not asked for money or a parent’s yes, and their parent’s phone stays hidden', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'olive']) await ok(signUp(who, camp))
    const file = `${id('ivy')}/${crypto.randomUUID()}.pdf`
    const upload = () => as('ivy').storage.from('receipts').upload(file, new Blob(['%PDF'], { type: 'application/pdf' }), { contentType: 'application/pdf' })
    expect((await upload()).error).not.toBeNull()
    await expectRefused(as('esther').rpc('check_payment', { p_event: camp, p_person: id('ivy'), p_receipt: null, p_answer: 'paid' }))
    for (const who of ['esther', 'gabriel']) await expectRefused(as(who).rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    const phone = async () => (await ok(as('esther').rpc('event_people', { p_event: camp }))).find((p) => p.name === 'olive').parent_phone
    expect(await phone()).toBeNull()
    await leave('joel', camp); await leave('hannah', camp)
    expect(await phone()).toBe('+60129990000')
    await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    await ok(upload())
    try {
      // Back in line, with a file already sent.
      await sql('update event_signups set waiting_since = now() where event_id = $1 and person_id = $2', [camp, id('ivy')])
      await expectRefused(as('ivy').rpc('send_receipt', { p_event: camp, p_file: file }))
      await sql('update event_signups set waiting_since = null where event_id = $1 and person_id = $2', [camp, id('ivy')])
      await ok(as('ivy').rpc('send_receipt', { p_event: camp, p_file: file }))
    } finally {
      await sql('update event_signups set receipt = null where event_id = $1', [camp])
      await as('gabriel').storage.from('receipts').remove([file])
    }
  })
  test('two leaving and signing up at the same time end with every place taken, once', async () => {
    for (const who of ['joel', 'hannah', 'ivy', 'rachel']) await ok(signUp(who, camp))
    await Promise.all([leave('joel', camp), leave('hannah', camp), signUp('daniel', camp), signUp('esther', camp)])
    expect(await holders(camp)).toEqual(['ivy', 'rachel'])
    expect((await line(camp)).sort()).toEqual(['daniel', 'esther'])
  })
  test('whatever else happens to it at the moment someone leaves, both go through', async () => {
    const off = (who, person) => () => as(who).from('event_signups').delete().eq('event_id', camp).eq('person_id', id(person))
    const event = (more) => () => as('esther').from('events').update(more).eq('id', camp)
    const ways = {
      'another leaves': [off('joel', 'joel'), off('ivy', 'ivy')],
      'a leader puts them first in line': [() => as('esther').rpc('give_place', { p_event: camp, p_person: id('ivy') }), off('ivy', 'ivy')],
      'a leader makes a link': [() => as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }), off('mei', 'olive')],
      'a parent says no': [(token) => () => as('nobody').rpc('answer_event_link', { p_token: token, p_approve: false, p_parent_name: 'Mrs Tan', p_consent_version: 'test' }), off('olive', 'olive')],
      'the dates change': [event({ starts_at: days(40), ends_at: days(43) }), off('mei', 'olive'), true],
      'it is cancelled': [event({ cancelled_at: days(0) }), off('mei', 'joel')],
      'more places': [event({ places: 3 }), off('ivy', 'ivy')],
      'they sign up again': [() => signUp('joel', camp), off('joel', 'joel')],
    }
    const stuck = []
    for (const [way, [change, leaving, yes]] of Object.entries(ways)) for (const first of [true, false]) {
      await sql('delete from event_signups where event_id = $1', [camp])
      await sql('update events set places = 2, cancelled_at = null where id = $1', [camp])
      for (const who of ['olive', 'joel', 'ivy', 'rachel']) await ok(signUp(who, camp))
      if (yes) await sql('update event_signups set parent_answer = true, parent_answered_at = now() where event_id = $1 and person_id = $2', [camp, id('olive')])
      await putMedical(sql, camp, id('joel'))
      const now = way.startsWith('a parent') ? change(await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))) : change
      const both = await together(sql, world.db, camp, ...(first ? [now, leaving] : [leaving, now]))
      if (both.some((r) => r.error?.code === '40P01')) stuck.push(way)
      if (!way.includes('cancelled')) expect(await places('daniel', camp), way).toMatchObject({ places_left: 0 })
    }
    expect(stuck).toEqual([])
  }, 30000)
  test('someone in line who is changing their form at that moment still gets the place', async () => {
    for (const who of ['joel', 'hannah', 'ivy']) await ok(signUp(who, camp))
    const form = new pg.Client(world.db)
    await form.connect()
    try {
      await form.query('begin')
      await form.query(`update event_signups set food = 'No nuts' where event_id = $1 and person_id = $2`, [camp, id('ivy')])
      const left = leave('joel', camp)
      await new Promise((go) => setTimeout(go, 200))
      await form.query('commit')
      await left
    } finally { await form.end() }
    expect(await holders(camp)).toEqual(['hannah', 'ivy'])
  })
})

describe('medical details', () => {
  let camp
  const DETAILS = { p_nothing: false, p_conditions: 'Asthma, bee stings', p_medicines: 'Inhaler', p_contact_name: 'Mrs Tan', p_contact_relation: 'Mother', p_contact_phone: '012-555 6666' }
  const save = (who, event = camp, more = {}) => as(who).rpc('save_camp_medical', { p_event: event, ...DETAILS, ...more })
  const stored = async (event, who) => (await sql('select * from camp_medical where event_id = $1 and person_id = $2', [event, id(who)]))[0]
  const note = (who, event, person) => as(who).rpc('note_medical_look', { p_event: event, p_person: id(person) })
  const open = (who, event, person) => as(who).rpc('camp_medical_of', { p_event: event, p_person: id(person) })
  const states = async (who, event) => Object.fromEntries((await ok(as(who).rpc('camp_medical_states', { p_event: event }))).map((s) => [nameOf[s.person_id], s.state]))
  beforeEach(async () => { camp = await putEvent(sql); await putSignup(sql, camp, id('joel')); await putSignup(sql, camp, id('hannah')) })

  test('you fill in, change and clear your own, and "nothing to tell" is not the same as empty', async () => {
    await ok(save('joel'))
    expect(await stored(camp, 'joel')).toMatchObject({ nothing: false, conditions: 'Asthma, bee stings', contact_phone: '+60125556666' })
    expect((await rows('joel', 'camp_medical')).map((m) => m.conditions)).toEqual(['Asthma, bee stings'])
    expect(await states('esther', camp)).toEqual({ joel: 'details', hannah: 'empty' })
    // Ticked over something typed earlier, nothing of it is kept.
    await ok(save('joel', camp, { p_nothing: true }))
    expect(await stored(camp, 'joel')).toMatchObject({ nothing: true, conditions: '', medicines: '', contact_name: 'Mrs Tan' })
    expect(await states('esther', camp)).toEqual({ joel: 'nothing', hannah: 'empty' })
    await ok(as('joel').from('camp_medical').delete().eq('event_id', camp))
    expect(await stored(camp, 'joel')).toBeUndefined()
  })
  test('a wrong form is refused without repeating what is in it', async () => {
    for (const [more, hint] of [[{ p_conditions: ' ', p_medicines: '' }, 'empty'], [{ p_contact_name: ' ' }, 'contact'], [{ p_contact_relation: null }, 'contact'], [{ p_contact_phone: '12' }, 'phone'], [{ p_conditions: 'x'.repeat(501) }, null], [{ p_contact_name: 'x'.repeat(81) }, null]]) {
      const { error } = await save('joel', camp, more)
      expect(error).toMatchObject({ code: '22023', hint, details: null })
    }
    expect(await stored(camp, 'joel')).toBeUndefined()
  })
  test('only for a camp you have a place at, until it ends', async () => {
    for (const who of [...LOCKED_OUT, 'ivy', 'rachel', 'gabriel']) await expectRefused(save(who))
    await putSignup(sql, camp, id('pat')); await expectRefused(save('pat'))
    const event = await putEvent(sql, { is_camp: false })
    const over = await putEvent(sql, { days: -4 })
    const off = await putEvent(sql, { cancelled: true })
    const full = await putEvent(sql, { places: 1 })
    await putSignup(sql, full, id('hannah'))
    for (const e of [event, over, off, full]) { await putSignup(sql, e, id('joel')); await expectRefused(save('joel', e)) }
    await putSignup(sql, camp, id('olive'), { parent_answer: false })
    await expectRefused(save('olive'))
    // Over, they can still read it but not change or clear it.
    await putMedical(sql, over, id('joel'))
    await as('joel').from('camp_medical').delete().eq('event_id', over)
    expect((await rows('joel', 'camp_medical')).filter((m) => m.event_id === over)).toHaveLength(1)
  })
  test('nobody else reads or writes them in the table, not a camp leader and not a developer', async () => {
    await ok(save('joel'))
    for (const who of [...LOCKED_OUT, 'hannah', 'rachel', 'esther', 'gabriel', 'mei']) {
      expect((await rows(who, 'camp_medical')).filter((m) => m.person_id === id('joel')), who).toEqual([])
      await refusedOrNothing(as(who).from('camp_medical').delete().eq('person_id', id('joel')).select())
      await expectRefused(as(who).from('camp_medical').update({ conditions: 'x' }).eq('person_id', id('joel')))
      await expectRefused(as(who).from('camp_medical').insert({ event_id: camp, person_id: id('hannah'), nothing: true, contact_name: 'x', contact_relation: 'x', contact_phone: 'x' }))
    }
    // Nor by joining it to a table they can read.
    for (const who of ['esther', 'gabriel']) {
      const seen = await ok(as(who).from('event_signups').select('person_id, camp_medical(*)').eq('event_id', camp))
      expect(seen).toHaveLength(2)
      expect(JSON.stringify(seen)).not.toContain('Asthma')
    }
    expect((await stored(camp, 'joel')).conditions).toBe('Asthma, bee stings')
  })
  test('a camp leader opens one person’s, and only once the look is in the log', async () => {
    await ok(save('joel'))
    for (const who of [...NOT_CAMP, 'hannah']) {
      if (who !== 'nobody') expect(await states(who, camp)).toEqual({})
      await expectRefused(note(who, camp, 'joel'))
      await expectRefused(open(who, camp, 'joel'))
    }
    const looks = await count('camp_medical_seen')
    for (const who of ['esther', 'mei']) {
      await expectRefused(open(who, camp, 'joel'))
      await ok(note(who, camp, 'joel'))
      expect(await ok(open(who, camp, 'joel'))).toEqual([expect.objectContaining({ conditions: 'Asthma, bee stings', medicines: 'Inhaler', contact_phone: '+60125556666' })])
      expect(await logged('camp_medical_seen')).toEqual([{ actor_id: id(who), person_id: id('joel'), details: { event: 'Glow Generation 2027', event_zh: '青年营 2027', event_id: camp } }])
    }
    expect(await count('camp_medical_seen')).toBe(looks + 2)
    // A look at one person, or by one leader, opens nothing else.
    await ok(save('hannah'))
    await expectRefused(open('esther', camp, 'hannah'))
    await expectRefused(open('gabriel', camp, 'joel'))
    // Nothing filled in, or not on the list: no look, and nothing in the log.
    await ok(as('hannah').from('camp_medical').delete().eq('event_id', camp))
    await expectRefused(note('esther', camp, 'hannah'))
    await expectRefused(note('esther', camp, 'ivy'))
  })
  test('a look counts for ten minutes, and then has to be logged again', async () => {
    await ok(save('joel'))
    const looked = (minutes) => sql(`insert into activity_log (at, actor_id, action, person_id, details) values (now() - $1 * interval '1 minute', $2, 'camp_medical_seen', $3, jsonb_build_object('event_id', $4::text))`, [minutes, id('esther'), id('joel'), camp])
    await looked(11)
    await expectRefused(open('esther', camp, 'joel'))
    await looked(9)
    expect(await ok(open('esther', camp, 'joel'))).toHaveLength(1)
  })
  test('a camp leader who is paused, loses camp, or works while it is switched off gets nothing', async () => {
    await ok(save('joel')); await ok(note('esther', camp, 'joel'))
    const nothing = async () => { await expectRefused(open('esther', camp, 'joel')); await expectRefused(note('esther', camp, 'joel')); expect(await states('esther', camp)).toEqual({}) }
    try {
      await paused('esther', true); await nothing(); await paused('esther', false)
      await sql(`delete from leader_areas where person_id = $1 and area = 'camp'`, [id('esther')]); await nothing()
      await sql(`insert into leader_areas (person_id, area) values ($1, 'camp')`, [id('esther')])
      for (const key of ['camp_medical', 'events_and_camp']) {
        await switched(false, [key]); await nothing()
        expect(await rows('joel', 'camp_medical')).toEqual([])
        await expectRefused(save('joel'))
        expect(await states('gabriel', camp)).toMatchObject({ joel: 'details' })
        await switched(true, [key])
      }
    } finally {
      await paused('esther', false); await switched(true)
      await sql(`insert into leader_areas (person_id, area) select $1, 'camp' where not exists (select 1 from leader_areas where person_id = $1 and area = 'camp')`, [id('esther')])
    }
    expect(await ok(open('esther', camp, 'joel'))).toHaveLength(1)
  })
  test('they close 7 days after the camp, and are then deleted', async () => {
    const recent = await putEvent(sql, { days: -9 }) // ended 6 days ago
    const old = await putEvent(sql, { days: -10.1 }) // and this one a little over 7
    for (const event of [recent, old]) { await putSignup(sql, event, id('joel')); await putMedical(sql, event, id('joel')) }
    expect(await states('esther', recent)).toEqual({ joel: 'details' })
    expect(await states('esther', old)).toEqual({})
    // Until they are cleared away, only the person still reads them.
    expect((await rows('joel', 'camp_medical')).filter((m) => m.event_id === old)).toHaveLength(1)
    await expectRefused(note('gabriel', old, 'joel'))
    expect(await stored(old, 'joel')).toBeDefined() // the refusal undid the clearing
    await ok(note('esther', recent, 'joel'))
    expect(await ok(open('esther', recent, 'joel'))).toHaveLength(1)
    expect(await stored(old, 'joel')).toBeUndefined()
    await putMedical(sql, old, id('joel'))
    await sql('select private.clear_camp_medical()')
    expect(await stored(old, 'joel')).toBeUndefined()
    expect(await stored(recent, 'joel')).toBeDefined()
    for (const who of ['joel', 'esther', 'gabriel']) expect((await as(who).schema('private').rpc('clear_camp_medical')).error).not.toBeNull()
  })
  test('they go when the person comes off the list, a parent says no, or the camp is cancelled or no longer a camp', async () => {
    await ok(save('joel'))
    await leave('joel', camp)
    expect(await stored(camp, 'joel')).toBeUndefined()
    await putSignup(sql, camp, id('olive')); await ok(save('olive'))
    const token = await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    await ok(as('nobody').rpc('answer_event_link', { p_token: token, p_approve: false, p_parent_name: 'Mrs Tan', p_consent_version: 'test' }))
    expect(await stored(camp, 'olive')).toBeUndefined()
    await ok(save('hannah'))
    await ok(as('esther').from('events').update({ cancelled_at: days(0) }).eq('id', camp))
    expect(await stored(camp, 'hannah')).toBeUndefined()
    const plain = await putEvent(sql); await putSignup(sql, plain, id('joel')); await putMedical(sql, plain, id('joel'))
    await ok(as('esther').from('events').update({ about: 'Still a camp' }).eq('id', plain))
    expect(await stored(plain, 'joel')).toBeDefined()
    await ok(as('esther').from('events').update({ is_camp: false }).eq('id', plain))
    expect(await stored(plain, 'joel')).toBeUndefined()
    // The clean-up finds one that was left behind too.
    await putMedical(sql, plain, id('joel')); await sql('select private.clear_camp_medical()')
    expect(await stored(plain, 'joel')).toBeUndefined()
  })
  test('one list of who to call, only while the camp is on, with one line in the log', async () => {
    const look = (who, event) => as(who).rpc('note_contacts_look', { p_event: event })
    const list = (who, event) => as(who).rpc('camp_contacts', { p_event: event })
    const on = await putEvent(sql, { days: -1 })
    const over = await putEvent(sql, { days: -4 })
    for (const event of [on, over]) { await putSignup(sql, event, id('joel')); await putSignup(sql, event, id('hannah')); await putMedical(sql, event, id('joel')) }
    for (const event of [camp, over]) { await expectRefused(look('esther', event)); await expectRefused(list('gabriel', event)) }
    for (const who of NOT_CAMP) { await expectRefused(look(who, on)); await expectRefused(list(who, on)) }
    await expectRefused(list('esther', on))
    const looks = await count('camp_contacts_seen')
    await ok(look('esther', on))
    expect(await ok(list('esther', on))).toEqual([
      { person_id: id('hannah'), name: 'hannah', state: 'empty', conditions: '', takes_medicines: false, contact_name: null, contact_relation: null, contact_phone: null },
      { person_id: id('joel'), name: 'joel', state: 'details', conditions: 'Asthma', takes_medicines: false, contact_name: 'Mrs Tan', contact_relation: 'Mother', contact_phone: '+60125556666' }])
    expect(await count('camp_contacts_seen')).toBe(looks + 1)
    expect(await logged('camp_contacts_seen')).toEqual([{ actor_id: id('esther'), person_id: null, details: { event: 'Glow Generation 2027', event_zh: '青年营 2027', event_id: on } }])
    await expectRefused(list('mei', on)) // her own look, not Esther's
    await expectRefused(open('esther', on, 'joel')) // and the list opens no form
  })
  test('the list says that someone takes medicines, and never which', async () => {
    const on = await putEvent(sql, { days: -1 })
    for (const who of ['joel', 'hannah']) await putSignup(sql, on, id(who))
    await ok(save('joel', on, { p_conditions: '' })); await ok(save('hannah', on, { p_nothing: true }))
    await ok(as('esther').rpc('note_contacts_look', { p_event: on }))
    const seen = await ok(as('esther').rpc('camp_contacts', { p_event: on }))
    expect(seen).toEqual([expect.objectContaining({ name: 'hannah', state: 'nothing', takes_medicines: false }), expect.objectContaining({ name: 'joel', state: 'details', conditions: '', takes_medicines: true })])
    expect(JSON.stringify(seen)).not.toContain('Inhaler')
  })
  test('the list opens from the morning of the first day', async () => {
    const late = await putEvent(sql), next = await putEvent(sql)
    const at = `((private.today() + $2::int)::timestamp at time zone 'Asia/Kuala_Lumpur')`
    await sql(`update events set signup_until = now(), ends_at = now() + interval '3 days', starts_at = ${at} - interval '1 second' where id = $1`, [late, 1])
    await sql(`update events set signup_until = now(), ends_at = now() + interval '3 days', starts_at = ${at} where id = $1`, [next, 1])
    await ok(as('esther').rpc('note_contacts_look', { p_event: late }))
    await expectRefused(as('esther').rpc('note_contacts_look', { p_event: next }))
  })
  test('the parent’s page says they are asked for, and never shows them', async () => {
    await putSignup(sql, camp, id('olive')); await ok(save('olive'))
    const link = () => ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    const read = async (token) => (await ok(as('nobody').rpc('read_event_link', { p_token: token })))[0]
    const page = await read(await link())
    expect(page).toMatchObject({ child_name: 'olive', asks_medical: true, asks_photos: true })
    expect(JSON.stringify(page)).not.toMatch(/Asthma|Inhaler|5556666/)
    await switched(false, ['camp_medical', 'camp_album'])
    try { expect(await read(await link())).toMatchObject({ asks_medical: false, asks_photos: false }) } finally { await switched(true) }
  })
})

describe('a yes to photos', () => {
  let camp
  beforeEach(async () => { camp = await putEvent(sql); for (const who of ['joel', 'olive']) await putSignup(sql, camp, id(who)) })
  const say = (who, ok_, event = camp) => as(who).rpc('set_photo_ok', { p_event: event, p_ok: ok_ })
  const link = (who = 'esther') => ok(as(who).rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
  const answer = (token, more = {}, approve = true) => as('nobody').rpc('answer_event_link', { p_token: token, p_approve: approve, p_parent_name: 'Mrs Tan', p_consent_version: 'test', ...more })
  const photoOk = async (who) => (await signup(camp, who)).photo_ok

  test('an adult answers for themself and changes it, and nobody else answers for them', async () => {
    expect(await photoOk('joel')).toBeNull()
    for (const yes of [true, false]) { await ok(say('joel', yes)); expect(await photoOk('joel')).toBe(yes) }
    for (const who of [...LOCKED_OUT, 'hannah', 'esther', 'gabriel']) await expectRefused(say(who, true)) // not on the list
    for (const who of ['joel', 'esther', 'gabriel']) await expectRefused(as(who).from('event_signups').update({ photo_ok: true }).eq('event_id', camp))
    await expectRefused(signUp('hannah', camp, { photo_ok: true }))
    expect(await photoOk('joel')).toBe(false)
  })
  test('a teen cannot, and nor can a leader for them: only the parent’s link', async () => {
    for (const yes of [true, false]) await expectRefused(say('olive', yes))
    expect(await photoOk('olive')).toBeNull()
    await ok(answer(await link(), { p_photo_ok: true }))
    expect(await photoOk('olive')).toBe(true)
    await expectRefused(say('olive', false))
    expect(await photoOk('olive')).toBe(true)
  })
  test('a yes to going says nothing about photos, from the old page or the new one', async () => {
    await ok(answer(await link()))
    expect(await signup(camp, 'olive')).toMatchObject({ parent_answer: true, photo_ok: null })
    await sql('update event_signups set parent_answer = null, parent_name = null, parent_answered_at = null where event_id = $1', [camp])
    await ok(answer(await link(), { p_photo_ok: false }))
    expect(await signup(camp, 'olive')).toMatchObject({ parent_answer: true, photo_ok: false })
    // And a no to going is a no.
    await sql('update event_signups set parent_answer = null, parent_name = null, parent_answered_at = null where event_id = $1', [camp])
    await ok(answer(await link(), { p_photo_ok: true }, false))
    expect(await photoOk('olive')).toBeNull()
  })
  test('it goes when the parent is asked again', async () => {
    await ok(answer(await link(), { p_photo_ok: true }))
    await ok(as('esther').from('events').update({ starts_at: days(40), ends_at: days(43) }).eq('id', camp))
    expect(await signup(camp, 'olive')).toMatchObject({ parent_answer: null, photo_ok: null })
  })
  test('a camp leader can take a yes back for a parent, which is logged, and never give one', async () => {
    await ok(answer(await link(), { p_photo_ok: true }))
    const back = (who, person = 'olive') => as(who).rpc('take_back_photo_ok', { p_event: camp, p_person: id(person) })
    for (const who of NOT_CAMP) await expectRefused(back(who))
    expect(await photoOk('olive')).toBe(true)
    await ok(back('esther'))
    expect(await photoOk('olive')).toBeNull()
    expect(await logged('photo_yes_removed')).toMatchObject([{ actor_id: id('esther'), person_id: id('olive') }])
    const lines = await count('photo_yes_removed')
    await ok(back('esther'))
    expect(await count('photo_yes_removed')).toBe(lines)
  })
  test('a yes of their own goes when someone turns out to be under 18', async () => {
    const other = await putEvent(sql)
    for (const event of [camp, other]) { await putSignup(sql, event, id('ivy')); await ok(say('ivy', true, event)) }
    await ok(say('joel', true))
    try {
      await ok(as('gabriel').rpc('mark_under_18', { p_person: id('ivy'), p_birth_year: new Date().getFullYear() - 14, p_parent_phone: '012-345 6789' }))
      for (const event of [camp, other]) expect((await signup(event, 'ivy')).photo_ok).toBeNull()
      expect(await photoOk('joel')).toBe(true)
    } finally { await makeAdult(sql, id('ivy')); await sql(`update profiles set status = 'active' where id = $1`, [id('ivy')]) }
  })
  test('nor does one tapped at the same moment as they are marked under 18 stay', async () => {
    await putSignup(sql, camp, id('ivy'))
    const hold = new pg.Client(world.db)
    await hold.connect()
    try {
      await hold.query('begin')
      await hold.query('select 1 from profiles where id = $1 for update', [id('ivy')])
      const yes = say('ivy', true, camp).then((r) => r)
      await expect.poll(async () => (await sql('select 1 from pg_locks where not granted')).length).toBeGreaterThan(0)
      await hold.query('update person_details set birth_year = extract(year from now())::int - 14 where person_id = $1', [id('ivy')])
      await hold.query('commit')
      await expectRefused(yes)
      expect((await signup(camp, 'ivy')).photo_ok).toBeNull()
    } finally { await hold.end(); await makeAdult(sql, id('ivy')) }
  })
  test('switched off, nobody but developers answers, and a parent is not recorded as asked', async () => {
    const token = await link()
    await switched(false, ['camp_album'])
    try {
      await expectRefused(say('joel', true))
      await ok(answer(token, { p_photo_ok: true }))
      expect(await photoOk('olive')).toBeNull()
    } finally { await switched(true) }
  })
})

describe('a link that asks a parent only about photos', () => {
  let camp
  const make = (who = 'esther', event = camp, person = 'olive') => as(who).rpc('create_photo_link', { p_event: event, p_person: id(person) })
  const answer = (token, p_ok = true, who = 'nobody') => as(who).rpc('answer_photo_link', { p_token: token, p_ok })
  const read = async (token) => (await ok(as('nobody').rpc('read_event_link', { p_token: token })))[0]
  const olive = () => signup(camp, 'olive')
  beforeEach(async () => { camp = await putEvent(sql); await putSignup(sql, camp, id('olive'), { parent_answer: true, parent_consent: 'first' }) })

  test('camp leaders make one once a parent has said yes to going, and nobody else does', async () => {
    for (const who of NOT_CAMP) await expectRefused(make(who))
    await expectRefused(as('nobody').rpc('create_photo_link', { p_event: camp, p_person: id('olive') }))
    // Not signed up, nothing said yet, or a no.
    await expectRefused(make('esther', camp, 'hannah'))
    for (const said of [null, false]) {
      await sql('update event_signups set parent_answer = $1, parent_answered_at = case when $1::boolean is not null then now() end where event_id = $2', [said, camp])
      for (const who of ['esther', 'gabriel']) await expectRefused(make(who))
    }
    await sql('update event_signups set parent_answer = true, parent_answered_at = now() where event_id = $1', [camp])
    for (const who of ['esther', 'mei']) expect(await ok(make(who))).toMatch(/^[0-9a-f]{64}$/)
    expect(await logged('photo_link_made')).toMatchObject([{ actor_id: id('mei'), person_id: id('olive') }])
    // An adult answers in the app, and one yes is enough.
    await putSignup(sql, camp, id('joel'), { parent_answer: true })
    expect((await make('esther', camp, 'joel')).error).toMatchObject({ code: '22023', hint: 'adult' })
    await sql('update event_signups set photo_ok = true where event_id = $1', [camp])
    expect((await make()).error.code).toBe('22023')
  })
  test('the parent answers once, and their yes to going stays as it was', async () => {
    const was = await olive()
    for (const yes of [true, false]) {
      await sql('update event_signups set photo_ok = null where event_id = $1', [camp])
      const token = await ok(make())
      expect(JSON.stringify(await sql('select * from private.event_links'))).not.toContain(token)
      expect(await read(token)).toMatchObject({ child_name: 'olive', photos_only: true })
      for (const who of ['olive', 'joel', 'esther', 'gabriel', 'pat']) await expectRefused(answer(token, yes, who))
      expect((await answer(token, null)).error.code).toBe('22023')
      // The other answer does nothing with this link, so it can never turn a yes to going into a no.
      expect(await ok(as('nobody').rpc('answer_event_link', { p_token: token, p_approve: false, p_parent_name: 'Mr X', p_consent_version: 'test' }))).toBe(false)
      expect(await ok(answer(token, yes))).toBe(true)
      expect(await olive()).toEqual({ ...was, photo_ok: yes })
      expect(await logged(yes ? 'photo_parent_yes' : 'photo_parent_no')).toMatchObject([{ actor_id: null, person_id: id('olive'), details: { link_made_by: id('esther') } }])
      expect(await read(token)).toBeUndefined()
      expect(await ok(answer(token, !yes))).toBe(false)
      expect((await olive()).photo_ok).toBe(yes)
    }
  })
  test('nor does a link about going answer only about photos', async () => {
    await sql('update event_signups set parent_answer = null, parent_name = null, parent_answered_at = null where event_id = $1', [camp])
    const token = await ok(as('esther').rpc('create_event_link', { p_event: camp, p_person: id('olive') }))
    expect((await read(token)).photos_only).toBe(false)
    expect(await ok(answer(token))).toBe(false)
    expect(await olive()).toMatchObject({ parent_answer: null, photo_ok: null })
  })
  test('it stops working after 7 days, when a newer one is made, and with whoever made it', async () => {
    const dead = async (token) => { expect(await read(token)).toBeUndefined(); expect(await ok(answer(token))).toBe(false) }
    const old = await ok(make()); const token = await ok(make())
    await dead(old)
    const [{ left }] = await sql(`select extract(epoch from expires_at - now()) / 86400 as left from private.event_links where event_id = $1`, [camp])
    expect(Number(left)).toBeCloseTo(7, 1)
    await sql(`update private.event_links set expires_at = now() - interval '1 minute' where event_id = $1`, [camp]); await dead(token)
    await sql(`update private.event_links set expires_at = now() + interval '1 day' where event_id = $1`, [camp])
    try {
      await paused('esther', true); await dead(token); await paused('esther', false)
      await switched(false, ['camp_album']); await dead(token); await expectRefused(make()); await switched(true)
    } finally { await paused('esther', false); await switched(true) }
    expect(await ok(answer(token))).toBe(true)
  })
  test('it stops once they are old enough to answer for themself', async () => {
    const token = await ok(make())
    await makeAdult(sql, id('olive'))
    try {
      expect(await ok(as('nobody').rpc('read_event_link', { p_token: token }))).toEqual([])
      await ok(as('olive').rpc('set_photo_ok', { p_event: camp, p_ok: false }))
      expect(await ok(answer(token))).toBe(false)
      expect((await olive()).photo_ok).toBe(false)
    } finally { await makeTeen(sql, id('olive')) }
  })
  test('after a camp, answering it and coming off the list at the same moment both go through', async () => {
    const event = await putEvent(sql, { days: -5 })
    for (const first of [true, false]) {
      await sql('delete from event_signups where event_id = $1', [event])
      await putSignup(sql, event, id('olive'), { parent_answer: true })
      const token = await ok(make('esther', event))
      const both = [() => answer(token), () => as('mei').from('event_signups').delete().eq('event_id', event).eq('person_id', id('olive'))]
      const all = await together(sql, world.db, event, ...(first ? both : both.reverse()))
      expect(all.map((r) => r.error?.code)).not.toContain('40P01')
    }
  })
  test('it works for as long as photos can be added, and new dates end it', async () => {
    const token = await ok(make())
    await ok(as('esther').from('events').update({ starts_at: days(40), ends_at: days(43) }).eq('id', camp))
    expect(await ok(answer(token))).toBe(false)
    expect(await olive()).toMatchObject({ parent_answer: null, photo_ok: null })
    for (const [n, open] of [[-1, true], [-62, true], [-64, false]]) {
      const event = await putEvent(sql, { days: n })
      await putSignup(sql, event, id('olive'), { parent_answer: true })
      if (open) expect(await ok(answer(await ok(make('esther', event))))).toBe(true)
      else await expectRefused(make('esther', event))
      expect((await signup(event, 'olive')).photo_ok).toBe(open || null)
    }
  })
})

describe('the camp album', () => {
  let camp, photo
  const store = (who) => as(who).storage.from('camp-photos')
  const jpg = (size = 200) => new Blob([new Uint8Array(size).fill(1)], { type: 'image/jpeg' })
  const upload = (who, name, file = jpg()) => store(who).upload(name, file, { contentType: file.type })
  const add = (who, event, p_photo) => as(who).rpc('add_camp_photo', { p_event: event, p_photo })
  const nameOf_ = (event, p) => `${event}/${p}.jpg`
  const put = async (who = 'esther', event = camp) => { const p = crypto.randomUUID(); await ok(upload(who, nameOf_(event, p))); await ok(add(who, event, p)); return p }
  const act = (who, fn, p_photo) => as(who).rpc(fn, { p_photo })
  const sees = async (who, p = photo) => (await rows(who, 'camp_photos', 'id')).some((r) => r.id === p)
  const opens = async (who, name = nameOf_(camp, photo)) => (await store(who).download(name)).error === null
  const both = async (who, p = photo) => { const [a, b] = [await sees(who, p), await opens(who, nameOf_(camp, p))]; expect(a, who).toBe(b); return a }
  const noFiles = async () => {
    await sql('delete from camp_photos where event_id <> all($1)', [before])
    for (const { name } of await sql(`select distinct split_part(name, '/', 1) as name from storage.objects where bucket_id = 'camp-photos'`)) {
      const files = await ok(store('gabriel').list(name, { limit: 1000 }))
      await store('gabriel').remove(files.map((f) => `${name}/${f.name}`))
    }
  }
  beforeEach(async () => {
    camp = await putEvent(sql, { days: -1 })
    await putSignup(sql, camp, id('joel'))
    await putSignup(sql, camp, id('hannah'))
    photo = await put()
  })
  afterEach(noFiles)

  test('whoever had a place sees it, and camp leaders and developers. Nobody else, even with the exact name', async () => {
    for (const who of ['joel', 'hannah', 'esther', 'mei']) expect(await both(who)).toBe(true)
    for (const who of [...LOCKED_OUT, 'ivy', 'rachel', 'daniel']) {
      expect(await both(who)).toBe(false)
      expect((await store(who).createSignedUrl(nameOf_(camp, photo), 60)).error, who).not.toBeNull()
      for (const folder of ['', camp]) expect((await store(who).list(folder)).data ?? [], who).toEqual([])
    }
    expect((await fetch(`${world.url}/storage/v1/object/public/camp-photos/${nameOf_(camp, photo)}`)).ok).toBe(false)
    // Being at another event opens nothing here.
    await putSignup(sql, await putEvent(sql, { days: -1 }), id('ivy'))
    expect(await both('ivy')).toBe(false)
  })
  test('nobody makes a link to a photo that opens without signing in, and a camp leader can still tidy up', async () => {
    const name = nameOf_(camp, photo)
    for (const who of ['joel', 'esther', 'mei']) {
      expect((await store(who).createSignedUrl(name, 60)).error, who).not.toBeNull()
      expect(((await store(who).createSignedUrls([name], 60)).data ?? []).filter((l) => l.signedUrl), who).toEqual([])
      expect(await opens(who)).toBe(true)
    }
    expect((await store('joel').list(camp)).data ?? []).toEqual([])
    expect(await ok(store('esther').list(camp))).toHaveLength(1)
  })
  test('not someone who was waiting, whose parent said no or never answered, or who was taken off or paused', async () => {
    await putSignup(sql, camp, id('ivy'))
    await sql('update event_signups set waiting_since = now() where event_id = $1 and person_id = $2', [camp, id('ivy')])
    expect(await both('ivy')).toBe(false)
    await sql('update event_signups set waiting_since = null where event_id = $1', [camp])
    expect(await both('ivy')).toBe(true)
    await putSignup(sql, camp, id('olive'))
    expect(await both('olive')).toBe(false)
    await sql('update event_signups set parent_answer = false, parent_answered_at = now() where event_id = $1 and person_id = $2', [camp, id('olive')])
    expect(await both('olive')).toBe(false)
    await sql('update event_signups set parent_answer = true where event_id = $1 and person_id = $2', [camp, id('olive')])
    expect(await both('olive')).toBe(true)
    await leave('esther', camp, 'joel')
    expect(await both('joel')).toBe(false)
    await paused('hannah', true)
    try { expect(await both('hannah')).toBe(false) } finally { await paused('hannah', false) }
  })
  test('switched off, only developers see or change it', async () => {
    for (const key of ['camp_album', 'events_and_camp']) {
      await switched(false, [key])
      try {
        for (const who of ['joel', 'esther']) { expect(await both(who)).toBe(false); await expectRefused(act(who, 'take_down_camp_photo', photo)) }
        for (const fn of ['put_back_camp_photo', 'delete_camp_photo']) await expectRefused(act('esther', fn, photo))
        expect((await upload('esther', nameOf_(camp, crypto.randomUUID()))).error).not.toBeNull()
        expect(await both('gabriel')).toBe(true)
      } finally { await switched(true) }
    }
  })
  test('only camp leaders and developers add one, from the start until 60 days after the end', async () => {
    for (const who of NOT_CAMP) {
      const p = crypto.randomUUID()
      expect((await upload(who, nameOf_(camp, p))).error, who).not.toBeNull()
      await expectRefused(add(who, camp, p))
      await expectRefused(add(who, camp, photo))
      await expectRefused(as(who).from('camp_photos').insert({ id: p, event_id: camp }))
    }
    expect(await put('mei')).toBeTruthy()
    // Not straight into the table either, nor for a file that is not there.
    for (const who of ['esther', 'gabriel']) {
      await expectRefused(as(who).from('camp_photos').insert({ id: crypto.randomUUID(), event_id: camp }))
      await expectRefused(as(who).from('camp_photos').update({ hidden_at: null }).eq('id', photo))
      await expectRefused(as(who).from('camp_photos').delete().eq('id', photo))
      await expectRefused(as(who).from('camp_photos').select('added_by'))
    }
    await expectRefused(add('esther', camp, crypto.randomUUID()))
    const wrong = { ahead: { days: 5 }, longAgo: { days: -64 }, off: { days: -1, cancelled: true }, noList: { days: -1, signup_until: null, fee_sen: null } }
    for (const [why, more] of Object.entries(wrong)) {
      const event = await putEvent(sql, more)
      expect((await upload('esther', nameOf_(event, crypto.randomUUID()))).error, why).not.toBeNull()
    }
    await put('esther', await putEvent(sql, { days: -62 }))
  })
  test('only plain uploads of JPEGs up to 2 MB, under a name of ours, which nobody replaces', async () => {
    const fresh = () => nameOf_(camp, crypto.randomUUID())
    for (const name of [`${camp}/me.jpg`, `${crypto.randomUUID()}.jpg`, `${camp}/x/${crypto.randomUUID()}.jpg`, fresh().replace('jpg', 'png'), nameOf_(crypto.randomUUID(), crypto.randomUUID())]) expect((await upload('esther', name)).error, name).not.toBeNull()
    expect((await store('esther').upload(fresh(), new Blob(['x'], { type: 'image/png' }), { contentType: 'image/png' })).error).not.toBeNull()
    expect((await upload('esther', fresh(), jpg(2097153))).error).not.toBeNull()
    expect((await store('esther').createSignedUploadUrl(fresh())).error).not.toBeNull()
    expect((await store('esther').upload(nameOf_(camp, photo), jpg(), { contentType: 'image/jpeg', upsert: true })).error).not.toBeNull()
    for (const who of ['esther', 'gabriel']) { await store(who).remove([nameOf_(camp, photo)]); expect(await opens('joel')).toBe(true) }
  })
  test('300 at most, however many leaders add at once', async () => {
    await sql('insert into camp_photos (id, event_id) select gen_random_uuid(), $1 from generate_series(1, 297)', [camp])
    const more = Array.from({ length: 4 }, () => crypto.randomUUID())
    for (const p of more) await ok(upload('esther', nameOf_(camp, p)))
    const all = await Promise.all(more.map((p, i) => add(i % 2 ? 'mei' : 'esther', camp, p)))
    expect(all.filter((r) => r.error).map((r) => r.error.hint)).toEqual(['full', 'full'])
    expect((await sql('select 1 from camp_photos where event_id = $1', [camp]))).toHaveLength(300)
    // One already in it can be sent again after a lost answer.
    await ok(add('esther', camp, photo))
  })
  test('a few files more than photos, and then no more', async () => {
    await sql(`insert into storage.objects (bucket_id, name) select 'camp-photos', $1 || '/' || gen_random_uuid() || '.jpg' from generate_series(1, 318)`, [camp])
    await ok(upload('esther', nameOf_(camp, crypto.randomUUID())))
    for (const who of ['esther', 'mei']) expect((await upload(who, nameOf_(camp, crypto.randomUUID()))).error, who).not.toBeNull()
  })
  test('anyone who sees one can take it down at once, and only camp leaders put it back', async () => {
    for (const who of [...LOCKED_OUT, 'ivy', 'rachel']) await expectRefused(act(who, 'take_down_camp_photo', photo))
    expect(await both('hannah')).toBe(true)
    await ok(act('joel', 'take_down_camp_photo', photo))
    for (const who of ['joel', 'hannah']) expect(await both(who)).toBe(false)
    for (const who of ['esther', 'mei']) expect(await both(who)).toBe(true)
    expect(await logged('camp_photo_taken_down')).toMatchObject([{ actor_id: id('joel'), person_id: null, details: { photo, event: 'Glow Generation 2027' } }])
    for (const who of NOT_CAMP) for (const fn of ['put_back_camp_photo', 'delete_camp_photo']) await expectRefused(act(who, fn, photo))
    expect(await sees('joel')).toBe(false)
    await ok(act('esther', 'put_back_camp_photo', photo))
    expect(await both('hannah')).toBe(true)
    expect(await logged('camp_photo_put_back')).toMatchObject([{ actor_id: id('esther') }])
  })
  test('deleting takes the photo and then the file, and is logged once', async () => {
    const lines = await count('camp_photo_deleted')
    await ok(act('esther', 'delete_camp_photo', photo)); await ok(act('esther', 'delete_camp_photo', photo))
    expect(await count('camp_photo_deleted')).toBe(lines + 1)
    // Until the file goes, only camp leaders and developers can open it, and only they can clear it away.
    expect(await opens('joel')).toBe(false)
    await store('joel').remove([nameOf_(camp, photo)])
    expect(await opens('esther')).toBe(true)
    expect(await ok(store('esther').remove([nameOf_(camp, photo)]))).toHaveLength(1)
    expect(await opens('gabriel')).toBe(false)
  })
  test('ten a day each, even all at once, and no limit for camp leaders', async () => {
    await sql(`insert into camp_photos (id, event_id) select gen_random_uuid(), $1 from generate_series(1, 14)`, [camp])
    const all = (await sql('select id from camp_photos where event_id = $1', [camp])).map((p) => p.id)
    const start = (await sql(`select 1 from activity_log where action = 'camp_photo_taken_down' and actor_id = $1 and private.day_of(at) = private.today()`, [id('hannah')])).length
    const tries = await Promise.all(all.slice(0, 12).map((p) => act('hannah', 'take_down_camp_photo', p)))
    expect(tries.filter((r) => !r.error)).toHaveLength(10 - start)
    expect(tries.filter((r) => r.error).every((r) => r.error.hint === 'enough')).toBe(true)
    for (const p of all) await ok(act('esther', 'take_down_camp_photo', p))
    expect((await sql('select 1 from camp_photos where event_id = $1 and hidden_at is null', [camp]))).toHaveLength(0)
  })
})
