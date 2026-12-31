// Taking someone out of Glow Gen for good: who may, and that nothing about them is left.
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { joinWith } from './guess.js'
import { putAnswers, putQuiz } from './mark2.js'
import { putEvent, putMedical, putSignup, together } from './events.js'
import { putPrayer } from './prayers.js'
import { putNews, putPlan, putRead, putSermon } from './news.js'
import { putWeeks } from './weeks.js'
import { addPlace, giveParts, putService } from './worship.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const { Lantern, Cedar } = world.cells
const NOBODY = '00000000-0000-0000-0000-000000000000'
const remove = (who, person) => as(who).rpc('remove_person', { p_person: person })
const exists = async (person) => (await sql('select 1 from auth.users where id = $1', [person])).length + (await sql('select 1 from profiles where id = $1', [person])).length
const logged = (person) => sql('select action, actor_id, details from activity_log where person_id = $1 order by id', [person])
const were = await sql('select key, is_on from feature_switches')

// Someone new, signed up and joined for real.
let count = 0
async function someone({ cell = Lantern, level = 'member', name = `Leaver ${++count}` } = {}) {
  const client = createClient(world.url, world.key, { auth: { persistSession: false, autoRefreshToken: false } })
  const email = `${crypto.randomUUID()}@example.com`
  const { user } = await ok(client.auth.signUp({ email, password: world.password }))
  const [{ code }] = await sql('select private.make_code($1, 5, 30) as code', [cell])
  const args = { p_code: code, p_name: name, p_birth_year: 2000, p_language: 'en', p_consent_version: 'test' }
  expect(await ok(joinWith(client, args))).toBe('joined')
  if (level !== 'member') await ok(as('gabriel').rpc('set_level', { p_person: user.id, p_level: level }))
  return { client, email, name, args, id: user.id }
}

beforeAll(() => sql('update feature_switches set is_on = true'))
afterAll(async () => { for (const { key, is_on } of were) await sql('update feature_switches set is_on = $2 where key = $1', [key, is_on]) })

describe('who may remove whom', () => {
  test('only developers, whatever else someone leads', async () => {
    const them = await someone()
    await ok(as('gabriel').rpc('set_level', { p_person: id('rachel'), p_level: 'leader' }))
    for (const who of ['nobody', 'stranger', 'pat', 'joel', 'hannah', 'rachel', 'daniel', 'esther']) await expectRefused(remove(who, them.id))
    await expectRefused(them.client.rpc('remove_person', { p_person: them.id }))
    await expectRefused(them.client.rpc('remove_person', { p_person: id('joel') }))
    expect(await exists(them.id)).toBe(2)
    expect(await exists(id('joel'))).toBe(2)
    await ok(remove('mei', them.id))
    expect(await exists(them.id)).toBe(0)
  })
  test('any developer can remove a leader, and someone who is paused or waiting', async () => {
    for (const change of [`level = 'leader'`, `status = 'paused'`]) {
      const them = await someone()
      await sql(`update profiles set ${change} where id = $1`, [them.id])
      await ok(remove('mei', them.id))
      expect(await exists(them.id)).toBe(0)
    }
    const teen = await someone()
    await ok(as('mei').rpc('mark_under_18', { p_person: teen.id, p_birth_year: new Date().getFullYear() - 15, p_parent_phone: '0123456789' }))
    await ok(remove('mei', teen.id))
    expect(await exists(teen.id)).toBe(0)
  })
  test('only the owner can remove a developer, even one who is paused', async () => {
    const them = await someone({ level: 'developer' })
    await expectRefused(remove('mei', them.id))
    await ok(as('gabriel').rpc('set_paused', { p_person: them.id, p_paused: true }))
    await expectRefused(remove('mei', them.id))
    expect(await exists(them.id)).toBe(2)
    await ok(remove('gabriel', them.id))
    expect(await exists(them.id)).toBe(0)
  })
  test('nobody can remove the owner or themselves', async () => {
    const them = await someone({ level: 'developer' })
    await expectRefused(them.client.rpc('remove_person', { p_person: id('gabriel') }))
    await expectRefused(them.client.rpc('remove_person', { p_person: them.id }))
    await expectRefused(remove('gabriel', id('gabriel')))
    expect(await exists(id('gabriel'))).toBe(2)
    expect(await exists(them.id)).toBe(2)
    await ok(remove('gabriel', them.id))
  })
  test('a second try changes and logs nothing, and is still for developers only', async () => {
    const before = await sql('select count(*) from activity_log')
    await ok(remove('mei', NOBODY))
    await expectRefused(remove('joel', NOBODY))
    expect(await sql('select count(*) from activity_log')).toEqual(before)
  })
})

describe('what goes with them', () => {
  test('everything about them, everywhere, with one line in the log', async () => {
    const them = await someone({ name: 'Wendy Ooi' })
    const me = them.id
    // Something of theirs in every part of the app.
    const file = { photos: `${me}/${crypto.randomUUID()}.jpg`, receipts: `${me}/${crypto.randomUUID()}.png` }
    const event = await putEvent(sql)
    await putSignup(sql, event, me)
    await putMedical(sql, event, me)
    await sql('insert into camp_photos (id, event_id, added_by) values (gen_random_uuid(), $1, $2)', [event, me])
    await ok(them.client.storage.from('photos').upload(file.photos, new Blob(['x'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }))
    await ok(them.client.rpc('use_my_photo', { p_file: file.photos }))
    await ok(them.client.storage.from('receipts').upload(file.receipts, new Blob(['x'], { type: 'image/png' }), { contentType: 'image/png' }))
    await ok(them.client.rpc('send_receipt', { p_event: event, p_file: file.receipts }))
    await sql('update event_signups set paid_at = now(), paid_sen = 18000 where person_id = $1', [me])
    const quiz = await putQuiz(sql)
    await sql('insert into quiz_answers (question_id, person_id, picked) values ($1, $2, 1)', [quiz.questions[0], me])
    const [meeting] = await putWeeks(sql, Lantern, { [me]: '0', [id('joel')]: '1' }, 300)
    await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3)', [meeting, me, 'coming'])
    await sql(`insert into verse_reads (person_id, read_on) values ($1, '2000-01-01')`, [me])
    await sql('insert into birthdays (person_id, month, day) values ($1, 5, 9)', [me])
    await sql('insert into worship_away (person_id, day) values ($1, private.today() + 9)', [me])
    await giveParts(sql, me, ['keyboard'])
    await sql('insert into follow_up_notes (person_id, written_by, note) values ($1, $2, $3), ($2, $1, $4)', [me, id('ivy'), 'About them', 'By them'])
    const theirs = await putPrayer(sql, me, Lantern)
    const other = await putPrayer(sql, id('joel'), Lantern)
    await sql('insert into prayers (request_id, person_id) values ($1, $2), ($3, $4)', [theirs, id('joel'), other, me])
    const news = await putNews(sql, me, Lantern)
    const sermon = await putSermon(sql)
    await sql('insert into sermon_notes (person_id, sermon_id, body) values ($1, $2, $3), ($4, $2, $3)', [me, sermon, 'A note', id('joel')])
    const plan = await putPlan(sql, Lantern)
    await putRead(sql, plan, 1, me, id('joel'))
    await ok(as('gabriel').rpc('create_password_link', { p_person: me }))
    await sql(`insert into parent_approvals (person_id, parent_phone) values ($1, '+60123334444')`, [me])
    await ok(as('gabriel').rpc('set_level', { p_person: me, p_level: 'leader' }))
    await ok(as('gabriel').rpc('give_leader_area', { p_person: me, p_area: 'pastor' }))

    // Every column that can hold a person, in every table, so a table added later is covered too.
    const columns = await sql(`select c.table_schema || '.' || quote_ident(c.table_name) as tbl, quote_ident(c.column_name) as col
      from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where c.table_schema in ('public', 'private', 'auth') and t.table_type = 'BASE TABLE' and c.data_type = 'uuid' and c.table_name <> 'activity_log'`)
    const holding = async () => {
      const found = []
      for (const { tbl, col } of columns) if ((await sql(`select 1 from ${tbl} where ${col} = $1 limit 1`, [me])).length) found.push(tbl.replace('public.', ''))
      return [...new Set(found)]
    }
    const before = await holding()
    for (const table of ['profiles', 'person_details', 'leader_areas', 'parent_approvals', 'event_signups', 'camp_medical', 'camp_photos', 'quiz_answers', 'attendance', 'meeting_replies', 'verse_reads', 'birthdays',
      'worship_away', 'worship_parts', 'follow_up_notes', 'prayer_requests', 'prayers', 'announcements', 'sermon_notes', 'plan_reads', 'private.password_links', 'auth.users']) expect(before).toContain(table)

    const history = () => sql(`select 1 from auth.audit_log_entries where payload::text like '%' || $1 || '%' or payload::text like '%' || $2 || '%'`, [me, them.email])
    expect(await history()).not.toEqual([])
    const lines = (await logged(me)).length
    const [{ last }] = await sql('select max(id)::int as last from activity_log')
    await ok(remove('mei', me))
    expect(await holding()).toEqual([])
    expect(await history()).toEqual([])
    const added = await sql(`select action, actor_id, person_id, details from activity_log where id > $1 and action <> 'code_stopped'`, [last])
    expect(added).toEqual([{ action: 'person_removed', actor_id: id('mei'), person_id: me, details: { name: 'Wendy Ooi' } }])
    expect(await logged(me)).toHaveLength(lines + 1)

    // What they did for others stays, without their name.
    expect(await sql(`select written_by from follow_up_notes where note = 'By them'`)).toEqual([{ written_by: null }])
    expect(await sql('select added_by from camp_photos where event_id = $1', [event])).toEqual([{ added_by: null }])
    expect(await sql('select 1 from prayer_requests where id = $1', [other])).toHaveLength(1)
    expect((await ok(as('joel').rpc('news'))).filter((n) => n.id === news)).toMatchObject([{ title: 'Bring a friend', by_name: null }])
    expect(await sql('select person_id from sermon_notes where sermon_id = $1', [sermon])).toEqual([{ person_id: id('joel') }])
    expect(await sql('select person_id from plan_reads where plan_id = $1', [plan])).toEqual([{ person_id: id('joel') }])
    expect(await sql('select 1 from attendance where meeting_id = $1 and person_id = $2', [meeting, id('joel')])).toHaveLength(1)

    // The app clears their files next. Only a developer can, apart from camp leaders with receipts.
    for (const bucket of ['photos', 'receipts']) {
      for (const who of ['joel', 'rachel', 'olive']) {
        expect((await as(who).storage.from(bucket).list(me)).data ?? []).toEqual([])
        await as(who).storage.from(bucket).remove([file[bucket]])
      }
      const store = as('mei').storage.from(bucket)
      expect((await ok(store.list(me))).map((f) => `${me}/${f.name}`)).toEqual([file[bucket]])
      expect(await ok(store.remove([file[bucket]]))).toHaveLength(1)
      expect(await ok(store.list(me))).toEqual([])
    }
    await sql('delete from events where id = $1', [event])
    await sql('delete from quizzes where id = $1', [quiz.id])
    await sql(`delete from follow_up_notes where note = 'By them'`)
    await sql('delete from prayer_requests where id = $1', [other])
    await sql('delete from cell_meetings where id = $1', [meeting])
    await sql('delete from announcements where id = $1', [news])
    await sql('delete from sermon_notes where sermon_id = $1', [sermon])
    await sql('delete from sermons where id = $1', [sermon])
    await sql('delete from reading_plans where id = $1', [plan])
  })

  test('of two people in a part, only their own place is left empty', async () => {
    const them = await someone()
    await giveParts(sql, them.id, ['drums'])
    const service = await putService(sql, { days: 12, roster: { drums: [id('joel'), true] } })
    await addPlace(sql, service, 'drums', them.id, true)
    await ok(remove('mei', them.id))
    expect(await sql(`select place, person_id, coming from worship_roster where service_id = $1 and part = 'drums' order by place`, [service.id]))
      .toEqual([{ place: 1, person_id: id('joel'), coming: true }, { place: 2, person_id: null, coming: null }])
    await sql('delete from worship_services where id = $1', [service.id])
  })

  test('their place at a camp goes to the first in line, also when others change it at that moment', async () => {
    const camp = await putEvent(sql, { places: 1 })
    const inPlace = async () => (await sql('select person_id from event_signups where event_id = $1 and waiting_since is null', [camp])).map((s) => s.person_id)
    const them = await someone()
    for (const person of [them.id, id('joel'), id('hannah')]) await putSignup(sql, camp, person)
    expect(await inPlace()).toEqual([them.id])
    await ok(remove('mei', them.id))
    expect(await inPlace()).toEqual([id('joel')])
    // Signing up on their own phone while they are being removed: both go through or are refused, and neither gets stuck.
    for (const first of [true, false]) {
      const late = await someone()
      const both = [() => late.client.from('event_signups').insert({ event_id: camp }), () => remove('mei', late.id)]
      const all = await together(sql, world.db, camp, ...(first ? both : both.reverse()))
      expect(all.map((r) => r.error?.code)).not.toContain('40P01')
      expect((first ? all[1] : all[0]).error).toBeNull()
      expect(await exists(late.id)).toBe(0)
    }
    expect(await inPlace()).toEqual([id('joel')])
    await sql('delete from events where id = $1', [camp])
  })

  test('a camp leader who is adding photos or making a link at that moment', async () => {
    const camp = await putEvent(sql, { days: -1 }), next = await putEvent(sql)
    await sql(`update person_details set birth_year = extract(year from now())::int - 15 where person_id = $1`, [id('olive')])
    await putSignup(sql, camp, id('olive'), { parent_answer: true }); await putSignup(sql, next, id('olive'))
    const does = {
      photo: [camp, (c) => c.rpc('add_camp_photo', { p_event: camp, p_photo: crypto.randomUUID() })],
      'photo link': [camp, (c) => c.rpc('create_photo_link', { p_event: camp, p_person: id('olive') })],
      link: [next, (c) => c.rpc('create_event_link', { p_event: next, p_person: id('olive') })],
    }
    for (const [what, [event, act]] of Object.entries(does)) for (const first of [true, false]) {
      const leader = await someone({ level: 'leader' })
      await ok(as('gabriel').rpc('give_leader_area', { p_person: leader.id, p_area: 'camp', p_cell: null }))
      const both = [() => act(leader.client), () => remove('gabriel', leader.id)]
      const all = await together(sql, world.db, event, ...(first ? both : both.reverse()))
      expect(all.map((r) => r.error?.code), what).not.toContain('40P01')
      expect(await exists(leader.id), what).toBe(0)
    }
    await sql('update person_details set birth_year = 2000 where person_id = $1', [id('olive')])
    await sql('delete from events where id = any($1)', [[camp, next]])
  }, 30000)

  test('their place on a roster is left empty, and nobody is still asked to take it', async () => {
    const them = await someone()
    await giveParts(sql, them.id, ['drums'])
    await giveParts(sql, id('olive'), ['drums'])
    const service = await putService(sql, { days: 12, roster: { drums: [them.id, false] } })
    await ok(them.client.rpc('ask_to_swap', { p_service: service.id, p_part: 'drums', p_person: id('olive') }))
    await ok(remove('mei', them.id))
    expect(await sql(`select person_id, coming from worship_roster where service_id = $1 and part = 'drums'`, [service.id])).toEqual([{ person_id: null, coming: null }])
    expect(await sql('select 1 from private.worship_swaps where service_id = $1', [service.id])).toEqual([])
    await expectRefused(as('olive').rpc('answer_swap', { p_service: service.id, p_part: 'drums', p_yes: true }))
    await sql('delete from worship_services where id = $1', [service.id])
    await sql(`delete from worship_parts where person_id = $1 and part = 'drums'`, [id('olive')])
  })
})

describe('afterwards', () => {
  test('a phone still signed in sees and does nothing, and they cannot sign in or join again with a code they knew', async () => {
    const them = await someone({ cell: Cedar })
    expect(await ok(them.client.from('cells').select())).toHaveLength(1)
    await ok(remove('mei', them.id))
    for (const table of ['profiles', 'person_details', 'cells', 'cell_meetings', 'activity_log', 'prayer_requests']) expect((await them.client.from(table).select()).data ?? [], table).toEqual([])
    await expectRefused(them.client.rpc('change_my_name', { p_name: 'Back' }))
    await expectRefused(joinWith(them.client, them.args))
    expect((await them.client.storage.from('photos').upload(`${them.id}/${crypto.randomUUID()}.jpg`, new Blob(['x'], { type: 'image/jpeg' }), { contentType: 'image/jpeg' })).error).not.toBeNull()
    const again = createClient(world.url, world.key, { auth: { persistSession: false } })
    expect((await again.auth.signInWithPassword({ email: them.email, password: world.password })).error.code).toBe('invalid_credentials')
    await ok(again.auth.signUp({ email: them.email, password: world.password }))
    expect(await ok(joinWith(again, them.args))).toBe('bad_code')
    // With a new code they come back as someone new.
    const [{ code }] = await sql('select private.make_code($1, 1, 30) as code', [Cedar])
    expect(await ok(joinWith(again, { ...them.args, p_code: code }))).toBe('joined')
    const { data: { user } } = await again.auth.getUser()
    expect(user.id).not.toBe(them.id)
    await ok(remove('gabriel', user.id))
  })
  test('removing a developer stops every code', async () => {
    const them = await someone({ level: 'developer' })
    await ok(as('gabriel').rpc('create_invite_code', { p_cell: Cedar }))
    await ok(remove('gabriel', them.id))
    expect(await sql('select code from invite_codes where stopped_at is null and expires_at > now() and uses < max_uses')).toEqual([])
  })
  test('only developers can read who was removed', async () => {
    const seen = async (who) => (await rows(who, 'activity_log')).filter((l) => l.action === 'person_removed').length
    for (const who of ['nobody', 'stranger', 'joel', 'rachel', 'esther']) expect(await seen(who), who).toBe(0)
    expect((await ok(as('mei').from('activity_log').select().eq('action', 'person_removed'))).length).toBeGreaterThan(5)
  })
})
