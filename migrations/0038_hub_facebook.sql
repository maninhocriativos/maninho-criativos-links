-- Página do Facebook e Messenger, separados do Instagram. Só acrescenta tabelas.
-- O token da Página nunca é guardado: sai na hora da chave do usuário do sistema.
CREATE TABLE IF NOT EXISTS hub_fb_paginas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id),
  ambiente TEXT NOT NULL,
  pagina_id TEXT NOT NULL,
  nome TEXT NOT NULL DEFAULT '',
  -- O @ do Instagram ligado à Página: é por ele que a Manitinha e a tela a reconhecem.
  perfil TEXT NOT NULL,
  recebendo INTEGER NOT NULL DEFAULT 0,
  ultimo_erro TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ambiente, pagina_id)
);
CREATE TABLE IF NOT EXISTS hub_fb_conversas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pagina_ref INTEGER NOT NULL REFERENCES hub_fb_paginas(id),
  participante_id TEXT NOT NULL,
  nome TEXT NOT NULL DEFAULT '',
  nome_em TEXT,
  nao_lidas INTEGER NOT NULL DEFAULT 0,
  ultima_mensagem_em TEXT,
  ultima_entrada_em TEXT,
  UNIQUE (pagina_ref, participante_id)
);
CREATE INDEX IF NOT EXISTS idx_hub_fb_conversas ON hub_fb_conversas (ultima_mensagem_em);
CREATE TABLE IF NOT EXISTS hub_fb_mensagens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversa_id INTEGER NOT NULL REFERENCES hub_fb_conversas(id),
  mid TEXT NOT NULL,
  direcao TEXT NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  texto TEXT NOT NULL DEFAULT '',
  aviso TEXT NOT NULL DEFAULT '',
  midia_tipo TEXT NOT NULL DEFAULT '' CHECK (midia_tipo IN ('', 'imagem', 'audio', 'video', 'arquivo')),
  midia_nome TEXT NOT NULL DEFAULT '',
  midia_mime TEXT NOT NULL DEFAULT '',
  midia_bytes INTEGER NOT NULL DEFAULT 0,
  midia_chave TEXT NOT NULL DEFAULT '',
  midia_origem TEXT NOT NULL DEFAULT '',
  midia_status TEXT NOT NULL DEFAULT '' CHECK (midia_status IN ('', 'pendente', 'guardada', 'falhou')),
  -- 0: enviada por nós, ainda sem a cópia que a Meta devolve.
  eco INTEGER NOT NULL DEFAULT 1,
  ocorrido_em TEXT NOT NULL,
  UNIQUE (conversa_id, mid)
);
CREATE INDEX IF NOT EXISTS idx_hub_fb_mensagens ON hub_fb_mensagens (conversa_id, id);
CREATE INDEX IF NOT EXISTS idx_hub_fb_pendentes ON hub_fb_mensagens (id) WHERE midia_status = 'pendente';
