-- A Manitinha de olho nas campanhas da empresa interna. Só acrescenta.
-- Limites em centavos: avisa e pausa quando a campanha gasta isso sem trazer nenhuma conversa.
CREATE TABLE IF NOT EXISTS hub_ad_vigia (
  account_id INTEGER PRIMARY KEY REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  ligada INTEGER NOT NULL DEFAULT 1,
  pausar INTEGER NOT NULL DEFAULT 1,
  aviso_centavos INTEGER NOT NULL DEFAULT 2000,
  pausa_centavos INTEGER NOT NULL DEFAULT 4000,
  rodou_em TEXT
);

-- O que ela tem para contar. A chave impede de repetir; quem manda no WhatsApp é o CRM, que preenche enviado_em.
CREATE TABLE IF NOT EXISTS hub_ad_avisos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  campanha_id TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,
  chave TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  dados TEXT NOT NULL DEFAULT '{}',
  situacao TEXT NOT NULL DEFAULT 'pronto' CHECK (situacao IN ('fazendo', 'pronto')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  enviado_em TEXT,
  UNIQUE (account_id, chave)
);
CREATE INDEX IF NOT EXISTS idx_hub_ad_avisos ON hub_ad_avisos (enviado_em, criado_em);
