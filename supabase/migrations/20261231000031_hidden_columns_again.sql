-- Again, for the tables made since. A database that already had the last file does not run it a second time.
do $$
declare t record;
begin
  for t in select c.oid::regclass as tbl, r.rolname,
      (select string_agg(quote_ident(attname), ', ') from pg_attribute where attrelid = c.oid and attnum > 0 and not attisdropped) as columns
    from pg_class c cross join pg_roles r
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and r.rolname in ('anon', 'authenticated')
      and has_table_privilege(r.oid, c.oid, 'select') loop
    execute format('revoke select on %s from public, %I', t.tbl, t.rolname);
    execute format('grant select (%s) on %s to %I', t.columns, t.tbl, t.rolname);
  end loop;
end $$;
