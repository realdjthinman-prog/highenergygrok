# Legacy duplicate events: merge report

Generated 2026-12-05 from the live rows (read only). Same flyer file (exact bytes) on the same date.

- **34 groups, 69 events, 35 copies** all merge automatically.
- Decision 2026-12-05: same date = same event. Different dates would have stayed separate (none of these are). If the flyer prints no start time, the kept event has no start time either.
- Nothing is deleted. Each copy is hidden (and marked removed when the 2026-12-09 migration is in), a snapshot of its row is kept, and its old `/e/<id>` link redirects to the kept event. Undo brings every copy back exactly, including start times that were cleared.
- Rule for the keeper: the copy with the most complete information (a real title instead of a file name or id, venue, start and end time, lineup, ticket link, description, media); ties go to the oldest. Empty fields on the keeper are filled from the copies; a filled field is never overwritten. Lineups are combined (people the keeper already has are not duplicated).
- Not applied: where a copy has a much longer description or a different ticket price, the keeper's own value stays (the copy's is kept in the snapshot). These are listed as notes.

Files: `supabase/deploy/legacy_duplicate_merge.sql` (paste this one), `legacy_duplicate_merge_undo.sql`, `check_legacy_duplicate_merge.sql` (read only). `legacy_duplicate_merge_needs_check.sql` is a no-op leftover (those groups are in the main file).

## All 34 groups

- **2024-01-20 · Life of a Capricorn - Champagne Poppin Birthday Celebration** · Complex Banquet Hall · keeper `0d19629c-1935-4986-badf-a31f5a13b60c` · merged: `27fd8235-78ba-4e2e-9a81-13b006b6732a` “8cd2d9eb 213b 45de 8ff3 bec20c7eba31” · adds to the lineup: Scorpion
- **2024-03-09 · GIANTS 2.0 - Tables and Bottles Edition** · Complex Banquet Hall · keeper `12aabf4d-a7ea-4a56-ac5a-2c3b27906b9e` · merged: `6bf8f489-a917-46e3-9088-51d48aa5177b` “e7d127ba fbbc 4446 bca9 45989ed1e17a” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (245 vs 59 chars; kept the keeper's, copy kept in the snapshot)
- **2024-03-30 · Return of the Aries Takeova** · Club Caribbean · keeper `d6de6834-3bb8-4dcb-ab5d-93674b7bffb1` · merged: `28ac08f2-97f5-4648-b8c0-d7b2b1c68ac2` “da9b1390 d3a2 4005 a923 0dd59ceb902c” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (242 vs 69 chars; kept the keeper's, copy kept in the snapshot)
- **2024-04-13 · Brownin's Birthday Party** · Club Caribbean · keeper `b291c675-c5d4-4638-bde0-e62e41465810` · merged: `19933af8-cb53-499d-bc29-8faa13739c26` “93e5ba73 6aaf 491d 8c3b f0af343d9210” · nothing to add (the keeper already has everything)
  - note: ticket price differs (kept 20, copy 10)
  - note: copy has a much longer description (260 vs 86 chars; kept the keeper's, copy kept in the snapshot)
- **2024-04-27 · Women in Black** · Club Caribbean · keeper `a3471c11-8cc5-4f62-9d14-660f58704403` · merged: `6abecaa0-097f-4dd9-9ded-d092472f90a8` “Women in Black” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (185 vs 77 chars; kept the keeper's, copy kept in the snapshot)
- **2024-05-04 · Spring Bash** · Club Caribbean · keeper `c600acaf-0564-45e5-b746-97527546bd8b` · merged: `ee151300-9bb3-441e-a349-7f48a95bcf25` “photo 2024 03 30 17 29 16” · nothing to add (the keeper already has everything)
- **2024-05-25 · Afrobeats Dancehall Ride** · The Strohs Dock · keeper `fb5792af-e3f8-4668-9f2e-c598f39c90f5` · merged: `a04752e3-b088-4f8b-93dc-ad76ab147f04` “saturday” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (289 vs 132 chars; kept the keeper's, copy kept in the snapshot)
- **2024-06-22 · 90s Summer Jam Shorts Edition** · Club Caribbean · keeper `47485dc6-b7c4-411f-b726-c14a8d552b47` · merged: `9469a903-bae0-4aff-a2f4-e3841320339b` “90's Summer Jam Short Shorts Edition” · adds to the lineup: DJ WHEEZY, Toi the Bartender (promoter), MookeyBadazzz
- **2024-06-29 · Afrobeats vs Dancehall** · Kola Lounge · keeper `d9ceaaa9-839f-4921-aac9-b03a78e6fb6b` · merged: `7b36ffd7-472d-4e4f-82c2-080279b4909d` “b613a926 b13b 4a13 821c df42787f3465” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (204 vs 41 chars; kept the keeper's, copy kept in the snapshot)
- **2024-07-04 · 4th of July After-Party** · Detroit El Club · keeper `f871ad48-fa4f-4c1f-abc3-3ec1fc54b076` · merged: `3655100b-cf98-4378-8242-aac20768fe75` “4th 2” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (169 vs 16 chars; kept the keeper's, copy kept in the snapshot)
- **2024-08-03 · DANCEHALL CAAN STALL GLOW EDITION** · Club Caribbean · keeper `f19ef449-c70f-4d27-83c0-546a9b843574` · merged: `8dab3db9-f0b8-4c48-8f8e-05c30617c203` “Dancehall Caan Style Glow Edition” · adds to the lineup: DJ Fearless, GAME CHSNGERS (promoter), High Energy Sound, TokeeYo Henni (promoter), Game Chsngerz (promoter)
- **2024-09-07 · Bright Colors Day Rave After Hours Bashment** · Club Caribbean · keeper `8707d393-3e6c-48ec-94a4-67aeb721d9d7` · merged: `faeea2e7-eed3-4e8c-8dac-769e73bf9821` “4f6c5c2e 9181 4f4a 814b 24714c3c81c7” · adds to the lineup: Mixology Sound
  - note: ticket price differs (kept 20, copy 10)
  - note: copy has a much longer description (217 vs 86 chars; kept the keeper's, copy kept in the snapshot)
- **2024-12-28 · Midnight in Lagos** · Little Lagos Lounge · keeper `c61f6d58-9f9b-40e8-93d0-bfc4081e9738` · merged: `8a2d409b-6820-4c88-8492-14583888e1c0` “img 9732” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (188 vs 74 chars; kept the keeper's, copy kept in the snapshot)
- **2024-12-30 · PRE-NYE BEST OF 2024** · Club Caribbean · keeper `d47c045a-55f8-4260-a35e-309a44a9eaef` · merged: `16202d3d-7aeb-4510-82e5-8e671ac4a6d8` “Pre-NYE Best of 2024” · nothing to add (the keeper already has everything)
- **2025-01-02 · Afro Plus Dancehall - New Year Edition** · The Office · keeper `16176de1-2532-44ae-9ff8-787628809365` · merged: `3c07957b-3dd2-4f0d-a041-aa9a7d5cc31a` “26dea011 fda5 48df a789 95cf7b4d2529” · nothing to add (the keeper already has everything)
  - note: ticket price differs (kept 5, copy 10)
  - note: copy has a much longer description (274 vs 54 chars; kept the keeper's, copy kept in the snapshot)
- **2025-01-04 · Dancehall Soca** · Caribbean Chill and Grill · keeper `c823e27a-2a50-407c-9c2f-fd9f099d6c1e` · merged: `fbb61d3d-6a2c-4846-9dbc-99f1efc07c32` “dd4f9642 84d6 433e b61e 5366734183ef” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (182 vs 29 chars; kept the keeper's, copy kept in the snapshot)
- **2025-02-05 · Afro Plus Dancehall - Reggae Month Kickoff** · The Office Ultra Lounge · keeper `c8d1f68f-e116-4007-9ed1-162a4f9ae59d` · merged: `af435a84-c049-4ee4-b3d1-c2ef3f6f0d60` “b7134b4c eb4a 46c4 8bfb 4123bc66d476” · start time cleared (flyer prints none; both old times stay in the snapshot); adds to the lineup: Aggar Music
  - note: ticket price differs (kept 0, copy 10)
  - note: flyer prints no start time (only a ticket window); both copies had inferred times, so the kept event's start time is cleared
  - note: cleared inferred start time: start time: 21:00 vs 22:00
- **2025-02-15 · Black & Red - Post-Valentine's Day Affair** · Club Caribbean · keeper `1f16a682-e220-4988-a7d3-35431c59c7f3` · merged: `d8198252-d431-49dd-97a8-a43b1b7f9232` “a084e313 b743 4ba6 b7c2 7e1b22255e7c” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (331 vs 77 chars; kept the keeper's, copy kept in the snapshot)
- **2025-03-15 · Khado Birthday Celebration - Life Ova Hype** · Club Caribbean · keeper `9a7a79c4-9df9-4a33-9c3f-549033616f92` · merged: `fea1abd4-5553-46ba-8939-effb35cde475` “img 6719” · nothing to add (the keeper already has everything)
- **2025-03-29 · WorldNero Birthday Celebration - Aries Invasion** · Ken Ferguson Party Center · keeper `7abe746a-ddab-4323-a06c-7de21edd0524` · merged: `dff295ae-39d0-4eca-9c4e-4f3f970bfce6` “Aries Invasion”; `7fa5d69b-ea1c-4a12-acb2-d732d382dc9d` “ee844023 2105 4ca0 8c4f c11468ef9b3f” · nothing to add (the keeper already has everything)
- **2025-04-03 · AFRO Plus Dancehall** · The Office Ultra Lounge · keeper `b865805a-a219-4b81-8cd4-8ce9759b9fc1` · merged: `a709878e-c29e-46d3-bcf4-9843b87cd8e4` “Afro Plus Dancehall” · start time cleared (flyer prints none; both old times stay in the snapshot); adds to the lineup: DJ TUFFF
  - note: ticket price differs (kept 4, copy 5)
  - note: flyer prints no start time (only a ticket window); both copies had inferred times, so the kept event's start time is cleared
  - note: cleared inferred start time: start time: 22:00 vs 21:00
- **2025-06-21 · Good Vybz Only: Shake It To The Max** · Club Caribbean · keeper `fc9af901-5070-47a5-ad47-3b2f801668ef` · merged: `16bd2bf6-7172-432d-9204-6c90196f5309` “b8a7196b 2c0b 44ed 81c3 6a3c338da491” · nothing to add (the keeper already has everything)
- **2025-06-27 · Stress Free Fridayz** · A&C Tasty Events · keeper `bf688dff-2caa-4b48-8ff5-f2fe2f8941a8` · merged: `41596d85-97fe-4bd0-a469-85edc9119aa2` “ed1613ee a98c 44a1 b893 15ce3e10f557” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (280 vs 59 chars; kept the keeper's, copy kept in the snapshot)
- **2025-06-28 · Cancer Bash: The Reset** · 15331 Fenkell St · keeper `69be7e82-226a-4b78-9fc2-5e730c4f3e19` · merged: `73eda3e8-79e2-4ba0-8ac0-63d7e7c789e0` “1e8f7a6c b470 4ac8 ade6 035b98b6710e” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (214 vs 106 chars; kept the keeper's, copy kept in the snapshot)
  - note: venue text differs but it is the same place (same venue record / address): '15331 Fenkell St' vs 'Club Caribbean'
- **2025-07-03 · Afro Plus Dancehall** · The Office Ultra Lounge · keeper `919b1afa-373d-4deb-a696-2a2e0910e822` · merged: `61c7ba02-8dc7-4918-aa8c-2b7a33455ed4` “5339502a d09d 45c7 a90d 223a817eae8f” · nothing to add (the keeper already has everything)
  - note: ticket price differs (kept 5, copy 10)
  - note: copy has a much longer description (215 vs 47 chars; kept the keeper's, copy kept in the snapshot)
- **2025-07-04 · 4th of July @ El Club** · El Club · keeper `99ef8fa3-4881-4b50-8d0d-1f57c6a8b987` · merged: `9f664f8e-5986-4938-9051-11ddb1cd18c7` “4th” · nothing to add (the keeper already has everything)
  - note: copy has a much longer description (228 vs 21 chars; kept the keeper's, copy kept in the snapshot)
- **2025-08-07 · Afro Plus Dancehall** · The Office Ultra Lounge · keeper `1d544951-16b6-4c35-bf75-7ae094672774` · merged: `d9636c1c-0135-4eb9-af6a-8e31dddfff39` “2d748738 c057 4915 bd34 8127e91e272d 2” · start time cleared (flyer prints none; both old times stay in the snapshot); adds to the lineup: Dj JuJu
  - note: ticket price differs (kept 0, copy 7)
  - note: copy has a much longer description (191 vs 28 chars; kept the keeper's, copy kept in the snapshot)
  - note: flyer prints no start time (only a ticket window); both copies had inferred times, so the kept event's start time is cleared
  - note: cleared inferred start time: start time: 21:00 vs 19:00
- **2025-09-04 · Afro Plus Dancehall 3rd Anniversary** · The Office Ultra Lounge · keeper `dd891b5c-f49b-44d7-8c3b-cdf164892924` · merged: `dedc4008-31c4-4de1-b360-5b13cd416b78` “Afro Plus Dancehall 3rd Anniversary” · nothing to add (the keeper already has everything)
- **2025-10-11 · Bashment Party** · Lowkey · keeper `62cd16cb-d72f-4f5f-9f03-4c28b390df32` · merged: `8b9cc30a-c91d-4603-adf6-1b8f128e1f81` “img 6808” · adds to the lineup: High Energy Sound (promoter)
  - note: copy has a much longer description (141 vs 37 chars; kept the keeper's, copy kept in the snapshot)
- **2025-11-15 · GVO Good Vibes Only** · 15331 Fenkell St · keeper `a6c108ea-ea08-43ac-9545-79fb27a308c5` · merged: `c4ed04fa-e757-4669-a6cd-a65218938572` “a1105073 6b10 4358 8e22 54636ee05efb” · adds to the lineup: Deej Entertainment
  - note: venue text differs but it is the same place (same venue record / address): '15331 Fenkell St' vs 'Club Caribbean'
- **2025-12-05 · The Formal Annual Sneaker Ball** · 876 Exclusive · keeper `f37cacaa-1643-4b62-bc8b-f7a535b6ff2f` · merged: `21bee70f-f6d3-44a1-9036-f3292afd8f30` “The Formal Annual SNEAKER BALL” · adds to the lineup: Tracey & Maine Presents (promoter), Tracy & Mine Presents (promoter), 876 Exclusive (promoter), T. Pink (host)
- **2026-01-24 · New Year Swag** · 876 Exclusive Center · keeper `fdc40caf-3a30-444d-ac4c-b4940a8d1f99` · merged: `f526c9ed-70d9-413f-a31d-305f8a5c0fda` “NEW Year Swagg” · adds to the lineup: Killaface Sound (promoter), Unnamed entertainer 7f732bc5, Impressive Movements
  - note: copy has a much longer description (225 vs 67 chars; kept the keeper's, copy kept in the snapshot)
- **2026-02-07 · PRE Valentine Party** · Devon's House · keeper `bd7bdb3f-1856-43ae-b307-800f781ed6fd` · merged: `54161283-a482-48e1-8eca-1b0f546c2492` “Pre-Valentine Party” · adds to the lineup: DJ Pressure B2B DJ Dirt (sponsor), High Energy Sound, DJ King David (sponsor), Ova Rave Sound, Unnamed entertainer 253700ed, Level Up (sponsor), Studio 1 Crew, BFC (sponsor), Goldenthrone (promoter)
- **2026-06-27 · GOOD VYBZ ONLY THE OFFICIAL CANCER SZN** · 15331 Fenkell St · keeper `1864b139-eebb-4159-85bd-eafd05240b3a` · merged: `58f4369c-d1f5-467c-87be-1f05f196d282` “GOOD VYBZ ONLY THE OFFICIAL CANCER SZN” · fills empty fields: facebook_post_url, instagram_post_url
  - note: ticket link differs (kept keeper)
  - note: main page status: keeper approved, copy requested (the copy is hidden)
  - note: venue text differs but it is the same place (same venue record / address): '15331 Fenkell St' vs 'Club Caribbean'

## Start times cleared (flyer prints none)

These three Afro Plus Dancehall nights at The Office Ultra Lounge are each one event (same flyer, same date). The copies disagreed on the start time, but the flyer only prints a ticket window (“free before 10pm” / “free before 11pm”), not a start time. The kept event’s start time is cleared; both old times stay in the merge snapshot so undo can put them back.

- **2025-02-05 · Afro Plus Dancehall - Reggae Month Kickoff** · keeper `c8d1f68f-e116-4007-9ed1-162a4f9ae59d` had **9:00 PM**; copy `af435a84-c049-4ee4-b3d1-c2ef3f6f0d60` had **22:00**. Both cleared on the kept event.
- **2025-04-03 · AFRO Plus Dancehall** · keeper `b865805a-a219-4b81-8cd4-8ce9759b9fc1` had **22:00**; copy `a709878e-c29e-46d3-bcf4-9843b87cd8e4` had **9:00 PM**. Both cleared on the kept event.
- **2025-08-07 · Afro Plus Dancehall** · keeper `1d544951-16b6-4c35-bf75-7ae094672774` had **9:00 PM**; copy `d9636c1c-0135-4eb9-af6a-8e31dddfff39` had **19:00**. Both cleared on the kept event.

## Other things worth knowing

- Three groups name the same place two ways (“15331 Fenkell St” vs “Club Caribbean”: same venue record and address). They are merged; the keeper's wording stays.
- 2026-06-27 GOOD VYBZ ONLY: the copy was still “requested” (never approved) and the kept event is approved; the copy is hidden with the merge.
- 2025-03-29 WorldNero / Aries Invasion has three rows; both copies are folded into one keeper.
- Series: none of the 69 events is a series seed or a copy referenced by another event (`recurring_group_id`, `parent_legacy_id` checked), so series are unaffected.
- Not read (the public key can't see them): `flyer_history` and `removed_event_copies`. The SQL moves any row in any table with a uuid `event_id` column, including those, and a row that would duplicate one the keeper already has is dropped (and remembered for undo).
- Fingerprints: each keeper gets the flyer file hash (from the copy that has it, else the planned value), so the new one-live-event-per-file-and-day rule holds after the backfill. Paste order is flexible: before or after `backfill_flyer_fingerprints.sql`.
- If a row is edited between this plan and the paste, that group is skipped with a message (see the result table at the end of the run); run the generator again for a fresh plan.
- Date-only is a null `events.start_time` (and null `starts_at` when that column exists). The feed already compares calendar dates only; the card shows the date and no time.

## Live events whose flyer may not list a start time (read only, nothing changed)

Of the 301 live events, 203 have a start time, 12 say “TBD”, and 86 have none. I did not re-read every flyer. What I can tell cheaply:

- The 6 rows in the three Afro Plus Dancehall groups above have a start time the flyer does not print (those six times will be cleared by the merge).
- 139 of the 203 timed events are 9 PM or 10 PM (76 at 9 PM, written as `9:00 PM` or `21:00`; 63 at 10 PM, written as `10:00 PM` or `22:00`). Those are common nightlife defaults and also common real start times, so the number is not a count of invented times.
- None of the 301 rows has a time in `raw_date_text`. `starts_at` is empty whenever `start_time` is empty, so there is no hidden midnight instant on date-only rows today.
- I did not change any of these rows except the three keepers in the merge itself.

