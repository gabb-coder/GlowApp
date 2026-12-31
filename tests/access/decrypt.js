// What a phone does with a message, written apart from the code that seals it.
import { createDecipheriv, hkdfSync } from 'node:crypto'

export function decrypt(data, keys, auth) {
  const salt = data.subarray(0, 16)
  const size = data[20]
  const theirs = data.subarray(21, 21 + size)
  const sealed = data.subarray(21 + size)
  const secret = hkdfSync('sha256', keys.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), theirs]), 32)
  const part = (info, length) => Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, Buffer.from(`Content-Encoding: ${info}\0`), length))
  const open = createDecipheriv('aes-128-gcm', part('aes128gcm', 16), part('nonce', 12))
  open.setAuthTag(sealed.subarray(-16))
  const text = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()])
  return text.subarray(0, text.lastIndexOf(2)).toString()
}
