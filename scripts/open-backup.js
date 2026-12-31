// Opens a downloaded backup:  node scripts/open-backup.js <the file>
// It asks for the password and writes two files beside it: the contents (.json), and what puts them back (.sql).
// They are not locked, so delete both after use.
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
  writeFileSync(`${file}.sql`, `select * from private.put_back('${JSON.stringify(tables).replaceAll("'", "''")}');\n`, { mode: 0o600 })
  console.log(`Taken ${taken}. ${Object.entries(tables).map(([name, rows]) => `${name.replace('public.', '')}: ${rows.length}`).join(', ')}\nWritten to ${file}.json and ${file}.sql`)
} catch {
  console.error("That password doesn't open this file.")
  process.exit(1)
}
