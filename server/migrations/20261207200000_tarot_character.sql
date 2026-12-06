-- 타로: the one picture of the deck's character (src/tarot.rs), which an administrator puts up and every card is drawn
-- from. One row at most.
CREATE TABLE tarot_character (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  image_url text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
