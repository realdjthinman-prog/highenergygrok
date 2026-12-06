import { assertEquals } from "jsr:@std/assert@1";
import { printedTiers } from "./flyerResponse.ts";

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
