-- Undo 20261219000000_social_flyer_import.sql. Deletes every connection, token, import item and deletion record.
-- Events created from imports stay (they are normal events now); their instagram_post_url / facebook_post_url stay too
-- (those columns existed on live before this migration). Copied images in R2 under u/<user>/social/ are NOT deleted here.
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
drop table if exists public.social_import_deletions;
drop table if exists public.social_import_items;
drop table if exists he_private.social_tokens;
drop table if exists public.social_connections;
drop function if exists public.he_si_need_user();
notify pgrst, 'reload schema';
