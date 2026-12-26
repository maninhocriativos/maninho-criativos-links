-- Segurança do Maninho Hub: trava externa, pausas de envio e limites internos.
--
-- Aditiva. Nenhuma tabela existente é alterada, nada é apagado.
--
-- Decisão central: a integração externa fica DESLIGADA por padrão. A trava não
-- mora só aqui — o servidor exige a variável HUB_EXTERNO='ligado' —, mas esta
-- tabela guarda a decisão explícita do dono, com responsável e motivo, para a
-- trilha mostrar quem ligou e quando.

CREATE TABLE IF NOT EXISTS hub_flags (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL DEFAULT 'desligado',
  motivo TEXT NOT NULL DEFAULT '',
  alterado_por TEXT NOT NULL DEFAULT '',
  alterado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Pausa de envio. 'geral' é a parada de emergência; 'empresa' e 'perfil'
-- param só o alvo. Pausar NÃO é revogar: a autorização continua válida e o
-- recebimento continua funcionando.
CREATE TABLE IF NOT EXISTS hub_envio_pausas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  escopo TEXT NOT NULL CHECK (escopo IN ('geral', 'empresa', 'perfil')),
  referencia INTEGER NOT NULL DEFAULT 0,
  motivo TEXT NOT NULL DEFAULT '',
  criado_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  liberado_em TEXT,
  liberado_por TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_pausa_ativa
  ON hub_envio_pausas (escopo, referencia) WHERE liberado_em IS NULL;

-- Limites internos, configuráveis por aplicativo, empresa ou perfil. O limite
-- mais restritivo que casar é o que vale.
CREATE TABLE IF NOT EXISTS hub_envio_limites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  escopo TEXT NOT NULL CHECK (escopo IN ('aplicativo', 'empresa', 'perfil', 'instalacao')),
  referencia INTEGER NOT NULL DEFAULT 0,
  por_minuto INTEGER NOT NULL DEFAULT 20,
  por_hora INTEGER NOT NULL DEFAULT 200,
  por_dia INTEGER NOT NULL DEFAULT 1000,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hub_limite_alvo
  ON hub_envio_limites (escopo, referencia);

-- Contagem das janelas de limite. Chave = escopo:referencia:janela:carimbo.
CREATE TABLE IF NOT EXISTS hub_envio_contagem (
  chave TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 0,
  expira_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hub_contagem_expira ON hub_envio_contagem (expira_em);

-- Espera progressiva por conta: erro transitório da Meta adia a próxima
-- tentativa em vez de insistir. Permissão negada, revogação ou restrição
-- param de vez, sem repetição infinita.
CREATE TABLE IF NOT EXISTS hub_envio_recuo (
  ig_account_id INTEGER PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  esperar_ate TEXT,
  motivo TEXT NOT NULL DEFAULT '',
  definitivo INTEGER NOT NULL DEFAULT 0,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tentativas barradas, para a Central de Segurança mostrar o que foi impedido.
-- NUNCA guarda texto de mensagem, token, URL assinada ou código OAuth.
CREATE TABLE IF NOT EXISTS hub_envio_bloqueios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER,
  ig_account_id INTEGER,
  installation_id INTEGER,
  origem TEXT NOT NULL DEFAULT '',
  motivo TEXT NOT NULL,
  correlacao TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_hub_bloqueios_recentes
  ON hub_envio_bloqueios (criado_em DESC);

-- A trava externa nasce desligada, de forma explícita.
INSERT OR IGNORE INTO hub_flags (chave, valor, motivo, alterado_por)
VALUES ('integracao_externa', 'desligado', 'Padrão de segurança: nenhum cliente externo até liberação explícita.', 'migracao');
