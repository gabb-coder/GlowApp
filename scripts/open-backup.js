// Opens a downloaded backup:  node scripts/open-backup.js <the file>
// It asks for the password and writes the contents beside it, ending in .json. That file is not locked, so delete it after use.
// docs/stage-1-database.md, "Backups", says how to put it back.
import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { unlock } from '../src/lib/backup.js'

const [file] = process.argv.slice(2)
if (!file) { console.error('Which file? node scripts/open-backup.js <the file>'); process.exit(1) }
const ask = createInterface({ input: process.stdin, output: process.stderr })
const password = await ask.question('Password: ')
ask.close()
try {
  const text = await unlock(readFileSync(file, 'utf8'), password)
  const { taken_at: taken, tables } = JSON.parse(text)
  writeFileSync(`${file}.json`, text, { mode: 0o600 })
  console.log(`Taken ${taken}. ${Object.entries(tables).map(([name, rows]) => `${name.replace('public.', '')}: ${rows.length}`).join(', ')}\nWritten to ${file}.json`)
} catch {
  console.error("That password doesn't open this file.")
  process.exit(1)
}
