-- Reserve /city and /cities top-level paths from being claimed as root pass short links.
-- Extends pass slug guard without modifying historical migrations.
-- Awaiting owner prod OK before applying.
COMMENT ON SCHEMA public IS 'Reserve city/cities top-level paths for SEO city landing pages (see src/lib/passSlug.js)';
