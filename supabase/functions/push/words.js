// What each notification says. It may show on a locked phone, so never a person's name, a payment or anything written in private.
const zone = 'Asia/Kuala_Lumpur'
const parts = (at, options) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...options }).formatToParts(new Date(at)).map((p) => [p.type, p.value]))
const clock = (at, zh) => {
  const { hour, minute } = parts(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const h = Number(hour)
  const twelve = `${h % 12 || 12}:${minute}`
  return zh ? `${h < 12 ? '早上' : h < 18 ? '下午' : '晚上'} ${twelve}` : `${twelve} ${h < 12 ? 'am' : 'pm'}`
}
const date = (at, zh) => {
  if (zh) return new Intl.DateTimeFormat('zh-CN', { timeZone: zone, month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(at))
  const { weekday, day, month } = parts(at, { weekday: 'short', day: 'numeric', month: 'long' })
  return `${weekday} ${day} ${month}`
}
const both = (at, zh) => (zh ? `${date(at, zh)}${clock(at, zh)}` : `${date(at)}, ${clock(at)}`)

// Each gives back the title, the words in English and Chinese, and the page to open.
const kinds = {
  test: () => [['Glow Gen', 'Glow Gen'], ['Notifications work on this phone.', '这部手机可以收到通知了。'], '/settings'],
  meeting_tomorrow: (f) => [cell(f), f.answered
    ? [`Tomorrow at ${clock(f.at)}. See you there.`, `明天${clock(f.at, true)}，到时见。`]
    : [`Tomorrow at ${clock(f.at)}. Are you coming?`, `明天${clock(f.at, true)}。你会来吗？`], '/cell'],
  meeting_moved: (f) => [cell(f), [`The time has changed: ${both(f.at)}.`, `时间改了：${both(f.at, true)}。`], '/cell'],
  meeting_cancelled: (f) => [cell(f), [`${date(f.at)} is cancelled.`, `${date(f.at, true)}的聚会取消了。`], '/cell'],
  attendance_left: (f, id) => [cell(f), [`Attendance for ${date(f.at)} is not taken yet.`, `${date(f.at, true)}的出席还没记录。`], `/attendance/${id}`],
  quiz_closing: () => [['The quiz closes tomorrow', '问答明天截止'], ['There is still time to finish it.', '还来得及做完。'], '/quiz'],
  sermon: (f, id) => [title(f), ['A new message is up. You can write your own notes on it.', '新的信息上来了。你可以写自己的笔记。'], `/sermons/${id}`],
  reading: (f) => [title(f), ["Today's reading is waiting for you.", '今天的经文还没读，点开看看。'], '/plan'],
  prayer_news: () => [wall, ['There is news about a request you prayed for.', '你代祷过的一件事有新消息。'], '/prayer'],
  prayer_answered: () => [wall, ['A prayer you joined in has been answered.', '你一起祷告过的一件事，神应允了。'], '/prayer'],
  quiz_open: () => [['New quiz', '新问答'], ['Ten questions are ready for you.', '十道题准备好了。'], '/quiz'],
  // The same words as for a receipt, so nobody reading the phone learns that money is owed.
  pay_reminder: (f, id) => kinds.receipt_again(f, id),
  event_tomorrow: (f, id) => [title(f), [`Tomorrow at ${clock(f.at)}.`, `明天${clock(f.at, true)}。`], `/events/${id}`],
  event_moved: (f, id) => [title(f), [`The time has changed: ${both(f.at)}.`, `时间改了：${both(f.at, true)}。`], `/events/${id}`],
  event_cancelled: (f, id) => [title(f), ['This event is cancelled.', '这个活动取消了。'], `/events/${id}`],
  paid: (f, id) => [title(f), ['Your sign-up has been updated.', '你的报名有更新。'], `/events/${id}`],
  receipt_again: (f, id) => [title(f), ['Your sign-up needs something from you.', '你的报名还差一点，请打开看看。'], `/events/${id}`],
  news: (f) => [title(f), f.cell ? [`News for ${f.cell} cell.`, `${f.cell_zh || f.cell}小组的消息。`] : ['News from Glow Gen.', 'Glow Gen 的消息。'], '/news'],
  serving_ask: (f, id) => [team, [`You are on the roster for ${both(f.at)}. Can you make it?`, `${both(f.at, true)}的敬拜排了你服事。你可以吗？`], `/worship/${id}`],
  serving_tomorrow: (f, id) => [team, f.answered
    ? [`You are serving tomorrow at ${clock(f.at)}.`, `你明天${clock(f.at, true)}服事。`]
    : [`You are on the roster for tomorrow at ${clock(f.at)}. Can you make it?`, `明天${clock(f.at, true)}排了你服事。你可以吗？`], `/worship/${id}`],
  service_moved: (f, id) => [team, [`The time has changed: ${both(f.at)}.`, `时间改了：${both(f.at, true)}。`], `/worship/${id}`],
  service_cancelled: (f) => [team, [`${date(f.at)} is cancelled.`, `${date(f.at, true)}的敬拜取消了。`], '/worship'],
  swap_asked: (f) => [team, [`Can you take someone's part on ${date(f.at)}?`, `${date(f.at, true)}有人请你代替他服事。你可以吗？`], '/worship'],
  swap_taken: (f) => [team, [`Your part on ${date(f.at)} has been taken.`, `${date(f.at, true)}有人代替你服事了。`], '/worship'],
  swap_refused: (f, id) => [team, [`The person you asked can't make ${date(f.at)}. You can ask someone else.`, `你问的人${date(f.at, true)}来不了。你可以再问别人。`], `/worship/${id}`],
  place: (f, id) => [title(f), ['You have a place now. Tap to see what is next.', '你有名额了。点开看看下一步。'], `/events/${id}`],
}
const team = ['Worship team', '敬拜团队']
const wall = ['Prayer wall', '代祷墙']
const cell = (f) => [`${f.cell} cell`, `${f.cell_zh || f.cell}小组`]
const title = (f) => [f.title, f.title_zh || f.title]

export function message({ kind, about, language, facts }) {
  const [heading, words, url] = kinds[kind](facts, about)
  const n = language === 'zh-Hans' ? 1 : 0
  // The same kind about the same thing replaces the last one on the phone.
  return { title: heading[n], body: words[n], url, tag: `${kind} ${about ?? ''}` }
}
