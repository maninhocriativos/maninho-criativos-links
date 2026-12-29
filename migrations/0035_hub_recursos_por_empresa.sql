-- O que cada empresa cliente pode usar no Hub. Só acrescenta.
-- Sem linha vale o padrão do código (_recursos.js): o Direct segue como estava e os anúncios nascem desligados.
CREATE TABLE IF NOT EXISTS hub_empresa_recursos (
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  recurso TEXT NOT NULL,
  ligado INTEGER NOT NULL CHECK (ligado IN (0, 1)),
  alterado_por TEXT NOT NULL DEFAULT '',
  alterado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, recurso)
);
