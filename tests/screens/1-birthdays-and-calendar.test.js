// Sums that need no browser: when a birthday falls, the calendar file and link, and the figures on the trends page.
import { describe, expect, test } from 'vitest'
import { comingUp, daysIn, nextBirthday } from '../../src/lib/birthdays.js'
import { calendarFile, googleLink } from '../../src/lib/calendar.js'
import { lately, scale } from '../../src/lib/trends.js'

describe('Birthdays', () => {
  const next = (month, day, today) => nextBirthday({ month, day }, today)
  test('the next one counts today, and goes over a new year', () => {
    expect([next(12, 31, '2026-12-31'), next(1, 1, '2026-12-31'), next(12, 30, '2026-12-31')]).toEqual(['2026-12-31', '2027-01-01', '2027-12-30'])
  })
  test('29 February is kept on the 28th in other years', () => {
    expect([next(2, 29, '2027-02-01'), next(2, 29, '2027-02-28'), next(2, 29, '2027-03-01'), next(2, 29, '2028-02-28'), next(2, 29, '2100-01-01')])
      .toEqual(['2027-02-28', '2027-02-28', '2028-02-29', '2028-02-29', '2100-02-28'])
    expect(next(2, 28, '2028-02-29')).toBe('2029-02-28')
  })
  test('only the next 30 days, soonest first', () => {
    const all = [['Far', 1, 31], ['Last', 1, 30], ['Zoe', 1, 5], ['Amy', 1, 5], ['Now', 12, 31], ['Gone', 12, 30]].map(([name, month, day]) => ({ name, month, day }))
    expect(comingUp(all, '2026-12-31').map((b) => `${b.name} ${b.on}`)).toEqual(['Now 2026-12-31', 'Amy 2027-01-05', 'Zoe 2027-01-05', 'Last 2027-01-30'])
  })
  test('each month offers its own days, as the database has it', () => {
    expect(Array.from({ length: 12 }, (_, i) => daysIn(i + 1))).toEqual([31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])
    expect(daysIn('')).toBe(31)
  })
})

describe('The calendar file', () => {
  const NOW = Date.parse('2026-12-31T08:00:00.123Z')
  const item = { uid: 'meeting-1', title: 'Lantern cell', start: '2027-01-01T12:00:00+00:00', end: '2027-01-01T14:00:00.000Z', place: 'Lantern house' }
  const lines = (file) => file.replace(/\r\n /g, '').split('\r\n')
  test('is exactly what calendars expect', () => {
    expect(calendarFile([item], NOW)).toBe(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Glow Gen//Glow Gen//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', 'UID:meeting-1@glowgen',
      'DTSTAMP:20261231T080000Z', 'DTSTART:20270101T120000Z', 'DTEND:20270101T140000Z', 'SUMMARY:Lantern cell', 'LOCATION:Lantern house', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'))
  })
  test('has no place when there is none, and holds a service and its rehearsal', () => {
    const file = calendarFile([{ ...item, place: '' }, { ...item, uid: 'rehearsal-1' }], NOW)
    expect(file.match(/LOCATION/g)).toHaveLength(1)
    expect(lines(file).filter((l) => l.startsWith('UID'))).toEqual(['UID:meeting-1@glowgen', 'UID:rehearsal-1@glowgen'])
  })
  test('commas, semicolons, backslashes and new lines are part of the words', () => {
    expect(lines(calendarFile([{ ...item, title: 'Bring a, b; c\\n\nand d' }], NOW))).toContain('SUMMARY:Bring a\\, b\\; c\\\\n\\nand d')
  })
  test('nothing written in a title can add a line of its own', () => {
    for (const cut of ['\r\n', '\n', '\r', '\u2028', '\u0085', '\u000b']) {
      const file = calendarFile([{ ...item, title: `Camp${cut}END:VEVENT${cut}BEGIN:VALARM${cut}ATTACH:https://evil.example`, place: `Here${cut}URL:https://evil.example` }], NOW)
      expect(file.replaceAll('\r\n', '')).not.toMatch(/[\r\n\u2028\u0085\u000b]/)
      expect(lines(file).map((l) => l.split(':')[0]).filter(Boolean)).toEqual(['BEGIN', 'VERSION', 'PRODID', 'CALSCALE', 'BEGIN', 'UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'SUMMARY', 'LOCATION', 'END', 'END'])
    }
  })
  test('no line is over 75 bytes, in Chinese and with emoji too, and no letter is cut in half', () => {
    for (const title of ['灯笼小组聚会，一起读马可福音。'.repeat(8), 'a'.repeat(300), `x${'🎂'.repeat(60)}`, 'é'.repeat(100)]) {
      const file = calendarFile([{ ...item, title }], NOW)
      for (const line of file.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75)
      expect(file).not.toContain('\ufffd')
      expect(Buffer.from(file).toString()).toBe(file)
      expect(lines(file)).toContain(`SUMMARY:${title}`)
    }
  })
  test('the Google link carries the same, and nothing else', () => {
    const link = new URL(googleLink({ ...item, title: '营会 & more\n&dates=x' }))
    expect(link.origin + link.pathname).toBe('https://calendar.google.com/calendar/render')
    expect(Object.fromEntries(link.searchParams)).toEqual({ action: 'TEMPLATE', text: '营会 & more\n&dates=x', dates: '20270101T120000Z/20270101T140000Z', location: 'Lantern house' })
    expect(googleLink({ ...item, place: '' })).not.toContain('location')
  })
})

describe('Trends', () => {
  const met = (...came) => came.map(([here, total]) => ({ here, total }))
  test('the last four meetings against the four before', () => {
    expect(lately(met([1, 2], [2, 2]))).toEqual({ n: 2, now: 75, before: null })
    expect(lately(met([0, 9], [1, 10], [1, 10], [1, 10], [1, 10], [2, 10], [3, 10], [2, 10], [3, 10]))).toEqual({ n: 4, now: 25, before: 10 })
    expect(lately(met([0, 0], [0, 0]))).toEqual({ n: 2, now: null, before: null })
  })
  test('the scale is a round number with a whole one halfway', () => {
    expect([0, 1, 3, 10, 11, 20, 47].map(scale)).toEqual([2, 2, 4, 10, 20, 20, 50])
  })
})
