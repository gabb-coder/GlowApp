// Phone notifications: who is told, what gets out, and that only the sending program can fetch them.
import { createECDH, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { as, expectRefused, id, ok, sql, world } from './world.js'
import { send } from '../../supabase/functions/push/send.js'
import { message } from '../../supabase/functions/push/words.js'
import { decrypt } from './decrypt.js'

const were = await sql('select key, is_on from feature_switches')
const switched = (on, keys) => sql('update feature_switches set is_on = $1 where key = any($2)', [on, keys])
const door = (await sql(`select decrypted_secret s from vault.decrypted_secrets where name = 'push_door'`))[0].s

// The real thing in the browser makes the same two keys.
function newPhone(n) {
  const keys = createECDH('prime256v1')
  keys.generateKeys()
  const auth = randomBytes(16)
  return { keys, auth, args: { p_endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p_p256dh: keys.getPublicKey('base64url'), p_auth: auth.toString('base64url') } }
}
const phones = Object.fromEntries(['joel', 'hannah', 'rachel', 'olive', 'gabriel'].map((who) => [who, newPhone(who)]))
const waiting = () => sql(`select p.name, n.kind from private.notices n join profiles p on p.id = n.person_id order by 1, 2`)
const names = async () => (await waiting()).map((w) => w.name)

// The program signs in with the server key, which only the server has.
const server = createClient(world.url, world.serverKey, { auth: { persistSession: false } })
const call = async (name, args) => ok(server.rpc(name, args))

beforeAll(() => switched(true, ['notifications', 'cell_groups', 'events_and_camp', 'quiz']))
beforeEach(async () => { for (const [who, phone] of Object.entries(phones)) await ok(as(who).rpc('save_phone', phone.args)) })
afterEach(async () => { await sql('delete from private.phones'); await sql('delete from private.notices'); await sql('delete from private.notice_choices') })
afterAll(async () => { for (const { key, is_on } of were) await switched(is_on, [key]) })

const meeting = async (days = 3) => (await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, now() + make_interval(days => $2, mins => 7)) returning id`, [world.cells.Lantern, days]))[0].id
const cancel = (who, m) => ok(as(who).from('cell_meetings').update({ cancelled_at: new Date().toISOString() }).eq('id', m))
const daytime = () => sql('update private.notices set send_at = now()')

describe('phones', () => {
  test('nobody without an open account can add one, and nobody at all while notifications are off, except developers', async () => {
    for (const who of ['nobody', 'stranger', 'sam', 'pat']) {
      for (const [name, args] of [['save_phone', newPhone('x').args], ['my_notices', { p_endpoint: '' }], ['choose_notices', { p_not_wanted: [] }], ['test_notice', {}]]) {
        await expectRefused(as(who).rpc(name, args))
      }
    }
    await switched(false, ['notifications'])
    try {
      await expectRefused(as('joel').rpc('save_phone', phones.joel.args))
      await expectRefused(as('rachel').rpc('test_notice'))
      await ok(as('gabriel').rpc('save_phone', phones.gabriel.args))
    } finally { await switched(true, ['notifications']) }
  })
  test('only the addresses of real push services are taken, so the server cannot be sent anywhere else', async () => {
    for (const bad of ['https://example.com/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.example.com/x', 'https://fcm.googleapis.com@example.com/x', 'https://127.0.0.1/x', 'https://evilpush.services.mozilla.com.x/y',
      'https://fcm.googleapis.com/a b', 'https://notify.windows.com.evil.test/x', 'https://x#.notify.windows.com/x']) {
      const { error } = await as('joel').rpc('save_phone', { ...phones.joel.args, p_endpoint: bad })
      expect(error?.code, bad).toBe('23514')
    }
    for (const good of ['https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-pn1p.notify.windows.com/w/?token=a%2b']) {
      await ok(as('joel').rpc('save_phone', { ...phones.joel.args, p_endpoint: good }))
    }
  })
  test('nobody can see or take away someone else\'s phone, or read what is stored', async () => {
    expect((await ok(as('joel').rpc('my_notices', { p_endpoint: phones.hannah.args.p_endpoint }))).on).toBe(false)
    expect((await ok(as('joel').rpc('my_notices', { p_endpoint: phones.joel.args.p_endpoint }))).on).toBe(true)
    await as('joel').rpc('forget_phone', { p_endpoint: phones.hannah.args.p_endpoint })
    expect(await sql('select 1 from private.phones where person_id = $1', [id('hannah')])).toHaveLength(1)
    for (const table of ['phones', 'notices', 'notice_choices', 'push_key']) expect((await as('gabriel').schema('private').from(table).select()).error).not.toBeNull()
  })
  test('a phone someone else turns them on for stops telling the first person', async () => {
    await ok(as('hannah').rpc('save_phone', phones.joel.args))
    expect(await sql('select person_id from private.phones where endpoint = $1', [phones.joel.args.p_endpoint])).toEqual([{ person_id: id('hannah') }])
  })
  test('ten at most, and the newest stays', async () => {
    for (let n = 0; n < 11; n++) await ok(as('joel').rpc('save_phone', newPhone(`many${n}`).args))
    const kept = (await sql('select endpoint from private.phones where person_id = $1', [id('joel')])).map((p) => p.endpoint)
    expect(kept).toHaveLength(10)
    expect(kept.some((e) => e.endsWith('many10'))).toBe(true)
  })
  test('signing out ends it', async () => {
    const other = createClient(world.url, world.key, { auth: { persistSession: false, autoRefreshToken: false } })
    await ok(other.auth.signInWithPassword({ email: 'joel@example.com', password: world.password }))
    await ok(other.rpc('save_phone', newPhone('second').args))
    expect(await sql('select 1 from private.phones where person_id = $1', [id('joel')])).toHaveLength(2)
    await other.auth.signOut({ scope: 'local' })
    expect(await sql('select 1 from private.phones where person_id = $1', [id('joel')])).toHaveLength(1)
  })
})

describe('who is told', () => {
  test('a cancelled meeting: people in that cell with a phone, not whoever cancelled it, and nobody in another cell', async () => {
    await cancel('rachel', await meeting())
    expect(await waiting()).toEqual(['gabriel', 'hannah', 'joel'].map((name) => ({ name, kind: 'meeting_cancelled' })))
  })
  test('not someone paused, or who does not want to hear about it, or when the part is off', async () => {
    await ok(as('hannah').rpc('choose_notices', { p_not_wanted: ['cell'] }))
    await cancel('rachel', await meeting())
    expect(await names()).toEqual(['gabriel', 'joel'])
    await sql('delete from private.notices')
    await switched(false, ['cell_groups'])
    try { await cancel('gabriel', await meeting()); expect(await names()).toEqual([]) } finally { await switched(true, ['cell_groups']) }
    await switched(false, ['notifications'])
    try { await cancel('rachel', await meeting()); expect(await names()).toEqual(['gabriel']) } finally { await switched(true, ['notifications']) }
  })
  test('one that is over, or has started, tells nobody', async () => {
    await cancel('rachel', await meeting(-1))
    expect(await waiting()).toEqual([])
  })
  test('the evening before: everyone who has not said "not this week"', async () => {
    const [{ id: m }] = await sql(`insert into cell_meetings (cell_id, starts_at) values ($1, (private.today() + 1 + time '20:03') at time zone 'Asia/Kuala_Lumpur') returning id`, [world.cells.Lantern])
    await ok(as('hannah').from('meeting_replies').insert({ meeting_id: m, answer: 'not_this_week' }))
    await sql('select private.remind_cells_and_events()')
    await sql('select private.remind_cells_and_events()') // twice does no harm
    expect(await names()).toEqual(['gabriel', 'joel', 'rachel'])
    await sql('delete from cell_meetings where id = $1', [m])
  })
  test('someone being removed or paused at that very moment is passed over, and everyone else still hears', async () => {
    const m = await meeting()
    const other = new pg.Client({ connectionString: world.db })
    await other.connect()
    try {
      await other.query('begin')
      await other.query('select 1 from profiles where id = $1 for update', [id('hannah')])
      expect(await Promise.race([cancel('rachel', m).then(() => 'done'), new Promise((r) => setTimeout(() => r('still waiting'), 3000))])).toBe('done')
    } finally { await other.query('rollback'); await other.end() }
    expect(await names()).toEqual(['gabriel', 'joel'])
  })
  test('nothing that fails here stops the change itself', async () => {
    const m = await meeting()
    await sql('alter table private.notices rename to notices_away')
    try { await cancel('rachel', m) } finally { await sql('alter table private.notices_away rename to notices') }
    expect((await sql('select cancelled_at is not null c from cell_meetings where id = $1', [m]))[0].c).toBe(true)
  })
  test('at night it waits for the morning', async () => {
    const at = async (time) => (await sql(`select to_char(private.waking(($1)::timestamptz) at time zone 'Asia/Kuala_Lumpur', 'DD HH24:MI') w`, [time]))[0].w
    expect(await at('2027-01-05 21:59+08')).toBe('05 21:59')
    expect(await at('2027-01-05 22:00+08')).toBe('06 07:30')
    expect(await at('2027-01-06 07:29+08')).toBe('06 07:30')
    expect(await at('2027-01-06 07:30+08')).toBe('06 07:30')
  })
})

describe('sending', () => {
  // Nothing is sent at night, so for these it is daytime, whenever they are run.
  let waking
  beforeAll(async () => {
    waking = (await sql(`select pg_get_functiondef('private.waking'::regproc) f`))[0].f
    await sql(`create or replace function private.waking(p_at timestamptz) returns timestamptz language sql stable set search_path = '' as $$ select p_at $$`)
  })
  afterAll(() => sql(waking))
  test('only the program gets in: not the app, not a developer, and not without the secret', async () => {
    await cancel('rachel', await meeting())
    await daytime()
    for (const who of ['nobody', 'joel', 'gabriel']) {
      await expectRefused(as(who).rpc('take_notices', { p_door: door }))
      await expectRefused(as(who).rpc('settle_notices', { p_door: door, p_done: [], p_gone: [] }))
      await expectRefused(as(who).rpc('keep_push_key', { p_door: door, p_key: {}, p_public: 'x' }))
    }
    for (const wrong of [null, '', 'guess']) await expectRefused(server.rpc('take_notices', { p_door: wrong }))
  })
  test('each phone gets words only it can read, in its own language, and nothing is sent twice', async () => {
    await sql(`update profiles set language = 'zh-Hans' where id = $1`, [id('hannah')])
    await cancel('rachel', await meeting())
    await daytime()
    const got = {}
    const post = async (url, { headers, body }) => {
      const who = url.split('/').at(-1)
      expect(headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/)
      got[who] = JSON.parse(decrypt(Buffer.from(body), phones[who].keys, phones[who].auth))
      return new Response(null, { status: 201 })
    }
    try {
      expect(await send(call, door, post)).toBe(3)
      expect(Object.keys(got).sort()).toEqual(['gabriel', 'hannah', 'joel'])
      expect(got.joel).toMatchObject({ title: 'Lantern cell', url: '/cell' })
      expect(got.joel.body).toMatch(/is cancelled\.$/)
      expect(got.hannah.body).toMatch(/取消了。$/)
      expect(await send(call, door, post)).toBe(0)
      expect(await waiting()).toEqual([])
    } finally { await sql(`update profiles set language = 'en' where id = $1`, [id('hannah')]) }
  })
  test('the signing key is made once, kept in the vault and never given to the app', async () => {
    await send(call, door, async () => new Response(null, { status: 201 }))
    const key = async () => (await sql(`select decrypted_secret s from vault.decrypted_secrets where name = 'push_key'`)).map((r) => r.s)
    const first = await key()
    expect(first).toHaveLength(1)
    await call('keep_push_key', { p_door: door, p_key: { d: 'other' }, p_public: 'other' })
    expect(await key()).toEqual(first)
    const mine = await ok(as('gabriel').rpc('my_notices', { p_endpoint: '' }))
    expect(mine.key).toMatch(/^[\w-]{87}$/)
    expect(JSON.stringify(mine)).not.toContain(JSON.parse(first[0]).d)
  })
  test('a phone that has switched them off is forgotten, and a failure is tried again, three times at most', async () => {
    await cancel('rachel', await meeting())
    await daytime()
    await send(call, door, async (url) => new Response(null, { status: url.endsWith('joel') ? 410 : url.endsWith('hannah') ? 500 : 201 }))
    expect(await sql('select 1 from private.phones where person_id = $1', [id('joel')])).toEqual([])
    expect(await names()).toEqual(['hannah'])
    let tries = 1
    for (let n = 0; n < 4; n++) {
      await sql(`update private.notices set taken_at = now() - interval '6 minutes'`)
      await send(call, door, async () => { tries++; throw new Error('no connection') })
    }
    expect(tries).toBe(3)
    expect(await waiting()).toEqual([])
  })
  test('a second try that would come at night waits for the morning too, but a test does not', async () => {
    const [{ f: waking }] = await sql(`select pg_get_functiondef('private.waking'::regproc) f`)
    await cancel('rachel', await meeting())
    await ok(as('joel').rpc('test_notice'))
    await sql(`update private.notices set send_at = now() - interval '6 minutes', taken_at = now() - interval '6 minutes', tries = 1`)
    await sql(`create or replace function private.waking(p_at timestamptz) returns timestamptz language sql stable set search_path = '' as $$ select p_at + interval '9 hours' $$`)
    try {
      expect((await call('take_notices', { p_door: door })).notices.map((n) => n.kind)).toEqual(['test'])
    } finally { await sql(waking) }
    expect(await sql(`select 1 from private.notices where kind <> 'test' and send_at <= now() + interval '8 hours'`)).toEqual([])
    expect(await sql(`select 1 from private.notices where kind <> 'test'`)).toHaveLength(3)
  })
  test('what no longer holds is not sent', async () => {
    const none = async () => { let n = 0; await send(call, door, async () => { n++; return new Response(null, { status: 201 }) }); return n }
    const m = await meeting()
    await cancel('rachel', m)
    await daytime()
    // Changing cell takes their replies away, as it should, so put them back for the other tests.
    const replies = await sql('select * from meeting_replies')
    await sql(`update profiles set cell_id = $1 where id = $2`, [world.cells.Cedar, id('joel')])
    await ok(as('gabriel').rpc('set_paused', { p_person: id('hannah'), p_paused: true }))
    try { expect(await none()).toBe(1) } finally { // only the developer in Lantern
      await sql(`update profiles set cell_id = $1 where id = $2`, [world.cells.Lantern, id('joel')])
      await ok(as('gabriel').rpc('set_paused', { p_person: id('hannah'), p_paused: false }))
      await sql('update invite_codes set stopped_at = null')
      await sql('insert into meeting_replies select * from json_populate_recordset(null::meeting_replies, $1) on conflict do nothing', [JSON.stringify(replies)])
    }
  })
  test('nothing is sent from a copy of the database, because its address is not there', async () => {
    await ok(as('joel').rpc('test_notice'))
    const before = (await sql('select count(*)::int n from net.http_request_queue'))[0].n
    await sql('select private.wake_sender()')
    expect((await sql('select count(*)::int n from net.http_request_queue'))[0].n).toBe(before)
  })
  test('the words never give away a payment or a name on a locked phone', () => {
    const facts = { title: 'Camp', title_zh: '营会' }
    for (const kind of ['paid', 'receipt_again']) {
      for (const language of ['en', 'zh-Hans']) {
        const { body } = message({ kind, about: 'x', language, facts })
        expect(body).not.toMatch(/paid|payment|receipt|RM|付款|收据|钱/i)
      }
    }
  })
})
