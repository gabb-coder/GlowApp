import { useSyncExternalStore } from 'react'

// One short line over whatever page is open, such as "Saved". It goes by itself.
let line = null
const heard = new Set()
const set = (next) => { line = next; heard.forEach((hear) => hear()) }
// failed: it is bad news, and stays a little longer.
export function tell(words, failed) {
  const mine = { words, failed }
  set(mine)
  setTimeout(() => { if (line === mine) set(null) }, failed ? 8000 : 4000)
}
const listen = (hear) => { heard.add(hear); return () => heard.delete(hear) }
export const useTold = () => useSyncExternalStore(listen, () => line)
