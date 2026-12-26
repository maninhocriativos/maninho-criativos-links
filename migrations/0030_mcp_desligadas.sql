-- Permissoes que o dono desligou para o assistente (acoes e leituras).
-- Fica em tabela propria porque o CHECK de mcp_tool_policy so aceita dois modos.
-- Sem linha aqui, a permissao esta ligada.

CREATE TABLE IF NOT EXISTS mcp_tool_blocked (
  tool TEXT PRIMARY KEY,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
