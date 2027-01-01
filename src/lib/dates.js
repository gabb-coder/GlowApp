// Every time in the app is shown in Malaysian time, whatever the phone is set to.
const ZONE = 'Asia/Kuala_Lumpur'
const DAY = 864e5

const locale = (lang) => (lang === 'en' ? 'en-GB' : 'zh-CN')
const fmt = (lang, options) => (date) => new Intl.DateTimeFormat(locale(lang), { timeZone: ZONE, ...options }).format(new Date(date))

// 2027-01-01 and 20:00, as date and time inputs want them.
export const inputDate = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE }).format(new Date(date))
export const inputTime = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' }).format(new Date(date))
// Malaysia is always eight hours ahead, with no summer time.
export const fromInputs = (date, time) => new Date(`${date}T${time}:00+08:00`).toISOString()

const daysFromNow = (date) => Math.round((Date.parse(inputDate(date)) - Date.parse(inputDate(Date.now()))) / DAY)

export const weekday = (date, lang) => fmt(lang, { weekday: 'short' })(date)
export const dayNumber = (date) => Number(inputDate(date).slice(8))

export function time(date, lang) {
  const [h, m] = inputTime(date).split(':').map(Number)
  const clock = `${h % 12 || 12}:${String(m).padStart(2, '0')}`
  if (lang === 'en') return `${clock} ${h < 12 ? 'am' : 'pm'}`
  return `${h < 12 ? '上午' : h < 18 ? '下午' : '晚上'} ${clock}`
}

const longDay = (date, lang) => fmt(lang, { day: 'numeric', month: 'long' })(date).replace(/(\d+)(月|日)/g, '$1 $2').replace(/月(\d)/, '月 $1')

// "8:00 pm this Friday", "8:00 pm today" or "8:00 pm, Fri 15 January".
export function meetingTime(date, lang) {
  const days = daysFromNow(date)
  const day = fmt(lang, { weekday: 'long' })(date)
  if (lang === 'en') {
    const when = days === 0 ? ' today' : days === 1 ? ' tomorrow' : days > 1 && days < 7 ? ` this ${day}` : `, ${weekday(date, lang)} ${longDay(date, lang)}`
    return `${time(date, lang)}${when}`
  }
  const when = days === 0 ? '今天' : days === 1 ? '明天' : days > 1 && days < 7 ? day : `${longDay(date, lang)}，${weekday(date, lang)}`
  return `${when}${time(date, lang)}`
}

// "Fri, 8:00 pm", with the date once it is not in the next week: "Fri 15 January, 8:00 pm".
export function meetingShort(date, lang) {
  const day = daysFromNow(date) < 7 ? weekday(date, lang) : shortDate(date, lang)
  return `${day}${lang === 'en' ? ', ' : ''}${time(date, lang)}`
}

export function today(lang) {
  const now = Date.now()
  return lang === 'en' ? `${weekday(now, lang)}, ${longDay(now, lang)}` : `${longDay(now, lang)}，${weekday(now, lang)}`
}

// For a day written 2027-01-01, taken at noon so it stays the same day everywhere.
const noon = (day) => fromInputs(day, '12:00')
// "16 January", "Sat 16 January" and "January 2027".
export const dayMonth = (day, lang) => longDay(noon(day), lang)
export const shortDay = (day, lang) => shortDate(noon(day), lang)
export const monthTitle = (day, lang) => fmt(lang, { month: 'long', year: 'numeric' })(noon(day)).replace(/(\d+)(年|月)/g, '$1 $2').replace(/年(\d)/, '年 $1')
export const monthShort = (day, lang) => fmt(lang, { month: 'short' })(noon(day))
// "27 Nov", with the year once it is far enough away to wonder.
export function dayMonthShort(day, lang) {
  const far = Math.abs(daysFromNow(noon(day))) >= 300
  if (lang === 'en') return `${Number(day.slice(8))} ${monthShort(day, lang)}${far ? ` ${day.slice(0, 4)}` : ''}`
  return `${far ? `${day.slice(0, 4)} 年 ` : ''}${dayMonth(day, lang)}`
}
export const dayAfter = (day, ahead) => dayBefore(day, -ahead)
export const isSaturday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 6
// "Saturday 2 January", as the title of a service.
export const serviceTitle = (day, lang) => dayTitle(day, lang).replace(',', '')
export const weekdayOf = (day, lang) => weekday(noon(day), lang)
export const dayBefore = (day, ago) => inputDate(Date.parse(noon(day)) - ago * DAY)
export function dayTitle(day, lang) {
  const name = fmt(lang, { weekday: 'long' })(noon(day))
  return lang === 'en' ? `${name}, ${longDay(noon(day), lang)}` : `${longDay(noon(day), lang)}，${name}`
}

// "4 to 6 June", "30 June to 2 July", or "Fri 4 June, 8:00 pm" for something over in a day.
export function dateRange(start, end, lang) {
  const [from, to] = [inputDate(start), inputDate(end)]
  // An evening that runs past midnight is still one evening.
  const oneDay = inputDate(Date.parse(end) - 6 * 36e5) <= from
  // The year is said only when it is far enough away to wonder.
  const year = Math.abs(daysFromNow(start)) < 300 ? '' : lang === 'en' ? ` ${from.slice(0, 4)}` : `${from.slice(0, 4)} 年 `
  if (oneDay || from === to) return lang === 'en' ? `${shortDate(start, lang)}${year}, ${time(start, lang)}` : `${year}${shortDate(start, lang)}${time(start, lang)}`
  const sameMonth = from.slice(0, 7) === to.slice(0, 7)
  if (lang === 'en' && year && from.slice(0, 4) !== to.slice(0, 4)) return `${longDay(start, lang)}${year} to ${longDay(end, lang)} ${to.slice(0, 4)}`
  if (lang === 'en') return `${sameMonth ? dayNumber(start) : longDay(start, lang)} to ${longDay(end, lang)}${year}`
  return `${year}${longDay(start, lang)}至 ${sameMonth ? `${dayNumber(end)} 日` : longDay(end, lang)}`
}
export const weekdayNamed = (n, lang) => fmt(lang, { weekday: 'long' })(noon(`2027-01-0${3 + n}`))

// The day something ends or ended, to follow "Ends" or "Ended".
export function endDay(date, lang) {
  const days = daysFromNow(date)
  const near = { '-1': ['yesterday', '昨天'], 0: ['today', '今天'], 1: ['tomorrow', '明天'] }[days]
  if (near) return near[lang === 'en' ? 0 : 1]
  if (days > 1 && days < 7) return fmt(lang, { weekday: lang === 'en' ? 'long' : 'short' })(date)
  return longDay(date, lang)
}

// With the time when that is today or tomorrow, for something still to end: "today, 9:00 pm".
export const endsAt = (date, lang) => `${endDay(date, lang)}${daysFromNow(date) > 1 ? '' : `${lang === 'en' ? ', ' : ''}${time(date, lang)}`}`

// "Today", "Yesterday" or "20 December".
function dayAgo(date, lang) {
  const near = { 0: ['Today', '今天'], '-1': ['Yesterday', '昨天'] }[daysFromNow(date)]
  return near ? near[lang === 'en' ? 0 : 1] : longDay(date, lang)
}
export const dayNear = (day, lang) => dayAgo(noon(day), lang)

export function logTime(date, lang) {
  const day = dayAgo(date, lang)
  return lang === 'en' ? `${day}, ${time(date, lang)}` : `${day}${time(date, lang)}`
}

export const shortDate = (date, lang) => (lang === 'en' ? `${weekday(date, lang)} ${longDay(date, lang)}` : `${longDay(date, lang)}，${weekday(date, lang)}`)

export function partOfDay() {
  const h = Number(inputTime(Date.now()).slice(0, 2))
  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'
}

// The year someone turns 19 is the first in which they cannot be 17. Matches the database.
export const mayBeUnder18 = (year) => Number(inputDate(Date.now()).slice(0, 4)) - Number(year) <= 18

export const nextWeek = (date) => new Date(Date.parse(date) + 7 * DAY).toISOString()
// The first of that weekday at least this many days away. Sunday is 0.
function nextDay(weekday, time, away) {
  const now = Date.now()
  for (let i = away; ; i++) if (new Date(`${inputDate(now + i * DAY)}T00:00:00Z`).getUTCDay() === weekday) return fromInputs(inputDate(now + i * DAY), time)
}
export const nextFriday = () => nextDay(5, '20:00', 1)
export const nextSaturday = (ahead = 1) => nextDay(6, '17:00', ahead)
// Long enough to write the quiz and still leave people time to answer.
export const nextSunday = () => nextDay(0, '21:00', 4)
