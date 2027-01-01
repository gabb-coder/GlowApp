// Puts something on every page, and lists the pages with someone who may open each one.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { putEvent, putMedical, putSignup } from '../access/events.js'
import { putAnswers, putQuiz } from '../access/mark2.js'
import { putNews, putPlan, putRead, putSermon } from '../access/news.js'
import { putPrayer } from '../access/prayers.js'
import { putWeeks } from '../access/weeks.js'
import { as, id, ok, sql, world } from '../access/world.js'
import { giveParts, putService } from '../access/worship.js'

export async function fill() {
  await sql('update feature_switches set is_on = true')
  const { Lantern, Cedar } = world.cells
  const everyone = ['gabriel', 'rachel', 'joel', 'hannah', 'olive', 'ivy'].map(id)
  await sql('delete from quizzes')
  const quiz = await putQuiz(sql)
  await sql(`insert into quiz_answers (person_id, question_id, picked) select $1, id, 2 from quiz_questions where quiz_id = $2 and position <= 4`, [id('joel'), quiz.id])
  const done = await putQuiz(sql, { chapter: 1, days: -5 })
  for (const [i, person] of everyone.entries()) await putAnswers(sql, person, done, i)
  for (const [i, chapter] of [4, 5, 6].entries()) await putAnswers(sql, id('joel'), await putQuiz(sql, { chapter, days: -12 - i * 7 }), [7, 4, 9][i])
  const draft = await putQuiz(sql, { chapter: 3, draft: true })
  const verses = ['PSA 23:1', 'JHN 3:16', 'PHP 4:13']
  await sql(`insert into verse_keeps (person_id, verse) select $1, unnest($2::text[])`, [id('joel'), verses])
  await sql(`insert into cell_meetings (cell_id, starts_at) select $1, now() + interval '17 days'`, [Lantern])
  await putWeeks(sql, Lantern, { [id('joel')]: '1101101', [id('hannah')]: '1111000', [id('gabriel')]: '1011111' })
  const [meeting] = await putWeeks(sql, Cedar, { [id('olive')]: '1101', [id('ivy')]: '1000', [id('mei')]: '0111' })
  const weeks = (await sql('select id from cell_meetings where cell_id = $1 and starts_at < now() order by starts_at desc limit 7', [Lantern])).map((m) => m.id)
  for (const [i, week] of weeks.entries()) {
    await sql(`update cell_meetings set passage = $2, passage_zh = $3 where id = $1`, [week, ...[['Mark 2:1-12', '马可福音 2:1-12'], ['1 Thessalonians 5:16-18', '帖撒罗尼迦前书 5:16-18'], ['', '']][i % 3]])
    if (i % 2 === 0) await sql(`insert into study_questions (meeting_id, position, question, question_zh) values ($1, 1, 'What would you have done for your friend?', '换作是你，你会为朋友做什么？'), ($1, 2, 'Who carried you when you could not walk?', '')`, [week])
    if (i < 4) await sql(`update attendance_lists set visitors = $2 where meeting_id = $1`, [week, i % 2 ? ['Ben'] : ['Ben', 'Maximiliana-Josephine']])
  }
  for (const [i, person] of everyone.entries()) await giveParts(sql, person, [['leader', 'vocals'], ['keyboard'], ['guitar', 'vocals'], ['vocals'], ['sound'], ['drums']][i])
  const service = await putService(sql, { days: 3, roster: { leader: [id('gabriel'), true], keyboard: id('rachel'), guitar: [id('joel'), null], vocals: [id('hannah'), true], sound: [id('olive'), false], drums: id('ivy') },
    songs: [['Amazing Grace', '奇异恩典', 'G'], ['How Great Thou Art', '你真伟大', 'D'], ['Great Is Thy Faithfulness', '你信实何广大', 'A']] })
  for (const days of [10, 17, 24]) await putService(sql, { days, roster: { leader: id('gabriel'), guitar: id('joel') }, sent: days < 20 })
  const camp = await putEvent(sql, { days: 3, places: 40, signup_until: 2 })
  for (const [person, more] of [['joel', {}], ['hannah', {}], ['olive', { food: 'No peanuts' }], ['gabriel', {}]]) await putSignup(sql, camp, id(person), more)
  await putMedical(sql, camp, id('hannah'))
  // Photos can only be added once a camp has started.
  const [{ id: past }] = await sql(`select id from events where title = 'Camp last week'`)
  await sql('delete from camp_photos where event_id = $1', [past]) // It has no file to show.
  for (const n of [1, 2, 3, 4, 5, 6, 7]) {
    const photo = randomUUID()
    await ok(as('esther').storage.from('camp-photos').upload(`${past}/${photo}.jpg`, new Blob([readFileSync(`public/${n % 2 ? 'logo-512' : 'apple-touch-icon'}.png`)], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }))
    await sql(`insert into camp_photos (id, event_id, added_by) values ($1, $2, $3)`, [photo, past, id('esther')])
  }
  await sql(`update worship_songs set video = 'https://youtu.be/abcdefghijk' where service_id = $1 and position < 3`, [service.id])
  for (const ago of [4, 11, 18]) await putService(sql, { days: -ago, roster: { leader: [id('gabriel'), true], guitar: [id('joel'), ago > 4] } })
  const games = await putEvent(sql, { is_camp: false, title: 'Games night', title_zh: '游戏之夜', venue: 'Church hall', days: 9, length: .2, fee_sen: null, pay_to: '', receipts_on: null, bring: '', bring_zh: '' })
  await putNews(sql, id('gabriel'), null, { title: 'Bring a friend this Friday', title_zh: '这周五带一位朋友来', words: 'We start with supper at 7. Tell Rachel how many are coming, so there is enough food for everyone.', words_zh: '七点先吃晚饭。' })
  const pinned = await putNews(sql, id('rachel'), Lantern, { title: 'New meeting place', words: 'From next week we meet upstairs.' })
  const picture = `${pinned}/${randomUUID()}.jpg`
  await ok(as('rachel').storage.from('news-pictures').upload(picture, new Blob([readFileSync('public/logo-512.png')], { type: 'image/jpeg' }), { contentType: 'image/jpeg' }))
  await sql('update announcements set picture = $2, pinned = true where id = $1', [pinned, picture])
  const sermon = await putSermon(sql, { title_zh: '建造在磐石上', outline: 'Hearing is not enough\n- Both men heard\nThe storm comes to both\n- Rain, floods, wind' })
  await sql(`update sermons set recording = 'https://www.youtube.com/watch?v=abcdefghijk' where id = $1`, [sermon])
  await sql(`insert into sermon_notes (person_id, sermon_id, body) values ($1, $2, 'The storm comes to both houses.')`, [id('joel'), sermon])
  for (const ago of [7, 14, 21]) await putSermon(sql, { ago, title: ['', 'Salt and light', 'Do not worry', 'Ask, seek, knock'][ago / 7] })
  const plan = await putPlan(sql, Lantern, { ago: 2, days: 21 })
  await putRead(sql, plan, 1, id('joel'), id('hannah'))
  for (const [i, person] of ['hannah', 'joel', 'rachel', 'gabriel'].entries()) await putPrayer(sql, id(person), Lantern, { everyone: i % 2 === 1, daysAgo: i, body: ['Please pray for my exams this week, and that I will remember to rest.', 'My grandmother is in hospital.', 'For our cell to welcome the new people.', 'Thank God for a safe trip.'][i], answered: i === 3 ? 1 : null })
  await sql(`insert into prayer_updates (request_id, words, created_at) select id, w, now() - n * interval '1 day' from prayer_requests, (values ('The first paper went well. Two more to go this week.', 1), ('Still tired, but sleeping better.', 0)) v(w, n) where person_id = $1`, [id('joel')])
  await sql(`insert into birthdays (person_id, month, day) select $1, extract(month from d), extract(day from d) from (select private.today() + 4 as d) x`, [id('hannah')])

  // name: [who, address]
  return {
    join: [null, '/'], privacy: [null, '/privacy'], password: [null, `/password#${'a'.repeat(64)}`], locked: ['sam', '/'],
    home: ['joel', '/'], homeLeader: ['gabriel', '/'], verse: ['joel', '/verse'], earlierVerses: ['joel', '/verse/earlier'], savedVerses: ['joel', '/verse/earlier?saved='], settings: ['joel', '/settings'],
    cell: ['joel', '/cell'], cellLeader: ['rachel', '/cell'], meeting: ['rachel', `/cell/meeting?cell=${Lantern}&meeting=${world.meetings.Lantern}`], pastMeetings: ['joel', '/cell/past'], visitors: ['rachel', `/cell/visitors?cell=${Lantern}`], cellDetails: ['rachel', `/cell/details?cell=${Lantern}`],
    attendance: ['daniel', `/attendance/${meeting}`], followUp: ['gabriel', '/follow-up'], trends: ['gabriel', '/trends'], trendsOne: ['gabriel', `/trends?cell=${Lantern}`],
    quizzes: ['esther', '/quiz'], quizzesMember: ['joel', '/quiz'], quiz: ['joel', `/quiz/${quiz.id}`], results: ['gabriel', `/quiz/${done.id}/results`], writeQuiz: ['esther', `/quiz/${draft.id}/write`], writeQuestion: ['esther', `/quiz/${draft.id}/write/2`],
    worship: ['joel', '/worship'], worshipLeader: ['gabriel', '/worship'], service: ['joel', `/worship/${service.id}`], serviceLeader: ['gabriel', `/worship/${service.id}`], roster: ['esther', `/worship/${service.id}/roster`], songs: ['esther', `/worship/${service.id}/songs`], team: ['esther', '/worship/team'], serviceTime: ['esther', '/worship/new'],
    events: ['esther', '/events'], camp: ['joel', `/events/${camp}`], campLeader: ['esther', `/events/${camp}`], games: ['joel', `/events/${games}`], eventForm: ['esther', `/events/${camp}/edit`], eventPeople: ['esther', `/events/${camp}/people`], contacts: ['esther', `/events/${camp}/contacts`], medical: ['joel', `/events/${camp}/medical`], album: ['esther', `/events/${past}/album`],
    prayer: ['joel', '/prayer'], news: ['gabriel', '/news'], newsForm: ['gabriel', '/news/new'], sermons: ['esther', '/sermons'], sermon: ['joel', `/sermons/${sermon}`], sermonForm: ['gabriel', `/sermons/${sermon}/edit`], plan: ['joel', '/plan'], planForm: ['rachel', '/plan/new'],
    console: ['gabriel', '/console'], consoleFeatures: ['gabriel', '/console/features'], consoleChanges: ['gabriel', '/console/changes'], consoleCells: ['gabriel', '/console/cells'], consoleBackups: ['gabriel', '/console/backups'],
  }
}
