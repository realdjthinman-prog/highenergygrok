import { assert, assertEquals } from "jsr:@std/assert@1";
import { buildRoster, nameMatch, namesAlign, peopleFromFlyer, resolveEntities, rosterLookup, rosterScores } from "./organizerMarks.ts";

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

Deno.test("a bogus known_match (not in the roster) is ignored; aliases with different wording stay as printed", () => {
  const rs = resolveEntities({ entities: [ent({ name: "DJ Rasko", role: "entertainer", known_match: "Somebody Else", placement: "lineup" })] }, roster);
  assertEquals(rs[0].matched_name, null);
  assertEquals(rs[0].name, "DJ Rasko");
  // "ONE TRAXTION" is an alias of a different wording — mimic the flyer, do not rewrite it
  const roster2 = buildRoster([
    { name: "High Energy Sound", aliases: ["High Energy"], primary_type: "sound_system" },
    { name: "Dj Traxtion", aliases: ["One Traxtion"], primary_type: "dj" },
  ]);
  const t = resolveEntities({ entities: [ent({ name: "ONE TRAXTION", role: "entertainer", source: "text", known_match: "Dj Traxtion", placement: "lineup" })] }, roster2);
  assertEquals(t[0].name, "ONE TRAXTION");
  assertEquals(t[0].matched_name, "Dj Traxtion");
});

Deno.test("smashed lettering and roster annotations still resolve to the canonical name", () => {
  const flyer = { entities: [
    ent({ name: "HIGHENERGYSOUND", role: "entertainer", source: "logo", confidence: 0.9, known_match: "High Energy Sound (sound_system)" }),
  ], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.entertainers, ["High Energy Sound"]);
  assertEquals(r.entity_details[0].matched_name, "High Energy Sound");
});

Deno.test("an acronym logo is not a second organizer when its initials match a full name already listed", () => {
  const flyer = { entities: [
    ent({ name: "CARIBBEAN CULTURAL & CARNIVAL ORGANIZATION", role: "organizer", source: "text", confidence: 0.95 }),
    ent({ name: "Concert of Colors", role: "organizer", source: "both", confidence: 0.9 }),
    ent({ name: "CCCO", role: "organizer", source: "logo", confidence: 0.85 }),
  ], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, roster);
  assertEquals(r.promoters, ["CARIBBEAN CULTURAL & CARNIVAL ORGANIZATION", "Concert of Colors"]);
  const org = r.entity_details.find((e) => e.name.startsWith("CARIBBEAN"));
  assertEquals(org?.source, "both");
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

Deno.test("a longer flyer wordmark is kept, is not a graphic-only match, and is NOT linked: it is flagged for review", () => {
  const rosterB = buildRoster([
    { name: "High Energy Sound", aliases: ["High Energy"], primary_type: "sound_system" },
    { name: "BUJU MENTAL", aliases: [], primary_type: "dj" },
  ]);
  const flyer = { entities: [ent({ name: "BUJU MENTAL SUPERSONIC", role: "entertainer", source: "logo", confidence: 0.95, known_match: "BUJU MENTAL", placement: "lineup" })], unresolved_marks: [] };
  const r = peopleFromFlyer(flyer, rosterB);
  assertEquals(r.entertainers, ["BUJU MENTAL SUPERSONIC"]);
  assertEquals(r.entity_details[0].matched_name, null); // containment never links
  assertEquals(r.entity_details[0].match_status, "contained");
  assertEquals(r.entity_details[0].match_candidates, ["BUJU MENTAL"]);
  assertEquals(r.entity_details[0].confidence, 0.95); // not a looks-only guess: no cap
  assertEquals(r.suggestions.entertainers, []);
  assert(r.review_notes.some((n) => n.includes("BUJU MENTAL SUPERSONIC") && n.includes("may be the same as") && n.includes("BUJU MENTAL")));
});

// ---- name identity: nothing is silently merged ----

Deno.test("nameMatch: exact vs contained (whole words only) vs unrelated", () => {
  assertEquals(nameMatch("High Energy Sound", "HIGHENERGYSOUND"), "exact");
  assertEquals(nameMatch("Beyoncé", "BEYONCE"), "exact");
  assertEquals(nameMatch("Buju Mental", "Buju Mental Supersonic"), "contained");
  assertEquals(nameMatch("Buju Mental Supersonic", "Buju Mental"), "contained");
  assertEquals(nameMatch("Smooth", "Smoothie"), null); // not a word boundary
  assertEquals(nameMatch("Smooth Operator", "Smoothie Operator"), null);
  assertEquals(nameMatch("Buju Supersonic", "Buju Mental Supersonic"), null); // words must sit side by side
  assertEquals(nameMatch("MC Smooth", "DJ Smooth"), null); // the title is part of the name
  assertEquals(nameMatch("DJ K", "DJ K Sound System"), null); // shorter side too short to trust
  assertEquals(nameMatch("", "x"), null);
  // namesAlign is exact-only now
  assert(namesAlign("Jerk X Jollof", "JerkxJollof"));
  assert(!namesAlign("Buju Mental", "Buju Mental Supersonic"));
});

Deno.test("two people with the same normalized name are not merged: the key is ambiguous and never links", () => {
  const r = buildRoster([
    { id: "a", name: "DJ Smooth", primary_type: "dj" },
    { id: "b", name: "DJ  SMOOTH", primary_type: "dj" }, // same normalized name, different person
    { id: "c", name: "High Energy Sound", primary_type: "sound_system" },
  ]);
  assertEquals(r.names.has("dj smooth"), false);
  assertEquals(r.ambiguous.get("dj smooth"), ["DJ Smooth", "DJ  SMOOTH"]);
  assertEquals(rosterLookup(r, "dj smooth"), null);
  assertEquals(rosterLookup(r, "High Energy Sound"), "High Energy Sound"); // others unaffected
  // both people still reach the prompt
  assert(r.list.includes("- DJ Smooth") && r.list.includes("- DJ  SMOOTH"));

  const out = peopleFromFlyer({ entities: [ent({ name: "DJ SMOOTH", role: "entertainer", source: "text", known_match: "DJ Smooth", placement: "lineup" })] }, r);
  assertEquals(out.entity_details[0].matched_name, null);
  assertEquals(out.entity_details[0].match_status, "ambiguous");
  assertEquals(out.entertainers, ["DJ SMOOTH"]); // what is printed is still filled in
  assert(out.review_notes.some((n) => n.includes("more than one person")));
});

Deno.test("a repeated row for the same person (same id) is not a duplicate", () => {
  const r = buildRoster([{ id: "a", name: "VDJ Wada", aliases: ["Wada"] }, { id: "a", name: "VDJ Wada", aliases: ["Wada"] }]);
  assertEquals(r.names.get("vdj wada"), "VDJ Wada");
  assertEquals(r.ambiguous.size, 0);
});

Deno.test("an alias shared by two people is ambiguous; it no longer belongs to whoever came first", () => {
  const r = buildRoster([
    { id: "a", name: "Rasko One", aliases: ["Rasko"] },
    { id: "b", name: "Rasko Two", aliases: ["Rasko", "R2"] },
    { id: "c", name: "Rasko", aliases: [] }, // somebody's alias equal to another person's real name
  ]);
  assertEquals(r.names.has("rasko"), false);
  assertEquals(r.ambiguous.get("rasko")?.length, 3);
  assertEquals(r.names.get("r2"), "Rasko Two"); // the non-shared alias still resolves
  assertEquals(rosterLookup(r, "RASKO"), null);
  const e = resolveEntities({ entities: [ent({ name: "Rasko", role: "entertainer", known_match: "Rasko", placement: "lineup" })] }, r)[0];
  assertEquals(e.matched_name, null);
  assertEquals(e.match_status, "ambiguous");
  assertEquals(e.match_candidates.length, 3);
});

Deno.test("a smashed spelling that fits two different people does not link to either", () => {
  const r = buildRoster([{ id: "a", name: "Jerk X Jollof" }, { id: "b", name: "JerkxJollof" }]);
  assertEquals(r.ambiguous.size, 0); // the normalized keys differ, so each is still its own person
  assertEquals(rosterLookup(r, "JERK X JOLLOF"), "Jerk X Jollof");
  assertEquals(rosterLookup(r, "JerkxJollof"), "JerkxJollof");
  assertEquals(rosterLookup(r, "JERKX JOLLOF"), null); // same letters as both: ambiguous
  assertEquals(resolveEntities({ entities: [ent({ name: "JERKX JOLLOF", role: "organizer", placement: "top" })] }, r)[0].matched_name, null);
});

Deno.test("a graphic-only claim on an ambiguous name is capped below auto-fill, like any looks-only match", () => {
  const r = buildRoster([{ id: "a", name: "DJ Smooth" }, { id: "b", name: "DJ  Smooth" }]);
  const e = resolveEntities({ entities: [ent({ name: "Gold crest with a flame", role: "entertainer", source: "logo", confidence: 0.95, known_match: "DJ Smooth", placement: "lineup" })] }, r)[0];
  assertEquals(e.matched_name, null);
  assertEquals(e.auto, false);
  assert(e.confidence <= 0.69);
});

Deno.test("MC Smooth and DJ Smooth are different people: each links only to itself", () => {
  const r = buildRoster([{ id: "a", name: "MC Smooth", primary_type: "mc" }, { id: "b", name: "DJ Smooth", primary_type: "dj" }]);
  assertEquals(r.ambiguous.size, 0);
  const out = peopleFromFlyer({ entities: [
    ent({ name: "DJ SMOOTH", role: "entertainer", known_match: "DJ Smooth", placement: "lineup" }),
    ent({ name: "MC Smooth", role: "entertainer", known_match: "MC Smooth", placement: "lineup" }),
  ] }, r);
  assertEquals(out.entity_details.map((e) => [e.name, e.matched_name, e.match_status]), [["DJ SMOOTH", "DJ Smooth", "exact"], ["MC Smooth", "MC Smooth", "exact"]]);
  // a model that mislabels the MC's printed name as known_match "DJ Smooth" does not merge them: the printed name wins
  const wrong = resolveEntities({ entities: [ent({ name: "MC SMOOTH", role: "entertainer", source: "text", confidence: 0.95, known_match: "DJ Smooth", placement: "lineup" })] }, r)[0];
  assertEquals([wrong.matched_name, wrong.match_status], ["MC Smooth", "exact"]);
  // and a graphic that the model says is "DJ Smooth" while its lettering reads MC Smooth is a capped looks-only claim at best
  const logo = resolveEntities({ entities: [ent({ name: "Gold shield with a flame", role: "entertainer", source: "logo", confidence: 0.95, known_match: "DJ Smooth", placement: "lineup" })] }, r)[0];
  assert(logo.confidence <= 0.69);
});

Deno.test("Buju Mental vs Buju Mental Supersonic is a review-only match (a known_match that contains or is contained)", () => {
  const r1 = buildRoster([{ id: "a", name: "Buju Mental Supersonic" }]);
  const e1 = resolveEntities({ entities: [ent({ name: "Buju Mental", role: "entertainer", source: "text", known_match: "Buju Mental Supersonic", placement: "lineup" })] }, r1)[0];
  assertEquals([e1.name, e1.matched_name, e1.match_status, e1.match_candidates], ["Buju Mental", null, "contained", ["Buju Mental Supersonic"]]);
  // a printed name is never looked up by containment, only exact, so a longer name with no known_match stays unlinked and unflagged
  const r2 = buildRoster([{ id: "a", name: "Buju Mental" }]);
  const e2 = resolveEntities({ entities: [ent({ name: "Buju Mental Supersonic", role: "entertainer", source: "logo", known_match: null, placement: "lineup" })] }, r2)[0];
  assertEquals([e2.matched_name, e2.match_status], [null, null]); // not looked up by containment at all
});

Deno.test("Smooth vs Smoothie is not a match at all", () => {
  assertEquals(nameMatch("Smooth", "Smoothie"), null);
  const r = buildRoster([{ id: "a", name: "Smoothie" }]);
  const e = resolveEntities({ entities: [ent({ name: "Smooth", role: "entertainer", placement: "lineup" })] }, r)[0];
  assertEquals([e.matched_name, e.match_status, e.match_candidates], [null, null, []]);
  const same = resolveEntities({ entities: [ent({ name: "SMOOTHIE", role: "entertainer", placement: "lineup" })] }, r)[0];
  assertEquals([same.matched_name, same.match_status], ["Smoothie", "exact"]);
});

// ---- relevance-ranked prompt list ----

const alpha = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Aaa Person ${String(i).padStart(3, "0")}` }));

Deno.test("a relevant name late in the alphabet still reaches the capped prompt; the unseen alphabetical front is cut instead", () => {
  const rows = [...alpha(60), { id: "z", name: "Zed Zeppelin Sound", primary_type: "sound_system" }];
  const now = new Date("2026-12-10T12:00:00Z");
  const scores = rosterScores(
    [{ person_id: "z", at: "2026-11-20" }, { person_id: "z", at: "2026-10-01" }, { person_id: "z", at: "2025-12-31" }],
    now,
  );
  assertEquals(scores.get("z"), 3 + 3 + 2);
  const capped = 400;
  // before: alphabetical, the Z name is cut
  const before = buildRoster(rows, capped);
  assert(!before.list.includes("Zed Zeppelin Sound"));
  // after: ranked, it is in; the cap still holds; and the lookup map still has all 61
  const after = buildRoster(rows.map((r) => ({ ...r, score: scores.get(r.id) ?? 0 })), capped);
  assert(after.list.startsWith("- Zed Zeppelin Sound (sound_system)"));
  assert(after.list.length <= capped);
  assertEquals(after.names.size, 61);
  // people with the same score keep their given order (stable)
  assert(after.list.indexOf("Aaa Person 000") < after.list.indexOf("Aaa Person 001"));
});

Deno.test("rosterScores: recent and frequent weigh more; unknown dates and missing ids are safe", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const s = rosterScores([
    { person_id: "a", at: "2026-12-25" }, // upcoming event
    { person_id: "a", at: "2026-06-01" },
    { person_id: "b", at: "2020-01-01" },
    { person_id: "b", at: "2019-01-01" },
    { person_id: "c", at: null },
    { person_id: null, at: "2026-12-01" },
  ], now);
  assertEquals(s.get("a"), 5); // upcoming 3 + 192 days ago 2
  assertEquals(s.get("b"), 2);
  assertEquals(s.get("c"), 1);
  assertEquals(s.size, 3);
});
