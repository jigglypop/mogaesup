-- Gifts hung on a home's Christmas tree, a season (the year of that Christmas) at a time. Who hung one is kept for the
-- limit a giver has and is told to nobody; what it says is the owner's to read once it is opened, from Christmas on.
CREATE TABLE saju_christmas_gifts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    giver_id uuid REFERENCES users(id) ON DELETE SET NULL,
    season integer NOT NULL CHECK (season BETWEEN 2026 AND 9999),
    slot integer NOT NULL CHECK (slot BETWEEN 0 AND 119),
    wrap text NOT NULL CHECK (wrap IN ('box', 'sock', 'bell', 'star', 'cane', 'ball')),
    color text NOT NULL CHECK (color IN ('red', 'green', 'gold', 'blue', 'white', 'pink')),
    message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    opened_at timestamptz,
    UNIQUE (owner_id, season, slot)
);
CREATE INDEX saju_christmas_gifts_giver ON saju_christmas_gifts(owner_id, season, giver_id);
