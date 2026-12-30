-- Reserve /city and /cities in the database pass-link slug guard (he_pass_slug_reserved).
-- 20270202000000_reserve_city_slugs.sql only set a schema comment, so the database still allowed
-- pass links named "city" or "cities". Also reserve /refunds and /refund-policy, new top-level pages.
CREATE OR REPLACE FUNCTION public.he_pass_slug_reserved(p text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select lower(coalesce(p, '')) = any (array[
    'about','account','admin','api','app','apps','assets','auth','calendar','callback','checkout','cities','city','claim','create','dashboard','dj','door',
    'e','email','event','events','faq','favicon','fonts','genre','genres','help','home','import','index','login','logout','me','memorial',
    'my-tickets','new','p','pass','pass-stats','passes','pay','privacy','privacy-policy','profile','promoter','refund-policy','refunds','rentals','reserve','reset-password',
    'robots','rsvp','search','settings','shares','signin','signout','signup','sitemap','static','support','t','terms','terms-of-service',
    'this-weekend','ticket','tickets','unsubscribe','users','venue','venues','welcome','www','_vercel','push-sw','sw','manifest','og-default'])
$function$;
