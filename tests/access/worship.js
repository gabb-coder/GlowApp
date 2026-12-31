// Puts a service straight into the database. roster: { part: person's id, [id, coming] or 'none' }.
export async function putService(sql, { days = 3, roster = {}, sent = true, songs = [] } = {}) {
  const [{ id, day }] = await sql(`insert into worship_services (starts_at, rehearsal_at)
    select at, at - interval '2 hours' from (select (private.today() + $1::int + time '17:00') at time zone 'Asia/Kuala_Lumpur' as at) s
    returning id, day::text`, [days])
  for (const [part, value] of Object.entries(roster)) {
    const [person, coming = null] = [value].flat()
    if (person === 'none') await sql('delete from worship_roster where service_id = $1 and part = $2', [id, part])
    else await sql('update worship_roster set person_id = $3, coming = $4 where service_id = $1 and part = $2', [id, part, person, coming])
  }
  for (const [i, [title, zh = '', key = '', chords = null]] of songs.entries()) {
    await sql('insert into worship_songs values ($1, $2, $3, $4, $5, $6)', [id, i + 1, title, zh, key, chords])
  }
  if (sent) await sql('update worship_services set sent_at = now() where id = $1', [id])
  return { id, day }
}
export const giveParts = (sql, person, parts) => sql('insert into worship_parts select $1, unnest($2::worship_part[]) on conflict do nothing', [person, parts])
// One more place in a part that has one already.
export const addPlace = (sql, service, part, person = null, coming = null) => sql(`insert into worship_roster (service_id, part, place, person_id, coming)
  select $1, $2::worship_part, max(place) + 1, $3, $4 from worship_roster where service_id = $1 and part = $2 returning place`, [service.id, part, person, coming])
