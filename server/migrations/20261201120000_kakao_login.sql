CREATE TABLE kakao_accounts (
  subject text PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE kakao_login_attempts (
  state uuid PRIMARY KEY,
  verifier_hash text NOT NULL,
  next_path text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX kakao_login_attempts_expiry ON kakao_login_attempts (expires_at);
