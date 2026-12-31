// Who is told about announcements, the worship roster and a place from a waiting list, and what still holds when it is sent.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, id, ok, sql, world } from './world.js'
import { putEvent, putSignup } from './events.js'
import { putNews } from './news.js'
import { addPlace, giveParts, putService } from './worship.js'
import { message } from '../../supabase/functions/push/words.js'

const were = await sql('select key, is_on from feature_switches')
const switched = (on, keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const WITH_PHONES = ['joel', 'hannah', 'rachel', 'olive', 'ivy', 'esther', 'gabriel']
const told = async (kind) => (await sql(`select p.name from private.notices n join profiles p on p.id = n.person_id where kind = $1 order by 1`, [kind])).map((r) => r.name)
// What would really go out now.
const stands = async (kind) => (await sql(`select p.name from private.notices n join profiles p on p.id = n.person_id
  where kind = $1 and private.may_be_told(n.person_id, n.topic) and private.notice_stands(n) order by 1`, [kind])).map((r) => r.name)
const facts = async (kind, who) => (await sql('select private.notice_facts(n) f from private.notices n where kind = $1 and person_id = $2', [kind, id(who)]))[0].f
const forget = () => sql('delete from private.notices')
const kept = {}
for (const table of ['announcements', 'worship_services', 'events']) kept[table] = (await sql(`select id from ${table}`)).map((r) => r.id)
const parts = (await sql('select person_id, part from worship_parts'))

beforeAll(async () => {
  await switched(true, ['notifications', 'cell_groups', 'announcements', 'worship_schedule', 'events_and_camp'])
  for (const who of WITH_PHONES) await giveParts(sql, id(who), ['keyboard'])
})
beforeEach(async () => {
  for (const who of WITH_PHONES) await sql(`insert into private.phones (endpoint, person_id, session_id, p256dh, auth)
    select 'https://fcm.googleapis.com/fcm/send/more-' || $2, $1, (select id from auth.sessions where user_id = $1 limit 1), $3, $4 on conflict do nothing`, [id(who), who, 'B'.repeat(87), 'A'.repeat(22)])
  await forget()
})
afterEach(async () => {
  for (const [table, ids] of Object.entries(kept)) await sql(`delete from ${table} where id <> all($1)`, [ids])
  await sql('delete from private.phones'); await forget()
})
afterAll(async () => {
  await sql('delete from worship_parts')
  for (const p of parts) await giveParts(sql, p.person_id, [p.part])
  for (const { key, is_on } of were) await switched(is_on, [key])
})

describe('announcements', () => {
  test('a cell\'s goes to that cell only, and not to whoever posted it', async () => {
    await ok(as('rachel').from('announcements').insert({ cell_id: world.cells.Lantern, title: 'Bring a friend', words: 'This Friday.' }))
    expect(await told('news')).toEqual(['gabriel', 'hannah', 'joel'])
    expect(message({ kind: 'news', about: 'x', language: 'en', facts: await facts('news', 'joel') })).toMatchObject({ title: 'Bring a friend', body: 'News for Lantern cell.', url: '/news' })
  })
  test('one for everyone goes to everyone, but not once it is taken down, or to someone who has moved cell', async () => {
    const all = await putNews(sql, id('gabriel'), null)
    expect(await stands('news')).toEqual([...WITH_PHONES].sort())
    await sql('delete from announcements where id = $1', [all])
    expect(await stands('news')).toEqual([])
    await forget()
    const [{ cell_id: home }] = await sql('select cell_id from profiles where id = $1', [id('olive')])
    await putNews(sql, id('gabriel'), home)
    const before = await stands('news')
    expect(before).toContain('olive')
    await sql('begin; set local session_replication_role = replica; update profiles set cell_id = null where name = \'olive\'; commit')
    try { expect(await stands('news')).toEqual(before.filter((n) => n !== 'olive')) } finally {
      await sql(`begin; set local session_replication_role = replica; update profiles set cell_id = '${home}' where name = 'olive'; commit`)
    }
  })
  test('nobody but developers while the part is switched off', async () => {
    await switched(false, ['announcements'])
    try { await putNews(sql, null, null); expect(await told('news')).toEqual(['gabriel']) } finally { await switched(true, ['announcements']) }
  })
})

describe('worship', () => {
  const answer = (who, service, coming) => ok(as(who).from('worship_roster').update({ coming }).eq('service_id', service.id))
  test('a draft tells nobody. Sending it asks the people in it, and only them', async () => {
    const service = await putService(sql, { sent: false, roster: { keyboard: id('joel') } })
    await addPlace(sql, service, 'keyboard', id('ivy'))
    expect(await told('serving_ask')).toEqual([])
    await ok(as('esther').rpc('save_roster', { p_service: service.id, p_changes: [], p_send: true }))
    expect(await told('serving_ask')).toEqual(['ivy', 'joel'])
    // Whoever has answered by then is not asked again.
    await answer('joel', service, true)
    expect(await stands('serving_ask')).toEqual(['ivy'])
  })
  test('someone put in later is asked, and whoever they replace hears nothing more', async () => {
    const service = await putService(sql, { roster: { keyboard: id('joel') } })
    await ok(as('esther').rpc('save_roster', { p_service: service.id, p_changes: [{ part: 'keyboard', place: 1, was: id('joel'), who: id('ivy') }], p_send: false }))
    expect(await stands('serving_ask')).toEqual(['ivy'])
  })
  test('a swap: the one asked, then the one who asked', async () => {
    const service = await putService(sql, { roster: { keyboard: id('joel') } })
    await answer('joel', service, false)
    await forget()
    await ok(as('joel').rpc('ask_to_swap', { p_service: service.id, p_part: 'keyboard', p_person: id('hannah') }))
    expect(await stands('swap_asked')).toEqual(['hannah'])
    await ok(as('hannah').rpc('answer_swap', { p_service: service.id, p_part: 'keyboard', p_yes: false, p_place: 1 }))
    expect(await stands('swap_asked')).toEqual([])
    expect(await stands('swap_refused')).toEqual(['joel'])
    await ok(as('joel').rpc('ask_to_swap', { p_service: service.id, p_part: 'keyboard', p_person: id('ivy') }))
    expect(await stands('swap_refused')).toEqual([]) // Joel has already moved on.
    await ok(as('ivy').rpc('answer_swap', { p_service: service.id, p_part: 'keyboard', p_yes: true, p_place: 1 }))
    expect(await stands('swap_taken')).toEqual(['joel'])
    expect(await told('serving_ask')).toEqual([])
    // The words never say who.
    for (const kind of ['swap_asked', 'swap_refused', 'swap_taken']) {
      const { body } = message({ kind, about: 'x', language: 'en', facts: { at: '2027-01-03T09:00:00Z' } })
      expect(body).not.toMatch(/joel|hannah|ivy/i)
    }
  })
  test('nobody is told their part is taken once they have it again', async () => {
    const service = await putService(sql, { roster: { keyboard: id('joel') } })
    await answer('joel', service, false)
    await ok(as('joel').rpc('ask_to_swap', { p_service: service.id, p_part: 'keyboard', p_person: id('ivy') }))
    await ok(as('ivy').rpc('answer_swap', { p_service: service.id, p_part: 'keyboard', p_yes: true, p_place: 1 }))
    await addPlace(sql, service, 'vocals', id('joel'), true)
    expect(await stands('swap_taken')).toEqual(['joel']) // another part makes no difference
    await ok(as('esther').rpc('save_roster', { p_service: service.id, p_changes: [{ part: 'keyboard', place: 1, was: id('ivy'), who: id('joel') }], p_send: false }))
    expect(await stands('swap_taken')).toEqual([])
    expect(await stands('serving_ask')).toEqual(['joel'])
  })
  test('moved or cancelled: everyone in it, except whoever said they cannot come', async () => {
    const service = await putService(sql, { roster: { keyboard: id('joel') } })
    await addPlace(sql, service, 'keyboard', id('ivy'), false)
    await forget()
    await ok(as('esther').from('worship_services').update({ starts_at: new Date(Date.now() + 3 * 864e5 + 36e5).toISOString(), rehearsal_at: null }).eq('id', service.id))
    expect(await told('service_moved')).toEqual(['joel'])
    await ok(as('esther').from('worship_services').update({ cancelled_at: new Date().toISOString() }).eq('id', service.id))
    expect(await stands('service_moved')).toEqual([])
    expect(await stands('service_cancelled')).toEqual(['joel'])
  })
  test('the evening before', async () => {
    const service = await putService(sql, { days: 1, roster: { keyboard: [id('joel'), true] } })
    await addPlace(sql, service, 'keyboard', id('ivy'))
    await addPlace(sql, service, 'keyboard', id('hannah'), false)
    await sql('select private.remind_services()')
    expect(await stands('serving_tomorrow')).toEqual(['ivy', 'joel'])
    // It says "tomorrow", so it is worth nothing after midnight.
    expect((await sql(`select distinct until = (private.today() + 1)::timestamp at time zone 'Asia/Kuala_Lumpur' as midnight from private.notices where kind = 'serving_tomorrow'`))).toEqual([{ midnight: true }])
    expect((await facts('serving_tomorrow', 'joel')).answered).toBe(true)
    expect((await facts('serving_tomorrow', 'ivy')).answered).toBe(false)
  })
})

describe('a place from a waiting list', () => {
  test('tells only the person who got it, and someone still waiting is not told it is tomorrow', async () => {
    const event = await putEvent(sql, { days: 1, places: 1, is_camp: false, needs_parent: false, fee_sen: null, pay_to: '', signup_until: null })
    await sql(`update events set starts_at = (private.today() + 1 + time '18:00') at time zone 'Asia/Kuala_Lumpur', ends_at = (private.today() + 1 + time '20:00') at time zone 'Asia/Kuala_Lumpur' where id = $1`, [event])
    for (const who of ['joel', 'hannah', 'ivy']) await putSignup(sql, event, id(who))
    await sql('select private.remind_cells_and_events()')
    expect(await told('event_tomorrow')).toEqual(['joel'])
    await sql('delete from event_signups where event_id = $1 and person_id = $2', [event, id('joel')])
    expect(await stands('place')).toEqual(['hannah'])
    expect(await stands('event_tomorrow')).toEqual([])
  })
})

test('medical details are cleared every night, before the backup, without anyone opening the app', async () => {
  const jobs = Object.fromEntries((await sql('select jobname, schedule, command from cron.job')).map((j) => [j.jobname, j]))
  expect(jobs['clear camp medical details'].command).toContain('clear_camp_medical')
  expect([jobs['clear camp medical details'].schedule, jobs['nightly backup'].schedule]).toEqual(['30 18 * * *', '20 19 * * *'])
})
