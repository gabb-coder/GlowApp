-- Photos of an event, for the people who were there.

create table public.camp_photos (
  -- The app picks the id, so adding one again after a lost connection cannot add it twice. The file is event/id.jpg.
  id uuid primary key,
  event_id uuid not null references public.events (id) on delete cascade,
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  added_at timestamptz not null default now(),
  -- Someone asked for it to come down. Only camp leaders and developers see it from then on. The log has who asked.
  hidden_at timestamptz
);
create index on public.camp_photos (event_id, added_at);
create index on public.camp_photos (added_by);
alter table public.camp_photos alter column id set statistics 0, alter column event_id set statistics 0, alter column added_by set statistics 0,
  alter column added_at set statistics 0, alter column hidden_at set statistics 0;
alter table public.camp_photos enable row level security;
revoke all on public.camp_photos from anon, authenticated;

------------------------------------------------------------------------------
-- Questions the rules ask
------------------------------------------------------------------------------
-- Camp leaders, developers, and whoever had a place. For an under-18 that means a parent said yes, where one had to.
create function private.sees_album(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_album() and (private.leads_camp() or exists (select 1 from public.event_signups s
    where s.event_id = p_event and s.person_id = auth.uid() and s.waiting_since is null and private.event_parent(s) in ('none', 'approved')))
$$;

-- From the start until 60 days after the end. Only where people signed up, or nobody could know who said yes to photos.
create function private.adds_photos(p_event uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_use_album() and private.leads_camp() and exists (select 1 from public.events
    where id = p_event and opened_at is not null and cancelled_at is null and signup_until is not null
      and starts_at <= now() and ends_at > now() - interval '60 days')
$$;

-- The event and the photo a file belongs to. Empty for a name this app would never give one.
create function private.photo_part(p_name text, p_part int) returns uuid
language sql immutable set search_path = '' as $$
  select case when p_name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$'
    then split_part(replace(p_name, '.jpg', ''), '/', p_part)::uuid end
$$;

create function private.opens_camp_photo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.camp_photos where id = private.photo_part(p_name, 2) and event_id = private.photo_part(p_name, 1)
    and hidden_at is null and private.sees_album(event_id))
$$;

create function private.camp_photo_in_use(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.camp_photos where id = private.photo_part(p_name, 2) and event_id = private.photo_part(p_name, 1))
$$;

-- A few more files than photos, for ones whose connection dropped halfway.
create function private.may_add_camp_photo(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.adds_photos(private.photo_part(p_name, 1)), false)
    and (select count(*) from storage.objects where bucket_id = 'camp-photos' and name like split_part(p_name, '/', 1) || '/%') < 320
$$;

------------------------------------------------------------------------------
-- Who can see one. Adding, hiding and deleting have their own actions below.
------------------------------------------------------------------------------
-- Who added a photo is not something the app can read.
grant select (id, event_id, added_at, hidden_at) on public.camp_photos to authenticated;
create policy "see photos of an event you were at" on public.camp_photos for select to authenticated
  using ((hidden_at is null or (select private.leads_camp())) and private.sees_album(event_id));

-- The app makes each photo smaller before it sends it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('camp-photos', 'camp-photos', false, 2097152, array['image/jpeg']);
-- Only while signed in. A link to a file would open for anyone who has it, for years, even once the photo is taken down.
-- Camp leaders also need to list and clear away files.
create policy "open photos of an event you were at" on storage.objects for select to authenticated
  using (bucket_id = 'camp-photos' and case when (select private.leads_camp()) and (select private.can_use_album()) then storage.operation() not like '%sign%'
    else storage.allow_only_operation('object.get_authenticated') and private.opens_camp_photo(name) end);
-- Only a plain upload. A link to upload with later would skip these rules.
create policy "camp leaders add photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'camp-photos' and storage.allow_only_operation('object.upload') and private.may_add_camp_photo(name));
create policy "clear away deleted camp photos" on storage.objects for delete to authenticated
  using (bucket_id = 'camp-photos' and (select private.leads_camp()) and (select private.can_use_album()) and not private.camp_photo_in_use(name));

------------------------------------------------------------------------------
-- Actions
------------------------------------------------------------------------------
-- Counts the file once it is there. The event is held, so two leaders adding at once still stop at 300.
create function public.add_camp_photo(p_event uuid, p_photo uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id = auth.uid() for key share;
  perform 1 from public.events where id = p_event for no key update;
  if not private.adds_photos(p_event)
    or not exists (select 1 from storage.objects where bucket_id = 'camp-photos' and name = p_event || '/' || p_photo || '.jpg') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if (select count(*) from public.camp_photos where event_id = p_event and id <> p_photo) >= 300 then
    raise exception 'The album is full' using errcode = '22023', hint = 'full';
  end if;
  insert into public.camp_photos (id, event_id) values (p_photo, p_event) on conflict (id) do nothing;
end $$;

-- For anyone who can see it, and at once. Ten a day each, so nobody can empty an album. Camp leaders have no limit.
create function public.take_down_camp_photo(p_photo uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare event uuid := (select event_id from public.camp_photos where id = p_photo and (hidden_at is null or private.leads_camp()));
begin
  if event is null or not private.sees_album(event) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  -- One at a time for each person, so many at once are still counted.
  perform 1 from public.profiles where id = auth.uid() for no key update;
  if not private.leads_camp() and (select count(*) from public.activity_log
      where action = 'camp_photo_taken_down' and actor_id = auth.uid() and private.day_of(at) = private.today()) >= 10 then
    raise exception 'That is enough for one day' using errcode = '22023', hint = 'enough';
  end if;
  update public.camp_photos set hidden_at = now() where id = p_photo and hidden_at is null;
  if found then perform private.log_camp('camp_photo_taken_down', event, null, jsonb_build_object('photo', p_photo)); end if;
end $$;

create function private.require_album_leader() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.leads_camp() and private.can_use_album()) then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

create function public.put_back_camp_photo(p_photo uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare event uuid;
begin
  perform private.require_album_leader();
  update public.camp_photos set hidden_at = null where id = p_photo and hidden_at is not null returning event_id into event;
  if event is not null then perform private.log_camp('camp_photo_put_back', event, null, jsonb_build_object('photo', p_photo)); end if;
end $$;

-- The app then deletes the file, which the database cannot do.
create function public.delete_camp_photo(p_photo uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare event uuid;
begin
  perform private.require_album_leader();
  delete from public.camp_photos where id = p_photo returning event_id into event;
  if event is not null then perform private.log_camp('camp_photo_deleted', event, null, jsonb_build_object('photo', p_photo)); end if;
end $$;

revoke execute on function private.sees_album(uuid), private.adds_photos(uuid), private.photo_part(text, int), private.opens_camp_photo(text), private.camp_photo_in_use(text),
  private.may_add_camp_photo(text), private.require_album_leader(), public.add_camp_photo(uuid, uuid), public.take_down_camp_photo(uuid),
  public.put_back_camp_photo(uuid), public.delete_camp_photo(uuid) from public, anon, authenticated;
grant execute on function private.sees_album(uuid), private.opens_camp_photo(text), private.camp_photo_in_use(text), private.may_add_camp_photo(text) to authenticated;
grant execute on function public.add_camp_photo(uuid, uuid), public.take_down_camp_photo(uuid), public.put_back_camp_photo(uuid), public.delete_camp_photo(uuid) to authenticated;
