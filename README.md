# Glow Gen

The Glow Gen youth app. A web app in English and Simplified Chinese that people add to their home screen. It is drawn for phones first, and fits tablets, computers and TVs too.
Stage 1 has joining and sign-in, the cell page, and the developer console.
Today's verse came next: a verse for every date in both languages, and a lantern for each day it is read.
Then the quiz: ten questions on a chapter, written in the app by quiz leaders, with each cell's average.
Then the worship schedule: rosters, songs with chord sheets, swaps and days away.
Then events and camp: sign-up, payment receipts and the list for camp leaders.
Then attendance and follow-up: who came to cell, who has missed a few weeks, and notes for whoever checks in on them.
Then the prayer wall: requests for a cell or for everyone, with or without a name.
Then twelve smaller parts, such as announcements, sermon notes, reading plans, camp albums, phone notifications and backups. Each starts switched off for everyone but developers.

The database, not the screens, decides what each person can see and change.
[docs/stage-1-database.md](docs/stage-1-database.md) lists every table and rule.

Playing a quiz live together comes in a later stage.

## Run it on a computer

You need Node 22 and Docker.

```bash
npm install
npm run db:start
cp .env.example .env.local
npm run dev
```

`db:start` prints the address and the publishable key for `.env.local`.

## Test it

```bash
npm test
```

This **empties the database on your computer** and fills it with test people. It runs two suites:

- `npm run test:access` signs in as the wrong person for each rule and expects nothing back.
- `npm run test:screens` uses the built app in a real browser as a member, leader and developer.

## Put it live

1. **Database.** Create a Supabase project in Singapore, then run `npx supabase link` and `npx supabase db push`.
2. **Sign-in.** Glow Gen sends no emails. In Supabase, under Authentication, Sign In / Providers:
   - In "User Signups", switch "Confirm email" off and save. While it is on, nobody can join.
   - Open "Email", set the minimum password length to 8, switch "Secure password change" on and save.
3. **Website.** Import this repository into Vercel. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
   Only the publishable key goes here. The build stops if it is given a secret one.
4. **The owner.** In the Supabase SQL editor:

   ```sql
   select private.make_owner_code();
   ```

   Whoever joins with this code becomes the owner, so treat it like a password. It works once, for 7 days.
   The owner then adds cells, makes invite codes and chooses developers, all in the developer console.

5. **Notifications.** They are sent by a small program, `supabase/functions/push`. Run `npx supabase functions deploy push --no-verify-jwt`,
   then tell the database where it is, in the SQL editor:

   ```sql
   select vault.create_secret('https://<project>.supabase.co/functions/v1/push', 'push_address');
   ```

   Without this address nothing is sent, so a copy of the database can never message anyone.
   When an update changes both, deploy the program before the database, so it knows every kind of message it is handed.

## Backups

The database copies itself every night and keeps 7 days. The owner can also download a locked copy in the developer console, and should keep one outside Supabase.
[docs/stage-1-database.md](docs/stage-1-database.md) says how to put something back, under "Backups".
On Supabase's free plan a project is paused after about a week without use. Someone then has to open the Supabase dashboard and restore it.

## Forgotten passwords

A developer opens the person in the console and makes a password link to send them. Only the owner can do this for a developer.
If the owner forgets theirs, run this in the Supabase SQL editor, then open `/password#` followed by the result in the app:

```sql
select private.make_password_link_for('their-email@example.com');
```

## Removing someone

A developer opens the person in the console and taps "Remove from Glow Gen". That deletes their account and everything about them, for good.
Only the owner can remove a developer. To lock someone out and keep everything, pause them instead.

## The privacy notice

The owner approved the privacy notice, as version 1, on 31 December 2026. Version 2 adds photos, version 3 what happens when someone is removed, version 4 the twelve parts added after stage 1, and version 5 takes out parent approval. All four are waiting for the owner's approval.
Its words are in `src/text/en.js` and `src/text/zh.js`. When they change, get them approved again
and change the version in `src/lib/consent.js`.

Before switching on "Attendance and follow-up" or "Prayer wall", tell everyone who joined under an earlier notice
about attendance, follow-up notes and the youth pastor, or about who sees prayer requests and who can find out who asked. The version each agreed to is in `person_details.consent_version`.

## People under 18

The app does not ask parents anything. Anyone with an invite code gets in at once, signs up for camps and says for themself whether they may be in photos.
Ask for a parent's or guardian's permission outside the app, for example on a paper form, before someone under 18 joins or goes to a camp.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/screens` | One file for each screen |
| `src/text` | Every word in the app, in both languages, the 366 daily verses and the books of the Bible |
| `src/lib` | Sign-in, dates and loading |
| `src/art` | Drawings taken from the designs |
| `supabase/migrations` | Tables, access rules and actions |
| `supabase/functions/push` | Sends phone notifications |
| `scripts` | Opens a downloaded backup |
| `tests` | Access tests and browser tests |
