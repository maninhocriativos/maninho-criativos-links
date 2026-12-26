-- Maninho Hub: cada CRM conecta a propria conta do Instagram.
--
-- Ate aqui o Hub era um painel: o dono entrava, autorizava e respondia. Agora
-- ele vira central de integracoes -- um app unico da Meta, e cada empresa
-- cliente conecta o proprio perfil a partir do CRM dela, sem login no Hub e sem
-- nunca ver as credenciais da Maninho Criativos.
--
-- Tudo aqui e aditivo. O caminho atual (painel, webhook, tokens, perfis dos
-- contatos) continua funcionando sem tocar em nada.

-- ──────────────────────────────────────────────
-- Instalacao: um CRM de uma empresa, num ambiente.
-- A credencial Bearer e opaca e so o VERIFICADOR fica aqui; o segredo aparece
-- uma unica vez, na emissao.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_installations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  -- Para onde o navegador volta depois da Meta. So https, so exatamente esta.
  retorno_url TEXT NOT NULL DEFAULT '',
  credencial_hash TEXT UNIQUE,
  -- Comeco do segredo, so para a pessoa reconhecer qual credencial e qual.
  credencial_prefixo TEXT NOT NULL DEFAULT '',
  credencial_emitida_em TEXT,
  credencial_emitida_por TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ativa'
    CHECK (status IN ('ativa', 'suspensa', 'revogada')),
  ultima_chamada_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hub_instalacoes_empresa
  ON hub_installations(company_id, ambiente, status);

-- ──────────────────────────────────────────────
-- Transacao de conexao: nasce no CRM, termina na confirmacao.
--
-- O token da Meta fica AQUI, cifrado e pendente, ate o gestor confirmar quais
-- perfis vinculara. So entao vira autorizacao de verdade. Assim um
-- cancelamento, uma expiracao ou uma falha no meio do caminho nao mexem numa
-- conexao que ja funcionava.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_connect_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  installation_id INTEGER NOT NULL REFERENCES hub_installations(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  meta_app_id TEXT NOT NULL DEFAULT '',
  config_id TEXT NOT NULL DEFAULT '',

  -- Quem comecou, do lado do CRM. Opaco para o Hub: serve so para conferir que
  -- quem resgata e o mesmo que iniciou.
  gestor_ref TEXT NOT NULL DEFAULT '',
  sessao_ref TEXT NOT NULL DEFAULT '',

  -- Codigo de inicio entregue ao navegador: uso unico, vida curta, so o hash.
  inicio_hash TEXT NOT NULL UNIQUE,
  inicio_usado_em TEXT,
  -- Fixado quando o fluxo abre: prende a conclusao ao MESMO navegador.
  navegador_hash TEXT NOT NULL DEFAULT '',
  -- State do OAuth desta transacao (hash). Separado de hub_oauth_states, que e
  -- do fluxo administrativo.
  state_hash TEXT UNIQUE,

  retorno_url TEXT NOT NULL,

  -- Resultado pendente: token cifrado + perfis que a Meta ofereceu.
  client_business_id TEXT NOT NULL DEFAULT '',
  token_cifra TEXT NOT NULL DEFAULT '',
  token_iv TEXT NOT NULL DEFAULT '',
  token_versao_chave INTEGER NOT NULL DEFAULT 1,
  token_aad TEXT NOT NULL DEFAULT '',
  token_expira_em TEXT,
  perfis_oferecidos TEXT NOT NULL DEFAULT '[]',

  -- Referencia opaca devolvida ao CRM, de uso unico.
  referencia_hash TEXT UNIQUE,
  referencia_usada_em TEXT,

  status TEXT NOT NULL DEFAULT 'iniciada'
    CHECK (status IN ('iniciada', 'aberta', 'autorizada', 'resgatada',
                      'confirmada', 'cancelada', 'expirada', 'falhou')),
  motivo TEXT NOT NULL DEFAULT '',
  authorization_id INTEGER REFERENCES hub_authorizations(id),

  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hub_transacoes_instalacao
  ON hub_connect_transactions(installation_id, status);
CREATE INDEX IF NOT EXISTS idx_hub_transacoes_expira
  ON hub_connect_transactions(expira_em);

-- ──────────────────────────────────────────────
-- Fila de eventos por instalacao, consumida por cursor.
-- O CRM pergunta "o que mudou depois do id N?" e recupera o que perdeu enquanto
-- esteve fora do ar.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  installation_id INTEGER NOT NULL REFERENCES hub_installations(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  conversa_id INTEGER,
  conta_id INTEGER,
  -- JSON sem conteudo sensivel alem do necessario para a tela do CRM.
  dados TEXT NOT NULL DEFAULT '{}',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hub_eventos_fila ON hub_events(installation_id, id);
CREATE INDEX IF NOT EXISTS idx_hub_eventos_data ON hub_events(criado_em);

-- ──────────────────────────────────────────────
-- Idempotencia do envio pelo CRM: a mesma chave nunca manda duas vezes.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_envios_idempotentes (
  installation_id INTEGER NOT NULL REFERENCES hub_installations(id) ON DELETE CASCADE,
  chave TEXT NOT NULL,
  message_id INTEGER,
  conversa_id INTEGER,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (installation_id, chave)
);

-- ──────────────────────────────────────────────
-- De onde veio cada vinculo: painel do Hub ou CRM do cliente.
-- Serve para a trilha e para a tela administrativa.
-- ──────────────────────────────────────────────
ALTER TABLE hub_authorizations ADD COLUMN installation_id INTEGER
  REFERENCES hub_installations(id);
ALTER TABLE hub_authorizations ADD COLUMN origem_fluxo TEXT NOT NULL DEFAULT 'painel'
  CHECK (origem_fluxo IN ('painel', 'crm'));

-- ──────────────────────────────────────────────
-- ONDE MORA O HISTORICO.
--
-- Decisao do dono: o historico das conversas fica no banco de CADA CRM. O Hub
-- processa, identifica a empresa e encaminha -- guardando so o registro tecnico
-- de que precisa para rotear, deduplicar e conferir a janela de resposta.
--
--   'historico'  -- o Hub guarda o texto. E o caso da propria Maninho, que usa
--                   o painel do Hub como CRM e nao tem outro sistema atras.
--   'encaminhar' -- o Hub NAO guarda o texto: ele vai no evento para o CRM e
--                   e podado depois. Em hub_messages fica so o hash do texto,
--                   que basta para reconciliar o eco e barrar duplicata.
-- ──────────────────────────────────────────────
ALTER TABLE hub_companies ADD COLUMN retencao_mensagens TEXT NOT NULL DEFAULT 'historico'
  CHECK (retencao_mensagens IN ('historico', 'encaminhar'));

-- Impressao do texto, para deduplicar e reconciliar o eco sem guardar conteudo.
ALTER TABLE hub_messages ADD COLUMN texto_hash TEXT NOT NULL DEFAULT '';

-- Por quantos dias o evento fica na fila depois de entregue. E a janela que o
-- CRM tem para se recuperar de uma queda sem perder mensagem.
ALTER TABLE hub_installations ADD COLUMN retencao_eventos_dias INTEGER NOT NULL DEFAULT 7;
