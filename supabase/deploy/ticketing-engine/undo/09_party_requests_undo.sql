-- Undo 09_party_requests.sql: drops the three functions and the table (party requests are lost).
drop function if exists public.tkt_party_request_set(uuid, text, text);
drop function if exists public.tkt_party_requests(text);
drop function if exists public.tkt_party_request(uuid, uuid, text, text, integer, text);
drop table if exists public.party_requests;
