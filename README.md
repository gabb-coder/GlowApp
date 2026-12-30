# Glow Gen

The Glow Gen youth app. A phone-first web app in English and Simplified Chinese that people add to their home screen.
Stage 1 has joining and sign-in, parent approval for under-18s, the cell page, and the developer console.

The database, not the screens, decides what each person can see and change.
[docs/stage-1-database.md](docs/stage-1-database.md) lists every table and rule.

The quiz, worship schedule, events and camp, prayer wall, daily verse, attendance, and "Privacy and backup" come in later stages.

## Run it on a computer

You need Node 22 and Docker.

```bash
npm install
npm run db:start
cp .env.example .env.local
npm run dev
```

`db:start` prints the address and the publishable key for `.env.local`. Emails sent on your computer arrive at <http://127.0.0.1:54324>.

## Test it

```bash
npm test
```

This **empties the database on your computer** and fills it with test people. It runs two suites:

- `npm run test:access` signs in as the wrong person for each rule and expects nothing back.
- `npm run test:screens` uses the built app in a real browser as a member, leader, developer, teen and parent.

## Put it live

1. **Database.** Create a Supabase project in Singapore, then run `npx supabase link` and `npx supabase db push`.
2. **Sign-in email.** In Supabase, under Authentication:
   - Connect your own email sending service. The built-in one only sends a few emails an hour.
   - Use `supabase/templates/code.html` for both the "Confirm signup" and "Magic Link" emails.
   - Set the code length to 8 and its life to 3600 seconds.
   - Leave "Confirm email" on.
3. **Website.** Import this repository into Vercel. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
   Only the publishable key goes here. The build stops if it is given a secret one.
4. **First cell and code.** In the Supabase SQL editor:

   ```sql
   insert into cells (name, name_zh) values ('Lantern', '灯笼');
   select private.make_code((select id from cells where name = 'Lantern'), 20, 30);
   ```

5. **First two developers.** Both join in the app with that code. Then, once for each:

   ```sql
   select private.appoint_first_developer('their-email@example.com');
   ```

   After that, a new developer always needs a second developer to approve.

Before anyone under 18 joins, replace the draft privacy notice in `src/text/en.js` and `src/text/zh.js`,
and change the version in `src/lib/consent.js`.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/screens` | One file for each screen |
| `src/text` | Every word in the app, in both languages |
| `src/lib` | Sign-in, dates and loading |
| `src/art` | Drawings taken from the designs |
| `supabase/migrations` | Tables, access rules and actions |
| `tests` | Access tests and browser tests |
