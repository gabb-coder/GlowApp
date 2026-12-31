// The owner downloads a backup, locked with a password, and it opens again.
import { readFileSync } from 'node:fs'
import { afterEach, expect, test } from 'vitest'
import { unlock } from '../../src/lib/backup.js'
import { world } from '../access/world.js'
import { closePhones, phone, press, see } from './browser.js'

afterEach(closePhones)

test('the owner makes, saves and can open the file', async () => {
  const page = await phone('gabriel', '/console/backups')
  await press(page, 'Download a backup')
  const box = page.getByRole('dialog')
  await box.getByRole('textbox', { name: 'Your own Glow Gen password' }).fill('not this one')
  await box.getByRole('textbox', { name: 'New password for this file' }).fill('short')
  await press(page, 'Make the file')
  await see(page, 'Use 12 characters or more.')
  await box.getByRole('textbox', { name: 'New password for this file' }).fill('a long password 1')
  await box.getByRole('textbox', { name: 'The same password again' }).fill('a long password 2')
  await press(page, 'Make the file')
  await see(page, "The two passwords aren't the same.")
  await box.getByRole('textbox', { name: 'The same password again' }).fill('a long password 1')
  await press(page, 'Make the file')
  await see(page, "That isn't your current password.")
  await box.getByRole('textbox', { name: 'Your own Glow Gen password' }).fill(world.password)
  await press(page, 'Make the file')
  await see(page, 'The file is ready and locked.')
  const waiting = page.waitForEvent('download')
  await press(page, 'Save the file')
  const file = await waiting
  expect(file.suggestedFilename()).toMatch(/^glow-gen-\d{4}-\d\d-\d\d\.backup$/)
  const text = readFileSync(await file.path(), 'utf8')
  expect(text).not.toContain('joel')
  expect(JSON.parse(await unlock(text, 'a long password 1')).tables['public.profiles'].map((p) => p.name)).toContain('joel')
  await press(page, 'Close')
  await see(page, 'Last download: ')
})

test('another developer does not see it', async () => {
  const page = await phone('mei', '/console/backups')
  await see(page, 'People and access')
  expect(new URL(page.url()).pathname).toBe('/console')
  expect(await page.locator('.console nav a').allInnerTexts()).toEqual(['People', 'Features', 'Changes', 'Cells'])
  expect(await page.getByText('Download a backup').count()).toBe(0)
})
