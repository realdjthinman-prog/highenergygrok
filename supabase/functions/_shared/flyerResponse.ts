/**
 * flyerResponse.ts — builds the JSON returned by `analyse-flyer`.
 *
 * Keeps the legacy fields the React form already reads (event_date, start_time, end_time,
 * venue_address, ig_tags without "@", tiers with quantity, _partial) and adds the new
 * date/timezone fields (date_info, occurrences, tz, tz_source, needs_review, warnings, confidence).
 */
import type { ProcessedDateInfo } from "./dateTz.ts";
import type { PeopleResult } from "./organizerMarks.ts";

// deno-lint-ignore no-explicit-any
type Flyer = Record<string, any>;

/** Default seat count for a tier the model found (the form requires a quantity; flyers never print one). */
export const DEFAULT_TIER_QUANTITY = 100;

const timePart = (local: string | null | undefined) => (local ? local.slice(11, 16) : "");

export function buildAnalyseResponse(flyer: Flyer, dates: ProcessedDateInfo, people?: PeopleResult) {
  const first = dates.occurrences[0] ?? null;
  const tiers = Array.isArray(flyer.ticket_pricing_tiers) ? flyer.ticket_pricing_tiers : [];

  return {
    // ---- legacy fields (existing frontend contract) ----
    title: flyer.title ?? "",
    event_date: first?.localDate ?? "", // YYYY-MM-DD, local date at the venue
    start_time: first && !first.allDay ? timePart(first.startLocal) : "", // HH:mm local wall-clock
    end_time: first ? timePart(first.endLocal) : "",
    venue: flyer.venue ?? "",
    venue_address: flyer.address ?? "",
    city: flyer.city ?? "",
    state: flyer.state ?? "",
    description: flyer.description ?? "",
    ticket_url: flyer.ticket_url ?? "",
    age_restriction: flyer.age_restriction ?? "",
    dress_code: flyer.dress_code ?? "",
    category: flyer.category ?? "",
    ticket_pricing_tiers: tiers.map((t: Flyer) => ({ ...t, quantity: t.quantity ?? DEFAULT_TIER_QUANTITY, price: t.price ?? 0 })),
    // Auto-filled people: organizers/entertainers/hosts/sponsors read from text AND logos that cleared the confidence bar.
    entertainers: people?.entertainers ?? flyer.entertainers ?? [],
    promoters: people?.promoters ?? flyer.promoters ?? [],
    hosts: people?.hosts ?? flyer.hosts ?? [],
    sponsors: people?.sponsors ?? flyer.sponsors ?? [],
    // The form renders '@' + tag, so hand it handles without the leading "@".
    ig_tags: (flyer.ig_tags ?? []).map((t: string) => String(t).replace(/^@+/, "")),
    genre_tags: flyer.genre_tags ?? [],
    _partial: dates.occurrences.length === 0,

    // ---- new fields ----
    country: flyer.country ?? null,
    ticket_price_raw: flyer.ticket_price_raw ?? null,
    table_reservation_info: flyer.table_reservation_info ?? null,
    date_info: flyer.date_info ?? null,
    raw_date_text: dates.rawDateText,
    occurrences: dates.occurrences,
    tz: dates.tz,
    tz_source: dates.tzSource,
    year_inferred: dates.occurrences.some((o) => o.yearInferred),
    needs_review: dates.needsReview,
    warnings: [...dates.warnings, ...dates.occurrences.flatMap((o) => o.warnings), ...(people?.review_notes ?? [])],
    confidence: flyer.confidence || people ? { ...(flyer.confidence ?? {}), ...(people?.confidence ?? {}) } : null,

    // ---- organizer / entertainer detail (text vs logo, confidence, what was seen) ----
    entity_details: people?.entity_details ?? [],
    suggestions: people?.suggestions ?? { promoters: [], entertainers: [], hosts: [], sponsors: [] },
    unresolved_marks: people?.unresolved_marks ?? [],
  };
}
