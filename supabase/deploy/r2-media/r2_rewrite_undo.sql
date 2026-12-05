-- R2 media: undo r2_rewrite.sql. Puts every saved old URL back (only where the value is still the R2 URL we wrote,
-- so later edits are never overwritten). Safe to re-run. The files stay in R2 either way.
-- Expected result: one row "undone" with rows_restored = the rows_changed of the rewrite (0 on a second run) and
-- still_on_r2 = 0 (or the number of rows edited after the rewrite, which are left alone).

drop table if exists pg_temp.r2_undo_result;
create temp table r2_undo_result (n int);
do $$
declare c record; n int;
begin
  if to_regclass('he_private.media_url_backup') is null then raise exception 'Nothing to undo (r2_rewrite.sql was never run)'; end if;
  for c in select distinct tbl, col from he_private.media_url_backup where undone_at is null loop
    execute format($q$
      with b as (select id, row_id, old_value, new_value from he_private.media_url_backup where tbl = %1$L and col = %2$L and undone_at is null),
      done as (update public.%3$I t set %4$I = b.old_value from b where t.id::text = b.row_id and t.%4$I = b.new_value returning b.id)
      update he_private.media_url_backup x set undone_at = now() from done where x.id = done.id
    $q$, c.tbl, c.col, c.tbl, c.col);
    get diagnostics n = row_count;
    insert into r2_undo_result values (n);
  end loop;
end $$;
select 'undone' as result, (select coalesce(sum(n), 0) from r2_undo_result) as rows_restored,
       (select count(*) from he_private.media_url_backup where undone_at is null) as still_on_r2;
