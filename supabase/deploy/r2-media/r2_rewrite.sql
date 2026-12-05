-- R2 media: point the database at the copies in R2. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- Run only after the admin page says "Verified: N of N" (docs/r2-media/DEPLOY.md step 13).
--
-- Only rows whose file is VERIFIED in he_private.media_migration (copied, then read back from R2 with the same
-- sha256) change. Every old value is saved in he_private.media_url_backup first; r2_rewrite_undo.sql puts them back.
-- Columns: events.flyer_url, events.flyer_media_url, event_media.url / poster_url / thumbnail_url, flyer_history.url,
-- flyer_corrections.flyer_url, people.image_url, venues.logo_url. Provenance columns (flyer_original_url,
-- original_url) are left as they are. No event, lineup or category changes; only URLs.
-- Expected result: one row "rewritten" with rows_changed (first run ~ the number of legacy flyer/media values, about
-- 300-400) and left_on_old_hosts = only the files listed as dead/failed (expected 0-1).

do $$ begin
  if to_regclass('he_private.media_migration') is null then raise exception 'Run supabase/migrations/20261210000000_r2_media.sql first'; end if;
  if not exists (select 1 from he_private.settings where key = 'r2_public_base') then
    raise exception 'R2 public address not recorded yet: run the copy from the admin page first (it records R2_PUBLIC_BASE)'; end if;
end $$;

create table if not exists he_private.media_url_backup (
  id           bigserial primary key,
  tbl          text not null,
  col          text not null,
  row_id       text not null,
  old_value    text not null,
  new_value    text not null,
  key          text not null,
  rewritten_at timestamptz not null default now(),
  undone_at    timestamptz
);
create unique index if not exists media_url_backup_open_uniq on he_private.media_url_backup (tbl, col, row_id) where undone_at is null;
revoke all on he_private.media_url_backup from public, anon, authenticated;

drop table if exists pg_temp.r2_rewrite_result;
create temp table r2_rewrite_result (tbl text, col text, n int);

do $$
declare
  base text := (select value from he_private.settings where key = 'r2_public_base');
  c record; n int;
begin
  for c in select distinct r.tbl, r.col from he_private.media_refs() r where r.rewrite loop
    execute format($q$
      with todo as (
        select r.row_id, r.val, r.key, %1$L || '/' || r.key as new_value
          from he_private.media_refs() r
          join he_private.media_migration m on m.key = r.key and m.status = 'verified'
         where r.tbl = %2$L and r.col = %3$L and r.rewrite
           and not exists (select 1 from he_private.media_url_backup b where b.tbl = r.tbl and b.col = r.col and b.row_id = r.row_id and b.undone_at is null)),
      saved as (
        insert into he_private.media_url_backup (tbl, col, row_id, old_value, new_value, key)
        select %2$L, %3$L, row_id, val, new_value, key from todo returning row_id, old_value, new_value)
      update public.%4$I t set %5$I = s.new_value from saved s where t.id::text = s.row_id and t.%5$I = s.old_value
    $q$, base, c.tbl, c.col, c.tbl, c.col);
    get diagnostics n = row_count;
    insert into r2_rewrite_result values (c.tbl, c.col, n);
  end loop;
end $$;

select 'rewritten' as result,
       (select coalesce(sum(n), 0) from r2_rewrite_result) as rows_changed,
       (select string_agg(tbl || '.' || col || '=' || n, ', ' order by tbl, col) from r2_rewrite_result where n > 0) as by_column,
       (select count(*) from he_private.media_url_backup where undone_at is null) as backed_up_total,
       (select count(*) from he_private.media_refs() r where r.rewrite) as left_on_old_hosts;
