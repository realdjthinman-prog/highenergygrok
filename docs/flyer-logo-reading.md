# Flyer analysis: reading organizers and entertainers from logos

`supabase/functions/analyse-flyer` now treats logos, wordmarks and badges as printed text and classifies every name it finds.

**Go-to rule: mimic the flyer.** A brand is the organizer only when this flyer presents it as such (top slot, "presents", "hosted by", and so on), and an entertainer only when this flyer lists it in the lineup. It can be both if the flyer shows both. A lineup-only logo is never treated as the organizer just because the people list marks that brand as a promoter.

## What the model returns
`entities[]` (replaces the old `promoters/hosts/entertainers/sponsors` string arrays in the model schema):
`{ name, role, source, placement, confidence, evidence, known_match }`
- `role`: organizer | entertainer | host | sponsor | venue | designer | ticketing | other (only the first four feed form fields; the rest exist so a designer mark, age badge or venue logo is not mistaken for an organizer)
- `source`: text | logo | both
- `unresolved_marks[]`: prominent logos with no legible name (never auto-filled)

## What the function does with it (`_shared/organizerMarks.ts`)
1. Known names (`people` table: name, aliases, type) are sent to the model as a spelling/identity aid. `known_match` is trusted only if the roster really holds it; a graphic-only match is capped at 0.69.
2. Entities with confidence >= 0.7 (`ORGANIZER_AUTOFILL_MIN`) fill `promoters` / `entertainers` / `hosts` / `sponsors`, the same response fields the form already reads. Logo reads adopt the roster spelling; printed text stays as printed.
3. 0.4 to 0.7 go to `suggestions`, which the Create Event page shows as one-tap "+ Add" chips. Below 0.4 is dropped. Nothing under the bar is published automatically.
4. Only the auto-filled people go through `match_entities`, then `publish_event` writes them to `event_people` (role promoter / entertainer / host / sponsor) and `events.promoter` / `events.performers`.
5. New response fields: `entity_details`, `suggestions`, `unresolved_marks`; `warnings` gains a note when an organizer could not be read.

## Backfill (dry run only)
`supabase/tools/backfill_organizers.ts` proposes changes for existing events and never writes. See the file header for flags.
