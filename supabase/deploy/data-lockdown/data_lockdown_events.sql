-- Data lockdown, part 2 of 2: events columns. APPLY ONLY AFTER the frontend that names its columns (src/lib/eventColumns.js) is
-- deployed: the old app reads events with `select *`, which stops working the moment a column is taken away.
-- Undo: supabase/deploy/data-lockdown/data_lockdown_events_undo.sql. Run part 1 (20261231000000_data_lockdown.sql) first.
--
-- Taken away from anon AND signed-in users (still readable by the service key, the admin RPCs and SECURITY DEFINER functions):
--   owner_id            who owns the event (signed-in owners learn "which events are mine" from my_event_ids() / my_events())
--   created_by, removed_by, moderated_by            account ids
--   payee_stripe_account                            Stripe payout account
--   legacy_id, legacy_created_by, legacy_created_at, legacy_extra, parent_legacy_id   old-site internals
--   import_notes, inserted_via, hidden_batch, flyer_storage_paths, series_match_*     internal bookkeeping (storage paths hold user ids)
-- Everything else keeps working exactly as before (row level security is unchanged).
-- A new events column is NOT readable until it is granted here AND added to src/lib/eventColumns.js (a test keeps them in step).

revoke select on public.events from anon, authenticated;
grant select (
  id, title, description, flyer_url, venue, venue_address, event_date, start_time, end_time, ticket_price,
  ticket_url, category, promoter, performers, special_details, slug, status, is_featured, created_at,
  updated_at, facebook_post_url, instagram_post_url, x_post_url, share_count, ticket_pricing_tiers,
  ticketing_mode, raw_date_text, event_tz, starts_at, ends_at, needs_review, flyer_original_url, video_url,
  flyer_designer, table_reservation_info, ticket_price_raw, is_hidden, is_recurring, recurring_frequency,
  recurring_day_of_week, recurring_monthly_ordinal, recurrence_end_date, recurring_group_id, is_discontinued,
  dominant_colors, blur_data_url, visual_style, layout_style, venue_id, main_page_status, status_changed_at,
  series_opt_out, hidden_reason, hidden_at, flyer_media_type, flyer_media_url, removed_at,
  status_before_removed, hidden_before_removed, flyer_hash, flyer_phash, flyer_width, flyer_height,
  flyer_bytes, flyer_mime, flyer_fp_version, flyer_fp_verified, primary_extracted, field_sources,
  media_count, primary_media_id, status_reason, memorial_group_id, end_date, event_dates, rsvp_enabled,
  rsvp_capacity, rsvp_perk, moderation_status, moderation_reason, moderated_at, sell_tickets,
  ticket_link_code, reserve_pay_later
) on public.events to anon, authenticated;
