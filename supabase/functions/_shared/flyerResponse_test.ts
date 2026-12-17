import { assertEquals } from "jsr:@std/assert@1";
import { buildAnalyseResponse, printedTiers, withRecurrenceNote } from "./flyerResponse.ts";
import { processDateInfo } from "./dateTz.ts";

Deno.test("printedTiers: no tiers stay no tiers; nothing is invented", () => {
  assertEquals(printedTiers([]), []);
  assertEquals(printedTiers(null), []);
  assertEquals(printedTiers(undefined), []);
});
Deno.test("printedTiers: a missing price stays null (never 0 / Free) and no quantity is added", () => {
  assertEquals(printedTiers([{ name: "VIP", price: null, currency: null, notes: null }]), [{ name: "VIP", price: null, currency: null, notes: null }]);
  assertEquals(printedTiers([{ name: "GA" }]), [{ name: "GA", price: null }]);
  assertEquals(printedTiers([{ name: "Ladies Free", price: 0 }]), [{ name: "Ladies Free", price: 0 }]);
  assertEquals(printedTiers([{ name: "GA", price: 20, quantity: null }]), [{ name: "GA", price: 20 }]);
});
Deno.test("printedTiers: a quantity the flyer really printed is kept", () => {
  assertEquals(printedTiers([{ name: "Table", price: 300, quantity: 4 }]), [{ name: "Table", price: 300, quantity: 4 }]);
});
Deno.test("printedTiers: a printed price with no label keeps name '' (never invents GA / General Admission / Ticket)", () => {
  assertEquals(printedTiers([{ price: 20 }]), [{ name: "", price: 20 }]);
  assertEquals(printedTiers([{ name: null, price: 20 }]), [{ name: "", price: 20 }]);
  assertEquals(printedTiers([{ name: "  ", price: 15 }]), [{ name: "", price: 15 }]);
  assertEquals(printedTiers([{ label: "EARLY BIRD", price: 10 }]), [{ name: "EARLY BIRD", price: 10 }], "a printed label is copied onto name");
});
Deno.test("printedTiers: a printed label is kept verbatim, including GA when that is what the flyer says", () => {
  assertEquals(printedTiers([{ name: "General Admission", price: 25 }]), [{ name: "General Admission", price: 25 }]);
  assertEquals(printedTiers([{ name: "Before 11PM", price: 10 }]), [{ name: "Before 11PM", price: 10 }]);
});

Deno.test("buildAnalyseResponse: several dates -> event_date / start_time are the earliest date's own, end_date is the latest, event_dates lists every part", async () => {
  const dates = await processDateInfo({ date_info: {
    raw_date_text: "Monday, December 7th | Sunday, December 6th", is_range: false, year_explicit: false, recurring: null, start_time: "16:00", end_time: "19:00",
    dates: [
      { month: 12, day: 7, year: null, weekday: "Monday", start_time: "11:00", end_time: null, label: "Service" },
      { month: 12, day: 6, year: null, weekday: "Sunday", start_time: "16:00", end_time: "19:00", label: "Viewing" },
    ] }, tz: "America/Detroit" }, { refDate: new Date("2026-12-05T12:00:00Z") });
  const r = buildAnalyseResponse({ title: "Celebrating the life of Monica", date_info: {} }, dates);
  assertEquals([r.event_date, r.start_time, r.end_time, r.end_date], ["2026-12-06", "16:00", "19:00", "2026-12-07"]);
  assertEquals(r.event_dates, [
    { date: "2026-12-06", start_time: "16:00", end_time: "19:00", label: "Viewing" },
    { date: "2026-12-07", start_time: "11:00", end_time: null, label: "Service" },
  ]);
});

Deno.test("buildAnalyseResponse: a single date has no end_date and no event_dates (nothing changes for one-date flyers)", async () => {
  const dates = await processDateInfo({ date_info: {
    raw_date_text: "FRI DEC 11", is_range: false, year_explicit: false, recurring: null, start_time: "22:00", end_time: null,
    dates: [{ month: 12, day: 11, year: null, weekday: "FRI", start_time: "22:00", end_time: null, label: null }] }, tz: "America/Detroit" },
    { refDate: new Date("2026-12-02T12:00:00Z") });
  const r = buildAnalyseResponse({ title: "Night" }, dates);
  assertEquals([r.event_date, r.start_time, r.end_date, r.event_dates], ["2026-12-11", "22:00", "", []]);
});

Deno.test("buildAnalyseResponse: 'December 13 and every Sunday' fills event_date and keeps the repeat wording as a description line", async () => {
  const di = { raw_date_text: "DECEMBER 13 AND EVERY SUNDAY", dates: [], is_range: false, year_explicit: false, recurring: "December 13 and every Sunday", start_time: "21:00", end_time: null };
  const dates = await processDateInfo({ date_info: di, city: "Detroit", state: "MI" }, { refDate: new Date("2026-12-11T09:00:00Z") });
  const r = buildAnalyseResponse({ title: "Sunday Service", venue: "Club", description: "Island vibes", date_info: di }, dates);
  assertEquals(r.event_date, "2026-12-13");
  assertEquals(r.start_time, "21:00");
  assertEquals(r.end_date, "");
  assertEquals(r.event_dates, []);
  assertEquals(r._partial, false);
  assertEquals(r.needs_review, true);
  assertEquals(r.description, "Island vibes\nDecember 13 and every Sunday");
});

Deno.test("withRecurrenceNote: only when the date came from the text; never twice; a pure pattern adds nothing", async () => {
  const mk = (extra: object) => ({ rawDateText: null, isRange: false, recurring: "and every Sunday", tz: "America/Detroit", tzSource: "default", occurrences: [], needsReview: false, warnings: [], ...extra }) as never;
  assertEquals(withRecurrenceNote("Hi", mk({})), "Hi");
  assertEquals(withRecurrenceNote("", mk({ dateFromText: true })), "and every Sunday");
  assertEquals(withRecurrenceNote("Join us AND EVERY SUNDAY!", mk({ dateFromText: true })), "Join us AND EVERY SUNDAY!");
});

Deno.test("is_ai_flyer: passed through only when the reading answered it (an older cached read has no key)", async () => {
  const dates = await processDateInfo({ date_info: { raw_date_text: null, dates: [], is_range: false, year_explicit: false, recurring: null, start_time: null, end_time: null }, city: "Detroit", state: "MI" }, { refDate: new Date("2027-01-01T12:00:00Z") });
  assertEquals(buildAnalyseResponse({ title: "X", is_ai_flyer: true }, dates).is_ai_flyer, true);
  assertEquals(buildAnalyseResponse({ title: "X", is_ai_flyer: false }, dates).is_ai_flyer, false);
  assertEquals("is_ai_flyer" in buildAnalyseResponse({ title: "X" }, dates), false);
});
