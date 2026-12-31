// Banco de mentira dos testes do assistente no CRM: SQLite em memória, só dados fictícios.
import { DatabaseSync } from 'node:sqlite';

import { ALL_TOOLS } from '../workers/mcp/mcp.js';

// Banco de verdade em memória, com a mesma interface do D1.
function d1(schema) {
  const banco = new DatabaseSync(':memory:');
  banco.exec(schema);
  return {
    banco,
    async batch(lista) {
      banco.exec('BEGIN');
      try { for (const s of lista) await s.run(); banco.exec('COMMIT'); } catch (e) { banco.exec('ROLLBACK'); throw e; }
    },
    prepare(sql) {
      let valores = [];
      const s = {
        bind(...v) { valores = v; return s; },
        async first() { return banco.prepare(sql).get(...valores) ?? null; },
        async all() { return { results: banco.prepare(sql).all(...valores) }; },
        async run() { return { success: true, meta: banco.prepare(sql).run(...valores) }; },
      };
      return s;
    },
  };
}

const CRM = `
CREATE TABLE users (id TEXT, email TEXT, password_hash TEXT);
CREATE TABLE settings (key TEXT, value TEXT, updated_at TEXT);
CREATE TABLE integrations (id TEXT, secret_fields TEXT);
CREATE TABLE user_invites (token_hash TEXT);
CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER DEFAULT 0,
  media TEXT, status INTEGER, quoted TEXT, autor TEXT);
CREATE TABLE whatsapp_chats (phone TEXT PRIMARY KEY, name TEXT, push_name TEXT, last_body TEXT DEFAULT '',
  last_ts INTEGER DEFAULT 0, last_from_me INTEGER DEFAULT 0, unread INTEGER DEFAULT 0, apelido TEXT);
CREATE TABLE cofre_futuro (segredo TEXT);
CREATE TABLE whatsapp_schedule (id TEXT PRIMARY KEY, client_id TEXT, client_name TEXT, phone TEXT NOT NULL, transaction_id TEXT, receipt_id TEXT,
  message TEXT NOT NULL, scheduled_at TEXT, sent_at TEXT, status TEXT, error TEXT, created_by TEXT, created_at TEXT);
CREATE TABLE categories (id TEXT, name TEXT, type TEXT, color TEXT);
CREATE TABLE erros (impressao TEXT PRIMARY KEY, onde TEXT, rota TEXT, metodo TEXT, mensagem TEXT,
  pilha TEXT, usuario TEXT, navegador TEXT, extra TEXT, vezes INTEGER DEFAULT 1, primeira_em TEXT, ultima_em TEXT);
INSERT INTO categories (id, name, type) VALUES ('cat1', 'Aluguel', 'saida');
CREATE TABLE audit_logs (id TEXT, user_id TEXT, action TEXT, entity TEXT, entity_id TEXT, metadata TEXT,
  ip_address TEXT, user_agent TEXT, created_at TEXT);
CREATE TABLE clients (id TEXT, name TEXT, document TEXT, phone TEXT, whatsapp TEXT, email TEXT,
  responsible TEXT, payment_day INTEGER, monthly_amount REAL, address TEXT, notes TEXT, instagram TEXT,
  billing_auto INTEGER NOT NULL DEFAULT 0, late_fee_percent REAL, late_interest_percent REAL, etiqueta TEXT, registered_at TEXT, updated_at TEXT);
CREATE TABLE receipts (id TEXT, number TEXT, client_name TEXT, service_description TEXT, amount REAL,
  payment_method TEXT, issued_at TEXT, created_at TEXT, client_id TEXT, has_file INTEGER DEFAULT 0,
  transaction_id TEXT, notes TEXT, responsible_name TEXT, snapshot TEXT, signature_id TEXT);
CREATE TABLE signatures (id TEXT PRIMARY KEY, alpha TEXT, created_by TEXT, created_at TEXT, removed_at TEXT);
CREATE TABLE transactions (id TEXT PRIMARY KEY, type TEXT, category_id TEXT, description TEXT, client_id TEXT,
  client_name TEXT, amount REAL, competence_date TEXT, due_date TEXT, paid_at TEXT, status TEXT,
  payment_method TEXT, notes TEXT, recurrence TEXT DEFAULT 'none', payment_link TEXT,
  generated_from TEXT UNIQUE, recurrence_day INTEGER, original_amount REAL, payment_nsu TEXT, created_at TEXT, updated_at TEXT);
INSERT INTO users VALUES ('u1', 'pessoa@exemplo.com', 'HASH-SECRETO');
INSERT INTO settings (key, value) VALUES ('whatsapp_auth', 'TOKEN-SECRETO'), ('company', '{"companyName":"Teste","expenseAlertDays":3}');
INSERT INTO integrations VALUES ('i1', 'TOKEN-SECRETO');
INSERT INTO cofre_futuro VALUES ('TOKEN-SECRETO');
INSERT INTO clients (id, name, document, phone, whatsapp, email, responsible, payment_day, monthly_amount) VALUES ('00000000-0000-4000-8000-0000000000c1', 'Cliente | Um', '', '', '5592999990000', 'um@exemplo.com', '', 10, 100.5);
INSERT INTO receipts (id, number, client_name, service_description, amount, payment_method, issued_at, created_at) VALUES ('r1', '0001', 'Cliente Um', 'Arte', 80, 'pix', '2026-05-01', '2026-05-01');
-- Duas conversas: a do cliente cadastrado (mesmo final de telefone) e a de um desconhecido.
INSERT INTO whatsapp_chats (phone, name, push_name, last_body, last_ts, last_from_me, unread) VALUES
  ('5592999990000', NULL, 'Um da Silva', 'Pode mandar o orçamento?', 1800000300, 0, 2),
  ('5592988887777', NULL, 'Desconhecida', 'Bom dia!', 1800000100, 0, 1);
INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media, status) VALUES
  ('5592999990000', 1800000100, 'm1', 'Oi, tudo bem?', 0, NULL, NULL),
  ('5592999990000', 1800000200, 'm2', 'Tudo! Como posso ajudar?', 1, NULL, 4),
  ('5592999990000', 1800000250, 'm3', '', 0, '{"tipo":"imagem","nome":"briefing.png"}', NULL),
  ('5592999990000', 1800000300, 'm4', 'Pode mandar o orçamento?', 0, NULL, NULL),
  ('5592988887777', 1800000100, 'm5', 'Bom dia!', 0, NULL, NULL);`;

export const id = n => `00000000-0000-4000-8000-00000000000${n}`;
const SITE = `
CREATE TABLE mcp_actions (id TEXT PRIMARY KEY, tool TEXT, title TEXT, summary TEXT, payload TEXT, preview TEXT,
  status TEXT DEFAULT 'pending', result TEXT, requested_by TEXT, created_at TEXT DEFAULT (datetime('now')),
  decided_at TEXT, decided_by TEXT, expires_at TEXT, auto_executed INTEGER DEFAULT 0);
CREATE TABLE mcp_tool_policy (tool TEXT PRIMARY KEY, mode TEXT, updated_by TEXT, updated_at TEXT);
CREATE TABLE mcp_tool_blocked (tool TEXT PRIMARY KEY, updated_by TEXT, updated_at TEXT);
CREATE TABLE mcp_audit (kind TEXT, tool TEXT, detail TEXT, subject TEXT);
CREATE TABLE leads (id INTEGER, name TEXT, phone TEXT, email TEXT, instagram TEXT, service TEXT, budget TEXT,
  message TEXT, origin TEXT, status TEXT, created_at TEXT, internal_notes TEXT, updated_at TEXT);
INSERT INTO leads (id, name, phone, email, instagram, service, budget, message, origin, status, created_at) VALUES (1, 'Pessoa Teste', '', '', '', 'Logo', 'Até R$ 500', 'Oi', '', 'new', '2026-12-01');`;

export function ambiente() {
  const env = { DB: d1(SITE), CRM_DB: d1(CRM) };
  const nova = (n, tipo, situacao, valor, vence, repete = 'none') => env.CRM_DB.banco.prepare(
    `INSERT INTO transactions (id, type, description, client_id, client_name, amount, competence_date, due_date, status, recurrence)
     VALUES (?, ?, ?, '00000000-0000-4000-8000-0000000000c1', 'Cliente Um', ?, ?, ?, ?, ?)`
  ).run(id(n), tipo, `Lançamento ${n}`, valor, '2026-05-01', vence, situacao, repete);
  nova(1, 'entrada', 'pendente', 300.1, '2026-06-01', 'monthly');
  nova(2, 'entrada', 'atrasado', 200.2, '2026-06-02');
  nova(3, 'entrada', 'pendente', 50, '2999-01-01');
  nova(4, 'entrada', 'pago', 1000, '2026-05-01');
  nova(5, 'saida', 'pendente', 70, '2026-06-01');
  nova(6, 'entrada', 'cancelado', 999, '2026-06-01');
  return env;
}
export const usar = (env, nome, args = {}) =>
  ALL_TOOLS.find(t => t.name === nome).handler(env, args, { subject: 'dono@exemplo.com' });
export const linhaDe = (env, n) => ({ ...env.CRM_DB.banco.prepare('SELECT * FROM transactions WHERE id = ?').get(id(n)) });
export const ultima = env => ({ ...env.DB.banco.prepare('SELECT * FROM mcp_actions ORDER BY rowid DESC').get() });
