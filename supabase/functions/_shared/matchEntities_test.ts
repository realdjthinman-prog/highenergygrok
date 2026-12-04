import { assertEquals } from "jsr:@std/assert@1";
import { flyerPeople, flyerVenue } from "./matchEntities.ts";

Deno.test("flyerPeople: billing order, trims, skips blanks and sponsors, accepts {name,type}", () => {
  assertEquals(
    flyerPeople({
      entertainers: [" DJ Kay ", { name: "Ace", type: "MC" }, "", null],
      hosts: ["Hosty"],
      promoters: ["Crew"],
      sponsors: ["Hennessy"],
    }),
    [
      { name: "DJ Kay", role: "entertainer" },
      { name: "Ace", role: "entertainer", type: "MC" },
      { name: "Hosty", role: "host" },
      { name: "Crew", role: "promoter" },
    ],
  );
  assertEquals(flyerPeople({}), []);
});

Deno.test("flyerVenue: null when neither name nor address", () => {
  assertEquals(flyerVenue({ city: "Detroit" }), null);
  assertEquals(flyerVenue({ venue: "Club Caribbean", address: "15331 Fenkell Ave", city: "Detroit", state: "MI" }),
    { name: "Club Caribbean", address: "15331 Fenkell Ave", city: "Detroit", state: "MI" });
});
