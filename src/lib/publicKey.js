// True only for a key that is safe in a browser: sb_publishable_... or an older "anon" key.
export function isPublicKey(key) {
  if (!key) return false
  if (key.startsWith('sb_publishable_')) return true
  try {
    const body = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(body)).role === 'anon'
  } catch {
    return false
  }
}
