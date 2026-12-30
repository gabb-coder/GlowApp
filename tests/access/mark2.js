// A whole quiz: the ten questions from the design, with Chinese. [question, options, right option, verse, why], then the same in Chinese.
const Q = [
  ['Which town was Jesus in when the crowd filled the house?', ['Nazareth', 'Capernaum', 'Bethany', 'Jericho'], 2, '1', 'He had come back to Capernaum.',
    '众人挤满屋子的时候，耶稣在哪座城？', ['拿撒勒', '迦百农', '伯大尼', '耶利哥'], '他又回到了迦百农。'],
  ['How many people carried the paralysed man?', ['Two', 'Three', 'Four', 'Five'], 3, '3', 'Four of them carried him.',
    '有几个人抬着瘫子来？', ['两个', '三个', '四个', '五个'], '是四个人抬来的。'],
  ['How did they get him to Jesus?', ['Through the roof', 'Through a window', 'They waited outside', 'Jesus came out'], 1, '4', 'The crowd was too thick, so they opened the roof.',
    '他们怎样把他带到耶稣面前？', ['从房顶缒下去', '从窗户进去', '在外面等', '耶稣走出来'], '人太多，他们就拆了房顶。'],
  ['What did Jesus tell the man first?', ['Get up and walk', 'Go to the priest', 'Your sins are forgiven', 'Tell no one'], 3, '5', 'Forgiveness came before the healing.',
    '耶稣先对瘫子说了什么？', ['起来行走', '去见祭司', '你的罪赦了', '不要告诉人'], '先赦罪，后医治。'],
  ['Where was Levi sitting when Jesus called him?', ['By a well', 'In a boat', 'In the synagogue', 'At the tax booth'], 4, '14', 'Levi got up and followed him.',
    '耶稣呼召利未的时候，他坐在哪里？', ['井旁', '船上', '会堂里', '税关上'], '利未就起来跟从了耶稣。'],
  ['Who did Jesus say needs a doctor?', ['The rich', 'The sick', 'The old', 'Everyone'], 2, '17', 'He came to call sinners.',
    '耶稣说谁用得着医生？', ['富人', '有病的人', '老人', '每个人'], '他来是要召罪人。'],
  ['Whose disciples were fasting along with the Pharisees?', ["John's", "Moses'", "Levi's", "Jesus'"], 1, '18', 'People asked why the disciples of Jesus did not.',
    '谁的门徒和法利赛人一同禁食？', ['约翰的', '摩西的', '利未的', '耶稣的'], '有人问，耶稣的门徒为什么不禁食。'],
  ['What does new wine need?', ['A clay jar', 'A cool cellar', 'Fresh wineskins', 'Three days'], 3, '22', 'Old skins would burst.',
    '新酒要装在什么里？', ['瓦罐', '阴凉的酒窖', '新皮袋', '等三天'], '旧皮袋会裂开。'],
  ['What did the disciples pick on the Sabbath?', ['Figs', 'Ears of grain', 'Olives', 'Grapes'], 2, '23', 'They were walking through grain fields.',
    '门徒在安息日掐了什么？', ['无花果', '麦穗', '橄榄', '葡萄'], '他们正从麦地经过。'],
  ['The Sabbath was made for whom?', ['Priests', 'Angels', 'Israel only', 'People'], 4, '27', 'People were not made for the Sabbath.',
    '安息日是为谁设立的？', ['祭司', '天使', '只为以色列', '人'], '人不是为安息日设立的。'],
]

// What save_quiz_question takes.
export const asked = (p_quiz, n, change = {}) => {
  const [p_question, p_options, p_right, p_verse, p_why, p_question_zh, p_options_zh, p_why_zh] = Q[n - 1]
  return { p_quiz, p_position: n, p_question, p_question_zh, p_options, p_options_zh, p_verse, p_right, p_why, p_why_zh, ...change }
}
export const RIGHT = Q.map((q) => q[2])

// Puts a finished quiz straight into the database. days: until it closes, or since. Gives back the ids of the questions.
export async function putQuiz(sql, { chapter = 2, days = 3, draft = false } = {}) {
  const [{ id }] = await sql(`insert into quizzes (book, chapter, closes_at, opened_at)
    values ('MRK', $1, now() + $2 * interval '1 day', case when $3 then null else now() - interval '10 days' end) returning id`, [chapter, days, draft])
  const questions = []
  for (let n = 1; n <= 10; n++) {
    const a = asked(id, n)
    const [q] = await sql(`insert into quiz_questions (quiz_id, position, question, question_zh, options, options_zh, verse) values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [id, n, a.p_question, a.p_question_zh, a.p_options, a.p_options_zh, a.p_verse])
    await sql('insert into quiz_keys values ($1, $2, $3, $4)', [q.id, a.p_right, a.p_why, a.p_why_zh])
    questions.push(q.id)
  }
  return { id, questions }
}

// Answers the whole quiz for someone, with the first few wrong.
export const putAnswers = (sql, person, quiz, wrong = 0) => sql(`insert into quiz_answers (person_id, question_id, picked)
  select $1, q.id, case when q.position <= $3 then k.right_option % 4 + 1 else k.right_option end
  from quiz_questions q join quiz_keys k on k.question_id = q.id where q.quiz_id = $2`, [person, quiz.id, wrong])
