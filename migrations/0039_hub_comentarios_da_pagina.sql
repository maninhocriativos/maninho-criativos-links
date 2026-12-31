-- Comentários da Página do Facebook, lidos da Meta quando a leitura está ligada. Tabela própria, à parte da do Instagram. Só acrescenta.
CREATE TABLE IF NOT EXISTS hub_fb_comentarios (
  id TEXT PRIMARY KEY, -- id do comentário na Meta
  pagina_ref INTEGER NOT NULL REFERENCES hub_fb_paginas(id),
  publicacao_id TEXT NOT NULL,
  publicacao_link TEXT NOT NULL DEFAULT '',
  publicacao_legenda TEXT NOT NULL DEFAULT '',
  autor_id TEXT NOT NULL DEFAULT '',
  autor TEXT NOT NULL DEFAULT '', -- vazio quando a Meta não informa
  texto TEXT NOT NULL DEFAULT '',
  respondido INTEGER NOT NULL DEFAULT 0, -- a Página já respondeu, por aqui ou pelo Facebook
  comentado_em TEXT NOT NULL,
  visto_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hub_fb_comentarios ON hub_fb_comentarios (pagina_ref, comentado_em);
