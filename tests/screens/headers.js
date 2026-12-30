import { readFileSync } from 'node:fs'

export function security(databaseUrl) {
  const { headers } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  return Object.fromEntries(headers[0].headers.map((h) => [h.key, h.value.replaceAll('https://*.supabase.co', databaseUrl)]))
}
