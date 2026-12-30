// Opens the real built app in a browser, as a chosen person.
import { afterAll, beforeAll, expect } from 'vitest'
import { chromium } from 'playwright'
import { build, preview } from 'vite'
import { sql, world } from '../access/world.js'

const PORT = 4199
export const app = `http://127.0.0.1:${PORT}`
const { security } = await import('./headers.js')
let browser, server
const open = []

beforeAll(async () => {
  process.env.VITE_SUPABASE_URL = world.url
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = world.key
  await build({ logLevel: 'error', build: { outDir: 'dist-test', emptyOutDir: true } })
  // The same security headers as the live site, except that the database is on this machine.
  server = await preview({ logLevel: 'error', build: { outDir: 'dist-test' }, preview: { host: '127.0.0.1', port: PORT, strictPort: true, headers: security(world.url) } })
  browser = await chromium.launch()
}, 60000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

// A phone of their own. Anything the page reports as an error fails the test.
export async function phone(who, path = '/', options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-GB', ...options })
  if (who) {
    await context.addInitScript((session) => {
      if (!sessionStorage.getItem('placed')) localStorage.setItem('sb-127-auth-token', JSON.stringify(session))
      sessionStorage.setItem('placed', 'yes')
    }, world.people[who].session)
  }
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.problems = []
  page.on('pageerror', (e) => page.problems.push(String(e)))
  page.on('response', async (r) => {
    if (r.status() >= 400) page.problems.push(`${r.status()} ${r.url()} ${await r.text().catch(() => '')}`)
  })
  page.on('console', (m) => m.type() === 'error' && page.problems.push(m.text()))
  open.push({ page, context })
  await page.goto(app + path)
  return page
}

export async function closePhones() {
  const problems = open.flatMap(({ page }) => page.problems)
  await Promise.all(open.splice(0).map(({ context }) => context.close()))
  expect(problems).toEqual([])
}

export const see = (page, text) => page.getByText(text, { exact: false }).first().waitFor()
export const press = (page, name) => page.getByRole('button', { name, exact: true }).click()

// What is stored settles a moment after a tap.
export async function stored(query, args, want) {
  await expect.poll(async () => sql(query, args), { timeout: 5000 }).toEqual(want)
}

export async function emailedCode(email) {
  for (let i = 0; i < 60; i++) {
    const found = await (await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()
    if (found.messages?.length) {
      const mail = await (await fetch(`http://127.0.0.1:54324/api/v1/message/${found.messages[0].ID}`)).json()
      return mail.Text.match(/\b\d{8}\b/)[0]
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`No email for ${email}`)
}
