import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  chainGeocoders,
  type Geocoder,
  inferYear,
  detroitTodayRef,
  firstDateInText,
  isValidDate,
  nominatimGeocoder,
  normalizeTime,
  processDateInfo,
  type RawDateInfo,
  resolveTimezone,
  stateToTimezone,
  type TzCache,
  type TzCacheEntry,
} from "./dateTz.ts";

// Fixed "now" so tests are deterministic: Wed 2026-12-02 12:00 UTC.
const REF = new Date("2026-12-02T12:00:00Z");

const info = (o: Partial<RawDateInfo>): RawDateInfo => ({
  raw_date_text: "x",
  dates: [],
  is_range: false,
  year_explicit: false,
  recurring: null,
  start_time: null,
  end_time: null,
  ...o,
});

// Austin, TX venue coords -> America/Chicago (no network).
const AUSTIN = { lat: 30.2672, lng: -97.7431 };

Deno.test("inferYear: missing year + weekday picks the year the weekday matches", () => {
  // Dec 11 2026 is a Friday.
  const r = inferYear(12, 11, "FRI", REF);
  assertEquals(r.year, 2026);
  assertEquals(r.method, "weekday");
  // Dec 6 is a Saturday in 2025 (Sunday in 2026) -> weekday wins, even though it is in the past.
  assertEquals(inferYear(12, 6, "Saturday", REF).year, 2025);
  // Jan 9 is a Saturday in 2027.
  assertEquals(inferYear(1, 9, "sat.", REF).year, 2027);
});

Deno.test("inferYear: weekday mismatch falls back to nearest and reports it", () => {
  const r = inferYear(12, 11, "MON", REF);
  assertEquals(r.weekdayMatched, false);
  assertEquals(r.method, "nearest");
  assertEquals(r.year, 2026);
});

Deno.test("inferYear: no weekday -> nearest on/after ref - grace", () => {
  assertEquals(inferYear(12, 25, null, REF).year, 2026); // upcoming
  assertEquals(inferYear(11, 20, null, REF).year, 2026); // 12 days ago: inside 30-day grace
  assertEquals(inferYear(10, 1, null, REF).year, 2027); // 62 days ago: outside grace -> next year
  assertEquals(inferYear(1, 15, null, REF).year, 2027); // wraps to next year
  assertEquals(inferYear(11, 2, null, REF, 30).year, 2026); // exactly at grace boundary (30 days)
  assertEquals(inferYear(11, 2, null, REF, 10).year, 2027); // smaller grace
});

Deno.test("inferYear: Feb 29 only lands on leap years; impossible dates throw", () => {
  assertEquals(inferYear(2, 29, null, REF).year, 2028);
  assert(isValidDate(2028, 2, 29));
  assert(!isValidDate(2027, 2, 29));
  assert(!isValidDate(2026, 4, 31));
  try {
    inferYear(2, 30, null, REF);
    throw new Error("should have thrown");
  } catch (e) {
    assert(e instanceof RangeError);
  }
});

Deno.test("normalizeTime handles common formats", () => {
  const cases: [string | null, string | null][] = [
    ["22:00", "22:00"], ["22:00:00", "22:00"], ["2200", "22:00"], ["10pm", "22:00"], ["10 PM", "22:00"],
    ["10:30 PM", "22:30"], ["10.30pm", "22:30"], ["12am", "00:00"], ["12pm", "12:00"], ["12:15 a.m.", "00:15"],
    ["noon", "12:00"], ["midnight", "00:00"], ["24:00", "00:00"], ["9", null], ["25:00", null], ["soon", null], [null, null],
  ];
  for (const [i, o] of cases) assertEquals(normalizeTime(i), o, `input ${i}`);
});

Deno.test("processDateInfo: missing year + weekday, provided tz -> correct UTC", async () => {
  const r = await processDateInfo(
    { date_info: info({ dates: [{ month: 12, day: 11, year: null, weekday: "FRI" }], start_time: "22:00", end_time: "03:00" }) },
    { refDate: REF, tz: "America/Chicago" },
  );
  const o = r.occurrences[0];
  assertEquals(o.localDate, "2026-12-11");
  assertEquals(o.yearInferred, true);
  assertEquals(o.yearMethod, "weekday");
  assertEquals(o.tz, "America/Chicago");
  assertEquals(o.tzSource, "provided");
  assertEquals(o.startLocal, "2026-12-11T22:00");
  assertEquals(o.startUtc, "2026-12-12T04:00:00Z"); // CST = UTC-6
  assertEquals(o.endLocal, "2026-12-12T03:00");
  assertEquals(o.endUtc, "2026-12-12T09:00:00Z");
  assertEquals(o.needsReview, false);
  assertEquals(r.needsReview, false);
});

Deno.test("processDateInfo: missing year, no weekday -> nearest future; grace window keeps recent past", async () => {
  const mk = (month: number, day: number) =>
    processDateInfo(
      { date_info: info({ dates: [{ month, day, year: null, weekday: null }], start_time: "8pm" }), tz: "America/New_York" },
      { refDate: REF },
    );
  const future = (await mk(12, 20)).occurrences[0];
  assertEquals(future.localDate, "2026-12-20");
  assertEquals(future.startUtc, "2026-12-21T01:00:00Z");
  assert(future.yearInferred);
  assert(future.needsReview, "unconfirmed inferred year should be flagged");

  const recent = (await mk(11, 28)).occurrences[0]; // 4 days ago, inside grace
  assertEquals(recent.localDate, "2026-11-28");

  const old = (await mk(9, 5)).occurrences[0]; // well past grace -> next year
  assertEquals(old.localDate, "2027-09-05");
});

Deno.test("processDateInfo: explicit year is used as-is and not flagged as inferred", async () => {
  const r = await processDateInfo(
    {
      date_info: info({ year_explicit: true, dates: [{ month: 7, day: 4, year: 2027, weekday: "SUN" }], start_time: "6:00 PM" }),
      tz: "America/Los_Angeles",
    },
    { refDate: REF },
  );
  const o = r.occurrences[0];
  assertEquals(o.localDate, "2027-07-04");
  assertEquals(o.yearInferred, false);
  assertEquals(o.yearMethod, "explicit");
  assertEquals(o.startUtc, "2027-07-05T01:00:00Z"); // PDT = UTC-7
  assertEquals(o.needsReview, false);
});

Deno.test("processDateInfo: year ignored when model says year_explicit=false", async () => {
  const r = await processDateInfo(
    { date_info: info({ year_explicit: false, dates: [{ month: 12, day: 11, year: 2019, weekday: "FRI" }], start_time: "22:00" }), tz: "UTC" },
    { refDate: REF },
  );
  assertEquals(r.occurrences[0].localDate, "2026-12-11");
  assert(r.occurrences[0].warnings.some((w) => w.includes("ignored")));
});

Deno.test("processDateInfo: cross-year range (Dec 30 – Jan 2) bumps end year", async () => {
  const r = await processDateInfo(
    {
      date_info: info({
        is_range: true,
        dates: [{ month: 12, day: 30, year: null, weekday: null }, { month: 1, day: 2, year: null, weekday: null }],
        start_time: "20:00",
        end_time: "02:00",
      }),
      tz: "America/New_York",
    },
    { refDate: REF },
  );
  assertEquals(r.isRange, true);
  assertEquals(r.occurrences.length, 1);
  const o = r.occurrences[0];
  assertEquals(o.localDate, "2026-12-30");
  assertEquals(o.endLocalDate, "2027-01-03"); // last night (Jan 2) ends 02:00 the next morning
  assertEquals(o.startUtc, "2026-12-31T01:00:00Z");
  assertEquals(o.endUtc, "2027-01-03T07:00:00Z");
});

Deno.test("processDateInfo: expandRanges gives one occurrence per day", async () => {
  const input = {
    date_info: info({
      is_range: true,
      dates: [{ month: 12, day: 30, year: null, weekday: null }, { month: 1, day: 2, year: null, weekday: null }],
      start_time: "20:00",
      end_time: "02:00",
    }),
    tz: "America/New_York",
  };
  const r = await processDateInfo(input, { refDate: REF, expandRanges: true });
  assertEquals(r.occurrences.map((o) => o.localDate), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  // Each night crosses midnight.
  assertEquals(r.occurrences[1].endLocal, "2027-01-01T02:00");
  assertEquals(r.occurrences[3].endLocal, "2027-01-03T02:00");
});

Deno.test("processDateInfo: range with printed end year only infers the start year", async () => {
  const r = await processDateInfo(
    {
      date_info: info({
        is_range: true,
        year_explicit: true,
        dates: [{ month: 12, day: 30, year: null, weekday: null }, { month: 1, day: 2, year: 2027, weekday: null }],
      }),
      tz: "UTC",
    },
    { refDate: REF },
  );
  assertEquals(r.occurrences[0].localDate, "2026-12-30");
  assertEquals(r.occurrences[0].endLocalDate, "2027-01-02");
});

Deno.test("processDateInfo: midnight crossing (end <= start moves end to next day)", async () => {
  const run = (start: string, end: string) =>
    processDateInfo(
      { date_info: info({ dates: [{ month: 12, day: 11, year: null, weekday: "FRI" }], start_time: start, end_time: end }), tz: "America/Chicago" },
      { refDate: REF },
    ).then((r) => r.occurrences[0]);
  const a = await run("10pm", "3:00 AM");
  assertEquals(a.endLocal, "2026-12-12T03:00");
  assertEquals(a.endLocalDate, "2026-12-12");
  const b = await run("21:00", "23:00"); // does NOT cross
  assertEquals(b.endLocal, "2026-12-11T23:00");
  const c = await run("22:00", "22:00"); // equal -> next day (24h event)
  assertEquals(c.endLocal, "2026-12-12T22:00");
  const d = await run("22:00", "midnight");
  assertEquals(d.endLocal, "2026-12-12T00:00");
});

Deno.test("processDateInfo: DST day — 'next day' end keeps wall-clock time", async () => {
  // US DST ends Sun 2027-11-07. Party Sat Nov 6 22:00 -> 03:00 Sun local (5h wall clock, 6h real).
  const r = await processDateInfo(
    { date_info: info({ year_explicit: true, dates: [{ month: 11, day: 6, year: 2027, weekday: "SAT" }], start_time: "22:00", end_time: "03:00" }), tz: "America/New_York" },
    { refDate: REF },
  );
  const o = r.occurrences[0];
  assertEquals(o.startUtc, "2027-11-07T02:00:00Z"); // EDT
  assertEquals(o.endUtc, "2027-11-07T08:00:00Z"); // EST
});

Deno.test("processDateInfo: no start time -> allDay placeholder at 00:00", async () => {
  const r = await processDateInfo(
    { date_info: info({ dates: [{ month: 12, day: 20, year: null, weekday: null }] }), tz: "America/Chicago" },
    { refDate: REF },
  );
  assert(r.occurrences[0].allDay);
  assertEquals(r.occurrences[0].startLocal, "2026-12-20T00:00");
  assertEquals(r.occurrences[0].endUtc, null);
});

Deno.test("processDateInfo: provided tz is preferred; invalid provided tz is ignored with a warning", async () => {
  const good = await resolveTimezone({ tz: "Europe/Berlin", state: "TX" });
  assertEquals(good.tz, "Europe/Berlin");
  assertEquals(good.source, "provided");

  const bad = await resolveTimezone({ tz: "Mars/Olympus", state: "NY", country: "US" });
  assertEquals(bad.source, "state_fallback");
  assertEquals(bad.tz, "America/New_York");
  assert(bad.warnings.some((w) => w.includes("Mars/Olympus")));
});

Deno.test("resolveTimezone: state fallback with no network; split states need review", async () => {
  const ny = await resolveTimezone({ address: "1 Main St", city: "Albany", state: "ny", country: "USA" });
  assertEquals([ny.tz, ny.source, ny.needsReview], ["America/New_York", "state_fallback", false]);

  const full = await resolveTimezone({ state: "California", country: "United States" });
  assertEquals(full.tz, "America/Los_Angeles");

  const tx = await resolveTimezone({ state: "TX" });
  assertEquals([tx.tz, tx.source, tx.needsReview], ["America/Chicago", "state_fallback", true]);

  // End-to-end through processDateInfo
  const r = await processDateInfo(
    { date_info: info({ dates: [{ month: 12, day: 11, year: null, weekday: "FRI" }], start_time: "22:00" }), state: "TX", country: "US" },
    { refDate: REF },
  );
  assertEquals(r.tzSource, "state_fallback");
  assertEquals(r.occurrences[0].startUtc, "2026-12-12T04:00:00Z");
  assertEquals(r.occurrences[0].needsReview, true);

  assertEquals(stateToTimezone("AZ")?.tz, "America/Phoenix");
  assertEquals(stateToTimezone("ON", "Canada"), null);
});

Deno.test("resolveTimezone: default tz when nothing else works", async () => {
  const d = await resolveTimezone({ city: "Paris", country: "France" }, { defaultTz: "America/Detroit" });
  assertEquals([d.tz, d.source, d.needsReview], ["America/Detroit", "default", true]);
  const u = await resolveTimezone({}, { defaultTz: "Not/AZone" });
  assertEquals(u.tz, "UTC");
});

Deno.test("resolveTimezone: mock geocoder + cache (no live calls)", async () => {
  const calls: string[] = [];
  const geocoder: Geocoder = {
    geocode(q) {
      calls.push(q);
      return Promise.resolve(AUSTIN);
    },
  };
  const store = new Map<string, TzCacheEntry>();
  const cache: TzCache = {
    get: (k) => Promise.resolve(store.get(k)),
    set: (k, v) => {
      store.set(k, v);
      return Promise.resolve();
    },
  };
  const input = { address: "1100 S Lamar Blvd", city: "Austin", state: "TX", country: "US" };
  const a = await resolveTimezone(input, { geocoder, cache });
  assertEquals([a.tz, a.source, a.needsReview], ["America/Chicago", "geocoded", false]);
  assertEquals(calls, ["1100 S Lamar Blvd, Austin, TX, US"]);
  assertEquals(store.size, 1);

  const b = await resolveTimezone(input, { geocoder, cache }); // cache hit, no second call
  assertEquals(b.tz, "America/Chicago");
  assertEquals(calls.length, 1);
});

Deno.test("resolveTimezone: geocoder errors / misses fall through to state fallback; city-level retry", async () => {
  const boom: Geocoder = { geocode: () => Promise.reject(new Error("network down")) };
  const r1 = await resolveTimezone({ address: "x", city: "Boise", state: "ID" }, { geocoder: boom });
  assertEquals(r1.source, "state_fallback");
  assert(r1.warnings.some((w) => w.includes("network down")));

  const queries: string[] = [];
  const cityOnly: Geocoder = {
    geocode(q) {
      queries.push(q);
      return Promise.resolve(q.startsWith("12 Nowhere") ? null : { lat: 40.7128, lng: -74.006 });
    },
  };
  const r2 = await resolveTimezone({ address: "12 Nowhere Rd", city: "New York", state: "NY" }, { geocoder: cityOnly });
  assertEquals(r2.tz, "America/New_York");
  assertEquals(r2.source, "geocoded");
  assertEquals(queries.length, 2);
  assert(r2.warnings.some((w) => w.includes("city-level")));
});

Deno.test("resolveTimezone: lat/lng supplied resolves offline; split-state coordinates resolve correctly", async () => {
  const elPaso = await resolveTimezone({ lat: 31.7619, lng: -106.485, state: "TX" });
  assertEquals(elPaso.tz, "America/Denver");
  const pensacola = await resolveTimezone({ lat: 30.4213, lng: -87.2169, state: "FL" });
  assertEquals(pensacola.tz, "America/Chicago");
});

Deno.test("chainGeocoders falls through errors and misses; nominatim requires a user agent", async () => {
  const miss: Geocoder = { geocode: () => Promise.resolve(null) };
  const err: Geocoder = { geocode: () => Promise.reject(new Error("x")) };
  const ok: Geocoder = { geocode: () => Promise.resolve({ lat: 1, lng: 2 }) };
  assertEquals(await chainGeocoders(err, miss, ok).geocode("q"), { lat: 1, lng: 2 });
  assertEquals(await chainGeocoders(miss).geocode("q"), null);
  await assertRejects(() => chainGeocoders(err).geocode("q"));
  try {
    nominatimGeocoder({ userAgent: "" });
    throw new Error("should throw");
  } catch (e) {
    assert((e as Error).message.includes("userAgent"));
  }
});

Deno.test("nominatimGeocoder sends User-Agent and parses result (mock fetch)", async () => {
  let seenUA = "", seenUrl = "";
  const fakeFetch = ((url: string, init: RequestInit) => {
    seenUrl = String(url);
    seenUA = (init.headers as Record<string, string>)["User-Agent"];
    return Promise.resolve(new Response(JSON.stringify([{ lat: "30.27", lon: "-97.74" }]), { status: 200 }));
  }) as unknown as typeof fetch;
  const g = nominatimGeocoder({ userAgent: "HighEnergyEvents/1.0 (test@example.com)", fetch: fakeFetch });
  assertEquals(await g.geocode("Austin, TX"), { lat: 30.27, lng: -97.74 });
  assertEquals(seenUA, "HighEnergyEvents/1.0 (test@example.com)");
  assert(seenUrl.includes("format=jsonv2"));
});

Deno.test("processDateInfo: bad model data never throws", async () => {
  const none = await processDateInfo({ date_info: null }, { refDate: REF });
  assertEquals(none.occurrences, []);
  assert(none.needsReview);
  const junk = await processDateInfo(
    { date_info: info({ dates: [{ month: 2, day: 30, year: null, weekday: null }, { month: 13, day: 1, year: null, weekday: null }] }) },
    { refDate: REF },
  );
  assertEquals(junk.occurrences, []);
  const recurring = await processDateInfo({ date_info: info({ recurring: "every Friday" }) }, { refDate: REF });
  assertEquals(recurring.recurring, "every Friday");
  assertEquals(recurring.occurrences, []);
});

Deno.test("inferYear: Afro Plus style flyer (printed THU, no year) lands on the first Thursday of that year only", () => {
  const ref = new Date("2026-06-20T12:00:00Z");
  // Thu Jul 2 2026 (first Thursday). A fixed day-of-month rolled by months would drift off Thursday; the printed weekday fixes the year.
  const r = inferYear(7, 2, "THU", ref);
  assertEquals([r.year, r.method, r.weekdayMatched], [2026, "weekday", true]);
  // Aug 2 2026 is a Sunday, Aug 2 2027 a Monday: a printed THU matches neither year, so it is reported (needs review), never silently trusted.
  const bad = inferYear(8, 2, "THU", ref);
  assertEquals(bad.weekdayMatched, false);
});

Deno.test("detroitTodayRef: the Detroit calendar day, not the UTC day", () => {
  // 11:30 PM Dec 4 in Detroit is already Dec 5 in UTC
  assertEquals(detroitTodayRef(new Date("2026-12-05T04:30:00Z")).toISOString().slice(0, 10), "2026-12-04");
  assertEquals(detroitTodayRef(new Date("2026-12-05T05:30:00Z")).toISOString().slice(0, 10), "2026-12-05");
});


// ---------------- several printed dates: one event from the earliest to the latest date ----------------
// The funeral program that mixed Sunday's date with Monday's time: viewing Sun Dec 6 4-7 PM, family hour + service Mon Dec 7.
const FUNERAL_REF = new Date("2026-12-05T12:00:00Z"); // Sat Dec 5, 7 AM Detroit
const funeralDates = [ // printed order: Monday first, as on the flyer
  { month: 12, day: 7, year: null, weekday: "Monday", start_time: "11:00", end_time: null, label: "Service" },
  { month: 12, day: 7, year: null, weekday: "Monday", start_time: "10:00", end_time: null, label: "Family Hour" },
  { month: 12, day: 6, year: null, weekday: "Sunday", start_time: "16:00", end_time: "19:00", label: "Viewing" },
];

Deno.test("multi-date: earliest date is the event's date with ITS OWN time; end_date is the latest; the list keeps labels and times", async () => {
  const r = await processDateInfo(
    { date_info: info({ raw_date_text: "Monday, December 7th | Sunday, December 6th", dates: funeralDates, start_time: "11:00", end_time: null }), tz: "America/Detroit" },
    { refDate: FUNERAL_REF },
  );
  assertEquals(r.occurrences.map((o) => `${o.localDate} ${o.startLocal.slice(11)}`), ["2026-12-06 16:00", "2026-12-07 10:00", "2026-12-07 11:00"]);
  assertEquals(r.occurrences[0].localDate, "2026-12-06");
  assertEquals(r.occurrences[0].startLocal, "2026-12-06T16:00"); // NOT 11:00 (that was the mixed-up bug)
  assertEquals(r.occurrences[0].endLocal, "2026-12-06T19:00");
  assertEquals(r.occurrences[0].startUtc, "2026-12-06T21:00:00Z"); // 4 PM EST
  assertEquals(r.endDate, "2026-12-07");
  assertEquals(r.dateList, [
    { date: "2026-12-06", start_time: "16:00", end_time: "19:00", label: "Viewing" },
    { date: "2026-12-07", start_time: "10:00", end_time: null, label: "Family Hour" },
    { date: "2026-12-07", start_time: "11:00", end_time: null, label: "Service" },
  ]);
});

Deno.test("multi-date: a date without its own time never borrows another date's time once any date has its own", async () => {
  const r = await processDateInfo(
    { date_info: info({ dates: [
      { month: 12, day: 6, year: null, weekday: "Sunday", start_time: null, end_time: null, label: "Viewing" },
      { month: 12, day: 7, year: null, weekday: "Monday", start_time: "11:00", end_time: null, label: "Service" },
    ], start_time: "11:00" }), tz: "America/Detroit" },
    { refDate: FUNERAL_REF },
  );
  assertEquals(r.occurrences[0].allDay, true); // the Sunday part has no printed time
  assertEquals(r.dateList![0], { date: "2026-12-06", start_time: null, end_time: null, label: "Viewing" });
  assertEquals(r.dateList![1].start_time, "11:00");
});

Deno.test("multi-date: labels are only what is printed (blank stays empty, nothing invented), duplicates collapse", async () => {
  const r = await processDateInfo(
    { date_info: info({ dates: [
      { month: 12, day: 11, year: null, weekday: "FRI", start_time: "22:00", end_time: null, label: "  " },
      { month: 12, day: 12, year: null, weekday: "SAT", start_time: "22:00", end_time: null, label: null },
      { month: 12, day: 12, year: null, weekday: "SAT", start_time: "22:00", end_time: null, label: null },
    ] }), tz: "America/Detroit" },
    { refDate: REF },
  );
  assertEquals(r.dateList!.map((d) => d.label), [null, null]);
  assertEquals(r.dateList!.length, 2);
  assertEquals(r.endDate, "2026-12-12");
  assertEquals("label" in r.occurrences[0], false);
});

Deno.test("multi-date: one time printed for several dates (no per-date times) still applies to every date, as before", async () => {
  const r = await processDateInfo(
    { date_info: info({ dates: [
      { month: 12, day: 18, year: null, weekday: "FRI" }, { month: 12, day: 11, year: null, weekday: "FRI" },
    ], start_time: "22:00" }), tz: "America/Detroit" },
    { refDate: REF },
  );
  assertEquals(r.occurrences.map((o) => `${o.localDate} ${o.startLocal.slice(11)}`), ["2026-12-11 22:00", "2026-12-18 22:00"]);
  assertEquals(r.endDate, "2026-12-18");
  assert(r.warnings.some((w) => w.includes("applied to every date")));
});

Deno.test("single date and plain range: no event_dates list; a range keeps its end date, a single date has none", async () => {
  const one = await processDateInfo(
    { date_info: info({ dates: [{ month: 12, day: 11, year: null, weekday: "FRI", start_time: "22:00", end_time: "03:00", label: null }], start_time: "22:00", end_time: "03:00" }), tz: "America/Detroit" },
    { refDate: REF },
  );
  assertEquals(one.endDate, null);
  assertEquals(one.dateList, []);
  assertEquals(one.occurrences[0].startLocal, "2026-12-11T22:00");
  const range = await processDateInfo(
    { date_info: info({ is_range: true, dates: [{ month: 12, day: 11, year: null, weekday: null }, { month: 12, day: 13, year: null, weekday: null }], start_time: "20:00", end_time: "02:00" }), tz: "America/Detroit" },
    { refDate: REF },
  );
  assertEquals(range.endDate, "2026-12-13"); // the printed last date, not the morning after
  assertEquals(range.dateList, []);
  assertEquals(range.occurrences[0].localDate, "2026-12-11");
});

// ---- "December 13 and every Sunday": a printed first date next to a repeat phrase (Dec 13 2026 is a Sunday) ----
// The 4:03 AM Dec 11 flyer: the model read the whole line as a recurring pattern and returned dates: [], so event_date came back "" and Publish was blocked.
Deno.test("repro: dates [] + recurring 'December 13 and every Sunday' now gives Dec 13 2026 as the first date, recurrence kept as text", async () => {
  const r = await processDateInfo(
    { date_info: info({ raw_date_text: "DECEMBER 13 AND EVERY SUNDAY", dates: [], recurring: "December 13 and every Sunday", start_time: "21:00" }), address: "100 Main St", city: "Detroit", state: "MI" },
    { refDate: REF },
  );
  assertEquals(r.occurrences.length, 1);
  assertEquals(r.occurrences[0].localDate, "2026-12-13");
  assertEquals(r.occurrences[0].startLocal.slice(11, 16), "21:00");
  assertEquals(r.dateFromText, true);
  assertEquals(r.needsReview, true);
  assertEquals(r.recurring, "December 13 and every Sunday");
  assertEquals(r.endDate ?? null, null); // one event, not weekly copies
  assertEquals(r.dateList ?? [], []);
  assert(r.warnings.some((w) => w.includes("read from the printed text")));
});

Deno.test("fallback: the date is taken from raw_date_text when the recurrence has none, and from the recurrence when raw text is empty", async () => {
  const a = await processDateInfo({ date_info: info({ raw_date_text: "SUN DEC 13", dates: [], recurring: "every Sunday" }) }, { refDate: REF });
  assertEquals(a.occurrences[0].localDate, "2026-12-13");
  assertEquals(a.occurrences[0].yearMethod, "weekday");
  const b = await processDateInfo({ date_info: info({ raw_date_text: null, dates: [], recurring: "Dec 13th & every Sunday after" }) }, { refDate: REF });
  assertEquals(b.occurrences[0].localDate, "2026-12-13");
});

Deno.test("fallback: next occurrence in Detroit time (a printed Jan date rolls into next year; a printed year is kept)", async () => {
  const jan = await processDateInfo({ date_info: info({ dates: [], recurring: "January 3 and every Sunday" }) }, { refDate: REF });
  assertEquals(jan.occurrences[0].localDate, "2027-01-03");
  const yr = await processDateInfo({ date_info: info({ dates: [], recurring: "Dec 13, 2026 and every Sunday" }) }, { refDate: REF });
  assertEquals(yr.occurrences[0].localDate, "2026-12-13");
  assertEquals(yr.occurrences[0].yearMethod, "explicit");
});

Deno.test("fallback does NOT invent a date for a pure pattern or when the model already listed dates", async () => {
  for (const rec of ["every Friday", "Fridays", "first Saturday of the month", "every 1st Friday", "every other Sunday in December", "Thursdays from 9PM", "$5 before 10:30"]) {
    const r = await processDateInfo({ date_info: info({ raw_date_text: rec, dates: [], recurring: rec }) }, { refDate: REF });
    assertEquals(r.occurrences, [], rec);
    assertEquals(r.dateFromText, undefined, rec);
    assert(r.warnings.includes("Only a recurring pattern was found; no concrete dates."), rec);
  }
  // model gave a date: its date wins, the fallback never runs
  const kept = await processDateInfo(
    { date_info: info({ dates: [{ month: 12, day: 20, year: null, weekday: "SUN" }], raw_date_text: "Dec 13 and every Sunday", recurring: "and every Sunday" }) },
    { refDate: REF },
  );
  assertEquals(kept.occurrences.map((o) => o.localDate), ["2026-12-20"]);
  assertEquals(kept.dateFromText, undefined);
});

Deno.test("firstDateInText: the shapes a flyer prints", () => {
  const ymdOf = (t: string) => { const d = firstDateInText(t); return d && `${d.month}/${d.day}/${d.year ?? ""}/${d.weekday ?? ""}`; };
  assertEquals(ymdOf("December 13 and every Sunday"), "12/13//");
  assertEquals(ymdOf("DEC 13TH"), "12/13//");
  assertEquals(ymdOf("Dec. 13"), "12/13//");
  assertEquals(ymdOf("Sunday, December 13th, 2026"), "12/13/2026/Sunday");
  assertEquals(ymdOf("13 December"), "12/13//");
  assertEquals(ymdOf("13th of Dec every Sunday"), "12/13//");
  assertEquals(ymdOf("12/13 + every Sunday"), "12/13//");
  assertEquals(ymdOf("13/12 every Sunday"), "12/13//", "a first number above 12 is the day");
  assertEquals(ymdOf("Every Sunday starting 12.13"), "12/13//");
  assertEquals(ymdOf("Fridays | Nov 6 | Nov 13"), "11/6//", "the first printed date");
  assertEquals(ymdOf("Feb 29"), "2/29//");
  assertEquals(firstDateInText("Feb 30"), null);
  assertEquals(firstDateInText("every Sunday"), null);
  assertEquals(firstDateInText("Sundays in December"), null);
  assertEquals(firstDateInText("May the 4th"), null);
  assertEquals(firstDateInText("doors 10:30, $5.00 before 11"), null);
  assertEquals(firstDateInText("Dec 2026"), null);
  assertEquals(firstDateInText(null), null);
  assertEquals(firstDateInText(""), null);
});
