import { assertEquals } from "jsr:@std/assert@1";
import { buildAnalyseResponse, printedTiers } from "./flyerResponse.ts";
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
