-- Anúncios no Hub. Só acrescenta: nada do Direct muda.
-- A conexão é outra autorização (app_slug = 'anuncios'), com configuração de login própria e só leitura.
ALTER TABLE hub_meta_app ADD COLUMN config_id_anuncios TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS hub_ad_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  authorization_id INTEGER NOT NULL REFERENCES hub_authorizations(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  conta_id TEXT NOT NULL,           -- só os números, sem o "act_"
  nome TEXT NOT NULL DEFAULT '',
  moeda TEXT NOT NULL DEFAULT 'BRL',
  fuso TEXT NOT NULL DEFAULT 'America/Manaus',
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'desconectada')),
  sincronizando_em TEXT,
  sincronizado_em TEXT,
  ultimo_erro TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, ambiente, conta_id)
);

-- O anúncio e onde ele mora. Nome e situação são os da última leitura.
CREATE TABLE IF NOT EXISTS hub_ads (
  account_id INTEGER NOT NULL REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  ad_id TEXT NOT NULL,
  nome TEXT NOT NULL DEFAULT '',
  conjunto_id TEXT NOT NULL DEFAULT '',
  conjunto TEXT NOT NULL DEFAULT '',
  campanha_id TEXT NOT NULL DEFAULT '',
  campanha TEXT NOT NULL DEFAULT '',
  situacao TEXT NOT NULL DEFAULT '',
  miniatura TEXT NOT NULL DEFAULT '', -- endereço da Meta, que expira: renovado a cada leitura
  link TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (account_id, ad_id)
);

-- Um dia de um anúncio, no fuso da conta. Dinheiro em centavos.
CREATE TABLE IF NOT EXISTS hub_ad_dias (
  account_id INTEGER NOT NULL REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  gasto_centavos INTEGER NOT NULL DEFAULT 0,
  impressoes INTEGER NOT NULL DEFAULT 0,
  cliques INTEGER NOT NULL DEFAULT 0,
  cliques_link INTEGER NOT NULL DEFAULT 0,
  acoes TEXT NOT NULL DEFAULT '{}', -- {"tipo da Meta": quantidade}, como ela devolve
  PRIMARY KEY (account_id, dia, ad_id)
);

-- O mesmo dia, separado por onde o anúncio apareceu.
CREATE TABLE IF NOT EXISTS hub_ad_locais (
  account_id INTEGER NOT NULL REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  ad_id TEXT NOT NULL,
  plataforma TEXT NOT NULL,
  posicao TEXT NOT NULL,
  gasto_centavos INTEGER NOT NULL DEFAULT 0,
  impressoes INTEGER NOT NULL DEFAULT 0,
  cliques_link INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, dia, ad_id, plataforma, posicao)
);

-- Direct: a conversa que começou por um anúncio. A Meta só conta isso quando a mensagem chega.
CREATE TABLE IF NOT EXISTS hub_ad_entradas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES hub_conversations(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  mid TEXT NOT NULL,
  ad_id TEXT NOT NULL DEFAULT '',
  titulo TEXT NOT NULL DEFAULT '',
  ocorrido_em TEXT NOT NULL,
  UNIQUE (conversation_id, mid)
);
CREATE INDEX IF NOT EXISTS idx_hub_ad_entradas ON hub_ad_entradas(company_id, ocorrido_em);

-- WhatsApp: só a contagem por anúncio e dia, feita pelo CRM. Nenhum nome, telefone ou texto passa para cá.
CREATE TABLE IF NOT EXISTS hub_ad_whatsapp (
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  dia TEXT NOT NULL,
  ad_id TEXT NOT NULL DEFAULT '',
  titulo TEXT NOT NULL DEFAULT '',
  chegaram INTEGER NOT NULL DEFAULT 0,
  respondidas INTEGER NOT NULL DEFAULT 0,
  continuaram INTEGER NOT NULL DEFAULT 0,
  clientes INTEGER NOT NULL DEFAULT 0,
  fecharam INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, dia, ad_id)
);

UPDATE hub_apps SET nome = 'Anúncios', situacao = 'ativo', acao_rotulo = 'Conectar anúncios',
  finalidade = 'Campanhas, gasto, cliques e as conversas que vieram de cada anúncio.' WHERE slug = 'anuncios';
