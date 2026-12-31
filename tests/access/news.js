// Puts announcements, sermons and reading plans straight into the database.
export async function putNews(sql, person, cell, { title = 'Bring a friend', title_zh = '', words = 'This Friday.', words_zh = '', days = 14, ago = 0 } = {}) {
  return (await sql(`insert into announcements (person_id, cell_id, title, title_zh, words, words_zh, shown_until, created_at)
    values ($1, $2, $3, $4, $5, $6, private.today() + $7::int, now() - $8::numeric * interval '1 day') returning id`,
  [person, cell, title, title_zh, words, words_zh, days, ago]))[0].id
}

export async function putSermon(sql, { title = 'Built on the rock', title_zh = '', ago = 0, speaker = 'Pastor Lim', passage = 'Matthew 7:24-27', outline = '', outline_zh = '', published = true } = {}) {
  return (await sql(`insert into sermons (day, title, title_zh, speaker, passage, outline, outline_zh, published_at)
    values (private.today() - $1::int, $2, $3, $4, $5, $6, $7, case when $8 then now() end) returning id`,
  [ago, title, title_zh, speaker, passage, outline, outline_zh, published]))[0].id
}

// One chapter a day. ago: how many days since its first day.
export async function putPlan(sql, cell, { ago = 0, days = 5, book = 'JHN', title = 'John together', title_zh = '', ended = false } = {}) {
  const [{ id }] = await sql(`insert into reading_plans (cell_id, title, title_zh, starts_on, ends_on, ended_at)
    values ($1, $2, $3, private.today() - $4::int, private.today() - $4::int + $5::int - 1, case when $6 then now() end) returning id`, [cell, title, title_zh, ago, days, ended])
  await sql('insert into reading_plan_days (plan_id, n, book, first_chapter, last_chapter) select $1, n, $2, n, n from generate_series(1, $3::int) n', [id, book, days])
  return id
}
export const putRead = (sql, plan, n, ...people) => sql('insert into plan_reads (person_id, plan_id, n) select unnest($1::uuid[]), $2, $3', [people, plan, n])
