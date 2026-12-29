-- Pedidos que o CRM e o conector da Manitinha deixam para o Hub fazer no Instagram. Só acrescenta uma tabela.
-- Quem chama o Hub leva só o id, impossível de adivinhar; o que fazer está aqui, gravado por quem tem acesso ao banco.
-- 'incerto': a Meta não confirmou. Nunca se tenta de novo, para nada sair em dobro.
CREATE TABLE IF NOT EXISTS hub_pedidos (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('direct', 'fotos', 'publicar')),
  perfil TEXT NOT NULL,
  dados TEXT NOT NULL DEFAULT '{}',
  situacao TEXT NOT NULL DEFAULT 'a_fazer' CHECK (situacao IN ('a_fazer', 'fazendo', 'feito', 'erro', 'incerto')),
  resultado TEXT,
  erro TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hub_pedidos ON hub_pedidos (tipo, criado_em);
