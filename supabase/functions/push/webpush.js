// Encrypts a message for one phone (RFC 8291) and signs it as Glow Gen (RFC 8292), with the runtime's own cryptography.
const bytes = (text) => new TextEncoder().encode(text)
const join = (...parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => { all.set(p, at); return at + p.length }, 0)
  return all
}
export const from64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
export const to64 = (data) => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const ECDH = { name: 'ECDH', namedCurve: 'P-256' }
const derive = async (salt, secret, info, length) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), length * 8))

// "ours" and "salt" are given only by the test, to match the example in the standard.
export async function encrypt(text, phone, ours, salt = crypto.getRandomValues(new Uint8Array(16))) {
  ours ??= await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const theirKey = from64(phone.p256dh)
  const ourKey = new Uint8Array(await crypto.subtle.exportKey('raw', ours.publicKey))
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirKey, ECDH, false, []) }, ours.privateKey, 256))
  const secret = await derive(from64(phone.auth), shared, join(bytes('WebPush: info\0'), theirKey, ourKey), 32)
  const key = await crypto.subtle.importKey('raw', await derive(salt, secret, bytes('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await derive(salt, secret, bytes('Content-Encoding: nonce\0'), 12)
  // The 2 marks the last and only record.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(bytes(text), new Uint8Array([2]))))
  return join(salt, new Uint8Array([0, 0, 16, 0, ourKey.length]), ourKey, sealed)
}

export async function newKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { kty, crv, x, y, d }
}
export const publicKey = ({ x, y }) => to64(join(new Uint8Array([4]), from64(x), from64(y)))

export async function signature(endpoint, jwk, contact, now = Date.now()) {
  const part = (data) => to64(bytes(JSON.stringify(data)))
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  return `vapid t=${text}.${to64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(text)))}, k=${publicKey(jwk)}`
}
