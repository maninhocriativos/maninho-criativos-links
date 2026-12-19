-- Permite o proposito 'password-reset' nos desafios de acesso.
--
-- O login do painel deixou de pedir codigo a cada entrada: agora o codigo por
-- e-mail serve para recuperar a senha e para o primeiro acesso de quem foi
-- convidado. O CHECK antigo so aceitava 'login' e 'registration', e em SQLite
-- nao da para alterar um CHECK sem refazer a tabela.
--
-- Recriar e seguro aqui: esta tabela guarda apenas codigos temporarios, que
-- expiram em minutos. Quem estiver no meio de uma verificacao refaz o pedido.

DROP TABLE IF EXISTS admin_login_challenges;

CREATE TABLE admin_login_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  user_id INTEGER REFERENCES admin_users(id),
  purpose TEXT NOT NULL DEFAULT 'login'
    CHECK (purpose IN ('login', 'registration', 'password-reset'))
);

CREATE INDEX IF NOT EXISTS idx_admin_login_challenges_expires
  ON admin_login_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_admin_login_challenges_email
  ON admin_login_challenges(email, purpose);
