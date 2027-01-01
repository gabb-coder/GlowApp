// Finds the web addresses in what someone typed, so they can be tapped. Only https, and never one with a user name in it,
// which could look like another site. Gives back pieces of text, some with an href. Nothing here is ever read as HTML.
const PART = /[^\s<>"'`\\\u200b-\u200f\u2018-\u201f\u202a-\u202e\u2060-\u2069\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.source
const ADDRESS = new RegExp(`https://${PART}+`, 'gi')
// Chinese right after an address may be the next words or the rest of it. Only whoever typed it knows.
const RUNS_ON = new RegExp(`https://${PART}*(?=[\\u3400-\\u9fff])`, 'i')
export const runsOn = (text) => text.match(RUNS_ON)?.[0]

export function hrefOf(typed) {
  try {
    const url = new URL(typed)
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? url.href : null
  } catch { return null }
}

export function pieces(text) {
  const found = []
  let from = 0
  for (const { 0: match, index } of text.matchAll(ADDRESS)) {
    // The full stop after an address ends the sentence, and a bracket around it is not part of it. A name can end in _.
    let typed = match.replace(/[.,;:!?*~]+$/, '')
    while (/[)\]}]$/.test(typed) && !/[([{]/.test(typed)) typed = typed.slice(0, -1).replace(/[.,;:!?]+$/, '')
    const href = hrefOf(typed)
    if (!href) continue
    if (index > from) found.push({ text: text.slice(from, index) })
    found.push({ text: typed, href })
    from = index + typed.length
  }
  if (from < text.length) found.push({ text: text.slice(from) })
  return found
}
