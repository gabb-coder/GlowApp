import { useEffect, useState } from 'react'
import { asAddress, shrinkPhoto } from './photos.js'
import { ask, supabase } from './supabase.js'

const store = () => supabase.storage.from('camp-photos')
export const fileOf = (photo) => `${photo.event_id}/${photo.id}.jpg`

// Downloaded as whoever is signed in, and kept only while it is wanted. Never a link: that would open for anyone who has it,
// also once the photo is taken down. src is undefined while it loads, and null if it can't be opened.
// list: when it is read again, one that failed is tried again.
export const usePicture = (photo, wanted = true, list) => useFile('camp-photos', fileOf(photo), wanted, list)
export function useFile(bucket, name, wanted, list) {
  const [src, setSrc] = useState()
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!wanted) return
    const stop = new AbortController()
    const show = (found) => stop.signal.aborted || setSrc(found)
    ask(supabase.storage.from(bucket).download(name, {}, { signal: stop.signal })).then(asAddress).then(show, () => show(null))
    return () => { stop.abort(); setSrc(undefined) }
  }, [bucket, name, wanted, tries])
  const [seen, setSeen] = useState(list)
  if (seen !== list) {
    setSeen(list)
    if (src === null) { setSrc(undefined); setTries(tries + 1) }
  }
  return { src, failed: () => setSrc(null), retry: () => setTries(tries + 1) }
}

// Whether it is on the screen, or a short scroll away.
export function useNear(ref) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    const eye = new IntersectionObserver((seen) => setNear(seen.at(-1).isIntersecting), { rootMargin: '300px' })
    eye.observe(ref.current)
    return () => eye.disconnect()
  }, [ref])
  return near
}

// Each photo keeps its own id, so trying again never adds one twice.
export async function addPhoto(event, item) {
  if (!item.up) {
    let small
    try { small = await shrinkPhoto(item.file) } catch { return false }
    const { error } = await store().upload(`${event.id}/${item.id}.jpg`, small, { contentType: 'image/jpeg' })
    // Already there, from a try whose answer was lost.
    if (error && String(error.statusCode) !== '409') throw error
    item.up = true
  }
  await ask(supabase.rpc('add_camp_photo', { p_event: event.id, p_photo: item.id }))
  return true
}

export async function deletePhoto(photo) {
  await ask(supabase.rpc('delete_camp_photo', { p_photo: photo.id }))
  await store().remove([fileOf(photo)]).catch(() => {}) // If this fails, clearLoose does it later.
}

// Files whose photo was deleted, or never got added. An hour's grace leaves alone what another leader is adding now.
export async function clearLoose(event, photos) {
  try {
    const files = await ask(store().list(event.id, { limit: 1000 }))
    const used = new Set(photos.map((p) => `${p.id}.jpg`))
    const loose = files.filter((f) => !used.has(f.name) && Date.parse(f.created_at) < Date.now() - 36e5).map((f) => `${event.id}/${f.name}`)
    if (loose.length) await store().remove(loose)
  } catch { /* Tried again next time. */ }
}
