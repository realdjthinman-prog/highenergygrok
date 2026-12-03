-- SYNTHETIC pg_dump-style fixture for testing extract_legacy.py. Not real data.
CREATE TABLE public.artists (
    id integer NOT NULL,
    name text NOT NULL,
    type text,
    instagram text,
    bio text
);
CREATE TABLE public.venues (
    id integer NOT NULL,
    name text,
    address text,
    city text,
    state text,
    zip text,
    lat double precision,
    lng double precision,
    timezone text
);
COPY public.artists (id, name, type, instagram, bio) FROM stdin;
1	DJ Kay Slay	DJ	@DJKaySlay	Mixtape legend
2	Kay Slay	DJ	djkayslay	\N
3	DJ Mike	DJ	@mike_a	\N
4	DJ Mike	DJ	@mike_b	\N
5	Big Promo Co	Promoter	\N	\N
6	Beyoncé	Singer	\N	line1\nline2
7	Sunny Host	Host	\N	\N
\.
COPY public.venues (id, name, address, city, state, zip, lat, lng, timezone) FROM stdin;
1	Club Nokia	123 Main Street, Suite 2	Atlanta	GA	30303	33.7490	-84.3880	America/New_York
2	The Nokia	123 Main St	Atlanta	GA	\N	\N	\N	\N
3	Warehouse Live	900 Elm St	Houston	TX	\N	not-a-number	\N	\N
4	No Address Lounge	\N	Dallas	TX	\N	\N	\N	\N
\.
CREATE TABLE public.event_artists (
    id integer,
    event_id integer,
    artist_id integer,
    role text,
    "position" integer
);
COPY public.event_artists (id, event_id, artist_id, role, "position") FROM stdin;
1	1	1	DJ	1
2	1	2	DJ	2
3	1	5	Promoter	\N
4	2	7	Host	1
5	2	6	\N	2
6	99	1	DJ	1
\.
CREATE TABLE public."flyerCorrections" (
    id integer,
    "fieldName" text,
    "originalValue" text,
    "correctedValue" text,
    "createdAt" timestamp
);
INSERT INTO public."flyerCorrections" (id, "fieldName", "originalValue", "correctedValue", "createdAt") VALUES (1, 'venue', 'Club Nokai', 'Club Nokia', '2025-01-02 03:04:05'), (2, 'title', 'It''s Friday', 'It''s Friday!', NULL);
CREATE TABLE public.events (
    id integer,
    title text,
    promoter text,
    performers text,
    description text,
    "venueId" integer
);
COPY public.events (id, title, promoter, performers, description, "venueId") FROM stdin;
1	Spot Night	Big Promo Co	DJ Kay Slay, Newcomer MC & DJ Zed	long text	1
2	Brunch	Sunny Host	["Beyoncé","Brand New Act"]	x	\N
3	Gala	TBA	Earth, Wind & Fire	x	3
4	Late	Mystery Promo / Other Promo	DJ Mike feat. Solo Artist	x	\N
\.
