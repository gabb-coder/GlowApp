// The quiz: nobody sees a right answer early or someone else's answers, and only quiz leaders write.
// It runs before the files that pause people and open accounts, and leaves everything as it was.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { asked, putAnswers, putQuiz, RIGHT } from './mark2.js'
import { as, expectRefused, id, ok, rows, sql, world } from './world.js'

const LOCKED_OUT = ['nobody', 'stranger', 'sam', 'pat']
// Rachel leads a cell and Esther leads the quizzes.
const NOT_WRITERS = [...LOCKED_OUT, 'joel', 'rachel', 'daniel']
const switched = (on, key = 'quiz') => sql(`update feature_switches set is_on = $1 where key = $2`, [on, key])
// As the app sends it: a second answer to the same question is ignored.
const answer = (who, question_id, picked) => as(who).from('quiz_answers').upsert({ question_id, picked }, { ignoreDuplicates: true })
const results = (who, quiz) => ok(as(who).rpc('quiz_results', { p_quiz: quiz.id }))
const list = (who) => ok(as(who).rpc('my_quizzes'))
const answersOf = async (who, quiz) => (await sql(`select picked from quiz_answers a join quiz_questions q on q.id = question_id
  where person_id = $1 and quiz_id = $2 order by position`, [id(who), quiz.id])).map((a) => a.picked)
const stateOf = async (quiz) => (await sql('select closes_at, opened_at from quizzes where id = $1', [quiz.id]))[0]
const keysOf = async (who, quiz) => (await rows(who, 'quiz_keys', 'right_option, quiz_questions!inner(quiz_id)')).filter((k) => k.quiz_questions.quiz_id === quiz.id)

const before = (await sql('select id from quizzes')).map((q) => q.id)
const clear = () => sql('delete from quizzes where id <> all($1)', [before])
let open, closed, draft
beforeAll(async () => { await switched(true); await switched(true, 'cell_groups') })
beforeEach(async () => {
  await clear()
  open = await putQuiz(sql)
  closed = await putQuiz(sql, { chapter: 1, days: -1 })
  draft = await putQuiz(sql, { chapter: 3, draft: true })
})
afterAll(async () => { await clear(); await switched(false) })

describe('reading', () => {
  test('members see quizzes once they open, never a draft or its questions', async () => {
    for (const who of ['joel', 'rachel', 'daniel']) {
      const seen = (await rows(who, 'quizzes')).map((q) => q.id)
      expect(seen).toEqual(expect.arrayContaining([open.id, closed.id]))
      expect(seen).not.toContain(draft.id)
      const questions = (await rows(who, 'quiz_questions')).map((q) => q.quiz_id)
      expect(questions).toContain(open.id)
      expect(questions).not.toContain(draft.id)
      expect((await list(who)).map((q) => q.id)).not.toContain(draft.id)
      expect(await results(who, draft)).toBeNull()
    }
  })
  test('quiz leaders and developers see drafts, with how much is ready', async () => {
    await sql(`update quiz_questions set question_zh = ' ' where quiz_id = $1 and position = 1`, [draft.id])
    await sql(`update quiz_questions set options[2] = '' where quiz_id = $1 and position = 2`, [draft.id])
    await sql(`update quiz_keys set right_option = null where question_id = $1`, [draft.questions[2]])
    for (const who of ['esther', 'mei', 'gabriel']) expect((await list(who)).find((q) => q.id === draft.id)).toMatchObject({ state: 'draft', ready: 7, answered: 0 })
  })
  test('nobody without an open account sees anything', async () => {
    await putAnswers(sql, id('sam'), closed)
    await putAnswers(sql, id('pat'), closed)
    for (const who of LOCKED_OUT) {
      for (const table of ['quizzes', 'quiz_questions', 'quiz_keys', 'quiz_answers']) expect(await rows(who, table)).toEqual([])
      if (who === 'nobody') continue
      expect(await list(who)).toEqual([])
      expect(await results(who, closed)).toBeNull()
    }
    await expectRefused(as('nobody').rpc('my_quizzes'))
    await expectRefused(as('nobody').rpc('quiz_results', { p_quiz: closed.id }))
  })
  test('a right answer shows only after your own, for that question alone', async () => {
    for (const who of ['joel', 'rachel']) expect(await keysOf(who, open)).toEqual([])
    await ok(answer('joel', open.questions[0], 1))
    expect((await keysOf('joel', open)).map((k) => k.right_option)).toEqual([RIGHT[0]])
    // Joel's answer opens nothing for anyone else.
    for (const who of ['hannah', 'rachel']) expect(await keysOf(who, open)).toEqual([])
    // The count of questions "ready" does not give anything away either.
    expect((await list('hannah')).find((q) => q.id === open.id)).toMatchObject({ answered: 0, score: 0 })
  })
  test('once a quiz closes everyone sees its right answers, but never those of a draft', async () => {
    // A draft whose closing time has already passed was never open.
    await sql(`update quizzes set closes_at = now() - interval '1 day' where id = $1`, [draft.id])
    expect((await keysOf('joel', closed)).length).toBe(10)
    expect(await keysOf('joel', draft)).toEqual([])
    expect((await keysOf('esther', draft)).length).toBe(10)
  })
  test('answers are seen by whoever gave them and nobody else, leaders and developers included', async () => {
    for (const who of ['joel', 'hannah']) await putAnswers(sql, id(who), open)
    for (const who of ['joel', 'hannah', 'rachel', 'esther', 'mei', 'gabriel']) {
      expect((await rows(who, 'quiz_answers')).filter((a) => a.person_id !== id(who))).toEqual([])
    }
    expect((await rows('joel', 'quiz_answers')).length).toBe(10)
  })
})

describe('answering', () => {
  test('the first answer counts, and sending another changes nothing', async () => {
    await ok(answer('joel', open.questions[0], 1))
    await ok(answer('joel', open.questions[0], 2))
    expect(await answersOf('joel', open)).toEqual([1])
    expect((await rows('joel', 'quiz_keys', 'right_option, why, why_zh, question_id')).filter((k) => k.question_id === open.questions[0]))
      .toEqual([{ right_option: 2, why: 'He had come back to Capernaum.', why_zh: '他又回到了迦百农。', question_id: open.questions[0] }])
    expect((await list('joel')).find((q) => q.id === open.id)).toMatchObject({ state: 'open', answered: 1, score: 0 })
  })
  test('one request cannot both answer and find out, so nobody can look and then undo it', async () => {
    const [question] = open.questions
    for (const picked of [1, 2, 3, 4]) {
      // Nothing about the right answer comes back with the answer, whether it was right or wrong.
      const row = await ok(as('joel').from('quiz_answers').insert({ question_id: question, picked }).select('picked, quiz_questions(position, quiz_keys(*))').single())
      expect(row).toEqual({ picked, quiz_questions: { position: 1, quiz_keys: null } })
      await sql('delete from quiz_answers where question_id = $1', [question])
      // Keep it only if it is right, or fail with the right answer in the message: both see nothing to go on.
      const kept = as('joel').from('quiz_answers').insert({ question_id: question, picked }).select('picked, quiz_questions!inner(quiz_keys!inner(right_option))').eq('quiz_questions.quiz_keys.right_option', picked).single()
      expect((await kept).error.code).toBe('PGRST116')
      await ok(as('joel').from('quiz_answers').insert({ question_id: question, picked }).select('quiz_questions(quiz_keys(why::int))'))
      await sql('delete from quiz_answers where question_id = $1', [question])
    }
  })
  test('an answer cannot be changed or taken back, even by a developer', async () => {
    for (const who of ['joel', 'esther', 'gabriel']) {
      await ok(answer(who, open.questions[0], 1))
      await expectRefused(as(who).from('quiz_answers').update({ picked: 2 }).eq('person_id', id(who)))
      await expectRefused(as(who).from('quiz_answers').delete().eq('person_id', id(who)))
      await expectRefused(as(who).from('quiz_answers').upsert({ question_id: open.questions[0], picked: 2 }))
      expect(await answersOf(who, open)).toEqual([1])
    }
  })
  test('nobody can answer for someone else', async () => {
    for (const who of ['nobody', 'hannah', 'rachel', 'esther', 'gabriel']) {
      await expectRefused(as(who).from('quiz_answers').insert({ person_id: id('joel'), question_id: open.questions[0], picked: 2 }))
    }
    expect(await answersOf('joel', open)).toEqual([])
  })
  test('nobody can answer a draft or a closed quiz, or choose when they answered', async () => {
    for (const who of ['joel', 'esther', 'gabriel']) {
      for (const quiz of [draft, closed]) {
        await expectRefused(answer(who, quiz.questions[0], 2))
        await expectRefused(as(who).from('quiz_answers').insert({ question_id: quiz.questions[0], picked: 2 }))
        expect(await answersOf(who, quiz)).toEqual([])
      }
      await expectRefused(as(who).from('quiz_answers').insert({ question_id: open.questions[0], picked: 2, answered_at: '2020-01-01' }))
    }
  })
  test('nobody without an open account can answer', async () => {
    for (const who of LOCKED_OUT) {
      await expectRefused(answer(who, open.questions[0], 2))
      await expectRefused(as(who).from('quiz_answers').insert({ question_id: open.questions[0], picked: 2 }))
    }
    expect(await sql('select 1 from quiz_answers where question_id = $1', [open.questions[0]])).toEqual([])
  })
})

describe('results', () => {
  test('are empty until you have finished, unless you write quizzes', async () => {
    for (const who of ['hannah', 'gabriel', 'rachel']) await putAnswers(sql, id(who), open, 1)
    for (const question of open.questions.slice(0, 9)) await ok(answer('joel', question, 1))
    expect(await results('joel', open)).toBeNull()
    expect(await results('daniel', open)).toBeNull()
    expect(await results('esther', open)).toMatchObject({ finished: 3 })
    await ok(answer('joel', open.questions[9], 1))
    expect(await results('joel', open)).toMatchObject({ finished: 4 })
    // Once it has closed, everyone can look.
    expect(await results('daniel', closed)).toMatchObject({ finished: 0, cells: [], missed: null })
  })
  test('give averages and the question most people missed, only once three have finished', async () => {
    await putAnswers(sql, id('joel'), open, 1)
    await putAnswers(sql, id('hannah'), open, 2)
    // One person in Cedar would give away their own score.
    await putAnswers(sql, id('olive'), open, 4)
    expect(await results('joel', open)).toMatchObject({ finished: 3, cells: [], missed: 1 })
    await sql('delete from quiz_answers where person_id = $1', [id('olive')])
    expect(await results('joel', open)).toMatchObject({ finished: 2, cells: [], missed: null })
    await putAnswers(sql, id('gabriel'), open, 1)
    await putAnswers(sql, id('olive'), open, 4)
    // Paused people and people waiting for a parent are left out of everything.
    await putAnswers(sql, id('pat'), open, 10)
    await putAnswers(sql, id('sam'), open, 10)
    expect(await results('joel', open)).toEqual({ finished: 4, people: 9, cells: [{ name: 'Lantern', name_zh: null, average: 8.7 }], missed: 1, scores: [] })
  })
  test("a cell leader sees the scores of their own cell, and nobody else sees anyone's", async () => {
    await putAnswers(sql, id('joel'), closed, 3)
    await putAnswers(sql, id('olive'), closed, 5)
    const scores = async (who) => (await results(who, closed)).scores.map((s) => [s.name, s.score])
    expect(await scores('rachel')).toEqual([['gabriel', null], ['hannah', null], ['joel', 7], ['rachel', null]])
    expect(await scores('daniel')).toEqual([['daniel', null], ['esther', null], ['ivy', null], ['mei', null], ['olive', 5]])
    // Esther leads the quizzes, not a cell. Developers see no scores in the app either.
    for (const who of ['joel', 'olive', 'esther', 'mei', 'gabriel']) expect(await scores(who)).toEqual([])
    // The leader gets a score, not which answers were wrong.
    expect(Object.keys((await results('rachel', closed)).scores[0]).sort()).toEqual(['avatar', 'id', 'name', 'photo', 'score'])
  })
  test('with cell groups switched off, cells and their scores are left out', async () => {
    for (const who of ['joel', 'hannah', 'rachel']) await putAnswers(sql, id(who), closed)
    await switched(false, 'cell_groups')
    try {
      expect(await results('rachel', closed)).toMatchObject({ finished: 3, cells: [], scores: [] })
    } finally { await switched(true, 'cell_groups') }
    expect((await results('rachel', closed)).cells.length).toBe(1)
  })
  test('a corrected answer changes the scores already given', async () => {
    await putAnswers(sql, id('joel'), open)
    await ok(as('esther').rpc('save_quiz_question', asked(open.id, 1, { p_right: 1 })))
    expect((await list('joel')).find((q) => q.id === open.id)).toMatchObject({ answered: 10, score: 9 })
  })
})

describe('writing', () => {
  const closes = new Date(Date.now() + 5 * 864e5).toISOString()
  const make = (who, more = {}) => as(who).from('quizzes').insert({ book: 'MRK', chapter: 4, closes_at: closes, ...more }).select('id').single()

  test('a quiz leader writes one from start to finish, and it is logged', async () => {
    const quiz = await ok(make('esther'))
    const open_it = () => as('esther').rpc('open_quiz', { p_quiz: quiz.id })
    // Gaps are fine in a draft, but not when it opens.
    await ok(as('esther').rpc('save_quiz_question', asked(quiz.id, 1, { p_question_zh: '', p_right: null, p_verse: '' })))
    for (let n = 2; n <= 10; n++) await ok(as('esther').rpc('save_quiz_question', asked(quiz.id, n)))
    expect((await open_it()).error.code).toBe('23514')
    await ok(as('esther').rpc('save_quiz_question', asked(quiz.id, 1)))
    await ok(open_it())
    expect(await rows('joel', 'quiz_questions').then((all) => all.filter((q) => q.quiz_id === quiz.id).length)).toBe(10)
    await ok(as('esther').from('quizzes').delete().eq('id', quiz.id))
    const log = await sql(`select action from activity_log where actor_id = $1 and details ->> 'chapter' = '4' order by at`, [id('esther')])
    expect(log.map((l) => l.action)).toEqual(['quiz_made', 'quiz_opened', 'quiz_deleted'])
  })
  test('nobody else can make, change, open or delete a quiz', async () => {
    const was = await stateOf(draft)
    for (const who of NOT_WRITERS) {
      await expectRefused(make(who))
      await expectRefused(as(who).rpc('save_quiz_question', asked(draft.id, 1, { p_question: 'Mine' })))
      await expectRefused(as(who).rpc('save_quiz_question', asked(open.id, 1, { p_right: 1 })))
      await expectRefused(as(who).rpc('open_quiz', { p_quiz: draft.id }))
      for (const quiz of [draft, open]) {
        await as(who).from('quizzes').update({ closes_at: closes }).eq('id', quiz.id)
        await as(who).from('quizzes').delete().eq('id', quiz.id)
      }
    }
    expect(await stateOf(draft)).toEqual(was)
    expect((await stateOf(open)).closes_at.toISOString()).not.toBe(closes)
    expect(await sql(`select 1 from quiz_questions where question = 'Mine'`)).toEqual([])
    expect(await sql('select right_option from quiz_keys where question_id = $1', [open.questions[0]])).toEqual([{ right_option: RIGHT[0] }])
    expect(await sql('select 1 from quizzes where chapter = 4')).toEqual([])
  })
  test('even quiz leaders cannot write around these rules', async () => {
    for (const who of ['esther', 'gabriel']) {
      await expectRefused(make(who, { opened_at: closes }))
      await expectRefused(as(who).from('quizzes').update({ opened_at: null }).eq('id', open.id))
      await expectRefused(as(who).from('quizzes').update({ chapter: 9 }).eq('id', open.id))
    }
  })
  test('nobody writes to the questions or right answers directly', async () => {
    for (const who of ['nobody', 'joel', 'rachel', 'esther', 'gabriel']) {
      for (const [table, key, row] of [['quiz_questions', 'id', { verse: '9' }], ['quiz_keys', 'question_id', { right_option: 1 }]]) {
        await expectRefused(as(who).from(table).insert({}))
        await expectRefused(as(who).from(table).update(row).eq(key, open.questions[0]))
        await expectRefused(as(who).from(table).delete().eq(key, open.questions[0]))
      }
    }
  })
  test('an open quiz can be put right, but never left with gaps', async () => {
    await ok(as('esther').rpc('save_quiz_question', asked(open.id, 1, { p_question: 'Where was Jesus?' })))
    for (const gap of [{ p_question: ' ' }, { p_right: null }, { p_verse: '' }, { p_options_zh: ['', '二', '三', '四'] }]) {
      expect((await as('esther').rpc('save_quiz_question', asked(open.id, 1, gap))).error.code).toBe('23514')
    }
    expect((await rows('joel', 'quiz_questions')).find((q) => q.id === open.questions[0]).question).toBe('Where was Jesus?')
    // Answers already given stay with their question.
    expect((await sql('select id from quiz_questions where quiz_id = $1 order by position', [open.id])).map((q) => q.id)).toEqual(open.questions)
  })
  test('a closed quiz cannot be opened again, and a closing time cannot be moved into the past', async () => {
    for (const who of ['esther', 'gabriel']) {
      const was = await stateOf(closed)
      expect(await ok(as(who).from('quizzes').update({ closes_at: closes }).eq('id', closed.id).select('id'))).toEqual([])
      await ok(as(who).rpc('open_quiz', { p_quiz: closed.id }))
      expect(await stateOf(closed)).toEqual(was)
      await expectRefused(as(who).from('quizzes').update({ closes_at: '2020-01-01' }).eq('id', open.id))
    }
    await sql(`update quizzes set closes_at = now() - interval '1 day' where id = $1`, [draft.id])
    expect((await as('esther').rpc('open_quiz', { p_quiz: draft.id })).error.code).toBe('23514')
    expect(await ok(as('esther').from('quizzes').update({ closes_at: closes }).eq('id', draft.id).select('id'))).toHaveLength(1)
  })
  test('someone who stops leading the quizzes can no longer write or see drafts', async () => {
    await ok(as('gabriel').rpc('take_leader_area', { p_person: id('esther'), p_area: 'quizzes', p_cell: null }))
    try {
      await expectRefused(make('esther'))
      expect((await rows('esther', 'quizzes')).map((q) => q.id)).not.toContain(draft.id)
      expect(await keysOf('esther', open)).toEqual([])
    } finally {
      await ok(as('gabriel').rpc('give_leader_area', { p_person: id('esther'), p_area: 'quizzes', p_cell: null }))
    }
  })
})

test('switched off, the database closes it to everyone but developers', async () => {
  await putAnswers(sql, id('joel'), open)
  await switched(false)
  try {
    for (const who of ['joel', 'rachel', 'esther']) {
      for (const table of ['quizzes', 'quiz_questions', 'quiz_keys', 'quiz_answers']) expect(await rows(who, table)).toEqual([])
      expect(await list(who)).toEqual([])
      expect(await results(who, open)).toBeNull()
      await expectRefused(answer(who, open.questions[0], 2))
      await expectRefused(as(who).rpc('save_quiz_question', asked(open.id, 1)))
      await expectRefused(as(who).rpc('open_quiz', { p_quiz: draft.id }))
    }
    expect((await list('mei')).length).toBeGreaterThan(2)
  } finally { await switched(true) }
  // Nothing is lost while it is off.
  expect((await list('joel')).find((q) => q.id === open.id)).toMatchObject({ answered: 10, score: 10 })
})
