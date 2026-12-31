import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { isPublicKey } from './src/lib/publicKey.js'

// The oldest browsers the app is built for: phones and computers from late 2020, TVs from 2022. See src/lib/older.js.
const OLDEST = ['chrome87', 'edge88', 'firefox78', 'safari14']

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (command === 'build') {
    // Everything named VITE_ ends up in the browser, so nothing else may use that name.
    // Vercel adds its own VITE_VERCEL_ names (address, branch), which the app does not use.
    const extra = Object.keys(env).filter((k) => !k.startsWith('VITE_VERCEL_') && !['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'].includes(k))
    if (extra.length) throw new Error(`These would be visible to everyone: ${extra.join(', ')}`)
    if (!env.VITE_SUPABASE_URL) throw new Error('VITE_SUPABASE_URL is missing')
    if (!isPublicKey(env.VITE_SUPABASE_PUBLISHABLE_KEY)) {
      throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must be the publishable (or anon) key, never a secret one')
    }
  }
  return { plugins: [react()], build: { assetsInlineLimit: 0, target: OLDEST } }
})
