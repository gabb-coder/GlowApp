import { encrypt, newKey, publicKey, signature } from './webpush.js'
import { message } from './words.js'

const CONTACT = 'https://glowgenapp.vercel.app'

// call(name, args) asks the database. post is fetch, except in the tests.
export async function send(call, door, post = fetch) {
  let sent = 0
  // A few rounds, so a message to everyone does not wait minutes, and always an end.
  for (let round = 0; round < 10; round++) {
    const { key, notices } = await call('take_notices', { p_door: door })
    if (!key) {
      const made = await newKey()
      await call('keep_push_key', { p_door: door, p_key: made, p_public: publicKey(made) })
      continue
    }
    if (!notices.length) return sent
    const done = []
    const gone = []
    await Promise.all(notices.map(async (notice) => {
      // A kind it does not know yet must not hold up the others.
      let text
      try { text = JSON.stringify(message(notice)) } catch { return }
      const answers = await Promise.all(notice.phones.map((phone) => deliver(phone, text, key, post).catch(() => 0)))
      answers.forEach((status, i) => { if (status === 404 || status === 410) gone.push(notice.phones[i].endpoint) })
      // Tried again only if no phone took it, so nobody hears the same thing twice.
      if (answers.some((status) => status >= 200 && status < 300)) { done.push(notice.id); sent++ }
    }))
    await call('settle_notices', { p_door: door, p_done: done, p_gone: gone })
  }
  return sent
}

async function deliver(phone, text, key, post) {
  const answer = await post(phone.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await signature(phone.endpoint, key, CONTACT), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: '43200', Urgency: 'normal',
    },
    body: await encrypt(text, phone),
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  })
  await answer.body?.cancel()
  return answer.status
}
