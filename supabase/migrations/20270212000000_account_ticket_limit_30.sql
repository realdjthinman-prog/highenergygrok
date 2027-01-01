-- Account ticket limit: 10 -> 30 per account per event (user, 2026-12-31: "No 10 tkt per account. Increase that so she can").
-- On 2026-12-31 ~11:05 PM ET production's tkt_book, tkt_guest_book and tkt_pass_claim were edited in place to 30. This migration
-- records that change in the repo and makes the two other account caps consistent: tkt_party_book (birthday packages, the same
-- "mine + n > 10" account cap) and he_pass_finalize (every pass claim ends here, and it still stopped at 10, so a pass claim by an
-- account already holding 10+ seats failed even though tkt_pass_claim allowed 30).
--
-- Each function is patched IN PLACE from its current definition (pg_get_functiondef), replacing only the cap expression and its
-- message, so newer behavior in those functions is kept. Idempotent: a function already at 30 is left alone. A function whose cap
-- text is neither a known old form nor the new form stops the migration instead of guessing.
--
-- tkt_book / tkt_guest_book have two known old forms: production's VIP-group form
--   mine + n_seats > (case when has_group then 20 else 10 end)   -> (case when has_group then 40 else 30 end)
-- and the form the repo migrations leave behind (later migrations rewrote these two without the VIP-group code)
--   mine + n > 10                                              -> mine + n > 30
-- Per-checkout checks ("1 to 10 tickets", qty > 10, package size 1..10) and the kept-pass cap of 50 are not touched.
-- Not changed: rsvp_book (legacy reservations path, "mine >= 10"), which the ticketing engine no longer uses for bookings.

do $lim$
declare
  fn regprocedure;
  def text;
  new_def text;
  spec record;
  done boolean;
begin
  for spec in
    select * from (values
      ('public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)'),
      ('public.tkt_guest_book(uuid,jsonb,text,text,text,text)'),
      ('public.tkt_pass_claim(uuid,text,text,text,boolean)'),
      ('public.tkt_party_book(uuid,uuid,text,text,text,jsonb,text,boolean)'),
      ('public.he_pass_finalize(uuid,uuid,text,uuid,uuid,boolean,boolean)')
    ) as v(sig)
  loop
    fn := to_regprocedure(spec.sig);
    if fn is null then
      raise notice 'account_ticket_limit_30: % not on this database, skipped', spec.sig;
      continue;
    end if;
    def := pg_get_functiondef(fn);
    new_def := def;
    done := false;

    if spec.sig like 'public.tkt_book(%' or spec.sig like 'public.tkt_guest_book(%' then
      if position('mine + n_seats > (case when has_group then 40 else 30 end)' in def) > 0 then
        done := true;                                   -- production form, already 30
      elsif position('if mine + n_seats > (case when has_group then 20 else 10 end) then raise exception ''conflict: Up to 10 tickets per event'';' in def) > 0 then
        new_def := replace(def,
          'if mine + n_seats > (case when has_group then 20 else 10 end) then raise exception ''conflict: Up to 10 tickets per event'';',
          'if mine + n_seats > (case when has_group then 40 else 30 end) then raise exception ''conflict: Up to 30 tickets per event'';');
        done := true;
      elsif position('if mine + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';' in def) > 0 then
        done := true;                                   -- repo form, already 30
      elsif position('if mine + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';' in def) > 0 then
        new_def := replace(def,
          'if mine + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';',
          'if mine + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';');
        done := true;
      end if;

    elsif spec.sig like 'public.tkt_pass_claim(%' then
      if position('if mine_cnt + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';' in def) > 0 then
        done := true;
      elsif position('if mine_cnt + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';' in def) > 0 then
        new_def := replace(def,
          'if mine_cnt + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';',
          'if mine_cnt + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';');
        done := true;
      end if;

    elsif spec.sig like 'public.tkt_party_book(%' then
      if position('if mine + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';' in def) > 0 then
        done := true;
      elsif position('if mine + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';' in def) > 0 then
        new_def := replace(def,
          'if mine + n > 10 then raise exception ''conflict: Up to 10 tickets per event'';',
          'if mine + n > 30 then raise exception ''conflict: Up to 30 tickets per event'';');
        done := true;
      end if;

    elsif spec.sig like 'public.he_pass_finalize(%' then
      if position('cap_mine := case when coalesce(p_kept, false) then 50 else 30 end;' in def) > 0 then
        done := true;
      elsif position('cap_mine := case when coalesce(p_kept, false) then 50 else 10 end;' in def) > 0 then
        new_def := replace(def,
          'cap_mine := case when coalesce(p_kept, false) then 50 else 10 end;',
          'cap_mine := case when coalesce(p_kept, false) then 50 else 30 end;');
        done := true;
      end if;
    end if;

    if not done then
      raise exception 'account_ticket_limit_30: % has neither a known old nor the new account cap; patch it by hand', spec.sig;
    end if;
    if new_def <> def then
      execute new_def;
    end if;
  end loop;
end $lim$;
