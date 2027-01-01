-- More from what is there already: verses to keep, a recording of a sermon, a video for a song, and announcements with a picture or a pin.

------------------------------------------------------------------------------
-- Today's verse: the ones someone keeps
------------------------------------------------------------------------------
create table public.verse_keeps (
  person_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Where it is in the Bible, such as PSA 90:12. The words are in the app (src/text/verses.js).
  verse text not null check (verse ~ '^[1-3]?[A-Z]{2,3} [0-9]{1,3}:[0-9]{1,3}(-[0-9]{1,3})?$'),
  kept_at timestamptz not null default now(),
  primary key (person_id, verse)
);
alter table public.verse_keeps enable row level security;
revoke all on public.verse_keeps from anon, authenticated;
alter table public.verse_keeps alter column person_id set statistics 0, alter column verse set statistics 0, alter column kept_at set statistics 0;

-- Your own only, whoever you are: not even a leader or developer sees yours.
grant select (person_id, verse, kept_at), insert (verse), delete on public.verse_keeps to authenticated;
create policy "see verses you keep" on public.verse_keeps for select to authenticated
  using (person_id = (select auth.uid()) and (select private.can_read_verse()));
create policy "keep a verse" on public.verse_keeps for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_read_verse()));
create policy "stop keeping a verse" on public.verse_keeps for delete to authenticated
  using (person_id = (select auth.uid()) and (select private.can_read_verse()));

-- There is one for each date, so nobody needs more than this.
create function private.enough_verses() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  -- One at a time for each person, so many at once are still counted.
  perform 1 from public.profiles where id = auth.uid() for no key update;
  if (select count(*) from public.verse_keeps where person_id = new.person_id) >= 400 then
    raise exception 'That is enough' using errcode = '22023', hint = 'enough';
  end if;
  return new;
end $$;
create trigger enough_verses before insert on public.verse_keeps for each row execute function private.enough_verses();

------------------------------------------------------------------------------
-- Sermons: a link to the recording. Seen and written by the same people as the rest of a sermon.
------------------------------------------------------------------------------
-- Only https, and never with a user name in it, which could look like another site.
alter table public.sermons add column recording text
  check (length(recording) <= 500 and recording ~ '^https://[^\s/?#@\\]+\.[^\s/?#@\\]+([/?#]\S*)?$');
alter table public.sermons alter column recording set statistics 0;
grant select (recording), insert (recording), update (recording) on public.sermons to authenticated;

------------------------------------------------------------------------------
-- Worship songs: a video to practise with
------------------------------------------------------------------------------
alter table public.worship_songs add column video text check (video ~ '^https://youtu\.be/[A-Za-z0-9_-]{11}$');
alter table public.worship_songs alter column video set statistics 0;
grant select (video) on public.worship_songs to authenticated;

-- As before, with the video. It is named only where there is one, so the app before this one still saves songs without any,
-- and is told that something changed, instead of losing them, where there are.
create or replace function public.save_songs(p_service uuid, p_songs jsonb, p_before jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  service public.worship_services := private.service_to_write(p_service);
  stored jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'title_zh', title_zh, 'song_key', song_key, 'chords', chords)
      || case when video is null then '{}' else jsonb_build_object('video', video) end order by position), '[]')
    into stored from public.worship_songs where service_id = p_service;
  if stored = p_songs then return; end if;
  if stored is distinct from p_before then raise exception 'Someone else changed the songs' using errcode = '22023'; end if;
  delete from public.worship_songs where service_id = p_service;
  insert into public.worship_songs (service_id, position, title, title_zh, song_key, chords, video)
    select p_service, n, song ->> 'title', song ->> 'title_zh', song ->> 'song_key', song ->> 'chords', song ->> 'video'
    from jsonb_array_elements(p_songs) with ordinality as s (song, n);
  if service.sent_at is not null then
    perform private.log('songs_changed', null, null, jsonb_build_object('day', service.day));
  end if;
end $$;

------------------------------------------------------------------------------
-- Announcements: a picture, and one pinned to the top
------------------------------------------------------------------------------
-- The file is the announcement's id/a new id.jpg, so a picture can never belong to two.
alter table public.announcements
  add column picture text check (picture ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' and split_part(picture, '/', 1) = id::text),
  add column pinned boolean not null default false;
alter table public.announcements alter column picture set statistics 0, alter column pinned set statistics 0;
grant insert (picture, pinned), update (picture, pinned) on public.announcements to authenticated;

-- One at a time for each cell, and one for everyone. A new one takes the place of the last.
create function private.one_pin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('pin ' || coalesce(new.cell_id::text, 'everyone'), 0));
  update public.announcements set pinned = false where pinned and id <> new.id and cell_id is not distinct from new.cell_id;
  return null;
end $$;
create trigger one_pin after insert or update of pinned on public.announcements for each row when (new.pinned) execute function private.one_pin();

-- As before, and also for the picture. Not for the pin: pinning one takes down another, and nobody changed that one.
drop trigger log_news on public.announcements;
create trigger log_news after delete or update of title, title_zh, words, words_zh, shown_until, picture on public.announcements
  for each row execute function private.log_news();

drop function public.news();
-- The pinned ones first, then the newest. by_name: empty once they have left, or while they are paused. minds: you may change it or take it down.
create function public.news()
returns table (id uuid, cell_id uuid, cell_name text, cell_name_zh text, title text, title_zh text, words text, words_zh text,
  posted_on date, shown_until date, is_over boolean, by_name text, minds boolean, picture text, pinned boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.cell_id, c.name, c.name_zh, a.title, a.title_zh, a.words, a.words_zh,
    private.day_of(a.created_at), a.shown_until, a.shown_until < private.today(), p.name, private.posts_news_to(a.cell_id), a.picture, a.pinned
  from public.announcements a left join public.cells c on c.id = a.cell_id
    left join public.profiles p on p.id = a.person_id and p.status = 'active'
  where private.sees_news(a.cell_id, a.shown_until)
  order by a.shown_until < private.today(), a.pinned and a.shown_until >= private.today() desc, a.created_at desc, a.id
  -- Years of old ones would only slow this down.
  limit 200
$$;

-- Whoever can post anywhere at all.
create function private.posts_news() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.posts_news_to(null) or (private.can_use_news() and private.feature_on('cell_groups') and exists (
    select 1 from public.leader_areas a join public.profiles p on p.id = a.person_id
    where p.id = auth.uid() and p.status = 'active' and p.level = 'leader' and a.area = 'cell'))
$$;

-- The one on an announcement you can see.
create function private.opens_news_picture(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcements a where a.picture = p_name and private.sees_news(a.cell_id, a.shown_until))
$$;

-- Any file of an announcement you may change. One that is not posted yet, or is gone, belongs to whoever added it, and to developers.
create function private.minds_news_picture(p_name text, p_owner text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.posts_news() and coalesce(
    (select private.posts_news_to(a.cell_id) from public.announcements a where a.id = private.photo_part(p_name, 1)),
    p_owner = auth.uid()::text or private.is_developer(), false)
$$;

-- A few files for each, for ones chosen again or whose connection dropped halfway.
create function private.may_add_news_picture(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.photo_part(p_name, 2) is not null and private.posts_news()
    and coalesce((select private.posts_news_to(a.cell_id) from public.announcements a where a.id = private.photo_part(p_name, 1)), true)
    and (select count(*) from storage.objects where bucket_id = 'news-pictures' and name like split_part(p_name, '/', 1) || '/%') < 10
    -- And no more than this in a day that were never posted, so nobody fills the store.
    and (select count(*) from storage.objects where bucket_id = 'news-pictures' and owner_id = auth.uid()::text and created_at > now() - interval '1 day') < 40
$$;

-- The app makes each picture smaller before it sends it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('news-pictures', 'news-pictures', false, 2097152, array['image/jpeg']);
-- Only while signed in, never with a link that would open for anyone who has it.
create policy "open pictures of your announcements" on storage.objects for select to authenticated
  using (bucket_id = 'news-pictures' and (
    (storage.allow_only_operation('object.get_authenticated') and private.opens_news_picture(name))
    or (storage.operation() not like '%sign%' and private.minds_news_picture(name, owner_id))));
-- Only a plain upload. A link to upload with later would skip these rules.
create policy "add a picture to an announcement" on storage.objects for insert to authenticated
  with check (bucket_id = 'news-pictures' and storage.allow_only_operation('object.upload') and private.may_add_news_picture(name));
create policy "clear away pictures of announcements" on storage.objects for delete to authenticated
  using (bucket_id = 'news-pictures' and private.minds_news_picture(name, owner_id));

------------------------------------------------------------------------------
-- Events: one tap reminds everyone who has not paid
------------------------------------------------------------------------------
create table private.pay_reminders (
  event_id uuid primary key references public.events (id) on delete cascade,
  sent_at timestamptz not null default now()
);
alter table private.pay_reminders enable row level security;

-- Has a place, owes the fee, and has not sent a receipt that is waiting to be checked.
create function private.owes_fee(s public.event_signups) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.paid_at is null and s.receipt is null and s.waiting_since is null
    and exists (select 1 from public.profiles where id = s.person_id and status = 'active')
    and exists (select 1 from public.events e where e.id = s.event_id and e.fee_sen is not null and e.opened_at is not null
      and e.cancelled_at is null and e.starts_at > now())
$$;

-- When the last reminder went out, or nothing.
create function public.last_pay_reminder(p_event uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select sent_at from private.pay_reminders where event_id = p_event and private.leads_camp()
$$;

revoke execute on function private.enough_verses(), private.one_pin(), private.posts_news(), private.opens_news_picture(text), private.minds_news_picture(text, text),
  private.may_add_news_picture(text), private.owes_fee(public.event_signups), public.last_pay_reminder(uuid), public.news() from public, anon, authenticated;
grant execute on function private.opens_news_picture(text), private.minds_news_picture(text, text), private.may_add_news_picture(text),
  public.last_pay_reminder(uuid), public.news() to authenticated;
