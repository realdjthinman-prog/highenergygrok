# Door links (staff phones without an account)

**Status: applied to production (amcigukirevotwxzjlxq) on 2026-12-16 with the owner's OK; check said ok|t|t|t|t|t.**
Mirrored as supabase/migrations/20270113000000_door_links.sql (run_door_links.sh fails if the two differ). Before it was applied
the host's "Door staff" button stayed hidden and /d/<token> said the link doesn't work.

## What it does, in plain words

The host opens a **door link** for one event (or a pay link that admits entry) and has a **6-digit one-time code e-mailed**
to each staffer. On their phone the staffer opens highenergy.app/d/<link> and types the code. The phone then gets a
**door session**: a random key in an httpOnly, Secure, SameSite=Strict cookie that page scripts can't read.

- **What the database keeps:** only the sha256 of each code and session key, and a masked e-mail ("j…@g…"). It never
  keeps the code, the key or a full staff e-mail.
- **Codes:** a code works once, on one phone, for 10 minutes. 5 wrong tries burn it.
- **Lockout:** 20 wrong tries on a link within an hour pause that link for 15 minutes. A host can send at most
  10 codes an hour per link.
- **How long a phone stays signed in:** until 6 hours after the event ends (ends_at + 6 h; otherwise 10:00 the morning
  after the last night, in the event's time zone), capped at 48 h. A pay link session lasts until the link closes.
- **What a staff phone can do:** scan, check in or refuse, re-admit, undo **its own** check-in within 10 minutes, and use
  the offline guest list. It can take payment ("Collected in person") **only when the host turns that on** for the link.
  The toggle is off by default.
- **What a staff phone can see:** first name and last initial, ticket type, status (Paid / Free / Not paid yet / Inside)
  and the entry state. It never sees an e-mail, a full name, a view id, an amount or a total. The one exception is what
  an unpaid guest owes, and only while payment at the door is on.
- **Turning things off:**
  - The host can sign out one phone, or turn the whole link off. That signs out every phone and kills any codes still
    waiting in e-mails.
  - A signed-out phone wipes its saved guest list and offline queue the next time it talks to the server.
- **Scanner record:** every scan records the phone's session id as the scanner (ticket_scans.scanner_id has no foreign
  key). "Door activity" shows the host who scanned what, named by the staffer's name or masked e-mail.

## Files

| file | what |
|---|---|
| door_links.sql | 3 tables (door_links, door_codes, door_sessions; RLS on, no grants to anon / authenticated) + 15 security-definer functions, service_role only. Safe to run twice. |
| check_door_links.sql | read-only, one line: `CHECK|f|f|f|f|f` before, `ok|t|t|t|t|t` after (tables, RLS, 15 functions, functions locked, tables locked) |
| door_links_undo.sql | drops the 15 functions and the 3 tables (door sessions end; ticket_scans rows stay) |
| ../../tests/door_links_test.sql, ../../tests/run_door_links.sh | the scratch-Postgres test (codes, lockout, expiry, revoke, undo window, the staff list leaking nothing, anon / authenticated refused) |

It touches no existing table or function. It reads events, pay_links, ticket_seats, reservations and ticket_scans.

## Apply (needs the owner's OK)

1. Run check_door_links.sql. Expect `CHECK|f|f|f|f|f`.
2. Run door_links.sql.
3. Run check_door_links.sql. Expect `ok|t|t|t|t|t`.

E-mail uses the existing Resend setup (RESEND_API_KEY and RESEND_FROM, the same ones the ticket e-mails use). It needs
no new environment variable and no edge-function redeploy. If the key were missing, "Send code" would say
"E-mail is not set up on the server" and nothing would be sent.

## Undo

Run door_links_undo.sql, then check_door_links.sql. Expect `CHECK|f|f|f|f|f`.
