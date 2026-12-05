-- OPTIONAL, later: move from the r2.dev test address to your own media.highenergy.app (DEPLOY.md step 19).
-- Edit ONE line below (new_base), paste the whole file in the Supabase SQL editor. Safe to re-run.
-- It swaps the start of every R2 URL (same columns as r2_rewrite.sql) from the recorded address to the new one,
-- records the new one, and moves the undo backup with it. To go back, run it again with the old address.
-- The files themselves do not move: both addresses serve the same bucket.
-- Expected result: one row "address changed" with old_base, new_base and rows_changed (about the number of
-- events + media rows on R2; 0 on a second run).
drop table if exists pg_temp.r2_base_result;
create temp table r2_base_result (old_base text, new_base text, n int);
do $$
declare
  new_base text := 'https://media.highenergy.app';     -- <<< the only line to edit (no trailing slash)
  old_base text := (select value from he_private.settings where key = 'r2_public_base');
  c record; n int; total int := 0;
begin
  if new_base !~ '^https://[a-z0-9.-]+$' then raise exception 'new_base must look like https://media.highenergy.app'; end if;
  if old_base is null then raise exception 'No R2 address recorded yet'; end if;
  if old_base <> new_base then
    for c in select m.tbl, m.col from he_private.media_columns() m
              where m.rewrite and exists (select 1 from information_schema.columns ic where ic.table_schema = 'public' and ic.table_name = m.tbl and ic.column_name = m.col)
    loop
      execute format('update public.%I set %I = %L || substr(%I, %s) where left(%I, %s) = %L',
        c.tbl, c.col, new_base, c.col, length(old_base) + 1, c.col, length(old_base) + 1, old_base || '/');
      get diagnostics n = row_count; total := total + n;
    end loop;
    if to_regclass('he_private.media_url_backup') is not null then
      update he_private.media_url_backup set new_value = new_base || substr(new_value, length(old_base) + 1)
       where undone_at is null and left(new_value, length(old_base) + 1) = old_base || '/';
    end if;
    update he_private.settings set value = new_base, updated_at = now() where key = 'r2_public_base';
  end if;
  insert into r2_base_result values (old_base, new_base, total);
end $$;
select 'address changed' as result, old_base, new_base, n as rows_changed from r2_base_result;
