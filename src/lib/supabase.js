import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const supabase = createClient(url, key, { auth: { detectSessionInUrl: false } })

// For the parent's page. It never uses a saved sign-in, because the database
// refuses a parent's answer from anyone who has a Glow Gen account.
export const signedOut = () => createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'glow-parent' },
})

// Gives back the data, or throws, so every caller handles failure the same way.
export async function ask(query) {
  const { data, error } = await query
  if (error) throw error
  return data
}
