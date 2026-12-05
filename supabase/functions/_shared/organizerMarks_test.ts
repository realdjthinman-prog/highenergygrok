import { assert, assertEquals } from "jsr:@std/assert@1";
import { buildRoster, peopleFromFlyer, resolveEntities } from "./organizerMarks.ts";

const roster = buildRoster([
  { name: "High Energy Sound", aliases: ["High Energy", "Big Energy Sound"], primary_type: "sound_system" },
  { name: "VDJ Wada", aliases: [], primary_type: "dj" },
  { name: "Jerk X Jollof", aliases: ["JerkxJollof"], primary_type: "promoter" },
]);

const ent = (o: Record<string, unknown>) => ({ placement: "top", evidence: "", known_match: null, source: "text", confidence: 0.9, ...o });

Deno.test("Best of the Best: a lone wordmark at the top is the organizer, auto-filled from the logo", () => {
  const flyer = { entities: [
    ent({ name: "HIGH ENERGY SOUND", role: "organizer", source: "logo", confidence: 0.88, known_match: "High Energy Sound" }),
    ent({ name: "MO Designs", role: "designer", source: "logo", placement: "corner", confidence: 0.8 }),
    ent({ name: "Must Be 21", role: "other", source: "logo", placement: "corner", confidence: 0.9 }),
    ent({ name: "Club Caribbean", role: "venue", source: "text", placement: "bottom", confidence: 0.95 }),
  ], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.promoters, ["High Energy Sound"]); // logo adopts the roster spelling
  assertEquals(r.entertainers, []);
  assertEquals(r.sponsors, []);
  assertEquals(r.entity_details[0].source, "logo");
  assertEquals(r.entity_details[0].matched_name, "High Energy Sound");
  assertEquals(r.suggestions.promoters, []);
});

Deno.test("below the threshold nothing is filled in; it becomes a suggestion", () => {
  const flyer = { entities: [ent({ name: "Jerk X Jollof", role: "organizer", source: "logo", confidence: 0.55 }), ent({ name: "x", role: "entertainer", confidence: 0.2 })], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.promoters, []);
  assertEquals(r.suggestions.promoters.map((s) => s.name), ["Jerk X Jollof"]);
  assertEquals(r.suggestions.entertainers, []); // under the floor: dropped
  assert(r.review_notes[0].includes("Possible organizer"));
  // threshold is configurable
  assertEquals(peopleFromFlyer(flyer, roster, 0.5).promoters, ["Jerk X Jollof"]);
});

Deno.test("a graphic-only match to the roster is capped below the auto-fill bar", () => {
  const flyer = { entities: [ent({ name: "Gold shield with a W and wings", role: "entertainer", source: "logo", confidence: 0.95, known_match: "VDJ Wada", placement: "lineup" })], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.entertainers, []);
  assertEquals(r.suggestions.entertainers[0].name, "VDJ Wada");
  assert(r.suggestions.entertainers[0].confidence <= 0.69);
});

Deno.test("a bogus known_match (not in the roster) is ignored; printed text keeps its printed spelling", () => {
  const rs = resolveEntities({ entities: [ent({ name: "DJ Rasko", role: "entertainer", known_match: "Somebody Else", placement: "lineup" })] }, roster);
  assertEquals(rs[0].matched_name, null);
  assertEquals(rs[0].name, "DJ Rasko");
  const t = resolveEntities({ entities: [ent({ name: "HIGHENERGYSOUND", role: "entertainer", source: "text", known_match: "High Energy Sound" })] }, roster);
  assertEquals(t[0].name, "HIGHENERGYSOUND"); // text is transcribed, not rewritten
  assertEquals(t[0].matched_name, "High Energy Sound");
});

Deno.test("one brand, two roles: top logo = organizer, lineup entry = entertainer", () => {
  const flyer = { entities: [
    ent({ name: "High Energy Sound", role: "organizer", source: "logo", confidence: 0.9 }),
    ent({ name: "High Energy Sound", role: "entertainer", source: "logo", placement: "lineup", confidence: 0.85 }),
    ent({ name: "DJ Rasko", role: "entertainer", placement: "lineup" }),
  ], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.promoters, ["High Energy Sound"]);
  assertEquals(r.entertainers, ["High Energy Sound", "DJ Rasko"]);
});

Deno.test("unreadable logo in the presenter slot asks the user instead of guessing", () => {
  const flyer = { entities: [ent({ name: "Club Caribbean", role: "venue" })], unresolved_marks: [{ description: "purple crest, top center", placement: "top", likely_role: "organizer" }] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.promoters, []);
  assert(r.review_notes[0].includes("logo in the presenter spot"));
});

Deno.test("legacy model output (no entities) passes through; garbage never throws", () => {
  assertEquals(peopleFromFlyer({ promoters: ["A"], entertainers: ["B"], hosts: [], sponsors: [] }, null).promoters, ["A"]);
  const r = peopleFromFlyer({ entities: [null, { name: 5 }, { name: "@handle", role: "organizer", confidence: 1 }, { name: "Ok", role: "nonsense" }] }, null);
  assertEquals(r.promoters, []);
});

Deno.test("roster text lists names, aliases and types and respects the cap", () => {
  assert(roster.list.includes("- High Energy Sound (sound_system; also High Energy, Big Energy Sound)"));
  const big = buildRoster(Array.from({ length: 5000 }, (_, i) => ({ name: `Person ${i}` })), 1000);
  assert(big.list.length <= 1000);
  assert(big.names.size === 5000); // lookup keeps everyone even when the prompt list is capped
});
