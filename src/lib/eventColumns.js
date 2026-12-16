// The events columns the API lets the browser (and the link-preview / sitemap functions) read.
//
// Some events columns are private (who owns an event, account ids, the Stripe payout account, old-site ids, import bookkeeping):
// the database refuses them to everyone but the service key and its own functions (supabase/migrations/20261231000001_data_lockdown_events.sql).
// Because of that `select('*')` on events is an ERROR now. Always select EVENT_SELECT instead.
//   * A new events column must be granted in that SQL AND added to EVENT_COLUMNS below (src/lib/eventColumns.test.mjs checks they match).
//   * "Is this event mine?": owner_id is not readable. Ask my_event_ids() / my_events() (src/lib/ownedEvents.js).
export const EVENT_COLUMNS = [
  'id', 'title', 'description', 'flyer_url', 'venue', 'venue_address', 'event_date', 'start_time', 'end_time',
  'ticket_price', 'ticket_url', 'category', 'promoter', 'performers', 'special_details', 'slug', 'status',
  'is_featured', 'created_at', 'updated_at', 'facebook_post_url', 'instagram_post_url', 'x_post_url', 'share_count',
  'ticket_pricing_tiers', 'ticketing_mode', 'raw_date_text', 'event_tz', 'starts_at', 'ends_at', 'needs_review',
  'flyer_original_url', 'video_url', 'flyer_designer', 'table_reservation_info', 'ticket_price_raw', 'is_hidden',
  'is_recurring', 'recurring_frequency', 'recurring_day_of_week', 'recurring_monthly_ordinal', 'recurrence_end_date',
  'recurring_group_id', 'is_discontinued', 'dominant_colors', 'blur_data_url', 'visual_style', 'layout_style',
  'venue_id', 'main_page_status', 'status_changed_at', 'series_opt_out', 'hidden_reason', 'hidden_at',
  'flyer_media_type', 'flyer_media_url', 'removed_at', 'status_before_removed', 'hidden_before_removed',
  'flyer_hash', 'flyer_phash', 'flyer_width', 'flyer_height', 'flyer_bytes', 'flyer_mime', 'flyer_fp_version',
  'flyer_fp_verified', 'primary_extracted', 'field_sources', 'media_count', 'primary_media_id', 'status_reason',
  'memorial_group_id', 'end_date', 'event_dates', 'rsvp_enabled', 'rsvp_perk', 'moderation_status',
  'moderation_reason', 'moderated_at', 'sell_tickets', 'ticket_link_code', 'reserve_pay_later',
]

// events.rsvp_capacity (the ticket / RSVP total) is host-only (supabase/deploy/oversell/oversell.sql takes the column away from anon / authenticated): guests never
// read it. The owner's Edit gets it from my_events() / the admin list, or from GET /api/rsvp/tier-stock (capacity). Never select it in a browser query.
// Private on purpose; never add these to EVENT_COLUMNS.
export const EVENT_PRIVATE_COLUMNS = ['owner_id', 'created_by', 'removed_by', 'moderated_by', 'payee_stripe_account', 'legacy_id', 'legacy_created_by', 'legacy_created_at', 'legacy_extra', 'parent_legacy_id', 'import_notes', 'inserted_via', 'hidden_batch', 'flyer_storage_paths', 'series_match_score', 'series_match_method', 'series_match_details', 'series_matched_at', 'ticket_tier_quantities', 'rsvp_capacity']

export const EVENT_SELECT = EVENT_COLUMNS.join(',')
