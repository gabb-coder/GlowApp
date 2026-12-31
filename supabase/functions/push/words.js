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
  quiz_open: () => [['New quiz', '新问答'], ['Ten questions are ready for you.', '十道题准备好了。'], '/quiz'],
  event_tomorrow: (f, id) => [title(f), [`Tomorrow at ${clock(f.at)}.`, `明天${clock(f.at, true)}。`], `/events/${id}`],
  event_moved: (f, id) => [title(f), [`The time has changed: ${both(f.at)}.`, `时间改了：${both(f.at, true)}。`], `/events/${id}`],
  event_cancelled: (f, id) => [title(f), ['This event is cancelled.', '这个活动取消了。'], `/events/${id}`],
  paid: (f, id) => [title(f), ['Your sign-up has been updated.', '你的报名有更新。'], `/events/${id}`],
  receipt_again: (f, id) => [title(f), ['Your sign-up needs something from you.', '你的报名还差一点，请打开看看。'], `/events/${id}`],
}
const cell = (f) => [`${f.cell} cell`, `${f.cell_zh || f.cell}小组`]
const title = (f) => [f.title, f.title_zh || f.title]

export function message({ kind, about, language, facts }) {
  const [heading, words, url] = kinds[kind](facts, about)
  const n = language === 'zh-Hans' ? 1 : 0
  // The same kind about the same thing replaces the last one on the phone.
  return { title: heading[n], body: words[n], url, tag: `${kind} ${about ?? ''}` }
}
