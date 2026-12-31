-- Every row carries hidden system columns. One of them, xmax, is stamped with the same number on everything one save touches:
-- someone's anonymous prayer request also marks their cell and their own profile, so comparing the numbers named them.
-- Permission to read a whole table includes these columns. Permission to read each named column does not.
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
