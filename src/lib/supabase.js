import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

const storageKey = 'glow.session'
export const supabase = createClient(url, key, { auth: { detectSessionInUrl: false, storageKey } })
export const hasSavedSession = () => localStorage.getItem(storageKey) !== null

// A password or invite code is noted and counted before the database will check it. False means too many tries.
export const noteGuess = (kind, guess) => ask(supabase.rpc('note_guess', { p_kind: kind, p_guess: guess }))

// Gives back the data, or throws, so every caller handles failure the same way.
export async function ask(query) {
  const { data, error } = await query
  if (error) throw error
  return data
}
