// Puts a prayer request straight into the database.
export async function putPrayer(sql, person, cell, { everyone = false, anonymous = false, daysAgo = 0, answered = null, answer = null, body = 'Please pray' } = {}) {
  return (await sql(`insert into prayer_requests (person_id, cell_id, for_everyone, is_anonymous, body, created_at, answered_at, answer)
    values ($1, $2, $3, $4, $5, now() - $6 * interval '1 day', now() - $7::numeric * interval '1 day', $8) returning id`,
  [person, cell, everyone, anonymous, body, daysAgo, answered, answered === null ? null : answer ?? '']))[0].id
}
