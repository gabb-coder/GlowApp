// What people may change about themselves. Nothing here can name another person.
import { beforeAll, describe, expect, test } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { changePassword as change, joinWith } from './guess.js'

const fresh = () => createClient(world.url, world.key, { auth: { persistSession: false, autoRefreshToken: false } })
const everyone = () => sql('select id, name, avatar, level, status, cell_id from profiles order by id')

// These tests make their own people, because the files before this one have moved, paused and approved the others.
let code
async function join(email, more = {}) {
  const client = fresh()
  const { user } = await ok(client.auth.signUp({ email, password: world.password }))
  if (more) await ok(joinWith(client, { p_code: code, p_name: 'guest', p_birth_year: 2000, p_language: 'en', p_consent_version: 'test', ...more }))
  return { client, id: user.id, email }
}
let lockedOut
beforeAll(async () => {
  code = (await sql('select private.make_code($1, 50, 30) as code', [world.cells.Cedar]))[0].code
  const never = await join('never-joined@example.com', null)
  const waiting = await join('waiting@example.com', { p_birth_year: new Date().getFullYear() - 15, p_parent_phone: '012-345 6789' })
  const paused = await join('paused@example.com')
  await ok(as('gabriel').rpc('set_paused', { p_person: paused.id, p_paused: true }))
  // Pausing stopped the code, as it should.
  await sql('update invite_codes set stopped_at = null where code = $1', [code])
  expect(await sql('select status from profiles where id = any($1) order by status', [[never.id, waiting.id, paused.id]]))
    .toEqual([{ status: 'waiting_for_parent' }, { status: 'paused' }])
  lockedOut = [{ client: as('nobody') }, never, waiting, paused]
})
const signIn = (email, password) => fresh().auth.signInWithPassword({ email, password })

describe('name and picture', () => {
  test('you change your own, and nobody else changes with you', async () => {
    const before = await everyone()
    await ok(as('joel').rpc('change_my_name', { p_name: ' Joel Tan ' }))
    await ok(as('joel').rpc('change_my_picture', { p_avatar: 9 }))
    expect(await everyone()).toEqual(before.map((p) => (p.id === id('joel') ? { ...p, name: 'Joel Tan', avatar: 9 } : p)))
    await sql(`update profiles set name = 'joel' where id = $1`, [id('joel')])
  })
  test('someone not signed in, not joined, waiting or paused changes nothing', async () => {
    const before = await everyone()
    for (const { client } of lockedOut) {
      await expectRefused(client.rpc('change_my_name', { p_name: 'x' }))
      await expectRefused(client.rpc('change_my_picture', { p_avatar: 3 }))
    }
    expect(await everyone()).toEqual(before)
  })
  test('the table itself still cannot be changed, not even your own row', async () => {
    for (const change of [{ name: 'x' }, { avatar: 3 }, { level: 'developer' }, { status: 'active' }]) {
      await expectRefused(as('joel').from('profiles').update(change).eq('id', id('joel')))
      await expectRefused(as('joel').from('profiles').update(change).eq('id', id('hannah')))
    }
  })
  test('empty names, very long ones and pictures that do not exist are refused', async () => {
    const before = await everyone()
    for (const p_name of ['', '   ', '\n', '\u3000', '\u200b', '\u2800', '\u1160', '\u00ad', 'x'.repeat(81), null]) expect((await as('joel').rpc('change_my_name', { p_name })).error).not.toBeNull()
    for (const p_avatar of [0, 13, null]) expect((await as('joel').rpc('change_my_picture', { p_avatar })).error).not.toBeNull()
    expect(await everyone()).toEqual(before)
  })
  test('names in any script are fine', async () => {
    for (const p_name of ['陈美', 'நிலா', 'محمد', "Nur 'Aisyah", 'José', '한나']) {
      await ok(as('joel').rpc('change_my_name', { p_name }))
      expect((await sql('select name from profiles where id = $1', [id('joel')]))[0].name).toBe(p_name)
    }
    await sql(`update profiles set name = 'joel' where id = $1`, [id('joel')])
  })
  test('the log notes a new name once an hour, without saying what it was', async () => {
    const { client, id: guest } = await join('renamer@example.com')
    await ok(client.rpc('change_my_name', { p_name: 'Guest One' }))
    await ok(client.rpc('change_my_name', { p_name: 'Guest Two' }))
    expect(await sql(`select actor_id, details from activity_log where action = 'name_changed' and person_id = $1`, [guest]))
      .toEqual([{ actor_id: guest, details: {} }])
  })
})

describe('password', () => {
  test('someone not signed in, not joined, waiting or paused is refused, even with the right password', async () => {
    for (const { client } of lockedOut) {
      await expectRefused(change(client, world.password, 'attacker-pass-1'))
      await expectRefused(client.rpc('change_my_password', { p_current: world.password, p_new: 'attacker-pass-1' }))
    }
    for (const { email } of lockedOut.slice(1)) expect((await signIn(email, world.password)).error).toBeNull()
  })
  test('someone holding an open phone needs the current password, and gets five tries an hour', async () => {
    const { client, id: guest } = await join('five@example.com')
    for (const guess of ['a', '', 'c', 'their-own-pass-2', 'b']) expect(await ok(change(client, guess, 'attacker-pass-1'))).toBe('wrong_password')
    // Now even the right one has to wait.
    expect(await ok(change(client, world.password, 'attacker-pass-1'))).toBe('too_many_tries')
    expect((await signIn('five@example.com', world.password)).error).toBeNull()
    await sql(`update private.guesses set tried_at = now() - interval '61 minutes' where user_id = $1`, [guest])
    expect((await change(client, world.password, 'short')).error.code).toBe('22023')
    expect(await ok(change(client, world.password, 'guest-new-pass-1'))).toBe('changed')
  })
  test('no guess is checked without being counted, however the answer is asked for', async () => {
    const { client, id: guest } = await join('careful@example.com')
    const count = async () => (await sql('select count(*)::int as n from private.guesses where user_id = $1', [guest]))[0].n
    const refused = async (p_current, p_new = 'attacker-pass-1', options) => {
      const { error } = await client.rpc('change_my_password', { p_current, p_new }, options)
      return error?.code
    }
    // Right or wrong, the answer is the same: it was not noted first.
    for (const guess of [world.password, 'wrong-guess']) {
      expect(await refused(guess)).toBe('42501')
      expect(await refused(guess, 'attacker-pass-1', { get: true })).toBe('42501')
      expect((await client.rpc('note_guess', { p_kind: 'password', p_guess: guess }, { get: true })).error).not.toBeNull()
    }
    expect(await count()).toBe(0)
    // The real password in the box for the new one is not a second guess.
    expect(await ok(change(client, 'wrong-guess', world.password))).toBe('wrong_password')
    // Asking for the answer as a number fails and undoes that step, but the guess stays counted.
    await ok(client.rpc('note_guess', { p_kind: 'password', p_guess: 'another-guess' }))
    expect((await client.rpc('change_my_password', { p_current: 'another-guess', p_new: 'attacker-pass-1' }).select('pgrst_scalar::int')).error.code).toBe('22P02')
    expect(await count()).toBe(2)
    // Two long guesses that start the same are still two guesses.
    await ok(client.rpc('note_guess', { p_kind: 'password', p_guess: 'x'.repeat(72) }))
    expect(await refused('x'.repeat(73))).toBe('42501')
    // A guess noted for a code is not one noted for a password, nor someone else's.
    await ok(client.rpc('note_guess', { p_kind: 'invite', p_guess: world.password }))
    await ok(as('joel').rpc('note_guess', { p_kind: 'password', p_guess: world.password }))
    expect(await refused(world.password)).toBe('42501')
    await sql('delete from private.guesses where user_id = any($1)', [[guest, id('joel')]])
  })
  test('changing it again and again does not fill the log', async () => {
    const { client, id: guest } = await join('again@example.com')
    for (let i = 0; i < 3; i++) expect(await ok(change(client, world.password, world.password))).toBe('changed')
    expect(await sql(`select 1 from activity_log where action = 'password_changed' and person_id = $1`, [guest])).toHaveLength(1)
  })
  test('the new one works, the old one stops, and only this phone stays signed in', async () => {
    const { client, id: guest } = await join('changer@example.com')
    const other = fresh()
    await ok(other.auth.signInWithPassword({ email: 'changer@example.com', password: world.password }))
    const token = await ok(as('gabriel').rpc('create_password_link', { p_person: guest }))
    const others = () => sql(`select user_id, count(*)::int from auth.sessions where user_id <> $1 group by 1 order by 1`, [guest])
    const before = await others()

    expect(await ok(change(client, world.password, 'guest-new-pass-1'))).toBe('changed')
    expect((await signIn('changer@example.com', world.password)).error).not.toBeNull()
    expect((await client.auth.refreshSession()).error).toBeNull()
    expect((await other.auth.refreshSession()).error).not.toBeNull()
    expect((await signIn('changer@example.com', 'guest-new-pass-1')).error).toBeNull()
    expect(await others()).toEqual(before)
    expect(await ok(as('nobody').rpc('read_password_link', { p_token: token }))).toEqual([])
    expect(await sql(`select actor_id, details from activity_log where action = 'password_changed' and person_id = $1`, [guest]))
      .toEqual([{ actor_id: guest, details: {} }])
  })
})
