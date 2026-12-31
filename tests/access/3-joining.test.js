// Invite codes, and the lock on under-18s.
import { describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'
import { joinWith } from './guess.js'

const YEAR = new Date().getFullYear()
const join = (who, more = {}) => joinWith(as(who), {
  p_code: world.codes.Lantern, p_name: who, p_birth_year: 2000, p_language: 'en', p_consent_version: 'test', ...more,
})
const status = async (who) => (await sql('select status from profiles where id = $1', [id(who)]))[0]?.status
const approve = (token, yes = true, who = 'nobody') => as(who).rpc('answer_parent_link', {
  p_token: token, p_approve: yes, p_parent_name: 'Mrs Tan', p_consent_version: 'test',
})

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
  test('cannot join without a parent\'s phone, and wait once they have', async () => {
    expect((await join('teen', { p_birth_year: YEAR - 16 })).error).not.toBeNull()
    expect(await ok(join('teen', { p_birth_year: YEAR - 18, p_parent_phone: '012-345 6789' }))).toBe('waiting_for_parent')
  })
  test('only their cell leader or a developer can make a parent link or change the phone', async () => {
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel', 'esther']) {
      await expectRefused(as(who).rpc('create_parent_link', { p_person: id('sam') }))
      await expectRefused(as(who).rpc('change_parent_phone', { p_person: id('sam'), p_phone: '0198765432' }))
    }
    expect(await sql('select 1 from private.parent_links where person_id = $1', [id('sam')])).toEqual([])
  })
  test.each(['012-345 6789', '0123456789', '60 12-345 6789', '+60 12 345 6789', '+60 (0)12-345 6789', '0060123456789'])(
    'the phone "%s" is understood', async (written) => {
      expect((await sql('select private.tidy_phone($1) as p', [written]))[0].p).toBe('+60123456789')
    })
  test.each(['', '12345', '12-345 6789', '0123456', 'mum'])('the phone "%s" is refused, not guessed', async (written) => {
    expect((await as('rachel').rpc('change_parent_phone', { p_person: id('sam'), p_phone: written })).error).not.toBeNull()
  })
  test('correcting the phone kills a link already sent', async () => {
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    await ok(as('rachel').rpc('change_parent_phone', { p_person: id('sam'), p_phone: '019-876 5432' }))
    expect(await ok(approve(token))).toBe(false)
    expect((await sql('select parent_phone from parent_approvals where person_id = $1', [id('sam')]))[0].parent_phone).toBe('+60198765432')
  })
  test("something too long is refused without showing the parent's phone", async () => {
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    for (const more of [{ p_parent_name: 'x'.repeat(81) }, { p_consent_version: 'x'.repeat(41) }]) {
      const { error } = await as('nobody').rpc('answer_parent_link', { p_token: token, p_approve: true, p_parent_name: 'Mrs Tan', p_consent_version: 'test', ...more })
      expect(error).toMatchObject({ code: '22023', details: null })
    }
    expect(await status('sam')).toBe('waiting_for_parent')
  })
  test('whether a link was made shows only to those who could make it, and never the link', async () => {
    const links = async (who) => {
      const { data, error } = await as(who).rpc('parent_links')
      if (error) expect(error.code).toBe('42501')
      return data ?? []
    }
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    for (const who of ['nobody', 'stranger', 'sam', 'pat', 'joel', 'daniel', 'esther']) expect(await links(who), who).toEqual([])
    for (const who of ['rachel', 'gabriel', 'mei']) {
      const [link] = (await links(who)).filter((l) => l.person_id === id('sam'))
      expect(link).toEqual({ person_id: id('sam'), made_at: expect.any(String), works: true })
      expect(Math.abs(Date.now() - Date.parse(link.made_at))).toBeLessThan(6e4)
      expect(JSON.stringify(link)).not.toContain(token)
    }
    await sql(`update private.parent_links set expires_at = now() - interval '1 minute' where person_id = $1`, [id('sam')])
    expect((await links('rachel'))[0].works).toBe(false)
    await sql(`update profiles set level = 'member' where id = $1`, [id('rachel')])
    expect(await links('rachel')).toEqual([])
    await sql(`update profiles set level = 'leader' where id = $1`, [id('rachel')])
  })
  test('nobody with an account can answer for a parent', async () => {
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    for (const who of ['rachel', 'gabriel', 'sam', 'joel']) await expectRefused(approve(token, true, who))
    expect(await status('sam')).toBe('waiting_for_parent')
  })
  test('a link dies when the leader who made it is paused, stepped down or loses the cell', async () => {
    const dev = as('gabriel')
    const area = { p_person: id('rachel'), p_area: 'cell', p_cell: world.cells.Lantern }
    const dead = async (take, giveBack) => {
      const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
      await take()
      expect(await ok(as('nobody').rpc('read_parent_link', { p_token: token }))).toEqual([])
      expect(await ok(approve(token))).toBe(false)
      await giveBack()
    }
    await dead(() => ok(dev.rpc('take_leader_area', area)), () => ok(dev.rpc('give_leader_area', area)))
    await dead(() => ok(dev.rpc('set_level', { p_person: id('rachel'), p_level: 'member' })), async () => {
      await ok(dev.rpc('set_level', { p_person: id('rachel'), p_level: 'leader' }))
      await ok(dev.rpc('give_leader_area', area))
    })
    await dead(() => ok(dev.rpc('set_paused', { p_person: id('rachel'), p_paused: true })),
      () => ok(dev.rpc('set_paused', { p_person: id('rachel'), p_paused: false })))
    await sql('update invite_codes set stopped_at = null where code = $1', [world.codes.Lantern])
    expect(await status('sam')).toBe('waiting_for_parent')
  })
  test('a teen who joined with an adult year can be locked by a developer', async () => {
    await ok(as('gabriel').rpc('mark_under_18', { p_person: id('hannah'), p_birth_year: YEAR - 15, p_parent_phone: '0123456789' }))
    expect(await status('hannah')).toBe('waiting_for_parent')
    expect(await rows('hannah', 'cells')).toEqual([])
    // It cannot be used the other way, to unlock someone.
    expect((await as('gabriel').rpc('mark_under_18', { p_person: id('hannah'), p_birth_year: 1990, p_parent_phone: '0123456789' })).error).not.toBeNull()
    expect(await status('hannah')).toBe('waiting_for_parent')
  })
  test('nobody can unlock an under-18 without the parent link, not even a developer or the database owner', async () => {
    await ok(as('gabriel').rpc('set_paused', { p_person: id('sam'), p_paused: true }))
    await ok(as('gabriel').rpc('set_paused', { p_person: id('sam'), p_paused: false }))
    expect(await status('sam')).toBe('waiting_for_parent')
    await expect(sql(`update profiles set status = 'active' where id = $1`, [id('sam')])).rejects.toThrow('not approved')
  })
  test('a made-up, replaced or expired link does nothing', async () => {
    const old = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    const late = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    expect(await ok(approve(old))).toBe(false)
    await sql(`update private.parent_links set expires_at = now() - interval '1 minute'`)
    for (const token of ['', 'made-up', old, late]) {
      expect(await ok(as('nobody').rpc('read_parent_link', { p_token: token }))).toEqual([])
      expect(await ok(approve(token))).toBe(false)
    }
    expect(await status('sam')).toBe('waiting_for_parent')
  })
  test('a parent who says no keeps the account locked', async () => {
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
    expect(await ok(approve(token, false))).toBe(true)
    expect(await status('sam')).toBe('waiting_for_parent')
    expect(await rows('sam', 'cells')).toEqual([])
    // The leader cannot simply ask again. A developer can, and the log says so.
    await expectRefused(as('rachel').rpc('create_parent_link', { p_person: id('sam') }))
  })
  test('a parent\'s yes does not undo a pause', async () => {
    const token = await ok(as('rachel').rpc('create_parent_link', { p_person: id('teen') }))
    await ok(as('gabriel').rpc('set_paused', { p_person: id('teen'), p_paused: true }))
    expect(await ok(approve(token))).toBe(true)
    expect(await status('teen')).toBe('paused')
  })
  test('a parent who says yes opens it, once', async () => {
    const token = await ok(as('gabriel').rpc('create_parent_link', { p_person: id('sam') }))
    expect(await ok(as('nobody').rpc('read_parent_link', { p_token: token })))
      .toEqual([{ child_name: 'sam', cell_name: 'Lantern', cell_name_zh: null }])
    expect(await ok(approve(token))).toBe(true)
    expect(await status('sam')).toBe('active')
    expect(await rows('sam', 'cells')).toHaveLength(1)
    // The leader needed the phone only to send the link, so it closes to them now.
    expect((await rows('rachel', 'parent_approvals')).map((a) => a.person_id)).not.toContain(id('sam'))
    expect((await rows('gabriel', 'parent_approvals')).map((a) => a.person_id)).toContain(id('sam'))
    expect(await ok(approve(token, false))).toBe(false)
    expect(await status('sam')).toBe('active')
    // The parent's yes is on record and nobody can reset it.
    expect((await as('gabriel').rpc('create_parent_link', { p_person: id('sam') })).error).not.toBeNull()
    expect((await as('gabriel').rpc('change_parent_phone', { p_person: id('sam'), p_phone: '0123456789' })).error).not.toBeNull()
  })
  test('the log keeps each step, and who made the link the parent answered', async () => {
    const log = await sql('select * from activity_log')
    const has = (action, actor) => expect(log.some((l) => l.action === action && l.actor_id === actor), action).toBe(true)
    has('parent_link_made', id('rachel')); has('parent_phone_changed', id('rachel')); has('marked_under_18', id('gabriel'))
    const answered = (action) => log.find((l) => l.action === action && l.person_id === id('sam'))
    expect(answered('parent_declined').details.link_made_by).toBe(id('rachel'))
    expect(answered('parent_approved').details.link_made_by).toBe(id('gabriel'))
  })
})
