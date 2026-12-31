import { dayAfter } from './dates.js'

export const daysIn = (month) => (month ? [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] : 31)

const two = (n) => String(n).padStart(2, '0')
const leap = (year) => new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1
// The next day it falls on, today included. 29 February is kept on the 28th in other years.
export function nextBirthday({ month, day }, today) {
  const on = (year) => `${year}-${two(month)}-${two(month === 2 && day === 29 && !leap(year) ? 28 : day)}`
  const year = Number(today.slice(0, 4))
  return on(year) >= today ? on(year) : on(year + 1)
}

// The ones in the next 30 days, soonest first.
export const comingUp = (birthdays, today) => birthdays.map((b) => ({ ...b, on: nextBirthday(b, today) }))
  .filter((b) => b.on <= dayAfter(today, 30)).sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name))
