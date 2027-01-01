import { books } from '../text/books.js'
import { endDay, endsAt } from './dates.js'
import { ask, supabase } from './supabase.js'
import { useLoad } from './useLoad.js'

export const QUESTIONS = 10

// "Mark 2" or "马可福音 2".
export const quizName = ({ book, chapter }, lang) => `${books[book]?.[lang === 'en' ? 0 : 1] ?? book} ${chapter}`
export const ends = (quiz, t, lang) => (quiz.state === 'closed' ? t('quizEnded', { day: endDay(quiz.closes_at, lang) }) : t('quizEnds', { day: endsAt(quiz.closes_at, lang) }))
export const finished = (quiz) => quiz.answered === QUESTIONS

// Every quiz you can see, the latest first, with how far you got. The database decides what comes back.
export const useQuizzes = () => useLoad(() => ask(supabase.rpc('my_quizzes')), [], 'quiz')

const QUESTION = '*, quiz_keys(*), quiz_answers(picked)'

// One quiz with its questions. A right answer comes only with a question you have answered, or once the quiz has closed.
export const useQuiz = (id) => useLoad(async () => {
  const quizzes = await ask(supabase.rpc('my_quizzes'))
  const quiz = quizzes.find((q) => q.id === id)
  if (!quiz) return null
  const questions = await ask(supabase.from('quiz_questions').select(QUESTION).eq('quiz_id', id).order('position'))
  return { quiz, quizzes, questions }
}, [id])

// Saves an answer, then reads the right one. The first answer counts: sending again after a lost reply gives that one back.
export async function answerQuestion(question_id, picked) {
  await ask(supabase.from('quiz_answers').upsert({ question_id, picked }, { ignoreDuplicates: true }))
  return given(await ask(supabase.from('quiz_questions').select(QUESTION).eq('id', question_id).single()))
}
export const given = (question) => ({ ...question.quiz_keys, picked: question.quiz_answers[0].picked })

export const cheer = (score) => (score >= 9 ? 'cheerHigh' : score >= 6 ? 'cheerGood' : 'cheerStart')
