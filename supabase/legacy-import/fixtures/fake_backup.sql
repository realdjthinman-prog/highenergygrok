-- SYNTHETIC pg_dump-style fixture for testing extract_legacy.py. Not real data.
CREATE TABLE public.artists (
    id integer NOT NULL,
    name text NOT NULL,
    type text,
    instagram text,
    bio text
);
CREATE TABLE public.venues (
    id character varying NOT NULL,
    name character varying(255) NOT NULL,
    address text NOT NULL,
    city character varying(100),
    state character varying(50),
    postal_code character varying(20),
    phone character varying(20),
    latitude numeric(10,7),
    longitude numeric(10,7),
    timezone character varying(50)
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
COPY public.venues (id, name, address, city, state, postal_code, phone, latitude, longitude, timezone) FROM stdin;
1	Club Nokia	123 Main Street, Suite 2	Atlanta	Georgia	30303	555-0100	33.7490000	-84.3880000	America/New_York
2	The Nokia	123 Main St	Atlanta	GA	\N	\N	\N	\N	\N
3	Warehouse Live	900 Elm St	Houston	TX	\N	\N	not-a-number	\N	\N
4	No Address Lounge	Address TBD	Dallas	TX	\N	\N	\N	\N	\N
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
    id character varying NOT NULL,
    title character varying(255) NOT NULL,
    description text NOT NULL,
    flyer_url character varying,
    venue character varying(255) NOT NULL,
    venue_address text,
    date timestamp without time zone NOT NULL,
    start_time character varying(10) NOT NULL,
    end_time character varying(10),
    category character varying(100),
    created_by_id character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    promoter character varying(255),
    performers text,
    venue_id character varying,
    ticket_pricing_tiers jsonb,
    is_hidden boolean DEFAULT false,
    ticketing_mode character varying(20) DEFAULT 'display'::character varying,
    scanner_pin character varying(60),
    slug text
);
COPY public.events (id, title, description, flyer_url, venue, venue_address, date, start_time, end_time, category, created_by_id, created_at, promoter, performers, venue_id, ticket_pricing_tiers, is_hidden, ticketing_mode, scanner_pin, slug) FROM stdin;
1	Spot Night	long text	/storage/flyers/a.jpg	Club Nokai	123 Main St	2026-01-01 00:00:00	9:00 PM	2:00 AM	nightlife	u1	2026-01-01 10:00:00	Big Promo Co	DJ Kay Slay, Newcomer MC & DJ Zed	1	[{"label": "GA", "price": 20}]	f	in_app	1234	spot-night-2026-01-01
2	Brunch	x	/objects/uploads/11111111-2222-3333-4444-555555555555	\N	\N	2026-01-02 00:00:00		\N	nightlife	u1	2026-01-01 10:00:00	Sunny Host	["Beyonc\\u00e9","Brand New Act"]	\N	[]	f	display	\N	brunch-2026-01-02
3	Gala	x	https://abc.kirk.replit.dev/objects/uploads/abc	Warehouse Live	\N	2001-08-23 00:00:00	TBD	\N	music	u1	2026-01-01 10:00:00	TBA	Earth, Wind & Fire	3	\N	t	display	\N	gala-2001-08-23
4	Late	x	gs://my-bucket/flyers/z.png	Totally Unknown	5 Nowhere Rd, Reno, NV	2026-01-04 00:00:00	22:00	04:00	nightlife	u1	2026-01-01 10:00:00	Mystery Promo / Other Promo	DJ Mike feat. Solo Artist	\N	[]	f	external	\N	late-2026-01-04
5	Signed	x	https://storage.googleapis.com/b/o.jpg?X-Goog-Signature=abc&X-Goog-Expires=3600	Houston Spot	\N	2026-02-02 00:00:00	21:00	\N	nightlife	u1	2026-01-01 10:00:00	\N	\N	\N	[]	f	display	\N	signed-2026-02-02
6	No flyer	x	\N	Nowhere	\N	2026-02-03 00:00:00	8:00 PM	\N	nightlife	u1	2026-01-01 10:00:00	\N	\N	\N	[]	f	display	\N	no-flyer-2026-02-03
\.
CREATE TABLE public.event_media (
    id character varying NOT NULL,
    event_id character varying NOT NULL,
    media_type text NOT NULL,
    url character varying(500) NOT NULL,
    thumbnail_url character varying(500),
    sort_order integer,
    created_at timestamp,
    category text,
    status text
);
COPY public.event_media (id, event_id, media_type, url, thumbnail_url, sort_order, created_at, category, status) FROM stdin;
m1	1	video	/objects/uploads/m1.mp4	\N	0	2026-01-02 00:00:00	live	approved
m2	1	audio	/objects/uploads/m2.mp3	\N	1	2026-01-02 00:00:00	live	pending
m3	99	video	/objects/uploads/m3.mp4	\N	0	2026-01-02 00:00:00	live	approved
\.
CREATE TABLE public.event_genres (
    id character varying NOT NULL,
    event_id character varying NOT NULL,
    genre text,
    created_at timestamp
);
COPY public.event_genres (id, event_id, genre, created_at) FROM stdin;
g1	1	afrobeats	2026-01-01 00:00:00
g2	1	dancehall	2026-01-01 00:00:00
g3	1	afrobeats	2026-01-01 00:00:00
\.
