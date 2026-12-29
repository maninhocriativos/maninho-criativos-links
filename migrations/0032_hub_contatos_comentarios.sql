-- Hub: foto do contato que não vence, nome e link do que a pessoa manda, e comentários do Instagram. Só acrescenta.

-- Cópia da foto de perfil no R2: o endereço da Meta vence em poucos dias.
ALTER TABLE hub_conversations ADD COLUMN foto_chave TEXT NOT NULL DEFAULT '';
-- Nome do documento, ou título da publicação compartilhada.
ALTER TABLE hub_messages ADD COLUMN midia_nome TEXT NOT NULL DEFAULT '';
-- Publicação ou story compartilhado: a Meta não deixa guardar cópia de story, então fica só o endereço.
ALTER TABLE hub_messages ADD COLUMN midia_link TEXT NOT NULL DEFAULT '';

-- Comentários dos perfis da empresa interna, lidos da Meta quando a leitura está ligada.
CREATE TABLE IF NOT EXISTS hub_comentarios (
  id TEXT PRIMARY KEY, -- id do comentário na Meta
  ig_account_id INTEGER NOT NULL REFERENCES hub_ig_accounts(id),
  publicacao_id TEXT NOT NULL,
  publicacao_link TEXT NOT NULL DEFAULT '',
  publicacao_legenda TEXT NOT NULL DEFAULT '',
  autor_id TEXT NOT NULL DEFAULT '',
  autor TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  respondido INTEGER NOT NULL DEFAULT 0, -- o próprio perfil já respondeu, por aqui ou pelo aplicativo
  comentado_em TEXT NOT NULL,
  visto_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hub_comentarios ON hub_comentarios (ig_account_id, comentado_em);
