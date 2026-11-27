-- Daily care uses the Seoul calendar and belongs to the pet independently of its trained brain.
ALTER TABLE pets
    ADD COLUMN fed_on date,
    ADD COLUMN patted_on date,
    ADD COLUMN care_days integer NOT NULL DEFAULT 0 CHECK (care_days >= 0);

CREATE TABLE saju_plants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    species text NOT NULL CHECK (species IN ('sunflower', 'tomato')),
    watered_on date,
    watered_days integer NOT NULL DEFAULT 0 CHECK (watered_days BETWEEN 0 AND 7),
    harvested_on date CHECK (harvested_on IS NULL OR watered_days = 7)
);
CREATE UNIQUE INDEX saju_plants_growing ON saju_plants(owner_id) WHERE harvested_on IS NULL;
CREATE INDEX saju_plants_harvested ON saju_plants(owner_id, harvested_on DESC) WHERE harvested_on IS NOT NULL;
