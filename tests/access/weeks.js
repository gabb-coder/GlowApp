// Puts past meetings with attendance straight into the database, a week apart.
// marks: { person: '110-01' }, the oldest week first. 1 came, 0 did not, - was not on the list.
export async function putWeeks(sql, cell, marks, daysAgo = 1) {
  const length = Math.max(...Object.values(marks).map((m) => m.length))
  const meetings = []
  for (let i = 0; i < length; i++) {
    const at = new Date(Math.floor((Date.now() - (daysAgo + (length - 1 - i) * 7) * 864e5) / 6e4) * 6e4).toISOString()
    const { id } = (await sql('insert into cell_meetings (cell_id, starts_at) values ($1, $2) returning id', [cell, at]))[0]
    await sql('insert into attendance_lists (meeting_id) values ($1)', [id])
    for (const [person, weeks] of Object.entries(marks)) {
      if (weeks[i] === '1' || weeks[i] === '0') await sql('insert into attendance (meeting_id, person_id, here) values ($1, $2, $3)', [id, person, weeks[i] === '1'])
    }
    meetings.push(id)
  }
  return meetings
}
