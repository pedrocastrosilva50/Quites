-- Quites: esquema inicial. Valores em centavos inteiros. Datas de despesa em texto ISO (AAAA-MM-DD).
CREATE TABLE users (
  id text PRIMARY KEY, name text NOT NULL, code_hash text UNIQUE, code_at timestamptz,
  pix_enc text, reminders boolean NOT NULL DEFAULT true, is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), token_hash text NOT NULL UNIQUE,
  device text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
CREATE TABLE rate_limits (key text PRIMARY KEY, count integer NOT NULL, resets_at timestamptz NOT NULL);

CREATE TABLE groups (
  id text PRIMARY KEY, name text NOT NULL, type text NOT NULL, start_date text, end_date text,
  status text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrando','quitado')),
  features jsonb NOT NULL DEFAULT '[]', rev integer NOT NULL DEFAULT 1, is_demo boolean NOT NULL DEFAULT false,
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE members (
  group_id text NOT NULL REFERENCES groups(id), user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL DEFAULT 'membro' CHECK (role IN ('admin','membro')), active boolean NOT NULL DEFAULT true,
  can_add boolean NOT NULL DEFAULT true, can_edit_own boolean NOT NULL DEFAULT true,
  pos integer NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(), left_at timestamptz,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX members_user ON members(user_id);
CREATE TABLE invites (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), token text NOT NULL UNIQUE,
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, revoked_at timestamptz, uses integer NOT NULL DEFAULT 0
);
CREATE TABLE categories (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), slug text NOT NULL, name text NOT NULL,
  active boolean NOT NULL DEFAULT true, pos integer NOT NULL, UNIQUE (group_id, slug)
);
CREATE TABLE subgroups (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), name text NOT NULL,
  member_ids jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE attachments (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), owner_id text NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('nota','comprovante')), mime text NOT NULL, size integer NOT NULL, sha256 text NOT NULL,
  bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_group ON attachments(group_id);

CREATE TABLE expenses (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), client_id text NOT NULL,
  kind text NOT NULL DEFAULT 'despesa' CHECK (kind IN ('despesa','reembolso')),
  payer_id text NOT NULL REFERENCES users(id), created_by text NOT NULL REFERENCES users(id),
  description text NOT NULL, cents integer NOT NULL CHECK (cents > 0), date text NOT NULL,
  category_id text NOT NULL REFERENCES categories(id), split jsonb NOT NULL,
  attachment_id text REFERENCES attachments(id), source jsonb,
  status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada')), version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, created_by, client_id)
);
CREATE INDEX expenses_group ON expenses(group_id, date);
CREATE TABLE expense_shares (
  expense_id text NOT NULL REFERENCES expenses(id), user_id text NOT NULL REFERENCES users(id),
  cents integer NOT NULL CHECK (cents > 0), PRIMARY KEY (expense_id, user_id)
);

-- Livro de obrigações: só recebe inserções. Dívida de A com B = soma das linhas (debtor A, creditor B).
CREATE TABLE ledger (
  id bigserial PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id),
  debtor text NOT NULL REFERENCES users(id), creditor text NOT NULL REFERENCES users(id),
  cents integer NOT NULL, kind text NOT NULL CHECK (kind IN ('cota','ajuste','cancelamento','reembolso','pagamento','abatimento','devolucao')),
  expense_id text REFERENCES expenses(id), ref_id text, note text NOT NULL DEFAULT '', actor text NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), CHECK (debtor <> creditor)
);
CREATE INDEX ledger_pair ON ledger(group_id, debtor, creditor);
CREATE INDEX ledger_expense ON ledger(expense_id);
CREATE FUNCTION ledger_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('quites.limpeza_demo', true) = 'sim' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'o livro de obrigacoes so aceita novas linhas';
END $$;
CREATE TRIGGER ledger_imutavel BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_imutavel();

CREATE TABLE payments (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), client_id text NOT NULL,
  debtor text NOT NULL REFERENCES users(id), creditor text NOT NULL REFERENCES users(id), cents integer NOT NULL CHECK (cents > 0),
  status text NOT NULL CHECK (status IN ('aguardando','confirmado','recusado','cancelado')),
  proof_id text REFERENCES attachments(id), note text NOT NULL DEFAULT '', reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz, UNIQUE (group_id, debtor, client_id)
);
CREATE INDEX payments_group ON payments(group_id);

CREATE TABLE proposals (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), a text NOT NULL REFERENCES users(id), b text NOT NULL REFERENCES users(id),
  owed_ab integer NOT NULL, owed_ba integer NOT NULL, cents integer NOT NULL CHECK (cents > 0),
  status text NOT NULL CHECK (status IN ('aberta','aplicada','recusada','cancelada','invalidada')), reason text NOT NULL DEFAULT '',
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz
);
CREATE UNIQUE INDEX proposals_open ON proposals(group_id, least(a,b), greatest(a,b)) WHERE status = 'aberta';
CREATE TABLE proposal_approvals (
  proposal_id text NOT NULL REFERENCES proposals(id), user_id text NOT NULL REFERENCES users(id),
  at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (proposal_id, user_id)
);

CREATE TABLE budget_lines (
  group_id text NOT NULL REFERENCES groups(id), category_id text NOT NULL REFERENCES categories(id), cents integer NOT NULL CHECK (cents >= 0),
  PRIMARY KEY (group_id, category_id)
);
CREATE TABLE shopping_items (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), name text NOT NULL, qty text NOT NULL DEFAULT '1',
  owner_id text REFERENCES users(id), category_id text REFERENCES categories(id), est_cents integer, expense_id text REFERENCES expenses(id),
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE checklist_items (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), text text NOT NULL, owner_id text REFERENCES users(id),
  done_by text REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE plans (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), kind text NOT NULL CHECK (kind IN ('carro','estadia')),
  name text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
-- Impede converter duas vezes a mesma previsão (carro, estadia) em despesa. Lista de compras usa expense_id.
CREATE TABLE conversions (source_key text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), expense_id text NOT NULL REFERENCES expenses(id));
CREATE TABLE estimates (
  id text PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), version integer NOT NULL, data jsonb NOT NULL, summary jsonb NOT NULL,
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (group_id, version)
);
CREATE TABLE assistant_messages (
  id bigserial PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), user_id text NOT NULL REFERENCES users(id),
  role text NOT NULL, content text NOT NULL, meta jsonb, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit (
  id bigserial PRIMARY KEY, group_id text NOT NULL REFERENCES groups(id), actor text NOT NULL REFERENCES users(id),
  action text NOT NULL, entity text NOT NULL, entity_id text NOT NULL, before jsonb, after jsonb, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_group ON audit(group_id, id);
CREATE TABLE notifications (
  id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), group_id text REFERENCES groups(id), type text NOT NULL,
  title text NOT NULL, body text NOT NULL, link text NOT NULL, dedupe text NOT NULL, pair text, read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, dedupe)
);
CREATE TABLE push_subs (endpoint text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), p256dh text NOT NULL, auth text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE settings (key text PRIMARY KEY, value text NOT NULL);
