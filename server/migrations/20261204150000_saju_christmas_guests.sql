-- A passer-by hangs gifts too. Theirs are known by the browser they were hung from (the hash of a cookie it keeps),
-- so that browser sees its own gifts and takes them back, and hangs no more than a member does.
ALTER TABLE saju_christmas_gifts
    ADD COLUMN guest_key bytea CHECK (guest_key IS NULL OR octet_length(guest_key) = 32);
CREATE INDEX saju_christmas_gifts_guest ON saju_christmas_gifts(owner_id, season, guest_key) WHERE guest_key IS NOT NULL;
