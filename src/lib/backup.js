// Locks a backup with a password before it leaves the phone, and opens it again. Used by scripts/open-backup.js too.
const KIND = 'Glow Gen backup'
const to64 = (data) => { let s = ''; for (const b of new Uint8Array(data)) s += String.fromCharCode(b); return btoa(s) }
const from64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

async function keyFrom(password, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function lock(text, password, rounds = 600000) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, rounds), new TextEncoder().encode(text))
  return JSON.stringify({ kind: KIND, version: 1, rounds, salt: to64(salt), iv: to64(iv), data: to64(data) })
}

// Throws if the password is wrong or the file has been changed.
export async function unlock(file, password) {
  const { kind, version, rounds, salt, iv, data } = JSON.parse(file)
  if (kind !== KIND || version !== 1) throw new Error('Not a Glow Gen backup')
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: from64(iv) }, await keyFrom(password, from64(salt), rounds), from64(data)))
}
