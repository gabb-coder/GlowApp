// However YouTube gives a link, kept in one short form, the only one the database takes. Nothing when it is not a YouTube video.
export function videoLink(typed) {
  const text = typed.trim()
  let url
  try { url = new URL(/^[a-z]+:/i.test(text) ? text : `https://${text}`) } catch { return null }
  const site = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
  const [first, second] = url.pathname.split('/').filter(Boolean)
  const id = site === 'youtu.be' ? first : ['youtube.com', 'youtube-nocookie.com'].includes(site) && (url.searchParams.get('v') ?? (['shorts', 'live', 'embed'].includes(first) ? second : null))
  return /^https?:$/.test(url.protocol) && /^[\w-]{11}$/.test(id) ? `https://youtu.be/${id}` : null
}
