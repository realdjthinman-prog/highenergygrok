/**
 * flyerResponse.ts — builds the JSON returned by `analyse-flyer`.
 *
 * Keeps the legacy fields the React form already reads (event_date, start_time, end_time,
 * venue_address, ig_tags without "@", tiers as printed, _partial) and adds the new
 * date/timezone fields (date_info, occurrences, tz, tz_source, needs_review, warnings, confidence).
 */
import type { ProcessedDateInfo } from "./dateTz.ts";
import type { PeopleResult } from "./organizerMarks.ts";

// deno-lint-ignore no-explicit-any
type Flyer = Record<string, any>;

/**
 * Tiers exactly as printed. NOTHING is invented: no default quantity (flyers never print one, and the form does not need one),
 * and a tier with no printed price keeps price null (null is "not listed", never 0 / Free; 0 is only for a printed FREE).
 */
export function printedTiers(raw: unknown): Flyer[] {
  const out: Flyer[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    if (!t || typeof t !== "object") continue;
    const { quantity, price, name, label, ...rest } = t as Flyer;
    const n = price === null || price === undefined || price === "" || typeof price === "boolean" ? NaN : Number(price);
    const q = Number(quantity);
    // name is the printed label only: never invent "GA" / "General Admission" / "Ticket". A price with no label keeps name "".
    out.push({
      ...rest,
      name: String(name ?? label ?? "").trim(),
      price: Number.isFinite(n) && n >= 0 ? n : null,
      ...(quantity != null && quantity !== "" && Number.isFinite(q) && q > 0 ? { quantity: q } : {}),
    });
  }
  return out;
}

const timePart = (local: string | null | undefined) => (local ? local.slice(11, 16) : "");

/** True when nothing identifies an event: no title, no venue, no date. (A pure promo clip, or not a flyer at all.) */
export function hasNoEventInfo(flyer: Flyer, dates: ProcessedDateInfo): boolean {
  const blank = (v: unknown) => v == null || String(v).trim() === "";
  return blank(flyer.title) && blank(flyer.venue) && blank(flyer.address) && dates.occurrences.length === 0;
}

/** Cap every confidence score (used for a clip with no event info, so the form shows everything as "check this"). */
export function capConfidence(conf: unknown, max: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries((conf && typeof conf === "object" ? conf : {}) as Record<string, unknown>)) {
    out[k] = typeof v === "number" ? Math.min(v, max) : max;
  }
  return out;
}

export interface MediaInfo {
  frames: number;
  mediaKind: string;
}

/**
 * When the first date had to be read from the printed text ("December 13 and every Sunday"), the repeat wording is kept as a line in the
 * description (a note for the host and the readers), never as weekly copies of the event. No-op when the model's description already says it.
 */
export function withRecurrenceNote(description: string, dates: ProcessedDateInfo): string {
  const note = dates.dateFromText ? (dates.recurring ?? "").trim() : "";
  if (!note) return description;
  if (description.toLowerCase().includes(note.toLowerCase())) return description;
  return description.trim() ? `${description.trim()}\n${note}` : note;
}

export function buildAnalyseResponse(flyer: Flyer, dates: ProcessedDateInfo, people?: PeopleResult, media?: MediaInfo) {
  const noEventInfo = hasNoEventInfo(flyer, dates);
  const multi = (media?.frames ?? 1) > 1;
  const conf = flyer.confidence || people ? { ...(flyer.confidence ?? {}), ...(people?.confidence ?? {}) } : null;
  const first = dates.occurrences[0] ?? null;
  const tiers = Array.isArray(flyer.ticket_pricing_tiers) ? flyer.ticket_pricing_tiers : [];

  return {
    // ---- legacy fields (existing frontend contract) ----
    title: flyer.title ?? "",
    event_date: first?.localDate ?? "", // YYYY-MM-DD, local date at the venue
    start_time: first && !first.allDay ? timePart(first.startLocal) : "", // HH:mm local wall-clock
    end_time: first ? timePart(first.endLocal) : "",
    // A flyer with several dates (or a span) is ONE event from its earliest to its latest date. event_date / start_time / end_time above
    // are the earliest date's own; event_dates lists every printed date with its own times and printed label.
    end_date: dates.endDate ?? "",
    event_dates: dates.dateList ?? [],
    venue: flyer.venue ?? "",
    venue_address: flyer.address ?? "",
    city: flyer.city ?? "",
    state: flyer.state ?? "",
    description: withRecurrenceNote(flyer.description ?? "", dates),
    ticket_url: flyer.ticket_url ?? "",
    age_restriction: flyer.age_restriction ?? "",
    dress_code: flyer.dress_code ?? "",
    category: flyer.category === "other" ? "" : (flyer.category ?? ""), // "other" = the model could not tell: leave it unset, do not guess
    ticket_pricing_tiers: printedTiers(tiers),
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
    confidence: multi && noEventInfo ? capConfidence(conf, 0.2) : conf,

    // ---- video / animated flyers (additive) ----
    frames_analysed: media?.frames ?? 1,
    media_kind: media?.mediaKind ?? "image",
    no_event_info: noEventInfo,

    // ---- organizer / entertainer detail (text vs logo, confidence, what was seen) ----
    entity_details: people?.entity_details ?? [],
    suggestions: people?.suggestions ?? { promoters: [], entertainers: [], hosts: [], sponsors: [] },
    unresolved_marks: people?.unresolved_marks ?? [],

    // ---- AI artwork (additive): true only for clearly AI-generated imagery; absent when the reading has no answer (an older cached read)
    ...(typeof flyer.is_ai_flyer === "boolean" ? { is_ai_flyer: flyer.is_ai_flyer } : {}),
  };
}
