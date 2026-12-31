// The sending program's cryptography, against the worked example in the standard (RFC 8291, appendix A).
import { expect, test } from 'vitest'
import { encrypt, from64, newKey, publicKey, signature, to64 } from '../../supabase/functions/push/webpush.js'
import { message } from '../../supabase/functions/push/words.js'

test('a message is sealed exactly as the standard says', async () => {
  const curve = { name: 'ECDH', namedCurve: 'P-256' }
  const raw = from64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
  const ours = {
    publicKey: await crypto.subtle.importKey('raw', raw, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: to64(raw.slice(1, 33)), y: to64(raw.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, true, ['deriveBits']),
  }
  const phone = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
  expect(to64(await encrypt('When I grow up, I want to be a watermelon', phone, ours, from64('DGv6ra1nlYgDCS1FRnbzlw'))))
    .toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('the signature can be checked with the public half, and is only for that push service', async () => {
  const key = await newKey()
  const [, head, body, sign, k] = (await signature('https://web.push.apple.com/abc', key, 'https://glowgenapp.vercel.app')).match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)
  expect(k).toBe(publicKey(key))
  const check = await crypto.subtle.importKey('raw', from64(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, check, from64(sign), new TextEncoder().encode(`${head}.${body}`))).toBe(true)
  const { aud, exp } = JSON.parse(Buffer.from(body, 'base64url'))
  expect(aud).toBe('https://web.push.apple.com')
  expect(exp * 1000 - Date.now()).toBeLessThan(24 * 3600e3)
})

test('times in a notification are Malaysian, in both languages', () => {
  const say = (kind, language, facts) => message({ kind, about: 'x', language, facts: { cell: 'Lantern', cell_zh: '灯笼', at: '2027-01-02T12:00:00Z', ...facts } })
  expect(say('meeting_tomorrow', 'en')).toMatchObject({ title: 'Lantern cell', body: 'Tomorrow at 8:00 pm. Are you coming?' })
  expect(say('meeting_tomorrow', 'en', { answered: true }).body).toBe('Tomorrow at 8:00 pm. See you there.')
  expect(say('meeting_moved', 'en').body).toBe('The time has changed: Sat 2 January, 8:00 pm.')
  expect(say('meeting_moved', 'zh-Hans')).toMatchObject({ title: '灯笼小组', body: '时间改了：1月2日周六晚上 8:00。' })
  expect(say('meeting_cancelled', 'zh-Hans').body).toBe('1月2日周六的聚会取消了。')
})
