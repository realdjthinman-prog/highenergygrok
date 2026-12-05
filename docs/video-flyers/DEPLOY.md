# Video and animated flyers: deploy steps (dashboard only, no Supabase CLI)

What it does: Create Event accepts a short video (MP4, MOV, WEBM) or an animated GIF / WebP as well as a picture. Limits: **50 MB and 60 seconds** for videos
(constants in `src/lib/flyerMedia.js`). The browser grabs a poster (about 1 s in) and 4 to 6 frames, sends the frames to `analyse-flyer` (Grok reads images, not
video), and uploads the original plus the poster to the `flyers` bucket. Cards, the swiper and the full-screen viewer play the video muted on a loop; link previews
use the poster.

Data: `events.flyer_url` stays a still image (for a video it is the poster, so everything that already reads it keeps working);
`events.flyer_media_type` = `image` | `gif` | `video`; `events.flyer_media_url` = the original video / GIF.

Run in this order. Nothing here changes existing events.

1. **SQL**: open `supabase/deploy/flyer_media_paste.sql` on GitHub, press "Copy raw file", paste it in Supabase, SQL Editor, Run. It (a) widens the `flyers` bucket so it accepts
   video and files up to 50 MB (it only widens, never narrows), (b) adds the two columns and `set_event_flyer_media()`, (c) prints a check. You should see five NOTICE lines that
   all end in `OK`. Safe to run twice. If the bucket line says `NO (see step 1 / project upload limit)`: Supabase Dashboard, Storage, Settings, "Upload file size limit"
   must be at least 50 MB (it is 50 MB by default; the free plan cannot go higher).
2. **Edge function**: Supabase, Edge Functions, `analyse-flyer`, Code. Replace everything with the contents of `supabase/deploy/analyse-flyer.single-file.ts` and Deploy.
   One image requests behave exactly as before; the function now also accepts `images: [...]` (up to 8 frames).
3. **App**: merge and let Vercel deploy. Do this after steps 1 and 2: until the SQL has run, a video upload still publishes (the poster is the flyer) but the video itself is not attached.

Try it: Create Event, pick a short MP4. You should see "Reading your video…", then the review screen. A clip with no readable event text lands on the manual form with a notice.

Browser notes: MP4 (H.264) works everywhere. MOV works in Safari / iOS and in Chrome / Edge when it is H.264; an HEVC MOV on Chrome / Firefox gets a clear
"this browser cannot play that video, try MP4" message and the user can still enter the details by hand. GIF / animated WebP frames use `ImageDecoder` (Chrome, Edge,
Safari 17.4+); where it is missing only the first frame is read.
