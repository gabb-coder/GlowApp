// Who can read what. Each rule checks that the right person sees the row,
// so "gets nothing back" can never pass just because a table is empty.
import { describe, expect, test } from 'vitest'
import { as, expectRefused, id, rows, sql, world } from './world.js'

const TABLES = ['profiles', 'person_details', 'leader_areas', 'parent_approvals', 'invite_codes', 'owner',
  'cells', 'cell_meetings', 'study_questions', 'meeting_replies', 'feature_switches', 'activity_log', 'verse_reads',
  'quizzes', 'quiz_questions', 'quiz_keys', 'quiz_answers',
  'worship_services', 'worship_parts', 'worship_away', 'worship_roster', 'worship_songs',
  'events', 'event_signups', 'attendance_lists', 'attendance', 'follow_up_notes', 'prayer_requests', 'prayers', 'birthdays']
// The rest of these two cannot be read at all, by anyone.
const COLUMNS = { prayer_requests: 'id', prayers: 'request_id' }
  'events', 'event_signups', 'attendance_lists', 'attendance', 'follow_up_notes', 'prayer_requests', 'prayers',
  'announcements', 'sermons', 'sermon_notes', 'reading_plans', 'reading_plan_days', 'plan_reads']
// The rest of these cannot be read at all, by anyone.
const COLUMNS = { prayer_requests: 'id', prayers: 'request_id', announcements: 'id' }
  'events', 'event_signups', 'camp_medical', 'camp_photos', 'attendance_lists', 'attendance', 'follow_up_notes', 'prayer_requests', 'prayers']
// The rest of these cannot be read at all, by anyone.
const COLUMNS = { prayer_requests: 'id', prayers: 'request_id', camp_photos: 'id' }

test('every table is covered here', async () => {
  const all = await sql(`select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid = relnamespace
    where nspname = 'public' and relkind in ('r', 'p', 'v', 'm')`)
  expect(all.map((t) => t.relname).sort()).toEqual([...TABLES].sort())
  expect(all.every((t) => t.relrowsecurity)).toBe(true)
})

describe.each(TABLES)('%s', (table) => {
  test('nobody can read the hidden columns, which show what was saved together', async () => {
    for (const who of ['joel', 'gabriel', 'nobody']) for (const column of ['xmin', 'xmax', 'cmin', 'cmax', 'ctid', 'tableoid']) {
      expect((await as(who).from(table).select(column)).error?.code, `${who} ${column}`).toBe('42501')
      // Nor guess at them.
      if (column === 'xmax') expect((await as(who).from(table).select(COLUMNS[table] ?? '*').eq(column, 0)).error?.code, `${who} by ${column}`).toBe('42501')
    }
  })
  test('a developer sees rows', async () => expect(await rows('gabriel', table, COLUMNS[table])).not.toEqual([]))
  test('someone not signed in gets nothing', async () => expect(await rows('nobody', table, COLUMNS[table])).toEqual([]))
  test('someone who signed in without an invite code gets nothing', async () =>
    expect(await rows('stranger', table, COLUMNS[table])).toEqual([]))
  // These two see only their own name, so the app can tell them why they are locked out.
  test('an under-18 waiting for a parent gets nothing', async () =>
    expect((await rows('sam', table, COLUMNS[table])).filter((r) => r.id !== id('sam'))).toEqual([]))
  test('a paused person gets nothing', async () =>
    expect((await rows('pat', table, COLUMNS[table])).filter((r) => r.id !== id('pat'))).toEqual([]))
})

describe('people', () => {
  const names = async (who) => (await rows(who, 'profiles')).map((p) => p.name).sort()
  test('a member sees active people in their cell, not waiting or paused ones, not other cells', async () =>
    expect(await names('joel')).toEqual(['gabriel', 'hannah', 'joel', 'rachel']))
  test('a cell leader sees everyone in their cell, and nobody in another', async () =>
    expect(await names('rachel')).toEqual(['gabriel', 'hannah', 'joel', 'pat', 'rachel', 'sam']))
  test('a leader of something else sees only what a member sees', async () =>
    expect(await names('esther')).toEqual(['daniel', 'esther', 'ivy', 'mei', 'olive']))
  test('emails and birth years: members and leaders see only their own', async () => {
    for (const who of ['joel', 'rachel', 'esther']) {
      expect((await rows(who, 'person_details')).map((d) => d.person_id)).toEqual([id(who)])
    }
  })
  test('leader areas: people see only their own', async () => {
    expect((await rows('rachel', 'leader_areas')).map((a) => a.person_id)).toEqual([id('rachel')])
    expect(await rows('joel', 'leader_areas')).toEqual([])
  })
})

describe('joining', () => {
  test("a parent's phone is seen by that cell's leader, not by members or other leaders", async () => {
    expect((await rows('rachel', 'parent_approvals')).map((a) => a.parent_phone)).toEqual(['+60123456789'])
    for (const who of ['joel', 'daniel', 'esther']) expect(await rows(who, 'parent_approvals')).toEqual([])
  })
  test('invite codes are seen by that cell\'s leader, not by members or other leaders', async () => {
    expect((await rows('rachel', 'invite_codes')).map((c) => c.code)).toEqual([world.codes.Lantern])
    expect((await rows('daniel', 'invite_codes')).map((c) => c.code)).toEqual([world.codes.Cedar])
    for (const who of ['joel', 'esther']) expect(await rows(who, 'invite_codes')).toEqual([])
  })
  test('who the owner is and the activity log are closed to members and leaders', async () => {
    for (const who of ['joel', 'rachel', 'esther']) {
      expect(await rows(who, 'owner')).toEqual([])
      expect(await rows(who, 'activity_log')).toEqual([])
    }
  })
})

describe('cells', () => {
  test('members and leaders see only their own cell, its meetings and questions', async () => {
    for (const [who, cell] of [['joel', 'Lantern'], ['rachel', 'Lantern'], ['olive', 'Cedar'], ['daniel', 'Cedar'], ['esther', 'Cedar']]) {
      expect((await rows(who, 'cells')).map((c) => c.name)).toEqual([cell])
      expect(new Set((await rows(who, 'cell_meetings')).map((m) => m.cell_id))).toEqual(new Set([world.cells[cell]]))
      expect((await rows(who, 'study_questions')).map((q) => q.meeting_id)).toEqual([world.meetings[cell]])
    }
  })
  const replies = async (who) => (await rows(who, 'meeting_replies')).map((r) => r.person_id).sort()
  test('members see who is coming, but not who said "not this week"', async () => {
    expect(await replies('joel')).toEqual([id('joel')])
    expect(await replies('hannah')).toEqual([id('joel'), id('hannah')].sort())
  })
  test("a cell leader sees both answers, and another cell's leader sees neither", async () => {
    expect(await replies('rachel')).toEqual([id('joel'), id('hannah')].sort())
    expect(await replies('daniel')).toEqual([id('olive'), id('ivy')].sort())
    // Esther is in Cedar and leads camp, which does not make her Cedar's leader.
    expect(await replies('esther')).toEqual([id('olive')])
  })
})

describe('outside the tables', () => {
  test('the hidden tables cannot be reached through the API', async () => {
    for (const table of ['parent_links', 'password_links', 'guesses', 'worship_swaps', 'event_links', 'phones', 'notices', 'notice_choices', 'push_key', 'backups']) {
      const { error } = await as('gabriel').schema('private').from(table).select()
      expect(error).not.toBeNull()
    }
  })
  test("the database's own guess at how many rows match tells nobody anything", async () => {
    // Every column, so a new table without this rule fails here.
    const open = await sql(`select attrelid::regclass::text as tbl, attname from pg_attribute a join pg_class t on t.oid = attrelid
      where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and attnum > 0 and not attisdropped and attstattarget is distinct from 0`)
    expect(open).toEqual([])
    const read = `delete from verse_reads where read_on < '2001-01-01'`
    await sql(`insert into verse_reads (person_id, read_on) select $1, date '2000-01-01' + n from generate_series(1, 60) n`, [id('joel')])
    try {
      await sql('analyze')
      expect(await sql(`select tablename from pg_stats where schemaname = 'public'`)).toEqual([])
      for (const who of ['stranger', 'sam', 'olive']) {
        const guess = async (table, column, about) => (await as(who).from(table).select('*', { count: 'planned', head: true }).eq(column, id(about))).count
        for (const [table, column] of [['verse_reads', 'person_id'], ['activity_log', 'person_id'], ['activity_log', 'actor_id'], ['prayers', 'person_id'], ['sermon_notes', 'person_id'], ['plan_reads', 'person_id']]) {
          expect(await guess(table, column, 'joel'), `${who} ${table} ${column}`).toBe(await guess(table, column, 'hannah'))
        }
      }
    } finally {
      await sql(read)
    }
  })
  test('nobody can list the file stores, make one or use one that is not there', async () => {
    expect((await as('joel').storage.listBuckets()).data).toEqual([])
    expect((await as('joel').storage.from('any').upload('a.txt', 'hello')).error).not.toBeNull()
    expect((await as('gabriel').storage.createBucket('mine')).error).not.toBeNull()
  })
  test('only these functions can be called, and only the link ones and the clean-up without signing in', async () => {
      const callable = async (role) => (await sql(`select proname from pg_proc p join pg_namespace n on n.oid = pronamespace
      where nspname = 'public' and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((f) => f.proname)
    expect(await callable('anon')).toEqual(['answer_event_link', 'answer_parent_link', 'free_unjoined_email', 'read_event_link', 'read_parent_link', 'read_password_link', 'use_password_link'])
    expect(await callable('authenticated')).toEqual(['add_camp_photo', 'answer_event_link', 'answer_parent_link', 'answer_swap', 'ask_to_swap', 'attendance_people', 'attendance_trends', 'backup_state', 'camp_contacts',
      'camp_medical_of', 'camp_medical_states', 'change_my_name', 'change_my_password', 'change_my_picture', 'change_parent_phone', 'check_payment', 'choose_notices',
      'create_event_link', 'create_invite_code', 'create_parent_link', 'create_password_link', 'delete_camp_photo', 'download_backup', 'end_reading_plan', 'event_people',
      'event_places', 'follow_up_list', 'forget_phone', 'free_unjoined_email', 'give_leader_area', 'give_place', 'join_with_invite', 'make_reading_plan', 'move_to_cell',
      'my_notices', 'my_quizzes', 'my_reading_plans', 'my_verse_days', 'news', 'note_contacts_look', 'note_guess', 'note_look', 'note_medical_look', 'open_quiz', 'parent_links',
      'prayer_wall', 'put_back_camp_photo', 'quiz_results', 'read_event_link', 'read_parent_link', 'read_password_link', 'remove_person', 'remove_photo', 'save_attendance',
      'save_camp_medical', 'save_phone', 'save_quiz_question', 'save_roster', 'save_songs', 'send_receipt', 'set_level', 'set_paused', 'set_photo_ok', 'set_worship_parts',
      'stop_invite_code', 'take_back_photo_ok', 'take_down_camp_photo', 'take_leader_area', 'test_notice', 'use_my_photo', 'use_password_link', 'who_asked', 'who_could_swap',
      'worship_people', 'worship_schedule'])
  })
  test('set-up helpers cannot be called from the app', async () => {
    await expectRefused(as('nobody').rpc('set_level', { p_person: id('joel'), p_level: 'leader' }))
    for (const who of ['nobody', 'joel', 'mei', 'gabriel']) {
      for (const db of [as(who), as(who).schema('private')]) {
        expect((await db.rpc('make_owner_code')).error).not.toBeNull()
        expect((await db.rpc('make_password_link_for', { p_email: 'gabriel@example.com' })).error).not.toBeNull()
      }
    }
  })
})
