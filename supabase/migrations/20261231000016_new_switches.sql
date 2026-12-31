-- A switch for each new part of the app. Each starts off, so only developers see it until one switches it on.

insert into public.feature_switches (key, is_on) values
  ('announcements', false),
  ('sermon_notes', false),
  ('reading_plan', false),
  ('birthdays', false),
  ('attendance_trends', false),
  ('add_to_calendar', false),
  ('camp_medical', false),
  ('camp_album', false),
  ('notifications', false);
