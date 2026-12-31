import pg from 'pg'
import { expect } from 'vitest'

// Puts an event straight into the database. days: how far ahead it starts.
export async function putEvent(sql, { days = 30, length = 3, open = true, cancelled = false, ...more } = {}) {
  const row = {
    is_camp: true, title: 'Glow Generation 2027', title_zh: '青年营 2027', venue: 'Fraser Hill', bring: 'Bible\nTorch', bring_zh: '圣经\n手电筒',
    needs_parent: true, fee_sen: 18000, pay_to: 'Example Bank 1234 5678', receipts_on: 0, contact_name: 'Esther', contact_phone: '012-777 1234', signup_until: 5, ...more,
  }
  // On the minute, as the form saves it.
  const at = (n) => new Date(Math.floor((Date.now() + n * 864e5) / 6e4) * 6e4).toISOString()
  Object.assign(row, { starts_at: at(days), ends_at: at(days + length), signup_until: row.signup_until === null ? null : at(Math.min(row.signup_until, days)) })
  if (open) row.opened_at = at(-1)
  if (cancelled) row.cancelled_at = at(-.5)
  const keys = Object.keys(row)
  return (await sql(`insert into events (${keys}) values (${keys.map((_, i) => `$${i + 1}`)}) returning id`, Object.values(row)))[0].id
}
export const putSignup = (sql, event, person, more = {}) => {
  const row = { event_id: event, person_id: person, ...more }
  if (row.paid_at) row.paid_sen ??= 18000
  if (row.parent_answer !== undefined) Object.assign(row, { parent_name: 'Mrs Tan', parent_answered_at: new Date().toISOString() })
  const keys = Object.keys(row)
  return sql(`insert into event_signups (${keys}) values (${keys.map((_, i) => `$${i + 1}`)})`, Object.values(row))
}
export const putMedical = (sql, event, person, conditions = 'Asthma') => sql(`insert into camp_medical (event_id, person_id, nothing, conditions, medicines, contact_name, contact_relation, contact_phone)
  values ($1, $2, $3, $4, '', 'Mrs Tan', 'Mother', '+60125556666')`, [event, person, !conditions, conditions])
// Holds the event until each change is waiting for something, then lets them all go: like people tapping at the same moment.
export async function together(sql, db, event, ...changes) {
  const hold = new pg.Client(db)
  await hold.connect()
  try {
    await hold.query('begin')
    await hold.query('select 1 from events where id = $1 for no key update', [event])
    const calls = []
    for (const change of changes) {
      calls.push(change().then((r) => r))
      await expect.poll(async () => (await sql('select 1 from pg_locks where not granted')).length).toBe(calls.length)
    }
    await hold.query('commit')
    return await Promise.all(calls)
  } finally { await hold.end() }
}
// Someone under 18 whose parent has already let them join.
export async function makeTeen(sql, person) {
  await sql(`update person_details set birth_year = extract(year from now())::int - 15 where person_id = $1`, [person])
  await sql(`insert into parent_approvals (person_id, parent_phone, answer, parent_name, answered_at) values ($1, '+60129990000', 'approved', 'Mrs Tan', now()) on conflict do nothing`, [person])
}
export async function makeAdult(sql, person) {
  await sql('update person_details set birth_year = 2000 where person_id = $1', [person])
  await sql('delete from parent_approvals where person_id = $1', [person])
}
