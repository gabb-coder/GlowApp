// Email and password sign-in, and the links that replace a forgotten password.
import { describe, expect, test } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { joinWith } from './guess.js'

const fresh = () => createClient(world.url, world.key, { auth: { persistSession: false, autoRefreshToken: false } })
const signIn = (email, password) => fresh().auth.signInWithPassword({ email, password })
const read = (token, who = 'nobody') => as(who).rpc('read_password_link', { p_token: token })
const use = (token, password, who = 'nobody') => as(who).rpc('use_password_link', { p_token: token, p_password: password })
const link = (who, target) => as(who).rpc('create_password_link', { p_person: id(target) })
const stored = async (email) => (await sql('select encrypted_password from auth.users where email = $1', [email]))[0]?.encrypted_password

describe('signing in', () => {
  test('the wrong password gets nothing, and short ones are refused', async () => {
    const { data, error } = await signIn('joel@example.com', 'not-the-password')
    expect(error.code).toBe('invalid_credentials')
    expect(data.session).toBeNull()
    expect((await fresh().auth.signUp({ email: 'short@example.com', password: '1234567' })).error.code).toBe('weak_password')
  })
  test('nobody can take an email that is in use, or learn more than that it is', async () => {
    const { data, error } = await fresh().auth.signUp({ email: 'joel@example.com', password: 'attacker-pass-1' })
    expect(error.code).toBe('user_already_exists')
    expect(data.session).toBeNull()
    expect((await signIn('joel@example.com', world.password)).error).toBeNull()
  })
  test('someone holding an open phone cannot change its password or email', async () => {
    const session = fresh()
    await ok(session.auth.signInWithPassword({ email: 'joel@example.com', password: world.password }))
    const before = await stored('joel@example.com')
    expect((await session.auth.updateUser({ password: 'left-behind-1' })).error).not.toBeNull()
    expect((await session.auth.updateUser({ email: 'thief@example.com' })).error).not.toBeNull()
    expect(await stored('joel@example.com')).toBe(before)
    expect((await signIn('joel@example.com', 'left-behind-1')).error).not.toBeNull()
  })
  test('a sign-in that never joined is cleared after an hour, and nobody else is touched', async () => {
    const free = (email) => ok(as('nobody').rpc('free_unjoined_email', { p_email: email }))
    const made = fresh()
    await ok(made.auth.signUp({ email: 'squatted@example.com', password: 'attacker-pass-1' }))
    await free('squatted@example.com')
    expect(await stored('squatted@example.com')).toBeDefined()
    await sql(`update auth.users set created_at = now() - interval '61 minutes' where email in ('squatted@example.com', 'joel@example.com', 'sam@example.com', 'pat@example.com')`)
    for (const email of [' Squatted@example.com', 'joel@example.com', 'sam@example.com', 'pat@example.com']) await free(email)
    expect(await stored('squatted@example.com')).toBeUndefined()
    for (const who of ['joel', 'sam', 'pat']) expect(await stored(`${who}@example.com`)).toBeDefined()
    // Whoever was signed in with it has nothing left to join with.
    await expectRefused(joinWith(made, { p_code: world.codes.Lantern, p_name: 'x', p_birth_year: 2000, p_language: 'en', p_consent_version: 'test' }))
  })
})

describe('password links', () => {
  test('only a developer can make one', async () => {
    const count = () => sql('select person_id, token_hash from private.password_links order by person_id')
    const before = await count()
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'rachel', 'esther']) await expectRefused(link(who, 'hannah'))
    expect(await count()).toEqual(before)
  })
  test("a developer's can only be made by the owner, and the owner's by nobody in the app", async () => {
    await expectRefused(link('mei', 'gabriel'))
    await expectRefused(link('gabriel', 'gabriel'))
    await expectRefused(link('mei', 'mei'))
    await ok(as('gabriel').rpc('set_level', { p_person: id('esther'), p_level: 'developer' }))
    await expectRefused(link('mei', 'esther'))
    expect(await ok(read(await ok(link('gabriel', 'esther'))))).toEqual([{ name: 'esther', email: 'esther@example.com' }])
    await ok(as('gabriel').rpc('set_level', { p_person: id('esther'), p_level: 'leader' }))
  })
  test('it sets a new password once, and signs the old phone out', async () => {
    const old = fresh()
    await ok(old.auth.signInWithPassword({ email: 'ivy@example.com', password: world.password }))
    const token = await ok(link('mei', 'ivy'))
    expect((await use(token, '1234567')).error.code).toBe('22023')
    expect((await use(token, '光'.repeat(25))).error.code).toBe('22023')
    expect(await ok(use(token, 'ivy-new-pass-1'))).toBe(true)
    expect(await ok(use(token, 'someone-else-1'))).toBe(false)
    expect(await ok(read(token))).toEqual([])
    expect((await signIn('ivy@example.com', world.password)).error).not.toBeNull()
    expect((await signIn('ivy@example.com', 'ivy-new-pass-1')).error).toBeNull()
    expect((await old.auth.refreshSession()).error).not.toBeNull()
    const [entry] = await sql(`select actor_id, person_id, details from activity_log where action = 'password_changed'`)
    expect(entry).toEqual({ actor_id: null, person_id: id('ivy'), details: { link_made_by: id('mei') } })
  })
  test('a made-up, replaced or expired link does nothing', async () => {
    const before = await stored('hannah@example.com')
    const first = await ok(link('mei', 'hannah'))
    const second = await ok(link('mei', 'hannah'))
    expect(await ok(use(first, 'attacker-pass-1'))).toBe(false)
    await sql(`update private.password_links set expires_at = now() - interval '1 minute'`)
    for (const token of ['', 'made-up', first, second]) {
      expect(await ok(read(token))).toEqual([])
      expect(await ok(use(token, 'attacker-pass-1'))).toBe(false)
    }
    expect(await stored('hannah@example.com')).toBe(before)
  })
  test('a link dies when its maker could no longer make it', async () => {
    const before = await stored('olive@example.com')
    const level = (who, to) => ok(as('gabriel').rpc('set_level', { p_person: id(who), p_level: to }))
    const pause = (on) => ok(as('gabriel').rpc('set_paused', { p_person: id('mei'), p_paused: on }))
    const dead = async (take, giveBack) => {
      const token = await ok(link('mei', 'olive'))
      await take()
      expect(await ok(read(token))).toEqual([])
      expect(await ok(use(token, 'attacker-pass-1'))).toBe(false)
      await giveBack()
    }
    await dead(() => level('mei', 'member'), () => level('mei', 'developer'))
    await dead(() => pause(true), () => pause(false))
    // Made for a member, then the owner makes that member a developer.
    await dead(() => level('olive', 'developer'), () => level('olive', 'member'))
    expect(await stored('olive@example.com')).toBe(before)
    await sql('update invite_codes set stopped_at = null where not for_owner')
  })
  test('the owner can be let back in from the dashboard', async () => {
    await expect(sql(`select private.make_password_link_for('nobody@example.com')`)).rejects.toThrow('Nobody has that email')
    const [{ token }] = await sql(`select private.make_password_link_for('Gabriel@example.com') as token`)
    expect(await ok(use(token, 'owner-new-pass-1'))).toBe(true)
    expect((await signIn('gabriel@example.com', 'owner-new-pass-1')).error).toBeNull()
  })
})

test('an owner code needs an adult, and a new one stops the last', async () => {
  // Inside a transaction that is undone, because this world already has its owner.
  const result = await sql(`do $$
    declare first text; second text; answer text;
    begin
      begin
        delete from public.owner;
        first := private.make_owner_code();
        second := private.make_owner_code();
        perform set_config('request.jwt.claims', '{"sub":"${id('stranger')}"}', true);
        if exists (select 1 from private.guesses where user_id = '${id('stranger')}') then
          delete from private.guesses where user_id = '${id('stranger')}';
        end if;
        perform public.note_guess('invite', first);
        answer := public.join_with_invite(first, 'x', 1990, 'en', 'test');
        if answer <> 'bad_code' then raise exception 'an old owner code still works'; end if;
        perform public.note_guess('invite', second);
        begin
          perform public.join_with_invite(second, 'x', extract(year from now())::int - 16, 'en', 'test', '0123456789');
          raise exception 'a child became the owner';
        exception when invalid_parameter_value then null;
        end;
        if exists (select 1 from public.owner) then raise exception 'a child became the owner'; end if;
        answer := public.join_with_invite(second, 'x', 1990, 'en', 'test');
        if not exists (select 1 from public.owner where person_id = '${id('stranger')}') then raise exception 'the code did not work'; end if;
        raise exception 'undo' using errcode = 'P0099';
      exception when sqlstate 'P0099' then null;
      end;
    end $$`)
  expect(result).toEqual([])
  expect(await sql('select person_id from owner')).toEqual([{ person_id: id('gabriel') }])
})
