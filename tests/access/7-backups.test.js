// Backups: only the owner downloads one, what is private stays out, and what was lost comes back.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { lock, unlock } from '../../src/lib/backup.js'
import { as, expectRefused, id, ok, sql, world } from './world.js'

const download = async (password = world.password) => {
  await ok(as('gabriel').rpc('note_guess', { p_kind: 'password', p_guess: password }))
  return ok(as('gabriel').rpc('download_backup', { p_password: password }))
}

// Other files change passwords and use up guesses.
beforeAll(async () => {
  await sql(`update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf', 4)) where id = $2`, [world.password, id('gabriel')])
  await sql('delete from private.guesses')
})
const counts = async () => Object.fromEntries((await sql(`select name, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %s', tbl), false, true, '')))[1]::text::int n from private.backed_up()`)).map((r) => [r.name, r.n]))
afterAll(() => sql('delete from private.backups'))
const LAST = '(select max(taken_at) from private.backups)'
// Rows that point to something that is not there, in any table a backup holds.
const orphans = async () => {
  const found = []
  for (const { child, parent, same, filled } of await sql(`select c.conrelid::regclass::text child, c.confrelid::regclass::text parent, k.same, k.filled
    from private.backed_up() b join pg_constraint c on c.conrelid = b.tbl and c.contype = 'f'
    cross join lateral (select string_agg(format('r.%I = p.%I', a.attname, f.attname), ' and ') same, string_agg(format('r.%I is not null', a.attname), ' and ') filled
      from unnest(c.conkey, c.confkey) u(a, f) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.a join pg_attribute f on f.attrelid = c.confrelid and f.attnum = u.f) k`)) {
    const [{ n }] = await sql(`select count(*)::int n from ${child} r where ${filled} and not exists (select 1 from ${parent} p where ${same})`)
    if (n) found.push(`${child} -> ${parent}: ${n}`)
  }
  return found
}

describe('downloading', () => {
  test('only the owner: not another developer, a leader, a member or anyone else', async () => {
    for (const who of ['mei', 'rachel', 'esther', 'joel', 'sam', 'pat', 'stranger', 'nobody']) {
      await as(who).rpc('note_guess', { p_kind: 'password', p_guess: world.password })
      await expectRefused(as(who).rpc('download_backup', { p_password: world.password }))
      await expectRefused(as(who).rpc('backup_state'))
    }
    expect((await ok(as('gabriel').rpc('backup_state'))).downloaded).toBeNull()
    expect((await as('gabriel').schema('private').from('backups').select()).error).not.toBeNull()
  })
  test('the owner has to give their own password again, and guesses are counted', async () => {
    await expectRefused(as('gabriel').rpc('download_backup', { p_password: 'never noted' }))
    expect(await download('wrong password')).toBeNull()
    expect(await sql(`select 1 from activity_log where action = 'backup_downloaded'`)).toEqual([])
  })
  test('it holds what the owner can already see, is logged, and leaves out what is private to each person', async () => {
    await sql(`insert into meeting_replies (meeting_id, person_id, answer) select id, $1, 'coming' from cell_meetings where cancelled_at is null and starts_at > now() limit 1 on conflict do nothing`, [id('hannah')])
    const { tables } = await download()
    expect(tables['public.profiles'].length).toBe((await sql('select count(*)::int n from profiles'))[0].n)
    expect(tables['public.cells'].length).toBeGreaterThan(1)
    expect(Object.keys(tables).every((name) => name.startsWith('public.'))).toBe(true)
    expect(tables['public.prayer_requests']).toBeUndefined()
    for (const name of ['public.prayers', 'public.prayer_updates', 'public.camp_medical', 'public.announcements']) expect(tables[name], name).toBeUndefined()
    // Joel read the verse on some days. Only Joel may know.
    expect(await sql('select 1 from verse_reads where person_id = $1', [id('joel')])).not.toEqual([])
    for (const name of ['public.verse_reads', 'public.quiz_answers', 'public.sermon_notes', 'public.plan_reads']) expect(tables[name].filter((r) => r.person_id !== id('gabriel')), name).toEqual([])
    expect(JSON.stringify(tables)).not.toMatch(/encrypted_password|token/)
    expect((await sql(`select actor_id from activity_log where action = 'backup_downloaded'`)).at(-1)).toEqual({ actor_id: id('gabriel') })
  })
  test('the file opens only with its password, and not at all once changed', async () => {
    const text = JSON.stringify({ name: '灯笼' })
    const file = await lock(text, 'a long password 1', 1000)
    expect(file).not.toContain('灯笼')
    expect(await unlock(file, 'a long password 1')).toBe(text)
    await expect(unlock(file, 'a long password 2')).rejects.toThrow()
    const parts = JSON.parse(file)
    await expect(unlock(JSON.stringify({ ...parts, data: `A${parts.data.slice(1, -4)}AAAA` }), 'a long password 1')).rejects.toThrow()
  })
})

describe('the nightly copy', () => {
  test('it holds every table, except a short list chosen on purpose', async () => {
    await sql('select private.take_backup()')
    const [{ tables }] = await sql('select tables from private.backups')
    const all = (await sql(`select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where nspname in ('public', 'private') and relkind = 'r'`)).map((r) => r.name)
    // A new table that should be left out belongs in private.not_backed_up.
    expect(tables['public.camp_medical']).toBeUndefined()
    const left = all.filter((name) => !(name in tables)).sort()
    expect(left).toEqual((await sql('select unnest(private.not_backed_up()) as name')).map((r) => r.name).sort())
  })
  test('it is kept for 7 days', async () => {
    await sql(`insert into private.backups values (now() - interval '8 days', '{}'), (now() - interval '6 days', '{}')`)
    await sql('select private.take_backup()')
    expect((await sql(`select count(*)::int n from private.backups where taken_at < now() - interval '1 day'`))[0].n).toBe(1)
  })
  test('nobody can put anything back through the app', async () => {
    for (const who of ['joel', 'gabriel']) for (const name of ['put_back', 'put_back_from', 'take_backup']) {
      expect((await as(who).rpc(name)).error).not.toBeNull()
      expect((await as(who).schema('private').rpc(name)).error).not.toBeNull()
    }
  })
  test('what was deleted comes back, and what is there now is left as it is', async () => {
    await sql('delete from private.backups')
    await sql('select private.take_backup()')
    const before = await counts()
    await sql(`delete from auth.users where id = any ($1)`, [[id('ivy'), id('olive')]])
    await sql('delete from quizzes')
    await sql(`update profiles set name = 'Joel now' where id = $1`, [id('joel')])
    const lost = await counts()
    expect(lost['public.profiles']).toBe(before['public.profiles'] - 2)
    await sql('select * from private.put_back_from((select max(taken_at) from private.backups))')
    const after = await counts()
    for (const [name, n] of Object.entries(before)) expect(after[name], name).toBeGreaterThanOrEqual(n)
    expect((await sql('select name from profiles where id = $1', [id('joel')]))[0].name).toBe('Joel now')
    // They can sign in again with their own password.
    expect((await sql('select count(*)::int n from auth.identities where user_id = $1', [id('ivy')]))[0].n).toBe(1)
    await sql(`update profiles set name = 'joel' where id = $1`, [id('joel')])
  })
  test('one person can be put back alone', async () => {
    await sql(`delete from auth.users where id = any ($1)`, [[id('ivy'), id('olive')]])
    await sql('select * from private.put_back_from((select max(taken_at) from private.backups), $1)', [id('ivy')])
    expect((await sql('select name from profiles where id = any ($1)', [[id('ivy'), id('olive')]])).map((p) => p.name)).toEqual(['ivy'])
    await sql('select * from private.put_back_from((select max(taken_at) from private.backups))')
  })
  test('one person comes back with the prayers others said for them', async () => {
    const [{ id: request }] = await sql(`select id from prayer_requests where person_id = $1 limit 1`, [id('ivy')]).then((r) => r.length ? r
      : sql(`insert into prayer_requests (person_id, cell_id, body) values ($1, $2, 'For my exams') returning id`, [id('ivy'), world.cells.Cedar]))
    for (const who of ['joel', 'olive']) await sql('insert into prayers (request_id, person_id) values ($1, $2) on conflict do nothing', [request, id(who)])
    await sql(`insert into prayer_updates (request_id, words) values ($1, 'It went well')`, [request])
    const count = async () => (await sql('select (select count(*) from prayers where request_id = $1)::int + (select count(*) from prayer_updates where request_id = $1)::int n', [request]))[0].n
    const before = await count()
    expect(before).toBeGreaterThanOrEqual(2)
    await sql('select private.take_backup()')
    await sql('delete from auth.users where id = $1', [id('ivy')])
    expect(await count()).toBe(0)
    await sql(`select * from private.put_back_from(${LAST}, $1)`, [id('ivy')])
    expect(await count()).toBe(before)
  })
  test('what hung on something that is still gone is left out, and it says so', async () => {
    await sql(`insert into quiz_answers (person_id, question_id, picked) select $1, id, 1 from quiz_questions limit 1 on conflict do nothing`, [id('ivy')])
    await sql('select private.take_backup()')
    await sql('delete from auth.users where id = $1', [id('ivy')])
    await sql('delete from quizzes')
    await sql('delete from events')
    const back = await sql(`select * from private.put_back_from(${LAST}, $1)`, [id('ivy')])
    expect(back.map((r) => r.name)).toContain('left out: public.quiz_answers')
    expect(await sql('select name from profiles where id = $1', [id('ivy')])).toEqual([{ name: 'ivy' }])
    expect(await orphans()).toEqual([])
    await sql(`select * from private.put_back_from(${LAST})`)
    expect(await orphans()).toEqual([])
  })
  test('someone who has joined again since is not put back beside themselves', async () => {
    const [{ email }] = await sql('select email from auth.users where id = $1', [id('ivy')])
    await sql('delete from auth.users where id = $1', [id('ivy')])
    const again = '00000000-0000-4000-8000-00000000a9a1'
    await sql(`insert into auth.users (id, instance_id, aud, role, email) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2)`, [again, email])
    const old = () => sql('select name from profiles where id = $1', [id('ivy')])
    try {
      await expect(sql(`select * from private.put_back_from(${LAST}, $1)`, [id('ivy')])).rejects.toThrow('Nothing put back')
      expect(await old()).toEqual([])
      await sql(`select * from private.put_back_from(${LAST})`)
      expect(await old()).toEqual([])
      expect(await orphans()).toEqual([])
    } finally { await sql('delete from auth.users where id = $1', [again]) }
    await sql(`select * from private.put_back_from(${LAST})`)
    expect(await old()).toEqual([{ name: 'ivy' }])
  })
  test('a downloaded file in a new project: what the script writes runs as it is, and links can be made after it', async () => {
    await sql(`update profiles set name = 'olive o''hara' where id = $1`, [id('olive')])
    const folder = mkdtempSync(join(tmpdir(), 'backup-'))
    try {
      const file = join(folder, 'copy.backup')
      writeFileSync(file, await lock(JSON.stringify(await download()), 'a long password 1', 1000))
      expect(spawnSync('node', ['scripts/open-backup.js', file], { input: 'a long password 1\n', encoding: 'utf8' })).toMatchObject({ status: 0 })
      await sql('delete from auth.users where id = $1', [id('olive')])
      // A new project starts numbering its log at 1.
      await sql(`begin; set local session_replication_role = replica; delete from activity_log; select setval('activity_log_id_seq', 1, false); commit`)
      await sql(readFileSync(`${file}.sql`, 'utf8'))
    } finally { rmSync(folder, { recursive: true }) }
    expect(await sql('select name from profiles where id = $1', [id('olive')])).toEqual([{ name: "olive o'hara" }])
    expect(await ok(as('gabriel').rpc('create_password_link', { p_person: id('olive') }))).toMatch(/^[0-9a-f]{64}$/)
    await sql(`update profiles set name = 'olive' where id = $1`, [id('olive')])
  })
  test('a downloaded file can be put back too, and those people choose a new password with a link', async () => {
    const { tables } = await download()
    await sql('delete from auth.users where id = $1', [id('olive')])
    await sql('select * from private.put_back($1)', [JSON.stringify(tables)])
    expect(await sql('select name from profiles where id = $1', [id('olive')])).toEqual([{ name: 'olive' }])
    expect(await ok(as('gabriel').rpc('create_password_link', { p_person: id('olive') }))).toMatch(/^[0-9a-f]{64}$/)
  })
})
