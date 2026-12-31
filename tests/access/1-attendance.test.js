// Attendance and follow-up: only a cell's own leaders take attendance, and notes are never seen by the person they are about.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'
import { putWeeks } from './weeks.js'

const { Lantern, Cedar } = world.cells
const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads Lantern and Daniel leads Cedar. Esther is in Cedar and leads camp, the quizzes and worship.
const NOT_LANTERN = [...LOCKED_OUT, 'joel', 'olive', 'esther', 'daniel']
const switched = (on, key = 'attendance_and_follow_up') => sql('update feature_switches set is_on = $1 where key = $2', [on, key])
const area = (who, on) => ok(as('gabriel').rpc(on ? 'give_leader_area' : 'take_leader_area', { p_person: id(who), p_area: 'pastor', p_cell: null }))
const people = (who, meeting) => ok(as(who).rpc('attendance_people', { p_meeting: meeting }))
const save = (who, meeting, here = [], notHere = [], visitors = [], seen = null) => as(who).rpc('save_attendance', {
  p_meeting: meeting, p_here: here.map(id), p_not_here: notHere.map(id), p_visitors: visitors, p_seen: seen })
const marks = async (meeting) => Object.fromEntries((await sql('select name, here from attendance a join profiles p on p.id = person_id where meeting_id = $1 order by name', [meeting])).map((r) => [r.name, r.here]))
const list = async (meeting) => (await sql('select visitors, saved_by, saved_at::text from attendance_lists where meeting_id = $1', [meeting]))[0]
const followUps = async (who) => {
  const { data, error } = await as(who).rpc('follow_up_list')
  if (error && error.code !== '42501') throw new Error(error.message)
  return data ?? []
}
const names = async (who) => (await followUps(who)).map((p) => p.name)
const putNote = async (about, by, note = 'Busy with exams') => (await sql('insert into follow_up_notes (person_id, written_by, note) values ($1, $2, $3) returning id', [id(about), id(by), note]))[0].id
const seen = async (who) => (await rows(who, 'follow_up_notes')).filter((n) => !before.notes.includes(n.id)).map((n) => n.note).sort()
const putMeeting = async (cell, days, more = '') => (await sql(`insert into cell_meetings (cell_id, starts_at, cancelled_at) values ($1, now() + $2 * interval '1 day', ${more || 'null'}) returning id`, [cell, days]))[0].id
const newest = async () => (await sql('select action, actor_id, person_id, cell_id, details from activity_log order by id desc limit 1'))[0]

const before = {
  meetings: (await sql('select id from cell_meetings')).map((m) => m.id),
  notes: (await sql('select id from follow_up_notes')).map((n) => n.id),
  joined: await sql('select id, created_at from profiles'),
  replies: await sql('select * from meeting_replies'),
}
// Without the log entry, which nothing can take out again.
const move = (who, cell) => sql('update profiles set cell_id = $2 where id = $1', [id(who), cell])
const clear = async () => {
  await sql('delete from cell_meetings where id <> all($1)', [before.meetings])
  await sql('delete from follow_up_notes where id <> all($1)', [before.notes])
}
let last // Lantern's meeting yesterday, not taken yet
beforeAll(async () => {
  await switched(true)
  await sql(`update profiles set created_at = now() - interval '300 days'`)
})
beforeEach(async () => { await clear(); last = await putMeeting(Lantern, -1) })
afterAll(async () => {
  await clear()
  for (const p of before.joined) await sql('update profiles set created_at = $2 where id = $1', [p.id, p.created_at])
  // Moving cell cleared these.
  for (const r of before.replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
  await switched(false)
})

describe('taking attendance', () => {
  test("a cell's leader sees everyone with an open account, and saves who came", async () => {
    // Gabriel was moved in today, so yesterday's meeting is not his.
    expect((await people('rachel', last)).map((p) => [p.name, p.here])).toEqual([['hannah', null], ['joel', null], ['rachel', null]])
    await ok(save('rachel', last, ['rachel', 'joel'], ['hannah'], [' Kim ', '', 'Ben']))
    expect(await marks(last)).toEqual({ hannah: false, joel: true, rachel: true })
    expect((await people('rachel', last)).map((p) => p.here)).toEqual([false, true, true])
    expect(await list(last)).toMatchObject({ visitors: ['Kim', 'Ben'], saved_by: id('rachel') })
    expect(await newest()).toMatchObject({ action: 'attendance_taken', actor_id: id('rachel'), cell_id: Lantern, person_id: null })
    expect(Object.keys((await newest()).details)).toEqual(['starts_at'])
  })
  test('nobody else sees the faces, the marks or the visitors', async () => {
    await ok(save('rachel', last, ['rachel', 'joel'], ['hannah'], ['Kim']))
    for (const who of NOT_LANTERN) {
      if (who === 'nobody') await expectRefused(as(who).rpc('attendance_people', { p_meeting: last }))
      else expect(await people(who, last), who).toEqual([])
      for (const table of ['attendance_lists', 'attendance']) expect((await rows(who, table)).filter((r) => r.meeting_id === last), `${who} ${table}`).toEqual([])
    }
    for (const who of ['rachel', 'gabriel', 'mei']) expect((await rows(who, 'attendance')).filter((r) => r.meeting_id === last).length, who).toBe(3)
  })
  test('nobody else saves it, or puts rows in directly', async () => {
    for (const who of NOT_LANTERN) await expectRefused(save(who, last, ['joel']))
    for (const who of ['joel', 'rachel', 'gabriel']) {
      await expectRefused(as(who).from('attendance_lists').insert({ meeting_id: last }))
      await expectRefused(as(who).from('attendance').insert({ meeting_id: last, person_id: id('joel'), here: true }))
    }
    expect(await list(last)).toBeUndefined()
    await ok(save('gabriel', last, [], ['joel']))
    for (const who of ['joel', 'rachel', 'gabriel']) {
      await expectRefused(as(who).from('attendance').update({ here: true }).eq('meeting_id', last))
      await expectRefused(as(who).from('attendance').delete().eq('meeting_id', last))
      await expectRefused(as(who).from('attendance_lists').delete().eq('meeting_id', last))
    }
    expect(await marks(last)).toEqual({ joel: false })
  })
  test("the youth pastor follows up, but does not take a cell's attendance", async () => {
    await area('esther', true)
    await expectRefused(save('esther', last, ['joel']))
    expect(await people('esther', last)).toEqual([])
    await area('esther', false)
  })
  test('marks for anyone outside the list are left out', async () => {
    await ok(save('rachel', last, ['joel', 'olive', 'sam', 'pat', 'daniel'], ['hannah']))
    expect(await marks(last)).toEqual({ hannah: false, joel: true })
  })
  test('not before its day, and not once it is cancelled', async () => {
    const later = await putMeeting(Lantern, 2)
    const off = await putMeeting(Lantern, -2, 'now()')
    for (const meeting of [later, off]) {
      expect((await save('rachel', meeting, ['joel'])).error.code).toBe('22023')
      expect(await list(meeting)).toBeUndefined()
    }
    const today = (await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, (private.today() + time '23:59') at time zone 'Asia/Kuala_Lumpur') returning id`, [Lantern]))[0].id
    await ok(save('rachel', today, ['joel']))
  })
  test('someone whose account was not open that day is not on the list', async () => {
    const [long, short] = [await putMeeting(Cedar, -20), await putMeeting(Cedar, -10)]
    const log = (action, days) => sql(`insert into activity_log (action, person_id, at) values ($1, $2, now() - $3 * interval '1 day')`, [action, id('olive'), days])
    const listed = async (meeting) => (await people('daniel', meeting)).some((p) => p.name === 'olive')
    expect(await listed(long)).toBe(true)
    await log('parent_approved', 15)
    expect([await listed(long), await listed(short)]).toEqual([false, true])
    // Pausing later says the account was open before.
    await log('paused', 5)
    expect([await listed(long), await listed(short)]).toEqual([false, true])
    await log('paused', 12)
    await log('unpaused', 7)
    expect(await listed(short)).toBe(false)
  })
  test('someone who joined or moved in afterwards is not on the list, and someone who left still is once marked', async () => {
    const old = await putMeeting(Lantern, -10)
    await sql(`update profiles set created_at = now() - interval '5 days' where id = $1`, [id('hannah')])
    expect((await people('rachel', old)).map((p) => p.name)).toEqual(['joel', 'rachel'])
    await sql(`update profiles set created_at = now() - interval '300 days' where id = $1`, [id('hannah')])
    await ok(as('gabriel').rpc('move_to_cell', { p_person: id('olive'), p_cell: Lantern }))
    expect((await people('rachel', last)).map((p) => p.name)).not.toContain('olive')
    const today = await putMeeting(Lantern, 0)
    expect((await people('rachel', today)).map((p) => p.name)).toContain('olive')
    await ok(save('rachel', today, ['olive'], ['hannah']))
    await ok(as('gabriel').rpc('move_to_cell', { p_person: id('olive'), p_cell: Cedar }))
    expect((await people('rachel', today)).map((p) => p.name)).toContain('olive')
    await ok(save('rachel', today, [], ['olive', 'hannah'], [], (await list(today)).saved_at))
    expect(await marks(today)).toEqual({ hannah: false, olive: false })
  })
  test('someone moved out by mistake and straight back is still on earlier lists', async () => {
    const old = await putMeeting(Lantern, -10)
    const log = (from, to, days) => sql(`insert into activity_log (action, person_id, cell_id, details, at) values ('moved_cell', $1, $2, jsonb_build_object('from', $3::text), now() - $4 * interval '1 day')`, [id('gabriel'), to, from, days])
    expect((await people('rachel', old)).map((p) => p.name)).not.toContain('gabriel')
    await log(Lantern, Cedar, 5)
    await log(Cedar, Lantern, 4.9)
    expect((await people('rachel', old)).map((p) => p.name)).toContain('gabriel')
    // Not between the two moves of last week and the one today that setup made.
    expect((await people('rachel', last)).map((p) => p.name)).not.toContain('gabriel')
  })
  test('two leaders cannot undo each other, and saving again after a lost reply is fine', async () => {
    await ok(save('rachel', last, ['joel'], ['hannah']))
    await ok(save('rachel', last, ['joel'], ['hannah']))
    const lost = await save('gabriel', last, ['hannah'], ['joel'])
    expect([lost.error.code, lost.error.hint]).toEqual(['22023', 'saved'])
    expect(await marks(last)).toEqual({ hannah: false, joel: true })
    await ok(save('gabriel', last, ['hannah'], ['joel'], [], (await list(last)).saved_at))
    expect(await marks(last)).toEqual({ hannah: true, joel: false })
    expect((await newest()).action).toBe('attendance_changed')
  })
  test('an old screen of your own cannot undo what was saved since', async () => {
    await ok(save('rachel', last, ['joel'], ['hannah'], ['Kim']))
    for (const [here, not, visitors] of [[[], ['joel', 'hannah'], ['Kim']], [['joel'], ['hannah'], []], [['joel', 'hannah'], [], ['Kim']]]) {
      expect((await save('rachel', last, here, not, visitors)).error?.hint).toBe('saved')
    }
    expect(await marks(last)).toEqual({ hannah: false, joel: true })
    expect((await list(last)).visitors).toEqual(['Kim'])
  })
  test('once taken, a meeting stays on its day', async () => {
    const today = (await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, (private.today() + time '12:00') at time zone 'Asia/Kuala_Lumpur') returning id`, [Lantern]))[0].id
    const moveTo = (when) => sql(`select ((private.today() + $1::int + time '13:00') at time zone 'Asia/Kuala_Lumpur') as at`, [when]).then(([{ at }]) => as('rachel').from('cell_meetings').update({ starts_at: at }).eq('id', today).select('id'))
    await ok(moveTo(5))
    await ok(moveTo(0))
    await ok(save('rachel', today, ['joel']))
    const { error } = await moveTo(7)
    expect([error.code, error.hint]).toEqual(['22023', 'taken'])
    await sql(`update cell_meetings set starts_at = starts_at + interval '5 minutes' where id = $1`, [today])
  })
  test('visitors are a few short names', async () => {
    for (const visitors of [['x'.repeat(41)], Array(31).fill('Kim')]) expect((await save('rachel', last, [], [], visitors)).error.code).toBe('22023')
    expect((await as('rachel').rpc('save_attendance', { p_meeting: last, p_here: null, p_not_here: [], p_visitors: [], p_seen: null })).error.code).toBe('22023')
    expect(await list(last)).toBeUndefined()
  })
})

describe('who to follow up', () => {
  const lantern = (more = {}) => putWeeks(sql, Lantern, { [id('joel')]: '110000', [id('hannah')]: '111100', [id('rachel')]: '000000', [id('gabriel')]: '010101', ...more }, 2)
  test('three or more of the last six missed, the longest away first, and never yourself', async () => {
    await lantern()
    // Hannah missed two. Rachel leads the cell and missed all six, which she does not see about herself.
    expect(await names('rachel')).toEqual(['joel', 'gabriel'])
    expect(await names('gabriel')).toEqual(['rachel', 'joel'])
    const [joel] = await followUps('rachel')
    expect(joel).toMatchObject({ weeks: [true, true, false, false, false, false], cell_name: 'Lantern', notes: [] })
    expect(joel.last_came).toBe((await sql(`select (private.day_of(now() - interval '30 days'))::text d`))[0].d)
  })
  test('nobody else gets the list', async () => {
    await lantern()
    for (const who of NOT_LANTERN) expect(await names(who), who).toEqual([])
  })
  test('the youth pastor sees every cell, until the area is taken away', async () => {
    await lantern()
    await putWeeks(sql, Cedar, { [id('olive')]: '000', [id('esther')]: '000' })
    expect(await names('daniel')).toEqual(['esther', 'olive'])
    await area('esther', true)
    expect(await names('esther')).toEqual(['olive', 'rachel', 'joel', 'gabriel'])
    await area('esther', false)
    expect(await names('esther')).toEqual([])
    // Only a developer gives it, and only to a leader.
    await expectRefused(as('rachel').rpc('give_leader_area', { p_person: id('rachel'), p_area: 'pastor', p_cell: null }))
    expect((await as('gabriel').rpc('give_leader_area', { p_person: id('joel'), p_area: 'pastor', p_cell: null })).error.code).toBe('22023')
  })
  test('someone new is not counted for weeks before they came, nor are cancelled meetings or ones long ago', async () => {
    const weeks = await lantern({ [id('joel')]: '----00', [id('hannah')]: '1--100' })
    expect(await names('rachel')).toEqual(['gabriel'])
    // One more meeting, so Gabriel's first miss is no longer one of the last six.
    await putWeeks(sql, Lantern, { [id('joel')]: '0' }, 1)
    expect(await names('rachel')).toEqual(['joel'])
    expect((await followUps('rachel'))[0]).toMatchObject({ weeks: [false, false, false], last_came: null })
    await sql('update cell_meetings set cancelled_at = now() where id = $1', [weeks[5]])
    expect(await names('rachel')).toEqual(['gabriel'])
    await clear()
    await putWeeks(sql, Lantern, { [id('joel')]: '000000' }, 90)
    expect(await names('rachel')).toEqual([])
  })
  test('someone back after a long break is not listed for weeks missed before it', async () => {
    // Joel missed three, was paused for the cell's next six meetings, and has just come back.
    await putWeeks(sql, Lantern, { [id('joel')]: '000------', [id('hannah')]: '111111111' })
    expect(await names('rachel')).toEqual([])
  })
  test('someone who moves cell starts again there, and a paused person is not listed', async () => {
    await lantern()
    await move('joel', Cedar)
    expect(await names('rachel')).toEqual(['gabriel'])
    expect(await names('daniel')).toEqual([])
    await move('joel', Lantern)
    await putWeeks(sql, Lantern, { [id('pat')]: '000' }, 1)
    expect(await names('rachel')).not.toContain('pat')
  })
})

describe('notes', () => {
  const write = (who, about, more = {}) => as(who).from('follow_up_notes').insert({ person_id: id(about), note: 'Travelling until New Year', ...more })
  test("the cell's leaders, the youth pastor and developers read them, and nobody else", async () => {
    await putNote('joel', 'rachel')
    for (const who of NOT_LANTERN) expect(await seen(who), who).toEqual([])
    for (const who of ['rachel', 'gabriel', 'mei']) expect(await seen(who), who).toEqual(['Busy with exams'])
    await area('esther', true)
    expect(await seen('esther')).toEqual(['Busy with exams'])
    await area('esther', false)
  })
  test('never the person it is about, even a leader, the youth pastor or a developer', async () => {
    await putNote('rachel', 'gabriel', 'About Rachel')
    await putNote('mei', 'gabriel', 'About Mei')
    await putNote('esther', 'daniel', 'About Esther')
    await area('esther', true)
    expect(await seen('rachel')).toEqual([])
    expect(await seen('mei')).toEqual(['About Esther', 'About Rachel'])
    expect(await seen('esther')).toEqual(['About Mei', 'About Rachel'])
    await area('esther', false)
  })
  test('written only about people you follow up, in your own name', async () => {
    for (const who of [...LOCKED_OUT, 'joel', 'hannah', 'olive', 'esther', 'daniel']) await expectRefused(write(who, 'gabriel'))
    await expectRefused(write('rachel', 'rachel'))
    await expectRefused(write('rachel', 'olive'))
    await expectRefused(write('rachel', 'joel', { written_by: id('gabriel') }))
    await expectRefused(write('rachel', 'joel', { created_at: '2020-01-01' }))
    expect(await seen('mei')).toEqual([])
    await ok(write('rachel', 'joel'))
    expect(await newest()).toMatchObject({ action: 'note_added', actor_id: id('rachel'), person_id: id('joel'), details: {} })
    for (const note of ['  ', 'x'.repeat(301)]) expect((await write('rachel', 'joel', { note })).error.code).toBe('23514')
  })
  test('shown on the list with who wrote it, the latest first', async () => {
    await putWeeks(sql, Lantern, { [id('joel')]: '000' })
    await putNote('joel', 'gabriel', 'First')
    await putNote('joel', 'rachel', 'Second')
    expect((await followUps('rachel'))[0].notes.map((n) => [n.by, n.note, n.mine])).toEqual([['rachel', 'Second', true], ['gabriel', 'First', false]])
  })
  test('nobody changes one, and only its writer or a developer removes it', async () => {
    const note = await putNote('joel', 'mei')
    const remove = async (who) => (await as(who).from('follow_up_notes').delete().eq('id', note).select()).data ?? []
    await expectRefused(as('mei').from('follow_up_notes').update({ note: 'Changed' }).eq('id', note))
    for (const who of [...NOT_LANTERN, 'rachel']) expect(await remove(who), who).toEqual([])
    expect(await seen('mei')).toEqual(['Busy with exams'])
    expect((await remove('gabriel')).length).toBe(1)
    expect(await newest()).toMatchObject({ action: 'note_removed', actor_id: id('gabriel'), person_id: id('joel'), details: {} })
    const mine = await putNote('joel', 'rachel')
    expect((await as('rachel').from('follow_up_notes').delete().eq('id', mine).select()).data.length).toBe(1)
  })
  test('nobody can work out that there are notes about someone, from the log or from a count', async () => {
    await ok(write('gabriel', 'mei'))
    const logged = async (who) => (await ok(as(who).from('activity_log').select('person_id').eq('action', 'note_added').eq('person_id', id('mei')))).length
    expect([await logged('mei'), await logged('gabriel') > 0]).toEqual([0, true])
    for (let i = 0; i < 40; i++) await putNote('joel', 'rachel', `Note ${i}`)
    await sql('analyze follow_up_notes')
    const guess = async (about) => (await as('joel').from('follow_up_notes').select('id', { count: 'planned', head: true }).eq('person_id', id(about))).count
    expect(await guess('joel')).toBe(await guess('olive'))
    // Nor that a visitor of that name comes.
    await putWeeks(sql, Cedar, { [id('olive')]: '1'.repeat(40) })
    await sql(`update attendance_lists set visitors = '{Aisyah}' where meeting_id <> all($1)`, [before.meetings])
    await sql('analyze attendance_lists')
    const visits = async (name) => (await as('joel').from('attendance_lists').select('meeting_id', { count: 'planned', head: true }).contains('visitors', [name])).count
    expect(await visits('Aisyah')).toBe(await visits('Nobody'))
  })
  test("they follow the person to a new cell's leader", async () => {
    await putNote('joel', 'rachel')
    await move('joel', Cedar)
    expect(await seen('rachel')).toEqual([])
    expect(await seen('daniel')).toEqual(['Busy with exams'])
    await move('joel', Lantern)
  })
})

test('a youth pastor who is paused, or no longer a leader, sees and writes nothing', async () => {
  await area('esther', true)
  await putWeeks(sql, Lantern, { [id('joel')]: '000' })
  await putNote('joel', 'rachel')
  expect(await names('esther')).toEqual(['joel'])
  try {
    for (const change of [`status = 'paused'`, `level = 'member'`]) {
      await sql(`update profiles set ${change} where id = $1`, [id('esther')])
      expect(await names('esther'), change).toEqual([])
      expect(await seen('esther'), change).toEqual([])
      await expectRefused(as('esther').from('follow_up_notes').insert({ person_id: id('joel'), note: 'x' }))
      await sql(`update profiles set status = 'active', level = 'leader' where id = $1`, [id('esther')])
    }
    expect(await names('esther')).toEqual(['joel'])
  } finally {
    await sql(`update profiles set status = 'active', level = 'leader' where id = $1`, [id('esther')])
    await area('esther', false)
  }
})

test('switched off, or with cell groups off, it is closed to everyone but developers', async () => {
  await area('esther', true)
  await putWeeks(sql, Lantern, { [id('joel')]: '000' })
  await putNote('joel', 'rachel')
  for (const key of ['attendance_and_follow_up', 'cell_groups']) {
    await switched(false, key)
    for (const who of ['rachel', 'esther']) {
      expect(await names(who), `${who} ${key}`).toEqual([])
      expect(await seen(who)).toEqual([])
      expect(await people(who, last)).toEqual([])
      expect(await rows(who, 'attendance')).toEqual([])
      await expectRefused(save(who, last, ['joel']))
      await expectRefused(as(who).from('follow_up_notes').insert({ person_id: id('joel'), note: 'x' }))
    }
    expect(await names('gabriel')).toEqual(['joel'])
    await switched(true, key)
  }
  await area('esther', false)
})
