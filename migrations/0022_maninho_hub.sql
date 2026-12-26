-- Maninho Hub: central de integracoes.
--
-- Vive no projeto Pages maninho-hub (hub/), em maninhohub.maninhocriativos.com.br,
-- mas usa o mesmo banco do painel: reaproveita admin_users e o PBKDF2 de
-- functions/api/admin/_auth.js. Tudo aqui e aditivo e prefixado com hub_.
--
-- Modelo: aplicativo (catalogo) -> empresa -> autorizacao (um portfolio da Meta)
-- -> contas do Instagram. Uma autorizacao pode cobrir varios perfis; o token
-- cifrado fica UMA vez por autorizacao, nunca por perfil.

-- ──────────────────────────────────────────────
-- Catalogo de aplicativos: os cards da visao geral e as abas do menu saem daqui.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_apps (
  slug TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  finalidade TEXT NOT NULL,
  icone TEXT NOT NULL DEFAULT 'app',
  situacao TEXT NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'em_breve')),
  ordem INTEGER NOT NULL DEFAULT 100,
  acao_rotulo TEXT NOT NULL DEFAULT 'Abrir',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO hub_apps (slug, nome, finalidade, icone, situacao, ordem, acao_rotulo) VALUES
  ('instagram-direct', 'Instagram Direct', 'Receba e responda mensagens do Direct das contas profissionais da empresa.', 'instagram', 'ativo', 10, 'Conectar Instagram'),
  ('anuncios', 'Anuncios', 'Campanhas e desempenho de midia paga das contas conectadas.', 'anuncios', 'em_breve', 20, 'Em breve');

-- ──────────────────────────────────────────────
-- Empresas atendidas pelo Hub e quem pode agir em cada uma.
-- O proprietario (sessao legada, user_id nulo) e admin_users.role='admin' sao
-- administradores da plataforma e enxergam todas as empresas.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'inativa')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO hub_companies (nome, slug) VALUES ('Maninho Criativos', 'maninho-criativos');

CREATE TABLE IF NOT EXISTS hub_company_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  papel TEXT NOT NULL DEFAULT 'atendente' CHECK (papel IN ('gestor', 'atendente')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (company_id, email)
);

CREATE INDEX IF NOT EXISTS idx_hub_company_users_email ON hub_company_users(email, company_id);

-- ──────────────────────────────────────────────
-- Sessao propria do Hub. O cookie do painel (mc_admin_session) nao chega a este
-- subdominio, entao o Hub tem a propria sessao -- com as mesmas contas.
-- empresa_ativa fica na sessao, no servidor: o navegador nao escolhe empresa.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES admin_users(id),
  email TEXT NOT NULL COLLATE NOCASE,
  papel_plataforma TEXT NOT NULL DEFAULT 'operador'
    CHECK (papel_plataforma IN ('plataforma', 'operador')),
  empresa_ativa INTEGER REFERENCES hub_companies(id),
  csrf_hash TEXT NOT NULL DEFAULT '',
  expira_em TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hub_sessions_expira ON hub_sessions(expira_em);

-- ──────────────────────────────────────────────
-- Credenciais do aplicativo da Meta, separadas por ambiente.
-- Apenas IDs em texto; o App Secret vai cifrado em hub_secrets.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_meta_app (
  ambiente TEXT PRIMARY KEY CHECK (ambiente IN ('teste', 'producao')),
  nome TEXT NOT NULL DEFAULT 'Maninho Hub',
  app_id TEXT NOT NULL DEFAULT '',
  config_id TEXT NOT NULL DEFAULT '',
  graph_version TEXT NOT NULL DEFAULT 'v27.0',
  -- A doc do Login Unificado mostra o dialogo pelo SDK JS, nao a URL de
  -- redirecionamento. Quando o painel da Meta gerar a URL, cole aqui: ela tem
  -- prioridade sobre a URL que o Hub monta sozinho.
  dialogo_url TEXT NOT NULL DEFAULT '',
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT NOT NULL DEFAULT ''
);

INSERT OR IGNORE INTO hub_meta_app (ambiente) VALUES ('teste'), ('producao');

-- Segredos cifrados com AES-256-GCM. Nunca voltam para o navegador.
-- aad guarda o contexto autenticado (escopo + ambiente + registro) usado na
-- cifragem: decifrar com contexto diferente falha de proposito.
CREATE TABLE IF NOT EXISTS hub_secrets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  escopo TEXT NOT NULL CHECK (escopo IN ('meta_app_secret', 'webhook_verify_token')),
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  cifra TEXT NOT NULL,
  iv TEXT NOT NULL,
  versao_chave INTEGER NOT NULL DEFAULT 1,
  aad TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'banco' CHECK (origem IN ('banco', 'cofre')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por TEXT NOT NULL DEFAULT '',
  UNIQUE (escopo, ambiente)
);

-- ──────────────────────────────────────────────
-- State do OAuth: opaco, aleatorio, uso unico, vida curta.
-- Guardado como hash; o vinculo com sessao/operador/empresa vive aqui, nunca
-- dentro do valor que vai para o navegador.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_oauth_states (
  state_hash TEXT PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES hub_sessions(id) ON DELETE CASCADE,
  operador TEXT NOT NULL,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id),
  app_slug TEXT NOT NULL REFERENCES hub_apps(slug),
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  meta_app_id TEXT NOT NULL,
  config_id TEXT NOT NULL,
  retorno TEXT NOT NULL DEFAULT '/',
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em TEXT NOT NULL,
  usado_em TEXT
);

CREATE INDEX IF NOT EXISTS idx_hub_oauth_states_expira ON hub_oauth_states(expira_em);

-- ──────────────────────────────────────────────
-- Autorizacao = um portfolio da Meta (client_business_id) numa empresa.
-- Portfolios diferentes viram conexoes proprias. O token fica cifrado aqui.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_authorizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  app_slug TEXT NOT NULL REFERENCES hub_apps(slug),
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  meta_app_id TEXT NOT NULL,
  config_id TEXT NOT NULL,
  client_business_id TEXT NOT NULL DEFAULT '',
  token_cifra TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_versao_chave INTEGER NOT NULL DEFAULT 1,
  token_aad TEXT NOT NULL DEFAULT '',
  -- Perfis que a Meta devolveu e que ainda esperam a confirmacao do gestor.
  -- Ficam FORA de hub_ig_accounts de proposito: um portfolio nao repassa
  -- automaticamente todos os ativos ao CRM, e um candidato pendente de uma
  -- empresa nao pode bloquear o vinculo legitimo de outra.
  perfis_oferecidos TEXT NOT NULL DEFAULT '[]',
  token_origem TEXT NOT NULL DEFAULT 'login'
    CHECK (token_origem IN ('login', 'teste_manual')),
  token_expira_em TEXT,
  status TEXT NOT NULL DEFAULT 'autorizado'
    CHECK (status IN ('autorizado', 'reconexao_necessaria', 'revogado')),
  validado_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_por TEXT NOT NULL DEFAULT '',
  UNIQUE (company_id, app_slug, ambiente, client_business_id)
);

CREATE INDEX IF NOT EXISTS idx_hub_auth_empresa ON hub_authorizations(company_id, app_slug, ambiente);

-- ──────────────────────────────────────────────
-- Contas profissionais do Instagram vinculadas a uma autorizacao.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_ig_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  authorization_id INTEGER NOT NULL REFERENCES hub_authorizations(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  ig_user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  meta_app_id TEXT NOT NULL,
  ambiente TEXT NOT NULL CHECK (ambiente IN ('teste', 'producao')),
  status TEXT NOT NULL DEFAULT 'aguardando_configuracao'
    CHECK (status IN ('aguardando_configuracao', 'autorizado', 'webhook_pendente',
                      'pronto_para_teste', 'ativo', 'reconexao_necessaria', 'desconectado')),
  assinado_em TEXT,
  ultima_atividade_em TEXT,
  ultimo_erro TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (authorization_id, ig_user_id)
);

-- Uma mesma conta ativa, do mesmo app e ambiente, nao pode apontar para duas
-- empresas. O indice parcial deixa a conta desconectada de fora, para permitir
-- a migracao autorizada de empresa.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_ig_conta_unica
  ON hub_ig_accounts(ig_user_id, meta_app_id, ambiente)
  WHERE status <> 'desconectado';

CREATE INDEX IF NOT EXISTS idx_hub_ig_empresa ON hub_ig_accounts(company_id, status);

-- ──────────────────────────────────────────────
-- Caixa de entrada minima: conversa por conta + interlocutor.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ig_account_id INTEGER NOT NULL REFERENCES hub_ig_accounts(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES hub_companies(id) ON DELETE CASCADE,
  participante_id TEXT NOT NULL,
  participante_nome TEXT NOT NULL DEFAULT '',
  ultima_mensagem_em TEXT,
  ultima_entrada_em TEXT,
  nao_lidas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ig_account_id, participante_id)
);

CREATE INDEX IF NOT EXISTS idx_hub_conversas_empresa
  ON hub_conversations(company_id, ultima_mensagem_em DESC);

CREATE TABLE IF NOT EXISTS hub_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES hub_conversations(id) ON DELETE CASCADE,
  direcao TEXT NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  mid TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'texto'
    CHECK (tipo IN ('texto', 'anexo_nao_suportado', 'evento_nao_suportado')),
  texto TEXT NOT NULL DEFAULT '',
  aviso TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'recebida'
    CHECK (status IN ('recebida', 'enviando', 'enviada', 'falhou')),
  erro TEXT NOT NULL DEFAULT '',
  ocorrido_em TEXT NOT NULL DEFAULT (datetime('now')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (conversation_id, mid)
);

CREATE INDEX IF NOT EXISTS idx_hub_mensagens_conversa
  ON hub_messages(conversation_id, ocorrido_em);

-- ──────────────────────────────────────────────
-- Idempotencia do webhook: conta + tipo + identificador do evento.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ig_user_id TEXT NOT NULL,
  tipo TEXT NOT NULL,
  evento_id TEXT NOT NULL,
  resultado TEXT NOT NULL DEFAULT 'processado',
  recebido_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (ig_user_id, tipo, evento_id)
);

CREATE INDEX IF NOT EXISTS idx_hub_webhook_eventos_data ON hub_webhook_events(recebido_em);

-- ──────────────────────────────────────────────
-- Trilha: ator, acao, data e resultado. Nunca o segredo.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ator TEXT NOT NULL DEFAULT '',
  acao TEXT NOT NULL,
  company_id INTEGER,
  alvo TEXT NOT NULL DEFAULT '',
  resultado TEXT NOT NULL DEFAULT 'ok',
  detalhe TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hub_audit_data ON hub_audit(criado_em DESC);
