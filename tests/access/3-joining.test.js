// Invite codes, and that nothing waits for a parent any more.
import { describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'
import { joinWith } from './guess.js'

const YEAR = new Date().getFullYear()
const join = (who, more = {}) => joinWith(as(who), {
  p_code: world.codes.Lantern, p_name: who, p_birth_year: 2000, p_language: 'en', p_consent_version: 'test', ...more,
})
const status = async (who) => (await sql('select status from profiles where id = $1', [id(who)]))[0]?.status

describe('invite codes', () => {
  test('without signing in, nobody can join', async () => {
    await expectRefused(join('nobody'))
    await expectRefused(as('nobody').rpc('join_with_invite', { p_code: world.codes.Lantern, p_name: 'x', p_birth_year: 2000, p_language: 'en', p_consent_version: 'test' }))
  })
  test('stopped, expired, used-up and made-up codes all give the same answer', async () => {
    const made = async (change) => {
      const [{ code }] = await sql('select private.make_code($1, 1, 30) as code', [world.cells.Lantern])
      await sql(`update invite_codes set ${change} where code = $1`, [code])
      return code
    }
    for (const code of [await made('stopped_at = now()'), await made(`expires_at = now() - interval '1 day'`), await made('uses = 1'), 'LANTERN-27']) {
      expect(await ok(join('stranger', { p_code: code }))).toBe('bad_code')
    }
    expect(await status('stranger')).toBeUndefined()
  })
  test('after five wrong tries in an hour, even a good code is refused', async () => {
    expect(await ok(join('stranger', { p_code: 'NOPE' }))).toBe('bad_code')
    expect(await ok(join('stranger'))).toBe('too_many_tries')
    expect(await status('stranger')).toBeUndefined()
    // Leaving out the counting step does not help.
    await expectRefused(as('stranger').rpc('join_with_invite', { p_code: world.codes.Lantern, p_name: 'x', p_birth_year: 2000, p_language: 'en', p_consent_version: 'test' }))
    expect(await status('stranger')).toBeUndefined()
  })
  test('a code works however it is typed, and typing it differently is not another guess', async () => {
    const note = (p_guess, p_kind = 'invite') => ok(as('newcomer').rpc('note_guess', { p_kind, p_guess }))
    const noted = async () => (await sql('select count(*)::int as n from private.guesses where user_id = $1', [id('newcomer')]))[0].n
    const { Lantern } = world.codes
    const typed = [Lantern, Lantern.replace('-', ''), Lantern.replace('-', ' ').toLowerCase(), ` ${Lantern.replace('-', '\u2013')} `]
    for (const code of typed) expect(await note(code), code).toBe(true)
    expect(await noted()).toBe(1)
    for (const code of ['A-1', 'B-1', 'C-1', 'D-1']) expect(await note(code)).toBe(true)
    expect(await note('E-1')).toBe(false)
    await sql('delete from private.guesses where user_id = $1', [id('newcomer')])
    expect(await ok(join('newcomer', { p_code: '--' }))).toBe('bad_code')
    // No spelling brings a stopped code back.
    const [{ code }] = await sql('select private.make_code($1, 1, 30) as code', [world.cells.Lantern])
    await sql('update invite_codes set stopped_at = now() where code = $1', [code])
    expect(await ok(join('newcomer', { p_code: code.replace('-', ' ') }))).toBe('bad_code')
    await sql('delete from private.guesses where user_id = $1', [id('newcomer')])
  })
  test('a code cannot be used past its limit, and nobody can join twice', async () => {
    const [{ code }] = await sql('select private.make_code($1, 1, 30) as code', [world.cells.Lantern])
    expect(await ok(join('newcomer', { p_code: ` ${code.toLowerCase().replace('-', ' ')}` }))).toBe('joined')
    expect(await ok(join('newcomer', { p_code: world.codes.Cedar }))).toBe('already_joined')
    expect(await ok(join('teen', { p_code: code }))).toBe('bad_code')
  })
})

describe('under-18s', () => {
  test('join at once like anyone else, and see their cell', async () => {
    expect(await ok(join('teen', { p_birth_year: YEAR - 14 }))).toBe('joined')
    expect(await status('teen')).toBe('active')
    expect((await rows('teen', 'cells')).map((c) => c.name)).toEqual(['Lantern'])
    expect((await rows('joel', 'profiles')).map((p) => p.name)).toContain('teen')
  })
  test('someone under 18 who was paused is let back in by a developer, and by nobody else', async () => {
    const pause = (who, p_paused) => as(who).rpc('set_paused', { p_person: id('sam'), p_paused })
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'rachel', 'esther']) await expectRefused(pause(who, false))
    expect(await status('sam')).toBe('paused')
    expect(await rows('sam', 'cells')).toEqual([])
    await ok(pause('gabriel', false))
    expect(await status('sam')).toBe('active')
    expect(await rows('sam', 'cells')).toHaveLength(1)
  })
  test('nobody can be left waiting for a parent, not even by the database itself', async () => {
    await expect(sql(`update profiles set status = 'waiting_for_parent' where id = $1`, [id('teen')])).rejects.toThrow('profiles_status_check')
    expect(await status('teen')).toBe('active')
  })
  test('the old parent links, answers and phone numbers are gone for everyone', async () => {
    const token = 'a'.repeat(64)
    const calls = {
      create_parent_link: { p_person: id('teen') }, change_parent_phone: { p_person: id('teen'), p_phone: '0123456789' }, parent_links: {},
      read_parent_link: { p_token: token }, answer_parent_link: { p_token: token, p_approve: true, p_parent_name: 'x', p_consent_version: 'test' },
      mark_under_18: { p_person: id('teen'), p_birth_year: YEAR - 14, p_parent_phone: '0123456789' }, create_event_link: { p_event: id('teen'), p_person: id('teen') },
      create_photo_link: { p_event: id('teen'), p_person: id('teen') }, read_event_link: { p_token: token }, answer_photo_link: { p_token: token, p_ok: true },
      answer_event_link: { p_token: token, p_approve: true, p_parent_name: 'x', p_consent_version: 'test' },
    }
    for (const who of ['nobody', 'teen', 'rachel', 'esther', 'gabriel']) {
      for (const [name, args] of Object.entries(calls)) expect((await as(who).rpc(name, args)).error?.code, `${who} ${name}`).toBe('PGRST202')
      expect((await as(who).from('parent_approvals').select()).error?.code, who).toBe('PGRST205')
    }
    expect(await sql(`select table_name, column_name from information_schema.columns where table_schema in ('public', 'private') and (table_name ~ 'parent|event_links' or column_name ~ 'parent')`)).toEqual([])
  })
})
