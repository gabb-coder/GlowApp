import { useEffect, useState } from 'react'
import { ask, supabase } from './supabase.js'

const store = () => supabase.storage.from('photos')

// A photo opens with a link that lasts an hour. Each is asked for once, and all the faces on a screen in one request.
const HOUR = 36e5
const links = new Map()
let waiting = null
supabase.auth.onAuthStateChange((event) => event === 'SIGNED_OUT' && links.clear())

const known = (name) => {
  const link = links.get(name)
  return link && Date.now() - link.at < HOUR * .8 ? link.url : undefined
}

function linkFor(name) {
  if (!waiting) {
    const names = new Set()
    const at = Date.now()
    const answer = new Promise((go) => setTimeout(go)).then(() => {
      waiting = null
      return ask(store().createSignedUrls([...names], HOUR / 1000))
    }).then((all) => {
      for (const { path, signedUrl } of all) if (signedUrl) links.set(path, { url: signedUrl, at })
    }).catch(() => {}) // The drawn picture shows instead.
    waiting = { names, answer }
  }
  waiting.names.add(name)
  return waiting.answer.then(() => known(name) ?? null)
}

// The link to show, null for the drawn picture, or undefined while it is being asked for.
export function usePhoto(name) {
  // Kept from the start, so a photo already showing stays when its link gets old.
  const [found, setFound] = useState(() => ({ name, url: known(name) }))
  const url = !name ? null : found.name === name ? found.url : known(name)
  useEffect(() => {
    if (url !== undefined) return
    let here = true
    linkFor(name).then((link) => here && setFound({ name, url: link }))
    return () => { here = false }
  }, [name, url])
  return [url, () => setFound({ name, url: null })]
}

// Clears away the files in a folder that nothing uses, such as someone's old photos. False if it failed.
export async function clearFolder(bucket, folder, keep) {
  try {
    const files = await ask(supabase.storage.from(bucket).list(folder, { limit: 1000 }))
    const old = files.map((f) => `${folder}/${f.name}`).filter((name) => name !== keep)
    if (old.length) await ask(supabase.storage.from(bucket).remove(old))
    return true
  } catch { return false }
}

// If this fails the next change clears them, and until then only that person and developers can open them.
export const clearPhotos = (person, keep) => clearFolder('photos', person, keep)

export async function savePhoto(me, file) {
  await clearPhotos(me.id, me.photo)
  const name = `${me.id}/${crypto.randomUUID()}.jpg`
  await ask(store().upload(name, file, { contentType: 'image/jpeg' }))
  await ask(supabase.rpc('use_my_photo', { p_file: name }))
  await clearPhotos(me.id, name)
}

// A picture as an address of its own, the only kind the site's rules allow for one that is not from a server.
export const asAddress = (file) => new Promise((go, fail) => {
  const reader = new FileReader()
  reader.onload = () => go(reader.result)
  reader.onerror = fail
  reader.readAsDataURL(file)
})

const load = (src) => new Promise((go, fail) => {
  const image = new Image()
  image.onload = () => go(image)
  image.onerror = fail
  image.src = src
})

// Draws part of a picture again on white. What the phone hid in the file, such as where it was taken, is left behind.
function draw(image, [x, y, w, h], width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, width, height)
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(image, x, y, w, h, 0, 0, width, height)
  return canvas
}

// Opens the file and makes it no longer than 1600 on either side. Throws if it is not a picture this phone can open.
async function smaller(file) {
  const image = await load(await asAddress(file))
  const { naturalWidth: w, naturalHeight: h } = image
  const scale = Math.min(1, 1600 / Math.max(w, h))
  return draw(image, [0, 0, w, h], Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)))
}
const jpeg = (canvas, quality) => new Promise((go, fail) => canvas.toBlob((file) => (file ? go(file) : fail(new Error('empty'))), 'image/jpeg', quality))

// Small enough to move about smoothly.
export const openPhoto = async (file) => load((await smaller(file)).toDataURL('image/jpeg', .92))
// The whole picture, for an album.
export const shrinkPhoto = async (file) => jpeg(await smaller(file), .8)

// The square inside the circle, as a small JPEG.
export const cutPhoto = (image, { x, y, side }) => jpeg(draw(image, [x - side / 2, y - side / 2, side, side], 320, 320), .86)
