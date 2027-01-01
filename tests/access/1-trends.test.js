// Attendance trends: totals for a cell's own leader, the youth pastor and developers, and never a name.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { putWeeks } from './weeks.js'

const { Lantern, Cedar } = world.cells
const NEEDED = ['attendance_trends', 'attendance_and_follow_up', 'cell_groups']
const switched = (on, keys = NEEDED) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, [keys].flat()])
const trends = async (who) => {
  const { data, error } = await as(who).rpc('attendance_trends')
  if (error && error.code !== '42501') throw new Error(error.message)
  return data ?? []
}
const names = async (who) => (await trends(who)).map((c) => c.name)
const lantern = async (who = 'rachel') => (await trends(who)).find((c) => c.cell_id === Lantern)
const pastor = (who, on) => ok(as('gabriel').rpc(on ? 'give_leader_area' : 'take_leader_area', { p_person: id(who), p_area: 'pastor', p_cell: null }))

const old = (await sql('select id from cell_meetings')).map((m) => m.id)
const were = await sql('select key, is_on from feature_switches')
const made = await sql('select id, created_at from cells')
const replies = await sql('select * from meeting_replies')
const clear = () => sql('delete from cell_meetings where id <> all($1)', [old])
beforeAll(() => switched(true))
beforeEach(clear)
afterAll(async () => {
  await clear()
  for (const c of made) await sql('update cells set created_at = $2 where id = $1', [c.id, c.created_at])
  for (const { key, is_on } of were) await switched(is_on, key)
  // Moving cell cleared these.
  for (const r of replies) await sql('insert into meeting_replies (meeting_id, person_id, answer) values ($1, $2, $3) on conflict do nothing', [r.meeting_id, r.person_id, r.answer])
})

describe('who sees them', () => {
  test("a leader sees their own cell only, and developers every cell", async () => {
    await putWeeks(sql, Lantern, { [id('joel')]: '10' }, 1)
    await putWeeks(sql, Cedar, { [id('olive')]: '10' }, 1)
    expect(await names('rachel')).toEqual(['Lantern'])
    expect((await lantern()).meetings).toHaveLength(2)
    expect(await names('daniel')).toEqual(['Cedar'])
    for (const who of ['gabriel', 'mei']) expect(await names(who)).toEqual(['Cedar', 'Lantern'])
    await expectRefused(as('nobody').rpc('attendance_trends'))
    for (const who of ['stranger', 'sam', 'pat', 'joel', 'olive', 'esther']) expect(await trends(who), who).toEqual([])
  })
  test('the youth pastor sees every cell, until that is taken away', async () => {
    await pastor('esther', true)
    expect(await names('esther')).toEqual(['Cedar', 'Lantern'])
    await pastor('esther', false)
    expect(await names('esther')).toEqual([])
  })
  test('with any of the three switches off, only developers do', async () => {
    await pastor('esther', true)
    try {
      for (const key of NEEDED) {
        await switched(false, key)
        for (const who of ['rachel', 'esther']) expect(await trends(who), `${who} ${key}`).toEqual([])
        expect(await names('gabriel')).toEqual(['Cedar', 'Lantern'])
        await switched(true, key)
      }
    } finally {
      await switched(true)
      await pastor('esther', false)
    }
  })
  test('no name or person is in the answer, visitors included', async () => {
    const [meeting] = await putWeeks(sql, Lantern, { [id('joel')]: '1', [id('hannah')]: '0' }, 1)
    await sql(`update attendance_lists set visitors = '{Kim,Ben}' where meeting_id = $1`, [meeting])
    const [cell] = await trends('rachel')
    expect(Object.keys(cell).sort()).toEqual(['cell_id', 'joined', 'meetings', 'name', 'name_zh'])
    expect(cell.meetings.map((m) => Object.keys(m).sort())).toEqual([['day', 'here', 'total', 'visitors']])
    for (const j of cell.joined) expect(Object.keys(j).sort()).toEqual(['month', 'people'])
    for (const word of ['Kim', 'Ben', ...Object.values(world.people).map((p) => p.id), 'joel', 'hannah']) expect(JSON.stringify(cell), word).not.toContain(word)
  })
})

describe('what they count', () => {
  test('who came, who was on the list and visitors, the oldest first', async () => {
    const [first] = await putWeeks(sql, Lantern, { [id('joel')]: '11', [id('hannah')]: '01', [id('rachel')]: '-1' }, 1)
    await sql(`update attendance_lists set visitors = '{Kim}' where meeting_id = $1`, [first])
    const days = (await sql('select private.today() - 8 as a, private.today() - 1 as b')).map((d) => [d.a, d.b].map((x) => new Date(x.getTime() - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)))[0]
    expect((await lantern()).meetings).toEqual([{ day: days[0], here: 1, total: 2, visitors: 1 }, { day: days[1], here: 3, total: 3, visitors: 0 }])
  })
  test('nothing without attendance, cancelled, or older than 26 weeks', async () => {
    const [cancelled] = await putWeeks(sql, Lantern, { [id('joel')]: '1' }, 3)
    await sql('update cell_meetings set cancelled_at = now() where id = $1', [cancelled])
    await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, now() - interval '5 days')`, [Lantern])
    await putWeeks(sql, Lantern, { [id('joel')]: '1' }, 184)
    expect((await lantern()).meetings).toEqual([])
    await putWeeks(sql, Lantern, { [id('joel')]: '1' }, 181)
    expect((await lantern()).meetings).toHaveLength(1)
  })
  test('people who came into the cell, with a code or moved in, once each', async () => {
    // Joel, Hannah, Rachel and Pat used the code, and Gabriel was moved in. Tests before this one may have moved others.
    const [month] = (await lantern()).joined
    expect(month.people).toBeGreaterThanOrEqual(5)
    expect(month.month).toMatch(/^\d{4}-\d\d-01$/)
    const [{ id: fresh }] = await sql(`insert into cells (name) values ('Birch') returning id`)
    const joined = async () => (await trends('gabriel')).find((c) => c.cell_id === fresh).joined.map((j) => j.people)
    const move = (who, cell) => ok(as('gabriel').rpc('move_to_cell', { p_person: id(who), p_cell: cell }))
    try {
      expect(await joined()).toEqual([0])
      for (let i = 0; i < 2; i++) {
        await move('olive', fresh)
        await move('olive', Cedar)
      }
      expect(await joined()).toEqual([1])
      // Someone who has been removed since is only in the log.
      await sql(`insert into activity_log (action, person_id, cell_id) values ('joined', gen_random_uuid(), $1)`, [fresh])
      expect(await joined()).toEqual([1])
    } finally {
      await sql('update profiles set cell_id = case when id = $2 then $3::uuid else $4::uuid end where cell_id = $1', [fresh, id('olive'), Cedar, Lantern])
      await sql('delete from cells where id = $1', [fresh])
    }
  })
  test('someone who came in more than once counts once over the six months, in the first of them', async () => {
    const [{ id: fresh }] = await sql(`insert into cells (name, created_at) values ('Aspen', now() - interval '2 years') returning id`)
    const came = (who, months) => sql(`insert into activity_log (action, person_id, cell_id, at)
      values ('moved_cell', $1, $2, (date_trunc('month', private.today()::timestamp) - make_interval(months => $3)) at time zone 'Asia/Kuala_Lumpur')`, [id(who), fresh, months])
    try {
      for (const months of [0, 2, 3]) await came('ivy', months)
      // The first moment of the first month counts. What came before it does not, and does not hide a later one.
      await came('olive', 5)
      await came('esther', 6)
      await came('esther', 1)
      await came('daniel', 7)
      const { joined } = (await trends('gabriel')).find((c) => c.cell_id === fresh)
      expect(joined.map((j) => j.people)).toEqual([1, 0, 1, 0, 1, 0])
    } finally { await sql('delete from cells where id = $1', [fresh]) }
  })
  test('six months, or as many as the cell has existed', async () => {
    expect((await lantern()).joined).toHaveLength(1)
    // A cell of its own: other tests leave lines in the log from some days ago, which can be last month.
    const [{ id: fresh }] = await sql(`insert into cells (name, created_at) values ('Elm', now() - interval '2 years') returning id`)
    try {
      const { joined } = (await trends('gabriel')).find((c) => c.cell_id === fresh)
      expect(joined.map((j) => j.people)).toEqual([0, 0, 0, 0, 0, 0])
      expect(joined.map((j) => j.month)).toEqual([...joined.map((j) => j.month)].sort())
    } finally { await sql('delete from cells where id = $1', [fresh]) }
  })
})
