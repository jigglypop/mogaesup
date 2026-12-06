-- Linking Google to an account already signed in: the sign-in attempt it rides on (google_login_attempts.state), the
-- account that asked, and whether the Google-only account that already holds that Google identity may be removed for it.
CREATE TABLE google_link_requests (
  state uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  replace_other boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX google_link_requests_expiry ON google_link_requests (expires_at);

-- Where an owner moved their Christmas tree to, in the island's metres about its middle; no row while it stands on the
-- lawn the island keeps for it.
CREATE TABLE saju_christmas_trees (
  owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  x double precision NOT NULL CHECK (x BETWEEN -40 AND 40),
  z double precision NOT NULL CHECK (z BETWEEN -40 AND 40),
  updated_at timestamptz NOT NULL DEFAULT now()
);
