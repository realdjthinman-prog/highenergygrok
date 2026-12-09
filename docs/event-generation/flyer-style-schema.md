# flyer_styles.style (schema version 1)

One JSON object per flyer, stored in `public.flyer_styles.style`. Every key is always present (Grok strict structured output); `designer` is the only nullable one.

| key | type | meaning |
|---|---|---|
| `palette` | `["#rrggbb", ...]` 1-6 | dominant colours, most dominant first (background, then accent / type colours); lower-case hex |
| `layout` | enum | `centered_portrait`, `collage_of_photos`, `text_heavy`, `split_panels`, `illustrated_scene`, `single_photo_hero`, `minimal_type`, `other` |
| `layout_notes` | string | one sentence: where title, photos and lineup sit |
| `typography` | string | short phrase, e.g. "bold condensed white caps with gold script accents" |
| `background` | enum | `solid`, `gradient`, `photo`, `illustration`, `pattern_texture`, `video_still`, `other` |
| `imagery` | string | what is pictured besides text ("cut-out DJ portraits, skyline", "none") |
| `dj_photos` | boolean | photos of DJs / performers / hosts are shown |
| `text_density` | enum | `low`, `medium`, `high` |
| `themes` | `[string]` 0-5 | lower-case vibe tags: "old school r&b", "white party", "day party", "grown and sexy" ... |
| `mood` | string | 2-4 words |
| `designer` | string or null | "flyer by" credit exactly as printed; null when none is credited |
| `summary` | string | one plain sentence about palette, layout and vibe |

Table columns around it: `event_id` (pk, fk events), `schema_version`, `model`, `flyer_url` (the exact image described), `described_at`.
Normalisation (hex lower-cased and de-duplicated, enums coerced to `other`, strings trimmed) lives in `scripts/flyerStyle.mjs` (`parseStyle`).
