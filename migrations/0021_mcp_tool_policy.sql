-- Politica de execucao por acao do assistente.
--
-- Por padrao tudo para na fila e espera o dono aprovar. Quando ele autoriza
-- previamente uma acao, ela passa a ser executada na hora -- continua
-- registrada em mcp_actions e em mcp_audit, so nao espera o clique.

CREATE TABLE IF NOT EXISTS mcp_tool_policy (
  tool TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'aprovacao'
    CHECK (mode IN ('aprovacao', 'automatico')),
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Quem foi executado sem passar pela fila fica marcado, para a trilha nao
-- confundir "o dono aprovou" com "o dono tinha autorizado antes".
ALTER TABLE mcp_actions ADD COLUMN auto_executed INTEGER NOT NULL DEFAULT 0
  CHECK (auto_executed IN (0, 1));
