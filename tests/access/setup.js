// Fills a fresh local Supabase with people, each signed in for real with an emailed code.
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'

const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const MAIL = 'http://127.0.0.1:54324'
const YEAR = new Date().getFullYear()

async function signIn(url, key, email) {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const sent = await client.auth.signInWithOtp({ email })
  if (sent.error) throw sent.error
  for (let i = 0; i < 50; i++) {
    const found = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()
    if (found.messages?.length) {
      const mail = await (await fetch(`${MAIL}/api/v1/message/${found.messages[0].ID}`)).json()
      const token = mail.Text.match(/\b\d{8}\b/)[0]
      const { data, error } = await client.auth.verifyOtp({ email, token, type: 'email' })
      if (error) throw error
      return { client, id: data.user.id, token: data.session.access_token, session: data.session }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`No email arrived for ${email}`)
}

export default async function setup({ provide }) {
  execFileSync('npx', ['supabase', 'db', 'reset'], { stdio: 'pipe' })
  await fetch(`${MAIL}/api/v1/messages`, { method: 'DELETE' })
  const status = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }))
  const url = status.API_URL
  const key = status.PUBLISHABLE_KEY ?? status.ANON_KEY

  // Someone plants a password on this email before its owner ever signs in.
  const planted = createClient(url, key, { auth: { persistSession: false } })
  await planted.auth.signUp({ email: 'planted@example.com', password: 'attacker-pass-1' })
  await new Promise((r) => setTimeout(r, 1100)) // one email a second for each address
  await fetch(`${MAIL}/api/v1/messages`, { method: 'DELETE' })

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
    gabriel: ['Lantern', 1990], mei: ['Cedar', 1990], // developers
    rachel: ['Lantern', 1995], daniel: ['Cedar', 1995], // cell leaders
    esther: ['Cedar', 1995], // leads camp, not a cell
    joel: ['Lantern', 2000], hannah: ['Lantern', 2000], // members
    olive: ['Cedar', 2000], ivy: ['Cedar', 2000],
    pat: ['Lantern', 2000], // paused below
    sam: ['Lantern', YEAR - 15], // waiting for a parent
  }
  const people = {}
  await Promise.all([...Object.keys(joining), 'stranger', 'newcomer', 'teen', 'planted'].map(async (name) => {
    people[name] = await signIn(url, key, `${name}@example.com`)
  }))
  for (const [name, [cell, birthYear]] of Object.entries(joining)) {
    const { data, error } = await people[name].client.rpc('join_with_invite', {
      p_code: codes[cell], p_name: name, p_birth_year: birthYear, p_language: 'en',
      p_consent_version: 'test', p_parent_phone: name === 'sam' ? '012-345 6789' : null,
    })
    const want = name === 'sam' ? 'waiting_for_parent' : 'joined'
    if (error || data !== want) throw new Error(`${name} could not join: ${error?.message ?? data}`)
  }

  await db.query(`select private.appoint_first_developer('gabriel@example.com')`)
  await db.query(`select private.appoint_first_developer('mei@example.com')`)
  const dev = people.gabriel.client
  const must = async (call) => { const { data, error } = await call; if (error) throw error; return data }
  for (const [name, area, cell] of [['rachel', 'cell', 'Lantern'], ['daniel', 'cell', 'Cedar'], ['esther', 'camp', null]]) {
    await must(dev.rpc('set_level', { p_person: people[name].id, p_level: 'leader' }))
    await must(dev.rpc('give_leader_area', { p_person: people[name].id, p_area: area, p_cell: cells[cell] ?? null }))
  }
  await must(dev.rpc('set_paused', { p_person: people.pat.id, p_paused: true }))
  // Pausing Pat stopped Lantern's code, as it should. Open it again for the later tests.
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

  // A waiting developer request, so that table is never empty either.
  await must(dev.rpc('request_developer', { p_person: people.esther.id }))
  await db.end()

  provide('world', {
    url, key, db: DB, cells, codes, meetings,
    people: Object.fromEntries(Object.entries(people).map(([n, p]) => [n, { id: p.id, token: p.token, session: p.session }])),
  })
}
