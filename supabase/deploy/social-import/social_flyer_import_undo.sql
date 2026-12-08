-- Undo 20261219000000_social_flyer_import.sql. Deletes every connection, token, import item and deletion record.
-- Events created from imports stay (they are normal events now); their instagram_post_url / facebook_post_url stay too
-- (those columns existed on live before this migration). Copied images in R2 under u/<user>/social-* are NOT deleted here.
-- Restores main's he_storage_referenced (20261210000000_r2_media.sql: events + event_media only) and drops the 8-argument
-- submit_flyer wrapper (p_event->'storage_paths') and moves the original submit_flyer back from he_private. Before undoing, queue any imported
-- copies you want removed: once the items table is gone nothing knows about them, and the sweep only deletes queued paths.
drop function if exists public.social_import_delete_meta_user(text, text, text);
drop function if exists public.social_import_item_drafted(uuid, uuid, jsonb, integer);
drop function if exists public.social_import_upsert_item(uuid, jsonb);
drop function if exists public.social_import_known_media(text, text[]);
drop function if exists public.social_import_enqueue(text, text[]);
drop function if exists public.social_connection_disconnect(uuid, uuid);
drop function if exists public.social_connection_mark(uuid, text, text, boolean, text, timestamptz);
drop function if exists public.social_connections_due(integer, integer);
drop function if exists public.social_connection_token(uuid);
drop function if exists public.social_connection_upsert(uuid, text, text, text, text, text, text, text, text[], text, text, timestamptz, timestamptz);
drop function if exists public.social_import_deletion_status(text);
drop function if exists public.link_import_item_event(uuid, uuid);
drop function if exists public.import_item_for_draft(uuid);
drop function if exists public.restore_import_item(uuid);
drop function if exists public.dismiss_import_item(uuid);
drop function if exists public.list_import_items(text, uuid, boolean, integer, timestamptz, boolean);
drop function if exists public.my_social_connections();
drop function if exists public.he_si_own_item(uuid);
-- storage cleanup back to main's version (no social_import_items reference)
create or replace function public.he_storage_referenced(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.events e where e.flyer_url like '%/flyers/' || p_path or e.flyer_media_url like '%/flyers/' || p_path
                                                  or e.flyer_url like '%/' || p_path or e.flyer_media_url like '%/' || p_path
                                                  or p_path = any (e.flyer_storage_paths))
      or exists (select 1 from public.event_media m where m.status <> 'rejected'
                   and (m.url like '%/flyers/' || p_path or m.poster_url like '%/flyers/' || p_path
                        or m.url like '%/' || p_path or m.poster_url like '%/' || p_path or p_path = any (m.storage_paths)))
$$;
revoke all on function public.he_storage_referenced(text) from public, anon, authenticated;

drop table if exists public.social_import_deletions;
drop table if exists public.social_import_items;

drop table if exists he_private.social_tokens;
drop table if exists public.social_connections;
drop function if exists public.he_si_need_user();
-- submit_flyer: drop the wrapper and move the untouched core back to public.submit_flyer
do $$
begin
  if to_regprocedure('he_private.submit_flyer_core(jsonb,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)') is not null then
    drop function if exists public.submit_flyer(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb);
    alter function he_private.submit_flyer_core(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) set schema public;
    alter function public.submit_flyer_core(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) rename to submit_flyer;
  end if;
end $$;
notify pgrst, 'reload schema';
