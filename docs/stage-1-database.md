# Stage 1 database: tables and access rules

Approved on 30 December 2026. Nothing here is live yet. The rules run and are tested on a local copy of Supabase.

## Who is who

| Person | What the database gives them |
| --- | --- |
| Not signed in | Nothing. A parent holding an approval link can open and answer that one link. |
| Signed in, no invite code used | Nothing. They can only try a code, five wrong tries an hour. |
| Under 18, waiting for a parent | Their own name and status, so the app can say "waiting". They can switch language. |
| Paused | The same as waiting. |
| Member | Their own cell. |
| Leader | What a member gets, plus the areas in `leader_areas`. Leading camp gives nothing in a cell. |
| Developer | The console and every cell. |

## Tables

| Table | Holds | Who sees it | Who changes it |
| --- | --- | --- | --- |
| `profiles` | Name, language, avatar, level, status, cell | Yourself. Active people in your cell. A cell's leader sees everyone in it, including waiting and paused. Developers see all. | You: your language only. Everything else goes through the console actions below. |
| `person_details` | Email, year of birth, privacy consent | Yourself and developers | Nobody directly |
| `leader_areas` | Which areas a leader has: a cell, worship, quizzes, camp | Yourself and developers | Developers |
| `parent_approvals` | Parent's phone, their answer, their name | That cell's leader until the parent says yes, and developers | Only the parent's link sets the answer |
| `invite_codes` | Code, cell, uses, expiry | That cell's leader and developers | Developers |
| `developer_requests` | Who asked to make whom a developer, and who approved | Developers | Developers |
| `cells` | Name, place, WhatsApp link | Its members, its leader, developers | Its leader and developers. Only developers make one. |
| `cell_meetings` | Time, place, passage | Same as its cell | Its leader and developers. Cancelled, never deleted. One at a time for each cell. |
| `study_questions` | Questions in English and Chinese | Same as its cell | Its leader and developers |
| `meeting_replies` | "I'm coming" or "Not this week" | Cellmates see who is coming. "Not this week" is seen by you, your cell leader and developers. | You, for yourself, in your own cell, before it starts |
| `feature_switches` | The seven switches in the console | Active people | Developers |
| `activity_log` | Who did what, and when | Developers | Nobody. Entries can only be added. |

Two more tables hold parent link fingerprints and wrong code tries. The app cannot reach them at all.

There is no file storage in stage 1, because no stage 1 screen uploads anything. It stays closed until a later stage needs it.

## Rules worth knowing

**Under 18s**
- Only the parent's link opens the account. No leader or developer has an action that does it, and the database refuses to make someone active while a parent's yes is missing.
- We ask for a year, not a birthday. Someone turning 18 this year may still be 17, so they count as under 18 until the year they turn 19. The Join mock-up lets them in a year earlier.
- A link lasts 7 days and works once. It stops working if the phone is corrected, or if the leader who made it is paused or loses that cell.
- If the parent says no, only a developer can ask again.
- If a teen joined with an adult's year of birth, a developer can lock them. The same action cannot unlock anyone.

**Developers**
- Making a developer takes two: one asks, a different one approves. If the one who asked is paused or stepped down, the request ends.
- One developer can step down or pause another, so a stolen account can be shut quickly. The last developer cannot be removed.
- The first two are set by hand in the Supabase dashboard, because there is nobody to approve them yet.

**Codes and sign-in**
- Codes look like `LANTERN-7KQ4M2`. `LANTERN-27` from the mock-up is too easy to guess.
- Pausing someone also stops their cell's invite codes, so they cannot return with another email. A developer then makes a new one.
- Sign-in is an 8-digit code by email. A link would open the browser instead of the app on an iPhone home screen.

**Feature switches**
- Switching off "Cell groups" makes the database hide it from everyone but developers, leaders included.
- The six parts that are not built yet start switched off.

## What the app may ask the database to do

Developers only: `set_level`, `request_developer`, `answer_developer_request`, `give_leader_area`, `take_leader_area`, `move_to_cell`, `set_paused`, `mark_under_18`, `create_invite_code`, `stop_invite_code`.

A cell's leader or a developer: `create_parent_link`, `change_parent_phone`.

Anyone signed in: `join_with_invite`. Anyone holding a parent link: `read_parent_link`, `answer_parent_link`.

## Known limits

- **A leader could answer a parent link themselves.** The leader gets the link in order to send it on. The app refuses answers from anyone signed in with a Glow Gen account, but cannot stop a leader who signs out first. The log records who made each link. Only sending the link straight to the parent's phone closes this.
- **A teen could give their own number as the parent's.** The app tells the leader to check the number before sending, but cannot check it itself.
- **A no does not delete anything.** The teen's details and the parent's phone stay until someone removes them by hand in Supabase, so a developer can ask again.
- **While "Cell groups" is off, leaders have no screen for sending parent links.** Developers can still send them from the console.
- **An adult with a code gets in at once** and sees the cell's names, place and WhatsApp link, as the brief describes.
- **Year of birth is what the person types.** The app cannot check it.
- **Whoever has the Supabase login is outside these rules**, as with any database.

## Before it goes live

- Sign-in emails need an email sending service and a domain. Supabase's built-in email only reaches your own Supabase team.
- `supabase/config.jsonc` is for local use. The live sign-in limits need checking on launch: 30 code checks per 5 minutes on one network, which a whole group joining on the same Wi-Fi could reach.
- The privacy notice needs its wording from you.

## Running the tests

Needs Docker. Everyone in the tests signs in with a real emailed code on a local Supabase.

```bash
npm install
npm run db:start
npm run test:access
```

## Changed since approval

Both came from reviewing the finished app.

- **Leaders lose sight of the parent's phone once the parent says yes.** They used to keep it, which did not match the privacy notice.
- **A cancelled meeting frees its time.** Before, the same evening could not be planned again.
