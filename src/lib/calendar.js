const utc = (date) => new Date(date).toISOString().replace(/[-:]|\.\d+/g, '')

export const hoursAfter = (date, hours) => new Date(Date.parse(date) + hours * 36e5).toISOString()

// Opens Google Calendar with everything filled in. Nothing is sent until someone taps it.
export const googleLink = ({ title, start, end, place }) => `https://calendar.google.com/calendar/render?${new URLSearchParams({
  action: 'TEMPLATE', text: title, dates: `${utc(start)}/${utc(end)}`, ...(place && { location: place }) })}`

// A comma, semicolon, backslash or new line in someone's words would otherwise start a new part of the file.
const plain = (text) => text.replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n')

// No line may be longer than 75 bytes, and a Chinese character is three. The next line starts with a space.
function fold(line) {
  const lines = ['']
  let bytes = 0
  for (const letter of line) {
    const size = new TextEncoder().encode(letter).length
    if (bytes + size > 75) { lines.push(' '); bytes = 1 }
    lines[lines.length - 1] += letter
    bytes += size
  }
  return lines.join('\r\n')
}

// The file every calendar app can open. The same thing added again has the same name, so it replaces the first.
export function calendarFile(items, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Glow Gen//Glow Gen//EN', 'CALSCALE:GREGORIAN']
  for (const { uid, title, start, end, place } of items) {
    lines.push('BEGIN:VEVENT', `UID:${uid}@glowgen`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`, `SUMMARY:${plain(title)}`)
    if (place) lines.push(`LOCATION:${plain(place)}`)
    lines.push('END:VEVENT')
  }
  return [...lines, 'END:VCALENDAR'].map((line) => `${fold(line)}\r\n`).join('')
}
