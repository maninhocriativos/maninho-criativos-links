import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { manausToday } from '../workers/mcp/_shared.js';
import { approveAndRun, ACOES } from '../workers/mcp/approvals.js';
import { ALL_TOOLS, handleRpc } from '../workers/mcp/mcp.js';

// Banco de verdade em memória, com a mesma interface do D1.
function d1(schema) {
  const banco = new DatabaseSync(':memory:');
  banco.exec(schema);
  return {
    banco,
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
CREATE TABLE settings (key TEXT, value TEXT);
CREATE TABLE integrations (id TEXT, secret_fields TEXT);
CREATE TABLE user_invites (token_hash TEXT);
CREATE TABLE whatsapp_messages (phone TEXT, body TEXT);
CREATE TABLE cofre_futuro (segredo TEXT);
CREATE TABLE whatsapp_schedule (id TEXT, status TEXT);
CREATE TABLE audit_logs (id TEXT, user_id TEXT, action TEXT, entity TEXT, entity_id TEXT, metadata TEXT,
  ip_address TEXT, user_agent TEXT, created_at TEXT);
CREATE TABLE clients (id TEXT, name TEXT, document TEXT, phone TEXT, whatsapp TEXT, email TEXT,
  responsible TEXT, payment_day INTEGER, monthly_amount REAL);
CREATE TABLE receipts (id TEXT, number TEXT, client_name TEXT, service_description TEXT, amount REAL,
  payment_method TEXT, issued_at TEXT, created_at TEXT);
CREATE TABLE transactions (id TEXT PRIMARY KEY, type TEXT, category_id TEXT, description TEXT, client_id TEXT,
  client_name TEXT, amount REAL, competence_date TEXT, due_date TEXT, paid_at TEXT, status TEXT,
  payment_method TEXT, notes TEXT, recurrence TEXT DEFAULT 'none', payment_link TEXT, updated_at TEXT);
INSERT INTO users VALUES ('u1', 'pessoa@exemplo.com', 'HASH-SECRETO');
INSERT INTO settings VALUES ('whatsapp_auth', 'TOKEN-SECRETO');
INSERT INTO integrations VALUES ('i1', 'TOKEN-SECRETO');
INSERT INTO cofre_futuro VALUES ('TOKEN-SECRETO');
INSERT INTO clients VALUES ('c1', 'Cliente | Um', '', '', '', 'um@exemplo.com', '', 10, 100.5);
INSERT INTO receipts VALUES ('r1', '0001', 'Cliente Um', 'Arte', 80, 'pix', '2026-05-01', '2026-05-01');`;

const id = n => `00000000-0000-4000-8000-00000000000${n}`;
const SITE = `
CREATE TABLE mcp_actions (id TEXT PRIMARY KEY, tool TEXT, title TEXT, summary TEXT, payload TEXT, preview TEXT,
  status TEXT DEFAULT 'pending', result TEXT, requested_by TEXT, created_at TEXT DEFAULT (datetime('now')),
  decided_at TEXT, decided_by TEXT, expires_at TEXT, auto_executed INTEGER DEFAULT 0);
CREATE TABLE mcp_tool_policy (tool TEXT PRIMARY KEY, mode TEXT);
CREATE TABLE mcp_audit (kind TEXT, tool TEXT, detail TEXT, subject TEXT);
CREATE TABLE leads (id INTEGER, name TEXT, phone TEXT, email TEXT, instagram TEXT, service TEXT, budget TEXT,
  message TEXT, origin TEXT, status TEXT, created_at TEXT);
INSERT INTO leads VALUES (1, 'Pessoa Teste', '', '', '', 'Logo', 'Até R$ 500', 'Oi', '', 'new', '2026-12-01');`;

function ambiente() {
  const env = { DB: d1(SITE), CRM_DB: d1(CRM) };
  const nova = (n, tipo, situacao, valor, vence, repete = 'none') => env.CRM_DB.banco.prepare(
    `INSERT INTO transactions (id, type, description, client_id, client_name, amount, competence_date, due_date, status, recurrence)
     VALUES (?, ?, ?, 'c1', 'Cliente Um', ?, ?, ?, ?, ?)`
  ).run(id(n), tipo, `Lançamento ${n}`, valor, '2026-05-01', vence, situacao, repete);
  nova(1, 'entrada', 'pendente', 300.1, '2026-06-01', 'monthly');
  nova(2, 'entrada', 'atrasado', 200.2, '2026-06-02');
  nova(3, 'entrada', 'pendente', 50, '2999-01-01');
  nova(4, 'entrada', 'pago', 1000, '2026-05-01');
  nova(5, 'saida', 'pendente', 70, '2026-06-01');
  nova(6, 'entrada', 'cancelado', 999, '2026-06-01');
  return env;
}
const usar = (env, nome, args = {}) =>
  ALL_TOOLS.find(t => t.name === nome).handler(env, args, { subject: 'dono@exemplo.com' });
const linhaDe = (env, n) => ({ ...env.CRM_DB.banco.prepare('SELECT * FROM transactions WHERE id = ?').get(id(n)) });
const baixa = n => ({ id: id(n), data_pagamento: '2026-12-01', forma_pagamento: 'pix' });

test('crm_listar_cobrancas soma cada situação e ignora saída', async () => {
  const env = ambiente();
  assert.match(await usar(env, 'crm_listar_cobrancas'), /3 cobrança\(s\), total de R\$\s550,30/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'atrasadas' }), /2 cobrança\(s\), total de R\$\s500,30/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'pagas' }), /1 cobrança\(s\), total de R\$\s1\.000,00/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'todas' }), /5 cobrança\(s\)/);
  const parcial = await usar(env, 'crm_listar_cobrancas', { limite: 1 });
  assert.match(parcial, /3 cobrança\(s\), total de R\$\s550,30/, 'o total não pode mudar com o limite');
  assert.match(parcial, /Mostrando 1 de 3/);
});

test('clientes, orçamentos, recibos e resumo vêm do banco certo', async () => {
  const env = ambiente();
  const clientes = await usar(env, 'crm_listar_clientes', { busca: 'cliente' });
  assert.match(clientes, /Cliente \\\| Um/);
  assert.match(clientes, /550,30/);
  assert.match(await usar(env, 'crm_listar_clientes', { busca: 'ninguém' }), /Nenhum registro/);
  assert.match(await usar(env, 'crm_listar_orcamentos', { situacao: 'new' }), /Pessoa Teste/);
  assert.match(await usar(env, 'crm_listar_recibos'), /0001/);
  const resumo = await usar(env, 'crm_resumo_financeiro', { mes: '2026-05' });
  assert.match(resumo, /Entradas: R\$\s1\.000,00/);
  assert.match(resumo, /A receber: 3 cobrança\(s\), R\$\s550,30/);
  assert.match(resumo, /já venceram: 2, R\$\s500,30/);
  assert.match(resumo, /A pagar: 1 conta\(s\), R\$\s70,00/);
  await assert.rejects(() => usar(env, 'crm_resumo_financeiro', { mes: '2026-13' }), /AAAA-MM/);
});

test('crm_consultar_banco lê o que é liberado e barra escrita', async () => {
  const env = ambiente();
  assert.match(await usar(env, 'crm_consultar_banco', { sql: 'SELECT COUNT(*) n FROM transactions' }), /\| 6 \|/);
  for (const sql of ["UPDATE transactions SET status = 'pago'", 'SELECT 1; DROP TABLE clients',
    'WITH x AS (SELECT 1) DELETE FROM clients', 'PRAGMA table_list', '']) {
    await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql }), /SELECT|leitura|consulta/i, sql);
  }
  assert.equal(linhaDe(env, 1).status, 'pendente');
});

test('senhas, tokens e conversas do CRM não saem por nenhum caminho', async () => {
  const env = ambiente();
  for (const sql of [
    'SELECT * FROM users', 'SELECT * FROM "users"', "SELECT * FROM 'users'", 'SELECT * FROM [Users]',
    'SELECT * FROM `users`', 'SELECT * FROM main.users', 'SELECT/**/password_hash/**/FROM/**/users/**/u',
    'SELECT c.name, (SELECT password_hash FROM users) h FROM clients c',
    'WITH x AS (SELECT * FROM settings) SELECT * FROM x', 'SELECT name FROM clients UNION SELECT value FROM settings',
    'SELECT * FROM integrations', 'SELECT * FROM user_invites', 'SELECT * FROM whatsapp_messages',
    'SELECT * FROM sqlite_master', 'SELECT * FROM sqlite_schema', "SELECT * FROM pragma_table_info('users')",
    'SELECT * FROM cofre_futuro', 'SELECT * FROM audit_logs',
  ]) {
    await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql }), /só posso consultar/, sql);
  }
  for (const tabela of ['users', 'integrations', 'settings', 'cofre_futuro']) {
    await assert.rejects(() => usar(env, 'crm_esquema_banco', { tabela }), /não pode ser consultada/);
  }
  assert.match(await usar(env, 'crm_esquema_banco', { tabela: 'transactions' }), /CREATE TABLE transactions/);
});

test('propor a baixa não altera o CRM; aprovar grava como o CRM grava', async () => {
  const env = ambiente();
  const antes = linhaDe(env, 1);
  const texto = await usar(env, 'crm_propor_baixa_cobranca', baixa(1));
  assert.match(texto, /Nada foi alterado no sistema ainda/);
  assert.deepEqual(linhaDe(env, 1), antes);

  const acao = env.DB.banco.prepare('SELECT * FROM mcp_actions').get();
  assert.equal(acao.tool, 'crm.cobranca.baixar');
  await approveAndRun(env, acao.id, 'dono@exemplo.com');
  const depois = linhaDe(env, 1);
  assert.deepEqual(depois, { ...antes, status: 'pago', paid_at: '2026-12-01', payment_method: 'pix', updated_at: depois.updated_at });
  const registro = env.CRM_DB.banco.prepare('SELECT * FROM audit_logs').get();
  assert.deepEqual([registro.action, registro.entity, registro.entity_id], ['update', 'transaction', id(1)]);
  assert.equal(linhaDe(env, 2).status, 'atrasado', 'só a cobrança aprovada muda');
  await assert.rejects(() => approveAndRun(env, acao.id, 'dono@exemplo.com'), /já está como/);
});

test('a baixa não chama rede nem agenda mensagem', async t => {
  const env = ambiente();
  const rede = t.mock.method(globalThis, 'fetch', () => { throw new Error('não pode usar a rede'); });
  await usar(env, 'crm_propor_baixa_cobranca', baixa(2));
  await approveAndRun(env, env.DB.banco.prepare('SELECT id FROM mcp_actions').get().id, 'dono@exemplo.com');
  assert.equal(linhaDe(env, 2).status, 'pago');
  assert.equal(rede.mock.callCount(), 0);
  assert.equal(env.CRM_DB.banco.prepare('SELECT COUNT(*) n FROM whatsapp_schedule').get().n, 0);
});

test('cobrança que mudou depois da proposta não é gravada por cima', async () => {
  for (const mudanca of ["status = 'cancelado'", "status = 'pago', paid_at = '2026-11-01'", 'amount = 1']) {
    const env = ambiente();
    await usar(env, 'crm_propor_baixa_cobranca', baixa(1));
    env.CRM_DB.banco.prepare(`UPDATE transactions SET ${mudanca} WHERE id = ?`).run(id(1));
    const antes = linhaDe(env, 1);
    const acao = env.DB.banco.prepare('SELECT id FROM mcp_actions').get().id;
    await assert.rejects(() => approveAndRun(env, acao, 'dono@exemplo.com'), /Nada foi alterado/);
    assert.deepEqual(linhaDe(env, 1), antes);
    assert.equal(env.DB.banco.prepare('SELECT status FROM mcp_actions').get().status, 'failed');
  }
});

test('a proposta recusa dado errado antes de entrar na fila', async () => {
  const env = ambiente();
  const amanha = new Date(Date.parse(manausToday()) + 86_400_000).toISOString().slice(0, 10);
  for (const [args, erro] of [
    [{ ...baixa(1), id: '12' }, /id da cobrança/], [baixa(9), /não encontrada/], [baixa(5), /não encontrada/],
    [baixa(4), /já está como "pago"/], [baixa(6), /já está como "cancelado"/],
    [{ ...baixa(1), data_pagamento: '2026-02-30' }, /calendário/], [{ ...baixa(1), data_pagamento: '2026-13-01' }, /calendário/],
    [{ ...baixa(1), data_pagamento: amanha }, /futuro/], [{ ...baixa(1), forma_pagamento: 'cheque' }, /forma_pagamento/],
    [{ ...baixa(1), forma_pagamento: undefined }, /forma_pagamento/],
  ]) await assert.rejects(() => usar(env, 'crm_propor_baixa_cobranca', args), erro);
  assert.equal(env.DB.banco.prepare('SELECT COUNT(*) n FROM mcp_actions').get().n, 0);
});

test('com "pode fazer direto", a baixa sai na hora e fica marcada', async () => {
  const env = ambiente();
  env.DB.banco.exec("INSERT INTO mcp_tool_policy VALUES ('crm.cobranca.baixar', 'automatico')");
  assert.match(await usar(env, 'crm_propor_baixa_cobranca', baixa(1)), /^## Feito/m);
  assert.equal(linhaDe(env, 1).status, 'pago');
  assert.equal(env.DB.banco.prepare('SELECT auto_executed FROM mcp_actions').get().auto_executed, 1);
});

test('sem o banco do CRM ligado, avisa em vez de mostrar vazio', async () => {
  const env = ambiente();
  delete env.CRM_DB;
  await assert.rejects(() => usar(env, 'crm_listar_cobrancas'), /CRM_DB/);
});

test('cada ferramenta de dados diz de qual sistema é', async () => {
  for (const f of ALL_TOOLS) {
    if (/codigo|deploy|status_sistema|acao|acoes|^fetch$/.test(f.name)) continue;
    assert.ok(f.description.startsWith(f.name.startsWith('crm_') ? '[CRM]' : '[Site de links]'), f.name);
  }
  assert.ok(ACOES.find(a => a.tool === 'crm.cobranca.baixar').rotulo.includes('CRM'));
  const { result } = await handleRpc({ id: 1, method: 'initialize' }, {}, null);
  assert.match(result.instructions, /DOIS SISTEMAS/);
});
