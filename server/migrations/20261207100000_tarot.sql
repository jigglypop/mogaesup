-- 타로 (src/tarot.rs). The deck's seventy-eight cards are the server's own list; a row here is a card's picture, drawn
-- from a guardian dog's portrait by a paid image model when an operator asks, or the try at one under way.
CREATE TABLE tarot_cards (
  id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('pending', 'ready', 'failed')),
  -- The picture last drawn: kept while another is being drawn, and when a later try fails.
  image_url text,
  failure text,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A member's draw and what a paid model read in it: the question, the cards in the order they were turned
-- (`[{"id": "major-00", "reversed": false}]`), and the reading once it is written.
CREATE TABLE tarot_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question text NOT NULL CHECK (char_length(question) <= 200),
  spread text NOT NULL CHECK (spread IN ('one', 'three')),
  cards jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'ready', 'failed')),
  reading jsonb,
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX tarot_readings_user ON tarot_readings (user_id, created_at DESC);
CREATE INDEX tarot_readings_month ON tarot_readings (created_at);
