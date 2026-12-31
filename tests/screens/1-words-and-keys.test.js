import { readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import en from '../../src/text/en.js'
import zh from '../../src/text/zh.js'
import { books } from '../../src/text/books.js'
import { verses } from '../../src/text/verses.js'
import { dateRange, endsAt, meetingShort, dayAfter, dayMonth, dayMonthShort, weekdayNamed, isSaturday, monthTitle, serviceTitle, endDay, nextSunday, dayBefore, dayTitle, fromInputs, inputDate, inputTime, mayBeUnder18, meetingTime, shortDate, today, weekdayOf } from '../../src/lib/dates.js'
import { firstName } from '../../src/lib/names.js'
import { isPublicKey } from '../../src/lib/publicKey.js'

const jwt = (role) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.x`

describe('English and Chinese', () => {
  test('have the same entries, with the same blanks to fill', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    const blanks = (s) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort()
    for (const key of Object.keys(en)) expect(blanks(zh[key]), key).toEqual(blanks(en[key]))
  })
  test('no name is used twice, where the second would replace the first', () => {
    for (const lang of ['en', 'zh']) {
      const bare = readFileSync(`src/text/${lang}.js`, 'utf8').replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''").replace(/\/\/.*/g, '')
      const names = [...bare.matchAll(/(\w+):/g)].map((m) => m[1])
      expect(names.length).toBeGreaterThan(300)
      expect(names.filter((n, i) => names.indexOf(n) !== i), lang).toEqual([])
    }
  })
  test('every name a screen asks for has words', () => {
    const used = readdirSync('src', { recursive: true }).filter((f) => /\.jsx?$/.test(f) && !f.startsWith('text')).flatMap((f) =>
      [...readFileSync(`src/${f}`, 'utf8').matchAll(/\bt\('(\w+)'/g)].map((m) => m[1]))
    expect(used.length).toBeGreaterThan(300)
    expect([...new Set(used)].filter((key) => !(key in en))).toEqual([])
  })
  test('every action the database logs has words', () => {
    const rules = readdirSync('supabase/migrations').map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n')
    // Parent approval was taken out before any of these had been logged.
    const gone = ['parent_link_made', 'parent_phone_changed', 'parent_approved', 'parent_declined', 'marked_under_18']
    const logged = [...rules.matchAll(/private\.log\('(\w+)'/g)].map((m) => m[1]).filter((action) => !gone.includes(action))
    expect(logged.length).toBeGreaterThan(8)
    for (const action of logged) expect(Object.keys(en).some((k) => k === `log_${action}` || k.startsWith(`log_${action}_`)), action).toBe(true)
  })
})

describe('Secret keys', () => {
  test('only public keys are accepted', () => {
    expect(isPublicKey('sb_publishable_abc')).toBe(true)
    expect(isPublicKey(jwt('anon'))).toBe(true)
    for (const bad of ['sb_secret_abc', jwt('service_role'), '', undefined, 'nonsense']) expect(isPublicKey(bad), bad).toBe(false)
  })
  test('the build stops if it is given a secret key, or any other VITE_ value', () => {
    const run = (env) => spawnSync('npx', ['vite', 'build', '--outDir', 'dist-refused'], { encoding: 'utf8', env: { ...process.env, VITE_SUPABASE_URL: 'https://x.supabase.co', ...env } })
    for (const key of ['sb_secret_abc', jwt('service_role')]) {
      const out = run({ VITE_SUPABASE_PUBLISHABLE_KEY: key })
      expect(out.status).not.toBe(0)
      expect(out.stderr).toContain('never a secret one')
    }
    const extra = run({ VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc', VITE_MAIL_PASSWORD: 'x' })
    expect(extra.status).not.toBe(0)
    expect(extra.stderr).toContain('VITE_MAIL_PASSWORD')
  })
  test("Vercel's own values do not stop the build", () => {
    const out = spawnSync('npx', ['vite', 'build', '--outDir', 'dist-refused'], {
      encoding: 'utf8',
      env: { ...process.env, VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc', VITE_VERCEL_ENV: 'production', VITE_VERCEL_URL: 'x.vercel.app' },
    })
    expect(out.status, out.stderr).toBe(0)
  })
})

describe('Dates are Malaysian, whatever the phone is set to', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-30T17:30:00Z') })) // 1:30 am on Thursday 31 December
  afterEach(() => vi.useRealTimers())
  test('today and this week', () => {
    expect(today('en')).toBe('Thu, 31 December')
    expect(today('zh-Hans')).toBe('12 月 31 日，周四')
    expect(meetingTime('2026-12-31T12:00:00Z', 'en')).toBe('8:00 pm today')
    expect([dayMonthShort('2026-11-27', 'en'), dayMonthShort('2026-11-27', 'zh-Hans')]).toEqual(['27 Nov', '11 月 27 日'])
    expect([dayMonthShort('2025-11-27', 'en'), dayMonthShort('2025-11-27', 'zh-Hans')]).toEqual(['27 Nov 2025', '2025 年 11 月 27 日'])
    expect(meetingTime('2027-01-01T12:00:00Z', 'en')).toBe('8:00 pm tomorrow')
    expect(meetingTime('2027-01-02T12:00:00Z', 'en')).toBe('8:00 pm this Saturday')
    expect(meetingTime('2027-01-08T12:00:00Z', 'en')).toBe('8:00 pm, Fri 8 January')
    expect(meetingTime('2027-01-02T12:00:00Z', 'zh-Hans')).toBe('星期六晚上 8:00')
    expect(shortDate('2027-01-08T12:00:00Z', 'zh-Hans')).toBe('1 月 8 日，周五')
  })
  test('the cell on Home shows the date once it is not in the next week', () => {
    expect([meetingShort('2027-01-01T12:00:00Z', 'en'), meetingShort('2027-01-01T12:00:00Z', 'zh-Hans')]).toEqual(['Fri, 8:00 pm', '周五晚上 8:00'])
    expect(meetingShort('2027-01-06T12:00:00Z', 'en')).toBe('Wed, 8:00 pm')
    expect([meetingShort('2027-01-07T12:00:00Z', 'en'), meetingShort('2027-01-07T12:00:00Z', 'zh-Hans')]).toEqual(['Thu 7 January, 8:00 pm', '1 月 7 日，周四晚上 8:00'])
  })
  test('something ending today or tomorrow says when', () => {
    expect([endsAt('2026-12-31T13:00:00Z', 'en'), endsAt('2026-12-31T13:00:00Z', 'zh-Hans')]).toEqual(['today, 9:00 pm', '今天晚上 9:00'])
    expect(endsAt('2027-01-01T13:00:00Z', 'en')).toBe('tomorrow, 9:00 pm')
    expect(endsAt('2027-01-03T13:00:00Z', 'en')).toBe(endDay('2027-01-03T13:00:00Z', 'en'))
  })
  test('what a leader types is what is stored', () => {
    const at = fromInputs('2027-01-01', '20:00')
    expect(at).toBe('2027-01-01T12:00:00.000Z')
    expect([inputDate(at), inputTime(at)]).toEqual(['2027-01-01', '20:00'])
    expect(inputTime(fromInputs('2027-01-01', '00:05'))).toBe('00:05')
  })
  test('under 18 matches the database rule', () => {
    expect([mayBeUnder18(2008), mayBeUnder18(2007)]).toEqual([true, false])
  })
})

describe("Today's verse", () => {
  // The same sum as in src/lib/verse.js, which needs a browser to load.
  const at = (day) => verses[(Date.parse(`2028-${day.slice(5)}`) - Date.parse('2028-01-01')) / 864e5]
  test('there is a different one for every date, in both languages', () => {
    expect(verses.length).toBe(366)
    expect(new Set(verses.map(([book, place]) => `${book} ${place}`)).size).toBe(366)
    for (const [book, place, en, zh] of verses) {
      expect(books[book], book).toHaveLength(3)
      expect(place).toMatch(/^\d+:\d+(-\d+)?$/)
      // Whole sentences, and short enough for the Home screen.
      expect(en, place).toMatch(/^[“‘]?[A-Z].*[.!?][”’]*$/)
      expect(zh, place).toMatch(/^[“‘]?[\u4e00-\u9fff].*[。！？][”’]*$/)
      expect(en.length, place).toBeLessThanOrEqual(140)
      expect(zh.length, place).toBeLessThanOrEqual(60)
      expect(en + zh, place).not.toMatch(/[[\]]/)
    }
  })
  test('a date keeps its verse from year to year, leap years too', () => {
    expect(at('2026-12-30').slice(0, 2)).toEqual(['MAT', '18:20']) // as in the design
    expect(at('2028-12-25').slice(0, 2)).toEqual(['LUK', '2:11'])
    expect(at('2027-12-25')).toBe(at('2028-12-25'))
    expect(at('2027-03-01')).toBe(at('2028-03-01'))
    expect(at('2028-02-29')).not.toBe(at('2028-03-01'))
  })
  test('days are named and counted back across a new year', () => {
    expect(dayTitle('2026-12-30', 'en')).toBe('Wednesday, 30 December')
    expect(dayTitle('2026-12-30', 'zh-Hans')).toBe('12 月 30 日，星期三')
    expect(dayBefore('2027-01-02', 6)).toBe('2026-12-27')
    expect(weekdayOf('2026-12-27', 'en')).toBe('Sun')
  })
})

describe('Quiz', () => {
  test('all 66 books are there, with both names', () => {
    expect(Object.keys(books).length).toBe(66)
    expect(Object.values(books).reduce((sum, [,, chapters]) => sum + chapters, 0)).toBe(1189)
    // The same shape as the check in the database.
    for (const code of Object.keys(books)) expect(code).toMatch(/^[1-3]?[A-Z]{2,3}$/)
  })
  test('when it ends is said the short way', () => {
    vi.useFakeTimers({ now: new Date('2026-12-30T17:30:00Z') }) // Thursday 31 December in Malaysia
    const at = (day) => [endDay(`${day}T13:00:00Z`, 'en'), endDay(`${day}T13:00:00Z`, 'zh-Hans')]
    expect(at('2026-12-31')).toEqual(['today', '今天'])
    expect(at('2027-01-03')).toEqual(['Sunday', '周日'])
    expect(at('2026-12-30')).toEqual(['yesterday', '昨天'])
    expect(at('2027-01-10')).toEqual(['10 January', '1 月 10 日'])
    // Four days or more to write it.
    expect(nextSunday()).toBe('2027-01-10T13:00:00.000Z')
    vi.useRealTimers()
  })
})

test('worship days are named as in the designs', () => {
  expect([serviceTitle('2027-01-02', 'en'), dayMonth('2027-01-16', 'en'), monthTitle('2027-01-02', 'en')]).toEqual(['Saturday 2 January', '16 January', 'January 2027'])
  expect([dayMonth('2027-01-16', 'zh-Hans'), monthTitle('2027-01-02', 'zh-Hans')]).toEqual(['1 月 16 日', '2027 年 1 月'])
  expect([isSaturday('2027-01-02'), isSaturday('2027-01-03'), dayAfter('2026-12-30', 3)]).toEqual([true, false, '2027-01-02'])
})

test('event dates are said the short way, with the year only when it is far off', () => {
  vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z') })
  const say = (from, to) => [dateRange(from, to, 'en'), dateRange(from, to, 'zh-Hans')]
  expect(say('2027-06-04T07:00:00Z', '2027-06-06T06:00:00Z')).toEqual(['4 to 6 June', '6 月 4 日至 6 日'])
  expect(say('2027-06-30T07:00:00Z', '2027-07-02T06:00:00Z')).toEqual(['30 June to 2 July', '6 月 30 日至 7 月 2 日'])
  expect(say('2027-01-08T12:00:00Z', '2027-01-08T14:00:00Z')).toEqual(['Fri 8 January, 8:00 pm', '1 月 8 日，周五晚上 8:00'])
  expect(say('2027-12-04T07:00:00Z', '2027-12-06T06:00:00Z')).toEqual(['4 to 6 December 2027', '2027 年 12 月 4 日至 6 日'])
  // An evening past midnight is one evening. A camp over New Year has both years.
  expect(say('2027-01-08T12:00:00Z', '2027-01-08T17:00:00Z')).toEqual(['Fri 8 January, 8:00 pm', '1 月 8 日，周五晚上 8:00'])
  expect(say('2027-01-08T12:00:00Z', '2027-01-09T01:00:00Z')[0]).toBe('8 to 9 January')
  expect(say('2027-12-30T07:00:00Z', '2028-01-02T06:00:00Z')[0]).toBe('30 December 2027 to 2 January 2028')
  expect([weekdayNamed(0, 'en'), weekdayNamed(6, 'zh-Hans')]).toEqual(['Sunday', '星期六'])
  vi.useRealTimers()
})

test('greetings use a first name only when it is clear', () => {
  expect(['Joel Tan', 'Tan Wei Ming', 'Gabriel'].map(firstName)).toEqual(['Joel', 'Tan Wei Ming', 'Gabriel'])
})
