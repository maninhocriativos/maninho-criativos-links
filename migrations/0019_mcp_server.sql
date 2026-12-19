-- Servidor MCP da Maninho Criativos.
-- Guarda o OAuth do cliente (ChatGPT), a fila de acoes que a IA propoe
-- e a trilha de auditoria. A IA nunca escreve direto: toda acao de escrita
-- vira uma linha em mcp_actions com status 'pending' ate o dono aprovar.

-- Clientes OAuth registrados dinamicamente (Dynamic Client Registration).
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Codigos de autorizacao (vida curta, PKCE S256 obrigatorio).
CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tokens de acesso e de renovacao. Guardamos so o hash.
CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  refresh_hash TEXT UNIQUE,
  client_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  refresh_expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Desafio do login do OAuth: senha confere e o codigo vai por e-mail.
CREATE TABLE IF NOT EXISTS mcp_login_challenges (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Fila de aprovacao: tudo que a IA quer fazer para no dono.
CREATE TABLE IF NOT EXISTS mcp_actions (
  id TEXT PRIMARY KEY,
  tool TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','rejected','executed','failed','expired')),
  result TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL DEFAULT '',
  decided_by TEXT,
  decided_at TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Trilha de auditoria de tudo que passou pelo MCP.
CREATE TABLE IF NOT EXISTS mcp_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Sessao da tela de aprovacoes (dominio proprio do Worker).
CREATE TABLE IF NOT EXISTS mcp_sessions (
  token_hash TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mcp_actions_status ON mcp_actions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_tokens_expires ON mcp_oauth_tokens(expires_at);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_created ON mcp_audit(created_at DESC);
