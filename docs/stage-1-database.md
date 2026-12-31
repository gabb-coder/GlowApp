# Stage 1 database: tables and access rules

Approved on 30 December 2026. The files in `supabase/migrations` are live, so never edit them: add a new one instead. The rules are tested on a local copy of Supabase.

## Who is who

| Person | What the database gives them |
| --- | --- |
| Not signed in | Nothing. A parent holding an approval link can open and answer that one link. |
| Signed in, no invite code used | Nothing. They can only try a code, five wrong tries an hour. |
| Under 18, waiting for a parent | Their own name and status, so the app can say "waiting". They can switch language. |
| Paused | The same as waiting. |
| Member | Their own cell. |
| Leader | What a member gets, plus the areas in `leader_areas`. Leading camp gives nothing in a cell. |
| Youth pastor | A leader with the "Youth pastor" area: the follow-up list and its notes for every cell. Not attendance, invite codes or parents' phones. |
| Developer | The console and every cell. |
| Owner | What a developer gets, and the only one who chooses developers. |

## Tables

| Table | Holds | Who sees it | Who changes it |
| --- | --- | --- | --- |
| `profiles` | Name, language, picture, photo, level, status, cell | Yourself. Active people in your cell. A cell's leader sees everyone in it, including waiting and paused. Developers see all. | You: your language, name and picture. Everything else goes through the console actions below. |
| `person_details` | Email, year of birth, privacy consent | Yourself and developers | Nobody directly |
| `leader_areas` | Which areas a leader has: a cell, youth pastor, worship, quizzes, camp, announcements, sermon notes | Yourself and developers | Developers |
| `parent_approvals` | Parent's phone, their answer, their name | That cell's leader until the parent says yes, and developers | Only the parent's link sets the answer |
| `invite_codes` | Code, cell, uses, expiry | That cell's leader and developers | Developers |
| `owner` | Who the owner is. It can only hold one person. | Developers | Nobody in the app |
| `cells` | Name, place, WhatsApp link | Its members, its leader, developers | Its leader and developers. Only developers make one. |
| `cell_meetings` | Time, place, passage | Same as its cell | Its leader and developers. Cancelled, never deleted. One at a time for each cell. |
| `study_questions` | Questions in English and Chinese | Same as its cell | Its leader and developers |
| `meeting_replies` | "I'm coming" or "Not this week" | Cellmates see who is coming. "Not this week" is seen by you, your cell leader and developers. | You, for yourself, in your own cell, before it starts |
| `feature_switches` | The switches in the console | Active people | Developers |
| `verse_reads` | The days each person marked today's verse as read | Only yourself. Not leaders, not developers. | You, for yourself, today only |
| `quizzes` | Book, chapter, closing time, and whether it has opened | Active people once it opens. Drafts: quiz leaders and developers. | Quiz leaders and developers |
| `quiz_questions` | Ten questions, four answers each and the verse, in English and Chinese | Same as its quiz | Quiz leaders and developers |
| `quiz_keys` | The right answer, and why | You, for a question you have answered. Everyone once the quiz closes. Quiz leaders and developers any time. | Quiz leaders and developers |
| `quiz_answers` | What each person picked | Only yourself. Not leaders, not developers. | You, for yourself, once, while the quiz is open |
| `worship_services` | Date, time and rehearsal, and whether the roster is sent | Active people once it is sent. Drafts: worship leaders and developers. | Worship leaders and developers. Cancelled, never deleted. One a day. |
| `worship_parts` | What each person can do: lead, sing, play and so on | Yourself, worship leaders and developers | Worship leaders and developers |
| `worship_away` | Days someone cannot serve. No reason is asked. | Yourself. Worship leaders and developers see the days still to come. | You, for yourself |
| `worship_roster` | Who does each part, and whether they are coming | Your own places, worship leaders and developers. Everyone else gets names from `worship_schedule`, without "I can't". | Worship leaders and developers choose people. You answer for yourself, before it starts. |
| `worship_songs` | Titles in English and Chinese, key, and which chord sheet | Same as its service | Worship leaders and developers |
| `events` | Camps and events: dates, place, cost, bank account, what to bring | Active people once it opens. A cancelled one: whoever signed up. Drafts: camp leaders and developers. | Camp leaders and developers. Cancelled, never deleted. |
| `event_signups` | Who signed up, dietary needs, the parent's answer, the receipt and whether it is paid | Yourself, camp leaders and developers. Not your cell, and not its leader. | You, for yourself: signing up, dietary needs, taking it back. A parent's answer and the payment have their own actions below. |
| `attendance_lists` | Which meetings have had attendance taken, by whom, and visitors' first names | That cell's leaders and developers | They do, through `save_attendance` |
| `attendance` | Who was on the list for a meeting, and whether they came | That cell's leaders and developers | They do, through `save_attendance` |
| `follow_up_notes` | Short notes about someone who has missed a few weeks | The leaders of that person's cell now, the youth pastor and developers. Never the person it is about. | The same people add them, under their own name. Nobody changes one. You remove your own, and a developer any. |
| `prayer_requests` | What someone asks prayer for, whether their name shows, and how it was answered | Their cell, or everyone, for 30 days. The words and the name if it shows come from `prayer_wall`. Nobody can read who wrote one from the table. | You ask, answer and take down your own. That cell's leaders and developers can take one down. |
| `prayers` | Who prayed for a request | Only yourself. Not leaders, not developers, not whoever asked. Everyone else sees how many. | You, for yourself, for a request you can see |
| `birthdays` | A day and month, never the year | Yourself. Your cell, its leaders and developers while it is switched on. | You, for yourself. You can always take it away. |
| `announcements` | News for a cell or for everyone, and the last day it shows | Whoever it is for, until that day. After it, only those who could post it. The words come from `news`. | That cell's leaders for a cell, leaders with the area for everyone, developers both. Who it is for never changes. |
| `sermons` | Title, speaker, passage and outline of a sermon | Active people once published. Drafts: whoever writes them. | Leaders with the "Sermon notes" area and developers |
| `sermon_notes` | What someone wrote for themselves about a sermon | Only yourself. Not leaders, not developers. | You |
| `reading_plans`, `reading_plan_days` | A Bible reading plan and the chapters for each day | That cell, or everyone, and developers | A cell's leader for their cell, developers any. Started or ended, never changed. |
| `plan_reads` | Who read which day | Only yourself. Not leaders, not developers. | You, for today or an earlier day |
| `camp_medical` | Conditions, medicines and who to call | Yourself. Camp leaders and developers through `camp_medical_of` and `camp_contacts`, once the look is logged, until 7 days after the camp. | You, until the camp ends |
| `camp_photos` | Which photos are in an event's album | People who had a place, camp leaders and developers. One taken down: camp leaders and developers. Never who added it. | Camp leaders and developers. Anyone who sees one can take it down. |
| `activity_log` | Who did what, and when | Developers | Nobody. Entries can only be added. |

More tables hold the fingerprints of parent links, event links and password links, recent guesses at a code or password, who has been asked to swap on a worship roster, phones that get notifications and what is waiting to be sent to them, and the nightly backups. The app cannot reach them directly.

There are four private file stores. The first is `chord-sheets`, for PDFs and pictures up to 10 MB. The worship team and developers open files in it, and worship leaders and developers add them. Nobody replaces or deletes one in the app, because an earlier service may still use it. The team is whoever a worship leader has given a part to, or put on a sent roster that is not over.

The second is `receipts`, for the same kinds of file. Everyone has a folder of their own, which only they, camp leaders and developers can open. You can add a file only while you have something to pay for, and never more than ten that no sign-up uses. A receipt in use cannot be replaced or deleted.

The third is `photos`, for people's own pictures: JPEG only, up to half a megabyte, because the app shrinks each one first. Everyone with an open account has a folder of their own, and nobody else can add to it. A photo opens only for someone the app shows that person to: whoever can read their profile, worship leaders, who choose from everyone, or someone who finds them on a sent roster, a swap, a camp list, an attendance list, the youth pastor's list or a named prayer request. Knowing the file's name is not enough. The one in use cannot be replaced or deleted, and never more than five others can wait there.

The fourth is `camp-photos`, for event albums. Camp leaders and developers add to it. Everyone else in the album can only open a photo while signed in, so nobody can make a link that outlasts their access.

None of the four gives out links to upload with later, because those skip the rules.

## Rules worth knowing

**Under 18s**
- Only the parent's link opens the account. No leader or developer has an action that does it, and the database refuses to make someone active while a parent's yes is missing.
- We ask for a year, not a birthday. Someone turning 18 this year may still be 17, so they count as under 18 until the year they turn 19. The Join mock-up lets them in a year earlier.
- A link lasts 7 days and works once. It stops working if the phone is corrected, or if the leader who made it is paused or loses that cell.
- If the parent says no, only a developer can ask again.
- Whoever may make a link can see when the last one was made and whether it still works, so they do not stop a good one by making another. Nobody can see the link again.
- If a teen joined with an adult's year of birth, a developer can lock them. The same action cannot unlock anyone.

**The owner and developers**
- There is one owner. Only the owner can make someone a developer, or take it away.
- Only the owner can pause or remove a developer, move one to another cell, lock one as under 18, or make one a password link.
- Nobody else can change the owner in the app. The database also refuses to pause them, step them down or delete them.
- Whoever joins with the owner code becomes the owner. The code is made in the Supabase dashboard, works once and lasts 7 days.
- To hand over, make the new person a developer, then change `person_id` in the `owner` table in Supabase.

**Removing someone**
- Pausing locks someone out and keeps everything. Removing is for good: it deletes their account and everything the database holds about them, and the app then deletes their photo and receipts.
- A developer can remove members and leaders. Only the owner can remove a developer. Nobody can remove themselves or the owner.
- It stops the same invite codes as pausing. With a new code they can join again, as someone new.
- The log keeps their name, so the owner can see who was removed and by whom. That is one line, not one for each thing deleted.
- Photos in event albums stay, because the app cannot tell who is in them. A camp leader deletes any that show the person.
- A place they had on a roster is left empty. Notes and lists they wrote about others stay, without their name.

**Photos**
- You put up your own, and nobody can do it for you. Someone waiting for a parent or paused cannot.
- The app cuts the photo to a small square on your phone before sending it. That also leaves behind what the phone hid in the file, such as where it was taken.
- Choosing a drawing takes your photo down, and the app then deletes the file.
- A developer can take down someone else's, and the log keeps who did. Only the owner can take down a developer's, and nobody else the owner's.
- A request on the prayer wall without a name never gives out the photo.
- The app opens a photo with a link that lasts an hour, so someone who loses access may still see one already on their screen. Someone technical who may open a photo can make a link that lasts much longer, just as they could save the picture. It stops when the photo is changed or taken down.

**Codes and sign-in**
- Codes look like `LANTERN-7KQ4M2`. `LANTERN-27` from the mock-up is too easy to guess. Capitals, spaces and the dash do not matter when typing one.
- Pausing someone also stops every invite code they could have seen, so they cannot return with another email. That is the codes for any cell they were ever in or led, and every code if they were ever a developer. A developer then makes new ones.
- Sign-in is an email and a password of at least 8 characters. Glow Gen sends no emails.
- A developer can make a link that lets someone choose a new password. It works once, for a day, and signs them out everywhere else.
- Changing your password in Settings needs the current one, with five wrong tries an hour. It signs you out everywhere else.
- Nobody can change a password or email just because a phone was left signed in.
- A sign-in that never joined is cleared after an hour if someone else needs that email.

**Meetings**
- Moving a meeting to another day clears its replies, so everyone is asked again. A new time on the same day keeps them.

**Nothing leaks from the database's own guesses**
- A caller can ask how many rows the database expects to find, and that guess ignores the access rules. So it keeps no figures on any table people can reach. A new table needs `set statistics 0` on every column, and a test fails until it has it.

**Nothing leaks from hidden columns**
- Every row has hidden columns, such as `xmax`, that show which rows were saved together. That once made it possible to work out who asked for prayer without a name. People can now read only named columns. A new table needs `grant select (column, ...)`, never the whole table, and a new column its own. A test fails until it has it.

**Feature switches**
- Everything new starts switched off for everyone but developers, so they can try it first.
- Switching off "Cell groups" makes the database hide it from everyone but developers, leaders included.
- Switching off "Today's verse" closes the reading days the same way, and nothing is lost. Members then see one fixed verse.
- Switching off "Quiz" closes the quizzes, answers and scores to everyone but developers, quiz leaders included. Nothing is lost.
- Switching off "Worship schedule" closes services, rosters, songs and chord sheets to everyone but developers, worship leaders included. Nothing is lost.
- Switching off "Events and camp" closes events, sign-ups and receipts to everyone but developers, camp leaders included. Parent links a camp leader made stop working until it is on again. Nothing is lost.
- Switching off "Prayer wall" closes requests and prayers to everyone but developers. With "Cell groups" off, only requests for everyone are left. Nothing is lost.
- Switching off "Attendance and follow-up", or "Cell groups", closes attendance, the follow-up list and its notes to everyone but developers. Nothing is lost.
- The quiz, Today's verse, the worship schedule, attendance, events and camp, and the prayer wall start switched off.

**Today's verse**
- The day is the Malaysian one, by the database's clock. Only today can be marked or taken back, so nobody can fill in days they missed.
- The verses are in the app, not the database, so changing one means changing `src/text/verses.js`.

**The quiz**
- A quiz leader is a leader with the "Quizzes" area. A developer gives it in the console.
- The first answer is the one that counts, and nobody can change it. Saving an answer and reading the right one are two separate requests, so nobody can look first and then undo theirs. Trying again for practice is not stored.
- Your score is seen by you and your cell's leader. The leader gets the score, not which answers were wrong. Developers and quiz leaders do not see scores in the app.
- Results open once you have finished, or once the quiz closes. Quiz leaders and developers can open them any time. A cell's average, and the question most people missed, need three people who have finished. With fewer, an average would give away someone's score.
- Everyone who can use the quiz sees every cell's name and average on the results page, as in the design.
- A quiz opens only when all ten questions are complete in both languages. After that it can still be put right, and scores follow a corrected answer.
- A closed quiz cannot be opened again, because its answers can be read from then on.
- Deleting a quiz deletes everyone's answers to it. The log keeps who did it.

**The worship schedule**
- A worship leader is a leader with the "Worship roster" area. A developer gives it in the console.
- Everyone sees the names, pictures and parts on a sent roster, across cells, and who has said yes.
- "I can't" is seen by that person, worship leaders and developers, and by whoever they ask to swap. Everyone else sees the place as needing someone.
- Someone who cannot come sees who else does that part and is free that day. They ask one person at a time, and the place changes hands only when that person says yes.
- Moving a service to another day asks everyone again. A new person in a place is always asked.
- An ask ends if the first person can come after all, or a worship leader puts someone else in or takes that part away from whoever was asked.
- Neither the roster nor the time can change once the service has started. It can still be cancelled.
- When two people change the songs at once, the second is told to open them again, so nothing is lost.
- A part can have up to six people. Each place has its own person, answer and swap.
- The roster shows on Home, and a worship leader can share it on WhatsApp.

**Events and camp**
- A camp leader is a leader with the "Camp sign-ups" area. A developer gives it in the console.
- A camp always needs a parent's yes for anyone under 18. For other events the camp leader chooses. This is separate from the yes that opened the account, and is asked for each event.
- Only the parent's link can answer. It lasts 7 days, works once, and stops if the event is cancelled or starts, or the leader who made it loses that area. After a no, only a developer can ask again, and the no cannot be cleared by signing up again.
- Changing the dates before it starts clears each parent's yes, and a camp leader sends new links. Changing the place, time or cost does not, and a no is never cleared this way.
- Once an event has started, its start is fixed and its end can only move to a time still to come. An event lasts 31 days at most. Once it is over, nothing about it can change.
- Camp leaders see the parent's phone from the sign-up until the event is over, so they can ask, and reach a parent during a camp. Cell leaders stop seeing it once the account opens.
- Nobody can mark themselves as paid. A camp leader confirms the receipt they are looking at. If it was swapped meanwhile, the database refuses. A camp leader's own payment is confirmed by another camp leader or a developer.
- What someone paid is kept as it was, even if the cost changes later.
- A receipt can be sent only once a parent has said yes, if one is needed.
- People can take back their own sign-up until they have sent a receipt or paid, a parent has said no, or the event starts. After that a camp leader does it, which is logged. Taking off their own is logged only once a receipt or payment is on it. After a no, only a developer can.
- An open event cannot go back to a draft, and a cancelled one stays cancelled. A changed cost or bank account is logged on its own.
- The app moves no money.
- An event can have a number of places. After that people join a waiting list, and a place that comes free goes to the first in line who is not paused. A parent is asked, and money is due, only once there is a place.

**Attendance and follow-up**
- Attendance can be taken from the start of the day of the meeting, for as long as you like after. Each save is logged.
- The list for a meeting is everyone in the cell with an open account who was in it by that day, leaders included. Someone who was still waiting for a parent, or paused, that day is not on it. Someone marked before stays on it, even if they have moved.
- A mark is stored for everyone on the list, here or not. Someone who joined later has none, so earlier weeks never count against them.
- When a list was saved somewhere else since it was opened, by another leader or on another phone, nothing is saved. The app shows both sets of marks first.
- Once attendance is taken, the meeting cannot move to another day. Its time can still change.
- Someone is on the follow-up list if they missed 3 or more of their cell's last 6 meetings with attendance taken, going back 12 weeks at most. Cancelled meetings and ones without attendance do not count.
- Nobody sees themselves on the list, or a note about themselves, whatever they lead.
- When someone moves cell, the notes go with them to the new leader, and the list starts again there.
- The log says who wrote or removed a note about whom, not what it said. A developer does not see the entries about themselves.
- A developer names the youth pastor in the console. There can be more than one.
- The app keeps no phone numbers for young people. "Message" opens WhatsApp with a few words ready, and the leader chooses the person.

**The prayer wall**
- Whoever asks chooses who sees it: their cell, or everyone in Glow Gen. The app starts on their cell.
- They also choose whether their name and picture show. Without them, the database sends no name, and other cells are not told which cell it came from.
- The leader of the cell they were in when they asked, and developers, can look up who asked. The form says so first. Each look is logged first, without the name, and only then is the name given.
- A request stays with the cell it was asked in, even if the person moves.
- It leaves the wall 30 days after it was asked, or after it was answered while still up. Answering one that has left does not bring it back. After that only the person who asked sees it, until they take it down.
- Pausing someone takes their requests off the wall.
- Nobody can change the words of a request. They take it down and ask again.
- Taking down someone else's is logged, without the name or the words. Taking down your own is not logged.
- You can have five requests from one day up at a time. Taking one down frees its place.
- Developers see every cell's requests, as they do cells.

**Medical details**
- Only for a camp, and only from people with a place. An emergency contact is always needed.
- Camp leaders and developers open them one person at a time, or as a list of who to call while the camp is on. Each look is logged first, without what it said.
- The list of who to call shows that someone takes medicines, never which.
- They are deleted 7 days after the camp ends, or when the camp is cancelled or stops being a camp, the parent says no, or the person comes off the list. This runs every night. They are in no backup.

**The camp album**
- Everyone who had a place sees it. Someone under 18 needs their parent's yes to the event first.
- Whether someone may be in photos is asked separately. Under 18, only the parent's link can say yes. If they said yes to going but not to photos, a camp leader can send a link that asks only about photos, until 60 days after the end. The app lists who to leave out, but cannot tell who is in a photo.
- Anyone who can see a photo can take it down at once, ten a day. A camp leader then deletes it or puts it back.

**Birthdays, sermon notes, reading plans and announcements**
- How many people read a day shows only when at least three others have, and the cell has at least three other people. Someone paused or moved still counts, so the number never shows whether they had read. In a small cell, or right after someone taps, people may still guess.
- A plan can be corrected for an hour, while nobody has read. Someone who still has the first one open could then tick a day of the corrected one.
- With birthdays switched off, you still see and can remove your own.
- A sermon that someone has written notes about cannot be deleted. The writer learns that there are notes, not whose.
- Attendance trends give a cell's leaders, the youth pastor and developers totals for each week, without names.

**Notifications**
- People turn them on for each phone, and choose what to hear about. Signing out, being removed, or a new password on another phone ends them. Being paused stops them until the person is let back in.
- Between 10 pm and 7:30 am everything waits until morning. Something cancelled or changed at night that starts before 7:30 am sends nothing, so tell people yourself. The words never mention a payment or a person's name, because they can show on a locked phone. An announcement shows its title.
- Whether each one still holds is checked again just before it is sent.
- A small program at Supabase, `supabase/functions/push`, does the sending. Only the database can call it, with a secret kept in the vault. It makes its own signing key the first time.
- Only the addresses of Apple, Google, Mozilla and Microsoft are taken, so the server cannot be sent anywhere else.

**Backups**
- The database copies itself every night and keeps 7 days. That includes accounts, so people can sign in again. It leaves out medical details, notifications and anything that soon runs out.
- The owner can download a copy, after giving their password again. It is locked with a new password on the phone before it is saved. It holds only what the owner can read in the app, and each download is logged.
- Putting something back adds only rows that are gone. It never changes what is there now. What belonged to something that is still gone is left out, and the answer says how many.
- Someone who has joined again since cannot be put back, because their email is in use.
- Photos, receipts and chord sheets are in neither.

To see the nightly copies, and put back everything that is missing, or only one person by the id they had:

```sql
select taken_at from private.backups;
select * from private.put_back_from('2026-12-31 19:20:00+00');
select * from private.put_back_from('2026-12-31 19:20:00+00', 'the-person-id');
```

To use a downloaded file, run `node scripts/open-backup.js <the file>`. Run the `.sql` file it writes with `psql "<the database address>" -f <the .sql file>`, or paste a small one into the SQL editor. Delete both files afterwards, because they are not locked.

Those people need a password link. The owner makes their own as README.md says under "Forgotten passwords". In a new project every feature switch stays off until you turn it on again.

## What the app may ask the database to do

Developers only, with the limits above: `set_level`, `create_password_link`, `give_leader_area`, `take_leader_area`, `move_to_cell`, `set_paused`, `mark_under_18`, `create_invite_code`, `stop_invite_code`, `remove_photo`, `remove_person`.

A cell's leader or a developer: `parent_links`, `create_parent_link`, `change_parent_phone`, `attendance_people`, `save_attendance`.

The same, and the youth pastor: `follow_up_list`.

A cell's leader or a developer, about a request with no name: `note_look`, which logs the look, then `who_asked`.

The same, and the youth pastor: `attendance_trends`.

A cell's leader for their cell, or a developer: `make_reading_plan`, `end_reading_plan`.

The owner only: `backup_state`, `download_backup`.

A quiz leader or a developer: `save_quiz_question`, `open_quiz`.

A worship leader or a developer: `worship_people`, `set_worship_parts`, `save_roster`, `save_songs`.

A camp leader or a developer: `event_people`, `create_event_link`, `check_payment`, `give_place`, `camp_medical_states`, `add_camp_photo`, `put_back_camp_photo`, `delete_camp_photo`, `take_back_photo_ok`, `create_photo_link`. Also `note_medical_look`, then `camp_medical_of`, and `note_contacts_look`, then `camp_contacts`: the look is logged before anything is given.

Anyone whose account is active, for themselves only: `change_my_name`, `change_my_picture`, `use_my_photo`, `change_my_password`, `my_verse_days`, `my_quizzes`, `ask_to_swap`, `answer_swap`, `send_receipt`, `prayer_wall`. Also `news`, `my_reading_plans`, `save_camp_medical`, `set_photo_ok`, `event_places`, `my_notices`, `choose_notices`, `save_phone`, `test_notice`. With the limits above: `quiz_results`, `worship_schedule`, `who_could_swap`, `take_down_camp_photo`.

Anyone signed in: `forget_phone`, for their own phone only, and `note_guess`, then `join_with_invite`. A code or current password is noted and counted before the database will check it. Anyone holding a parent link: `read_parent_link`, `answer_parent_link`. Anyone holding an event link: `read_event_link`, `answer_event_link`, `answer_photo_link`.

Anyone holding a password link: `read_password_link`, `use_password_link`. Anyone: `free_unjoined_email`.

Only the program that sends notifications: `keep_push_key`, `take_notices`, `settle_notices`.

## Known limits

- **Emails are not checked.** Someone with an invite code can join under an address that isn't theirs. Checking needs an email service.
- **A developer could open a password link themselves** and use that member's account. The log records who made each link.
- **After a new password, a phone already open can go on for up to an hour**, until its sign-in needs renewing.
- **The five tries an hour cover the app.** Someone technical holding a signed-in phone could also test passwords against Supabase's sign-in service, which has its own limit for each network. "Secure password change" in Supabase makes this harder.
- **If the connection drops while someone is being removed**, their photo or receipts may be left behind. The box stays open to try again. If it is closed first, or if they were sending a file at that very moment, the files have to be removed by hand in Supabase. Only developers can open the photo, and only they and camp leaders the receipts.
- **A leader could answer a parent link themselves.** The leader gets the link in order to send it on. The app refuses answers from anyone signed in with a Glow Gen account, but cannot stop a leader who signs out first. The log records who made each link. Only sending the link straight to the parent's phone closes this.
- **A teen could give their own number as the parent's.** The app tells the leader to check the number before sending, but cannot check it itself.
- **A no does not delete anything.** The teen's details and the parent's phone stay, so a developer can ask again, until a developer removes the teen.
- **While "Cell groups" is off, leaders have no screen for sending parent links.** Developers can still send them from the console.
- **An adult with a code gets in at once** and sees the cell's names, place and WhatsApp link, as the brief describes.
- **Averages can be compared over time.** Someone who notes a cell's average before and after one person finishes, moves cell or is paused could work out that person's score. Past averages follow the people who are in the cell now.
- **The yes from a parent is still needed after the year turns.** Someone who joined as under 18 stays locked until their parent answers, even once they are old enough to join without one.
- **Not everyone gets notifications.** On an iPhone they need the app on the home screen, and people can say no. Leaders still tell people on WhatsApp.
- **Someone who leads both a cell and the quizzes** could work out what each person in their cell picked, by changing a right answer and watching the scores. The log records each change.
- **Whoever writes a quiz knows its answers**, and their own score still counts in their cell's average if they take it.
- **Chord sheets that are taken out stay stored.** They have to be removed by hand in Supabase.
- **A link to a chord sheet works for an hour**, for anyone who is given it. Someone technical in the worship team can make one that lasts longer.
- **A parent's phone cannot be corrected once the account is open.** A camp leader can copy the message and send it another way.
- **A camp leader could answer an event link themselves**, for the same reason as a parent link. The log records who made each link.
- **Sign-ups and receipts from past events stay stored** until someone removes them by hand in Supabase.
- **A link to a receipt works for an hour**, for anyone who is given it. Someone technical who may open it can make one that lasts longer.
- **People do not see their own attendance or notes in the app.** The privacy notice says they can ask. A developer reads them out from Supabase.
- **Attendance, visitors' names and notes stay stored** until someone removes them. A developer can remove a note in the app while the person is on the follow-up list. Removing the person deletes theirs. Otherwise, and for everything else, it is by hand in Supabase.
- **A note is hidden once the person comes back**, but it stays stored and shows again if they miss a few more weeks.
- **Nobody checks a request before it goes up.** A leader or developer can take it down afterwards. Only a developer can take down one from someone in no cell.
- **In a small cell, people may guess** who asked without a name, or who prayed.
- **Requests stay stored** after they leave the wall, until whoever asked takes them down or someone removes them by hand in Supabase.
- **A developer may notice a missing number in the log** and guess that there is a note about them. A change that failed leaves the same gap.
- **An album stays until a camp leader deletes the photos**, and nobody can stop a screenshot.
- **The app cannot tell who is in a photo.** Camp leaders check the list of who to leave out by eye.
- **A printed emergency list is outside the app's control.**
- **In a very small cell, totals can still show who came.**
- **A nightly backup is lost if the whole Supabase project is.** Only a downloaded one helps then.
- **Year of birth is what the person types.** The app cannot check it.
- **Whoever has the Supabase login is outside these rules**, as with any database.

## Settings in Supabase

- "Confirm email" has to be off, or nobody can join.
- "Secure password change" should be on.
- `supabase/config.jsonc` is for local use. The live project allows 30 sign-ups and sign-ins per 5 minutes on one network, which a whole group joining on the same Wi-Fi could reach.

## Running the tests

Needs Docker. Everyone in the tests signs up with an email and password on a local Supabase.

```bash
npm install
npm run db:start
npm run test:access
```

## Changed since approval

- **The twelve parts added after stage 1.** Announcements, sermon notes, reading plans, birthdays, attendance trends, add to calendar, places and waiting lists, medical details, camp albums, several people in a part of a service, notifications and backups.
- **Hidden columns can no longer be read**, on any table.
- **One owner chooses the developers.** Before, making a developer took two developers.
- **Email and password instead of emailed codes**, because the app has no email service.
- **Leaders lose sight of the parent's phone once the parent says yes.** They used to keep it, which did not match the privacy notice.
- **Guesses are counted before they are checked.** Before, a specially made request could try a code without it being counted.
- **Settings.** People can change their own name, picture and password. The log notes a new name, but not what it was, because log entries can never be removed.
- **Today's verse.** One new table, `verse_reads`, for the days people read it.
- **The quiz.** Four new tables: `quizzes`, `quiz_questions`, `quiz_keys` and `quiz_answers`.
- **The worship schedule.** Five new tables: `worship_services`, `worship_parts`, `worship_away`, `worship_roster` and `worship_songs`. One hidden table for swaps, and one file store for chord sheets.
- **Too long a name on a parent's page is refused earlier.** Before, the database's error could have shown the parent's phone to whoever held the link.
- **Events and camp.** Two new tables: `events` and `event_signups`. One hidden table for event links, and one file store for receipts. Camp leaders see a parent's phone until the event is over.
- **Attendance and follow-up.** Three new tables: `attendance_lists`, `attendance` and `follow_up_notes`. One new area for leaders, the youth pastor.
- **The prayer wall.** Two new tables: `prayer_requests` and `prayers`.
- **A cancelled meeting frees its time.** Before, the same evening could not be planned again.
- **After a check of the whole app.** Invite codes work however they are typed, a meeting on a new day asks everyone again, follow-up counts only the cell's last six meetings, and leaders see whether a parent's link was already made. The database's row guesses no longer say anything.
