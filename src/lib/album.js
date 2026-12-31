import { useEffect, useRef, useState } from 'react'
import { shrinkPhoto } from './photos.js'
import { ask, supabase } from './supabase.js'

const store = () => supabase.storage.from('camp-photos')
export const fileOf = (photo) => `${photo.event_id}/${photo.id}.jpg`

// A photo opens with a link that lasts ten minutes, so one taken down is soon closed to a link somebody kept.
const LASTS = 600
export function useLinks(photos) {
  const [links, setLinks] = useState({})
  const asked = useRef({})
  const names = photos.map(fileOf)
  const wanted = names.join()
  const get = async (list) => {
    const at = Date.now()
    for (const name of list) asked.current[name] = at
    try {
      const all = await ask(store().createSignedUrls(list, LASTS))
      setLinks((old) => ({ ...old, ...Object.fromEntries(all.map(({ path, signedUrl }) => [path, signedUrl || null])) }))
    } catch {
      setLinks((old) => ({ ...old, ...Object.fromEntries(list.map((name) => [name, null])) }))
    }
  }
  useEffect(() => {
    const now = names.filter((name) => !asked.current[name])
    if (now.length) get(now)
  }, [wanted])
  // A link that has got old is asked for again. One that fails straight away is a photo that is gone.
  const failed = (photo) => {
    const name = fileOf(photo)
    if (Date.now() - asked.current[name] > LASTS * 800) get([name])
    else setLinks((old) => ({ ...old, [name]: null }))
  }
  return { link: (photo) => links[fileOf(photo)], failed, retry: (photo) => { setLinks((old) => ({ ...old, [fileOf(photo)]: undefined })); get([fileOf(photo)]) } }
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
