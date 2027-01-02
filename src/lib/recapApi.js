// Supabase RPC client for past-event recap media & verified-attendee reviews.
// Degrades gracefully when event_recaps.sql has not been applied yet.
import { supabase } from './supabase'
import { isRecapSchemaMissing } from './recap'
import { withRecapCounts } from './recapCounts'

export async function listEventRecapMedia(eventId) {
  if (!eventId) return { items: [], schemaReady: true }
  const { data, error } = await supabase.rpc('list_event_recap_media', { p_event_id: eventId })
  if (error) {
    if (isRecapSchemaMissing(error)) return { items: [], schemaReady: false }
    throw error
  }
  return { items: Array.isArray(data) ? data : [], schemaReady: true }
}

export async function addRecapMedia({
  eventId,
  url,
  mediaType,
  thumbnailUrl = null,
  posterUrl = null,
  caption = null,
  width = null,
  height = null,
  duration = null,
}) {
  const { data, error } = await supabase.rpc('add_recap_media', {
    p_event_id: eventId,
    p_url: url,
    p_media_type: mediaType,
    p_thumbnail_url: thumbnailUrl,
    p_poster_url: posterUrl,
    p_caption: caption || null,
    p_width: width,
    p_height: height,
    p_duration: duration,
  })
  if (error) throw error
  return data
}

export async function deleteRecapMedia(mediaId) {
  const { data, error } = await supabase.rpc('delete_recap_media', { p_media_id: mediaId })
  if (error) throw error
  return data === true
}

export async function listEventReviews(eventId) {
  if (!eventId) {
    return {
      avg_rating: null,
      review_count: 0,
      vibe_counts: {},
      is_past: false,
      can_review: false,
      my_review: null,
      reviews: [],
      schemaReady: true,
    }
  }
  const { data, error } = await supabase.rpc('list_event_reviews', { p_event_id: eventId })
  if (error) {
    if (isRecapSchemaMissing(error)) {
      return {
        avg_rating: null,
        review_count: 0,
        vibe_counts: {},
        is_past: false,
        can_review: false,
        my_review: null,
        reviews: [],
        schemaReady: false,
      }
    }
    throw error
  }
  return {
    avg_rating: data?.avg_rating ?? null,
    review_count: Number(data?.review_count || 0),
    vibe_counts: data?.vibe_counts || {},
    is_past: data?.is_past === true,
    can_review: data?.can_review === true,
    my_review: data?.my_review || null,
    reviews: Array.isArray(data?.reviews) ? data.reviews : [],
    schemaReady: true,
  }
}

export async function upsertEventReview({ eventId, rating, body = null, vibeTags = [] }) {
  const { data, error } = await supabase.rpc('upsert_event_review', {
    p_event_id: eventId,
    p_rating: rating,
    p_body: body || null,
    p_vibe_tags: vibeTags,
  })
  if (error) throw error
  return data
}

export async function deleteEventReview(reviewId) {
  const { data, error } = await supabase.rpc('delete_event_review', { p_review_id: reviewId })
  if (error) throw error
  return data === true
}

export async function listEventRecapStats(eventIds) {
  const ids = [...new Set((Array.isArray(eventIds) ? eventIds : []).filter(Boolean))].slice(0, 200)
  if (!ids.length) return {}
  const { data, error } = await supabase.rpc('list_event_recap_stats', { p_event_ids: ids })
  if (error) {
    // Recap stats unavailable: still count approved live media / duplicate listings where possible.
    return withRecapCounts({}, ids)
  }
  const map = {}
  for (const row of Array.isArray(data) ? data : []) {
    if (row?.event_id) map[row.event_id] = row
  }
  // Approved live media and duplicate listings count too (see lib/recapCounts.js).
  return withRecapCounts(map, ids)
}

export async function getEventReviewHighlight(eventId) {
  if (!eventId) return { highlight: null, highlightReady: true }
  const { data, error } = await supabase.rpc('get_event_review_highlight', { p_event_id: eventId })
  if (error) {
    if (isRecapSchemaMissing(error)) return { highlight: null, highlightReady: false }
    throw error
  }
  return { highlight: data || null, highlightReady: true }
}

export async function setEventReviewHighlight({
  eventId,
  mode,
  reviewId = null,
  rating = null,
  body = null,
  vibeTags = [],
  authorLabel = 'High Energy',
}) {
  const { data, error } = await supabase.rpc('set_event_review_highlight', {
    p_event_id: eventId,
    p_mode: mode,
    p_review_id: reviewId,
    p_rating: rating,
    p_body: body,
    p_vibe_tags: vibeTags,
    p_author_label: authorLabel || 'High Energy',
  })
  if (error) throw error
  return data
}

export async function clearEventReviewHighlight(eventId) {
  const { data, error } = await supabase.rpc('clear_event_review_highlight', { p_event_id: eventId })
  if (error) throw error
  return data === true
}

export async function reportRecapMedia({ mediaId, reason, details = null }) {
  const { data, error } = await supabase.rpc('report_recap_media', {
    p_media_id: mediaId,
    p_reason: reason,
    p_details: details || null,
  })
  if (error) throw error
  return data
}

export async function listRecapMediaReports(status = 'open') {
  const { data, error } = await supabase.rpc('list_recap_media_reports', { p_status: status })
  if (error) {
    if (isRecapSchemaMissing(error)) return { reports: [], reportsReady: false }
    throw error
  }
  return { reports: Array.isArray(data) ? data : [], reportsReady: true }
}

export async function resolveRecapMediaReport({ reportId, action }) {
  const { data, error } = await supabase.rpc('resolve_recap_media_report', {
    p_report_id: reportId,
    p_action: action,
  })
  if (error) throw error
  return data === true
}
