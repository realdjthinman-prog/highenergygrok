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
