-- The blocks an owner stacked on the metres of their island: `[{x, z, h}]`, a cell once, `h` blocks high
-- (src/saju_terrain.rs checks them).
ALTER TABLE saju_decor ADD COLUMN blocks jsonb NOT NULL DEFAULT '[]'::jsonb;
