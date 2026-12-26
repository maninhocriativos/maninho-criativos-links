// Migrações idempotentes do lado do CRM.
//
// São aditivas de propósito: o chat que já existe (WhatsApp pela Z-API)
// continua intacto. Quando o modelo do CRM exige telefone, o Instagram usa
// a tabela complementar e uma consulta combinada devolve a MESMA interface —
// nada de migração geral do chat.

export const MIGRACOES = Object.freeze([
  {
    numero: 1,
    nome: 'canal_e_conversa_externa',
    sql: `
      CREATE TABLE IF NOT EXISTS conector_schema (
        numero INTEGER PRIMARY KEY,
        nome TEXT NOT NULL,
        aplicado_em TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS conector_conversas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        empresa TEXT NOT NULL,
        chave TEXT NOT NULL,
        canal TEXT NOT NULL,
        conta_receptora TEXT NOT NULL,
        conta_arroba TEXT NOT NULL DEFAULT '',
        externo_id TEXT NOT NULL,
        hub_conversa_id INTEGER NOT NULL DEFAULT 0,
        contato_nome TEXT NOT NULL DEFAULT '',
        contato_arroba TEXT NOT NULL DEFAULT '',
        contato_foto TEXT NOT NULL DEFAULT '',
        lead_id INTEGER,
        atribuido_a TEXT NOT NULL DEFAULT '',
        nao_lidas INTEGER NOT NULL DEFAULT 0,
        ultima_entrada_em TEXT,
        ultima_em TEXT,
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (empresa, chave)
      );
      CREATE INDEX IF NOT EXISTS idx_conector_conversas_canal
        ON conector_conversas (empresa, canal, ultima_em DESC);
    `,
  },
  {
    numero: 2,
    nome: 'mensagens_e_cursor',
    sql: `
      CREATE TABLE IF NOT EXISTS conector_mensagens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        empresa TEXT NOT NULL,
        conversa_id INTEGER NOT NULL,
        canal TEXT NOT NULL,
        direcao TEXT NOT NULL,
        externo_id TEXT NOT NULL,
        texto TEXT NOT NULL DEFAULT '',
        aviso TEXT NOT NULL DEFAULT '',
        midia_tipo TEXT NOT NULL DEFAULT '',
        midia_referencia TEXT NOT NULL DEFAULT '',
        midia_mime TEXT NOT NULL DEFAULT '',
        midia_bytes INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'recebida',
        ocorrido_em TEXT NOT NULL,
        UNIQUE (empresa, conversa_id, externo_id)
      );
      CREATE TABLE IF NOT EXISTS conector_cursores (
        empresa TEXT PRIMARY KEY,
        valor INTEGER NOT NULL DEFAULT 0,
        atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `,
  },
  {
    numero: 3,
    nome: 'midias_e_isolados',
    sql: `
      CREATE TABLE IF NOT EXISTS conector_midias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        empresa TEXT NOT NULL,
        mensagem_id INTEGER NOT NULL,
        hub_conversa_id INTEGER NOT NULL,
        externo_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'pendente',
        tentativas INTEGER NOT NULL DEFAULT 0,
        erro TEXT NOT NULL DEFAULT '',
        criado_em TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (empresa, mensagem_id)
      );
      CREATE INDEX IF NOT EXISTS idx_conector_midias_pendentes
        ON conector_midias (empresa, estado, id);
      CREATE TABLE IF NOT EXISTS conector_eventos_isolados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        empresa TEXT NOT NULL,
        corpo TEXT NOT NULL,
        motivo TEXT NOT NULL,
        criado_em TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `,
  },
]);

/** Número da última migração conhecida por este pacote. */
export const SCHEMA_ALVO = MIGRACOES[MIGRACOES.length - 1].numero;
