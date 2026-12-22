-- Link de reconexão: um administrador ajuda quem perdeu o código a voltar para a própria conta.
CREATE TABLE reconnects (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), user_id text NOT NULL REFERENCES users(id), token_hash text NOT NULL UNIQUE,
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  used_at timestamptz, revoked_at timestamptz, acked_at timestamptz
);
CREATE INDEX reconnects_user ON reconnects(user_id);
-- Nas primeiras 24 horas a sessão vinda do link só enxerga um grupo e não mexe em Pix, código nem confirmações.
ALTER TABLE sessions ADD COLUMN reconnect_id text;
ALTER TABLE sessions ADD COLUMN limited_until timestamptz;
ALTER TABLE sessions ADD COLUMN scope_group text;
ALTER TABLE users ADD COLUMN reconnect_blocked_until timestamptz;
