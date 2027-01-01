// Fills a fresh local Supabase with people, each signed up for real with an email and password.
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'
import { joinWith } from './guess.js'
import { putQuiz } from './mark2.js'
import { putWeeks } from './weeks.js'
import { putPrayer } from './prayers.js'
import { putNews, putPlan, putRead, putSermon } from './news.js'
import { putEvent, putMedical, putSignup } from './events.js'

const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const YEAR = new Date().getFullYear()

// Everyone signs up through the public door, as they would in the app.
export const PASSWORD = 'their-own-pass-1'
async function signUp(url, key, email) {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.auth.signUp({ email, password: PASSWORD })
  if (error) throw error
  return { client, id: data.user.id, token: data.session.access_token, session: data.session }
}

export default async function setup({ provide }) {
  execFileSync('npx', ['supabase', 'db', 'reset'], { stdio: 'pipe' })
  const status = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }))
  const url = status.API_URL
  const key = status.PUBLISHABLE_KEY ?? status.ANON_KEY

  const db = new pg.Client(DB)
  await db.connect()
  const one = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0]

  const cells = {}
  const codes = {}
  for (const name of ['Lantern', 'Cedar']) {
    cells[name] = await one(
      `insert into cells (name, place, whatsapp_url) values ($1, $2, 'https://chat.whatsapp.com/' || $1) returning id`,
      [name, `${name} house`])
    codes[name] = await one(`select private.make_code($1, 50, 30)`, [cells[name]])
  }

  // key: [cell whose code they used, birth year]
  const joining = {
    gabriel: ['Lantern', 1990], // the owner
    mei: ['Cedar', 1990], // a developer the owner made
    rachel: ['Lantern', 1995], daniel: ['Cedar', 1995], // cell leaders
    esther: ['Cedar', 1995], // leads camp, the quizzes and worship, not a cell
    joel: ['Lantern', 2000], hannah: ['Lantern', 2000], // members
    olive: ['Cedar', 2000], ivy: ['Cedar', 2000],
    pat: ['Lantern', 2000], // paused below
    sam: ['Lantern', YEAR - 15], // under 18, and paused below
  }
  const people = {}
  await Promise.all([...Object.keys(joining), 'stranger', 'newcomer', 'teen'].map(async (name) => {
    people[name] = await signUp(url, key, `${name}@example.com`)
  }))
  const ownerCode = await one('select private.make_owner_code()')
  for (const [name, [cell, birthYear]] of Object.entries(joining)) {
    const { data, error } = await joinWith(people[name].client, {
      p_code: name === 'gabriel' ? ownerCode : codes[cell], p_name: name, p_birth_year: birthYear, p_language: 'en',
      p_consent_version: 'test',
    })
    if (error || data !== 'joined') throw new Error(`${name} could not join: ${error?.message ?? data}`)
  }

  const dev = people.gabriel.client
  const must = async (call) => { const { data, error } = await call; if (error) throw error; return data }
  await must(dev.rpc('move_to_cell', { p_person: people.gabriel.id, p_cell: cells.Lantern }))
  await must(dev.rpc('set_level', { p_person: people.mei.id, p_level: 'developer' }))
  for (const [name, area, cell] of [['rachel', 'cell', 'Lantern'], ['daniel', 'cell', 'Cedar'], ['esther', 'camp', null], ['esther', 'quizzes', null], ['esther', 'worship', null]]) {
    await must(dev.rpc('set_level', { p_person: people[name].id, p_level: 'leader' }))
    await must(dev.rpc('give_leader_area', { p_person: people[name].id, p_area: area, p_cell: cells[cell] ?? null }))
  }
  for (const name of ['pat', 'sam']) await must(dev.rpc('set_paused', { p_person: people[name].id, p_paused: true }))
  // Pausing them stopped Lantern's code, as it should. Open it again for the later tests.
  await db.query(`update invite_codes set stopped_at = null`)

  const meetings = {}
  for (const cell of ['Lantern', 'Cedar']) {
    const leader = people[cell === 'Lantern' ? 'rachel' : 'daniel'].client
    const add = async (days, more = {}) => (await must(leader.from('cell_meetings').insert({
      cell_id: cells[cell], starts_at: new Date(Date.now() + days * 864e5).toISOString(), passage: 'Mark 2:1-12', ...more,
    }).select('id').single())).id
    meetings[cell] = await add(3)
    meetings[`${cell}Past`] = await add(-4)
    meetings[`${cell}Cancelled`] = await add(10)
    await must(leader.from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('id', meetings[`${cell}Cancelled`]))
    await must(leader.from('study_questions').insert({ meeting_id: meetings[cell], position: 1, question: 'What did the four friends risk?' }))
  }
  await must(people.joel.client.from('meeting_replies').insert({ meeting_id: meetings.Lantern, answer: 'coming' }))
  await must(people.hannah.client.from('meeting_replies').insert({ meeting_id: meetings.Lantern, answer: 'not_this_week' }))
  await must(people.olive.client.from('meeting_replies').insert({ meeting_id: meetings.Cedar, answer: 'coming' }))
  await must(people.ivy.client.from('meeting_replies').insert({ meeting_id: meetings.Cedar, answer: 'not_this_week' }))

  // Days on which people read the verse. Only today can be marked in the app, so earlier ones are put in here.
  for (const name of ['gabriel', 'mei', 'rachel', 'joel', 'hannah', 'pat', 'sam']) {
    await db.query(`insert into verse_reads (person_id, read_on) select $1, private.today() - ago from unnest($2::int[]) as ago`,
      [people[name].id, name === 'joel' ? [1, 2, 3, 5] : [1]])
  }

  for (const name of ['gabriel', 'joel', 'pat', 'sam']) await db.query(`insert into verse_keeps (person_id, verse) values ($1, 'PSA 90:12')`, [people[name].id])

  // A quiz that is open, with one answer.
  const quiz = await putQuiz(async (text, args) => (await db.query(text, args)).rows)
  await must(dev.from('quiz_answers').insert({ question_id: quiz.questions[0], picked: 1 }))

  // A service whose roster is sent, with a song, and a day someone is away.
  const service = await must(dev.from('worship_services').insert({ starts_at: new Date(Date.now() + 40 * 864e5).toISOString() }).select('id').single())
  await must(dev.rpc('set_worship_parts', { p_person: people.gabriel.id, p_parts: ['leader'] }))
  await must(dev.rpc('save_roster', { p_service: service.id, p_changes: { leader: people.gabriel.id }, p_send: true }))
  await must(dev.rpc('save_songs', { p_service: service.id, p_before: [], p_songs: [{ title: 'Amazing Grace', title_zh: '奇异恩典', song_key: 'G', chords: null }] }))
  await db.query(`insert into worship_away (person_id, day) select $1, private.today() + 40`, [people.pat.id])

  // An event over long ago, so it changes nothing on any screen, with one person who went.
  const query = async (text, args) => (await db.query(text, args)).rows
  await putSignup(query, await putEvent(query, { title: 'Last camp', days: -400, signup_until: -410 }), people.gabriel.id)
  // One that ended this week, with medical details and a photo, which only stay readable for a while.
  const lastWeek = await putEvent(query, { title: 'Camp last week', days: -5, signup_until: -6 })
  await putSignup(query, lastWeek, people.gabriel.id)
  await putMedical(query, lastWeek, people.gabriel.id)
  await query('insert into camp_photos (id, event_id, added_by) values (gen_random_uuid(), $1, $2)', [lastWeek, people.gabriel.id])

  // Attendance long enough ago to count for nothing, and a note about it.
  await putWeeks(query, cells.Lantern, { [people.gabriel.id]: '1' }, 200)
  await query('insert into follow_up_notes (person_id, written_by, note) values ($1, $2, $3)', [people.ivy.id, people.gabriel.id, 'An old note'])

  // Prayer requests long off the wall, and someone who prayed.
  await query('insert into prayer_updates (request_id, words) values ($1, $2)', [await putPrayer(query, people.gabriel.id, cells.Lantern, { daysAgo: 200 }), 'Old news'])
  await query('insert into prayers (request_id, person_id) values ($1, $2)', [await putPrayer(query, people.mei.id, cells.Cedar, { daysAgo: 200 }), people.gabriel.id])

  // A birthday far enough ahead to show on no screen.
  await query(`insert into birthdays (person_id, month, day) select $1, extract(month from d), extract(day from d) from (select private.today() + 170 as d) x`, [people.gabriel.id])
  // An announcement and a reading plan over long ago, and a draft sermon with a note.
  await putNews(query, people.gabriel.id, cells.Lantern, { title: 'Old news', days: -200, ago: 210 })
  await query('insert into sermon_notes (person_id, sermon_id, body) values ($1, $2, $3)', [people.gabriel.id, await putSermon(query, { title: 'An old draft', ago: 400, published: false }), 'An old note'])
  await putRead(query, await putPlan(query, cells.Lantern, { ago: 200, title: 'An old plan' }), 1, people.gabriel.id)

  // A password link, so that hidden table is never empty.
  await must(dev.rpc('create_password_link', { p_person: people.ivy.id }))
  await db.end()

  provide('world', {
    url, key, serverKey: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY, db: DB, cells, codes, meetings, ownerCode, password: PASSWORD,
    people: Object.fromEntries(Object.entries(people).map(([n, p]) => [n, { id: p.id, token: p.token, session: p.session }])),
  })
}
