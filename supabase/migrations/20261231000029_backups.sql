-- Backups. Supabase makes none on the free plan, so the database keeps a copy of itself each night for 7 days,
-- and the owner can download one to keep somewhere else. Files (photos, chord sheets, receipts) are not in either.

create table private.backups (
  taken_at timestamptz primary key default now(),
  tables jsonb not null
);
alter table private.backups enable row level security;

-- Left out: what soon runs out anyway, what belongs to one phone, and medical details, which are promised to be gone a week after a camp.
create function private.not_backed_up() returns text[]
language sql immutable set search_path = '' as $$
  select array['public.camp_medical', 'private.backups', 'private.phones', 'private.notices', 'private.push_key', 'private.guesses',
    'private.parent_links', 'private.password_links', 'private.event_links']
$$;

create function private.backed_up() returns table (name text, tbl regclass)
language sql stable security definer set search_path = '' as $$
  select n.nspname || '.' || c.relname, c.oid::regclass from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
    and n.nspname || '.' || c.relname <> all (private.not_backed_up())
  order by 1
$$;

create function private.take_backup() returns void
language plpgsql security definer set search_path = '' as $$
declare t record; rows jsonb; everything jsonb := '{}';
begin
  for t in select * from private.backed_up() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(r)), ''[]'') from %s r', t.tbl) into rows;
    everything := everything || jsonb_build_object(t.name, rows);
  end loop;
  insert into private.backups (tables) values (everything) on conflict (taken_at) do nothing;
  -- Half a day less than a week, so a copy never stays another night because the next one was made a moment early.
  delete from private.backups where taken_at < now() - interval '6 days 12 hours';
end $$;

-- Puts back rows that are gone. It never changes or takes away anything that is there now, so it cannot make things worse.
-- p_person: only what belongs to one person, for someone removed by mistake. Run by hand in Supabase, never by the app.
create function private.put_back(p_tables jsonb, p_person uuid default null) returns table (name text, rows bigint)
language plpgsql security definer set search_path = '' as $$
declare t record; columns text; belongs text; again boolean;
begin
  -- Rows arrive in any order, and nothing is logged or sent for them.
  set local session_replication_role = replica;
  -- A downloaded copy has no sign-ins, so they are made again from the emails. Those people need a password link.
  if not p_tables ? 'auth.users' then
    p_tables := p_tables || jsonb_build_object('auth.users', (select coalesce(jsonb_agg(jsonb_build_object('id', d ->> 'person_id', 'email', d ->> 'email', 'instance_id', '00000000-0000-0000-0000-000000000000',
        'aud', 'authenticated', 'role', 'authenticated', 'email_confirmed_at', now(), 'created_at', now(), 'updated_at', now(), 'raw_app_meta_data', '{"provider": "email", "providers": ["email"]}'::jsonb, 'raw_user_meta_data', '{}'::jsonb,
        'confirmation_token', '', 'recovery_token', '', 'email_change', '', 'email_change_token_new', '', 'email_change_token_current', '', 'phone_change', '', 'phone_change_token', '', 'reauthentication_token', '',
        'encrypted_password', extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf')), 'is_sso_user', false, 'is_anonymous', false)), '[]')
      from jsonb_array_elements(p_tables -> 'public.person_details') d where d ->> 'email' is not null),
      'auth.identities', (select coalesce(jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'user_id', d ->> 'person_id', 'provider_id', d ->> 'person_id', 'provider', 'email',
        'identity_data', jsonb_build_object('sub', d ->> 'person_id', 'email', d ->> 'email'), 'created_at', now(), 'updated_at', now())), '[]')
      from jsonb_array_elements(p_tables -> 'public.person_details') d where d ->> 'email' is not null));
  end if;
  for t in select b.name, b.tbl from private.backed_up() b where p_tables ? b.name loop
    -- Only columns that both the copy and today's table have.
    select string_agg(quote_ident(attname), ', ') into columns from pg_catalog.pg_attribute
      where attrelid = t.tbl and attnum > 0 and not attisdropped and attgenerated = '' and (p_tables -> t.name -> 0) ? attname::text;
    continue when columns is null;
    -- The columns that say whose a row is.
    select string_agg(format('r.%I = $2', a.attname), ' or ') into belongs from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.conrelid = t.tbl and c.contype = 'f' and c.confdeltype = 'c' and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass);
    if t.name = 'auth.users' then belongs := 'r.id = $2'; end if;
    if t.name = 'public.prayers' then belongs := belongs || ' or r.request_id in (select q.id from public.prayer_requests q where q.person_id = $2)'; end if;
    continue when p_person is not null and belongs is null;
    execute format('insert into %1$s (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::%1$s, $1) r where $2 is null or %3$s on conflict do nothing',
      t.tbl, columns, coalesce(belongs, 'true')) using p_tables -> t.name, p_person;
    get diagnostics rows = row_count;
    name := t.name;
    if rows > 0 then return next; end if;
  end loop;
  if p_person is not null and not exists (select 1 from auth.users where id = p_person) then
    raise exception 'Nothing put back: this copy does not have that person, or someone else uses their email now';
  end if;
  -- What hangs on something that is gone is left out again, as if that had just been deleted.
  loop
    again := false;
    for t in select b.name, b.tbl, c.confrelid::regclass as parent, c.confdeltype = 'c' or k.required as whole_row, k.*
        from private.backed_up() b join pg_catalog.pg_constraint c on c.conrelid = b.tbl and c.contype = 'f'
        cross join lateral (select bool_or(a.attnotnull) as required, string_agg(format('r.%I = p.%I', a.attname, f.attname), ' and ') as same,
            string_agg(format('r.%I is not null', a.attname), ' and ') as filled, string_agg(format('%I = null', a.attname), ', ') as emptied
          from unnest(c.conkey, c.confkey) u(a, f) join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = u.a
          join pg_catalog.pg_attribute f on f.attrelid = c.confrelid and f.attnum = u.f) k loop
      execute format(case when t.whole_row then 'delete from %1$s r' else 'update %1$s r set ' || t.emptied end
        || ' where %2$s and not exists (select 1 from %3$s p where %4$s)', t.tbl, t.filled, t.parent, t.same);
      get diagnostics rows = row_count;
      if rows > 0 then again := true; name := case when t.whole_row then 'left out: ' else 'emptied: ' end || t.name; return next; end if;
    end loop;
    exit when not again;
  end loop;
  -- In a new project the numbers of the log start again at 1.
  perform setval('public.activity_log_id_seq', greatest(nextval('public.activity_log_id_seq'), (select coalesce(max(id), 1) from public.activity_log)));
end $$;

create function private.put_back_from(p_taken_at timestamptz, p_person uuid default null) returns table (name text, rows bigint)
language sql security definer set search_path = '' as $$
  select r.* from private.backups b, private.put_back(b.tables, p_person) r where b.taken_at = p_taken_at
$$;

------------------------------------------------------------------------------
-- A copy to download, for the owner only
------------------------------------------------------------------------------
-- Asks for the owner's own password again, so a phone left open is not enough to walk away with everyone's details.
-- The app notes the guess first (note_guess), which allows five different ones an hour.
create function private.start_download(p_password text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_active() or not private.is_owner(auth.uid()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not private.guess_noted('password', p_password) then raise exception 'Note the password first' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users where id = auth.uid() and encrypted_password = extensions.crypt(p_password, encrypted_password)) then return false; end if;
  perform private.log('backup_downloaded', auth.uid());
  return true;
end $$;

-- Runs as the owner, under the same rules as every screen. So what is private to each person stays out of the file:
-- their own sermon notes, verse days, quiz answers, medical details, and who asked for or offered prayer.
-- Nothing comes back for a wrong password.
create function public.download_backup(p_password text) returns json
language plpgsql set search_path = '' as $$
declare t record; columns text; rows jsonb; everything jsonb := '{}';
begin
  if not private.start_download(p_password) then return null; end if;
  for t in select c.oid::regclass as tbl, c.oid, 'public.' || c.relname as name from pg_catalog.pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by c.relname loop
    select string_agg(format('%L, r.%I', attname, attname), ', ') into columns from pg_catalog.pg_attribute
      where attrelid = t.oid and attnum > 0 and not attisdropped and has_column_privilege(t.oid, attnum, 'select');
    -- What nobody can read through the app is not for this file, and without it the rest could not be put back.
    continue when columns is null or t.name in ('public.prayer_requests', 'public.prayers', 'public.announcements', 'public.camp_medical');
    execute format('select coalesce(jsonb_agg(jsonb_build_object(%s)), ''[]'') from %s r', columns, t.tbl) into rows;
    everything := everything || jsonb_build_object(t.name, rows);
  end loop;
  return json_build_object('glow_gen', 1, 'taken_at', now(), 'tables', everything);
end $$;

-- For the owner's page: when the last nightly copy was made, and when one was last downloaded.
create function public.backup_state() returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_active() or not private.is_owner(auth.uid()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return json_build_object('nightly', (select max(taken_at) from private.backups), 'copies', (select count(*) from private.backups),
    'downloaded', (select max(at) from public.activity_log where action = 'backup_downloaded'));
end $$;

select cron.schedule('nightly backup', '20 19 * * *', 'select private.take_backup()'); -- 3:20 am in Malaysia

revoke execute on function private.not_backed_up(), private.backed_up(), private.take_backup(), private.put_back(jsonb, uuid),
  private.put_back_from(timestamptz, uuid), private.start_download(text) from public, anon, authenticated;
revoke execute on function public.download_backup(text), public.backup_state() from public, anon, authenticated;
grant execute on function private.start_download(text), public.download_backup(text), public.backup_state() to authenticated;
