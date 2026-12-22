-- Excluir: o grupo some para todos e pode voltar em até 30 dias. Arquivar: some só da lista de quem arquivou.
ALTER TABLE groups ADD COLUMN deleted_at timestamptz;
ALTER TABLE groups ADD COLUMN deleted_by text REFERENCES users(id);
ALTER TABLE members ADD COLUMN archived boolean NOT NULL DEFAULT false;
