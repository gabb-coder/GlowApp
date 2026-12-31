import { inject, expect } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'

export const world = inject('world')
const { url, key } = world

// A client that is signed in as this person. as('nobody') is not signed in at all.
const clients = {}
export function as(name) {
  const token = name === 'nobody' ? null : world.people[name].token
  return (clients[name] ??= createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(token && { global: { headers: { Authorization: `Bearer ${token}` } } }),
  }))
}
export const id = (name) => world.people[name].id

// What this person gets back from a table. A refusal counts as nothing.
export async function rows(name, table, columns = '*') {
  const { data, error } = await as(name).from(table).select(columns)
  if (error && error.code !== '42501') throw new Error(`${table}: ${error.message}`)
  return data ?? []
}

export async function expectRefused(call) {
  const { data, error } = await call
  expect(error, `should be refused, got ${JSON.stringify(data)}`).not.toBeNull()
  expect(error.code).toBe('42501')
}

export async function ok(call) {
  const { data, error } = await call
  expect(error).toBeNull()
  return data
}

// The database itself, to check what is really stored.
const pool = new pg.Pool({ connectionString: world.db, max: 2 })
export const sql = async (text, args) => (await pool.query(text, args)).rows

// The same person in the database itself, without a filter. The app's own way in always filters, so there a rule about
// seeing hides that one about changing is missing.
export const inside = (name, text) => pool.query(`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', '{"sub":"${id(name)}"}', true); ${text}`)
